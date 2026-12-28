// @vitest-environment ./src/tests/domEnv.ts
import onDayChange from '@helpers/onDayChange';

const HOUR = 3600e3;

describe('onDayChange', () => {
  const callback = vi.fn();
  let dispose: () => void;

  beforeEach(() => {
    callback.mockClear();
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 24, 22, 0));
    dispose = onDayChange(callback);
  });

  afterEach(() => {
    dispose();
    vi.useRealTimers();
  });

  test('calls back at each midnight', () => {
    vi.advanceTimersByTime(2 * HOUR - 1);
    expect(callback).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(callback).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(24 * HOUR);
    expect(callback).toHaveBeenCalledTimes(2);
  });

  test('calls back once when the tab is come back to after a sleep through midnight', () => {
    vi.setSystemTime(new Date(2026, 11, 25, 9, 0));
    window.dispatchEvent(new Event('focus'));
    window.dispatchEvent(new Event('focus'));
    expect(callback).toHaveBeenCalledTimes(1);

    // * the next midnight is counted from the new time
    vi.advanceTimersByTime(15 * HOUR);
    expect(callback).toHaveBeenCalledTimes(2);
  });

  test('coming back on the same day, or after it is disposed, does nothing', () => {
    window.dispatchEvent(new Event('focus'));
    expect(callback).not.toHaveBeenCalled();

    dispose();
    vi.setSystemTime(new Date(2026, 11, 25, 9, 0));
    window.dispatchEvent(new Event('focus'));
    vi.advanceTimersByTime(48 * HOUR);
    expect(callback).not.toHaveBeenCalled();
  });
});
