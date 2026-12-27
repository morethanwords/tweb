// @vitest-environment ./src/tests/domEnv.ts
import {useAutoLock} from '@lib/mainWorker/useAutoLock';
import {announceAutoLockTime} from '@config/broadcastChannel';
import pause from '@helpers/schedulers/pause';
import {installWebLocks, removeWebLocks} from '@/tests/helpers/webLocks';
import {SiteBroadcastChannel} from '@/tests/helpers/siteBroadcastChannel';

const settings = vi.hoisted(() => ({passcode: {enabled: true, autoLockTimeoutMins: 1}}));
const storage = vi.hoisted(() => ({unreadable: false, hangs: false, readFor: 0}));

vi.mock('@lib/commonStateStorage', () => ({
  default: {
    get: async() => {
      if(storage.hangs) await new Promise(() => {});
      if(storage.readFor) await pause(storage.readFor);
      return storage.unreadable ? undefined : settings;
    }
  }
}));

const MINUTE = 60e3;
// * a lock is granted in a task of its own, a moment later: with fake timers, a millisecond or a few
const GRANTED = 10;

describe('auto-lock countdown', () => {
  const started: ReturnType<typeof useAutoLock>[] = [];
  const onLock = vi.fn();
  const startWorker = (lock = onLock) => {
    const worker = useAutoLock({getPort: () => ({invokeVoid: () => {}}) as any, onLock: lock});
    started.push(worker);
    return worker;
  };

  const expectLockNow = async() => {
    await vi.advanceTimersByTimeAsync(GRANTED);
    expect(onLock).toHaveBeenCalledTimes(1);
  };
  const expectLockIn = async(ms: number, sooner = 'not sooner') => {
    await vi.advanceTimersByTimeAsync(ms - 1);
    expect(onLock, sooner).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await expectLockNow();
  };

  let controls: ReturnType<typeof useAutoLock>;
  const unlockIdle = () => {
    controls.setIsLocked(false);
    controls.setAreAllIdle(true);
  };

  beforeEach(() => {
    settings.passcode.autoLockTimeoutMins = 1;
    storage.unreadable = storage.hangs = false;
    storage.readFor = 0;
    vi.useFakeTimers();
    vi.stubGlobal('BroadcastChannel', SiteBroadcastChannel);
    installWebLocks();
    onLock.mockClear();
    controls = startWorker();
  });

  afterEach(() => {
    started.splice(0).forEach((worker) => worker.dispose());
    removeWebLocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  test('tabs that go idle with the client unlocked lock it after the time', async() => {
    controls.setIsLocked(false);
    controls.setAreAllIdle(false);
    await vi.advanceTimersByTimeAsync(MINUTE * 2);
    controls.setAreAllIdle(true);

    await expectLockIn(MINUTE);
  });

  test('a client unlocked while its tabs are idle already is locked after the time too', async() => {
    controls.setAreAllIdle(true);
    await vi.advanceTimersByTimeAsync(MINUTE * 2);
    expect(onLock, 'a locked client is not locked again').not.toHaveBeenCalled();

    controls.setIsLocked(false);
    await expectLockIn(MINUTE, 'counted from the unlock');
  });

  test('a tab in use, a running activity or a lock stops the countdown', async() => {
    unlockIdle();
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

  const startOtherWorker = (inUse = false) => {
    const other = startWorker(vi.fn());
    inUse && other.setAreAllIdle(false);
    return other;
  };

  const unlockBesideOtherInUse = async(ms: number) => {
    const other = startOtherWorker(true);
    unlockIdle();
    await vi.advanceTimersByTimeAsync(ms);
    return other;
  };
  const TAB = {} as MessageEventSource;
  const otherWorkerUse = {
    'a tab in use': {
      start: (other: ReturnType<typeof useAutoLock>) => other.setAreAllIdle(false),
      end: (other: ReturnType<typeof useAutoLock>) => other.setAreAllIdle(true)
    },
    'a call': {
      start: (other: ReturnType<typeof useAutoLock>) => other.toggleUninteruptableActivity(TAB, 'call', true),
      end: (other: ReturnType<typeof useAutoLock>) => other.toggleUninteruptableActivity(TAB, 'call', false)
    }
  };

  test.each(Object.keys(otherWorkerUse) as (keyof typeof otherWorkerUse)[])('%s under another worker keeps the site unlocked, until it has ended for the time', async(use) => {
    const other = startOtherWorker();
    otherWorkerUse[use].start(other);
    unlockIdle();

    await vi.advanceTimersByTimeAsync(MINUTE * 5.5);
    expect(onLock, 'in use').not.toHaveBeenCalled();

    otherWorkerUse[use].end(other);
    await expectLockIn(MINUTE, 'counted from its end');
  });

  test('a tab of another worker left shortly before this one\'s time is up keeps the site unlocked for its own time', async() => {
    const other = await unlockBesideOtherInUse(MINUTE - 10e3);

    other.setAreAllIdle(true);
    await expectLockIn(MINUTE, 'counted from when it was left');
  });

  test.each([false, true])('a tab of another worker that comes in use while this one waits for the site keeps it unlocked (the worker started then: %s)', async(startedThen) => {
    const inUse = startOtherWorker(true);
    let other = startedThen ? undefined : startOtherWorker();
    other?.setAreAllIdle(false);
    other?.setAreAllIdle(true);
    unlockIdle();

    await vi.advanceTimersByTimeAsync(MINUTE * 1.5);
    other ??= startOtherWorker();
    other.setAreAllIdle(false);
    inUse.setAreAllIdle(true);
    await vi.advanceTimersByTimeAsync(MINUTE * 3);
    expect(onLock, 'in use').not.toHaveBeenCalled();

    other.setAreAllIdle(true);
    await expectLockIn(MINUTE, 'counted from its end');
  });

  test('a worker closed while its tab is in use no longer keeps the site unlocked', async() => {
    const other = await unlockBesideOtherInUse(MINUTE * 1.5);
    expect(onLock).not.toHaveBeenCalled();

    other.dispose();
    await expectLockNow();
  });

  test('a tab of another worker that comes in use while the lock is being decided keeps the site unlocked', async() => {
    storage.readFor = 100;
    unlockIdle();

    await vi.advanceTimersByTimeAsync(MINUTE + 100 + GRANTED + 50);
    startOtherWorker(true);
    await vi.advanceTimersByTimeAsync(MINUTE * 2);
    expect(onLock).not.toHaveBeenCalled();
  });

  test('the auto-lock time shortened in a tab of another worker counts for the tabs left before', async() => {
    settings.passcode.autoLockTimeoutMins = 5;
    const other = startOtherWorker(true);
    other.setAreAllIdle(true);
    controls.setIsLocked(false);
    controls.setAreAllIdle(false);
    await vi.advanceTimersByTimeAsync(MINUTE);

    settings.passcode.autoLockTimeoutMins = 1;
    controls.setAreAllIdle(true);
    await expectLockIn(MINUTE);
  });

  test('the auto-lock time shortened in a tab after this worker has asked for the site counts for the tabs of another worker left before', async() => {
    settings.passcode.autoLockTimeoutMins = 5;
    const other = await unlockBesideOtherInUse(MINUTE * 6);
    other.setAreAllIdle(true);
    await vi.advanceTimersByTimeAsync(MINUTE * 2);

    settings.passcode.autoLockTimeoutMins = 1;
    announceAutoLockTime();
    await expectLockNow();
  });

  test('the auto-lock time lengthened in a tab of another worker meanwhile counts for this one\'s tabs', async() => {
    const other = await unlockBesideOtherInUse(MINUTE * 1.5);

    settings.passcode.autoLockTimeoutMins = 5;
    other.dispose();
    await expectLockIn(MINUTE * 3.5, 'counted from when this one\'s tabs were left');
  });

  test('the auto-lock turned off in a tab of another worker meanwhile does not lock', async() => {
    const other = await unlockBesideOtherInUse(MINUTE * 2.5);

    settings.passcode.autoLockTimeoutMins = 0;
    other.setAreAllIdle(true);
    await vi.advanceTimersByTimeAsync(MINUTE * 5);
    expect(onLock).not.toHaveBeenCalled();
  });

  test('a worker whose tabs were left with the auto-lock off does not keep the site unlocked once it is on', async() => {
    settings.passcode.autoLockTimeoutMins = 0;
    const other = startOtherWorker(true);
    await vi.advanceTimersByTimeAsync(MINUTE);
    other.setAreAllIdle(true);
    await vi.advanceTimersByTimeAsync(MINUTE * 2);

    settings.passcode.autoLockTimeoutMins = 1;
    unlockIdle();
    await expectLockIn(MINUTE);
  });

  test('settings that cannot be read when the time is up still lock', async() => {
    unlockIdle();
    await vi.advanceTimersByTimeAsync(MINUTE / 2);
    storage.unreadable = true;
    await expectLockIn(MINUTE / 2);
  });

  test('a read of the settings that hangs does not keep the site from locking', async() => {
    unlockIdle();
    await vi.advanceTimersByTimeAsync(MINUTE / 2);
    storage.hangs = true;
    await vi.advanceTimersByTimeAsync(MINUTE / 2 - 1);
    expect(onLock, 'not sooner than the time').not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(onLock).toHaveBeenCalledTimes(1);
  });

  test('a worker whose tab has been in use since it started keeps it for the time read then, if it cannot be read when the tab is left', async() => {
    const other = await unlockBesideOtherInUse(MINUTE * 1.5);

    storage.unreadable = true;
    other.setAreAllIdle(true);
    await expectLockIn(MINUTE, 'counted from when its tab was left');
  });

  test('a worker none of whose tabs has been in use does not put the lock off', async() => {
    unlockIdle();
    await vi.advanceTimersByTimeAsync(MINUTE / 2);

    const other = startOtherWorker();
    other.setAreAllIdle(true);
    await expectLockIn(MINUTE / 2);
  });

  test('the other workers\' tabs idle for the time already, the site locks after this one\'s time', async() => {
    const others = [startOtherWorker(), startOtherWorker()];
    others.forEach((other) => {
      other.setAreAllIdle(false);
      other.setAreAllIdle(true);
    });
    await vi.advanceTimersByTimeAsync(MINUTE * 5);

    unlockIdle();
    await expectLockIn(MINUTE);
  });

  // * the timers and `performance.now()` stand still while the computer sleeps, only the date goes on
  const sleep = (ms: number) => vi.setSystemTime(Date.now() + ms);

  test('a tab come back to after the computer slept through the countdown is locked', async() => {
    unlockIdle();
    await vi.advanceTimersByTimeAsync(MINUTE / 6);
    sleep(MINUTE * 60);
    controls.setAreAllIdle(false);
    await expectLockNow();
  });

  test('a tab come back to before the time, a sleep included, is not locked', async() => {
    unlockIdle();
    await vi.advanceTimersByTimeAsync(MINUTE / 6);
    sleep(MINUTE / 2);
    controls.setAreAllIdle(false);
    await vi.advanceTimersByTimeAsync(MINUTE * 2);
    expect(onLock).not.toHaveBeenCalled();
  });

  test('a sleep counts for the tabs of another worker too', async() => {
    const other = await unlockBesideOtherInUse(MINUTE / 6);
    other.setAreAllIdle(true);
    await vi.advanceTimersByTimeAsync(MINUTE / 6);
    sleep(MINUTE * 60);
    controls.setAreAllIdle(false);
    await vi.advanceTimersByTimeAsync(1000);
    expect(onLock).toHaveBeenCalledTimes(1);
  });

  test('a tab come back to is not locked while a tab of another worker is in use', async() => {
    await unlockBesideOtherInUse(MINUTE * 2);
    controls.setAreAllIdle(false);
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(onLock).not.toHaveBeenCalled();
  });

  test('a client unlocked with its tabs idle counts from the unlock when come back to', async() => {
    controls.setAreAllIdle(false);
    controls.setAreAllIdle(true);
    sleep(MINUTE * 60);
    controls.setIsLocked(false);
    controls.setAreAllIdle(false);
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(onLock).not.toHaveBeenCalled();
  });

  const brokenLocks = {
    'without the Locks API': removeWebLocks,
    'with the Locks API failing': () => {
      const locks = navigator.locks;
      Object.defineProperty(navigator, 'locks', {configurable: true, value: {
        request: (name: string, options: LockOptions, task: LockGrantedCallback<unknown>) => options.mode === 'shared' ?
          locks.request(name, options, task) :
          pause(0).then(() => Promise.reject(new DOMException('The operation failed', 'OperationError'))),
        query: () => locks.query()
      }});
    }
  };

  test.each(Object.keys(brokenLocks) as (keyof typeof brokenLocks)[])('%s only this worker\'s own tabs count', async(broken) => {
    brokenLocks[broken]();
    startOtherWorker(true);
    unlockIdle();
    await expectLockIn(MINUTE);
  });
});
