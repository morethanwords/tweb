import {expect} from '@playwright/test';
import {test} from './workerContext';
import {preparePopupSandbox} from './popupSandbox.helpers';

declare global {
  interface Window {
    couldGoBack: boolean;
  }
}

// * the tab's history is shared with its frames and limited (50 entries in Chromium): a frame that pushes more drives
// * the app's own entries out, and the app still has to be able to change its address - a reload that locks it goes
// * the same way
test('the app keeps changing its address after a frame filled the tab\'s history', async({page, browserName}) => {
  test.skip(browserName !== 'chromium', 'the history is the 50 entries Chromium keeps, and the queue is the Navigation API\'s');
  await preparePopupSandbox(page, false);
  await page.evaluate(async() => {
    const {default: appNavigationController} = await window.e2eImport('/src/components/appNavigationController.ts');
    const item = {type: 'popup' as const, onPop: (): void => {}};
    appNavigationController.pushItem(item);
    await new Promise((resolve) => setTimeout(resolve, 300));

    // * a frame of the page pushing entries of its own
    const frame = document.createElement('iframe');
    frame.srcdoc = '<p>A page of its own</p>';
    const loaded = new Promise((resolve) => frame.onload = resolve);
    document.body.append(frame);
    await loaded;
    for(let level = 1; level <= 60; ++level) frame.contentWindow.history.pushState({level}, '');
    // * the browser drops the oldest entries a moment later
    for(let tries = 0; tries < 40 && navigation.canGoBack; ++tries) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }

    window.couldGoBack = navigation.canGoBack;
    appNavigationController.removeItem(item);
    appNavigationController.overrideHash('after-the-frame');
  });

  expect(await page.evaluate(() => window.couldGoBack)).toBe(false);
  await expect.poll(() => page.evaluate(() => location.hash), {timeout: 3000}).toBe('#after-the-frame');
});
