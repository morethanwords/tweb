import {Accessor, batch, createContext, createEffect, createMemo, createSignal, createUniqueId, For, JSX, on, onCleanup, onMount, Show, untrack, useContext} from 'solid-js';
import {canAutoplayDocument} from '@components/wrappers/video';
import type {Message, MessageEntity, MessageMedia, Photo, PhotoSize, PeerColor, Document, SponsoredMessage} from '@layer';
import type {IgnoredRestrictionReasons} from '@helpers/restrictions';
import Modes from '@config/modes';
import {THUMB_TYPE_FULL} from '@appManagers/constants';
import {usePageIgnoredRestrictionReasons} from '@stores/contentSettings';
import type {MyDocument} from '@appManagers/appDocsManager';
import classNames from '@helpers/string/classNames';
import formatNumber from '@helpers/number/formatNumber';
import formatDuration, {DurationType} from '@helpers/formatDuration';
import createMiddleware from '@helpers/solid/createMiddleware';
import type {Middleware} from '@helpers/middleware';
import clamp from '@helpers/number/clamp';
import {isMessageOrPeerSensitive} from '@helpers/isPeerSensitive';
import {makeGridMediaAccessible} from '@helpers/dom/mediaPreviewAccessibility';
import I18n, {i18n, LangPackKey} from '@lib/langPack';
import wrapRichText from '@lib/richTextProcessor/wrapRichText';
import wrapPlainText from '@lib/richTextProcessor/wrapPlainText';
import onQuoteClick, {FOLDABLE_QUOTE_SELECTOR, keepFoldCutControlsInert} from '@helpers/dom/onQuoteClick';
import {carryMessageSpoilerReveal, findSpoilersContainer} from '@components/messageSpoilerOverlay';
import {restartReveal} from '@components/messageSpoilerOverlay/reveal';
import {CLICK_EVENT_NAME} from '@helpers/dom/clickEvent';
import {createAppWindowFrameScheduler} from '@helpers/appWindow';
import getNewsPostText, {getNewsShownText, getNewsSnippet} from '@components/news/postText';
import choosePhotoSize from '@appManagers/utils/photos/choosePhotoSize';
import {MESSAGES_ALBUM_MAX_SIZE} from '@appManagers/constants';
import {ALBUM_ITEM_SPACING, ALBUM_MIN_WIDTH, getAlbumItemPlace, getAlbumMediaSize, layoutAlbum} from '@components/prepareAlbum';
import {usePeer} from '@stores/peers';
import {useAppSettings} from '@stores/appSettings';
import useAutoDownloadSettings, {ChatAutoDownloadSettings} from '@hooks/useAutoDownloadSettings';
import useSearchHighlight from '@hooks/useSearchHighlight';
import type LazyLoadQueue from '@components/lazyLoadQueue';
import type {AnimationItemGroup} from '@components/animationIntersector';
import {AvatarNew, AvatarNewTsx, wrapPhotoToAvatar} from '@components/avatarNew';
import {PeerTitleTsx} from '@components/peerTitleTsx';
import {setPeerColorToElement} from '@components/peerColors';
import {IconTsx} from '@components/iconTsx';
import A11yButton from '@components/a11yButton';
import Badge from '@components/badge';
import ButtonMenuToggle from '@components/buttonMenuToggle';
import type {ButtonMenuItemOptionsVerifiable} from '@components/buttonMenu';
import createListenerSetter from '@helpers/solid/createListenerSetter';
import PhotoTsx from '@components/wrappers/photoTsx';
import VideoTsx from '@components/wrappers/videoTsx';
import wrapMediaSpoiler, {captureVideoFocus, coverVideoButton, isMediaSpoilerRevealed, onMediaSpoilerClick, removeSpoiler, resumeSpoilerVideo} from '@components/wrappers/mediaSpoiler';
import {getNewsCover, isNewsCoverMedia, NewsAd, NewsPost} from '@components/news/feed';
import {cutNewsText, getNewsBubbleParts, getNewsGallery, hasNewsBubbleMedia, NewsBubble, NewsBubblePart, NewsBubbles, NewsBubbleText} from '@components/news/bubbleHost';
import wrapMessageForReply from '@components/wrappers/messageForReply';
import canForwardMessage from '@components/chat/canForwardMessage';
import noop from '@helpers/noop';
import withTimeout from '@helpers/schedulers/withTimeout';
import type {NewsTranslator} from '@components/news/translation';
import {popInBadge, swapIn} from '@components/news/motion';
import crossfadeContent from '@helpers/dom/crossfadeContent';
import isInSight from '@helpers/dom/isInSight';
import {getFocusableElements} from '@helpers/dom/focusTrap';
import {observeResize} from '@components/resizeObserver';
import clearMediaElementSource from '@helpers/dom/clearMediaElementSource';
import liteMode from '@helpers/liteMode';
import wrapEmojiText from '@lib/richTextProcessor/wrapEmojiText';
import mediaSizes from '@helpers/mediaSizes';
import styles from '@components/news/news.module.scss';

export const NEWS_ANIMATION_GROUP: AnimationItemGroup = 'NEWS';

export const NewsCardContext = createContext<{
  lazyLoadQueue?: LazyLoadQueue,
  query?: Accessor<string>,
  translator?: NewsTranslator,
  viewsOf?: (message: Message.message) => number,
  loadPromises?: () => Promise<any>[] | undefined,
  bubbles?: NewsBubbles,
  wholePosts?: Set<string>,
  positionOf?: (key: string) => number | undefined,
  feedSize?: () => number
}>({});

function useFeedPosition(key: () => string) {
  const {positionOf, feedSize} = useContext(NewsCardContext);
  return {
    get 'aria-posinset'() {
      return positionOf?.(key());
    },
    get 'aria-setsize'() {
      return positionOf && feedSize?.();
    }
  };
}

function NewsCardAvatar(props: Parameters<typeof AvatarNewTsx>[0]) {
  return <AvatarNewTsx {...props} loadPromises={useContext(NewsCardContext).loadPromises?.()} />;
}

const highlightMatches = (container: HTMLElement) => {
  const {query} = useContext(NewsCardContext);
  if(query) {
    useSearchHighlight(container, query);
  }
};

const LABEL_LENGTH = 140;
/** Quotes and code blocks would each consume a separate line of the three-line preview. */
const BLOCK_ENTITIES: ReadonlySet<MessageEntity['_']> = new Set([
  'messageEntityBlockquote',
  'messageEntityPre'
]);
const MEDIA_MIN_RATIO = .3;
const MEDIA_MAX_RATIO = 4;
/** Lay out media at the maximum text width of an expanded post. */
const MEDIA_REFERENCE_WIDTH = 594;
const MEDIA_MAX_HEIGHT = mediaSizes.sizes.desktop.regular.height;
const BACKDROP_SIZE = 40;
const THUMB_COVER_DOTS = .3;

const INTENT_DELAY = 120;

type NewsPostProps = {
  post: NewsPost,
  now: Accessor<number>,
  onOpen: (post: NewsPost) => void,
  onIntent?: (post: NewsPost) => void,
  onOpenMedia?: (post: NewsPost, index: number, element: HTMLElement) => void,
  onExpand?: (post: NewsPost) => void,
  peek?: boolean
};

const HOVER_PLAY_DELAY = 300;

function useMouseRest(delay: number, rest: () => void) {
  let timeout: number;
  const cancel = () => clearTimeout(timeout);
  onCleanup(cancel);

  return {
    onPointerEnter: (e: PointerEvent) => {
      if(e.pointerType !== 'mouse') return;
      cancel();
      timeout = window.setTimeout(rest, delay);
    },
    cancel
  };
}

function useHoverPlay() {
  const [playing, setPlaying] = createSignal(false);
  const rest = useMouseRest(HOVER_PLAY_DELAY, () => setPlaying(true));

  return {
    playing,
    onPointerEnter: rest.onPointerEnter,
    onPointerLeave: () => {
      rest.cancel();
      setPlaying(false);
    }
  };
}

function useOpenIntent(props: NewsPostProps) {
  const fire = () => {
    rest.cancel();
    props.onIntent?.(props.post);
  };
  // Touch may start a scroll. Preloading on contact would fetch channels as the user swipes past.
  const rest = useMouseRest(INTENT_DELAY, fire);

  return {
    onPointerEnter: rest.onPointerEnter,
    onPointerLeave: rest.cancel,
    onPointerDown: (e: PointerEvent) => e.pointerType === 'mouse' && fire()
  };
}

function useShortTime(date: number, now: Accessor<number>) {
  const KEYS: {[type in DurationType]: LangPackKey} = {
    [DurationType.Seconds]: 'News.Time.Now',
    [DurationType.Minutes]: 'News.Time.Minutes',
    [DurationType.Hours]: 'News.Time.Hours',
    [DurationType.Days]: 'News.Time.Days',
    [DurationType.Weeks]: 'News.Time.Weeks',
    [DurationType.Months]: 'News.Time.Months',
    [DurationType.Years]: 'News.Time.Years'
  };

  return createMemo(() => {
    const [largest] = formatDuration(Math.max(1, now() - date), 1);
    return I18n.format(KEYS[largest.type], true, [largest.duration]);
  });
}

function postLabel(text: string) {
  return text?.slice(0, LABEL_LENGTH) || undefined;
}

function usePostText(post: NewsPost, options: Parameters<typeof wrapNewsText>[2], snippet?: boolean, drawn = true) {
  const {translator, query} = useContext(NewsCardContext);
  const translation = translator?.use(post);
  const shown = () => translation?.shown();
  const [mediaLabel, setMediaLabel] = createSignal<string>();
  if(snippet && !getNewsPostText(post.message).message && hasNewsBubbleMedia(post.message)) {
    wrapMessageForReply({message: post.message, plain: true}).then(setMediaLabel, noop);
  }

  const source = (): NewsBubbleText => {
    const whole = getNewsShownText(post.message, shown());
    if(!whole.message && mediaLabel()) return {message: mediaLabel(), entities: []};
    return snippet && query?.() ? getNewsSnippet(whole, query()) : whole;
  };

  const element: Accessor<HTMLElement | undefined> = !drawn ? () => undefined : createMemo(() => {
    const fragment = wrapNewsText(source(), createMiddleware().get(), options);
    if(!fragment) {
      return;
    }

    const span = document.createElement('span');
    span.append(fragment);
    return span;
  });
  if(drawn) createEffect(() => element()?.classList.toggle('text-loading', !!translation?.loading()));

  let mounted = false;
  onMount(() => mounted = true);

  return {
    element,
    source,
    label: () => postLabel(wrapPlainText(source().message || '', source().entities)),
    Badge: () => (
      <Show when={shown()}>{(translation) => (
        <NewsTranslatedBadge from={translation().from} to={translation().to} animate={mounted} />
      )}</Show>
    )
  };
}

const TEXT_SWAP_DURATION = 280;

/** Batch all cards' measurements before writes. Restore focus only once all replacements are in the DOM. */
type TextSwap = {measure: () => void, mutate: () => void, placed?: () => void};
let textSwaps: TextSwap[] = [];
const textSwapFrame = createAppWindowFrameScheduler(() => {
  const swaps = textSwaps;
  textSwaps = [];
  swaps.forEach((swap) => swap.measure());
  swaps.forEach((swap) => swap.mutate());
  swaps.forEach((swap) => swap.placed?.());
});
const queueTextSwap = (swap: TextSwap) => {
  textSwaps.push(swap);
  textSwapFrame();
};

let resizedBoxes: {box: HTMLElement, fromHeight: number, isCurrent: () => boolean}[] | undefined;
function followNewHeight(box: HTMLElement, fromHeight: number, isCurrent: () => boolean) {
  if(!resizedBoxes) {
    const pending: {box: HTMLElement, fromHeight: number, isCurrent: () => boolean}[] = resizedBoxes = [];
    queueMicrotask(() => {
      resizedBoxes = undefined;
      const boxes = pending.filter((item) => item.isCurrent());
      const heights = boxes.map(({box}) => box.offsetHeight);
      boxes.forEach(({box, fromHeight}, idx) => swapIn(box, fromHeight, false, heights[idx]));
    });
  }

  resizedBoxes.push({box, fromHeight, isCurrent});
}

const NEWS_CARD_CONTROLS = 'button, [role="button"], a[href]';
export const newsControlsOfKind = (root: Element, kind: string | undefined) => {
  return Array.from(root.querySelectorAll<HTMLElement>(NEWS_CARD_CONTROLS)).filter((control) => control.classList[0] === kind);
};
const isNewsControlReachable = (control?: HTMLElement): control is HTMLElement => !!control && !control.closest('[inert]');
export const focusNewsControl = (card: HTMLElement, control?: HTMLElement) => {
  const takes = (candidate?: HTMLElement) => {
    if(!isNewsControlReachable(candidate)) return false;
    candidate.focus({preventScroll: true});
    return candidate.ownerDocument.activeElement === candidate;
  };

  return takes(control) || getFocusableElements(card).some(takes);
};

function NewsTextBox(props: {
  ref?: (element: HTMLDivElement) => void,
  class: string,
  element: Accessor<HTMLElement | undefined>,
  beforeReplace?: (from: Element, to: HTMLElement) => void,
  resizes?: boolean,
  grows?: () => number | undefined
}) {
  let box: HTMLDivElement, swaps = 0;
  createEffect(on(props.element, (element, previous) => {
    if(previous === undefined) {
      box.replaceChildren(...(element ? [element] : []));
      return;
    }

    const swap = ++swaps;
    const growsFrom = props.grows?.();
    const grows = growsFrom !== undefined;
    let animate = false, fromHeight: number | undefined, restoreFocus: (() => void) | undefined;
    queueTextSwap({
      measure: () => {
        if(swap !== swaps) return;
        animate = liteMode.isAvailable('animations') && box.isConnected && isInSight(box);
        if(animate && props.resizes) fromHeight = growsFrom ?? box.offsetHeight;
      },
      mutate: () => {
        if(swap !== swaps) return;
        const next = untrack(props.element);
        if(next && box.firstElementChild) props.beforeReplace?.(box.firstElementChild, next);
        const active = box.ownerDocument.activeElement as HTMLElement;
        const inText = Modes.a11y && !!active && active !== box && box.contains(active);
        const kind = inText ? active.classList[0] : undefined;
        const index = inText ? newsControlsOfKind(box, kind).indexOf(active) : -1;
        crossfadeContent(box, next ? [next] : [], animate && !grows ? 'crossfade' : 'replace', {duration: TEXT_SWAP_DURATION});
        if(grows) box.style.minHeight = '';
        if(fromHeight !== undefined) followNewHeight(box, fromHeight, () => swap === swaps);
        restoreFocus = inText ? () => {
          const card = box.closest<HTMLElement>('[data-news-key]');
          if(card) focusNewsControl(card, next && index !== -1 ? newsControlsOfKind(next, kind)[index] : undefined);
        } : undefined;
      },
      placed: () => {
        if(swap === swaps) restoreFocus?.();
      }
    });
  }));

  return (
    <div
      ref={(element) => {
        box = element;
        props.ref?.(element);
      }}
      class={props.class}
      dir="auto"
    />
  );
}

function NewsTranslatedBadge(props: {from: TranslatableLanguageISO, to: TranslatableLanguageISO, animate?: boolean}) {
  const languageName = (lang: TranslatableLanguageISO) => I18n.format(`Language.${lang}`, true);
  return (
    <Badge
      tag="span"
      rectangle
      class={styles.translated}
      ref={(element) => props.animate && queueMicrotask(() => popInBadge(element))}
    >
      <span class="sr-only">{i18n('News.Translated', [languageName(props.from), languageName(props.to)])}</span>
      <span class={styles.translatedCodes} aria-hidden="true">
        {props.from.toUpperCase()}
        <IconTsx icon="arrow_next" class={styles.translatedArrow} />
        {props.to.toUpperCase()}
      </span>
    </Badge>
  );
}

function isPostProtected(post: NewsPost) {
  return !canForwardMessage(post.message);
}

type NewsMediaPart = {
  media: MessageMedia,
  message?: Message.message,
  peerId?: PeerId
};

function getMediaConcealment(part: NewsMediaPart, ignored: IgnoredRestrictionReasons) {
  const {message} = part;
  const sensitive = !!message && isMessageOrPeerSensitive(message, ignored);
  const spoiler = !!(part.media as MessageMedia.messageMediaPhoto).pFlags?.spoiler;
  return spoiler || sensitive ? {sensitive} : undefined;
}

/** If the box is already a button it must handle reveal itself; a second button would nest interactive controls. */
function NewsMediaCover(props: {
  media: Photo.photo | Document.document,
  sensitive: boolean,
  revealable: boolean,
  inButton: boolean,
  width: number,
  height: number,
  video?: HTMLVideoElement,
  onReady: (container: HTMLElement) => void
}) {
  const middleware = createMiddleware().get();
  const [cover, setCover] = createSignal<HTMLElement>();
  // The cover's own cleanup checks whether it was revealed before we remove the focused button.
  if(props.video && Modes.a11y) middleware.onClean(() => {
    const spoiler = cover();
    if(spoiler?.contains(spoiler.ownerDocument.activeElement)) removeSpoiler(spoiler);
  });
  wrapMediaSpoiler({
    media: props.media,
    middleware,
    sensitive: props.sensitive,
    inLink: props.revealable && props.inButton,
    decorative: !props.revealable,
    width: props.width,
    height: props.height,
    multiply: props.revealable ? undefined : THUMB_COVER_DOTS,
    video: props.video,
    animationGroup: NEWS_ANIMATION_GROUP
  }).then((container) => {
    if(container && middleware()) {
      setCover(container);
      props.onReady(container);
    }
  });

  return <>{cover()}</>;
}

function useNewsAutoDownload(part: NewsMediaPart) {
  const [appSettings] = useAppSettings();
  const peerId = part.peerId ?? part.message?.peerId;
  const peer = peerId ? usePeer(peerId) : 'channels';
  return () => useAutoDownloadSettings(peer, appSettings);
}

function canPlayOnHover(video: MyDocument, autoDownload: ChatAutoDownloadSettings) {
  return !!autoDownload.video &&
    (canAutoplayDocument(video) || (video.type !== 'gif' && video.supportsStreaming && liteMode.isAvailable('video')));
}

function getNativeGifSize(video: MyDocument) {
  return {_: 'photoSize', type: THUMB_TYPE_FULL, w: video.w, h: video.h, size: video.size} as PhotoSize.photoSize;
}

function NewsPlayingVideo(props: {
  class: string,
  video: MyDocument,
  message?: Message.message,
  autoDownload?: ChatAutoDownloadSettings
}) {
  let video: HTMLVideoElement | undefined;
  onCleanup(() => video && clearMediaElementSource(video));

  return (
    <VideoTsx
      class={classNames(props.class, styles.mediaPlaying)}
      doc={props.video}
      message={props.message}
      boxWidth={0}
      boxHeight={0}
      photoSize={props.video.mime_type === 'image/gif' ? getNativeGifSize(props.video) : undefined}
      group={NEWS_ANIMATION_GROUP}
      canAutoplay
      autoDownload={props.autoDownload}
      withoutPreloader
      noPlayButton
      noInfo={props.video.type !== 'round'}
      noPreview
      onResult={(result) => {
        video = result.video;
        result.loadPromise?.catch(noop);
      }}
    />
  );
}

function NewsMediaBox(props: {
  part: NewsMediaPart,
  class: string,
  photoBox: number,
  ratio: number,
  fit?: boolean,
  peek?: boolean,
  still?: boolean,
  playing?: boolean,
  style?: JSX.CSSProperties,
  onOpen?: (element: HTMLElement) => void,
  children?: JSX.Element
}) {
  const cover = getNewsCover(props.part.media);
  const media = (cover.photo || cover.video) as Photo.photo | Document.document;
  const size = choosePhotoSize(media, props.photoBox, props.photoBox);
  const mediaClass = props.fit ? styles.mediaContain : styles.mediaCover;
  const ignoredReasons = usePageIgnoredRestrictionReasons();
  const concealment = createMemo(() => getMediaConcealment(props.part, ignoredReasons()), undefined, {
    equals: (a, b) => !!a === !!b && a?.sensitive === b?.sensitive
  });
  const coverWidth = Math.min(props.photoBox, MEDIA_REFERENCE_WIDTH);
  const [player, setPlayer] = createSignal<{video?: HTMLVideoElement}>();
  const initiallyCovered = !!untrack(concealment);
  const [covered, setCovered] = createSignal(!initiallyCovered);
  let resume = initiallyCovered;
  let box!: HTMLElement;
  let restoreFocus: ReturnType<typeof captureVideoFocus>;
  // Keep the image hidden until the replacement cover has painted, including when sensitive content is hidden
  // again.
  createEffect(on(concealment, (value) => {
    restoreFocus = value && captureVideoFocus(box);
    setCovered(!value);
    if(!value) {
      const video = player()?.video;
      if(resume && video) resumeSpoilerVideo(video, box);
      resume = false;
      if(props.onOpen) makeGridMediaAccessible(box, media);
    }
  }, {defer: true}));
  const {lazyLoadQueue} = useContext(NewsCardContext);
  const autoDownload = useNewsAutoDownload(props.part);

  const playsNativeGif = !props.still && cover.video?.mime_type === 'image/gif' && canAutoplayDocument(cover.video);
  const playsVideo = !!cover.video && !props.still && cover.video.type !== 'round' &&
    (!!props.part.message || canAutoplayDocument(cover.video));
  const videoProps = (video: MyDocument) => ({
    class: mediaClass,
    doc: video,
    message: props.part.message,
    boxWidth: 0,
    boxHeight: 0,
    lazyLoadQueue,
    photoSize: playsNativeGif ? getNativeGifSize(video) : size,
    withPreview: !props.part.message,
    withoutPreloader: true,
    autoDownload: autoDownload()
  });

  const onCoverReady = (cover: HTMLElement) => {
    coverVideoButton(box, cover);
    if(resume) cover.middlewareHelper?.get().onClean(() => {
      if(isMediaSpoilerRevealed(cover)) resume = false;
    });
    setCovered(true);
    if(props.onOpen && !box.hasAttribute('role')) {
      makeGridMediaAccessible(box, media);
    }
    restoreFocus?.(cover);
    restoreFocus = undefined;
  };

  const still = (photo: Photo.photo | Document.document) => (
    <PhotoTsx
      class={mediaClass}
      photo={photo}
      message={props.part.message}
      boxWidth={0}
      boxHeight={0}
      size={size}
      lazyLoadQueue={lazyLoadQueue}
      autoDownloadSize={autoDownload().photo}
      withoutPreloader
      noBlur
    />
  );

  const onClick = (e: MouseEvent) => {
    e.stopPropagation();
    const box = e.currentTarget as HTMLElement;
    const mediaSpoiler = box.querySelector<HTMLElement>('.media-spoiler-container');
    if(mediaSpoiler) {
      onMediaSpoilerClick({mediaSpoiler, event: e});
    } else if(props.onOpen) {
      props.onOpen(props.fit && box.querySelector<HTMLElement>(`:scope > .${mediaClass}`) || box);
    }
  };

  return (
    <div
      ref={(element) => {
        box = element;
        props.onOpen && !untrack(concealment) && makeGridMediaAccessible(element, media);
      }}
      class={classNames(props.class, props.onOpen && styles.postMediaOpen)}
      classList={{'is-spoiler-pending': !covered()}}
      style={props.style}
      onClick={props.onOpen || props.peek ? onClick : undefined}
    >
      {props.children}
      <Show when={cover.video} fallback={cover.photo && still(cover.photo)} keyed>{(video) => (
        <Show
          when={playsVideo}
          fallback={
            <>
              {/* The round video wrapper creates and loads its player even for previews. */}
              <Show when={video.type !== 'round'} fallback={still(video)}>
                <VideoTsx {...videoProps(video)} onlyPreview noPlayButton />
              </Show>
              <Show when={props.playing && !concealment() && video.type !== 'round' && canPlayOnHover(video, autoDownload())}>
                <NewsPlayingVideo class={mediaClass} video={video} message={props.part.message} autoDownload={autoDownload()} />
              </Show>
            </>
          }
        >
          <VideoTsx
            {...videoProps(video)}
            group={NEWS_ANIMATION_GROUP}
            inlinePlayer={props.fit && props.onOpen && props.part.message ? {host: box, news: true} : undefined}
            canAutoplay={canAutoplayDocument(video)}
            noAutoplayAttribute={!!concealment()}
            playMarkOnly
            onResult={(result) => setPlayer({video: result.video instanceof HTMLVideoElement ? result.video : undefined})}
          />
        </Show>
      )}</Show>
      <Show when={(!playsVideo || player()) && concealment()} keyed>{(shown) => {
        const video = player()?.video;
        if(video?.autoplay) resume = true;
        return (
          <NewsMediaCover
            media={media}
            sensitive={shown.sensitive}
            revealable={!!(props.onOpen || props.peek)}
            inButton={box.hasAttribute('role')}
            width={coverWidth}
            height={Math.min(MEDIA_MAX_HEIGHT, coverWidth / props.ratio)}
            video={video}
            onReady={onCoverReady}
          />
        );
      }}</Show>
    </div>
  );
}

function NewsPostMedia(props: {parts: NewsMediaPart[], peek?: boolean, onOpen?: (index: number, element: HTMLElement) => void}) {
  const parts = props.parts.slice(0, MESSAGES_ALBUM_MAX_SIZE);
  const open = (index: number) => props.onOpen && ((element: HTMLElement) => props.onOpen?.(index, element));

  if(parts.length === 1) {
    const media = getNewsMedia(parts[0].media);
    const ratio = getMediaRatio(parts[0].media);
    const sided = ratio < MEDIA_REFERENCE_WIDTH / MEDIA_MAX_HEIGHT;
    const {lazyLoadQueue} = useContext(NewsCardContext);
    const autoDownload = useNewsAutoDownload(parts[0]);
    return (
      <NewsMediaBox
        part={parts[0]}
        class={styles.postMediaSingle}
        style={{'--ratio': '' + ratio}}
        photoBox={640}
        ratio={ratio}
        fit
        peek={props.peek}
        onOpen={open(0)}
      >
        <Show when={sided}>
          <PhotoTsx
            class={styles.mediaBackdrop}
            photo={media}
            boxWidth={0}
            boxHeight={0}
            size={choosePhotoSize(media, BACKDROP_SIZE, BACKDROP_SIZE)}
            lazyLoadQueue={lazyLoadQueue}
            autoDownloadSize={autoDownload().photo}
            withoutPreloader
            noBlur
          />
        </Show>
      </NewsMediaBox>
    );
  }

  const {layout, width, height} = layoutAlbum({
    items: parts.map((part) => getAlbumMediaSize(getNewsMedia(part.media))),
    maxWidth: mediaSizes.active.album.width,
    minWidth: ALBUM_MIN_WIDTH,
    spacing: ALBUM_ITEM_SPACING
  });
  const scale = MEDIA_REFERENCE_WIDTH / width;
  return (
    <div class={styles.postAlbum} style={{'--album-ratio': '' + width / height}}>
      <For each={layout}>{(item, index) => (
        <NewsMediaBox
          part={parts[index()]}
          class={styles.postAlbumItem}
          style={getAlbumItemPlace(item, width, height, ALBUM_ITEM_SPACING)}
          photoBox={Math.round(Math.max(item.geometry.width, item.geometry.height) * scale)}
          ratio={item.geometry.width / item.geometry.height}
          peek={props.peek}
          onOpen={open(index())}
        />
      )}</For>
    </div>
  );
}

function getNewsMedia(media: MessageMedia) {
  const cover = getNewsCover(media);
  return (cover.photo || cover.video) as Photo.photo | Document.document;
}

function getMediaRatio(media: MessageMedia) {
  const cover = getNewsCover(media);
  let width: number | undefined, height: number | undefined;
  if(cover.video) {
    width = cover.video.w;
    height = cover.video.h;
  } else if(cover.photo) {
    const sizes = cover.photo.sizes.filter((size) => size._ === 'photoSize' || size._ === 'photoSizeProgressive');
    const largest = sizes[sizes.length - 1] as {w: number, h: number} | undefined;
    width = largest?.w;
    height = largest?.h;
  }

  return clamp(width && height ? width / height : 16 / 9, MEDIA_MIN_RATIO, MEDIA_MAX_RATIO);
}

function wrapNewsText(
  source: {message?: string, entities?: MessageEntity[]},
  middleware: Middleware,
  options: {compact?: boolean, links?: boolean} = {}
) {
  return source.message ? wrapRichText(source.message, {
    entities: source.entities,
    disabledEntities: options.compact ? BLOCK_ENTITIES : undefined,
    noLinks: options.compact || !options.links,
    noTextFormat: options.compact,
    middleware,
    animationGroup: NEWS_ANIMATION_GROUP
  }) : undefined;
}

export function NewsCompactCell(props: NewsPostProps) {
  const message = props.post.message;
  const peerId = message.peerId!;
  const time = useShortTime(message.date, props.now);
  const text = usePostText(props.post, {compact: true}, true);
  const label = text.label;
  const sourceId = createUniqueId();
  const intent = useOpenIntent(props);
  const hover = useHoverPlay();
  const position = useFeedPosition(() => props.post.key);

  return (
    <article
      {...position}
      class={classNames(styles.cell, !props.post.media && styles.cellNoThumb, isPostProtected(props.post) && 'no-forwards')}
      data-news-key={props.post.key}
      data-peer-id={peerId}
      aria-label={label()}
      aria-labelledby={label() ? undefined : sourceId}
      onPointerEnter={(e) => {
        intent.onPointerEnter(e);
        hover.onPointerEnter(e);
      }}
      onPointerLeave={() => {
        intent.onPointerLeave();
        hover.onPointerLeave();
      }}
      onPointerDown={intent.onPointerDown}
    >
      <A11yButton
        class={styles.cellButton}
        ripple
        aria-label={label()}
        aria-labelledby={label() ? undefined : sourceId}
        onClick={() => props.onOpen(props.post)}
      />
      <div id={sourceId} class={styles.source}>
        <NewsCardAvatar class={styles.sourceAvatar} peerId={peerId} size={20} />
        <PeerTitleTsx class={styles.sourceTitle} peerId={peerId} withIcons />
        <span class={styles.time} dir="auto">{time()}</span>
        <text.Badge />
      </div>
      <NewsTextBox ref={highlightMatches} class={styles.text} element={text.element} />
      <Show when={props.post.media} keyed>{(mediaMessage) => (
        mediaMessage.media && <NewsCellThumb part={{media: mediaMessage.media, message: mediaMessage}} playing={hover.playing()} />
      )}</Show>
    </article>
  );
}

function NewsCellThumb(props: {part: NewsMediaPart, playing?: boolean}) {
  return <NewsMediaBox part={props.part} class={styles.thumb} photoBox={96} ratio={1} still playing={props.playing} />;
}

const BUBBLE_LATE = 1000;
const BUBBLE_REPLACE_WAIT = 300;

/** `missing` also covers slow renders: show plain text until the bubble arrives. */
function useNewsBubble(post: Accessor<NewsPost>, text: Accessor<NewsBubbleText>, part: Accessor<NewsBubblePart | undefined>) {
  const {bubbles, query, loadPromises} = useContext(NewsCardContext);
  const [bubble, setBubble] = createSignal<NewsBubble>();
  const [missing, setMissing] = createSignal(false);
  let shown: NewsBubble | undefined;
  const replace = (next: NewsBubble | undefined) => {
    const previous = shown;
    shown = next;
    setBubble(next);
    if(previous && previous !== next) window.setTimeout(() => previous.destroy(), TEXT_SWAP_DURATION);
  };
  onCleanup(() => shown?.destroy());
  createEffect(() => {
    const which = part();
    if(!which || !bubbles) {
      setMissing(false);
      replace(undefined);
      return;
    }

    let alive = true;
    const show = (drawn: NewsBubble | undefined) => {
      if(!alive) {
        drawn?.destroy();
        return;
      }

      batch(() => {
        replace(drawn);
        setMissing(!drawn);
      });
      if(drawn) Promise.all(drawn.promises).catch(noop);
    };
    const showReady = (drawn: NewsBubble | undefined) => {
      if(!shown || !drawn?.promises.length) {
        show(drawn);
        return;
      }

      withTimeout(Promise.all(drawn.promises).catch(noop), BUBBLE_REPLACE_WAIT).then(() => show(drawn));
    };
    const taken = bubbles.take(post(), text(), which);
    if(taken instanceof Promise) {
      loadPromises?.()?.push(taken.then((drawn) => drawn && Promise.all(drawn.promises)));
      const late = window.setTimeout(() => setMissing(true), BUBBLE_LATE);
      onCleanup(() => clearTimeout(late));
      taken.finally(() => clearTimeout(late)).then(showReady, (err) => {
        console.error('news: a post\'s bubble was not drawn', post().key, err);
        show(undefined);
      });
    } else {
      showReady(taken);
    }

    onCleanup(() => alive = false);
  });

  const element = () => bubble()?.element;
  if(query) useSearchHighlight(element, query);
  return {element, missing};
}

export function NewsExpandedPost(props: NewsPostProps) {
  const message = props.post.message;
  const peerId = message.peerId!;
  const {viewsOf, wholePosts} = useContext(NewsCardContext);
  const views = () => viewsOf ? viewsOf(message) : message.views;
  const time = useShortTime(message.date, props.now);
  const text = usePostText(props.post, {links: true}, false, false);
  const label = text.label;
  const titleId = createUniqueId(), actionId = createUniqueId();
  const position = props.peek ? {} : useFeedPosition(() => props.post.key);

  const [showAll, setShowAll] = createSignal(!!wholePosts?.has(props.post.key));
  const parts = createMemo(() => getNewsBubbleParts(props.post, text.source(), showAll() || !!props.peek));
  const isCut = () => parts()[0] === 'cut';
  const {bubbles} = useContext(NewsCardContext);
  const prepareWhole = () => isCut() && bubbles?.prepare(props.post, text.source(), 'whole');
  const intent = useOpenIntent({
    ...props,
    onIntent: (post) => {
      prepareWhole();
      props.onIntent?.(post);
    }
  });
  const head = useNewsBubble(() => props.post, text.source, () => parts()[0]);
  const rest = useNewsBubble(() => props.post, text.source, () => parts()[1]);
  const fallback = createMemo(() => {
    if(!head.missing()) return;
    const fragment = wrapNewsText(isCut() ? cutNewsText(text.source()) : text.source(), createMiddleware().get(), {links: true});
    if(!fragment) return;
    const div = document.createElement('div');
    div.classList.add(styles.postText, 'spoilers-container');
    div.append(fragment);
    return div;
  });
  const headElement = () => head.element() ?? fallback();
  const gallery = createMemo(() => getNewsGallery(props.post));
  // A fold can cut controls inside nested quotes.
  createEffect(() => {
    const element = head.element();
    if(!Modes.a11y || !element) return;
    onCleanup(keepFoldCutControlsInert(element));
  });

  const onQuotePress = (e: MouseEvent) => {
    if(props.peek) return;
    const quote = (e.target as HTMLElement).closest<HTMLElement>('.quote-like-collapsable');
    quote && onQuoteClick(e, quote);
  };

  const onClick = (e: MouseEvent) => {
    if(e.defaultPrevented || props.peek) {
      return;
    }

    if((e.target as HTMLElement).closest(NEWS_BUBBLE_OWN)) {
      return;
    }

    const card = e.currentTarget as HTMLElement, selection = card.ownerDocument.getSelection();
    if(selection && !selection.isCollapsed && card.contains(selection.anchorNode)) {
      return;
    }

    if(isCut()) {
      showRest();
      return;
    }

    props.onOpen(props.post);
  };

  let article!: HTMLElement, headBox: HTMLElement | undefined, restBox: HTMLElement | undefined, growing: number | undefined;
  const showRest = () => {
    // Hold the old height until the full bubble arrives so the card doesn't shrink before expanding.
    const button = article.querySelector<HTMLElement>(`.${styles.showMore}`);
    const last = restBox?.isConnected ? restBox : button;
    if(headBox && last) {
      growing = last.offsetTop + last.offsetHeight - headBox.offsetTop;
      headBox.style.minHeight = growing + 'px';
    }

    const shown = headBox?.firstElementChild;
    if(shown) restartReveal(findSpoilersContainer(shown));
    setShowAll(true);
    wholePosts?.add(props.post.key);
    props.onExpand?.(props.post);
  };
  const grows = () => {
    const value = growing;
    growing = undefined;
    return value;
  };

  return (
    <article
      {...position}
      ref={(element) => {
        article = element;
        element.addEventListener(CLICK_EVENT_NAME, onQuotePress, {capture: true});
      }}
      class={classNames(styles.post, props.peek && 'is-news-peek', isPostProtected(props.post) && 'no-forwards')}
      data-news-key={props.post.key}
      data-news-cut={isCut() ? '' : undefined}
      data-peer-id={peerId}
      aria-label={label()}
      aria-labelledby={label() ? undefined : titleId}
      onClick={onClick}
      {...intent}
    >
      <NewsCardAvatar class={styles.postAvatar} peerId={peerId} size={42} />
      <div class={styles.postBody}>
        <A11yButton
          class={styles.postHeader}
          aria-labelledby={`${actionId} ${titleId}`}
          onClick={(e: MouseEvent) => {
            e.stopPropagation();
            if(!props.peek) props.onOpen(props.post);
          }}
        >
          <span id={actionId} class="sr-only">{i18n('ViewInChat')}</span>
          <span
            ref={(element) => setPeerColorToElement({peerId, element})}
            id={titleId}
            class={styles.postTitle}
          >
            <PeerTitleTsx peerId={peerId} withIcons />
          </span>
          <span class={styles.postMeta}>
            <text.Badge />
            <Show when={views()}>{(count) => (
              <span class={styles.views}>
                <IconTsx icon="channelviews_filled" class={styles.viewsIcon} />
                {formatNumber(count(), 1)}
              </span>
            )}</Show>
            <span class={styles.time} dir="auto">{time()}</span>
            <IconTsx icon="next" class={styles.postChevron} />
          </span>
        </A11yButton>
        <NewsTextBox
          ref={(element) => headBox = element}
          class={styles.postBubble}
          element={headElement}
          beforeReplace={carryMessageSpoilerReveal}
          resizes
          grows={grows}
        />
        <Show when={isCut()}>
          <A11yButton
            class={styles.showMore}
            ripple
            onPointerDown={prepareWhole}
            onClick={(e: MouseEvent) => {
              e.stopPropagation();
              showRest();
              if(Modes.a11y) {
                const box = article.querySelector<HTMLElement>(`.${styles.postBubble}`);
                if(box) {
                  box.setAttribute('tabindex', '-1');
                  box.focus({preventScroll: true});
                }
              }
            }}
          >
            {i18n('News.ShowMore')}
          </A11yButton>
        </Show>
        <Show when={parts()[1]}>
          <NewsTextBox
            ref={(element) => restBox = element}
            class={styles.postBubble}
            element={rest.element}
            resizes
          />
        </Show>
        <Show when={gallery().length}>
          <NewsPostMedia
            parts={gallery().flatMap((message) => message.media ? [{media: message.media, message}] : [])}
            peek={props.peek}
            onOpen={!props.peek && props.onOpenMedia ? (index, element) => props.onOpenMedia?.(props.post, index, element) : undefined}
          />
        </Show>
      </div>
    </article>
  );
}

const NEWS_BUBBLE_OWN = 'a, button, .spoiler, [role="button"], .reply, .webpage, .document-container, .audio, ' +
  'audio-element, [data-poll-option-idx], [data-poll-viewer-idx], [contenteditable="true"], .reply-markup, ' +
  '.media-round, .attachment, .peer-title, .name, .factcheck, ' +
  `.media-spoiler-container, .bubble [data-sticker-emoji], ${FOLDABLE_QUOTE_SELECTOR}`;

type NewsAdProps = {
  item: NewsAd,
  onOpen: (ad: SponsoredMessage.sponsoredMessage, media?: boolean) => void,
  menu: {
    buttons: (ad: SponsoredMessage.sponsoredMessage) => ButtonMenuItemOptionsVerifiable[],
    canOpen: () => boolean
  }
};

function NewsAdAvatar(props: {ad: SponsoredMessage.sponsoredMessage, size: number, class?: string}) {
  const photo = props.ad.photo?._ === 'photo' ? props.ad.photo : undefined;
  if(!photo) {
    return (
      <NewsCardAvatar
        class={props.class}
        size={props.size}
        peerTitle={props.ad.title}
        peerTitleColorId={(props.ad.color as PeerColor.peerColor)?.color as PeerId}
      />
    );
  }

  const avatar = AvatarNew({size: props.size, class: props.class, isDialog: false});
  const promise = wrapPhotoToAvatar(avatar, photo, props.size);
  useContext(NewsCardContext).loadPromises?.()?.push(promise);
  return avatar.element;
}

function NewsAdBadge(props: {ad: SponsoredMessage.sponsoredMessage, menu: NewsAdProps['menu']}) {
  const listenerSetter = createListenerSetter();
  // Attach after mount or Solid's `class` assignment will erase the toggle's classes.
  let chip: HTMLElement;
  onMount(() => ButtonMenuToggle({
    container: chip,
    direction: 'bottom-left',
    floatingDirection: 'bottom-end',
    buttons: props.menu.buttons(props.ad),
    listenerSetter,
    canOpen: props.menu.canOpen
  }));
  return (
    <A11yButton ref={(element) => chip = element} class={classNames('sponsored-peer-chip', styles.adBadge)}>
      {i18n('SponsoredMessageAd')}
      <IconTsx icon="more" />
    </A11yButton>
  );
}

function useAdCard(props: NewsAdProps) {
  const ad = props.item.ad;
  const media = ad.media && isNewsCoverMedia(ad.media) ? ad.media : undefined;
  return {
    ad,
    media,
    article: {
      'data-news-key': props.item.key,
      'aria-label': ad.title
    }
  };
}

export function NewsCompactAd(props: NewsAdProps) {
  const {ad, media, article} = useAdCard(props);
  return (
    <article {...article} {...useFeedPosition(() => props.item.key)} class={classNames(styles.cell, !media && styles.cellNoThumb)}>
      <A11yButton
        class={styles.cellButton}
        ripple
        aria-label={ad.title}
        onClick={() => props.onOpen(ad)}
      />
      <div class={styles.source}>
        <NewsAdAvatar class={styles.sourceAvatar} ad={ad} size={20} />
        <span class={styles.sourceTitle} dir="auto">{wrapEmojiText(ad.title)}</span>
        <NewsAdBadge ad={ad} menu={props.menu} />
      </div>
      <div class={styles.text} dir="auto">{wrapNewsText(ad, createMiddleware().get(), {compact: true})}</div>
      <Show when={media} keyed>{(adMedia) => (
        <NewsCellThumb part={{media: adMedia, peerId: props.item.peerId}} />
      )}</Show>
    </article>
  );
}

export function NewsExpandedAd(props: NewsAdProps) {
  const {ad, media, article} = useAdCard(props);
  return (
    <article
      {...article}
      {...useFeedPosition(() => props.item.key)}
      class={styles.post}
      // On touch the chip opens its menu on press; the subsequent click must not open the ad.
      onClick={(e) => (e.target as HTMLElement).closest(`.${styles.adBadge}`) || props.onOpen(ad)}
    >
      <NewsAdAvatar class={styles.postAvatar} ad={ad} size={42} />
      <div class={styles.postBody}>
        <div class={styles.adHeader}>
          <A11yButton
            class={styles.postHeader}
            onClick={(e: MouseEvent) => {
              e.stopPropagation();
              props.onOpen(ad);
            }}
          >
            <span class={classNames(styles.postTitle, styles.adTitle)} dir="auto">{wrapEmojiText(ad.title)}</span>
          </A11yButton>
          <NewsAdBadge ad={ad} menu={props.menu} />
        </div>
        <div class={classNames(styles.postText, 'spoilers-container')} dir="auto">
          {wrapNewsText(ad, createMiddleware().get())}
        </div>
        <Show when={media} keyed>{(adMedia) => (
          <NewsPostMedia parts={[{media: adMedia, peerId: props.item.peerId}]} onOpen={() => props.onOpen(ad, true)} />
        )}</Show>
      </div>
    </article>
  );
}
