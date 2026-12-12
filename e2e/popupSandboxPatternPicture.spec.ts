import {expect, Page} from '@playwright/test';
import {test} from './workerContext';
import {countPaintedPixels, preparePopupSandbox, waitForPageOutcome} from './popupSandbox.helpers';

declare global {
  interface Window {
    patternTest: {renderer?: any, canvas?: HTMLCanvasElement};
  }
}

const CANVAS_ID = 'pattern-picture-test';

const isPictureHeld = (page: Page) => page.evaluate(() => !!window.patternTest.renderer.sourcePromise);

const readCanvas = async(page: Page) => {
  const canvas = page.locator('#' + CANVAS_ID);
  const size = await canvas.evaluate((canvas: HTMLCanvasElement) => ({width: canvas.width, height: canvas.height}));
  return {...size, painted: await countPaintedPixels(canvas) > 100};
};

const run = async(page: Page, step: 'render' | 'resize') => {
  await page.evaluate(([step, id]) => {
    const state = window.patternTest;
    window.popupSandboxOutcome = undefined;
    const steps: Record<string, () => Promise<any>> = {
      render: async() => {
        const {default: ChatBackgroundPatternRenderer} = await window.e2eImport('/src/components/chat/patternRenderer.ts');
        const element = document.createElement('div');
        element.style.cssText = 'position: fixed; inset: 0 auto auto 0; width: 300px; height: 200px;';
        document.body.append(element);
        const renderer = state.renderer = ChatBackgroundPatternRenderer.getInstance({
          element,
          url: 'assets/img/pattern.svg',
          width: 300,
          height: 200
        });
        const canvas = state.canvas = renderer.createCanvas();
        canvas.id = id;
        element.append(canvas);
        await renderer.renderToCanvas(canvas);
      },
      resize: () => state.renderer.resize(400, 250)
    };

    steps[step]().then(
      () => {window.popupSandboxOutcome = {error: null};},
      (err) => {window.popupSandboxOutcome = {error: String(err)};}
    );
  }, [step, CANVAS_ID]);
  expect(await waitForPageOutcome(page, 15_000)).toBeNull();
};

test('a pattern lets its picture go once drawn, and loads it again to draw anew', async({page, browserName}) => {
  test.skip(browserName !== 'chromium', 'the documents are counted over CDP');
  await preparePopupSandbox(page, false);
  const cdp = await page.context().newCDPSession(page);
  const documents = async() => {
    await cdp.send('HeapProfiler.collectGarbage');
    return (await cdp.send('Memory.getDOMCounters')).documents;
  };

  await page.evaluate(() => window.patternTest = {});
  const before = await documents();

  await run(page, 'render');
  const dpr = await page.evaluate(() => Math.min(2, devicePixelRatio));
  expect(await readCanvas(page)).toEqual({width: 300 * dpr, height: 200 * dpr, painted: true});
  expect(await isPictureHeld(page)).toBe(true);
  expect(await documents()).toBeGreaterThan(before);

  await expect.poll(() => isPictureHeld(page), {timeout: 10_000}).toBe(false);
  await expect.poll(documents, {timeout: 5_000}).toBe(before);
  expect((await readCanvas(page)).painted).toBe(true);

  await run(page, 'resize');
  expect(await readCanvas(page)).toEqual({width: 400 * dpr, height: 250 * dpr, painted: true});
  expect(await isPictureHeld(page)).toBe(true);
  await expect.poll(() => isPictureHeld(page), {timeout: 10_000}).toBe(false);

  await run(page, 'resize');
  expect(await isPictureHeld(page)).toBe(false);

  await page.evaluate(() => window.patternTest.renderer.cleanup(window.patternTest.canvas));
});
