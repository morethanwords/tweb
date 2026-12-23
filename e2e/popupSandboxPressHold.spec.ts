import {expect, type Page} from '@playwright/test';
import {test} from './workerContext';
import {addFullScreenTarget, goFullScreen, openStory, preparePopupSandbox, withoutWebGL} from './popupSandbox.helpers';

const SETTLED = 800;
const RUN_STEP = 100;
const RUN_AFTER = 12;

const LINK_NANOGRAMS = '2500000000';

const footerButton = (screen: string) => `.popup.active [data-screen="${screen}"]:not([hidden]) .popup-footer-button`;
const sheetButton = (index: number) => `.popup.active .popup-footer-button >> nth=${index}`;

async function prepare(page: Page) {
  await withoutWebGL(page);
  await preparePopupSandbox(page, false);
  await page.evaluate(async() => {
    const {default: WalletSession} = await window.e2eImport('/src/lib/wallet/walletSession.ts');
    const sent: string[] = (window as any).walletSent = [];
    WalletSession.get().send = (async(_status: unknown, params: {nanograms: string}) => {
      sent.push(params.nanograms);
      return new Promise<never>(() => {});
    }) as any;
  });
}

const sent = (page: Page) => page.evaluate(() => (window as any).walletSent as string[]);

const amountFocused = (page: Page) => page.evaluate(() => {
  const element = document.activeElement;
  return element?.tagName === 'INPUT' && !!element.closest('.popup.active');
});

async function center(page: Page, selector: string) {
  const box = await page.locator(selector).boundingBox();
  return {x: box.x + box.width / 2, y: box.y + box.height / 2};
}

async function whereItStands(page: Page, story: string, selector: string) {
  await openStory(page, story);
  await page.locator(selector).waitFor();
  await page.waitForTimeout(SETTLED);
  const point = await center(page, selector);
  await page.evaluate(() => window.popupSandbox.closePopups());
  await expect(page.locator('.popup')).toHaveCount(0);
  return point;
}

async function pressThrough(page: Page, story: string, press: () => Promise<unknown>, shown: () => Promise<boolean>) {
  const opening = openStory(page, story);
  let after = 0;
  for(let i = 0; i < 300 && after < RUN_AFTER; ++i) {
    await press();
    await page.waitForTimeout(RUN_STEP);
    if(after || await shown()) ++after;
  }

  expect(after).toBe(RUN_AFTER);
  expect(await opening).toBeNull();
}

test('the wallet a send link opened takes no Enter of a run of keys, and a deliberate one sends', async({page}) => {
  await prepare(page);
  await pressThrough(page, 'wallet/sendLink', () => page.keyboard.press('Enter'), () => amountFocused(page));
  expect(await sent(page)).toEqual([]);

  await page.waitForTimeout(SETTLED);
  await page.keyboard.press('Enter');
  await expect.poll(() => sent(page)).toEqual([LINK_NANOGRAMS]);
});

test('the wallet a send link opened takes no Enter of a run of keys in its comment either', async({page}) => {
  await prepare(page);
  const comment = page.locator('.popup.active [data-screen="amount"]:not([hidden]) .input-field-input');
  let focused = false;
  const inComment = async() => {
    if(!focused && await comment.isVisible()) {
      await comment.focus();
      focused = true;
    }

    return focused;
  };
  await pressThrough(page, 'wallet/sendLink', () => page.keyboard.press('Enter'), inComment);
  expect(await sent(page)).toEqual([]);

  await page.waitForTimeout(SETTLED);
  await page.keyboard.press('Enter');
  await expect.poll(() => sent(page)).toEqual([LINK_NANOGRAMS]);
});

test('the wallet a send link opened takes no tap of a run of taps on its Send, and a deliberate one sends', async({page}) => {
  await prepare(page);
  const send = await whereItStands(page, 'wallet/sendLink', footerButton('amount'));
  await pressThrough(page, 'wallet/sendLink', () => page.mouse.click(send.x, send.y), () => page.locator(footerButton('amount')).isVisible());
  expect(await sent(page)).toEqual([]);

  await page.waitForTimeout(SETTLED);
  await page.mouse.click(send.x, send.y);
  await expect.poll(() => sent(page)).toEqual([LINK_NANOGRAMS]);
});

test('the wallet a send link opened over a full screen takes no tap the moment the full screen is gone', async({page}) => {
  await prepare(page);
  const send = await whereItStands(page, 'wallet/sendLink', footerButton('amount'));
  await addFullScreenTarget(page, 'frame');
  await goFullScreen(page);
  await page.evaluate((delay) => {
    const keys = ['exitFullscreen', 'webkitExitFullscreen', 'webkitCancelFullScreen'];
    const later = () => new Promise<void>((resolve) => setTimeout(() => {
      for(const key of keys) delete (document as any)[key];
      resolve(document.exitFullscreen());
    }, delay));
    Object.assign(document, Object.fromEntries(keys.map((key) => [key, later])));
  }, SETTLED * 2);

  expect(await openStory(page, 'wallet/sendLink')).toBeNull();
  await page.waitForFunction(() => !document.fullscreenElement, null, {timeout: 10_000});
  await page.mouse.click(send.x, send.y);
  await page.waitForTimeout(SETTLED);
  expect(await sent(page)).toEqual([]);

  await page.mouse.click(send.x, send.y);
  await expect.poll(() => sent(page)).toEqual([LINK_NANOGRAMS]);
});

test('a send link to an address: the confirmation it goes on to takes no press the moment it comes', async({page}) => {
  await prepare(page);
  await openStory(page, 'wallet/sendLink/address');
  await page.locator(footerButton('amount')).waitFor();
  await page.waitForTimeout(SETTLED);
  // * a press on the confirmation's Send the moment it is there — a double click, a run of taps going on — from the
  // * page itself, so that nothing of this machine's speed stands between the two
  await page.evaluate((selector) => {
    const observer = new MutationObserver(() => {
      const send = document.querySelector<HTMLElement>(selector);
      if(!send) return;
      observer.disconnect();
      send.click();
      (window as any).pressedOnArrival = true;
    });
    observer.observe(document.body, {subtree: true, childList: true, attributes: true});
  }, footerButton('confirm'));
  const continueButton = await center(page, footerButton('amount'));
  await page.mouse.click(continueButton.x, continueButton.y);
  await expect.poll(() => page.evaluate(() => (window as any).pressedOnArrival)).toBe(true);
  await page.waitForTimeout(SETTLED);
  expect(await sent(page)).toEqual([]);

  const send = await center(page, footerButton('confirm'));
  await page.mouse.click(send.x, send.y);
  await expect.poll(() => sent(page)).toEqual([LINK_NANOGRAMS]);
});

test('the wallet opened to send from a chat takes an Enter at once', async({page}) => {
  await prepare(page);
  await openStory(page, 'wallet/sendToUser');
  await expect.poll(() => amountFocused(page)).toBe(true);
  await page.keyboard.type('3');
  await page.keyboard.press('Enter');
  await expect.poll(() => sent(page)).toEqual(['3000000000']);
});

test('a connected app\'s request takes no tap of a run of taps on Sign, and a deliberate one signs', async({page}) => {
  await prepare(page);
  const story = 'wallet/tonConnect/signBinary';
  const sign = await whereItStands(page, story, sheetButton(-1));
  await pressThrough(page, story, () => page.mouse.click(sign.x, sign.y), () => page.locator(sheetButton(-1)).isVisible());
  const decline = page.locator(sheetButton(0));
  await expect(decline).toBeEnabled();

  await page.waitForTimeout(SETTLED);
  await page.mouse.click(sign.x, sign.y);
  await expect(decline).toBeDisabled();
});
