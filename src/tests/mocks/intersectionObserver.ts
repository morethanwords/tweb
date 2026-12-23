export class IntersectionObserverMock {
  disconnect() {}
  observe() {}
  unobserve() {}
  takeRecords(): IntersectionObserverEntry[] {
    return [];
  }
}

export class ManualIntersectionObserverMock extends IntersectionObserverMock {
  static deliver: (entries: Partial<IntersectionObserverEntry>[]) => void;

  constructor(callback: IntersectionObserverCallback) {
    super();
    ManualIntersectionObserverMock.deliver = (entries) => callback(entries as IntersectionObserverEntry[], this as any);
  }
}
