import indexOfAndSplice from '@helpers/array/indexOfAndSplice';
import pause from '@helpers/schedulers/pause';

type FakeRequest = Lock & {
  task: LockGrantedCallback<unknown>,
  resolve: (value: unknown) => void,
  reject: (reason: unknown) => void
};

// * the origin's Web Locks, which jsdom has not, as the spec gives them: a name is held by one exclusive holder or
// * any number of shared ones, and its requests are granted in the order they were made - one waits while any before
// * it does (`ifAvailable` and `signal` too; not `steal`). The holder is handed the lock it holds, in a task of its
// * own: what awaits the request the lock was released by goes on first
export function createWebLocks() {
  const inTask = (task: () => unknown) => pause(0).then(task);

  const held: Lock[] = [];
  const queue: FakeRequest[] = [];

  const isFree = ({name, mode}: Lock) => !held.some((lock) => lock.name === name && (mode === 'exclusive' || lock.mode === 'exclusive'));
  // * a request is granted in turn: none of its name asked before it waits, and none held stands in its way
  const canGrant = (request: FakeRequest) => (queue.find((other) => other.name === request.name) ?? request) === request && isFree(request);
  const grant = (request: FakeRequest) => {
    const lock: Lock = {name: request.name, mode: request.mode};
    held.push(lock);
    inTask(() => request.task(lock)).finally(() => {
      indexOfAndSplice(held, lock);
      processQueue();
    }).then(request.resolve, request.reject);
  };
  const processQueue = () => {
    for(const request of queue.slice()) {
      if(canGrant(request)) {
        indexOfAndSplice(queue, request);
        grant(request);
      }
    }
  };

  const request = (name: string, ...args: unknown[]) => new Promise((resolve, reject) => {
    const task = args[args.length - 1] as FakeRequest['task'];
    const {mode = 'exclusive', ifAvailable, signal} = (args.length > 1 ? args[0] : {}) as LockOptions;
    const aborted = () => new DOMException('The request was aborted', 'AbortError');
    if(signal?.aborted) {
      reject(aborted());
      return;
    }

    const request: FakeRequest = {name, mode, task, resolve, reject};
    if(ifAvailable && !canGrant(request)) {
      inTask(() => task(null)).then(resolve, reject);
      return;
    }

    queue.push(request);
    signal?.addEventListener('abort', () => {
      if(indexOfAndSplice(queue, request)) {
        reject(aborted());
        processQueue();
      }
    }, {once: true});
    processQueue();
  });

  const toInfo = ({name, mode}: Lock): LockInfo => ({name, mode, clientId: ''});
  const query = async(): Promise<LockManagerSnapshot> => ({held: held.map(toInfo), pending: queue.map(toInfo)});

  return {request, query} as unknown as LockManager;
}

/** `locks` (a new origin's, by default) as `target`'s: the test's own navigator, or a page's of its own */
export function installWebLocks(locks = createWebLocks(), target: Navigator = navigator) {
  Object.defineProperty(target, 'locks', {configurable: true, value: locks});
  return locks;
}

export function removeWebLocks() {
  delete (navigator as {locks?: unknown}).locks;
}

/** `locks` as the test's navigator's - a stand-in of the test's own - till what it returns puts back the one before */
export function stubWebLocks(locks: Partial<LockManager>) {
  const before = Object.getOwnPropertyDescriptor(navigator, 'locks');
  installWebLocks(locks as LockManager);
  return () => before ? Object.defineProperty(navigator, 'locks', before) : removeWebLocks();
}
