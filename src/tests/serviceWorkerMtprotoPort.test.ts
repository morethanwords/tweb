/*
 * The service worker streams every file through a port of its own to the MTProto worker, handed over
 * by the first tab it counts as connected. A tab it does not count - one that answered the startup check
 * late, one it took for gone - must still get that port, or every video hangs until the worker restarts;
 * and a window with no app in it to answer, the Document PiP window, must never get it. The site may run
 * more than one MTProto worker, and the one the port leads to may go while a tab of another one stays:
 * that tab gets a new port then.
 */
import {afterEach, beforeEach, describe, expect, test, vi} from 'vitest';
import deferred from '@/tests/helpers/deferred';

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  invokeVoid: vi.fn(),
  getWindowClients: vi.fn(),
  listeners: {} as Record<string, (...args: any[]) => any>,
  onDisconnect: undefined as (source: any) => void,
  detached: [] as any[],
  // * the ports whose other side was told to let go of them
  closed: [] as any[],
  cryptoClosed: [] as any[],
  // * the ports the saves to disk that came through them were failed for
  downloadsGone: [] as any[],
  // * the ports whose MTProto worker has told the lock it holds for them
  lockTold: new Set<any>(),
  // * whether the worker a port went to answers through it, and the crypto worker through its port
  whenAnswers: vi.fn(),
  cryptoWhenAnswers: vi.fn()
}));

vi.mock('@lib/serviceWorker/serviceMessagePort', () => ({
  default: class {
    addMultipleEventsListeners(listeners: Record<string, (...args: any[]) => any>) {
      Object.assign(mocks.listeners, listeners);
    }

    attachPort() {}
    // * as a port does: whoever listens is told of the one let go of
    detachPort(port: any) {
      mocks.detached.push(port);
      mocks.onDisconnect?.(port);
    }

    closePort(port: any) {
      mocks.closed.push(port);
      this.detachPort(port);
    }

    isLockTold(port: any) {
      return mocks.lockTold.has(port);
    }

    whenAnswers(port: any) {
      return mocks.whenAnswers(port);
    }

    invoke(...args: any[]) {
      return mocks.invoke(...args);
    }

    invokeVoid(...args: any[]) {
      return mocks.invokeVoid(...args);
    }
  }
}));
vi.mock('@helpers/context', async(importOriginal) => ({
  ...await importOriginal<typeof import('@helpers/context')>(),
  getWindowClients: mocks.getWindowClients
}));
vi.mock('@helpers/listenMessagePort', () => ({default: (port: any, onConnect: any, onDisconnect: (source: any) => void) => {
  mocks.onDisconnect = onDisconnect;
}}));
vi.mock('@lib/crypto/cryptoMessagePort', () => ({default: {
  attachPort: () => {},
  closePort: (port: any) => mocks.cryptoClosed.push(port),
  whenAnswers: (port: any) => mocks.cryptoWhenAnswers(port)
}}));
vi.mock('@lib/serviceWorker/stream', () => ({default: () => {}, toggleStreamInUse: () => {}}));
vi.mock('@lib/serviceWorker/cache', () => ({CACHE_ASSETS_NAME: 'assets', requestCache: () => {}}));
vi.mock('@lib/serviceWorker/push', () => ({
  closeAllNotifications: () => {},
  fillPushObject: () => {},
  onPing: () => {},
  onShownNotification: () => {},
  resetPushAccounts: () => {}
}));
vi.mock('@lib/files/cacheStorage', () => ({default: class {}}));
vi.mock('@lib/serviceWorker/clientAccounts', () => ({deleteClientAccount: () => {}, setClientAccount: () => {}}));
vi.mock('@lib/serviceWorker/download', () => ({default: () => ({
  onDownloadFetch: () => {},
  onClosedWindows: () => {},
  onPortGone: (port: any) => mocks.downloadsGone.push(port)
})}));
vi.mock('@lib/serviceWorker/share', () => ({default: () => {}, checkWindowClientForDeferredShare: () => {}}));
vi.mock('@lib/serviceWorker/rtmp', () => ({onRtmpFetch: () => {}, onRtmpLeftCall: () => {}}));
vi.mock('@lib/hls/onHlsQualityFileFetch', () => ({onHlsQualityFileFetch: () => {}}));
vi.mock('@lib/hls/onHlsStreamFetch', () => ({onHlsStreamFetch: () => {}}));
vi.mock('@lib/hls/onHlsPlaylistFetch', () => ({onHlsPlaylistFetch: () => {}}));
vi.mock('@lib/serviceWorker/watchMtprotoOnDev', () => ({watchMtprotoOnDev: () => {}}));
vi.mock('@lib/serviceWorker/clearOldCache', () => ({watchCacheStoragesLifetime: () => {}}));
vi.mock('@lib/passcode/keyStore', () => ({default: {save: () => {}, resetDeferred: () => {}}}));
vi.mock('@lib/passcode/deferredIsUsingPasscode', () => ({default: {
  resolveDeferred: () => {},
  resetDeferred: () => {},
  isUsingPasscodeUndeferred: () => false
}}));

class WindowClientStub {
  public type = 'window';
  constructor(public id: string, public frameType = 'top-level') {}
}

const tab = new WindowClientStub('tab-1');
// * the Document PiP window the app moves into: a window of the origin, with no app of its own to answer
const pip = new WindowClientStub('pip-1', 'auxiliary');

const startWorker = async() => {
  const serviceWorker = await import('@lib/serviceWorker/index.service');
  await vi.advanceTimersByTimeAsync(0);
  return serviceWorker;
};

const fetchFrom = (client: {id: string}) => (self as any).onfetch({
  request: {url: 'https://web.telegram.org/k/stream/%7B%7D', mode: 'cors', headers: new Headers()},
  clientId: client.id,
  respondWith: () => {}
});

const answerHelloFrom = (...windows: any[]) => mocks.invoke.mockImplementation((type: string, payload: any, withAck: any, target: any) => {
  return type === 'hello' && windows.includes(target) ? Promise.resolve() : new Promise(() => {});
});

const hellosSentTo = (target: any) => mocks.invoke.mock.calls.filter(([type, , , source]) => type === 'hello' && source === target);
const portsSentTo = (target: any, type = 'port') => mocks.invokeVoid.mock.calls.filter(([_type, , source]) => _type === type && source === target);

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  vi.stubGlobal('WindowClient', WindowClientStub);
  mocks.invoke.mockReset().mockReturnValue(new Promise(() => {}));
  mocks.invokeVoid.mockReset();
  mocks.getWindowClients.mockReset().mockResolvedValue([]);
  mocks.whenAnswers.mockReset().mockResolvedValue(true);
  mocks.cryptoWhenAnswers.mockReset().mockResolvedValue(true);
  mocks.detached.length = mocks.closed.length = mocks.cryptoClosed.length = mocks.downloadsGone.length = 0;
  mocks.lockTold.clear();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete (self as any).onfetch;
});

describe('the service worker\'s MTProto port', () => {
  test('goes to a tab that answers the startup check late', async() => {
    const answer = deferred();
    mocks.invoke.mockImplementation((type: string) => type === 'hello' ? answer.promise : new Promise(() => {}));
    mocks.getWindowClients.mockResolvedValue([tab]);

    await startWorker();
    expect(hellosSentTo(tab)).toHaveLength(1);

    // * the tab is busy or frozen while the worker starts, and answers well after it
    await vi.advanceTimersByTimeAsync(30e3);
    expect(portsSentTo(tab)).toHaveLength(0);
    answer.resolve();
    await vi.advanceTimersByTimeAsync(0);

    expect(portsSentTo(tab), 'the late answer was dropped').toHaveLength(1);
  });

  test('goes to a tab the worker does not count with its next request', async() => {
    await startWorker();
    answerHelloFrom(tab);
    mocks.getWindowClients.mockResolvedValue([tab]);

    fetchFrom(tab);
    await vi.advanceTimersByTimeAsync(0);

    expect(portsSentTo(tab), 'the request hangs with no port').toHaveLength(1);
    expect(mocks.invokeVoid).toHaveBeenCalledWith('hello', undefined, tab);
  });

  test('costs a connected tab\'s requests nothing and is not sent twice', async() => {
    await startWorker();
    answerHelloFrom(tab);
    mocks.getWindowClients.mockResolvedValue([tab]);
    fetchFrom(tab);
    await vi.advanceTimersByTimeAsync(0);
    mocks.getWindowClients.mockClear();

    fetchFrom(tab);
    fetchFrom(tab);
    await vi.advanceTimersByTimeAsync(0);

    expect(mocks.getWindowClients).not.toHaveBeenCalled();
    expect(portsSentTo(tab)).toHaveLength(1);
  });

  test('goes to the tab whose app answers, not to the PiP window the request comes from', async() => {
    await startWorker();
    answerHelloFrom(tab);
    mocks.getWindowClients.mockResolvedValue([pip, tab]);

    fetchFrom(pip);
    await vi.advanceTimersByTimeAsync(0);

    expect(portsSentTo(pip), 'nobody reads the port there').toHaveLength(0);
    expect(portsSentTo(tab)).toHaveLength(1);
  });

  test('asks a window once while its answer is awaited', async() => {
    await startWorker();
    mocks.getWindowClients.mockResolvedValue([pip]);

    fetchFrom(pip);
    await vi.advanceTimersByTimeAsync(0);
    fetchFrom(pip);
    fetchFrom(pip);
    await vi.advanceTimersByTimeAsync(0);

    expect(hellosSentTo(pip)).toHaveLength(1);
    expect(mocks.invokeVoid.mock.calls.filter(([type]) => type === 'port')).toHaveLength(0);
  });
});

describe('the service worker\'s MTProto port, with more than one MTProto worker', () => {
  // * a tab of each of two MTProto workers of the site: a SharedWorker is one per URL
  let first: WindowClientStub, second: WindowClientStub;
  let getMtprotoMessagePort: () => MessagePort;
  // * whether the first tab's worker answers through the port
  let firstAnswers: ReturnType<typeof deferred<boolean>>;

  beforeEach(async() => {
    first = new WindowClientStub('tab-a');
    second = new WindowClientStub('tab-b');
    answerHelloFrom(first, second);
    mocks.whenAnswers.mockReturnValueOnce((firstAnswers = deferred<boolean>()).promise);

    // * the first tab is there as the service worker starts, and gets the port; the second one says hello later
    mocks.getWindowClients.mockResolvedValue([first]);
    ({getMtprotoMessagePort} = await startWorker());
    mocks.getWindowClients.mockResolvedValue([first, second]);
    mocks.listeners.hello(undefined, second);
    await vi.advanceTimersByTimeAsync(0);
    expect(portsSentTo(first)).toHaveLength(1);
    expect(portsSentTo(second), 'one port for the site').toHaveLength(0);
  });

  // * the first tab goes, the second one stays
  const firstTabGoes = async() => {
    mocks.getWindowClients.mockResolvedValue([second]);
    mocks.onDisconnect(first);
    await vi.advanceTimersByTimeAsync(0);
  };

  test('goes to a tab of another worker once the worker it led to has gone', async() => {
    const port = getMtprotoMessagePort();
    // * the first tab's worker took it
    mocks.lockTold.add(port);

    // * the first tab is closed, and its worker goes with it: the lock it held for the port is let go of
    await firstTabGoes();
    expect(portsSentTo(second), 'the worker is there till its lock goes').toHaveLength(0);
    mocks.onDisconnect(port);
    await vi.advanceTimersByTimeAsync(0);

    expect(portsSentTo(second), 'the second worker\'s tab').toHaveLength(1);
    expect(portsSentTo(second, 'serviceCryptoPort')).toHaveLength(1);
    expect(mocks.cryptoClosed, 'the crypto port went with it, and its crypto worker let go of it').toHaveLength(1);
    expect(mocks.downloadsGone.includes(port), 'the saves to disk it carried fail').toBe(true);
    expect(getMtprotoMessagePort()).not.toBe(port);
  });

  test('goes to the next tab when the tab it went through goes before a worker has taken it', async() => {
    const port = getMtprotoMessagePort();
    // * the tab's worker had closed: nobody took the port, nor told a lock for it
    await firstTabGoes();

    expect(mocks.detached.includes(port), 'what waits on it fails').toBe(true);
    expect(mocks.closed.includes(port), 'and should a worker take it after all, it lets go of it').toBe(true);
    expect(portsSentTo(second)).toHaveLength(1);
    expect(getMtprotoMessagePort()).not.toBe(port);
  });

  test('goes to another tab that answers when the worker of the tab it went to does not answer through it', async() => {
    const port = getMtprotoMessagePort();
    // * the first tab stays and answers hello first, as it did, while its worker keeps silent: gone, or stuck
    firstAnswers.resolve(false);
    await vi.advanceTimersByTimeAsync(5e3);

    expect(mocks.closed.includes(port), 'the silent worker is told to let go of it').toBe(true);
    expect(portsSentTo(second), 'the second worker\'s tab, which answered after it').toHaveLength(1);
    expect(portsSentTo(first), 'not the first tab again').toHaveLength(1);
  });

  test('goes to a tab that answers later than the tabs whose workers did not answer, not from one of them to another', async() => {
    const third = new WindowClientStub('tab-c');
    const thirdAnswers = deferred();
    mocks.invoke.mockImplementation((type: string, payload: any, withAck: any, target: any) => {
      return type !== 'hello' ? new Promise(() => {}) : target === third ? thirdAnswers.promise : Promise.resolve();
    });
    mocks.getWindowClients.mockResolvedValue([first, second, third]);
    mocks.listeners.hello(undefined, third);
    // * the second tab's worker keeps silent too
    mocks.whenAnswers.mockReturnValueOnce(Promise.resolve(false));

    firstAnswers.resolve(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(portsSentTo(second), 'the second worker\'s tab, in its turn').toHaveLength(1);

    // * the third tab answers a moment later
    await vi.advanceTimersByTimeAsync(500);
    thirdAnswers.resolve();
    await vi.advanceTimersByTimeAsync(5e3);
    expect(portsSentTo(third), 'the third worker\'s tab').toHaveLength(1);
    expect(portsSentTo(first), 'not back to the first tab').toHaveLength(1);
  });

  // * the first tab stays, and its MTProto worker keeps silent: the port goes to the second tab's
  const firstWorkerSilent = async() => {
    firstAnswers.resolve(false);
    await vi.advanceTimersByTimeAsync(5e3);
    expect(portsSentTo(second), 'the second worker\'s tab').toHaveLength(1);
  };

  test('leaves the crypto port with the tab it went through while that tab stays, though its MTProto worker is silent', async() => {
    await firstWorkerSilent();

    expect(mocks.cryptoClosed.length, 'its crypto worker answers all the same').toBe(0);
    expect(portsSentTo(second, 'serviceCryptoPort'), 'a tab with no crypto worker would hand it on to nobody').toHaveLength(0);
  });

  test('sends the crypto port to a tab that stays once the tab it went through goes', async() => {
    await firstWorkerSilent();
    const port = getMtprotoMessagePort();

    await firstTabGoes();

    expect(mocks.cryptoClosed.length, 'its crypto worker has gone with it').toBe(1);
    expect(portsSentTo(second, 'serviceCryptoPort')).toHaveLength(1);
    expect(getMtprotoMessagePort(), 'the MTProto port stays where it is').toBe(port);
  });

  test('goes to the tabs whose workers did not answer in turn, the one that answers first not always', async() => {
    // * the second tab's worker keeps silent too, and then the first one's again
    mocks.whenAnswers.mockReturnValueOnce(Promise.resolve(false)).mockReturnValueOnce(Promise.resolve(false));
    firstAnswers.resolve(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(portsSentTo(second), 'the second worker\'s tab').toHaveLength(1);

    // * the first tab answers first every time
    await vi.advanceTimersByTimeAsync(5e3);
    expect(portsSentTo(first), 'the first one again, its worker may have been slow').toHaveLength(2);
    await vi.advanceTimersByTimeAsync(5e3);
    expect(portsSentTo(second), 'and then the second one, whose worker may have come back').toHaveLength(2);
  });

  test('is not taken back by the tab whose worker did not answer, however often it answers, while another may', async() => {
    // * the second tab answers late, busy
    const secondAnswers = deferred();
    mocks.invoke.mockImplementation((type: string, payload: any, withAck: any, target: any) => {
      return type !== 'hello' ? new Promise(() => {}) : target === second ? secondAnswers.promise : Promise.resolve();
    });
    firstAnswers.resolve(false);
    await vi.advanceTimersByTimeAsync(0);

    // * a video asks for its file meanwhile, and every tab is asked again: the first one answers again at once
    fetchFrom(first);
    await vi.advanceTimersByTimeAsync(500);
    expect(hellosSentTo(first).length, 'asked again').toBeGreaterThan(1);
    expect(portsSentTo(first), 'not the first tab again').toHaveLength(1);

    secondAnswers.resolve();
    await vi.advanceTimersByTimeAsync(5e3);
    expect(portsSentTo(second), 'the second worker\'s tab').toHaveLength(1);
    expect(portsSentTo(first)).toHaveLength(1);
  });

  test('stays with the worker that has taken it when the tab it went through goes', async() => {
    const port = getMtprotoMessagePort();
    mocks.lockTold.add(port);

    // * another tab of the same worker stays, and streams through it
    await firstTabGoes();

    expect(mocks.detached.includes(port)).toBe(false);
    expect(portsSentTo(second)).toHaveLength(0);
    expect(getMtprotoMessagePort()).toBe(port);
  });

  test('is not sent again for a port let go of before', async() => {
    const port = getMtprotoMessagePort();
    await firstTabGoes();
    const next = getMtprotoMessagePort();

    // * the first port's lock goes only now
    mocks.onDisconnect(port);
    await vi.advanceTimersByTimeAsync(0);

    expect(portsSentTo(second)).toHaveLength(1);
    expect(getMtprotoMessagePort()).toBe(next);
  });
});

describe('the service worker\'s MTProto port, to a tab that stays', () => {
  test('is sent again when the worker of the tab it went to does not answer through it', async() => {
    const answer = deferred<boolean>();
    mocks.whenAnswers.mockReturnValueOnce(answer.promise);
    answerHelloFrom(tab);
    mocks.getWindowClients.mockResolvedValue([tab]);
    const {getMtprotoMessagePort} = await startWorker();
    const port = getMtprotoMessagePort();
    expect(portsSentTo(tab)).toHaveLength(1);

    // * the tab answered hello, but its worker does not answer through the port, and the tab does not leave
    answer.resolve(false);
    await vi.advanceTimersByTimeAsync(5e3);

    expect(mocks.detached.includes(port), 'what waits on it fails').toBe(true);
    expect(portsSentTo(tab), 'the same tab again, as no other answers: its worker may only have been slow').toHaveLength(2);
    expect(getMtprotoMessagePort()).not.toBe(port);
  });

  test('stays when only the crypto port goes unanswered', async() => {
    // * a tab with no crypto worker runs it in its own thread, and hands the crypto port on to nobody
    mocks.cryptoWhenAnswers.mockResolvedValue(false);
    answerHelloFrom(tab);
    mocks.getWindowClients.mockResolvedValue([tab]);
    const {getMtprotoMessagePort} = await startWorker();
    const port = getMtprotoMessagePort();
    await vi.advanceTimersByTimeAsync(60e3);

    expect(portsSentTo(tab)).toHaveLength(1);
    expect(getMtprotoMessagePort()).toBe(port);
  });

  test('is asked of every tab again when the tab whose worker did not answer goes in the while', async() => {
    const other = new WindowClientStub('tab-2');
    const answer = deferred<boolean>();
    mocks.whenAnswers.mockReturnValueOnce(answer.promise);
    answerHelloFrom(tab, other);
    mocks.getWindowClients.mockResolvedValue([tab]);
    await startWorker();
    answer.resolve(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(portsSentTo(tab), 'it answered again, and waits').toHaveLength(1);

    // * it goes, and another tab is there, which has not said hello
    mocks.getWindowClients.mockResolvedValue([other]);
    mocks.onDisconnect(tab);
    await vi.advanceTimersByTimeAsync(5e3);

    expect(portsSentTo(other)).toHaveLength(1);
  });

  test('stays when the worker answers', async() => {
    answerHelloFrom(tab);
    mocks.getWindowClients.mockResolvedValue([tab]);
    const {getMtprotoMessagePort} = await startWorker();
    const port = getMtprotoMessagePort();
    await vi.advanceTimersByTimeAsync(60e3);

    expect(portsSentTo(tab)).toHaveLength(1);
    expect(getMtprotoMessagePort()).toBe(port);
  });
});
