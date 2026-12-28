import {expect, type Page} from '@playwright/test';
import {test} from './workerContext';
import {openMediaEditor, preparePopupSandbox} from './popupSandbox.helpers';

const WIDE = {width: 1280, height: 900};

/** A square cut out of the photo, a tall one, `drag` pixels away from its middle, with the window resized before it is taken: the picture, 32 pixels a side */
async function cropSquare(page: Page, drag: number, sizes: {width: number, height: number}[]) {
  await page.setViewportSize(WIDE);
  const editor = await openMediaEditor(page);
  await editor.getByRole('tab', {name: 'Crop', exact: true}).click();
  await editor.getByRole('button', {name: 'Square', exact: true}).click();
  const canvas = (await editor.locator('canvas').first().boundingBox())!;
  const x = canvas.x + canvas.width / 2, y = canvas.y + canvas.height / 2;
  await page.waitForTimeout(500);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + drag, {steps: 10});
  await page.mouse.up();
  // the photo comes back into the frame with an animation
  await page.waitForTimeout(800);

  for(const size of sizes) {
    await page.setViewportSize(size);
    await page.waitForTimeout(500);
  }

  await editor.getByRole('button', {name: 'Done', exact: true}).click();
  await expect(editor).toHaveCount(0, {timeout: 60_000});
  const result = page.getByRole('dialog', {name: 'Send Photo', exact: true}).locator('img.popup-item-media, .popup-item-media img, .popup-item-media canvas, img').first();
  await expect(result).toBeVisible();
  return result.evaluate(async(element: HTMLImageElement | HTMLCanvasElement) => {
    if(element instanceof HTMLImageElement) await element.decode();
    const small = document.createElement('canvas');
    small.width = small.height = 32;
    const context = small.getContext('2d')!;
    context.drawImage(element, 0, 0, 32, 32);
    const [w, h] = element instanceof HTMLImageElement ? [element.naturalWidth, element.naturalHeight] : [element.width, element.height];
    return {ratio: w / h, pixels: [...context.getImageData(0, 0, 32, 32).data]};
  });
}

function difference(a: number[], b: number[]) {
  return a.reduce((sum, value, i) => sum + Math.abs(value - b[i]), 0) / a.length;
}

test('a crop taken after the window has changed its size is the one that was set', async({page, browserName}) => {
  test.setTimeout(300_000);
  await preparePopupSandbox(page);
  const hasWebGL = await page.evaluate(() => !!document.createElement('canvas').getContext('webgl'));
  // * a headless Firefox or WebKit may have no GL to give; Chromium's own is software
  test.skip(!hasWebGL && browserName !== 'chromium', 'no WebGL in this headless browser');
  const still = await cropSquare(page, 200, []);
  expect(still.ratio).toBeCloseTo(1, 1);
  const middle = await cropSquare(page, 0, []);
  expect(difference(still.pixels, middle.pixels)).toBeGreaterThan(8);
  for(const sizes of [[{width: 800, height: 600}], [{width: 700, height: 900}, {width: 1100, height: 700}]]) {
    const resized = await cropSquare(page, 200, sizes);
    expect(resized.ratio).toBeCloseTo(1, 1);
    const off = difference(still.pixels, resized.pixels);
    expect(off).toBeLessThan(6);
  }
});

test('what is blurred at the edge of a picture cannot be read there', async({page}) => {
  await preparePopupSandbox(page);
  test.skip(await page.evaluate(() => !('filter' in CanvasRenderingContext2D.prototype)), 'no blur on a canvas in this browser');

  // * how much two neighbouring stripes of the picture, black and white, differ `y` pixels from its upper edge
  const contrast = await page.evaluate(async() => {
    const {default: BrushPainter} = await window.e2eImport('/src/components/mediaEditor/canvas/brushPainter.ts');
    const width = 800, height = 600, stripe = 8;
    const makeCanvas = () => Object.assign(document.createElement('canvas'), {width, height});
    const picture = makeCanvas(), context = picture.getContext('2d')!;
    for(let x = 0; x < width; x += stripe) {
      context.fillStyle = x % (stripe * 2) ? '#fff' : '#000';
      context.fillRect(x, 0, stripe, height);
    }

    const strokes = makeCanvas();
    const painter = new BrushPainter({targetCanvas: strokes, imageCanvas: picture});
    painter.saveLastLine();
    painter.drawLine({brush: 'blur', color: '#fff', size: 100, blurAmount: 25, points: [[100, 30], [300, 30], [500, 30], [700, 30]]});
    context.drawImage(strokes, 0, 0);
    const at = (x: number, y: number) => context.getImageData(x, y, 1, 1).data[0];
    return [0, 10, 30, 300].map((y) => Math.abs(at(404, y) - at(412, y)));
  });

  const [untouched, ...blurred] = contrast.reverse();
  expect(untouched).toBe(255);
  for(const value of blurred) expect(value).toBeLessThan(5);
});
