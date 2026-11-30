import {getOverlayRoot} from '@helpers/appWindow';
import createElementFromMarkup from '@helpers/createElementFromMarkup';
import {GrabEvent} from '@helpers/dom/attachGrabListeners';
import safePlay from '@helpers/dom/safePlay';
import setCurrentTime from '@helpers/dom/setCurrentTime';
import limitSymbols from '@helpers/string/limitSymbols';
import toHHMMSS from '@helpers/string/toHHMMSS';
import getKnownDuration from '@helpers/getKnownDuration';
import appMediaPlaybackController from '@components/appMediaPlaybackController';
import {VideoTimestamp} from '@components/mediaViewer/base';
import RangeSelector from '@components/rangeSelector';
import {observeResize} from '@components/resizeObserver';
import createMediaProgressTicker from '@helpers/mediaProgressTicker';

const MIN_VIDEO_TIMESTAMP_SEGMENT_WIDTH = 7; // -2px padding will be 5px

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

  protected progressTicker: ReturnType<typeof createMediaProgressTicker>;

  protected media: HTMLMediaElement;
  protected streamable: boolean;

  protected static svgClipPathIdSeed = 0;
  protected usedClipPathId: number;
  protected clipPathSvg: SVGSVGElement;

  protected segments: VideoTimestampSegment[] = [];
  // protected lastOnPlayTime: number;
  // protected lastOnPlayCurrentTime: number;

  protected unobserveResize?: () => void;
  protected activeSegmentIdx: number;
  protected hoverRAF: number;

  constructor(protected options: {
    withTransition?: boolean,
    useTransform?: boolean,
    onSeekStart?: () => void,
    onSeekEnd?: () => void,
    onTimeUpdate?: (time: number) => void,
    onHover?: (progress: number) => void,
    onPointerOut?: () => void,
    videoTimestamps?: VideoTimestamp[],
    withTime?: boolean,
    appendToTimeElement?: HTMLElement
  } = {}) {
    super({
      ariaLabel: 'AccDescr.PlaybackPosition',
      // * a decimal one: Firefox checks a value against a step of 1/60 with too little precision, takes every time
      // * shown as invalid and shows its validation message as the bar's tooltip
      step: 0.01,
      min: 0,
      max: 1,
      withTransition: options.withTransition,
      useTransform: options.useTransform,
      // * a playback bar follows the tape, not the line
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
      // this.setLoadProgress();
    } else if(this.filledLoad) {
      this.filledLoad.classList.toggle('hide', !streamable);
    }

    this.media = media;
    this.streamable = streamable;

    // Before anything draws: both bars divide by `max`, which is still the constructor's 1 until
    // this runs. A media that is already positioned and paused — reopening a chat on a track you
    // stopped halfway — never fires an event afterwards to correct a bar drawn against the wrong
    // max, so it would sit at 100% for good.
    this.setSeekMax(duration);

    if(!media.paused || media.currentTime > 0) {
      this.onPlay();
    }

    this.setTimestampsClipPath();

    let wasPlaying = false;
    this.setListeners();
    this.setHandlers({
      onMouseDown: () => {
        wasPlaying = !this.media.paused;
        wasPlaying && this.media.pause();
        this.options?.onSeekStart?.();
        this.container.classList.add('media-progress-line--seeking');
      },

      onMouseUp: (e) => {
        // cancelEvent(e.event);
        wasPlaying && safePlay(this.media);
        this.options?.onSeekEnd?.();
        this.container.classList.remove('media-progress-line--seeking');
      }
    });
  }

  protected initResizeObserver() {
    this.unobserveResize?.();
    this.unobserveResize = observeResize(this.filledContainer, () => {
      this.setTimestampsClipPath();
    });
  }

  protected onHover = (e: MouseEvent) => {
    if(this.hoverRAF) {
      return;
    }

    if(this.options.onHover) {
      this.rect = this.container.getBoundingClientRect();
      this.options.onHover(this.getValueByEvent({x: e.pageX, y: e.pageY, event: e}));
    }

    if(!this.filledContainer) {
      return;
    }

    if(this.activeSegmentIdx !== undefined) {
      this.toggleSegment(this.activeSegmentIdx, false);
    }

    const bcr = this.filledContainer.getBoundingClientRect();
    const x = e.clientX - bcr.left;

    const segmentIdx = this.segments.findIndex((segment) => segment.left <= x && x <= segment.right);
    if(segmentIdx >= 0) {
      this.activeSegmentIdx = segmentIdx;
      this.toggleSegment(segmentIdx, true);
    }

    this.updateTimeAndSegment(x, bcr.width);
  }

  protected onPointerOut = () => {
    this.options.onPointerOut?.();

    if(this.filledContainer) {
      this.toggleSegment(this.activeSegmentIdx, false);
      this.activeSegmentIdx = undefined;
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

    this.currentTimeInfoElement.append(...[
      this.options.appendToTimeElement,
      this.currentSegmentElement,
      this.currentTimeElement
    ].filter(Boolean));

    this.filledContainer.append(this.filled, this.filledLoad);

    this.container.prepend(this.filledContainer);
    this.container.append(thumb, this.currentTimeInfoElement);

    this.initResizeObserver();
  }

  protected clearTimeAndSegment() {
    this.currentTimeElement.textContent = '';
    this.currentSegmentElement.textContent = '';
  }

  protected updateTimeAndSegment(x: number, width: number) {
    if(!this.media || !this.currentTimeInfoElement) {
      return;
    }

    if(x < 0 || x > width) {
      this.clearTimeAndSegment();
      return;
    }

    // * the length the bar is drawn for (setSeekMax): the media's own, or the message's while the media's is unknown
    const formattedTime = toHHMMSS(x / width * this.max | 0);
    this.currentTimeElement.textContent = formattedTime;

    if(this.segments?.length > 0) {
      const segment = this.segments.find((segment) => segment.left <= x && x <= segment.right);
      const timestamp = this.options.videoTimestamps?.find((timestamp) => timestamp.time === segment.time);
      this.currentSegmentElement.textContent = limitSymbols(timestamp?.text || '', 24, 27);
    }

    const infoBcr = this.currentTimeInfoElement.getBoundingClientRect();

    const pushFromRight = Math.min(0, width - (x + infoBcr.width / 2));
    const pushFromLeft = Math.max(0, infoBcr.width / 2 - x);

    this.currentTimeInfoElement.style.setProperty('--current-time-info-x', x + pushFromLeft + pushFromRight + 'px');
  }

  protected setTimestampsClipPath() {
    this.removeClipPathFromDOM();
    this.segments = [];

    if(!this.options.videoTimestamps?.length && !this.options.withTime) {
      return;
    }

    this.wrapProgressLinesInContainer();

    const bcr = this.filledContainer.getBoundingClientRect();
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

    this.filledContainer.style.clipPath = `url(#${clipPathId})`;
  }

  protected getTimestampSegments(totalWidth: number) {
    const {videoTimestamps} = this.options;
    if(!videoTimestamps?.length || !this.filledContainer) {
      return [];
    }

    // * the length the bar is drawn for, as the fill's: a stream's Infinity would put every mark at its start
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

  // * the media's own length, come in after the bar took the one handed in (a stream's Infinity, then its metadata)
  protected onDurationChange = () => {
    const max = this.max;
    this.setSeekMax(max);
    if(this.max === max) {
      return;
    }

    // * what the bar shows over its length, again over the new one: a paused media sends nothing else to redraw it
    this.setTimestampsClipPath();
    this.setProgress();
    this.streamable && this.setLoadProgress();
  };

  protected onEnded = () => {
    this.setProgress();
  };

  protected onPlay = () => {
    this.progressTicker?.stop();
    this.progressTicker = createMediaProgressTicker(this.media, this.container, () => this.setProgress());

    if(this.streamable) {
      this.setLoadProgress();
    }

    this.progressTicker.start();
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
    let scrubTime = super.scrub(e, this.snapScrubValue);
    // avoid `ended` when scrubbing to the end
    if(this.media.duration && scrubTime >= this.media.duration) {
      scrubTime = this.media.duration - 0.1;
    }
    setCurrentTime(this.media, scrubTime);
    return scrubTime;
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

      // console.log('onProgress range:', i, buf.start(i), buf.end(i), this.media);
    }

    // console.log('onProgress correct range:', nearestStart, end, this.media);

    const percents = this.max ? end / this.max : 0;
    this.filledLoad.style.width = (percents * 100) + '%';
    // this.filledLoad.style.transform = 'scaleX(' + percents + ')';
  }

  protected setSeekMax(duration?: number) {
    // * the media's own once known, else the one handed in, if that is one (a caller may hand on a stream's Infinity)
    if(this.max = getKnownDuration(this.media.duration, duration)) {
      this.seek.setAttribute('max', '' + this.max);
    } else {
      this.media.addEventListener('loadeddata', this.onLoadedData);
    }
  }

  public setProgress() {
    if(appMediaPlaybackController.isSafariBuffering(this.media)) {
      return;
    }

    // fix jumping progress on play
    // let currentTime: number;
    // const diff = (Date.now() - this.lastOnPlayTime) / 1000;
    // if(!this.media.paused && this.lastOnPlayTime && diff <= 1) {
    //   currentTime = this.lastOnPlayCurrentTime + diff;
    // } else {
    //   currentTime = this.media.currentTime;
    // }

    const currentTime = this.media.currentTime;
    this.options.onTimeUpdate?.(currentTime);
    const filled = super.setProgress(currentTime);

    // * the thumb goes where the fill ends: over the length the bar is drawn for, not the media's (Infinity, a stream's),
    // * and stays on the bar when the playback outruns the message's (rounded) length; nothing is filled without one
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
