export type IntersectionTarget = Element;
export type IntersectionCallback = (entry: IntersectionObserverEntry) => void;

const DEFAULT_FREEZE_KEY = Symbol('default');

export default class SuperIntersectionObserver {
  private observing: Map<IntersectionTarget, Set<IntersectionCallback>>;
  private observingQueue: SuperIntersectionObserver['observing'];
  private observer: IntersectionObserver;
  private freezedObservingNew: boolean;
  private freezeKeys: Set<symbol>;

  constructor(private init?: IntersectionObserverInit) {
    this.observing = new Map();
    this.observingQueue = new Map();
    this.freezedObservingNew = false;
    this.freezeKeys = new Set();

    this.observer = this.createObserver();
  }

  private createObserver() {
    return new IntersectionObserver((entries) => {
      const observing = this.observing;
      for(let i = 0, length = entries.length; i < length; ++i) {
        const entry = entries[i];
        const callbacks = observing.get(entry.target);
        if(!callbacks) {
          console.error('intersection process no callbacks:', entry);
          debugger;
          continue;
        }

        for(const callback of callbacks) {
          try {
            callback(entry);
          } catch(err) {
            console.error('intersection process callback error:', err);
          }
        }
      }
    }, this.init);
  }

  /** The margin of a live observer cannot be changed, so all the targets go over to a new one */
  public setRootMargin(rootMargin: string) {
    if(this.init?.rootMargin === rootMargin) return;
    this.init = {...this.init, rootMargin};
    this.observer.disconnect();
    this.observer = this.createObserver();
    for(const target of this.observing.keys()) this.observer.observe(target);
  }

  public disconnect() {
    this.observing.clear();
    this.observingQueue.clear();
    this.observer.disconnect();
  }

  public toggleObservingNew(value: boolean, key = DEFAULT_FREEZE_KEY) {
    if(value) {
      this.freezeKeys.add(key);
    } else {
      this.freezeKeys.delete(key);
    }

    const next = this.freezeKeys.size > 0;
    if(this.freezedObservingNew === next) {
      return;
    }

    this.freezedObservingNew = next;

    const queue = this.observingQueue;
    if(!next && queue.size) {
      for(const [target, callbacks] of queue) {
        for(const callback of callbacks) {
          this.observe(target, callback);
        }
      }

      queue.clear();
    }
  }

  public has(target: IntersectionTarget, callback: IntersectionCallback, observing = this.observing) {
    const callbacks = observing.get(target);
    return !!(callbacks && callbacks.has(callback));
  }

  public observe(target: IntersectionTarget, callback: IntersectionCallback) {
    if(this.freezedObservingNew && this.has(target, callback)) {
      return;
    }

    const observing = this.freezedObservingNew ? this.observingQueue : this.observing;
    let callbacks = observing.get(target);
    if(callbacks && callbacks.has(callback)) {
      return;
    }

    if(!callbacks) {
      callbacks = new Set();
      observing.set(target, callbacks);

      if(observing === this.observing) {
        this.observer.observe(target);
      }
    }

    callbacks.add(callback);
  }

  // Re-delivers an entry to every callback of an already-observed target (a plain re-`observe` only does for a target's sole callback). No-op while frozen: the queued target is delivered on drain.
  public reobserve(target: IntersectionTarget) {
    if(this.freezedObservingNew || !this.observing.has(target)) {
      return;
    }

    this.observer.unobserve(target);
    this.observer.observe(target);
  }

  public unobserve(target: IntersectionTarget, callback: IntersectionCallback) {
    const observing = this.freezedObservingNew && !this.has(target, callback) ? this.observingQueue : this.observing;
    const callbacks = observing.get(target);
    if(!callbacks) {
      return;
    }

    callbacks.delete(callback);
    if(!callbacks.size) {
      observing.delete(target);
      this.observer.unobserve(target);
    }
  }
}
