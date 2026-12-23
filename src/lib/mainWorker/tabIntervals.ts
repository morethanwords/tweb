/** Intervals tabs keep in the worker: a page's timers are throttled in a background tab, the worker's are not. Each goes with the tab that set it, as the worker outlives a closed or reloaded tab */
export default class TabIntervals {
  private bySource = new Map<MessageEventSource, Set<number>>();

  constructor(private tick: (intervalId: number, source: MessageEventSource) => void) {}

  public set(timeout: number, source: MessageEventSource) {
    const intervalId = setInterval(() => {
      this.tick(intervalId, source);
    }, timeout) as any as number;

    let intervals = this.bySource.get(source);
    if(!intervals) {
      this.bySource.set(source, intervals = new Set());
    }

    intervals.add(intervalId);
    return intervalId;
  }

  public clear(intervalId: number, source: MessageEventSource) {
    clearInterval(intervalId);

    const intervals = this.bySource.get(source);
    if(intervals?.delete(intervalId) && !intervals.size) {
      this.bySource.delete(source);
    }
  }

  public releaseSource(source: MessageEventSource) {
    const intervals = this.bySource.get(source);
    if(!intervals) {
      return;
    }

    this.bySource.delete(source);
    intervals.forEach((intervalId) => clearInterval(intervalId));
  }
}
