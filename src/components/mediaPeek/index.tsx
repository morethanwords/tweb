import type {MyDocument} from '@appManagers/appDocsManager';
import type {MyPhoto} from '@appManagers/appPhotosManager';
import {Accessor, createRoot, createSignal, For, JSX, onCleanup, onMount, Setter, Show} from 'solid-js';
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
import getCoverCrop, {getCoverScale} from '@helpers/canvas/getCoverCrop';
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
import {getMediaSourceClip} from '@components/mediaViewer/clipPath';
import getEffectiveCornerRadii from '@components/mediaViewer/cornerRadii';
import shouldSnapshotImage from '@components/mediaViewer/shouldSnapshotImage';
import snapshotRenderedMedia, {copyRenderedImage} from '@components/mediaViewer/snapshotRenderedMedia';
import createSourceFloatings from '@components/mediaViewer/sourceFloatings';
import {STICKER_EFFECT_MULTIPLIER} from '@components/wrappers/sticker';
import styles from '@components/mediaPeek/mediaPeek.module.scss';
import {setMediaPeekPress} from '@components/mediaPeek/press';

export type MediaPeekKind = 'sticker' | 'gif' | 'photo' | 'video';

export type MediaPeekSource = {
  media: MyDocument | MyPhoto,
  emoji?: string
};

type MediaPeekOptions = {
  listenTo: HTMLElement,
  listenerSetter: ListenerSetter,
  findTarget?: (target: HTMLElement) => HTMLElement,
  getSource?: (element: HTMLElement) => MaybePromise<MediaPeekSource>,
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
  origin: Accessor<EntryOrigin>,
  setOrigin: Setter<EntryOrigin>,
  state: Accessor<EntryState>,
  setState: Setter<EntryState>,
  middlewareHelper: MiddlewareHelper,
  rendered: CancellablePromise<MediaPeekPlayback>,
  playback?: MediaPeekPlayback
};

type EntryOrigin = {
  x: number,
  y: number,
  scale: number,
  crop?: {x: number, y: number, radii: number[]},
  edges?: ReturnType<typeof getMediaSourceClip>['insets']
};

const GROUP: AnimationItemGroup = 'MEDIA-PEEK';
const HOLD_DELAY = 125;
const TRANSITION_DURATION = 200;
const MEDIA_MARGIN = 48;
const DEFAULT_SELECTOR = '.media-sticker-wrapper, .media-gif-wrapper';

let isBusy = false;

function getMediaPeekKind(media: MediaPeekSource['media']): MediaPeekKind {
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

export async function getMediaPeekDocSource(element: HTMLElement): Promise<MediaPeekSource> {
  const docId = element.dataset.docId;
  if(!docId) {
    return;
  }

  const doc = await rootScope.managers.appDocsManager.getDoc(docId);
  return doc && {media: doc, emoji: element.dataset.stickerEmoji};
}

/**
 * What a message shows in its media slot, if a peek can show it: not a self-destructing one, not one
 * still being sent, not a paid one not yet bought. `index` picks an item of a paid album
 */
export function getMessageMediaPeekSource(message: Message, index?: number, orRich?: boolean): MediaPeekSource {
  if(message?._ !== 'message' || message.pFlags.is_outgoing) {
    return;
  }

  let media: MediaPeekSource['media'];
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

  return getMediaPeekKind(media) ? {media} : undefined;
}

function getEntryLayout(kind: MediaPeekKind, media: MediaPeekSource['media'], rect: DOMRect, isOut: boolean) {
  const {width: windowWidth, height: windowHeight} = windowSize;
  if(kind === 'photo' || kind === 'video') {
    const dimensions = getMediaDimensions(media) || makeMediaSize(rect.width, rect.height);
    const scale = Math.max(1, getCoverScale(dimensions.width, dimensions.height, rect.width, rect.height));
    const size = makeMediaSize(dimensions.width * scale, dimensions.height * scale)
    .aspectFitted(makeMediaSize(windowWidth - MEDIA_MARGIN * 2, windowHeight - MEDIA_MARGIN * 2));
    return {box: size, size, shift: 0};
  }

  if(kind === 'gif') {
    const side = Math.min(480, windowWidth - MEDIA_MARGIN * 2, windowHeight - 200);
    const box = makeMediaSize(side, side);
    // grown to fill the box: a GIF is mostly smaller than it and would come out no bigger than where it was pressed
    return {box, size: (getMediaDimensions(media) || box).aspect(box, false), shift: 0};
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
  {rect = entry.originElement.getBoundingClientRect(), closing}: {rect?: DOMRect, closing?: boolean} = {}
): EntryOrigin {
  const {originElement, size} = entry;
  const {overflowElement, insets: edges, canCloseInto} = getMediaSourceClip(originElement, rect);
  if(closing && overflowElement && !canCloseInto) {
    return;
  }

  const x = rect.left + rect.width / 2 - windowSize.width / 2;
  const y = rect.top + rect.height / 2 - windowSize.height / 2;
  if(!entry.clip) {
    return {x, y, scale: Math.min(rect.width / size.width, rect.height / size.height), edges};
  }

  const cover = getCoverCrop(size.width, size.height, rect.width, rect.height);
  const {scale} = cover;
  return {
    x,
    y,
    scale,
    crop: {
      x: cover.x,
      y: cover.y,
      radii: getEffectiveCornerRadii(originElement, rect, overflowElement).map((radius) => radius / scale)
    },
    edges
  };
}

function getOriginStyle(origin: EntryOrigin): JSX.CSSProperties {
  if(!origin) {
    return {};
  }

  const {crop, edges} = origin;
  const [tl, tr, br, bl] = crop?.radii || [];
  return {
    '--origin-x': origin.x + 'px',
    '--origin-y': origin.y + 'px',
    '--origin-scale': '' + origin.scale,
    ...(crop && {
      '--crop-x': crop.x + 'px',
      '--crop-y': crop.y + 'px',
      '--radius-tl': tl + 'px',
      '--radius-tr': tr + 'px',
      '--radius-br': br + 'px',
      '--radius-bl': bl + 'px'
    }),
    ...(edges && {
      '--edge-top': edges.top + 'px',
      '--edge-right': edges.right + 'px',
      '--edge-bottom': edges.bottom + 'px',
      '--edge-left': edges.left + 'px'
    })
  };
}

function snapshotOrigin(originElement: HTMLElement, rect: DOMRect) {
  const snapshot = snapshotRenderedMedia(originElement, {width: rect.width, height: rect.height});
  // * a copy: one that could not be made hands back the canvas the element itself draws on
  if(snapshot instanceof HTMLCanvasElement && !snapshot.isConnected) {
    return snapshot;
  }

  // * an image the snapshot could not copy because its URL is gone has nothing to copy from either
  if(snapshot instanceof HTMLImageElement && snapshot.complete && snapshot.naturalWidth && !shouldSnapshotImage(snapshot)) {
    const image = copyRenderedImage(snapshot);
    image.classList.add('media-photo');
    return image;
  }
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
  const emoji = entry.kind === 'sticker' && (entry.source.emoji || (entry.source.media as MyDocument).stickerEmojiRaw);
  let media: HTMLDivElement;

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
      style={{...getOriginStyle(entry.origin()), '--shift': entry.shift + 'px'}}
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
            <div class={classNames(styles.MediaPeekEmoji, entry.shift && styles.withEffect)}>
              {wrapEmojiText(emoji)}
            </div>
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
  let lockedGroups = false;
  const previousGroup = animationIntersector.getOnlyOnePlayableGroup();
  let releaseSingleMedia: ReturnType<typeof appMediaPlaybackController['setSingleMedia']>;
  isBusy = true;

  const resolve = async(element: HTMLElement, middleware: Middleware) => {
    let source: MediaPeekSource;
    try {
      source = await options.getSource(element);
    } catch(err) {}

    const kind = source && getMediaPeekKind(source.media);
    return middleware() && kind ? {source, kind} : undefined;
  };

  const waitRendered = (entry: Entry) => entry.rendered.then((playback) => {
    entry.playback = playback;
    return true;
  }, (err) => {
    console.error('media peek error', err);
    return false;
  });

  const startPlaying = (entry: Entry) => {
    if(!gesture() || shown !== entry) {
      return;
    }

    const withSound = !!entry.playback.mute && !appMediaPlaybackController.muted;
    if(withSound) {
      releaseSingleMedia ??= appMediaPlaybackController.setSingleMedia();
    }

    entry.playback.play(withSound);
  };

  const open = async() => {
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
    previous.playback.mute?.();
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

  const onRelease = () => {
    if(!gesture()) {
      return;
    }

    gestureHelper.destroy();
    activeWindow.clearTimeout(timeout);
    activeWindow.clearInterval(detachedInterval);
    preListenerSetter.removeAll();
    listenerSetter.removeAll();
    activeDocument.body.classList.remove('no-select');

    if(!shown) {
      finish();
      return;
    }

    swallowNextClick(activeWindow);

    shown.setOrigin(shown.originElement.isConnected ? getEntryOrigin(shown, {closing: true}) : undefined);

    shown.playback.mute?.();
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

  const timeout = activeWindow.setTimeout(open, HOLD_DELAY);
  const detachedInterval = activeWindow.setInterval(() => {
    if(!target.isConnected) {
      onRelease();
    }
  }, 100);

  preListenerSetter.add(activeDocument)('mousemove', onPreMove);
  listenerSetter.add(activeDocument)('mouseup', onRelease, {capture: true});
  listenerSetter.add(activeDocument)('dragstart', onDragStart, {capture: true});
  listenerSetter.add(activeWindow)('blur', onRelease);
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
