import type Scrollable from '@components/scrollable';
import safeAssign from '@helpers/object/safeAssign';

/**
 * Re-checks a scrollable's load triggers after a load, for as long as the loads
 * keep producing something.
 * `getProgress` has to be monotonic — a count of what has been loaded or shown,
 * reset through `reset()` and never otherwise going backwards. That is the whole
 * reason this terminates, and it is why it must not be a *measurement*: an
 * element's height reads 0 while its container is hidden and N once it is shown,
 * which is not progress in either direction but differs from the last reading
 * both ways round, and hands the loop straight back.
 */
export default class ScrollableRefiller<Key extends string = string> {
  private scrollable: Pick<Scrollable, 'checkForTriggers'>;
  private getProgress: (key: Key) => number;

  private progress: Map<Key, number> = new Map();
  private scheduled: Set<Key> = new Set();

  constructor(options: {
    scrollable: ScrollableRefiller<Key>['scrollable'],
    getProgress: ScrollableRefiller<Key>['getProgress']
  }) {
    safeAssign(this, options);
  }

  /**
   * Call once a load for `key` has finished. `middleware` cancels the check when
   * whatever loaded is gone by the time it runs.
   */
  public schedule(key: Key, middleware?: () => boolean) {
    if(this.scheduled.has(key)) {
      return;
    }

    this.scheduled.add(key);
    setTimeout(() => {
      this.scheduled.delete(key);
      if(middleware && !middleware()) {
        return;
      }

      // A list shorter than its viewport always fires the bottom trigger. Require progress on repeat checks so an empty load cannot loop.
      const progress = this.getProgress(key);
      const last = this.progress.get(key);
      if(last !== undefined && progress <= last) {
        return;
      }

      this.progress.set(key, progress);
      this.scrollable.checkForTriggers();
    }, 0);
  }

  public reset(key?: Key) {
    if(key === undefined) {
      this.progress.clear();
      this.scheduled.clear();
      return;
    }

    this.progress.delete(key);
    this.scheduled.delete(key);
  }
}
