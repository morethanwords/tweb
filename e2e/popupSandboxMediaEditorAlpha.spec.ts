import {expect} from '@playwright/test';
import type {ColorRgba} from '@helpers/color';
import {test} from './workerContext';
import {preparePopupSandbox} from './popupSandbox.helpers';

// A picture with transparent parts goes through the media editor as it is: its half-transparent parts keep their
// colour (the editor's WebGL canvas takes what it draws as premultiplied, the picture is not), sharpening its edges
// does not colour them, and as it is sent as a JPEG, which has no alpha, it is drawn on white - while editing as well
// as in the JPEG, as an attachment is, not on black. Drawn by the browser's own WebGL here.

const COLOR = [100, 50, 200] as const;

test('a picture with transparent parts keeps its colours through the media editor, and goes on white as a JPEG', async({page, browserName}) => {
  await preparePopupSandbox(page);
  const hasWebGL = await page.evaluate(() => !!document.createElement('canvas').getContext('webgl'));
  // * a headless Firefox or WebKit may have no GL to give; Chromium's own is software
  test.skip(!hasWebGL && browserName !== 'chromium', 'no WebGL in this headless browser');

  const {drawn, edge, onWhite, sent, nearBlack} = await page.evaluate(async([r, g, b]) => {
    const {initWebGL} = await window.e2eImport('/src/components/mediaEditor/webgl/initWebGL.ts');
    const {draw} = await window.e2eImport('/src/components/mediaEditor/webgl/draw.ts');
    const {adjustmentsConfig} = await window.e2eImport('/src/components/mediaEditor/adjustments.ts');
    const {default: renderToImage} = await window.e2eImport('/src/components/mediaEditor/finalRender/renderToImage.ts');
    const {default: drawMediaToCanvas} = await window.e2eImport('/src/helpers/canvas/drawMediaToCanvas.ts');

    const width = 16, height = 16;
    const makeCanvas = () => {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      return canvas;
    };

    /** A picture of the colour: its left half at one opacity, its right half at another */
    const picture = (left: number, right: number, [red, green, blue]: readonly number[] = [r, g, b]) => {
      const canvas = makeCanvas();
      const context = canvas.getContext('2d');
      [left, right].forEach((opacity, i) => {
        context.fillStyle = `rgba(${red}, ${green}, ${blue}, ${opacity})`;
        context.fillRect(i * width / 2, 0, width / 2, height);
      });
      return canvas.toDataURL('image/png');
    };

    /** As the editor draws it, with nothing adjusted but what is given */
    const drawEdited = async(mediaSrc: string, options: {sharpen?: number, contrast?: number, onWhite?: boolean} = {}) => {
      const canvas = makeCanvas();
      const gl = canvas.getContext('webgl', {preserveDrawingBuffer: true});
      const payload = await initWebGL({gl, mediaSrc, mediaType: 'image', videoTime: 0});
      draw(gl, payload, {
        rotation: 0,
        scale: 1,
        translation: [0, 0],
        imageSize: [width, height],
        flip: [1, 1],
        ...Object.fromEntries(adjustmentsConfig.map(({key}: {key: string}) => [key, 0])),
        sharpen: options.sharpen ?? 0,
        contrast: options.contrast ?? 0,
        onWhite: options.onWhite
      });
      return canvas;
    };

    /** The pixels at `x` on either side of the picture's middle */
    const read = (image: HTMLCanvasElement | ImageBitmap, ...xs: number[]) => {
      const context = drawMediaToCanvas(image).getContext('2d');
      return xs.map((x) => [...context.getImageData(x, height / 2, 1, 1).data] as ColorRgba);
    };

    // * left: nothing; right: at half its opacity
    const halfTransparent = picture(0, 0.5);
    const plain = await drawEdited(halfTransparent);
    // * left: at less than half its opacity; right: opaque - sharpened, the two sides of the edge keep the colour
    const sharpened = await drawEdited(picture(121 / 255, 1), {sharpen: 1});
    const whitened = await drawEdited(halfTransparent, {onWhite: true});
    // * all but black, at an opacity on either side of the one where its premultiplied colour rounds to black: the
    // * two sides alike, with the contrast lowered (an adjustment of no colour is not defined)
    const darkened = await drawEdited(picture(127 / 255, 128 / 255, [1, 1, 1]), {contrast: -0.5, onWhite: true});

    // * as it is sent: a JPEG of the editor's layers - here of one not drawn on white, as where the picture does not
    // * reach (rounding at its edge): what it leaves transparent is white all the same
    const resultCanvas = makeCanvas();
    const rendered = await renderToImage({
      context: {editorState: {stickersLayersInfo: {}}, imageQuality: 1},
      scaledLayers: [],
      ctx: resultCanvas.getContext('2d'),
      imageCanvas: plain,
      brushCanvas: makeCanvas(),
      resultCanvas
    });
    const bitmap = await createImageBitmap(rendered.getResult().blob);

    // * a pixel of either half, and the two at the edge between them
    const halves = [width / 4, width * 3 / 4], edgeXs = [width / 2 - 1, width / 2];
    return {
      drawn: read(plain, ...halves),
      edge: read(sharpened, ...edgeXs),
      onWhite: read(whitened, ...halves),
      sent: read(bitmap, ...halves),
      nearBlack: read(darkened, ...halves)
    };
  }, COLOR);

  const expectPixel = (pixel: ColorRgba, expected: ColorRgba, tolerance: number) => {
    pixel.forEach((value, i) => expect(Math.abs(value - expected[i]), `${pixel} is ${expected}`).toBeLessThanOrEqual(tolerance));
  };

  const [r, g, b] = COLOR;
  // * half of the colour, half white
  const halfOnWhite = [...COLOR.map((channel) => Math.round((channel + 255) / 2)), 255] as ColorRgba;

  const white: ColorRgba = [255, 255, 255, 255];

  expectPixel(drawn[0], [0, 0, 0, 0], 0);
  expectPixel(drawn[1], [r, g, b, 128], 4);
  expectPixel(edge[0], [r, g, b, 121], 6);
  expectPixel(edge[1], [r, g, b, 255], 6);
  expectPixel(onWhite[0], white, 1);
  expectPixel(onWhite[1], halfOnWhite, 3);
  expectPixel(sent[0], white, 3);
  expectPixel(sent[1], halfOnWhite, 6);
  expectPixel(nearBlack[0], nearBlack[1], 3);
});
