import {expect, Page} from '@playwright/test';
import {test} from './workerContext';
import {addFullScreenTarget, goFullScreen, preparePopupSandbox} from './popupSandbox.helpers';

declare global {
  interface Window {
    popupAnswer: 'confirmed' | 'cancelled';
  }
}

const QUESTION = '.popup-peer.active';

// * the same question a bot's request for the phone number asks; its answer is kept on the page
async function askQuestion(page: Page) {
  await page.evaluate(() => {
    window.popupAnswer = undefined;
    window.e2eImport('/src/components/confirmationPopup.ts').then(({default: confirmationPopup}) => {
      return confirmationPopup({
        titleLangKey: 'ShareYouPhoneNumberTitle',
        descriptionLangKey: 'AreYouSureShareMyContactInfoBot',
        button: {langKey: 'OK'}
      });
    }).then(() => window.popupAnswer = 'confirmed', () => window.popupAnswer = 'cancelled');
  });

  await page.locator(QUESTION).waitFor({state: 'attached'});
  // * its keys are listened to from the next task after it shows
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 50)));
}

const fullScreenElement = (page: Page) => page.evaluate(() => document.fullscreenElement?.tagName ?? null);
const answer = (page: Page) => page.evaluate(() => window.popupAnswer ?? null);

async function expectQuestionOnScreen(page: Page) {
  const question = page.locator(QUESTION);
  await expect(question).toBeVisible();
  const box = await question.locator('.popup-container').boundingBox();
  expect(box.width).toBeGreaterThan(100);
  expect(box.height).toBeGreaterThan(50);
  expect(await question.evaluate((popup) => {
    const {left, top, width, height} = popup.querySelector('.popup-container').getBoundingClientRect();
    return popup.contains(document.elementFromPoint(left + width / 2, top + height / 2));
  })).toBe(true);
}

for(const a11y of [false, true]) {
  const mode = a11y ? ' (keyboard layer)' : '';

  test(`a question asked over a frame in full screen takes the page out of it and is seen${mode}`, async({page}) => {
    await preparePopupSandbox(page, false, {a11y});
    await addFullScreenTarget(page, 'frame');
    await goFullScreen(page);

    await askQuestion(page);
    await expect.poll(() => fullScreenElement(page)).toBeNull();
    await expectQuestionOnScreen(page);
    expect(await answer(page)).toBeNull();

    await page.keyboard.press('Enter');
    await expect.poll(() => answer(page)).toBe('confirmed');
  });

  test(`a question asked over a block hidden in full screen takes the page out of it and is seen${mode}`, async({page}) => {
    await preparePopupSandbox(page, false, {a11y});
    await addFullScreenTarget(page, 'block');
    await goFullScreen(page);
    await page.evaluate(() => window.fullScreenTarget.style.display = 'none');

    await askQuestion(page);
    await expect.poll(() => fullScreenElement(page)).toBeNull();
    await expectQuestionOnScreen(page);
    expect(await answer(page)).toBeNull();
  });

  test(`a frame going full screen over an open question does not stay there${mode}`, async({page}) => {
    await preparePopupSandbox(page, false, {a11y});
    await addFullScreenTarget(page, 'frame');
    await askQuestion(page);
    await expectQuestionOnScreen(page);

    await page.keyboard.press('f');
    await expect.poll(() => page.evaluate(() => window.fullScreenEntries)).toEqual(['IFRAME', 'none']);
    await expectQuestionOnScreen(page);
    expect(await answer(page)).toBeNull();
  });

  test(`Enter does not answer a question that full screen covers${mode}`, async({page}) => {
    await preparePopupSandbox(page, false, {a11y});
    await addFullScreenTarget(page, 'frame');
    await goFullScreen(page);

    // * a browser that does not let the page leave full screen at once: the question stays covered
    await page.evaluate(() => {
      const stay = () => Promise.resolve();
      Object.assign(document, {exitFullscreen: stay, webkitExitFullscreen: stay, webkitCancelFullScreen: stay});
    });
    await askQuestion(page);
    expect(await fullScreenElement(page)).toBe('IFRAME');

    await page.keyboard.press('Enter');
    await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 300)));
    expect(await answer(page)).toBeNull();

    await page.evaluate(() => {
      for(const key of ['exitFullscreen', 'webkitExitFullscreen', 'webkitCancelFullScreen']) delete (document as any)[key];
      return document.exitFullscreen();
    });
    await expectQuestionOnScreen(page);
    await page.keyboard.press('Enter');
    await expect.poll(() => answer(page)).toBe('confirmed');
  });
}

test('a page of the in-app browser that is not shown holds no full screen', async({page}) => {
  await preparePopupSandbox(page, false);
  await addFullScreenTarget(page, 'block');
  await page.evaluate(async() => {
    const {openInAppBrowser} = await window.e2eImport('/src/components/browser.tsx');
    const content = document.createElement('div');
    content.append(document.getElementById('go-full-screen'), window.fullScreenTarget);
    openInAppBrowser({title: 'First', icon: document.createElement('span'), dispose: () => {}, content});
  });

  await goFullScreen(page);
  // * another page is shown in its place, as when a Mini App opens another one
  await page.evaluate(async() => {
    const {openInAppBrowser} = await window.e2eImport('/src/components/browser.tsx');
    openInAppBrowser({title: 'Second', icon: document.createElement('span'), dispose: () => {}, content: document.createElement('div')});
  });
  await expect.poll(() => fullScreenElement(page)).toBeNull();

  // * and the page in the background asking for it again
  await page.keyboard.press('f');
  await expect.poll(() => page.evaluate(() => window.fullScreenEntries)).toEqual(['DIV', 'none', 'DIV', 'none']);
});

test('a page of a minimized in-app browser holds no full screen', async({page}) => {
  await preparePopupSandbox(page, false);
  await addFullScreenTarget(page, 'block');
  await page.evaluate(async() => {
    const {openInAppBrowser} = await window.e2eImport('/src/components/browser.tsx');
    const content = document.createElement('div');
    content.append(document.getElementById('go-full-screen'), window.fullScreenTarget);
    openInAppBrowser({title: 'First', icon: document.createElement('span'), dispose: () => {}, content});
  });

  await page.getByRole('button', {name: 'Minimize'}).click();
  await page.keyboard.press('f');
  await expect.poll(() => page.evaluate(() => window.fullScreenEntries)).toEqual(['DIV', 'none']);
});
