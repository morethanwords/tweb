/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2026 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

export type FakeAppWindowObserver = {
  callback: (entries: Partial<IntersectionObserverEntry>[]) => void,
  options: IntersectionObserverInit,
  observed: Set<Element>,
  disconnected: boolean
};

/**
 * Observers the test answers in place of `createAppWindowIntersectionObserver`'s. The mock reads them when it is
 * called, not when it is made (it is hoisted over the test's own code):
 * `vi.mock('@helpers/dom/createAppWindowIntersectionObserver', () => ({default: (...args) => fakes.create(...args)}))`
 */
export default function fakeAppWindowObservers() {
  const observers: FakeAppWindowObserver[] = [];
  const create = (callback: FakeAppWindowObserver['callback'], options?: IntersectionObserverInit) => {
    const fake: FakeAppWindowObserver = {callback, options, observed: new Set(), disconnected: false};
    observers.push(fake);
    return {
      observe: (element: Element): void => {
        fake.observed.add(element);
      },
      unobserve: (element: Element): void => {
        fake.observed.delete(element);
      },
      disconnect: (): void => {
        fake.disconnected = true;
      }
    };
  };

  return {observers, create, live: () => observers.filter((observer) => !observer.disconnected)};
}
