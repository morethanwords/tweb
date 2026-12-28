import {expect, type Page} from '@playwright/test';
import {test} from './workerContext';
import {addFullScreenTarget, goFullScreen, openStory, preparePopupSandbox, withoutWebGL} from './popupSandbox.helpers';

const SETTLED = 800;

test.describe('wallet height transitions', () => {
  type HeightAnimation = {from: number, to: number};

  async function openAnimatedStory(page: Page, id: string) {
    await withoutWebGL(page);
    await preparePopupSandbox(page, false);
    await page.evaluate(() => {
      const animations: HeightAnimation[] = (window as any).walletHeightAnimations = [];
      const animate = Element.prototype.animate;
      Element.prototype.animate = function(this: Element, keyframes: Keyframe[], options?: number | KeyframeAnimationOptions) {
        const heights = Array.isArray(keyframes) ? keyframes.map((keyframe) => parseFloat(keyframe.height as string)) : [];
        if(this.matches('.popup [class*="screens"]') && heights.length === 2 && heights.every(Number.isFinite)) {
          animations.push({from: heights[0], to: heights[1]});
        }

        return animate.call(this, keyframes, options);
      };
    });
    await page.evaluate((id) => {
      void window.popupSandbox.open(id);
    }, id);
  }

  const heightAnimations = (page: Page) => page.evaluate(() => (window as any).walletHeightAnimations as HeightAnimation[]);

  const windowHeight = (page: Page) => page.locator('.popup.active .popup-container').evaluate((element) => element.getBoundingClientRect().height);

  test('the wallet window eases to a history shorter than its placeholder rows', async({page}) => {
    await openAnimatedStory(page, 'wallet/history/loadingShort');
    await page.locator('.popup.active [class*="skeleton"]').first().waitFor();
    const before = await windowHeight(page);
    await page.locator('.popup.active [data-wallet-amount-icon]').first().waitFor();
    await expect.poll(() => heightAnimations(page)).not.toEqual([]);
    const animation = (await heightAnimations(page)).slice(-1)[0];
    expect(animation.to).toBeLessThan(animation.from - 40);
    await expect.poll(() => windowHeight(page)).toBeCloseTo(before - (animation.from - animation.to), -1);
  });

  test('the wallet window that waits for its wallet shows a spinner, then eases to the wallet', async({page}) => {
    await openAnimatedStory(page, 'wallet/status/loading');
    const container = page.locator('.popup.active .popup-container');
    await container.waitFor();
    const spinner = container.locator('.preloader-circular');
    await expect(spinner).toBeVisible();
    expect((await spinner.boundingBox())!.width).toBeGreaterThan(10);
    const before = await windowHeight(page);

    await container.locator('[class*="actions"] button').first().waitFor();
    await expect.poll(() => heightAnimations(page)).not.toEqual([]);
    const animation = (await heightAnimations(page)).slice(-1)[0];
    expect(animation.to).toBeGreaterThan(animation.from + 100);
    await expect.poll(() => windowHeight(page)).toBeCloseTo(before + (animation.to - animation.from), -1);
  });
});

test.describe('wallet answers that come after the person went on', () => {
  const popups = (page: Page) => page.locator('.popup.active');
  const screen = (page: Page, name: string) => page.locator(`.popup.active [data-screen="${name}"]:not([hidden])`);
  const answer = (page: Page) => page.evaluate(() => (window as any).answerWallet());
  // * the placeholder rows are of the same class, but no buttons
  const transfers = (page: Page) => screen(page, 'main').locator('.transaction-row[role="button"]');

  async function open(page: Page, story: string) {
    await withoutWebGL(page);
    await preparePopupSandbox(page, false);
    expect(await openStory(page, story)).toBeNull();
  }

  /** The first transfer is a user's, whose address waits for `answerWallet`; the fourth an address's, whose owner waits for `answerWalletOwner` */
  async function holdRecipients(page: Page) {
    await page.evaluate(async() => {
      const [{getMockManagers}, {walletSandboxAddress, walletSandboxPublicKey}] = await Promise.all([
        window.e2eImport('/src/components/popupSandbox/environment.ts'),
        window.e2eImport('/src/components/popupSandbox/fixtures.ts')
      ]);
      const answered = new Promise<void>((resolve) => (window as any).answerWallet = resolve);
      const ownerAnswered = new Promise<void>((resolve) => (window as any).answerWalletOwner = resolve);
      getMockManagers().override({appWalletManager: {
        getUserAddress: async() => {
          await answered;
          return {_: 'walletUserAddress', pFlags: {}, address: walletSandboxAddress, public_key: walletSandboxPublicKey};
        },
        getAddressOwner: () => ownerAnswered
      }});
    });
  }

  async function openTransfer(page: Page, index: number) {
    await transfers(page).nth(index).click();
    await expect(popups(page)).toHaveCount(2);
  }

  async function sendFromTransfer(page: Page, index: number) {
    await openTransfer(page, index);
    await popups(page).last().getByRole('button', {name: 'Send', exact: true}).click();
    await expect(popups(page)).toHaveCount(1);
  }

  test('a send from a transfer\'s details does not cover the screen gone to while its address was asked for', async({page}) => {
    await open(page, 'wallet/main');
    await holdRecipients(page);
    await sendFromTransfer(page, 0);

    await screen(page, 'main').locator('[class*="actions"] button').first().click();
    await expect(screen(page, 'receive')).toBeVisible();
    await answer(page);
    await page.waitForTimeout(SETTLED);
    await expect(page.locator('.popup.active [data-screen="amount"]')).toHaveCount(0);
    await expect(screen(page, 'receive')).toBeVisible();
  });

  test('nor does it come under the details of another transfer', async({page}) => {
    await open(page, 'wallet/main');
    await holdRecipients(page);
    await sendFromTransfer(page, 0);
    await openTransfer(page, 3);

    await answer(page);
    await page.waitForTimeout(SETTLED);
    await expect(page.locator('.popup.active [data-screen="amount"]')).toHaveCount(0);
    await expect(popups(page)).toHaveCount(2);
  });

  test('of the sends from two transfers\' details the last one opens, whichever address comes first', async({page}) => {
    await open(page, 'wallet/main');
    await holdRecipients(page);
    await sendFromTransfer(page, 0);
    await sendFromTransfer(page, 3);

    await answer(page);
    await page.waitForTimeout(SETTLED);
    await page.evaluate(() => (window as any).answerWalletOwner());
    const address = await page.evaluate(async() => {
      const {walletSandboxOtherAddress} = await window.e2eImport('/src/components/popupSandbox/fixtures.ts');
      return walletSandboxOtherAddress;
    });
    await expect(screen(page, 'amount').locator(`[aria-label="${address}"]`)).toBeVisible();
    await expect(page.locator('.popup.active [data-screen="amount"]')).toHaveCount(1);
  });
});

test.describe('wallet press hold guards', () => {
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
    const box = (await page.locator(selector).boundingBox())!;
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
});
