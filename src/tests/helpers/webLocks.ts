// * the origin's Web Locks, which jsdom has not: one holder of a name at a time, in the order they ask (what a request's
// * options ask for besides is not told apart). The holder is handed the lock it holds
export function installWebLocks() {
  const queues = new Map<string, Promise<unknown>>();
  const request = (name: string, ...args: unknown[]) => {
    const task = args[args.length - 1] as (lock: {name: string}) => unknown;
    const run = (queues.get(name) ?? Promise.resolve()).then(() => task({name}));
    queues.set(name, run.catch(() => {}));
    return run;
  };

  Object.defineProperty(navigator, 'locks', {configurable: true, value: {request}});
}

export function removeWebLocks() {
  delete (navigator as {locks?: unknown}).locks;
}
