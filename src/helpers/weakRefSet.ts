// Members are held weakly: a long-lived registry must not retain the DOM subtrees of owners that never unregistered.
export default class WeakRefSet<T extends object> extends Set<WeakRef<T>> {
  /** Register `value` and return the ref to pass back to `delete` when the owner does clean up. */
  public track(value: T) {
    const ref = new WeakRef(value);
    this.add(ref);
    return ref;
  }

  public forEachLive(callback: (value: T) => void) {
    for(const ref of this) {
      const value = ref.deref();
      if(!value) {
        this.delete(ref);
        continue;
      }

      callback(value);
    }
  }
}
