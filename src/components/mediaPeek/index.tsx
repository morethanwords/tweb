import type {MyDocument} from '@appManagers/appDocsManager';
import type {MyPhoto} from '@appManagers/appPhotosManager';
import {Accessor, createRoot, createSignal, For, onCleanup, onMount, Setter, Show} from 'solid-js';
import {Portal} from 'solid-js/web';
import IS_TOUCH_SUPPORTED from '@environment/touchSupport';
import {getAppWindow, getOverlayRoot, onAppWindowChange} from '@helpers/appWindow';
import toArray from '@helpers/array/toArray';
import deferredPromise, {bindPromiseToDeferred, CancellablePromise} from '@helpers/cancellablePromise';
import cancelEvent from '@helpers/dom/cancelEvent';
import cancelSelection from '@helpers/dom/cancelSelection';
import swallowNextClick from '@helpers/dom/swallowNextClick';
import findUpClassName from '@helpers/dom/findUpClassName';
import isDocumentRTL from '@helpers/dom/isDocumentRTL';
import ListenerSetter from '@helpers/listenerSetter';
import {MediaSize, makeMediaSize} from '@helpers/mediaSize';
import {getCoverScale} from '@helpers/canvas/getCoverCrop';
import {getMiddleware, Middleware, MiddlewareHelper} from '@helpers/middleware';
import classNames from '@helpers/string/classNames';
import windowSize from '@helpers/windowSize';
import {Message, MessageMedia, PhotoSize} from '@layer';
import canSeeMessageMedia from '@appManagers/utils/messages/canSeeMessageMedia';
import getMediaFromMessage, {getMediaFromMessageOrRich} from '@appManagers/utils/messages/getMediaFromMessage';
import choosePhotoSize from '@appManagers/utils/photos/choosePhotoSize';
import getStickerEffectThumb from '@appManagers/utils/stickers/getStickerEffectThumb';
import wrapEmojiText from '@lib/richTextProcessor/wrapEmojiText';
import rootScope from '@lib/rootScope';
import animationIntersector, {AnimationItemGroup} from '@components/animationIntersector';
import appMediaPlaybackController from '@components/appMediaPlaybackController';
import renderMediaPeek, {MediaPeekPlayback} from '@components/mediaPeek/renderMedia';
import {getMediaFlightOrigin, getMediaFlightStyle, MediaFlightOrigin} from '@components/mediaViewer/mediaFlight';
import snapshotRenderedMedia, {cloneRenderedMediaSnapshot} from '@components/mediaViewer/snapshotRenderedMedia';
import createSourceFloatings from '@components/mediaViewer/sourceFloatings';
import {STICKER_EFFECT_MULTIPLIER} from '@components/wrappers/sticker';
import styles from '@components/mediaPeek/mediaPeek.module.scss';
import {PEEK_HOLD_DELAY, setMediaPeekPress} from '@components/mediaPeek/press';

export type MediaPeekKind = 'sticker' | 'gif' | 'photo' | 'video';

export type MediaPeekSource = {
  media: MyDocument | MyPhoto,
  emoji?: string
};

type MediaPeekOptions = {
  listenTo: HTMLElement,
  listenerSetter: ListenerSetter,
  findTarget?: (target: HTMLElement) => HTMLElement | null | undefined,
  getSource?: (element: HTMLElement) => MaybePromise<MediaPeekSource | undefined>,
  getTextColor?: () => string,
  class?: string
};

type EntryState = 'shown' | 'entering' | 'switching' | 'leaving';

type Entry = {
  kind: MediaPeekKind,
  source: MediaPeekSource,
  element: HTMLElement,
  originElement: HTMLElement,
  snapshot?: HTMLImageElement | HTMLCanvasElement,
  isOut: boolean,
  box: MediaSize,
  size: MediaSize,
  shift: number,
  clip: boolean,
  // * none when there is nothing to fly back to: it is put away where it is
  origin: Accessor<MediaFlightOrigin | undefined>,
  setOrigin: Setter<MediaFlightOrigin | undefined>,
  state: Accessor<EntryState>,
  setState: Setter<EntryState>,
  middlewareHelper: MiddlewareHelper,
  rendered: CancellablePromise<MediaPeekPlayback>,
  playback?: MediaPeekPlayback
};

const GROUP: AnimationItemGroup = 'MEDIA-PEEK';
const TRANSITION_DURATION = 200;
const MEDIA_MARGIN = 48;
const GIF_MIN_SIDE = 480;
const DEFAULT_SELECTOR = '.media-sticker-wrapper, .media-gif-wrapper';

let isBusy = false;

function getMediaPeekKind(media: MediaPeekSource['media'] | undefined): MediaPeekKind | undefined {
  if(media?._ === 'photo') {
    return 'photo';
  }

  switch(media?.type) {
    case 'sticker':
    case 'gif':
    case 'video':
      return media.type;
  }
}

export async function getMediaPeekDocSource(element: HTMLElement): Promise<MediaPeekSource | undefined> {
  const docId = element.dataset.docId;
  if(!docId) {
    return;
  }

  const doc = await rootScope.managers.appDocsManager.getDoc(docId);
  return doc ? {media: doc, emoji: element.dataset.stickerEmoji} : undefined;
}

/**
 * What a message shows in its media slot, if a peek can show it: not a self-destructing one, not one
 * still being sent, not a paid one not yet bought. `index` picks an item of a paid album
 */
export function getMessageMediaPeekSource(message: Message | undefined, index?: number, orRich?: boolean): MediaPeekSource | undefined {
  if(message?._ !== 'message' || message.pFlags.is_outgoing) {
    return;
  }

  let media: MediaPeekSource['media'] | undefined;
  if(orRich && !message.media && message.rich_message) {
    media = getMediaFromMessageOrRich(message, index);
  } else {
    if(!canSeeMessageMedia(message)) {
      return;
    }

    // only bought items have media of their own; the rest are previews made up by getMediaFromMessage
    const extendedMedia = (message.media as MessageMedia.messageMediaPaidMedia).extended_media;
    if(extendedMedia && toArray(extendedMedia)[index ?? 0]?._ !== 'messageExtendedMedia') {
      return;
    }

    media = getMediaFromMessage(message, true, index);
  }

  return media && getMediaPeekKind(media) ? {media} : undefined;
}

function getEntryLayout(kind: MediaPeekKind, media: MediaPeekSource['media'], rect: DOMRect, isOut: boolean) {
  if(kind !== 'sticker') {
    const {width, height} = getMediaDimensions(media) || makeMediaSize(rect.width, rect.height);
    const scale = Math.max(
      1,
      getCoverScale(width, height, rect.width, rect.height),
      // many GIFs are so small that they would come out no bigger than where they were pressed
      kind === 'gif' ? GIF_MIN_SIDE / Math.max(width, height) : 0
    );
    const size = makeMediaSize(width * scale, height * scale)
    .aspectFitted(makeMediaSize(windowSize.width - MEDIA_MARGIN * 2, windowSize.height - MEDIA_MARGIN * 2));
    return {box: size, size, shift: 0};
  }

  const hasEffect = !!getStickerEffectThumb(media as MyDocument);
  const side = hasEffect ? 280 : 360;
  const box = makeMediaSize(side, side);
  const dimensions = rect.width !== rect.height && getMediaDimensions(media);
  return {
    box,
    size: dimensions ? dimensions.aspectFitted(box) : box,
    // the effect spreads towards the middle of the chat (RTL swaps the sides, as `wrapSticker` does)
    shift: hasEffect ? (side * STICKER_EFFECT_MULTIPLIER - side) / 3 * (isOut !== isDocumentRTL() ? 1 : -1) : 0
  };
}

function getMediaDimensions(media: MediaPeekSource['media']) {
  const {w: width, h: height} = media._ === 'photo' ?
    choosePhotoSize(media, Infinity, Infinity) as PhotoSize.photoSize :
    media;
  return width && height ? makeMediaSize(width, height) : undefined;
}

// scrolled out of view, or cut on both sides, there is nowhere to fly back to
function getEntryOrigin(
  entry: Pick<Entry, 'originElement' | 'size' | 'clip'>,
  {rect, closing}: {rect?: DOMRect, closing?: boolean} = {}
): MediaFlightOrigin | undefined {
  const {width, height} = entry.size;
  const left = (windowSize.width - width) / 2;
  const top = (windowSize.height - height) / 2;
  return getMediaFlightOrigin({
    sourceElement: entry.originElement,
    sourceRect: rect,
    targetRect: {left, top, right: left + width, bottom: top + height, width, height},
    clip: entry.clip,
    closing
  });
}

function snapshotOrigin(originElement: HTMLElement, rect: DOMRect) {
  const snapshot = cloneRenderedMediaSnapshot(
    snapshotRenderedMedia(originElement, {width: rect.width, height: rect.height})
  );
  if(snapshot instanceof HTMLImageElement) {
    snapshot.classList.add('media-photo');
  }
  return snapshot;
}

function createEntry(element: HTMLElement, source: MediaPeekSource, kind: MediaPeekKind, state: EntryState): Entry {
  const originElement = element.querySelector<HTMLElement>('.media-container-aspecter') || element;
  const rect = originElement.getBoundingClientRect();
  const isOut = findUpClassName(element, 'bubble')?.classList.contains('is-out') ?? true;
  const layout = getEntryLayout(kind, source.media, rect, isOut);
  const clip = kind !== 'sticker';
  const [origin, setOrigin] = createSignal(getEntryOrigin({originElement, size: layout.size, clip}, {rect}));
  const [entryState, setState] = createSignal(state);
  return {
    kind,
    source,
    element,
    originElement,
    snapshot: kind !== 'sticker' ? snapshotOrigin(originElement, rect) : undefined,
    isOut,
    ...layout,
    clip,
    origin,
    setOrigin,
    state: entryState,
    setState,
    middlewareHelper: getMiddleware(),
    rendered: deferredPromise()
  };
}

function MediaPeekItem(props: {
  entry: Entry,
  getTextColor?: () => string
}) {
  const {entry} = props;
  const emoji = entry.kind === 'sticker' ? (entry.source.emoji || (entry.source.media as MyDocument).stickerEmojiRaw) : undefined;
  let media!: HTMLDivElement;

  onMount(() => {
    bindPromiseToDeferred(renderMediaPeek({
      kind: entry.kind,
      media: entry.source.media,
      emoji,
      container: media,
      element: entry.element,
      snapshot: entry.snapshot,
      size: entry.size,
      isOut: entry.isOut,
      group: GROUP,
      middleware: entry.middlewareHelper.get(),
      getTextColor: props.getTextColor
    }), entry.rendered);
  });

  onCleanup(() => {
    entry.middlewareHelper.destroy();
  });

  return (
    <div
      class={styles.MediaPeekFrame}
      classList={{[styles.inPlace]: !entry.origin()}}
      style={getMediaFlightStyle(entry.origin(), entry.shift ? {x: entry.shift} : undefined)}
    >
      <div class={styles.MediaPeekMover}>
        <div
          class={styles.MediaPeekItem}
          classList={{
            [styles.entering]: entry.state() === 'entering',
            [styles.leaving]: entry.state() === 'leaving',
            [styles.switching]: entry.state() === 'switching'
          }}
          style={{
            'width': entry.box.width + 'px',
            'height': entry.box.height + 'px'
          }}
        >
          {/* the wrappers add classes of their own to this one: `class` stays a constant */}
          <div
            ref={media}
            class={styles.MediaPeekMedia}
            classList={{
              [styles.clip]: entry.clip,
              [styles.gif]: entry.kind === 'gif',
              [styles.fading]: entry.kind === 'sticker'
            }}
            style={{
              'width': entry.size.width + 'px',
              'height': entry.size.height + 'px'
            }}
          />
          <Show when={emoji}>
            {(emoji) => (
              <div class={classNames(styles.MediaPeekEmoji, !!entry.shift && styles.withEffect)}>
                {wrapEmojiText(emoji())}
              </div>
            )}
          </Show>
        </div>
      </div>
    </div>
  );
}

function MediaPeek(props: {
  class?: string,
  visible: boolean,
  closing: boolean,
  entries: Entry[],
  getTextColor?: () => string
}) {
  return (
    <div
      class={classNames(styles.MediaPeek, props.class)}
      classList={{[styles.visible]: props.visible, [styles.closing]: props.closing}}
      aria-hidden="true"
    >
      <For each={props.entries}>
        {(entry) => <MediaPeekItem entry={entry} getTextColor={props.getTextColor} />}
      </For>
    </div>
  );
}

function createMediaPeek(options: Pick<MediaPeekOptions, 'class' | 'getTextColor'>) {
  return createRoot((dispose) => {
    const [entries, setEntries] = createSignal<Entry[]>([]);
    const [visible, setVisible] = createSignal(false);
    const [closing, setClosing] = createSignal(false);

    <Portal mount={getOverlayRoot()}>
      <MediaPeek
        class={options.class}
        visible={visible()}
        closing={closing()}
        entries={entries()}
        getTextColor={options.getTextColor}
      />
    </Portal>;

    return {
      add: (entry: Entry) => setEntries((entries) => [...entries, entry]),
      remove: (entry: Entry) => setEntries((entries) => entries.filter((_entry) => _entry !== entry)),
      show: () => setVisible(true),
      close: () => {
        setClosing(true);
        setVisible(false);
      },
      dispose
    };
  });
}

function startMediaPeek(element: HTMLElement, options: MediaPeekOptions & Required<Pick<MediaPeekOptions, 'findTarget' | 'getSource'>>) {
  // Document PiP: the document gets the mouse and timer events, so use the app's current window, not the main one
  const activeWindow = getAppWindow();
  const activeDocument = activeWindow.document;
  const floatings = createSourceFloatings(TRANSITION_DURATION);
  const gestureHelper = getMiddleware();
  const gesture = gestureHelper.get();
  const listenerSetter = new ListenerSetter();
  const preListenerSetter = new ListenerSetter();
  let switchHelper: MiddlewareHelper;
  let target = element;
  let peek: ReturnType<typeof createMediaPeek>;
  let shown: Entry;
  let heldSticker = false;
  let lockedGroups = false;
  const previousGroup = animationIntersector.getOnlyOnePlayableGroup();
  let releaseSingleMedia: ReturnType<typeof appMediaPlaybackController['setSingleMedia']>;
  isBusy = true;

  const resolve = async(element: HTMLElement, middleware: Middleware) => {
    let source: MediaPeekSource | undefined;
    try {
      source = await options.getSource(element);
    } catch(err) {}

    const kind = source && getMediaPeekKind(source.media);
    return middleware() && source && kind ? {source, kind} : undefined;
  };

  const waitRendered = (entry: Entry) => entry.rendered.then((playback) => {
    entry.playback = playback;
    return true;
  }, (err) => {
    console.error('media peek error', err);
    return false;
  });

  const startPlaying = (entry: Entry) => {
    if(!gesture() || shown !== entry || !entry.playback) {
      return;
    }

    const withSound = !!entry.playback.mute && !appMediaPlaybackController.muted;
    if(withSound) {
      releaseSingleMedia ??= appMediaPlaybackController.setSingleMedia();
    }

    entry.playback.play(withSound);
  };

  const open = async() => {
    // A sticker can be sent by id before either the document lookup or the first frame is ready.
    heldSticker = !!target.dataset.docId && target.classList.contains('media-sticker-wrapper');
    const resolved = await resolve(target, gesture);
    if(!resolved) {
      return;
    }

    activeDocument.body.classList.add('no-select');
    cancelSelection();

    peek = createMediaPeek(options);
    const entry = createEntry(target, resolved.source, resolved.kind, 'shown');
    peek.add(entry);

    if(!await waitRendered(entry) || !gesture()) return;

    // a move that left the element while the peek was getting ready made the press a drag: the browser hands a move
    // over with the next frame only, and the hold timer can beat it
    preListenerSetter.removeAll();
    shown = entry;
    lockedGroups = true;
    animationIntersector.setOnlyOnePlayableGroup(GROUP);
    animationIntersector.checkAnimations2(true);
    if(entry.originElement.isConnected) {
      entry.setOrigin(getEntryOrigin(entry));
    }

    floatings.hide(entry.element);
    peek.show();
    activeWindow.setTimeout(() => startPlaying(entry), TRANSITION_DURATION);
    listenerSetter.add(activeDocument)('mousemove', onMouseMove);
  };

  const switchTo = async(element: HTMLElement) => {
    switchHelper?.destroy();
    if(element === shown.element) {
      return;
    }

    switchHelper = gesture.create();
    const middleware = switchHelper.get();
    const resolved = await resolve(element, middleware);
    if(!resolved) {
      return;
    }

    const entry = createEntry(element, resolved.source, resolved.kind, 'entering');
    peek.add(entry);
    middleware.onClean(() => entry.state() === 'entering' && peek.remove(entry));

    if(!await waitRendered(entry) || !middleware()) return;

    const previous = shown;
    shown = entry;
    // Keep every visited source's overlays hidden until the peek closes because switching does not fly back to the previous source.
    floatings.hide(entry.element);
    previous.setState('leaving');
    previous.playback?.mute?.();
    entry.setState('switching');
    activeWindow.setTimeout(() => {
      peek.remove(previous);
      if(entry.state() === 'switching') {
        entry.setState('shown');
      }

      startPlaying(entry);
    }, TRANSITION_DURATION);
  };

  const onMouseMove = (e: MouseEvent) => {
    const element = options.findTarget(e.target as HTMLElement);
    if(!element || element === target || !options.listenTo.contains(element)) {
      return;
    }

    target = element;
    switchTo(element);
  };

  const onPreMove = (e: MouseEvent) => {
    if(!target.contains(e.target as Node)) {
      onRelease();
    }
  };

  // Firefox: a draggable image would take the pointer away from the peek
  const onDragStart = (e: DragEvent) => {
    if(peek) {
      cancelEvent(e);
    } else {
      onRelease();
    }
  };

  let finished = false, closeTimeout: number;
  const finish = () => {
    if(finished) {
      return;
    }

    finished = true;
    activeWindow.clearTimeout(closeTimeout);
    stopFollowingWindow();
    peek?.dispose();
    floatings.reveal();
    if(lockedGroups) {
      animationIntersector.setOnlyOnePlayableGroup(previousGroup);
      animationIntersector.checkAnimations2(false);
    }

    isBusy = false;
  };

  const onRelease = (e?: MouseEvent) => {
    if(!gesture()) {
      return;
    }

    gestureHelper.destroy();
    activeWindow.clearTimeout(timeout);
    activeWindow.clearInterval(detachedInterval);
    preListenerSetter.removeAll();
    listenerSetter.removeAll();
    activeDocument.body.classList.remove('no-select');

    if(shown || (heldSticker && e?.button === 0 && target.contains(e.target as Node))) {
      swallowNextClick(activeWindow);
    }

    if(!shown) {
      finish();
      return;
    }

    shown.setOrigin(shown.originElement.isConnected ? getEntryOrigin(shown, {closing: true}) : undefined);

    shown.playback?.mute?.();
    releaseSingleMedia?.();

    peek.close();
    closeTimeout = activeWindow.setTimeout(finish, TRANSITION_DURATION);
  };

  // a closed Document PiP window's timers and listeners never fire: the press ends there and what was left is done at once, or the overlays would stay hidden
  const stopFollowingWindow = onAppWindowChange(() => {
    onRelease();
    finish();
  });

  gesture.onClean(setMediaPeekPress({element, isShown: () => !!shown, cancel: onRelease}));

  const timeout = activeWindow.setTimeout(open, PEEK_HOLD_DELAY);
  const detachedInterval = activeWindow.setInterval(() => {
    if(!target.isConnected) {
      onRelease();
    }
  }, 100);

  preListenerSetter.add(activeDocument)('mousemove', onPreMove);
  listenerSetter.add(activeDocument)('mouseup', onRelease, {capture: true});
  listenerSetter.add(activeDocument)('dragstart', onDragStart, {capture: true});
  listenerSetter.add(activeWindow)('blur', () => onRelease());
}

export default function attachMediaPeekListeners(options: MediaPeekOptions) {
  if(IS_TOUCH_SUPPORTED) {
    return;
  }

  const findTarget = options.findTarget ?? ((target: HTMLElement) => target.closest<HTMLElement>(DEFAULT_SELECTOR));
  const getSource = options.getSource ?? getMediaPeekDocSource;
  options.listenerSetter.add(options.listenTo)('mousedown', (e) => {
    if(isBusy || e.buttons > 1 || e.button !== 0) return;
    const element = findTarget(e.target as HTMLElement);
    if(element) {
      startMediaPeek(element, {...options, findTarget, getSource});
    }
  });
}
