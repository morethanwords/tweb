export const resizeObserverCtorCallback = vi.fn();
export const resizeObserverInstances: ResizeObserverMock[] = [];

export class ResizeObserverMock {
  constructor(cb: ResizeObserverCallback) {
    resizeObserverCtorCallback(cb);
    this.callback = cb;
    resizeObserverInstances.push(this);
  }

  /** What it watches now: observed, and not let go of since */
  targets = new Set<Element>();
  observe = vi.fn((target: Element) => void this.targets.add(target));
  unobserve = vi.fn((target: Element) => void this.targets.delete(target));
  disconnect = vi.fn(() => this.targets.clear());

  callback: ResizeObserverCallback;

  /** Delivers `entries` as the browser does: to the callback, with the observer */
  emit(entries: object[]) {
    this.callback(entries as ResizeObserverEntry[], this as unknown as ResizeObserver);
  }
}

// * what a mock was told to watch, and to stop watching. toHaveBeenCalledWith compares elements structurally: every
// * empty div is equal to another, so compare identities
const targetsOf = (spy: ResizeObserverMock['observe']): Element[] => spy.mock.calls.map((call) => call[0]);
export const observed = (instance: ResizeObserverMock) => targetsOf(instance.observe);
export const unobserved = (instance: ResizeObserverMock) => targetsOf(instance.unobserve);

/** The mock that watches `target` now (one that let it go, or was disconnected, does not) */
export function findResizeObserver(target: Element) {
  return resizeObserverInstances.find((instance) => instance.targets.has(target));
}

/** Tells the mock that watches `target` that it changed size: an entry of `target` with `entry`'s fields */
export function emitResize(target: Element, entry: object = {}) {
  const observer = findResizeObserver(target);
  expect(observer).toBeInstanceOf(ResizeObserverMock);
  observer.emit([{target, ...entry}]);
  return observer;
}
