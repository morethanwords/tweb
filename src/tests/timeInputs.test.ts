// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/langPackKeys';
import ListenerSetter from '@helpers/listenerSetter';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';

vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));

beforeAll(stubBrowserGlobals);

afterEach(() => {
  document.body.replaceChildren();
});

test.each([
  ['12', 23, 12 * 60 + 40],
  ['1234', 23, 12 * 60 + 34],
  ['245', 23, 2 * 60 + 45],
  ['2435', 47, 24 * 60 + 35]
])('typing %s over the hours of 16:40 with a maximum hour of %i', async(digits, maxHours, expected) => {
  const {createTimeInputs} = await import('@components/timeInputs');
  const time = createTimeInputs({listenerSetter: new ListenerSetter(), hours: 16, minutes: 40, maxHours});
  document.body.replaceChildren(time.hoursInputField.container, time.minutesInputField.container);
  time.hoursInputField.input.focus();
  time.hoursInputField.select();

  for(const digit of digits) {
    const input = document.activeElement as HTMLInputElement;
    input.setRangeText(digit, input.selectionStart!, input.selectionEnd!, 'end');
    input.dispatchEvent(new InputEvent('input', {bubbles: true, inputType: 'insertText', data: digit}));
  }

  expect(document.activeElement).toBe(time.minutesInputField.input);
  expect(time.minutesOfDay()).toBe(expected);
}, 60_000);
