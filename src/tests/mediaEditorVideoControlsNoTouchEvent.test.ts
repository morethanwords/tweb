import {afterEach, beforeEach, expect, test, vi} from 'vitest';

vi.mock('@components/tooltip', () => ({default: vi.fn()}));
vi.mock('@components/mediaEditor/context', () => ({SetVideoTimeFlags: {}, useMediaEditorContext: vi.fn()}));
vi.mock('@components/mediaEditor/canvas/useVideoControlsCanvas', () => ({default: vi.fn()}));

import {getPositionInCropper, HANDLE_WIDTH_PX} from '@components/mediaEditor/canvas/videoControls';

let savedTouchEvent: unknown;

beforeEach(() => {
  savedTouchEvent = (globalThis as any).TouchEvent;
  delete (globalThis as any).TouchEvent;
});

afterEach(() => {
  (globalThis as any).TouchEvent = savedTouchEvent;
});

function makeCropper() {
  const cropper = document.createElement('div');
  cropper.getBoundingClientRect = () => ({left: 100, width: 200 + 2 * HANDLE_WIDTH_PX} as DOMRect);
  return cropper;
}

test('a mouse on the timeline is placed where it is in a browser without TouchEvent', () => {
  expect(typeof (globalThis as any).TouchEvent).toBe('undefined');

  let position: number;
  expect(() => position = getPositionInCropper(new MouseEvent('click', {clientX: 100 + HANDLE_WIDTH_PX + 50}), makeCropper())).not.toThrow();
  expect(position).toBe(0.25);
});

test('a touch on the timeline is placed by the finger that moved', () => {
  const touch = Object.assign(new Event('touchmove'), {
    touches: [] as any[],
    changedTouches: [{clientX: 100 + HANDLE_WIDTH_PX + 150}]
  });

  let position: number;
  expect(() => position = getPositionInCropper(touch as any as TouchEvent, makeCropper())).not.toThrow();
  expect(position).toBe(0.75);
});
