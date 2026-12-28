import SuperMessagePort from '@lib/superMessagePort';
import indexOfAndSplice from '@helpers/array/indexOfAndSplice';
import filterUnique from '@helpers/array/filterUnique';
import pause from '@helpers/schedulers/pause';

type TestMethods = {
  call: (payload: {
    kind: 'badResult' | 'transfer' | 'value',
    value?: any
  }) => any,
  notify: (payload: {value: any}) => void
};

type MessageListener = (event: MessageEvent) => void;

class StructuredClonePort {
  private listeners = new Set<MessageListener>();
  public peer?: StructuredClonePort;
  public postMessageError?: Error;

  public addEventListener(type: string, listener: MessageListener) {
    if(type === 'message') {
      this.listeners.add(listener);
    }
  }

  public removeEventListener(type: string, listener: MessageListener) {
    if(type === 'message') {
      this.listeners.delete(listener);
    }
  }

  public postMessage(
    value: any,
    options?: Transferable[] | StructuredSerializeOptions
  ) {
    if(this.postMessageError) {
      throw this.postMessageError;
    }

    const transfer = Array.isArray(options) ? options : options?.transfer;
    const cloned = structuredClone(
      value,
      transfer?.length ? {transfer} : undefined
    );

    queueMicrotask(() => {
      const event = {
        currentTarget: this.peer,
        data: cloned,
        source: null
      } as unknown as MessageEvent;
      this.peer?.dispatch(event);
    });
  }

  private dispatch(event: MessageEvent) {
    this.listeners.forEach((listener) => listener(event));
  }
}

class TestMessagePort extends SuperMessagePort<TestMethods, TestMethods, true> {
  public connect(port: StructuredClonePort) {
    this.attachListenPort(port as any);
    this.sendPorts.push(port as any);
  }

  public get awaitingCount() {
    return Object.keys(this.awaiting).length;
  }

  protected postMessage(port: any, task: any) {
    const ports: StructuredClonePort[] = Array.isArray(port) ? port : [port];
    ports.forEach((port) => port.postMessage(task, task.transfer));
  }
}

function createPorts() {
  const ports = [new StructuredClonePort(), new StructuredClonePort()] as const;
  ports[0].peer = ports[1];
  ports[1].peer = ports[0];
  return ports;
}

function createPair() {
  const [clientPort, workerPort] = createPorts();

  const client = new TestMessagePort();
  const worker = new TestMessagePort();
  client.connect(clientPort);
  worker.connect(workerPort);

  return {client, worker, clientPort, workerPort};
}

describe('SuperMessagePort structured-clone failures', () => {
  test('degrades an uncloneable batch and keeps cloneable sibling invokes alive', async() => {
    const {client, worker} = createPair();
    worker.addEventListener('call', (payload) => payload.value);

    const badPromise = client.invoke('call', {
      kind: 'value',
      value: () => {}
    });
    const goodPromise = client.invoke('call', {
      kind: 'value',
      value: 'ok'
    });

    await Promise.all([
      expect(badPromise).rejects.toMatchObject({type: 'DATA_CLONE_ERROR'}),
      expect(goodPromise).resolves.toBe('ok')
    ]);
    expect(client.awaitingCount).toBe(0);
  });

  test('replaces uncloneable result and cached ack payloads with clone-safe errors', async() => {
    const {client, worker} = createPair();
    worker.addEventListener('call', (payload) => {
      return payload.kind === 'badResult' ? () => {} : payload.value;
    });

    const resultPromise = client.invoke('call', {kind: 'badResult'});
    const ackPromise = client.invoke('call', {kind: 'badResult'}, true);

    await Promise.all([
      expect(resultPromise).rejects.toMatchObject({type: 'DATA_CLONE_ERROR'}),
      expect(ackPromise).rejects.toMatchObject({type: 'DATA_CLONE_ERROR'})
    ]);
    expect(client.awaitingCount).toBe(0);
  });

  test('answers a result nested deeper than cloning goes with a clone error, not with nothing', async() => {
    const {client, worker} = createPair();
    worker.addEventListener('call', () => {
      let deep: object = {};
      for(let level = 0; level < 200000; ++level) deep = {deep};
      return deep;
    });

    await expect(client.invoke('call', {kind: 'value'})).rejects.toMatchObject({type: 'DATA_CLONE_ERROR'});
    expect(client.awaitingCount).toBe(0);
  });

  test('preserves transferable results and drops only an uncloneable void invoke', async() => {
    const {client, worker} = createPair();
    const received: any[] = [];
    worker.addEventListener('call', () => {
      const buffer = new Uint8Array([1, 2, 3]).buffer;
      return new SuperMessagePort.TransferableResult(buffer, [buffer]);
    });
    worker.addEventListener('notify', ({value}) => {
      received.push(value);
    });

    client.invokeVoid('notify', {value: () => {}});
    client.invokeVoid('notify', {value: 'ok'});

    const result = await client.invoke('call', {kind: 'transfer'});
    expect([...new Uint8Array(result)]).toEqual([1, 2, 3]);
    await vi.waitFor(() => expect(received).toEqual(['ok']));
    expect(client.awaitingCount).toBe(0);
  });

  test('rejects an invoke locally when a closed port cannot accept its batch', async() => {
    const {client, clientPort} = createPair();
    const error = new Error('MessagePort is closed');
    error.name = 'InvalidStateError';
    clientPort.postMessageError = error;

    const promise = client.invoke('call', {
      kind: 'value',
      value: 'never delivered'
    });

    await expect(promise).rejects.toBe(error);
    expect(client.awaitingCount).toBe(0);
  });
});

function stubLocks() {
  type Request = {name: string, isHeldBack: boolean, grant: () => void, drop: () => void};
  const held = new Map<string, Request>();
  const pending: Request[] = [];
  let grantsPages = true;

  const next = (name: string) => {
    const request = pending.find((request) => request.name === name);
    if(request && !request.isHeldBack && !held.has(name)) request.grant();
  };

  const request = (name: string, callback: () => Promise<any> | void) => new Promise((resolve) => {
    const isPage = !held.has(name) && !pending.some((request) => request.name === name);
    const request: Request = {
      name,
      isHeldBack: isPage && !grantsPages,
      grant: () => {
        indexOfAndSplice(pending, request);
        held.set(name, request);
        Promise.resolve(callback()).then(resolve).then(() => request.drop());
      },
      drop: () => {
        indexOfAndSplice(pending, request);
        if(held.get(name) === request) held.delete(name);
        next(name);
      }
    };
    pending.push(request);
    queueMicrotask(() => next(name));
  });

  vi.stubGlobal('navigator', {
    locks: {
      request,
      query: async() => ({held: [...held.keys()].map((name) => ({name})), pending: pending.map(({name}) => ({name}))})
    }
  });

  return {
    holdPagesGrants: () => grantsPages = false,
    grantPage: (name: string) => {
      const request = pending.find((request) => request.name === name)!;
      request.isHeldBack = false;
      next(name);
    },
    pageGone: (name: string) => [...held.values(), ...pending].find((request) => request.name === name)!.drop(),
    names: () => filterUnique([...held.keys(), ...pending.map(({name}) => name)])
  };
}

class TabMessagePort extends TestMessagePort {
  public get sendPortsCount() {
    return this.sendPorts.length;
  }
}

function connectPage(asWorker?: boolean) {
  const [pagePort, otherPort] = createPorts();

  const page = new TabMessagePort();
  const other = new TabMessagePort();
  other.connect(otherPort);
  asWorker && vi.stubGlobal('window', undefined);
  page.attachPort(pagePort as any);
  asWorker && vi.unstubAllGlobals();

  return {page, other, pagePort, otherPort};
}

function useFakeTimersAndStubs() {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
}

describe('SuperMessagePort: a page that goes is detached', () => {
  useFakeTimersAndStubs();

  test('when it goes before its lock is granted', async() => {
    const locks = stubLocks();
    locks.holdPagesGrants();
    const {other} = connectPage();
    await vi.advanceTimersByTimeAsync(0);
    expect(other.sendPortsCount).toBe(1);

    locks.pageGone(locks.names()[0]);
    await vi.advanceTimersByTimeAsync(0);
    expect(other.sendPortsCount).toBe(0);
  });

  test('when it goes before the other side has looked for its lock', async() => {
    const locks = stubLocks();
    locks.holdPagesGrants();
    const {other} = connectPage();
    locks.pageGone(locks.names()[0]);

    await vi.advanceTimersByTimeAsync(11_000);
    expect(other.sendPortsCount).toBe(0);
  });

  test('not while it lives, even when its lock is granted after the other side hears of it', async() => {
    const locks = stubLocks();
    locks.holdPagesGrants();
    const {other} = connectPage();
    await vi.advanceTimersByTimeAsync(0);
    const [name] = locks.names();

    locks.grantPage(name);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(other.sendPortsCount).toBe(1);

    locks.pageGone(name);
    await vi.advanceTimersByTimeAsync(0);
    expect(other.sendPortsCount).toBe(0);
  });

  test('and what was waiting for all the pages goes on without it', async() => {
    const locks = stubLocks();
    const {page, other} = connectPage();
    page.addEventListener('notify', () => new Promise<void>(() => {}));
    await vi.advanceTimersByTimeAsync(0);

    let told = false;
    other.invokeExceptSourceAsync('notify', {value: 'never answered'}).then(() => told = true);
    await vi.advanceTimersByTimeAsync(0);
    expect(told).toBe(false);

    locks.pageGone(locks.names()[0]);
    await vi.advanceTimersByTimeAsync(0);
    expect(told).toBe(true);
  });
});

describe('SuperMessagePort: a worker that holds a lock for a port', () => {
  useFakeTimersAndStubs();

  test('is known to the other side, which lets go of the port once the worker goes', async() => {
    const {page: worker, other, pagePort: workerPort, otherPort} = connectPage(true);
    const locks = stubLocks();
    await vi.advanceTimersByTimeAsync(0);
    expect(locks.names(), 'none of its own accord').toHaveLength(0);
    expect(other.isLockTold(otherPort as any)).toBe(false);

    worker.holdLock(workerPort as any);
    worker.holdLock(workerPort as any);
    await vi.advanceTimersByTimeAsync(0);
    expect(locks.names(), 'one for the port').toHaveLength(1);
    expect(other.isLockTold(otherPort as any)).toBe(true);
    expect(other.sendPortsCount).toBe(1);

    locks.pageGone(locks.names()[0]);
    await vi.advanceTimersByTimeAsync(0);
    expect(other.sendPortsCount).toBe(0);
  });

  test('lets go of it with the port, and the other side lets go of the port', async() => {
    const {page: worker, other, pagePort: workerPort} = connectPage(true);
    const locks = stubLocks();
    worker.holdLock(workerPort as any);
    await vi.advanceTimersByTimeAsync(0);

    worker.detachPort(workerPort as any);
    await vi.advanceTimersByTimeAsync(0);
    expect(locks.names()).toHaveLength(0);
    expect(other.sendPortsCount).toBe(0);
  });
});

describe('SuperMessagePort: a port one side closes', () => {
  test('is let go of by the other side too, and what waits on it there fails', async() => {
    const {client, worker, clientPort, workerPort} = createPair();
    client.addEventListener('call', () => new Promise(() => {}));
    let failedWith: string | undefined;
    worker.invoke('call', {kind: 'value', value: 'never answered'}, undefined, workerPort as any)
    .catch((error: ApiError) => failedWith = error.type);
    await pause(0);

    client.closePort(clientPort as any);
    await pause(0);

    expect(failedWith).toBe('PORT_DISCONNECTED');
    expect(worker.awaitingCount).toBe(0);
    expect((worker as TabMessagePort as any).sendPorts).toHaveLength(0);
  });
});

// * `asking` is connected to the first, which hears and never answers; the later one, not connected yet, answers
function createSilentAndLater() {
  const {client: asking, worker: first, clientPort: toFirst} = createPair();
  const [toLater, laterPort] = createPorts();
  const later = new TestMessagePort();
  later.connect(laterPort);

  const askedFirst: any[] = [], askedLater: any[] = [];
  first.addEventListener('call', ({value}) => {
    askedFirst.push(value);
    return new Promise(() => {});
  });
  later.addEventListener('call', ({value}) => {
    askedLater.push(value);
    return value;
  });

  return {asking, toFirst, toLater, askedFirst, askedLater};
}

describe('SuperMessagePort: what is asked of whoever is there', () => {
  test('is asked again of whoever is there once every port it went to has gone unanswered', async() => {
    const {asking, toFirst, toLater, askedFirst, askedLater} = createSilentAndLater();
    const answer = asking.invoke('call', {kind: 'value', value: 'asked'});
    await vi.waitFor(() => expect(askedFirst).toEqual(['asked']));

    asking.connect(toLater);
    asking.detachPort(toFirst as any);

    await vi.waitFor(() => expect(askedLater).toEqual(['asked']));
    await expect(answer).resolves.toBe('asked');
    expect(asking.awaitingCount).toBe(0);
  });

  test('is not asked again while a port it went to stays', async() => {
    const [toFirst, firstPort] = createPorts();
    const [toSecond, secondPort] = createPorts();
    const asking = new TestMessagePort();
    const first = new TestMessagePort();
    const second = new TestMessagePort();
    asking.connect(toFirst);
    asking.connect(toSecond);
    first.connect(firstPort);
    second.connect(secondPort);

    const asked: string[] = [];
    first.addEventListener('call', () => {
      asked.push('first');
      return new Promise(() => {});
    });
    second.addEventListener('call', ({value}) => {
      asked.push('second');
      return new Promise((resolve) => setTimeout(() => resolve(value), 10));
    });

    const answer = asking.invoke('call', {kind: 'value', value: 'asked'});
    await vi.waitFor(() => expect(asked).toEqual(['first', 'second']));
    asking.detachPort(toFirst as any);

    await expect(answer).resolves.toBe('asked');
    expect(asked).toEqual(['first', 'second']);
  });
});

describe('SuperMessagePort: a port abandoned', () => {
  test('is asked nothing more and what it has not answered is refused, not asked of the next one', async() => {
    const {asking, toFirst, toLater, askedFirst, askedLater} = createSilentAndLater();
    const unanswered = asking.invoke('call', {kind: 'value', value: 'before'}).catch((err) => err.type);
    await vi.waitFor(() => expect(askedFirst).toEqual(['before']));
    const unsent = asking.invoke('call', {kind: 'value', value: 'on its way'}).catch((err) => err.type);
    asking.abandonPort(toFirst as any);
    const later = asking.invoke('call', {kind: 'value', value: 'after'});
    asking.connect(toLater);
    (asking as any).releasePending();

    expect(await Promise.all([unanswered, unsent, later])).toEqual(['PORT_DISCONNECTED', 'PORT_DISCONNECTED', 'after']);
    expect([askedFirst, askedLater]).toEqual([['before'], ['after']]);
  });

  test('is still answered: a closing worker finishes what it moves in the page\'s storage', async() => {
    const {client: page, worker, clientPort} = createPair();
    page.addEventListener('call', ({value}) => value);
    page.abandonPort(clientPort as any);
    await expect(worker.invoke('call', {kind: 'value', value: 'kept'})).resolves.toBe('kept');
  });
});
