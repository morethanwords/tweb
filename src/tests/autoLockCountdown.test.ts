// The worker locks the client once every tab has stayed idle for the "Auto-lock" time, counted from whichever comes
// last: the tabs going idle or the client being unlocked.

import {useAutoLock} from '@lib/mainWorker/useAutoLock';

const settings = vi.hoisted(() => ({passcode: {enabled: true, autoLockTimeoutMins: 1}}));

vi.mock('@lib/commonStateStorage', () => ({
  default: {get: async() => settings}
}));

const MINUTE = 60e3;

describe('auto-lock countdown', () => {
  let controls: ReturnType<typeof useAutoLock>;
  const onLock = vi.fn();

  beforeEach(() => {
    vi.useFakeTimers();
    onLock.mockClear();
    controls = useAutoLock({getPort: () => ({invokeVoid: () => {}}) as any, onLock});
  });

  afterEach(() => {
    controls.dispose();
    vi.useRealTimers();
  });

  test('tabs that go idle with the client unlocked lock it after the time', async() => {
    controls.setIsLocked(false);
    controls.setAreAllIdle(true);

    await vi.advanceTimersByTimeAsync(MINUTE - 1);
    expect(onLock).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(onLock).toHaveBeenCalledTimes(1);
  });

  test('a client unlocked while its tabs are idle already is locked after the time too', async() => {
    controls.setAreAllIdle(true);
    await vi.advanceTimersByTimeAsync(MINUTE * 2);
    expect(onLock, 'a locked client is not locked again').not.toHaveBeenCalled();

    controls.setIsLocked(false);
    await vi.advanceTimersByTimeAsync(MINUTE - 1);
    expect(onLock, 'counted from the unlock').not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(onLock).toHaveBeenCalledTimes(1);
  });

  test('a tab in use, a running activity or a lock stops the countdown', async() => {
    controls.setIsLocked(false);
    controls.setAreAllIdle(true);
    await vi.advanceTimersByTimeAsync(MINUTE / 2);
    controls.setAreAllIdle(false);
    await vi.advanceTimersByTimeAsync(MINUTE * 2);
    expect(onLock).not.toHaveBeenCalled();

    const tab = {} as MessageEventSource;
    controls.setAreAllIdle(true);
    controls.toggleUninteruptableActivity(tab, 'call', true);
    await vi.advanceTimersByTimeAsync(MINUTE * 2);
    expect(onLock).not.toHaveBeenCalled();
    controls.toggleUninteruptableActivity(tab, 'call', false);

    await vi.advanceTimersByTimeAsync(MINUTE / 2);
    controls.setIsLocked(true);
    await vi.advanceTimersByTimeAsync(MINUTE * 2);
    expect(onLock).not.toHaveBeenCalled();
  });
});
