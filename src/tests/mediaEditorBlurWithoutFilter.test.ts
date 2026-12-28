// @vitest-environment ./src/tests/domEnv.ts
import {beforeEach, expect, test, vi} from 'vitest';

const mocks = vi.hoisted(() => ({fastBlur: vi.fn()}));

vi.mock('@environment/canvasFilterSupport', () => ({default: false}));
vi.mock('@vendor/fastBlur', () => ({default: mocks.fastBlur}));

import BrushPainter from '@components/mediaEditor/canvas/brushPainter';

const contexts = new Map<HTMLCanvasElement, any>();

beforeEach(() => {
  mocks.fastBlur.mockReset();
  contexts.clear();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function(this: HTMLCanvasElement) {
    let ctx = contexts.get(this);
    if(!ctx) {
      ctx = {canvas: this};
      for(const method of [
        'clearRect', 'drawImage', 'save', 'restore', 'beginPath', 'moveTo', 'lineTo', 'quadraticCurveTo', 'stroke', 'arc', 'fill'
      ]) ctx[method] = vi.fn();
      contexts.set(this, ctx);
    }
    return ctx;
  } as any);
});

function makePainter(width: number, height: number) {
  const [targetCanvas, imageCanvas] = [0, 0].map(() => {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    return canvas;
  });
  const painter = new BrushPainter({targetCanvas, imageCanvas});
  painter.saveLastLine();
  return {painter, imageCanvas};
}

const line = (brush: string, blurAmount?: number) => ({brush, color: '#ffffff', size: 10, blurAmount, points: [[10, 10], [20, 20], [30, 30]] as [number, number][]});

/** The blur's radius as a share of the picture it was applied to */
function getBlurShare() {
  const [ctx, x, y, width, height, radius] = mocks.fastBlur.mock.lastCall!;
  expect([x, y]).toEqual([0, 0]);
  expect([width, height]).toEqual([ctx.canvas.width, ctx.canvas.height]);
  return radius / width;
}

test('the Blur brush blurs without ctx.filter: a blurred copy of the picture goes under the stroke', () => {
  const {painter, imageCanvas} = makePainter(1000, 500);

  painter.drawLine(line('blur'));

  const blurred = mocks.fastBlur.mock.lastCall![0];
  expect(blurred.drawImage.mock.calls[0][0]).toBe(imageCanvas);
  const stretched = [...contexts.values()].flatMap((ctx) => ctx.drawImage.mock.calls)
  .filter(([source]) => source === blurred.canvas);
  expect(stretched).toEqual([[blurred.canvas, 0, 0, 1000, 500]]);
});

test('the blur is as strong as ctx.filter\'s, on the screen and in a larger file', () => {
  makePainter(1000, 500).painter.drawLine(line('blur'));
  expect(getBlurShare()).toBeCloseTo(BrushPainter.defaultBlurAmount / 1000, 4);

  makePainter(2500, 1250).painter.drawLine(line('blur', 25));
  expect(getBlurShare()).toBeCloseTo(25 / 2500, 4);
});

test('a stroke smaller than the default radius is blurred by the default one', () => {
  makePainter(1000, 500).painter.drawLine(line('blur', 4));
  expect(getBlurShare()).toBeCloseTo(BrushPainter.defaultBlurAmount / 1000, 4);
});

test('other brushes blur nothing, however many strokes there are, and a Blur stroke after them blurs once', () => {
  const {painter} = makePainter(1000, 500);

  for(const brush of ['pen', 'arrow', 'pen']) painter.drawLine(line(brush));
  expect(mocks.fastBlur).not.toHaveBeenCalled();

  painter.previewLine(line('blur'));
  painter.previewLine(line('blur'));
  painter.drawLine(line('blur'));
  expect(mocks.fastBlur).toHaveBeenCalledTimes(1);
});

test('the next Blur stroke blurs what the one before it drew', () => {
  const {painter} = makePainter(1000, 500);

  painter.drawLine(line('blur'));
  painter.drawLine(line('blur'));
  expect(mocks.fastBlur).toHaveBeenCalledTimes(2);
});
