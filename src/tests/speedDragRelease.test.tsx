// @vitest-environment ./src/tests/domEnv.ts
const controller = vi.hoisted(() => ({playbackRate: 1, addEventListener: () => {}, removeEventListener: () => {}}));
vi.mock('@components/appMediaPlaybackController', () => ({default: controller}));

import {createSpeedDragHandler} from '@lib/mediaPlayer/speedDragHandler';

let dispose: VoidFunction | undefined;

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  dispose?.();
  dispose = undefined;
  document.body.replaceChildren();
  vi.useRealTimers();
});

function pointer(target: EventTarget, type: string, {pointerId = 1, x = 0} = {}) {
  target.dispatchEvent(Object.assign(new MouseEvent(type, {bubbles: true, clientX: x, clientY: 0}), {pointerId}));
}

function hold({speed = 1, ms = 300} = {}) {
  controller.playbackRate = speed;
  const video = document.createElement('video');
  Object.defineProperty(video, 'paused', {value: false});
  video.playbackRate = speed;
  document.body.append(video);
  ({dispose} = createSpeedDragHandler({video, onShowSpeed: () => {}, onHideSpeed: () => {}}));
  pointer(video, 'pointerdown');
  vi.advanceTimersByTime(ms);
  return video;
}

test('holding speeds up the video alone, the speed kept for the next ones stays', () => {
  const video = hold();
  expect({video: video.playbackRate, kept: controller.playbackRate}).toEqual({video: 2, kept: 1});

  pointer(window, 'pointerup');
  expect({video: video.playbackRate, kept: controller.playbackRate}).toEqual({video: 1, kept: 1});
});

test('the viewer closed with the finger still down leaves the kept speed as it was', () => {
  hold();
  dispose!();
  vi.advanceTimersByTime(1000);
  expect(controller.playbackRate).toBe(1);
});

test('the viewer closed before the hold has counted speeds nothing up', () => {
  const video = hold({ms: 50});
  dispose!();
  vi.advanceTimersByTime(1000);
  expect({video: video.playbackRate, kept: controller.playbackRate}).toEqual({video: 1, kept: 1});
});

test('the hold ends when the browser takes the touch over', () => {
  const video = hold();
  pointer(window, 'pointercancel');
  expect({video: video.playbackRate, kept: controller.playbackRate}).toEqual({video: 1, kept: 1});
});

test('a second finger put down meanwhile does not make the held speed the usual one', () => {
  const video = hold();
  pointer(video, 'pointerdown', {pointerId: 2, x: 200});
  pointer(window, 'pointermove', {pointerId: 2, x: 210});
  pointer(window, 'pointerup', {pointerId: 2, x: 210});
  expect(video.playbackRate).toBe(2);
  pointer(window, 'pointerup');
  expect({video: video.playbackRate, kept: controller.playbackRate}).toEqual({video: 1, kept: 1});
});

test.each(['pointerup', 'pointercancel'])('a speed dragged to from one other than 1x goes back to it: %s', (end) => {
  const video = hold({speed: 1.5});
  pointer(window, 'pointermove', {x: 100});
  expect(video.playbackRate).toBe(2.5);
  pointer(window, end);
  expect({video: video.playbackRate, kept: controller.playbackRate}).toEqual({video: 1.5, kept: 1.5});
});
