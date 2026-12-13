import {InputMessageReadMetric} from '@layer';
import {randomLong} from './random';
import clamp from './number/clamp';
import {makeFullMid} from '@appManagers/utils/messages/fullMid';

/**
 * Port of tdesktop's `HistoryView::ReadMetricsTracker` (history_view_read_metrics_tracker.cpp):
 * collects per-post engagement metrics (`messages.reportReadMetrics`) while channel posts are in
 * Coordinate space is arbitrary but must be consistent within a batch; this port uses client
 * (getBoundingClientRect) pixels.
 */

const GRACE_PERIOD = 300;
const ACTIVITY_TIMEOUT = 15 * 1000;
const MAX_TRACKING_DURATION = 5 * 60 * 1000;
const MIN_REPORT_THRESHOLD = 300;

export type FinalizedReadMetric = {
  peerId: PeerId,
  metric: Omit<InputMessageReadMetric.inputMessageReadMetric, '_'>
};

/**
 * Where a read was and what brought the post there (News: its list and the recommendation it came in, with the layout as
 * its role). A read is of one attribution: another one for the same post ends it and starts the next, as on iOS
 */
export type ReadMetricAttribution = Pick<InputMessageReadMetric.inputMessageReadMetric, 'surface' | 'recommendation_id' | 'recommendation_rank' | 'recommendation_role'>;

/** A post pushed of a peer other than the batch's (a feed of many channels' posts), or with an attribution. */
export type ReadMetricEntry = {peerId?: PeerId, attribution?: ReadMetricAttribution};

type TrackedItem = {
  peerId: PeerId,
  msgId: number,
  attribution?: ReadMetricAttribution,
  viewId: string,
  entryGraceStart: number,
  trackingStarted: number,
  lastUpdate: number,
  totalInView: number,
  activeInView: number,
  seenTop: number,
  seenBottom: number,
  maxItemHeight: number,
  maxViewportHeight: number,
  entryGracePending: boolean,
  exitGracePending: boolean,
  exitGraceStart: number
};

// * the activity window is 15 s: a second's granularity is plenty
const ACTIVITY_THROTTLE = 1000;

/** The user's input for a tracker's active time, taken at most once a second, from however many events. */
export function createReadMetricsActivity(getTracker: () => ReadMetricsTracker | undefined) {
  let last = 0;
  return () => {
    const now = Date.now();
    if(now - last < ACTIVITY_THROTTLE) return;
    last = now;
    getTracker()?.registerActivity();
  };
}

const getKey = (peerId: PeerId, msgId: number, attribution?: ReadMetricAttribution): string => {
  const key = makeFullMid(peerId, msgId);
  return attribution ? key + ':' + [attribution.surface, attribution.recommendation_id, attribution.recommendation_rank, attribution.recommendation_role].join(':') : key;
};

export default class ReadMetricsTracker {
  // * by `getKey`: the post, of its peer, as attributed
  private tracked: Map<string, TrackedItem> = new Map();
  private currentlyVisible: Set<string> = new Set();

  private batchNow = 0;
  private batchPeerId: PeerId;
  private batchViewportHeight = 0;
  private batchVisibleTop = 0;
  private batchVisibleBottom = 0;
  private batchVisible: Set<string> = new Set();

  private lastActivity = 0;
  private appActive = true;
  private screenActive = true;
  private paused = false;
  private pausedSince = 0;
  private timeout: number;

  constructor(private onFinalize: (finalized: FinalizedReadMetric) => void) {}

  // Push every post overlapping the viewport before endBatch. Omitted posts enter the exit grace period.
  public startBatch(peerId: PeerId, visibleTop: number, visibleBottom: number) {
    this.batchNow = Date.now();
    this.sync(this.batchNow);
    this.batchPeerId = peerId;
    this.batchViewportHeight = visibleBottom - visibleTop;
    this.batchVisibleTop = visibleTop;
    this.batchVisibleBottom = visibleBottom;
    this.batchVisible.clear();
  }

  public push(msgId: number, itemTop: number, itemHeight: number, entry?: ReadMetricEntry) {
    const peerId = entry?.peerId ?? this.batchPeerId;
    const attribution = entry?.attribution;
    const key = getKey(peerId, msgId, attribution);
    this.batchVisible.add(key);

    const clippedTop = Math.max(itemTop, this.batchVisibleTop) - itemTop;
    const clippedBottom = Math.min(itemTop + itemHeight, this.batchVisibleBottom) - itemTop;

    const addTracked = () => {
      this.tracked.set(key, {
        peerId,
        msgId,
        attribution,
        viewId: '',
        entryGraceStart: this.batchNow,
        trackingStarted: 0,
        lastUpdate: 0,
        totalInView: 0,
        activeInView: 0,
        seenTop: clippedTop,
        seenBottom: clippedBottom,
        maxItemHeight: itemHeight,
        maxViewportHeight: this.batchViewportHeight,
        entryGracePending: true,
        exitGracePending: false,
        exitGraceStart: 0
      });
    };

    const tracked = this.tracked.get(key);
    if(!tracked) {
      addTracked();
      return;
    }

    if(tracked.exitGracePending) {
      if(this.batchNow - tracked.exitGraceStart >= GRACE_PERIOD) {
        this.finalize(tracked);
        this.tracked.delete(key);
        addTracked();
        return;
      }

      tracked.exitGracePending = false;
      tracked.exitGraceStart = 0;
      tracked.lastUpdate = this.batchNow;
    }

    tracked.seenTop = Math.min(tracked.seenTop, clippedTop);
    tracked.seenBottom = Math.max(tracked.seenBottom, clippedBottom);
    tracked.maxItemHeight = Math.max(tracked.maxItemHeight, itemHeight);
    tracked.maxViewportHeight = Math.max(tracked.maxViewportHeight, this.batchViewportHeight);
  }

  public endBatch() {
    for(const [key, tracked] of this.tracked) {
      if(this.batchVisible.has(key)) {
        continue;
      }

      if(tracked.entryGracePending) {
        this.tracked.delete(key);
        continue;
      }

      if(!tracked.exitGracePending) {
        tracked.exitGracePending = true;
        tracked.exitGraceStart = this.batchNow;
      }
    }

    const previous = this.currentlyVisible;
    this.currentlyVisible = this.batchVisible;
    this.batchVisible = previous;
    this.batchVisible.clear();
    this.restartTimer();
  }

  public registerActivity() {
    if(!this.appActive || !this.screenActive) {
      return;
    }

    const now = Date.now();
    const activityDeadline = this.activeUntil();
    if(activityDeadline && activityDeadline < now) {
      this.sync(now);
    }

    this.lastActivity = now;
    this.restartTimer();
  }

  public setAppActive(active: boolean) {
    if(this.appActive === active) {
      return;
    }

    this.appActive = active;
    this.refreshPaused(Date.now());
  }

  public setScreenActive(active: boolean) {
    if(this.screenActive === active) {
      return;
    }

    this.screenActive = active;
    this.refreshPaused(Date.now());
  }

  public finalizeAll() {
    this.sync(Date.now());
    for(const [, tracked] of this.tracked) {
      this.finalize(tracked);
    }

    this.tracked.clear();
    this.currentlyVisible.clear();
    this.clearTimeout();
  }

  private onTimeout = () => {
    this.timeout = undefined;
    this.sync(Date.now());
  };

  private sync(now: number) {
    const activeUntil = this.activeUntil();
    this.processTransitions(now, activeUntil);
    this.accumulate(now, activeUntil);
    this.restartTimer();
  }

  private processTransitions(now: number, activeUntil: number) {
    for(const [key, tracked] of this.tracked) {
      if(tracked.entryGracePending && !this.paused && now - tracked.entryGraceStart >= GRACE_PERIOD) {
        tracked.entryGracePending = false;
        tracked.viewId = randomLong();
        tracked.trackingStarted = tracked.entryGraceStart;
        tracked.lastUpdate = tracked.trackingStarted;
      }

      if(tracked.exitGracePending && !this.paused && now - tracked.exitGraceStart >= GRACE_PERIOD) {
        this.finalize(tracked);
        this.tracked.delete(key);
        continue;
      }

      if(tracked.viewId && !tracked.entryGracePending && !tracked.exitGracePending) {
        const deadline = tracked.trackingStarted + MAX_TRACKING_DURATION;
        if(now >= deadline) {
          if(!this.paused && this.currentlyVisible.has(key) && tracked.lastUpdate < deadline) {
            this.addElapsed(tracked, tracked.lastUpdate, deadline, activeUntil);
            tracked.lastUpdate = deadline;
          }

          this.finalize(tracked);
          this.tracked.delete(key);
          continue;
        }
      }
    }
  }

  private accumulate(now: number, activeUntil: number) {
    for(const [key, tracked] of this.tracked) {
      if(!tracked.viewId || tracked.entryGracePending || tracked.exitGracePending || tracked.lastUpdate <= 0) {
        continue;
      }

      if(this.paused || !this.currentlyVisible.has(key)) {
        tracked.lastUpdate = now;
        continue;
      }

      this.addElapsed(tracked, tracked.lastUpdate, now, activeUntil);
      tracked.lastUpdate = now;
    }
  }

  private refreshPaused(now: number) {
    const paused = !this.appActive || !this.screenActive;
    if(this.paused === paused) {
      return;
    }

    if(paused) {
      const activeUntil = this.activeUntil();
      this.processTransitions(now, activeUntil);
      this.accumulate(now, activeUntil);
      this.pausedSince = now;
      for(const [, tracked] of this.tracked) {
        if(tracked.entryGracePending || tracked.exitGracePending) {
          continue;
        }

        tracked.lastUpdate = now;
      }
    } else {
      const delta = now - this.pausedSince;
      for(const [, tracked] of this.tracked) {
        if(tracked.entryGracePending) {
          tracked.entryGraceStart = tracked.entryGraceStart < this.pausedSince ? tracked.entryGraceStart + delta : now;
        } else if(tracked.exitGracePending) {
          tracked.exitGraceStart = tracked.exitGraceStart < this.pausedSince ? tracked.exitGraceStart + delta : now;
        } else if(tracked.viewId) {
          tracked.lastUpdate = now;
        }
      }

      this.pausedSince = 0;
    }

    this.paused = paused;
    this.restartTimer();
  }

  private restartTimer() {
    if(!this.tracked.size) {
      this.clearTimeout();
      return;
    }

    const now = Date.now();
    let nearest = 0;
    const updateNearest = (deadline: number) => {
      if(!deadline) {
        return;
      }

      if(!nearest || deadline < nearest) {
        nearest = deadline;
      }
    };

    const activityDeadline = this.activeUntil();
    for(const [key, tracked] of this.tracked) {
      if(tracked.entryGracePending && !this.paused) {
        updateNearest(tracked.entryGraceStart + GRACE_PERIOD);
      } else if(tracked.exitGracePending && !this.paused) {
        updateNearest(tracked.exitGraceStart + GRACE_PERIOD);
      } else if(tracked.viewId) {
        updateNearest(tracked.trackingStarted + MAX_TRACKING_DURATION);
        if(!this.paused && this.currentlyVisible.has(key) && activityDeadline > now) {
          updateNearest(activityDeadline);
        }
      }
    }

    if(!nearest) {
      this.clearTimeout();
      return;
    }

    this.clearTimeout();
    this.timeout = self.setTimeout(this.onTimeout, Math.max(nearest - now, 0));
  }

  private clearTimeout() {
    if(this.timeout !== undefined) {
      self.clearTimeout(this.timeout);
      this.timeout = undefined;
    }
  }

  private activeUntil() {
    return this.lastActivity ? this.lastActivity + ACTIVITY_TIMEOUT : 0;
  }

  private addElapsed(tracked: TrackedItem, from: number, till: number, activeUntil: number) {
    if(till <= from) {
      return;
    }

    tracked.totalInView += till - from;
    if(activeUntil > from) {
      tracked.activeInView += Math.max(Math.min(till, activeUntil) - from, 0);
      tracked.activeInView = Math.min(tracked.activeInView, tracked.totalInView);
    }
  }

  private finalize(tracked: TrackedItem) {
    if(!tracked.viewId || tracked.totalInView < MIN_REPORT_THRESHOLD) {
      return;
    }

    const heightRatio = tracked.maxViewportHeight > 0 ?
      Math.round(tracked.maxItemHeight * 1000 / tracked.maxViewportHeight) :
      0;
    const seenRange = tracked.maxItemHeight > 0 ?
      clamp(Math.round((tracked.seenBottom - tracked.seenTop) * 1000 / tracked.maxItemHeight), 0, 1000) :
      0;

    this.onFinalize({
      peerId: tracked.peerId,
      metric: {
        ...tracked.attribution,
        msg_id: tracked.msgId,
        view_id: tracked.viewId,
        time_in_view_ms: Math.round(tracked.totalInView),
        active_time_in_view_ms: Math.round(tracked.activeInView),
        height_to_viewport_ratio_permille: heightRatio,
        seen_range_ratio_permille: seenRange
      }
    });
  }
}
