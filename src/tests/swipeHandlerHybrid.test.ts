// @vitest-environment ./src/tests/domEnv.ts
vi.mock('@environment/touchSupport', () => ({default: true}));

import SwipeHandler from '@components/swipeHandler';
import {getSimulatedEvent} from '@helpers/dom/dispatchEvent';

const pointerDown = (target: HTMLElement, pointerType: 'mouse' | 'touch') =>
  target.dispatchEvent(Object.assign(getSimulatedEvent('pointerdown'), {pointerType}));

const mouse = (target: EventTarget, type: string, clientX: number) =>
  target.dispatchEvent(new MouseEvent(type, {bubbles: true, cancelable: true, clientX, clientY: 0}));

const touch = (target: EventTarget, type: string, clientX: number) =>
  target.dispatchEvent(Object.assign(getSimulatedEvent(type), {
    touches: type === 'touchend' ? [] : [{clientX, clientY: 0, pageX: clientX, pageY: 0, target}]
  }));

describe('a swipe on a laptop with a touch screen', () => {
  let element: HTMLElement, handler: SwipeHandler;
  const onSwipe = vi.fn(), onReset = vi.fn();

  beforeEach(() => {
    element = document.createElement('div');
    document.body.append(element);
    handler = new SwipeHandler({element, onSwipe, onReset});
  });

  afterEach(() => {
    handler.removeListeners();
    element.remove();
    vi.clearAllMocks();
  });

  test('is made with a mouse, until its button is let go', () => {
    pointerDown(element, 'mouse');
    mouse(element, 'mousedown', 10);
    mouse(document, 'mousemove', 40);
    expect(onSwipe).toHaveBeenLastCalledWith(30, 0, expect.anything());
    mouse(document, 'mouseup', 40);
    expect(onReset).toHaveBeenCalledOnce();
    mouse(document, 'mousemove', 90);
    expect(onSwipe).toHaveBeenCalledOnce();
  });

  test('is made with a finger, and the mouse events of its tap start none', () => {
    pointerDown(element, 'touch');
    touch(element, 'touchstart', 10);
    touch(document, 'touchmove', 25);
    expect(onSwipe).toHaveBeenLastCalledWith(15, 0, expect.anything());
    touch(document, 'touchend', 25);
    expect(onReset).toHaveBeenCalledOnce();

    mouse(element, 'mousedown', 25);
    mouse(document, 'mousemove', 60);
    expect(onSwipe).toHaveBeenCalledOnce();
  });
});
