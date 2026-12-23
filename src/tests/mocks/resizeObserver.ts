export const resizeObserverCtorCallback = vi.fn();
export const resizeObserverInstances: ResizeObserverMock[] = [];

export class ResizeObserverMock {
  constructor(cb: ResizeObserverCallback) {
    resizeObserverCtorCallback(cb);
    this.callback = cb;
    resizeObserverInstances.push(this);
  }

  targets = new Set<Element>();
  observe = vi.fn((target: Element) => void this.targets.add(target));
  unobserve = vi.fn((target: Element) => void this.targets.delete(target));
  disconnect = vi.fn(() => this.targets.clear());

  callback: ResizeObserverCallback;

  emit(entries: object[]) {
    this.callback(entries as ResizeObserverEntry[], this as unknown as ResizeObserver);
  }
}

// * what a mock was told to watch, and to stop watching. toHaveBeenCalledWith compares elements structurally: every
// * empty div is equal to another, so compare identities
const targetsOf = (spy: ResizeObserverMock['observe']): Element[] => spy.mock.calls.map((call) => call[0]);
export const observed = (instance: ResizeObserverMock) => targetsOf(instance.observe);
export const unobserved = (instance: ResizeObserverMock) => targetsOf(instance.unobserve);

export function findResizeObserver(target: Element) {
  return resizeObserverInstances.find((instance) => instance.targets.has(target));
}

export function emitResize(target: Element, entry: object = {}) {
  const observer = findResizeObserver(target);
  expect(observer).toBeInstanceOf(ResizeObserverMock);
  observer.emit([{target, ...entry}]);
  return observer;
}
