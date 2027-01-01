import type {MyDocument} from '@appManagers/appDocsManager';
import ProgressivePreloader from '@components/preloader';
import appMediaPlaybackController, {MediaItem, MediaListLoaderFactory, MediaSearchContext} from '@components/appMediaPlaybackController';
import {Message} from '@layer';
import getAudioAttribute from '@appManagers/utils/docs/getAudioAttribute';
import getAudioTitles from '@appManagers/utils/docs/getAudioTitles';
import mediaSizes from '@helpers/mediaSizes';
import {IS_SAFARI} from '@environment/userAgent';
import rootScope from '@lib/rootScope';
import cancelEvent from '@helpers/dom/cancelEvent';
import {attachClickEvent} from '@helpers/dom/clickEvent';
import LazyLoadQueue from '@components/lazyLoadQueue';
import deferredPromise, {CancellablePromise} from '@helpers/cancellablePromise';
import ListenerSetter, {Listener} from '@helpers/listenerSetter';
import noop from '@helpers/noop';
import findUpClassName from '@helpers/dom/findUpClassName';
import I18n, {joinElementsWith} from '@lib/langPack';
import Modes from '@config/modes';
import {MiddleEllipsisElement} from '@components/middleEllipsis';
import {formatFullSentTime} from '@helpers/date';
import throttleWithRaf from '@helpers/schedulers/throttleWithRaf';
import {NULL_PEER_ID} from '@appManagers/constants';
import formatBytes from '@helpers/formatBytes';
import createMediaProgressTicker from '@helpers/mediaProgressTicker';
import clamp from '@helpers/number/clamp';
import toHHMMSS from '@helpers/string/toHHMMSS';
import MediaProgressLine from '@components/mediaProgressLine';
import setInnerHTML from '@helpers/dom/setInnerHTML';
import wrapEmojiText from '@lib/richTextProcessor/wrapEmojiText';
import wrapSenderToPeer from '@components/wrappers/senderToPeer';
import wrapSentTime from '@components/wrappers/sentTime';
import getMediaFromMessage from '@appManagers/utils/messages/getMediaFromMessage';
import appDownloadManager from '@lib/appDownloadManager';
import wrapPhoto from '@components/wrappers/photo';
import renderMediaWithFadeIn from '@helpers/dom/renderMediaWithFadeIn';
import safePlay from '@helpers/dom/safePlay';
import playOrReload from '@helpers/dom/playOrReload';
import Row from '@components/rowTsx';
import createAudioTranscription from '@components/audioTranscription';
import {createPlayPauseIcon} from '@components/audioAnimatedIcon';
import {children, createRoot, JSX, Show} from 'solid-js';
import {createStore, SetStoreFunction} from 'solid-js/store';
import setCurrentTime from '@helpers/dom/setCurrentTime';
import makeError from '@helpers/makeError';
import {Middleware} from '@helpers/middleware';
import {hotListen} from '@helpers/hotModule';
import {SVG_NS} from '@helpers/dom/namespaces';


const UNMOUNT_PRELOADER = true;
const SUBTITLE_SEPARATOR = ' • ';

hotListen(import.meta.hot, rootScope, 'messages_media_read', ({mids, peerId}) => {
  mids.forEach((mid) => {
    const attr = `[data-mid="${mid}"][data-peer-id="${peerId}"]`;
    (Array.from(document.querySelectorAll(`.audio.is-unread${attr}, .media-round.is-unread${attr}`)) as HTMLElement[]).forEach((elem) => {
      // an audio row keeps `is-unread` in its store — stripping the class here would only last until
      // the next reactive update put it back.
      if(isAudioElement(elem)) elem.setUnread(false);
      else elem.classList.remove('is-unread');
    });
  });
});

// https://github.com/LonamiWebs/Telethon/blob/4393ec0b83d511b6a20d8a20334138730f084375/telethon/utils.py#L1285
export function decodeWaveform(waveform: Uint8Array | number[]) {
  if(!(waveform instanceof Uint8Array)) {
    waveform = new Uint8Array(waveform);
  }

  const bitCount = waveform.length * 8;
  const valueCount = bitCount / 5 | 0;
  if(!valueCount) {
    return new Uint8Array([]);
  }

  const result = new Uint8Array(valueCount);
  for(let i = 0; i < valueCount; i++) {
    const byteIndex = i * 5 / 8 | 0;
    const bitShift = i * 5 % 8;
    // read two bytes manually instead of DataView.getUint16, which over-reads by
    // a byte and throws when the last 5-bit value lands in the final byte (e.g.
    // 62-byte / 99-sample waveforms) — that threw away the whole waveform
    const low = waveform[byteIndex];
    const high = byteIndex + 1 < waveform.length ? waveform[byteIndex + 1] : 0;
    result[i] = ((low | (high << 8)) >> bitShift) & 0b00011111;
  }

  return result;
}

function createWaveformBars(waveform: Uint8Array, duration: number) {
  const barWidth = 2;
  const barMargin = 2;
  const barHeightMin = 4;
  const barHeightMax = mediaSizes.isMobile && false ? 16 : 23;

  const minW = mediaSizes.isMobile ? 152 : 190;
  const maxW = mediaSizes.isMobile ? 190 : 256;
  const availW = clamp(duration / 60 * maxW, minW, maxW);

  const normValue = Math.max(...waveform);
  const wfSize = waveform.length;
  const barCount = Math.min((availW / (barWidth + barMargin)) | 0, wfSize);

  let maxValue = 0;
  const maxDelta = barHeightMax - barHeightMin;

  let html = '';
  for(let i = 0, barX = 0, sumI = 0; i < wfSize; ++i) {
    const value = waveform[i] || 0;
    if((sumI + barCount) >= wfSize) {
      sumI = sumI + barCount - wfSize;
      if(sumI < (barCount + 1) / 2) {
        if(maxValue < value) maxValue = value;
      }

      const bar_value = Math.max(((maxValue * maxDelta) + ((normValue + 1) / 2)) / (normValue + 1), barHeightMin);

      const h = `<rect class="audio-waveform-bar" x="${barX}" y="${barHeightMax - bar_value}" width="${barWidth}" height="${bar_value}" rx="1" ry="1"></rect>`;
      html += h;

      barX += barWidth + barMargin;

      if(sumI < (barCount + 1) / 2) {
        maxValue = 0;
      } else {
        maxValue = value;
      }
    } else {
      if(maxValue < value) maxValue = value;

      sumI += barCount;
    }
  }

  let container: HTMLElement | undefined, svg: SVGSVGElement | undefined;

  if(!html) {

  } else {
    container = document.createElement('div');
    container.classList.add('audio-waveform');

    svg = document.createElementNS(SVG_NS, 'svg');
    svg.classList.add('audio-waveform-bars');
    svg.setAttributeNS(null, 'width', '' + availW);
    svg.setAttributeNS(null, 'height', '' + barHeightMax);
    svg.setAttributeNS(null, 'viewBox', `0 0 ${availW} ${barHeightMax}`);
    svg.insertAdjacentHTML('beforeend', html);

    container.append(svg);
  }

  return {svg, container};
}

/** Every class the row puts on itself: Solid owns `class` on the root once rendered, so a `classList.add` there would be undone by the next reactive update */
type AudioRowState = {
  isVoice: boolean,
  isOut: boolean,
  canTranscribe: boolean,
  isUnread: boolean,
  isPlaying: boolean,
  isOutgoing: boolean,
  withThumb: boolean,
  cornerDownload: boolean,
  downloading: boolean,
  showProgress: boolean,
  progressLine: HTMLElement | undefined
};

/** What the type-specific wrappers get to work with; `element` is filled in once the row renders, and the wrappers reach for it only from callbacks */
type AudioRowContext = {
  options: AudioElementOptions,
  doc: MyDocument,
  timeEl: HTMLElement,
  state: AudioRowState,
  setState: SetStoreFunction<AudioRowState>,
  element?: AudioElement,
  listenerSetter: ListenerSetter,
  readyPromise?: CancellablePromise<void>,
  // The callback is skipped if the row is destroyed before its track becomes playable.
  whenReady: (callback: () => void) => void,
  addAudioListener: HTMLMediaElement['addEventListener'],
  togglePlay: (e?: Event, paused?: boolean) => void
};

type WrappedAudio = {
  content: () => JSX.Element,
  onLoad: () => () => void
};

function AudioRow(props: {
  state: AudioRowState,
  content: () => JSX.Element,
  clickable: boolean,
  playOnClick: boolean,
  ref: (toggle: HTMLElement) => void,
  playIconRef: (container: HTMLElement) => void
}) {
  // Built once, up here: JSX written straight into the `element` prop compiles to a getter, and
  // every read of it builds another button — Row would dress one and mount a bare other.
  const toggle = (Modes.a11y ? (
    // oxlint-disable-next-line jsx-a11y/control-has-associated-label -- aria-label is owned by toggleLabel IntlElement on mount
    <button type="button" class="audio-toggle" ref={props.ref}>
      <div class="audio-play-icon" ref={props.playIconRef} aria-hidden="true" />
    </button>
  ) : (
    <div class="audio-toggle" ref={props.ref}>
      <div class="audio-play-icon" ref={props.playIconRef} />
    </div>
  )) as HTMLElement;

  return (
    <Row
      noRipple
      clickable={props.clickable}
      classList={{
        'audio': true,
        'audio-details': true,
        'cursor-pointer': props.playOnClick,
        'is-voice': props.state.isVoice,
        'is-out': props.state.isOut,
        'can-transcribe': props.state.canTranscribe,
        'is-unread': props.state.isUnread,
        'is-playing': props.state.isPlaying,
        'is-outgoing': props.state.isOutgoing,
        'audio-with-thumb': props.state.withThumb,
        'corner-download': props.state.cornerDownload,
        'downloading': props.state.downloading,
        'audio-show-progress': props.state.showProgress
      }}
    >
      <Row.Media size="big" element={toggle} />
      {/* Row.Title / Row.Subtitle read RowContext: their JSX has to be evaluated inside Row, hence a factory */}
      {props.content()}
    </Row>
  );
}

async function wrapVoiceMessage(ctx: AudioRowContext): Promise<WrappedAudio> {
  const {options, doc, setState} = ctx;
  const message = options.message;

  setState('isVoice', true);
  if(message.pFlags.out) {
    setState('isOut', true);
  }

  let waveform = getAudioAttribute(doc)?.waveform || new Uint8Array([]);
  waveform = decodeWaveform(waveform.slice(0, 63));

  const {svg, container: svgContainer} = createWaveformBars(waveform, doc.duration ?? 0);

  let fakeSvgContainer: HTMLElement | undefined;
  if(svgContainer) {
    fakeSvgContainer = svgContainer.cloneNode(true) as HTMLElement;
    fakeSvgContainer.classList.add('audio-waveform-fake');
    svgContainer.classList.add('audio-waveform-background');
  }

  const waveformContainer = (
    <div class="audio-waveform-container" dir="ltr">
      {svgContainer && [svgContainer, fakeSvgContainer]}
    </div>
  ) as HTMLElement;

  let transcribeButton: (() => JSX.Element) | undefined;
  if(options.customAudioToTextButton) {
    setState('canTranscribe', true);
    const customButton = options.customAudioToTextButton;
    transcribeButton = () => customButton;
  } else if(options.canTranscribe) {
    setState('canTranscribe', true);
    transcribeButton = createAudioTranscription({
      listenerSetter: ctx.listenerSetter,
      middleware: options.middleware,
      message,
      getRow: () => ctx.element!
    }).button;
  }

  const content = () => (
    <>
      <Row.Title class="audio-title">{waveformContainer}</Row.Title>
      <Row.Subtitle class="audio-subtitle">{ctx.timeEl}</Row.Subtitle>
      {transcribeButton?.()}
    </>
  );

  let progress: HTMLElement | null = (svg as unknown as HTMLElement) || null, progressLine: MediaProgressLine | undefined;
  if(!progress) {
    progressLine = new MediaProgressLine();

    waveformContainer.append(progressLine.container);
  }

  const onLoad = () => {
    let audio: HTMLMediaElement | null = ctx.element!.audio!;

    // the played part follows the waveform's width: a long message moves it far less often than every frame
    let ticker: ReturnType<typeof createMediaProgressTicker> | undefined;
    const setAnimation = () => {
      ticker?.stop();
      if(!audio || !svgContainer) return;
      ticker = createMediaProgressTicker(audio, svgContainer, onTimeUpdate);
      ticker.start();
    };

    const onTimeUpdate = () => {
      if(fakeSvgContainer && audio) {
        fakeSvgContainer.style.width = (audio.currentTime / audio.duration * 100) + '%';
      }
    };

    if(!audio.paused || (audio.currentTime > 0 && audio.currentTime !== audio.duration)) {
      onTimeUpdate();
    }

    const throttledTimeUpdate = throttleWithRaf(onTimeUpdate);
    ctx.addAudioListener('timeupdate', throttledTimeUpdate);
    ctx.addAudioListener('ended', throttledTimeUpdate);
    ctx.addAudioListener('play', setAnimation);
    ctx.addAudioListener('pause', () => ticker?.stop());

    if(progress) {
      const progressEl = progress;
      ctx.whenReady(() => {
        // A touch starting on the waveform must still be able to scroll the chat.
        ctx.listenerSetter.add(progressEl)('mousedown', (e) => {
          if(e.button !== 0 || !audio) return;
          e.preventDefault();
          const {ownerDocument} = progressEl;
          const {left, width} = progressEl.getBoundingClientRect();
          if(!audio.paused) ctx.togglePlay(undefined, false);

          const scrub = (event: MouseEvent) => {
            if(!audio) return;
            const fraction = clamp((event.clientX - left) / width, 0, 1);
            // Avoid firing ended when the pointer goes past the last bar.
            setCurrentTime(audio, fraction === 1 ? audio.duration - 0.01 : fraction * audio.duration);
          };

          scrub(e);
          ctx.listenerSetter.add(ownerDocument)('mousemove', scrub);
          ctx.listenerSetter.add(ownerDocument)('mouseup', (event) => {
            ctx.listenerSetter.removeManual(ownerDocument, 'mousemove', scrub);
            scrub(event);
            ctx.togglePlay(undefined, true);
          }, {once: true, capture: true});
        });
        attachClickEvent(progressEl, cancelEvent);
      });
    }

    if(!progress && progressLine) {
      progressLine.setMedia({
        media: audio,
        streamable: doc.supportsStreaming,
        duration: doc.duration
      });
    }

    return () => {
      ticker?.stop();
      progressLine?.cleanup();
      progress?.remove();
      progress = null;
      audio = null;
    };
  };

  return {content, onLoad};
}

async function wrapAudio(ctx: AudioRowContext): Promise<WrappedAudio> {
  const {options, doc, setState} = ctx;
  const message = options.message;

  const isVoice = doc.type === 'voice' || doc.type === 'round';
  const descriptionEl = document.createElement('div');
  descriptionEl.classList.add('audio-description');

  const titles = getAudioTitles(doc);

  const performer = !isVoice && titles?.performer;

  if(!isVoice) {
    const parts: (Node | string)[] = [
      options.withTime ? formatFullSentTime(message.date) : formatBytes(doc.size ?? 0)
    ];

    if(options.showSender) {
      parts.push(await wrapSenderToPeer(message));
    }

    const timeSeparator = document.createElement('span');
    timeSeparator.classList.add('audio-time-separator');
    timeSeparator.textContent = SUBTITLE_SEPARATOR;
    descriptionEl.append(timeSeparator, ...joinElementsWith(parts, SUBTITLE_SEPARATOR));
  }

  const middleEllipsisEl = MiddleEllipsisElement.create();
  middleEllipsisEl.dataset.fontWeight = '' + options.fontWeight;
  middleEllipsisEl.dataset.fontSize = '' + options.fontSize;
  middleEllipsisEl.dataset.sizeType = options.sizeType;
  (middleEllipsisEl as any).getSize = options.getSize;
  if(isVoice) {
    middleEllipsisEl.append(await wrapSenderToPeer(message));
  } else {
    setInnerHTML(middleEllipsisEl, wrapEmojiText(titles?.title ?? ''));
  }

  const sentTime = options.showSender && wrapSentTime(message);

  const content = () => (
    <>
      <Row.Title class="audio-title" titleRight={sentTime} titleRightSecondary>
        <span class="audio-title-text">
          {performer && [<span class="audio-performer text-bold">{wrapEmojiText(performer)}</span>, ' — ']}
          {middleEllipsisEl}
        </span>
      </Row.Title>
      <Row.Subtitle class="audio-subtitle">
        {ctx.timeEl}
        {ctx.state.showProgress ? ctx.state.progressLine : descriptionEl}
      </Row.Subtitle>
    </>
  );

  const onLoad = () => {
    const audio = ctx.element!.audio!;
    const progressLine = new MediaProgressLine();
    progressLine.setMedia({
      media: audio,
      streamable: doc.supportsStreaming,
      duration: doc.duration
    });

    setState('progressLine', progressLine.container);

    ctx.addAudioListener('ended', () => setState('showProgress', false));
    ctx.addAudioListener('play', () => setState('showProgress', true));

    if(!audio.paused || audio.currentTime > 0) {
      setState('showProgress', true);
    }

    return () => {
      progressLine.removeListeners();
      setState({showProgress: false, progressLine: undefined});
    };
  };

  return {content, onLoad};
}

function constructDownloadPreloader(tryAgainOnFail = true) {
  const preloader = new ProgressivePreloader({cancelable: true, tryAgainOnFail});
  preloader.construct();

  if(!tryAgainOnFail && preloader.circle) {
    preloader.circle.setAttributeNS(null, 'r', '23');
    preloader.totalLength = 143.58203125;
  }

  return preloader;
}

export const findMediaTargets = (anchor: HTMLElement, anchorMid: number) => {
  let prev: MediaItem[] = [], next: MediaItem[] = [];
  const isBubbles = !anchor.classList.contains('search-super-item');
  const container = findUpClassName(anchor, !isBubbles ? 'tabs-tab' : 'bubbles-inner');
  if(container) {
    const attr = `:not([data-is-outgoing="1"])`;
    const justAudioSelector = `.audio:not(.is-voice)${attr}`;
    let selectors: string[];
    if(!anchor.matches(justAudioSelector)) {
      selectors = [`.audio.is-voice${attr}`, `.media-round${attr}`];
    } else {
      selectors = [justAudioSelector];
    }

    if(isBubbles) {
      const prefix = '.bubble:not(.webpage) ';
      selectors = selectors.map((s) => prefix + s);
    }

    const selector = selectors.join(', ');

    let elements = Array.from(container.querySelectorAll(selector)) as HTMLElement[];
    elements = elements.filter((element) => element === anchor || element.matches(':not([data-to-be-skipped="1"])'));
    const idx = elements.indexOf(anchor);

    const mediaItems: MediaItem[] = elements.map((element) => ({peerId: element.dataset.peerId!.toPeerId(), mid: +element.dataset.mid!}));

    prev = mediaItems.slice(0, idx);
    next = mediaItems.slice(idx + 1);
  }

  if((next.length && next[0].mid < anchorMid) || (prev.length && prev[prev.length - 1].mid > anchorMid)) {
    [prev, next] = [next.reverse(), prev.reverse()];
  }

  return [prev, next];
};

export type AudioElementOptions = {
  message: Message.message,
  middleware: Middleware,
  /** Overrides the extraction from `message.media` (the audio document may live in a sibling field, e.g. poll `solution_media`) */
  doc?: MyDocument,
  /** Storage-key disambiguator (`AddMediaArgs.slot`): required when two rows share one `(peerId, mid)` but render different documents */
  mediaSlot?: number,
  withTime?: boolean,
  voiceAsMusic?: boolean,
  searchContext?: MediaSearchContext,
  showSender?: boolean,
  noAutoDownload?: boolean,
  /** Keeps the duration out of the subtitle until the row plays */
  clickable?: boolean,
  /** A press on a song plays it. In a `clickable` row, which leads to the message, only one on the title does */
  playOnClick?: boolean,
  lazyLoadQueue?: LazyLoadQueue,
  loadPromises?: Promise<any>[],
  canTranscribe?: boolean,
  uploadingFileName?: string,
  shouldWrapAsVoice?: boolean,
  customAudioToTextButton?: HTMLElement,
  listLoaderFactory?: MediaListLoaderFactory,
  globalMedia?: HTMLMediaElement,
  isOut?: boolean,
  fontWeight?: number,
  fontSize?: number,
  sizeType?: string,
  getSize?: () => number,
  cover?: string
};

export interface AudioElement extends HTMLDivElement {
  message: Message.message;
  audio?: HTMLMediaElement;
  listLoaderFactory?: MediaListLoaderFactory;

  replaceMessage(message: Message.message): void;
  setUnread(unread: boolean): void;
  togglePlay(e?: Event, paused?: boolean): void;
  playWithTimestamp(timestamp: number): void;
}

/** A row that holds back its playback wiring until its outgoing message is sent: the audio row and the round-video bubble (`wrappers/video.ts`) play by this contract */
export interface DeferredMediaElement extends HTMLElement {
  onLoad: (autoload?: boolean) => void;
}

export function isAudioElement(element: unknown): element is AudioElement {
  return element instanceof HTMLElement && element.classList.contains('audio');
}

export default async function createAudioElement(options: AudioElementOptions): Promise<AudioElement> {
  const {middleware} = options;
  const doc = options.doc ?? (getMediaFromMessage(options.message) as MyDocument);
  const isRealVoice = doc.type === 'voice';
  const isVoice = !options.voiceAsMusic && isRealVoice;
  const isOutgoing = options.message.pFlags.is_outgoing;
  const uploadingFileName = options.uploadingFileName ?? options.message?.uploadingFileName?.[0];
  const playOnClick = doc.type === 'audio' && !!options.playOnClick;

  let listenerSetter: ListenerSetter | undefined = new ListenerSetter();
  let preloader: ProgressivePreloader | undefined;
  let onTypeDisconnect: (() => void) | undefined;
  let dispose: (() => void) | undefined;
  let load: ((shouldPlay: boolean, controlledAutoplay?: boolean) => void) | undefined;
  let onLoad: ((autoload?: boolean) => void) | undefined;

  const [state, setState] = createStore<AudioRowState>({
    isVoice: false,
    isOut: !!options.isOut,
    canTranscribe: false,
    isUnread: !!(doc.type !== 'audio' && options.message && options.message.pFlags.media_unread),
    isPlaying: false,
    isOutgoing: !!uploadingFileName,
    withThumb: false,
    cornerDownload: false,
    downloading: false,
    showProgress: false,
    progressLine: undefined
  });

  const getDurationStr = () => {
    const audio = ctx.element?.audio;
    const duration = audio && audio.readyState >= audio.HAVE_CURRENT_DATA ? audio.duration : doc.duration;
    return toHHMMSS((duration ?? 0) | 0);
  };

  let toggle!: HTMLElement;
  let playIconContainer!: HTMLElement;

  const downloadDiv = (<div class="audio-download" />) as HTMLElement;
  // The clock writes into a text node of its own so the unread dot beside it survives every update.
  const timeText = document.createTextNode('');
  const timeEl = (
    <div class="audio-time">
      {timeText}
      <Show when={state.isVoice && state.isUnread}>
        <span class="audio-unread-dot" />
      </Show>
    </div>
  ) as HTMLElement;

  const ctx: AudioRowContext = {
    options,
    doc,
    timeEl,
    state,
    setState,
    element: undefined,
    listenerSetter,
    readyPromise: undefined,
    whenReady: (callback) => void ctx.readyPromise?.then(callback, noop),
    addAudioListener: ((...args: any[]) => (listenerSetter?.add(ctx.element!.audio!) as any)(...args)) as any,
    togglePlay: (e, paused) => ctx.element!.togglePlay(e, paused)
  };

  const {content, onLoad: onTypeLoad} = await (isVoice || options.shouldWrapAsVoice ? wrapVoiceMessage(ctx) : wrapAudio(ctx));

  const el = createRoot((d) => {
    dispose = d;
    return children(() => (
      <AudioRow
        state={state}
        content={content}
        clickable={!!options.clickable}
        playOnClick={playOnClick && !options.clickable}
        ref={(el) => toggle = el}
        playIconRef={(el) => playIconContainer = el}
      />
    ))() as any as AudioElement;
  });

  ctx.element = el;
  const setPlayIcon = createPlayPauseIcon(() => playIconContainer);
  const toggleLabel = new I18n.IntlElement({element: toggle, key: 'Play', property: 'aria-label'});

  /** The glyph follows the media's `paused`, whoever caused it, not the click. `animate: false` is for mounting the row and resolving its media */
  const syncPlayState = (animate?: boolean) => {
    // Read the element's current state because queued play and pause events can be stale by the time they arrive.
    const playing = !!el.audio && !el.audio.paused;
    // * the row wears it, not the button: the waveform it dims while playing is no sibling of the
    // * button since the row became a `Row`, and nothing else read the button's own class
    setState('isPlaying', playing);
    toggleLabel.compareAndUpdate({key: playing ? 'Pause' : 'Play'});
    setPlayIcon(playing, animate);
  };

  el.message = options.message;
  el.audio = options.globalMedia;
  el.listLoaderFactory = options.listLoaderFactory;
  el.dataset.mid = '' + options.message.mid;
  el.dataset.peerId = '' + options.message.peerId;
  if(options.globalMedia) el.dataset.toBeSkipped = '1';

  timeText.textContent = getDurationStr();
  syncPlayState(false);

  const destroy = () => {
    if(onTypeDisconnect) {
      onTypeDisconnect();
      onTypeDisconnect = undefined;
    }

    if(ctx.readyPromise) {
      ctx.readyPromise.catch(noop);
      ctx.readyPromise.reject();
    }

    if(listenerSetter) {
      listenerSetter.removeAll();
      listenerSetter = undefined;
    }

    if(dispose) {
      dispose();
      dispose = undefined;
    }
  };

  middleware.onDestroy(destroy);

  const onDownloadInit = (shouldPlay: boolean) => {
    if(shouldPlay && el.audio) {
      appMediaPlaybackController.willBePlayed(el.audio);

      if(IS_SAFARI && !el.audio.autoplay) {
        el.audio.autoplay = true;
      }
    }
  };

  onLoad = (autoload?: boolean) => {
    onLoad = undefined;

    if(el.audio) {
      appMediaPlaybackController.holdMedia(el.audio, middleware);
    }

    const audio = el.audio ??= appMediaPlaybackController.addMedia({
      message: el.message,
      autoload: !!autoload,
      doc: options.doc,
      slot: options.mediaSlot,
      middleware
    }) as HTMLMediaElement;

    const readyPromise = ctx.readyPromise = deferredPromise<void>();
    if(audio.readyState >= audio.HAVE_CURRENT_DATA) readyPromise.resolve();
    else {
      ctx.addAudioListener('canplay', () => readyPromise.resolve(), {once: true});
    }

    onTypeDisconnect = onTypeLoad();

    const getTimeStr = () => toHHMMSS(audio.currentTime | 0) + (isVoice ? (' / ' + getDurationStr()) : '');

    syncPlayState(false);

    if(!audio.paused || (audio.currentTime > 0 && audio.currentTime !== audio.duration)) {
      timeText.textContent = getTimeStr();
    }

    toggle.addEventListener('click', (e: MouseEvent) => {
      el.togglePlay(e);
    });

    if(playOnClick) {
      const title = options.clickable && el.querySelector<HTMLElement>('.audio-title');
      if(title) title.classList.add('cursor-pointer');
      attachClickEvent(title || el, (e) => {
        if(el.closest('.is-selecting') || (e.target as HTMLElement).closest('.audio-toggle, .audio-download, .progress-line, .time')) return;
        cancelEvent(e);
        if(preloader && !audio.src) {
          if(!preloader.isBusy()) preloader.onClick();
          return;
        }
        toggle.click();
      }, {pressOnClick: true, listenerSetter});
    }

    ctx.addAudioListener('ended', () => {
      syncPlayState();
      timeText.textContent = getDurationStr();
    });

    ctx.addAudioListener('timeupdate', () => {
      if((!audio.currentTime && audio.paused) || appMediaPlaybackController.isSafariBuffering(audio)) return;
      timeText.textContent = getTimeStr();
    });

    ctx.addAudioListener('pause', () => syncPlayState());

    // `emptied` is the controller dropping the media out from under the row (track swapped, list
    // cleaned): the row stopped playing without ever being paused
    ctx.addAudioListener('emptied', () => syncPlayState());

    ctx.addAudioListener('play', () => {
      timeText.textContent = getTimeStr();
      syncPlayState();
    });
  };

  el.setUnread = (unread) => setState('isUnread', unread);

  el.replaceMessage = (message) => {
    el.message = message;
    el.dataset.mid = '' + message.mid;
    delete el.dataset.isOutgoing;
    onLoad?.(true);
  };

  el.togglePlay = (e?: Event, paused?: boolean) => {
    e && cancelEvent(e);
    if(!el.audio) return;
    paused ??= el.audio.paused;

    if(paused) {
      setTargetsIfNeeded();
      playOrReload(el.audio);
    } else {
      el.audio.pause();
    }
  };

  el.playWithTimestamp = (timestamp: number) => {
    load?.(true);
    if(!el.audio) return;
    setCurrentTime(el.audio, timestamp);
    // * once more after the controller has put the track where it was left
    if(el.audio.paused) el.audio.addEventListener('play', () => setCurrentTime(el.audio!, timestamp), {once: true});
    el.togglePlay(undefined, true);
  };

  const setTargetsIfNeeded = () => {
    const hadSearchContext = !!options.searchContext;
    const searchContextChanged = appMediaPlaybackController.setSearchContext(options.searchContext || {
      peerId: NULL_PEER_ID,
      inputFilter: {_: 'inputMessagesFilterEmpty'},
      useSearch: false
    });
    const loaderFactoryChanged = el.listLoaderFactory && appMediaPlaybackController.getListLoaderFactory() !== el.listLoaderFactory;
    if(searchContextChanged || loaderFactoryChanged) {
      const thisTarget = el.dataset.toBeSkipped ? el.audio?.parentElement : el;
      const [prev, next] = !hadSearchContext || !thisTarget ? [] : findMediaTargets(thisTarget, el.message.mid!);
      appMediaPlaybackController.setTargets({peerId: el.message.peerId!, mid: el.message.mid!}, prev, next, el.listLoaderFactory);
    }
  };

  if(uploadingFileName) {
    el.append(downloadDiv);
  }

  if(options.cover) {
    const img = new Image();
    img.alt = '';
    img.classList.add('media-photo', 'audio-thumb');
    toggle.classList.add('media-container');
    await renderMediaWithFadeIn({container: toggle, media: img, url: options.cover, needFadeIn: false});
    setState('withThumb', true);
  } else if(doc.thumbs?.length) {
    const imgs: HTMLElement[] = [];
    const wrapped = await wrapPhoto({
      photo: doc,
      message: undefined,
      container: toggle,
      boxWidth: 48,
      boxHeight: 48,
      loadPromises: options.loadPromises,
      withoutPreloader: true,
      lazyLoadQueue: options.lazyLoadQueue,
      middleware
    });
    toggle.style.width = toggle.style.height = '';
    if(wrapped.images.thumb) imgs.push(wrapped.images.thumb);
    if(wrapped.images.full) imgs.push(wrapped.images.full);

    setState('withThumb', true);
    imgs.forEach((img) => img.classList.add('audio-thumb'));
  }

  if(!isOutgoing) {
    // The round's bubble owns automatic loading. Its hidden transcript shares the same video.
    const autoDownload = doc.type !== 'audio' && !options.globalMedia;
    onLoad?.(autoDownload);

    const r = load = (shouldPlay: boolean, controlledAutoplay?: boolean) => {
      load = undefined;

      const audio = el.audio;
      if(!audio || audio.src) {
        return;
      }

      appMediaPlaybackController.resolveWaitingForLoadMedia(el.message.peerId!, el.message.mid!, el.message.pFlags.is_scheduled, options.mediaSlot, audio);

      onDownloadInit(shouldPlay);

      if(!preloader) {
        if(doc.supportsStreaming) {
          setState('cornerDownload', true);

          let pauseListener: Listener | undefined;
          const onPlay = () => {
            const preloader = constructDownloadPreloader(false);
            const deferred = deferredPromise<void>();
            deferred.notifyAll?.({done: 75, total: 100});
            deferred.catch(() => {
              audio.pause();
              appMediaPlaybackController.willBePlayed(undefined);
            });
            deferred.cancel = () => {
              deferred.cancel = noop;
              deferred.reject(makeError('CANCELED'));
            };
            preloader.attach(downloadDiv, false, deferred);

            pauseListener = ctx.addAudioListener('pause', () => {
              deferred.cancel?.();
            }, {once: true}) as any;

            onDownloadInit(shouldPlay);
          };

          const playListener: any = ctx.addAudioListener('play', onPlay);
          ctx.whenReady(() => {
            listenerSetter?.remove(playListener);
            pauseListener && listenerSetter?.remove(pauseListener);
          });
        } else {
          preloader = constructDownloadPreloader();

          if(!shouldPlay) {
            ctx.readyPromise = deferredPromise();
          }

          const startDownload = () => {
            onDownloadInit(shouldPlay);

            const download = appDownloadManager.downloadMediaURL({media: doc});

            if(!shouldPlay) {
              download.then(() => {
                ctx.readyPromise?.resolve();
              });
            }

            preloader!.attach(downloadDiv, false, download);
            return {download};
          };

          preloader.setDownloadFunction(startDownload);
          startDownload();
        }
      }

      if(state.cornerDownload) {
        toggle.append(downloadDiv);
      } else {
        el.append(downloadDiv);
      }

      setState('downloading', true);

      ctx.whenReady(() => {
        if(UNMOUNT_PRELOADER) {
          Promise.resolve(preloader?.whenCaughtUp()).then(() => {
            setState('downloading', false);
            downloadDiv.classList.add('downloaded');
            setTimeout(() => {
              downloadDiv.remove();
            }, 200);
          });
        }

        if(!controlledAutoplay && appMediaPlaybackController.willBePlayedMedia === audio) {
          safePlay(audio);
          appMediaPlaybackController.willBePlayed(undefined);
        }
      });
    };

    if(!el.audio?.src) {
      if(autoDownload) {
        r(false);
      } else {
        // A click forwarded from the title has no mousedown on the toggle, even on touch screens.
        attachClickEvent(toggle, () => {
          r(true);
        }, {once: true, listenerSetter, pressOnClick: options.playOnClick});
      }
    }
  } else if(uploadingFileName) {
    setState('downloading', true);
    const preloader = constructDownloadPreloader(false);
    const promise = appDownloadManager.getUpload(uploadingFileName);
    preloader.attachPromise(promise);
    el.dataset.isOutgoing = '1';
    preloader.attach(downloadDiv, false);
    promise.then(() => preloader.whenCaughtUp()).then(() => {
      setState('downloading', false);
      downloadDiv.classList.add('downloaded');
      setTimeout(() => {
        downloadDiv.remove();
      }, 200);
    }, () => {
      setState('downloading', false);
      downloadDiv.remove();
    });
  }

  return el;
}
