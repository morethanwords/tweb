import indexOfAndSplice from '@helpers/array/indexOfAndSplice';
import pause from '@helpers/schedulers/pause';

type FakeRequest = Lock & {
  task: LockGrantedCallback<unknown>,
  resolve: (value: unknown) => void,
  reject: (reason: unknown) => void
};

export function createWebLocks() {
  // Web Locks runs the next grant callback in a task, after the releasing request's promise continuations.
  const inTask = (task: () => unknown) => pause(0).then(task);

  const held: Lock[] = [];
  const queue: FakeRequest[] = [];

  const isFree = ({name, mode}: Lock) => !held.some((lock) => lock.name === name && (mode === 'exclusive' || lock.mode === 'exclusive'));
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

export function installWebLocks(locks = createWebLocks(), target: Navigator = navigator) {
  Object.defineProperty(target, 'locks', {configurable: true, value: locks});
  return locks;
}

export function removeWebLocks() {
  delete (navigator as {locks?: unknown}).locks;
}

export function stubWebLocks(locks: Partial<LockManager>) {
  const before = Object.getOwnPropertyDescriptor(navigator, 'locks');
  installWebLocks(locks as LockManager);
  return () => before ? Object.defineProperty(navigator, 'locks', before) : removeWebLocks();
}
