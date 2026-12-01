/*
 * A tap with a brush puts one dot. The canvas took both a touch and a mouse press, and a browser follows
 * a tap with the mouse events it stands for: a tap drew two dots on one spot (a darker one with the
 * marker and the neon) and took two steps to undo.
 */
import {createMutable} from 'solid-js/store';
import {expect, test, vi} from 'vitest';

vi.mock('@environment/touchSupport', () => ({default: true}));
vi.mock('@components/mediaEditor/webgl/initWebGL', () => ({initWebGL: async(): Promise<undefined> => undefined}));
vi.mock('@components/mediaEditor/canvas/brushPainter', () => ({
  default: class {
    static defaultBlurAmount = 1;
    clear() {}
    saveLastLine() {}
    drawLine() {}
    previewLine() {}
    updateBlurredImage() {}
    async animateArrowBrush() {}
  }
}));

import BrushCanvas from '@components/mediaEditor/canvas/brushCanvas';
import {getSimulatedEvent} from '@helpers/dom/dispatchEvent';
import mountInMediaEditor from '@/tests/helpers/mediaEditorMount';

function mount() {
  const mediaState = createMutable({brushDrawnLines: [], history: [], flip: [1, 1], adjustments: {}} as any);
  const editorState = createMutable({
    canvasSize: [100, 100],
    mediaSize: [100, 100],
    pixelRatio: 1,
    finalTransform: {scale: 1, rotation: 0, translation: [0, 0], flip: [1, 1]},
    currentBrush: {color: '#ffffff', brush: 'brush', size: 10},
    currentTab: 'brush',
    isAdjusting: false,
    isMoving: false
  } as any);
  const actions = {pushToHistory: (item: unknown) => mediaState.history.push(item)};
  const root = mountInMediaEditor({editorState, mediaState, actions, mediaType: 'video'}, () => <BrushCanvas />);
  const canvas = root.querySelector('canvas');
  canvas.getBoundingClientRect = () => new DOMRect(0, 0, 100, 100);
  return {canvas, mediaState};
}

const at = {clientX: 30, clientY: 40, bubbles: true, cancelable: true};
const secondAt = {clientX: 70, clientY: 80, bubbles: true, cancelable: true};
const pointer = (type: string, point = at, isPrimary = true, pointerType = 'touch') => new PointerEvent(type, {...point, isPrimary, pointerType});
const touchAt = (type: string, touches = type === 'touchend' ? [] : [at]) => Object.assign(getSimulatedEvent(type), {
  touches,
  changedTouches: [touches[touches.length - 1] ?? at]
});

test('a tap puts one dot and one step to undo', () => {
  const {canvas, mediaState} = mount();

  // * what a browser sends for one tap on a touch screen
  canvas.dispatchEvent(pointer('pointerdown'));
  canvas.dispatchEvent(touchAt('touchstart'));
  canvas.dispatchEvent(pointer('pointerup'));
  canvas.dispatchEvent(touchAt('touchend'));
  canvas.dispatchEvent(new MouseEvent('mousedown', at));
  canvas.dispatchEvent(new MouseEvent('mouseup', at));
  canvas.dispatchEvent(new MouseEvent('click', at));

  expect(mediaState.brushDrawnLines).toHaveLength(1);
  expect(mediaState.brushDrawnLines[0].points).toHaveLength(1);
  expect(mediaState.history).toHaveLength(1);
});

test('a click puts one dot', () => {
  const {canvas, mediaState} = mount();

  // * what a browser sends for one click of a mouse
  canvas.dispatchEvent(pointer('pointerdown', at, true, 'mouse'));
  canvas.dispatchEvent(new MouseEvent('mousedown', at));
  canvas.dispatchEvent(pointer('pointerup', at, true, 'mouse'));
  canvas.dispatchEvent(new MouseEvent('mouseup', at));
  canvas.dispatchEvent(new MouseEvent('click', at));

  expect(mediaState.brushDrawnLines).toHaveLength(1);
  expect(mediaState.history).toHaveLength(1);
});

test('a second finger on the canvas leaves the dot of the first where it is', () => {
  const {canvas, mediaState} = mount();

  // * two fingers down and up without moving: a touch screen sends no mouse events for that
  canvas.dispatchEvent(pointer('pointerdown'));
  canvas.dispatchEvent(touchAt('touchstart'));
  canvas.dispatchEvent(pointer('pointerdown', secondAt, false));
  canvas.dispatchEvent(touchAt('touchstart', [at, secondAt]));
  canvas.dispatchEvent(pointer('pointerup', secondAt, false));
  canvas.dispatchEvent(touchAt('touchend', [at]));
  canvas.dispatchEvent(pointer('pointerup'));
  canvas.dispatchEvent(touchAt('touchend'));

  expect(mediaState.brushDrawnLines).toHaveLength(1);
  // * the canvas is 100 px square with nothing moved or scaled: a point is told from its centre
  expect(mediaState.brushDrawnLines[0].points).toEqual([[at.clientX - 50, at.clientY - 50]]);
  expect(mediaState.history).toHaveLength(1);
});

test('a finger on the canvas while the first is held elsewhere draws nothing', () => {
  const {canvas, mediaState} = mount();
  const errors: unknown[] = [];
  const onError = (e: ErrorEvent) => errors.push(e.error);
  window.addEventListener('error', onError);

  // * the first finger is down outside the canvas (on the toolbar), the second one lands on the canvas and both move
  const outside = {clientX: 300, clientY: 300, bubbles: true, cancelable: true};
  canvas.dispatchEvent(pointer('pointerdown', secondAt, false));
  canvas.dispatchEvent(touchAt('touchstart', [outside, secondAt]));
  document.dispatchEvent(touchAt('touchmove', [{...outside, clientX: 320}, {...secondAt, clientX: 90}]));
  canvas.dispatchEvent(pointer('pointerup', secondAt, false));
  document.dispatchEvent(touchAt('touchend', [outside]));
  window.removeEventListener('error', onError);

  expect(errors).toEqual([]);
  expect(mediaState.brushDrawnLines).toHaveLength(0);
  expect(mediaState.history).toHaveLength(0);
});
