import {expect, Page} from '@playwright/test';
import {test} from './workerContext';
import {countPaintedPixels, preparePopupSandbox, waitForPageOutcome} from './popupSandbox.helpers';

/*
 * A wallpaper's pattern is an SVG, and the browser keeps a loaded SVG picture as a whole document of
 * its own - up to 24 000 nodes for a cloud theme's pattern. The chat background and every theme
 * thumbnail held theirs for good: a fresh tab carried twelve of them, ~50 000 nodes, when its own
 * document had 1 500. The pattern renderer now lets the picture go a few seconds after it last drew
 * from it and loads it again for the next drawing. jsdom has no SVG pictures, so it is checked here.
 */

declare global {
  interface Window {
    patternTest: {renderer?: any, canvas?: HTMLCanvasElement};
  }
}

const CANVAS_ID = 'pattern-picture-test';

const isPictureHeld = (page: Page) => page.evaluate(() => !!window.patternTest.renderer.sourcePromise);

// * whether anything is drawn, and at what size
const readCanvas = async(page: Page) => {
  const canvas = page.locator('#' + CANVAS_ID);
  const size = await canvas.evaluate((canvas: HTMLCanvasElement) => ({width: canvas.width, height: canvas.height}));
  return {...size, painted: await countPaintedPixels(canvas) > 100};
};

// * started by a synchronous evaluate and polled, for the reason `openStory` gives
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
  // * the picture's own document, while it is drawn from
  expect(await isPictureHeld(page)).toBe(true);
  expect(await documents()).toBeGreaterThan(before);

  await expect.poll(() => isPictureHeld(page), {timeout: 10_000}).toBe(false);
  await expect.poll(documents, {timeout: 5_000}).toBe(before);
  // * what was drawn stays
  expect((await readCanvas(page)).painted).toBe(true);

  // * a resize draws at the new size from the picture loaded again, and lets it go again after
  await run(page, 'resize');
  expect(await readCanvas(page)).toEqual({width: 400 * dpr, height: 250 * dpr, painted: true});
  expect(await isPictureHeld(page)).toBe(true);
  await expect.poll(() => isPictureHeld(page), {timeout: 10_000}).toBe(false);

  // * a resize to the size it is drawn at loads nothing
  await run(page, 'resize');
  expect(await isPictureHeld(page)).toBe(false);

  await page.evaluate(() => window.patternTest.renderer.cleanup(window.patternTest.canvas));
});
