// @vitest-environment ./src/tests/domEnv.ts
import {expect, test, vi} from 'vitest';
import RangeSelector from '@components/rangeSelector';
import pause from '@helpers/schedulers/pause';

class SnappingRange extends RangeSelector {
  protected scrub(event: Parameters<RangeSelector['scrub']>[0]) {
    return super.scrub(event, (value) => Math.abs(value - 50) < 5 ? 50 : value);
  }
}

test('the native slider dragged along does not move what was scrubbed, up to its last input after the release', async() => {
  const range = new SnappingRange({step: 1, min: 0, max: 100});
  const onScrub = vi.fn();
  range.setListeners();
  range.setHandlers({onScrub});
  range.container.getBoundingClientRect = () => new DOMRect(0, 0, 100, 10);
  document.body.append(range.container);
  const input = range.container.querySelector('input')!;
  const nativeInput = (value: number) => {
    input.value = '' + value;
    input.dispatchEvent(new Event('input', {bubbles: true}));
  };

  input.dispatchEvent(new MouseEvent('mousedown', {bubbles: true, button: 0, clientX: 47}));
  const scrubs = onScrub.mock.calls.length;
  expect(onScrub).toHaveBeenLastCalledWith(50);
  nativeInput(47);
  document.dispatchEvent(new MouseEvent('mouseup', {bubbles: true}));
  nativeInput(47);
  expect(onScrub, 'no seek of the native slider\'s own').toHaveBeenCalledTimes(scrubs);
  expect(range.value).toBe(50);
  expect(range.container.querySelector<HTMLElement>('.progress-line__filled')!.style.width).toBe('50%');

  await pause(0);
  nativeInput(51);
  expect(onScrub).toHaveBeenLastCalledWith(51);

  input.dispatchEvent(new MouseEvent('mousedown', {bubbles: true, button: 0, clientX: 20}));
  range.removeListeners();
  range.setListeners();
  range.setHandlers({onScrub});
  nativeInput(52);
  expect(onScrub, 'listeners replaced during a drag').toHaveBeenLastCalledWith(52);

  range.removeListeners();
  range.container.remove();
});

test('a touch the system cancels lets the slider go: the keyboard moves it again', async() => {
  const range = new RangeSelector({step: 1, min: 0, max: 100});
  const onScrub = vi.fn();
  range.setListeners();
  range.setHandlers({onScrub});
  range.container.getBoundingClientRect = () => new DOMRect(0, 0, 100, 10);
  document.body.append(range.container);
  const input = range.container.querySelector('input')!;
  const touch = (type: string) => {
    const event = new Event(type, {bubbles: true, cancelable: true});
    const touches = [{clientX: 30, clientY: 5}];
    Object.assign(event, {touches: type === 'touchcancel' ? [] : touches, changedTouches: touches});
    input.dispatchEvent(event);
  };

  touch('touchstart');
  expect(onScrub).toHaveBeenLastCalledWith(30);
  touch('touchcancel');
  await pause(0);
  input.value = '31';
  input.dispatchEvent(new Event('input', {bubbles: true}));
  expect(onScrub).toHaveBeenLastCalledWith(31);

  range.removeListeners();
  range.container.remove();
});
