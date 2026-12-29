// @vitest-environment ./src/tests/domEnv.ts
import ListenerSetter from '@helpers/listenerSetter';
import {createRoot} from 'solid-js';
import swipe from '@helpers/useSwipe';
import TDrag from '@lib/tchart/drag';

vi.mock('@lib/tchart/utils', () => ({isTouchDevice: () => false}));

function makeElement() {
  const element = document.createElement('div');
  document.body.append(element);
  onTestFinished(() => element.remove());
  return element;
}

test('a handle is dragged by the left button, not by the right one', () => {
  const element = makeElement(), onStart = vi.fn();
  const dispose = createRoot((dispose) => {
    swipe(element, () => ({onStart}));
    return dispose;
  });
  onTestFinished(dispose);

  element.dispatchEvent(new PointerEvent('pointerdown', {button: 2, bubbles: true}));
  expect(onStart).not.toHaveBeenCalled();
  element.dispatchEvent(new PointerEvent('pointerdown', {button: 0, bubbles: true}));
  expect(onStart).toHaveBeenCalledOnce();
});

test('a chart is dragged by the left button, not by the right one', () => {
  const element = makeElement(), onDragStart = vi.fn();
  new TDrag({$el: element, listenerSetter: new ListenerSetter(), useElForMove: true, onDragStart});

  element.dispatchEvent(new MouseEvent('mousedown', {button: 2, bubbles: true}));
  expect(onDragStart).not.toHaveBeenCalled();
  element.dispatchEvent(new MouseEvent('mousedown', {button: 0, bubbles: true}));
  expect(onDragStart).toHaveBeenCalledOnce();
});
