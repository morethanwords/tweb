// @vitest-environment ./src/tests/domEnv.ts
vi.mock('@lib/rootScope', async() => ({
  default: Object.assign((await import('@/tests/helpers/storiesRootScope')).default({
    appStoriesManager: {getStealthMode: async() => ({cooldown_until_date: Math.floor(Date.now() / 1000) + 3})}
  }), {dispatchEventSingle: () => {}})
}));
vi.mock('@components/popups/featureDetails', () => ({default: vi.fn()}));
vi.mock('@stores/premium', () => ({default: () => () => true}));
vi.mock('@stores/appState', async(importOriginal) => ({
  ...await importOriginal<typeof import('@stores/appState')>(),
  useAppConfig: () => ({stories_stealth_past_period: 300, stories_stealth_future_period: 1500})
}));

import {createMemo, createRoot} from 'solid-js';
import eachSecond from '@helpers/eachSecond';
import {applyLocalLangPack} from '@/tests/helpers/localLangPack';
import {slowModeTimer} from '@components/chat/utils';
import {RemainingTime} from '@components/remainingTime';
import showFeatureDetailsPopup from '@components/popups/featureDetails';
import showStoriesStealthModePopup from '@components/popups/storiesStealthMode';

const HOUR = 3600;
const DAY = 24 * HOUR;
const now = () => Math.floor(Date.now() / 1000);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 11, 24, 12, 0));
});
afterEach(() => {
  vi.useRealTimers();
});

test('a timer cancelled by its own callback does not go on', () => {
  const callback = vi.fn(() => cancel());
  const cancel = eachSecond(callback, false);
  vi.advanceTimersByTime(5000);
  expect(callback).toHaveBeenCalledTimes(1);
});

test('a countdown tells of its end once and stops', () => {
  const until = now() + 3;
  const onEnd = vi.fn();
  slowModeTimer(() => until - now(), onEnd);

  vi.advanceTimersByTime(2999);
  expect(onEnd).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(onEnd).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(5000);
  expect(onEnd).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);
});

test('the stealth mode can be turned on once its cooldown is over', async() => {
  await showStoriesStealthModePopup();
  const props = vi.mocked(showFeatureDetailsPopup).mock.calls[0][0];
  // * the open popup reads it anew only when told to. Checked outside of the root, which keeps an error to itself
  const [onClick, dispose] = createRoot((dispose) => [createMemo(() => props.buttons[0].onClick), dispose]);
  expect(onClick()).toBeUndefined();
  vi.advanceTimersByTime(3000);
  expect(onClick()).toBeInstanceOf(Function);
  dispose();
});

describe('the time left', () => {
  const show = (left: number) => {
    let time: () => unknown;
    // * the effects start once the root is made
    const dispose = createRoot((dispose) => {
      <RemainingTime finishTimestamp={now() + left}>{(value) => { time = value; return ''; }}</RemainingTime>;
      return dispose;
    });
    const text = () => {
      const value = time();
      return value instanceof Node ? value.textContent : value;
    };
    return {text, dispose};
  };

  beforeAll(applyLocalLangPack);

  test('goes on from days and hours to seconds, and stops at the end', () => {
    const {text, dispose} = show(DAY + 30 * 60);

    expect(text()).toBe('1 day');
    vi.advanceTimersByTime(HOUR * 1000);
    expect(text()).toBe('23 hours');
    vi.advanceTimersByTime(23 * HOUR * 1000);
    expect(text()).toBe('30:00');
    vi.advanceTimersByTime(1000);
    expect(text()).toBe('29:59');
    expect(vi.getTimerCount()).toBe(1);
    vi.advanceTimersByTime(HOUR * 1000);
    expect(vi.getTimerCount()).toBe(0);
    dispose();
  });
});
