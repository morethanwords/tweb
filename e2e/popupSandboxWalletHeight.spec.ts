import {expect, type Page} from '@playwright/test';
import {test} from './workerContext';
import {preparePopupSandbox} from './popupSandbox.helpers';

// The wallet window is as tall as what it shows. When that changes by itself — the history's first page comes in
// shorter than the placeholder rows that stood in for it, the wallet itself comes in after a spinner — the window eases
// to its new height instead of jumping to it, and a window that waits for its wallet never shows empty.

type HeightAnimation = {from: number, to: number};

async function openStory(page: Page, id: string) {
  // * the card and the gem have a flat look without WebGL: the software one here takes a third of a second a frame
  await page.addInitScript(() => {
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function(this: HTMLCanvasElement, type: string, ...args: any[]) {
      return /webgl/.test(type) ? null : getContext.call(this, type, ...args);
    } as typeof getContext;
  });
  await preparePopupSandbox(page, false);
  // * every height animation the window's screens are given from now on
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
  await openStory(page, 'wallet/history/loadingShort');
  // * the placeholder rows stand while the first page loads
  await page.locator('.popup.active [class*="skeleton"]').first().waitFor();
  const before = await windowHeight(page);
  await page.locator('.popup.active [data-wallet-amount-icon]').first().waitFor();
  await expect.poll(() => heightAnimations(page)).not.toEqual([]);
  // * eased from the placeholder rows' height down to the page's, and settled there
  const animation = (await heightAnimations(page)).slice(-1)[0];
  expect(animation.to).toBeLessThan(animation.from - 40);
  await expect.poll(() => windowHeight(page)).toBeCloseTo(before - (animation.from - animation.to), -1);
});

test('the wallet window that waits for its wallet shows a spinner, then eases to the wallet', async({page}) => {
  await openStory(page, 'wallet/status/loading');
  const container = page.locator('.popup.active .popup-container');
  await container.waitFor();
  // * never an empty window: what loads is said by the app's spinner
  const spinner = container.locator('.preloader-circular');
  await expect(spinner).toBeVisible();
  expect((await spinner.boundingBox()).width).toBeGreaterThan(10);
  const before = await windowHeight(page);

  await container.locator('[class*="actions"] button').first().waitFor();
  await expect.poll(() => heightAnimations(page)).not.toEqual([]);
  // * eased from the spinner's height up to the wallet's, and settled there
  const animation = (await heightAnimations(page)).slice(-1)[0];
  expect(animation.to).toBeGreaterThan(animation.from + 100);
  await expect.poll(() => windowHeight(page)).toBeCloseTo(before + (animation.to - animation.from), -1);
});
