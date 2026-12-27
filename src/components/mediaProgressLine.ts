import {getOverlayRoot} from '@helpers/appWindow';
import createElementFromMarkup from '@helpers/createElementFromMarkup';
import {GrabEvent} from '@helpers/dom/attachGrabListeners';
import safePlay from '@helpers/dom/safePlay';
import setCurrentTime from '@helpers/dom/setCurrentTime';
import clamp from '@helpers/number/clamp';
import sequentialDom from '@helpers/sequentialDom';
import limitSymbols from '@helpers/string/limitSymbols';
import toHHMMSS from '@helpers/string/toHHMMSS';
import getKnownDuration from '@helpers/getKnownDuration';
import appMediaPlaybackController from '@components/appMediaPlaybackController';
import {VideoTimestamp} from '@components/mediaViewer/base';
import RangeSelector from '@components/rangeSelector';
import {observeResize} from '@components/resizeObserver';
import createMediaProgressTicker from '@helpers/mediaProgressTicker';

const MIN_VIDEO_TIMESTAMP_SEGMENT_WIDTH = 7;

type VideoTimestampSegment = {
  time: number;
  left: number;
  right: number;
}

export default class MediaProgressLine extends RangeSelector {
  protected filledContainer?: HTMLDivElement;
  protected filledLoad: HTMLDivElement;

  protected currentTimeInfoElement?: HTMLDivElement;
  protected currentTimeElement?: HTMLDivElement;
  protected currentSegmentElement?: HTMLDivElement;

  protected progressTicker?: ReturnType<typeof createMediaProgressTicker>;

  protected media: HTMLMediaElement;
  protected streamable?: boolean;

  protected static svgClipPathIdSeed = 0;
  protected usedClipPathId: number;
  protected clipPathSvg: SVGSVGElement;

  protected segments: VideoTimestampSegment[] = [];

  protected unobserveResize?: () => void;
  protected activeSegmentIdx?: number;
  private hoverX?: number;

  constructor(protected options: {
    withTransition?: boolean,
    useTransform?: boolean,
    onSeekStart?: () => void,
    onSeekEnd?: (wasPlaying: boolean) => boolean,
    onTimeUpdate?: (time: number) => void,
    onHover?: (progress: number) => void,
    onPointerOut?: () => void,
    videoTimestamps?: VideoTimestamp[],
    withTime?: boolean,
    appendToTimeElement?: HTMLElement
  } = {}) {
    super({
      ariaLabel: 'AccDescr.PlaybackPosition',
      // Firefox checks a value against a step of 1/60 with too little precision and shows every time as invalid
      step: 0.01,
      min: 0,
      max: 1,
      withTransition: options.withTransition,
      useTransform: options.useTransform,
      keepLTR: true
    }, 0);
  }

  public setMedia({
    media,
    streamable,
    duration
  }: {
    media: HTMLMediaElement,
    streamable?: boolean,
    duration?: number
  }) {
    if(this.media) {
      this.removeListeners();
    }

    if(streamable && !this.filledLoad) {
      this.filledLoad = document.createElement('div');
      this.filledLoad.classList.add('progress-line__filled', 'progress-line__loaded');
      this.container.prepend(this.filledLoad);
    } else if(this.filledLoad) {
      this.filledLoad.classList.toggle('hide', !streamable);
    }

    this.media = media;
    this.streamable = streamable;

    // before anything draws: a paused, positioned media fires no event afterwards, so a bar drawn against the constructor's max would sit at 100%
    this.setSeekMax(duration);

    if(!media.paused || media.currentTime > 0) {
      this.onPlay();
    }

    this.setTimestampsClipPath();

    let wasPlaying = false;
    this.setListeners();
    this.setHandlers({
      onScrub: (time) => {
        // Avoid `ended` at the right edge, including when End moves the native slider.
        if(media.duration && time >= media.duration) time = Math.max(0, media.duration - 0.1);
        setCurrentTime(media, time);
      },
      onMouseDown: () => {
        wasPlaying = !this.media.paused;
        wasPlaying && this.media.pause();
        this.options?.onSeekStart?.();
        this.container.classList.add('media-progress-line--seeking');
      },

      onMouseUp: () => {
        const resume = this.options.onSeekEnd?.(wasPlaying) !== false;
        if(wasPlaying && resume) safePlay(this.media);
        this.container.classList.remove('media-progress-line--seeking');
      }
    });
  }

  protected initResizeObserver() {
    this.unobserveResize?.();
    if(!this.filledContainer) return;
    this.unobserveResize = observeResize(this.filledContainer, () => {
      this.setTimestampsClipPath();
    });
  }

  protected onHover = (e: MouseEvent) => {
    const pending = this.hoverX !== undefined;
    this.hoverX = e.clientX;
    if(pending) return;

    let rect: DOMRect;
    sequentialDom.measure(() => {
      if(this.hoverX !== undefined) rect = this.container.getBoundingClientRect();
    });
    sequentialDom.mutate(() => {
      if(this.hoverX === undefined || !rect) return;
      const x = this.hoverX - rect.left;
      this.hoverX = undefined;
      if(!rect.width) return;
      this.options.onHover?.(clamp(x / rect.width, 0, 1));
      if(!this.filledContainer) return;

      this.updateTimeAndSegment(x, rect.width);
    });
  }

  protected onPointerOut = () => {
    this.hoverX = undefined;
    this.options.onPointerOut?.();

    this.setActiveSegment(undefined);
  }

  private setActiveSegment(idx: number | undefined) {
    if(this.activeSegmentIdx === idx) return;
    if(this.activeSegmentIdx !== undefined && this.activeSegmentIdx >= 0) {
      this.toggleSegment(this.activeSegmentIdx, false);
    }
    this.activeSegmentIdx = idx;
    if(idx !== undefined && idx >= 0) {
      this.toggleSegment(idx, true);
    }
  }

  protected toggleSegment(idx: number, active: boolean) {
    const element = this.clipPathSvg?.querySelector(`rect:nth-child(${idx + 1})`);
    if(!element) {
      return;
    }

    if(active) element.setAttribute('data-active', 'true');
    else element.removeAttribute('data-active');
  }

  protected wrapProgressLinesInContainer() {
    if(this.filledContainer) {
      return;
    }

    this.container.classList.add('media-progress-line');

    this.filledContainer = document.createElement('div');
    this.filledContainer.classList.add('media-progress-line__filled-container');

    const thumb = document.createElement('div');
    thumb.classList.add('media-progress-line__thumb');

    this.currentTimeInfoElement = document.createElement('div');
    this.currentTimeInfoElement.classList.add('media-progress-line__current-time-info');

    this.currentTimeElement = document.createElement('div');
    this.currentTimeInfoElement.classList.add('media-progress-line__current-time');

    this.currentSegmentElement = document.createElement('div');
    this.currentTimeInfoElement.classList.add('media-progress-line__current-segment');

    if(this.options.appendToTimeElement) {
      this.currentTimeInfoElement.append(this.options.appendToTimeElement);
    }
    this.currentTimeInfoElement.append(this.currentSegmentElement, this.currentTimeElement);

    this.filledContainer.append(this.filled, this.filledLoad);

    this.container.prepend(this.filledContainer);
    this.container.append(thumb, this.currentTimeInfoElement);

    if(this.options.videoTimestamps?.length) this.initResizeObserver();
  }

  protected clearTimeAndSegment() {
    if(this.currentTimeElement) this.currentTimeElement.textContent = '';
    if(this.currentSegmentElement) this.currentSegmentElement.textContent = '';
  }

  protected updateTimeAndSegment(x: number, width: number) {
    if(!this.media || !this.currentTimeInfoElement) {
      return;
    }

    if(x < 0 || x > width) {
      this.setActiveSegment(undefined);
      this.clearTimeAndSegment();
      return;
    }

    const formattedTime = toHHMMSS(x / width * this.max | 0);
    if(this.currentTimeElement && this.currentTimeElement.textContent !== formattedTime) {
      this.currentTimeElement.textContent = formattedTime;
    }

    if(this.segments?.length > 0) {
      const activeSegmentIdx = this.segments.findIndex((segment) => segment.left <= x && x <= segment.right);
      this.setActiveSegment(activeSegmentIdx);
      const segment = this.segments[activeSegmentIdx];
      const timestamp = this.options.videoTimestamps?.find((timestamp) => timestamp.time === segment?.time);
      if(this.currentSegmentElement) {
        this.currentSegmentElement.textContent = limitSymbols(timestamp?.text || '', 24, 27);
      }
    }

    // Percentages in translateX refer to the tooltip's own width, even as its text changes.
    this.currentTimeInfoElement.style.transform = `translateX(clamp(0px, ${x}px - 50%, ${width}px - 100%))`;
  }

  protected setTimestampsClipPath() {
    this.removeClipPathFromDOM();
    this.activeSegmentIdx = undefined;
    this.segments = [];

    if(!this.options.videoTimestamps?.length && !this.options.withTime) {
      return;
    }

    this.wrapProgressLinesInContainer();
    const filledContainer = this.filledContainer;
    if(!this.options.videoTimestamps?.length || !filledContainer) return;

    const bcr = filledContainer.getBoundingClientRect();
    const totalWidth = bcr.width;

    const segments = this.segments = this.getTimestampSegments(totalWidth);
    if(!segments?.length) {
      return;
    }

    const margin = 1;

    const rects = segments.map((segment) => `<rect x="${
      (segment.left + margin).toFixed(2)
    }" width="${
      (segment.right - segment.left - 2 * margin).toFixed(2)
    }" rx="1" />`);// }"

    this.usedClipPathId = ++MediaProgressLine.svgClipPathIdSeed;

    const svgId = `media-progress-line-clip-path-svg-${MediaProgressLine.svgClipPathIdSeed}`;
    const clipPathId = `media-progress-line-clip-path-${MediaProgressLine.svgClipPathIdSeed}`;

    this.removeClipPathFromDOM();

    this.clipPathSvg = createElementFromMarkup(`
      <svg width="0" height="0" class="media-progress-line-clip-path-svg" id="${svgId}">
        <clipPath id="${clipPathId}">
          ${rects.join('\n')}
        </clipPath>
      </svg>
    `);

    getOverlayRoot().append(this.clipPathSvg);

    filledContainer.style.clipPath = `url(#${clipPathId})`;
  }

  protected getTimestampSegments(totalWidth: number) {
    const {videoTimestamps} = this.options;
    if(!videoTimestamps?.length || !this.filledContainer) {
      return [];
    }

    const duration = this.max;
    if(!duration) {
      return [];
    }

    const timePoints = videoTimestamps.map(({time}) => time)
    .filter((time) => time >= 0 && time <= duration)
    .sort((a, b) => a - b);

    if(timePoints[0] !== 0) timePoints.unshift(0);
    timePoints.push(duration);

    const result: VideoTimestampSegment[] = [];

    let prevRight = 0;
    for(let i = 0; i < timePoints.length - 1; i++) {
      const left = Math.max(prevRight, timePoints[i] / duration * totalWidth);
      let right = timePoints[i + 1] / duration * totalWidth;

      if(right <= left) {
        continue;
      }

      right = Math.max(right, left + MIN_VIDEO_TIMESTAMP_SEGMENT_WIDTH);
      prevRight = right;

      if(right + MIN_VIDEO_TIMESTAMP_SEGMENT_WIDTH >= totalWidth) right = totalWidth;

      result.push({
        left,
        right,
        time: timePoints[i]
      });

      if(right === totalWidth) {
        break;
      }
    }

    return result;
  }

  public removeClipPathFromDOM() {
    this.clipPathSvg?.remove();
  }

  protected onLoadedData = () => {
    this.setSeekMax();
    this.setTimestampsClipPath();
  };

  protected onDurationChange = () => {
    const max = this.max;
    this.setSeekMax(max);
    if(this.max === max) {
      return;
    }

    // Redraw after the duration changes because paused media may send no later playback event to correct the old scale.
    this.setTimestampsClipPath();
    this.setProgress();
    this.streamable && this.setLoadProgress();
  };

  protected onEnded = () => {
    this.setProgress();
  };

  protected onPlay = () => {
    this.progressTicker?.stop();
    const progressTicker = this.progressTicker = createMediaProgressTicker(this.media, this.container, () => this.setProgress());

    if(this.streamable) {
      this.setLoadProgress();
    }

    progressTicker.start();
  };

  protected onTimeUpdate = () => {
    if(this.media.paused) {
      this.setProgress();

      if(this.streamable) {
        this.setLoadProgress();
      }
    }
  };

  protected onProgress = (e: Event) => {
    this.setLoadProgress();
  };

  protected scrub(e: GrabEvent) {
    return super.scrub(e, this.snapScrubValue);
  }

  protected snapScrubValue = (value: number) => {
    if(!this.segments?.length) {
      return value;
    }

    const totalWidth = this.segments[this.segments.length - 1].right;
    const x = value / this.max * totalWidth;
    for(const segment of this.segments) {
      if(segment.left - 2 <= x && x <= segment.left + 3) {
        return segment.time;
      }
    }

    return value;
  }

  protected setLoadProgress() {
    if(appMediaPlaybackController.isSafariBuffering(this.media)) {
      return;
    }

    const buf = this.media.buffered;
    const numRanges = buf.length;

    const currentTime = this.media.currentTime;
    let nearestStart = 0, end = 0;
    for(let i = 0; i < numRanges; ++i) {
      const start = buf.start(i);
      if(currentTime >= start && start >= nearestStart) {
        nearestStart = start;
        end = buf.end(i);
      }
    }

    const percents = this.max ? end / this.max : 0;
    this.filledLoad.style.width = (percents * 100) + '%';
  }

  protected setSeekMax(duration?: number) {
    if(this.max = getKnownDuration(this.media.duration, duration ?? 0)) {
      this.seek.setAttribute('max', '' + this.max);
    } else {
      this.media.addEventListener('loadeddata', this.onLoadedData);
    }
  }

  public setProgress() {
    if(appMediaPlaybackController.isSafariBuffering(this.media)) {
      return 0;
    }

    const currentTime = this.media.currentTime;
    this.options.onTimeUpdate?.(currentTime);
    const filled = super.setProgress(currentTime);

    // the thumb goes where the fill ends, over the bar's length, not the media's (a stream's Infinity)
    const progress = this.max ? filled : 0;
    this.container.style.setProperty('--progress', progress + '');
    return progress;
  }

  public setListeners() {
    super.setListeners();
    this.media.addEventListener('ended', this.onEnded);
    this.media.addEventListener('play', this.onPlay);
    this.media.addEventListener('pause', this.onTimeUpdate);
    this.media.addEventListener('timeupdate', this.onTimeUpdate);
    this.media.addEventListener('durationchange', this.onDurationChange);
    this.streamable && this.media.addEventListener('progress', this.onProgress);

    if(this.options.onHover || this.options.videoTimestamps || this.options.withTime) {
      this.container.addEventListener('pointermove', this.onHover);
      this.container.addEventListener('pointerout', this.onPointerOut);
    }
  }

  /** Holds on to it no more: what still waits for it to load would stay with it */
  public forgetMedia() {
    this.removeListeners();
    this.media = undefined!;
  }

  public removeListeners() {
    super.removeListeners();

    if(this.media) {
      this.media.removeEventListener('loadeddata', this.onLoadedData);
      this.media.removeEventListener('ended', this.onEnded);
      this.media.removeEventListener('play', this.onPlay);
      this.media.removeEventListener('pause', this.onTimeUpdate);
      this.media.removeEventListener('timeupdate', this.onTimeUpdate);
      this.media.removeEventListener('durationchange', this.onDurationChange);
      this.streamable && this.media.removeEventListener('progress', this.onProgress);
    }

    this.hoverX = undefined;
    this.container.removeEventListener('pointermove', this.onHover);
    this.container.removeEventListener('pointerout', this.onPointerOut);

    this.progressTicker?.stop();
    this.progressTicker = undefined;
  }

  public cleanup() {
    this.removeClipPathFromDOM();
    this.removeListeners();
    this.unobserveResize?.();
    this.segments = [];
  }
}
