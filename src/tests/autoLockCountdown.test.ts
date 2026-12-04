// The worker locks the client once every tab has stayed idle for the "Auto-lock" time, counted from whichever comes
// last: the tabs going idle or the client being unlocked. The lock starts every tab of the site again, so the tabs of
// the site's other MTProto workers count too, as far as the origin's Web Locks tell them.

import {useAutoLock} from '@lib/mainWorker/useAutoLock';
import {announceAutoLockTime} from '@config/broadcastChannel';
import pause from '@helpers/schedulers/pause';
import {installWebLocks, removeWebLocks} from '@/tests/helpers/webLocks';

const settings = vi.hoisted(() => ({passcode: {enabled: true, autoLockTimeoutMins: 1}}));
// * what reading the settings gives: they cannot be read (the database fails) with `unreadable`, the read never ends
// * with `hangs` (the database hangs); `readFor` ms long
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

// * a BroadcastChannel of the origin: what one posts, the others of its name get a moment later
class SiteBroadcastChannel {
  private static open = new Set<SiteBroadcastChannel>();
  public onmessage: (event: {data: unknown}) => void;

  constructor(public name: string) {
    SiteBroadcastChannel.open.add(this);
  }

  public postMessage(data: unknown) {
    SiteBroadcastChannel.open.forEach((other) => {
      if(other !== this && other.name === this.name) {
        queueMicrotask(() => other.onmessage?.({data: structuredClone(data)}));
      }
    });
  }

  public close() {
    SiteBroadcastChannel.open.delete(this);
  }
}

describe('auto-lock countdown', () => {
  const started: ReturnType<typeof useAutoLock>[] = [];
  const onLock = vi.fn();
  // * a worker of the site
  const startWorker = (lock = onLock) => {
    const worker = useAutoLock({getPort: () => ({invokeVoid: () => {}}) as any, onLock: lock});
    started.push(worker);
    return worker;
  };

  // * the site is locked now, once the lock has been given
  const expectLockNow = async() => {
    await vi.advanceTimersByTimeAsync(GRANTED);
    expect(onLock).toHaveBeenCalledTimes(1);
  };
  // * in `ms`, and not a moment sooner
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

  // * another worker of the site, locked (its tabs show the passcode screen): its own countdown does not run, and
  // * only this one may lock the site
  const startOtherWorker = (inUse = false) => {
    const other = startWorker(vi.fn());
    inUse && other.setAreAllIdle(false);
    return other;
  };

  // * this worker unlocked with its tabs idle while another's tab is in use, and `ms` gone by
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

    // * this worker's time is up, and it waits for the tab in use; then another comes in use, and the first is left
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

    // * this worker's time is up: the settings are read, it is given the lock, and they are read once more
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

    // * shortened in this worker's tab, which is left then
    settings.passcode.autoLockTimeoutMins = 1;
    controls.setAreAllIdle(true);
    await expectLockIn(MINUTE);
  });

  test('the auto-lock time shortened in a tab after this worker has asked for the site counts for the tabs of another worker left before', async() => {
    settings.passcode.autoLockTimeoutMins = 5;
    // * this worker's time is up, and it waits for the other's tab, which is left a minute later
    const other = await unlockBesideOtherInUse(MINUTE * 6);
    other.setAreAllIdle(true);
    await vi.advanceTimersByTimeAsync(MINUTE * 2);

    // * shortened on the passcode screen, which tells the workers once it is stored
    settings.passcode.autoLockTimeoutMins = 1;
    announceAutoLockTime();
    await expectLockNow();
  });

  test('the auto-lock time lengthened in a tab of another worker meanwhile counts for this one\'s tabs', async() => {
    // * this worker's time is up, and it waits for the other's tab
    const other = await unlockBesideOtherInUse(MINUTE * 1.5);

    // * lengthened there, and that tab is closed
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

    // * a tab opened in the background on a worker of its own: it connects, and says it is idle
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

  // * the origin's Web Locks: none, or failing to give the lock to one
  const brokenLocks = {
    'without the Locks API': removeWebLocks,
    'with the Locks API failing': () => {
      const locks = navigator.locks;
      Object.defineProperty(navigator, 'locks', {configurable: true, value: {
        // * holding it works, getting it to oneself does not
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
