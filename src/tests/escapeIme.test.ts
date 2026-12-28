// @vitest-environment ./src/tests/domEnv.ts
import {afterEach, expect, test, vi} from 'vitest';
import appNavigationController from '@components/appNavigationController';
import pressKey from '@/tests/helpers/pressKey';

const onEscape = vi.fn(() => false);

afterEach(() => {
  appNavigationController.removeByType('popup');
  onEscape.mockClear();
});

test('Escape that drops the word an input method is composing leaves the screen open', () => {
  appNavigationController.pushItem({type: 'popup', onPop: () => {}, onEscape});
  const input = document.createElement('input');
  document.body.append(input);

  pressKey(input, 'Escape', {isComposing: true, keyCode: 229});
  // WebKit: the composition is over by then
  pressKey(input, 'Escape', {keyCode: 229});
  expect(onEscape).not.toHaveBeenCalled();

  pressKey(input, 'Escape');
  expect(onEscape).toHaveBeenCalledTimes(1);
  input.remove();
});
