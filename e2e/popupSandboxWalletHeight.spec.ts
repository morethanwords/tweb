import {expect, type Page} from '@playwright/test';
import {test} from './workerContext';
import {preparePopupSandbox, withoutWebGL} from './popupSandbox.helpers';

type HeightAnimation = {from: number, to: number};

async function openStory(page: Page, id: string) {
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
  await openStory(page, 'wallet/history/loadingShort');
  await page.locator('.popup.active [class*="skeleton"]').first().waitFor();
  const before = await windowHeight(page);
  await page.locator('.popup.active [data-wallet-amount-icon]').first().waitFor();
  await expect.poll(() => heightAnimations(page)).not.toEqual([]);
  const animation = (await heightAnimations(page)).slice(-1)[0];
  expect(animation.to).toBeLessThan(animation.from - 40);
  await expect.poll(() => windowHeight(page)).toBeCloseTo(before - (animation.from - animation.to), -1);
});

test('the wallet window that waits for its wallet shows a spinner, then eases to the wallet', async({page}) => {
  await openStory(page, 'wallet/status/loading');
  const container = page.locator('.popup.active .popup-container');
  await container.waitFor();
  const spinner = container.locator('.preloader-circular');
  await expect(spinner).toBeVisible();
  expect((await spinner.boundingBox()).width).toBeGreaterThan(10);
  const before = await windowHeight(page);

  await container.locator('[class*="actions"] button').first().waitFor();
  await expect.poll(() => heightAnimations(page)).not.toEqual([]);
  const animation = (await heightAnimations(page)).slice(-1)[0];
  expect(animation.to).toBeGreaterThan(animation.from + 100);
  await expect.poll(() => windowHeight(page)).toBeCloseTo(before + (animation.to - animation.from), -1);
});
