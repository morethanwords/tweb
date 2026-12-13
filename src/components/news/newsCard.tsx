import {Accessor, createContext, createEffect, createMemo, createSignal, createUniqueId, For, JSX, on, onCleanup, onMount, Show, untrack, useContext} from 'solid-js';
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
import onQuoteClick, {isCutByFoldedQuote} from '@helpers/dom/onQuoteClick';
import {isUnderHiddenSpoiler} from '@helpers/dom/linkPress';
import {CLICK_EVENT_NAME} from '@helpers/dom/clickEvent';
import {createAppWindowFrameScheduler, requestAppWindowFrame} from '@helpers/appWindow';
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
import wrapMediaSpoiler, {onMediaSpoilerClick} from '@components/wrappers/mediaSpoiler';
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

/**
 * What the island gives every card: the queue its pictures load through — one for the island, which loads what comes
 * near its screen rather than all of a long feed at once — the search, whose matches a card's text shows, and the
 * translations, which a card's text shows instead of its own.
 */
export const NewsCardContext = createContext<{
  lazyLoadQueue?: LazyLoadQueue,
  query?: Accessor<string>,
  translator?: NewsTranslator,
  /** a post's views as the app counts them now (`messages_views`), not as its card was made */
  viewsOf?: (message: Message.message) => number,
  /** what the feed waits for before it shows the cards being made now (their avatars), while it waits for any */
  loadPromises?: () => Promise<any>[] | undefined,
  /** an expanded post's content: the chat's own bubble (`@components/news/bubbleHost`) */
  bubbles?: NewsBubbles,
  /** the posts read whole by their Show more: a card put away and drawn again shows them so (by key) */
  wholePosts?: Set<string>,
  /** where a card is among the feed's, from 1, and how many there are (-1: more may come), as its cards are not all drawn */
  positionOf?: (key: string) => number | undefined,
  feedSize?: () => number
}>({});

/** A card's place in the feed, for those who hear it: `aria-posinset` of `aria-setsize`. */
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

/** A card's avatar, drawn as the feed shows it: the feed's first page waits for it. */
function NewsCardAvatar(props: Parameters<typeof AvatarNewTsx>[0]) {
  return <AvatarNewTsx {...props} loadPromises={useContext(NewsCardContext).loadPromises?.()} />;
}

// * the matches of the search in a card's text, as the chats' search shows them
const highlightMatches = (container: HTMLElement) => {
  const {query} = useContext(NewsCardContext);
  if(query) {
    useSearchHighlight(container, query);
  }
};

/** What names a post for a screen reader: the start of its text. */
const LABEL_LENGTH = 140;
/**
 * A compact cell runs a post's text on as three lines, so the blocks a post can hold are written as text
 * there: a quote or a code block would take a line of its own out of the three.
 */
const BLOCK_ENTITIES: ReadonlySet<MessageEntity['_']> = new Set([
  'messageEntityBlockquote',
  'messageEntityPre'
]);
/** The expanded picture keeps its own shape, short of the very narrow and the very wide. */
const MEDIA_MIN_RATIO = .3;
const MEDIA_MAX_RATIO = 4;
/** The widest the expanded post's text is: what its media are laid out for. */
const MEDIA_REFERENCE_WIDTH = 594;
/** The tallest an expanded picture is: the chat's (`$attachment-max-height`), as the stylesheet lays it out. */
const MEDIA_MAX_HEIGHT = mediaSizes.sizes.desktop.regular.height;
/** The blurred sides are drawn from the picture's smallest size. */
const BACKDROP_SIZE = 40;
/** The cover over a cell's small picture has fewer dots, as a media grid's has. */
const THUMB_COVER_DOTS = .3;

/** A pointer resting on a post this long is taken for the intent to open it. */
const INTENT_DELAY = 120;

type NewsPostProps = {
  post: NewsPost,
  now: Accessor<number>,
  onOpen: (post: NewsPost) => void,
  /** the post is about to be opened: a pointer rests on it, or presses it */
  onIntent?: (post: NewsPost) => void,
  /** one of the expanded post's pictures, to open in the viewer */
  onOpenMedia?: (post: NewsPost, index: number, element: HTMLElement) => void,
  /** the rest of a long post is shown (Show more) */
  onExpand?: (post: NewsPost) => void,
  /** shown while held (the peek), where nothing of it is pressed: its text whole, no Show more */
  peek?: boolean
};

/** How long a mouse rests on a compact cell before its video plays: one passing over the grid starts none. */
const HOVER_PLAY_DELAY = 300;

/** A mouse resting on a card `delay` long (`rest`), as long as it stays there (`cancel`). A touch has no rest. */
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

/**
 * A mouse resting on a compact cell: its video plays where its first frame stands (`NewsMediaBox`'s `playing`) for as
 * long as it stays. A mouse's only: a touch has no rest before its press, which opens the post.
 */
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

/** What tells the island a post is about to be opened, while there is still time to load its channel. */
function useOpenIntent(props: NewsPostProps) {
  const fire = () => {
    rest.cancel();
    props.onIntent?.(props.post);
  };
  // * a mouse's: a touch that starts on a card may be a scroll, which would load the channel of every card it crossed
  const rest = useMouseRest(INTENT_DELAY, fire);

  return {
    onPointerEnter: rest.onPointerEnter,
    onPointerLeave: rest.cancel,
    onPointerDown: (e: PointerEvent) => e.pointerType === 'mouse' && fire()
  };
}

/** How long ago, as short as the time beside a name in a list: "now", "5m", "4h", "3d". */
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

// * the start of its text; none for a post of a picture alone, which its channel and time name instead
function postLabel(text: string) {
  return text?.slice(0, LABEL_LENGTH) || undefined;
}

/**
 * What a post's card says: its text, or the translation it shows instead, set as `wrapNewsText` sets it — in an
 * element of its own, which a translation coming takes the place of — and glinting while that is on its way.
 */
// * `snippet`: a compact card's, which a search's result starts near its first match (`getNewsSnippet`). `drawn`: whether
// * the card draws the text itself — an expanded post's bubble draws it (`useNewsBubble`)
function usePostText(post: NewsPost, options: Parameters<typeof wrapNewsText>[2], snippet?: boolean, drawn = true) {
  const {translator, query} = useContext(NewsCardContext);
  const translation = translator?.use(post);
  const shown = () => translation?.shown();
  // * a compact card of a post with no words, but what its bubble draws (a poll, a file, a voice message), says what
  // * that is as the chat list does
  const [mediaLabel, setMediaLabel] = createSignal<string>();
  if(snippet && !getNewsPostText(post.message).message && hasNewsBubbleMedia(post.message)) {
    wrapMessageForReply({message: post.message, plain: true}).then(setMediaLabel, noop);
  }

  const source = (): NewsBubbleText => {
    const whole = getNewsShownText(post.message, shown());
    if(!whole.message && mediaLabel()) return {message: mediaLabel(), entities: []};
    return snippet && query?.() ? getNewsSnippet(whole, query()) : whole;
  };

  const element = !drawn ? (): HTMLElement => undefined : createMemo(() => {
    const fragment = wrapNewsText(source(), createMiddleware().get(), options);
    if(!fragment) {
      return;
    }

    const span = document.createElement('span');
    span.append(fragment);
    return span;
  });
  if(drawn) createEffect(() => element()?.classList.toggle('text-loading', !!translation?.loading()));

  // * a translation that comes to the card once it is shown announces itself
  let mounted = false;
  onMount(() => mounted = true);

  return {
    element,
    /** the text shown, with its entities: the post's own, or the translation shown instead */
    source,
    /** what it is named by: the start of its text, a spoiler's words not given away */
    label: () => postLabel(wrapPlainText(source().message || '', source().entities)),
    /** "EN → RU" while the text is shown translated */
    Badge: () => (
      <Show when={shown()}>{(translation) => (
        <NewsTranslatedBadge from={translation().from} to={translation().to} animate={mounted} />
      )}</Show>
    )
  };
}

/** How long a text takes to give way to its translation, or back. */
const TEXT_SWAP_DURATION = 280;

/**
 * The cards' text swaps of a frame of the window the app is in (a Document PiP window draws while the tab under it is
 * hidden): all read, then all written; then the focus that was in a text that went goes to its new one
 */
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

/**
 * The boxes whose text was written in this pass of the swaps, to follow their new heights: read together once all
 * of them are written — one layout for them all — and then animated, before the frame is drawn
 */
let resizedBoxes: {box: HTMLElement, fromHeight: number, isCurrent: () => boolean}[];
function followNewHeight(box: HTMLElement, fromHeight: number, isCurrent: () => boolean) {
  if(!resizedBoxes) {
    resizedBoxes = [];
    queueMicrotask(() => {
      const boxes = resizedBoxes.filter((item) => item.isCurrent());
      resizedBoxes = undefined;
      const heights = boxes.map(({box}) => box.offsetHeight);
      boxes.forEach(({box, fromHeight}, idx) => swapIn(box, fromHeight, false, heights[idx]));
    });
  }

  resizedBoxes.push({box, fromHeight, isCurrent});
}

// * A card's controls of one kind (their first class), in order: of a card or a text drawn anew, the one of the same kind
// * and place takes the focus the old one had (a picture of an album, a link of a text)
const NEWS_CARD_CONTROLS = 'button, [role="button"], a[href]';
export const newsControlsOfKind = (root: Element, kind: string) => {
  return Array.from(root.querySelectorAll<HTMLElement>(NEWS_CARD_CONTROLS)).filter((control) => control.classList[0] === kind);
};
// * one the keyboard can reach: not one a cut hides (inert)
const isNewsControlReachable = (control: HTMLElement) => !!control && !control.closest('[inert]');
/**
 * The focus to `control` where it takes it — not one a cut hides, nor one hidden for now (a spoiler's cover being made)
 * — else to the card's first control that takes it (`getFocusableElements`).
 */
export const focusNewsControl = (card: HTMLElement, control?: HTMLElement) => {
  const takes = (candidate: HTMLElement) => {
    if(!isNewsControlReachable(candidate)) return false;
    candidate.focus({preventScroll: true});
    return candidate.ownerDocument.activeElement === candidate;
  };

  return takes(control) || getFocusableElements(card).some(takes);
};

/**
 * A card's text in its box: as it is at first, then — a translation coming, or going — crossfaded where it stands,
 * the box following the new text's height where that changes (`resizes`: an expanded post's; a compact cell's is three
 * lines always). Out of sight, or with animations off, it changes at once. The cards that change together are read
 * together, then written together, in a frame of the window the app is in (`queueTextSwap`). `grows`: asked as the text
 * changes, the height the new one grows from when it goes on from the one shown (Show more: the cut text and what went
 * with it, which the box holds meanwhile as its least height) — it is in at once, the box growing down to it.
 */
function NewsTextBox(props: {
  ref?: (element: HTMLDivElement) => void,
  class: string,
  element: Accessor<HTMLElement>,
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
    let animate = false, fromHeight: number, restoreFocus: () => void;
    queueTextSwap({
      measure: () => {
        if(swap !== swaps) return;
        animate = liteMode.isAvailable('animations') && box.isConnected && isInSight(box);
        if(animate && props.resizes) fromHeight = growsFrom ?? box.offsetHeight;
      },
      mutate: () => {
        if(swap !== swaps) return;
        const next = untrack(props.element);
        // * with the keyboard layer, a focus in the text that goes goes to the same link of the new one, or to the card
        const active = box.ownerDocument.activeElement as HTMLElement;
        // * (not the box itself: Show more's, which stays as it is)
        const inText = Modes.a11y && !!active && active !== box && box.contains(active);
        // * of no class (a plain link), of the controls of none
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
      // * once every card's text is in: the focus only to a control a folded quote leaves reachable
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

/**
 * "EN → RU": the post is shown translated, from the language and into the language. Its arrow points along the line,
 * so the languages read in the order it is read in; a screen reader hears it said in words. Coming to a card already
 * shown, it pops in (`animate`).
 */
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

/**
 * Whether a post's text may not be copied: the post, or its channel's posts, kept from being forwarded
 * (`canForwardMessage`). Its card says so as a chat's bubble does — `no-forwards`, with whose post it is
 * (`data-peer-id`) — and the copy guard reads that.
 */
function isPostProtected(post: NewsPost) {
  return !canForwardMessage(post.message);
}

type NewsMediaPart = {
  media: MessageMedia,
  message?: Message.message,
  /** the channel it is shown for, where it is not a post's own: an ad's */
  peerId?: PeerId
};

/**
 * What keeps a part's picture covered until it is asked for, as a chat keeps it: a spoiler its channel put on it, or
 * content the account keeps hidden — marked sensitive, the post or its channel. None for a picture shown as it is.
 */
function getMediaConcealment(part: NewsMediaPart, ignored: IgnoredRestrictionReasons) {
  const {message} = part;
  const sensitive = !!message && isMessageOrPeerSensitive(message, ignored);
  const spoiler = !!(part.media as MessageMedia.messageMediaPhoto).pFlags?.spoiler;
  return spoiler || sensitive ? {sensitive} : undefined;
}

/**
 * The cover over a picture its channel hid. Where the box it is in opens the picture (`revealable`) it reveals it — its
 * own control, as a media grid's tile has it, or a plain one in a box that is a button already (`inButton`: hidden
 * again), revealed by the box's press; where a click on it opens the post, nothing reveals it.
 */
function NewsMediaCover(props: {
  media: Photo.photo | Document.document,
  sensitive: boolean,
  revealable: boolean,
  inButton: boolean,
  /** the box's size, which the cover is drawn for */
  width: number,
  height: number,
  /** the video playing under it, which plays once it is revealed, though it joins the page later (once loaded) */
  video?: HTMLVideoElement,
  onReady: (container: HTMLElement) => void
}) {
  const middleware = createMiddleware().get();
  const [cover, setCover] = createSignal<HTMLElement>();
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

/**
 * What a card's media load by themselves: as far as its channel's chat would load them; an ad's (of no chat) as a
 * channel's post's, among which it stands.
 */
function useNewsAutoDownload(part: NewsMediaPart) {
  const [appSettings] = useAppSettings();
  const peerId = part.peerId ?? part.message?.peerId;
  const peer = peerId ? usePeer(peerId) : 'channels';
  // * read where it is asked: as the settings are then, not as they were when the card was made
  return () => useAutoDownloadSettings(peer, appSettings);
}

/**
 * Whether a still video plays under a resting mouse: as it would play by itself in a chat (`canAutoplayDocument`), or,
 * a video streamed, whatever its size: the rest asks for it, and a stream loads only what is played. A GIF only as GIFs
 * play by themselves; none where its channel's chat loads no video by itself (`autoDownload`)
 */
function canPlayOnHover(video: MyDocument, autoDownload: ChatAutoDownloadSettings) {
  return !!autoDownload.video &&
    (canAutoplayDocument(video) || (video.type !== 'gif' && video.supportsStreaming && liteMode.isAvailable('video')));
}

/**
 * What a native GIF (an image, which plays as it is drawn) playing is drawn with: the file itself, not a picture of it —
 * asked for whole, as the box it is in has no size to choose a picture by
 */
function getNativeGifSize(video: MyDocument) {
  return {_: 'photoSize', type: THUMB_TYPE_FULL, w: video.w, h: video.h, size: video.size} as PhotoSize.photoSize;
}

/**
 * A still video playing over its first frame (`NewsMediaBox`'s `playing`): muted and over again, coming in as its own
 * first frame is there. What it loads stops as it goes, not when the element is collected.
 */
function NewsPlayingVideo(props: {
  class: string,
  video: MyDocument,
  message?: Message.message,
  /** what it may load by itself: as far as its channel's chat would */
  autoDownload?: ChatAutoDownloadSettings
}) {
  // * a round one keeps the wrapper's timer, which its player is made with
  let video: HTMLVideoElement;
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
        // * one that does not load (gone meanwhile, a stream cut) leaves the still under it
        result.loadPromise?.catch(noop);
      }}
    />
  );
}

/**
 * A post's or an ad's picture in its box (`class`): a photo, a video — playing, as a chat plays one, or its first frame
 * with its length (`still`) — or the photo of a link's preview, filling the box or whole in the middle of it (`fit`).
 * What its channel hid is covered as a chat covers it, and out of sight until the cover is over it. A box that opens
 * its picture (`onOpen`) is a button, which reveals a covered one first.
 */
function NewsMediaBox(props: {
  part: NewsMediaPart,
  class: string,
  /** the size the picture is chosen for, across */
  photoBox: number,
  /** the box's width to its height */
  ratio: number,
  fit?: boolean,
  still?: boolean,
  /** a still video plays over its first frame meanwhile (`useHoverPlay`), as one in a chat would by itself */
  playing?: boolean,
  style?: JSX.CSSProperties,
  onOpen?: (element: HTMLElement) => void,
  /** what is drawn under the picture */
  children?: JSX.Element
}) {
  const cover = getNewsCover(props.part.media);
  const media = (cover.photo || cover.video) as Photo.photo | Document.document;
  const size = choosePhotoSize(media, props.photoBox, props.photoBox);
  const mediaClass = props.fit ? styles.mediaContain : styles.mediaCover;
  // * followed: sensitive content hidden again covers what is drawn already, and shown again uncovers it
  const ignoredReasons = usePageIgnoredRestrictionReasons();
  const concealment = createMemo(() => getMediaConcealment(props.part, ignoredReasons()), undefined, {
    equals: (a, b) => !!a === !!b && a?.sensitive === b?.sensitive
  });
  const coverWidth = Math.min(props.photoBox, MEDIA_REFERENCE_WIDTH);
  const [covered, setCovered] = createSignal(!untrack(concealment));
  let box: HTMLElement;
  // * a cover coming back, or of another kind, keeps the picture out of sight until it is drawn over it. One going
  // * by itself (shown again in the settings), its reveal not pressed, leaves its box the media's button, as a reveal does
  createEffect(on(concealment, (value) => {
    setCovered(!value);
    if(!value && props.onOpen) makeGridMediaAccessible(box, media);
  }, {defer: true}));
  const {lazyLoadQueue} = useContext(NewsCardContext);
  const autoDownload = useNewsAutoDownload(props.part);

  // * What a video is drawn with, still or playing. A native GIF playing by itself is the file itself (`getNativeGifSize`)
  // * — as GIFs play by themselves, in a box not drawn still. An ad's (no message) has its picture asked for too
  // * (`withPreview`), as a message's is, for what shows before it plays
  const playsNativeGif = !props.still && cover.video?.mime_type === 'image/gif' && canAutoplayDocument(cover.video);
  // * A video playing as a chat plays one — not a round one, whose player would be the chat's, loaded and played by the
  // * app's player wherever the card is; an ad's (of no message: the wrapper would start it whatever it may) only where it
  // * may play by itself. A cover over it is made once its player is there, as a chat makes it: revealed before the video
  // * has loaded, the video plays once it has
  const playsVideo = !!cover.video && !props.still && cover.video.type !== 'round' &&
    (!!props.part.message || canAutoplayDocument(cover.video));
  const [player, setPlayer] = createSignal<{video?: HTMLVideoElement}>();
  const videoProps = () => ({
    class: mediaClass,
    doc: cover.video,
    message: props.part.message,
    boxWidth: 0,
    boxHeight: 0,
    lazyLoadQueue,
    photoSize: playsNativeGif ? getNativeGifSize(cover.video) : size,
    withPreview: !props.part.message,
    withoutPreloader: true,
    autoDownload: autoDownload()
  });

  // * A box that opens its picture is the media's button, as a media grid's tile (`makeGridMediaAccessible`): once its
  // * cover is there, where it has one — the cover's reveal is the control meanwhile, and makes the box one as it goes
  const onCoverReady = () => {
    setCovered(true);
    if(props.onOpen && !box.hasAttribute('role')) {
      makeGridMediaAccessible(box, media);
    }
  };

  // * a still picture in the box: the photo, or a round video's thumbnail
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
    } else {
      // * a picture drawn whole in the middle of its box opens from itself, not from the box around it
      props.onOpen(props.fit && box.querySelector<HTMLElement>(`:scope > .${mediaClass}`) || box);
    }
  };

  return (
    <div
      ref={(element) => {
        box = element;
        props.onOpen && !untrack(concealment) && makeGridMediaAccessible(element, media);
      }}
      class={classNames(props.class, props.onOpen && styles.postMediaOpen, !covered() && 'is-spoiler-pending')}
      style={props.style}
      onClick={props.onOpen && onClick}
    >
      {props.children}
      <Show when={cover.video} fallback={still(cover.photo)}>
        <Show
          when={playsVideo}
          fallback={
            <>
              {/* with its length, as a message's. A round one's is its thumbnail: the wrapper makes a round one's player at
                once, which loads it */}
              <Show when={cover.video.type !== 'round'} fallback={still(cover.video)}>
                <VideoTsx {...videoProps()} onlyPreview noPlayButton />
              </Show>
              {/* not a round one: its player is the chat's, the app's one */}
              <Show when={props.playing && !concealment() && cover.video.type !== 'round' && canPlayOnHover(cover.video, autoDownload())}>
                <NewsPlayingVideo class={mediaClass} video={cover.video} message={props.part.message} autoDownload={autoDownload()} />
              </Show>
            </>
          }
        >
          <VideoTsx
            {...videoProps()}
            group={NEWS_ANIMATION_GROUP}
            canAutoplay={canAutoplayDocument(cover.video)}
            noAutoplayAttribute={!!concealment()}
            // * the box, or an ad's card, is the control: the play button in it only shows what a press does
            playMarkOnly
            onResult={(result) => setPlayer({video: result.video instanceof HTMLVideoElement ? result.video : undefined})}
          />
        </Show>
      </Show>
      {/* keyed: a cover of another kind (sensitive or a spoiler) is drawn anew, and says when it is there */}
      <Show when={(!playsVideo || player()) && concealment()} keyed>{(shown) => (
        // * drawn for the box as it is shown — no wider than the text, no taller than the media are — not for the
        // * picture's size: the cover's canvas is as large, at the screen's density
        <NewsMediaCover
          media={media}
          sensitive={shown.sensitive}
          revealable={!!props.onOpen}
          inButton={box.hasAttribute('role')}
          width={coverWidth}
          height={Math.min(MEDIA_MAX_HEIGHT, coverWidth / props.ratio)}
          video={player()?.video}
          onReady={onCoverReady}
        />
      )}</Show>
    </div>
  );
}

/**
 * What an expanded post or ad shows of its media, as a chat would: one picture in its own shape, as wide as the
 * text and as tall as a chat lets media be at most, its sides filled with itself blurred where it is narrower;
 * an album as its chat lays it out, in that shape as wide as the text, and no taller than the media are. `onOpen` opens
 * the one clicked in the viewer.
 */
function NewsPostMedia(props: {parts: NewsMediaPart[], onOpen?: (index: number, element: HTMLElement) => void}) {
  const parts = props.parts.slice(0, MESSAGES_ALBUM_MAX_SIZE);
  const open = (index: number) => props.onOpen && ((element: HTMLElement) => props.onOpen(index, element));

  if(parts.length === 1) {
    const media = getNewsMedia(parts[0].media);
    const ratio = getMediaRatio(parts[0].media);
    // * The blurred sides are drawn only where there can be sides: a picture narrower than the widest text at the
    // * tallest the media are. A wider one fills its box, and a blur no one sees is still painted. They load as the
    // * picture does, as it comes near the feed's screen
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

  // * laid out as its chat lays it out, at the chat's size, and drawn at the text's width in that shape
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
          onOpen={open(index())}
        />
      )}</For>
    </div>
  );
}

/** The photo or the video a part shows. */
function getNewsMedia(media: MessageMedia) {
  const cover = getNewsCover(media);
  return (cover.photo || cover.video) as Photo.photo | Document.document;
}

/** The width-to-height of what the expanded post shows, from the media's own size, kept within reason. */
function getMediaRatio(media: MessageMedia) {
  const cover = getNewsCover(media);
  let width: number, height: number;
  if(cover.video) {
    width = cover.video.w;
    height = cover.video.h;
  } else {
    const sizes = cover.photo.sizes.filter((size) => size._ === 'photoSize' || size._ === 'photoSizeProgressive');
    const largest = sizes[sizes.length - 1] as {w: number, h: number};
    width = largest?.w;
    height = largest?.h;
  }

  return clamp(width && height ? width / height : 16 / 9, MEDIA_MIN_RATIO, MEDIA_MAX_RATIO);
}

/**
 * A post's or an ad's text. In a compact cell plain, as iOS has it — a bold first line would stand out as a headline
 * the post does not have — and run on, its blocks written as text; expanded as its channel shows it, with its links
 * where they are followed (`links`).
 */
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

/**
 * A post in the compact grid, as the iOS client lays it out: the channel and how long ago above, three lines
 * of the post's text beside its picture. Every cell is of one height — the text always takes its three
 * lines — so the rows line up whatever the posts hold.
 */
export function NewsCompactCell(props: NewsPostProps) {
  const message = props.post.message;
  const peerId = message.peerId;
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
      {/* the whole cell opens the post: one control under its content, which holds none of its own */}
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
      <Show when={props.post.media}>
        <NewsCellThumb part={{media: props.post.media.media, message: props.post.media}} playing={hover.playing()} />
      </Show>
    </article>
  );
}

/** A compact cell's picture beside its text, square and still: a post's video plays meanwhile under a resting mouse. */
function NewsCellThumb(props: {part: NewsMediaPart, playing?: boolean}) {
  return <NewsMediaBox part={props.part} class={styles.thumb} photoBox={96} ratio={1} still playing={props.playing} />;
}

/** How long a card waits for its post's bubble before it shows the post's text instead (`useNewsBubble`). */
const BUBBLE_LATE = 1000;
/** What a folded quote of a post's bubble can hold that the keyboard reaches: links and controls. */
const FOLDABLE_CONTROLS = 'a, button, input, select, summary, textarea, [role="button"], [role="checkbox"]';
/** How long a bubble taking another's place waits for its custom emoji and pictures, the one shown staying meanwhile. */
const BUBBLE_REPLACE_WAIT = 300;

/**
 * A post's bubble of the chat, as the feed shows it (`NewsBubbles`): the one drawn ahead for it, or one drawn for it now;
 * of the text shown (a translation), and drawn anew as that changes. The search's matches are painted in it. It goes
 * with the card, or as another takes its place. `missing`: none was drawn (the chat could not draw the message), or none
 * yet by a while — the card shows the post's text instead, till one is.
 */
function useNewsBubble(post: Accessor<NewsPost>, text: Accessor<NewsBubbleText>, part: Accessor<NewsBubblePart | undefined>) {
  const {bubbles, query, loadPromises} = useContext(NewsCardContext);
  const [bubble, setBubble] = createSignal<NewsBubble>();
  const [missing, setMissing] = createSignal(false);
  // * the one shown stays as it is till another takes its place (Show more: the rest of the text, a translation), and
  // * goes once its box has swapped it out (`NewsTextBox`) — let go of before, it was left empty meanwhile
  let shown: NewsBubble;
  const replace = (next: NewsBubble) => {
    const previous = shown;
    shown = next;
    setBubble(next);
    if(previous && previous !== next) window.setTimeout(() => previous.destroy(), TEXT_SWAP_DURATION);
  };
  onCleanup(() => shown?.destroy());
  createEffect(() => {
    const which = part();
    setMissing(false);
    if(!which || !bubbles) {
      replace(undefined);
      return;
    }

    let alive = true;
    const show = (drawn: NewsBubble) => {
      if(!alive) {
        drawn?.destroy();
        return;
      }

      replace(drawn);
      setMissing(!drawn);
      // * what the bubble waits for is waited for as it is shown, as a chat waits for a bubble's as it goes in: a widget
      // * in it starts only then
      if(drawn) Promise.all(drawn.promises).catch(noop);
    };
    // * one in place of another (Show more, a translation) comes with its custom emoji and pictures in, a while at most:
    // * the one shown stays meanwhile, rather than the new one coming in without them and they blinking in after
    const showReady = (drawn: NewsBubble) => {
      if(!shown || !drawn?.promises.length) {
        show(drawn);
        return;
      }

      withTimeout(Promise.all(drawn.promises).catch(noop), BUBBLE_REPLACE_WAIT).then(() => show(drawn));
    };
    const taken = bubbles.take(post(), text(), which);
    if(taken instanceof Promise) {
      // * the feed's first page waits for it, with the cards' avatars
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

/**
 * A post in the expanded feed, as a channel shows it and as the iOS client draws it: the channel's picture beside it,
 * its name in its colour with the views and the time across from it, then the post as its channel's bubble draws it
 * (its text, link preview, poll, file, voice message, buttons, reply and forward — `NewsBubbles`), and its photos and
 * videos under it in their own shape. A long post shows its start and "Show more" — under its text, a link preview
 * coming after it. The line with the name opens the post in its channel, and so does a click anywhere in it that is
 * not on something of the bubble's own.
 */
export function NewsExpandedPost(props: NewsPostProps) {
  const message = props.post.message;
  const peerId = message.peerId;
  const {viewsOf, wholePosts} = useContext(NewsCardContext);
  const views = () => viewsOf ? viewsOf(message) : message.views;
  const time = useShortTime(message.date, props.now);
  const text = usePostText(props.post, {links: true}, false, false);
  const label = text.label;
  const titleId = createUniqueId(), actionId = createUniqueId();
  // * the peek's is not of the feed
  const position = props.peek ? {} : useFeedPosition(() => props.post.key);

  const [showAll, setShowAll] = createSignal(!!wholePosts?.has(props.post.key));
  const parts = createMemo(() => getNewsBubbleParts(props.post, text.source(), showAll() || !!props.peek));
  const isCut = () => parts()[0] === 'cut';
  // * a post cut short has its whole bubble drawn as it is about to be pressed — a mouse resting on it, a press of Show
  // * more — so Show more shows it at once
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
  // * the post's text where its bubble is not drawn (`useNewsBubble`'s `missing`): what is above Show more, or all of it
  const fallback = createMemo(() => {
    if(!head.missing()) return;
    const fragment = wrapNewsText(isCut() ? cutNewsText(text.source()) : text.source(), createMiddleware().get(), {links: true});
    if(!fragment) return;
    const div = document.createElement('div');
    div.classList.add(styles.postText);
    div.append(fragment);
    return div;
  });
  const headElement = () => head.element() ?? fallback();
  const gallery = createMemo(() => getNewsGallery(props.post));
  // * with the keyboard layer, the links and the controls a folded quote's fold cuts — the nearest's or one's further
  // * out — are reached once it is unfolded, and so is the button of a quote in it that the fold cuts (its own fold leaves
  // * it, at its foot) — inert till then, out of the keyboard's way and the screen reader's (a press on one goes to what
  // * is under it: the quote, which unfolds). Of the bubble drawn now, translated or not; only what was made inert here is
  // * given back
  createEffect(() => {
    const element = head.element();
    if(!Modes.a11y || !element) return;
    const madeInert = new Set<HTMLElement>();
    const update = () => {
      const controls = Array.from(element.querySelectorAll<HTMLElement>(FOLDABLE_CONTROLS));
      const cuts = controls.map((control) => isCutByFoldedQuote(control));
      controls.forEach((control, idx) => {
        if(cuts[idx] && !control.inert) {
          control.inert = true;
          madeInert.add(control);
        } else if(!cuts[idx] && madeInert.delete(control)) {
          control.inert = false;
        }
      });
    };
    update();
    const cancelFrame = requestAppWindowFrame(update);
    const observer = new MutationObserver(update);
    observer.observe(element, {attributes: true, attributeFilter: ['class'], subtree: true});
    // * and as a quote has folded: its class changes as it starts to, and what it cuts is known as it ends
    const onFolded = (e: TransitionEvent) => (e.target as Element).classList?.contains('quote-like-collapsable') && update();
    element.addEventListener('transitionend', onFolded);
    onCleanup(() => {
      cancelFrame();
      observer.disconnect();
      element.removeEventListener('transitionend', onFolded);
    });
  });

  // * a folded quote folds and unfolds by a press in it, as in a chat: before a link in it takes the press (a link the
  // * fold cuts unfolds it first), and before the bubble takes it, on the event that does (a touch screen's press:
  // * `mousedown`) — the press folds or unfolds it once
  const onQuotePress = (e: MouseEvent) => {
    if(props.peek) return;
    const target = e.target as HTMLElement;
    // * a spoiler still hidden is revealed by the press first, as in a caption
    if(target.closest('.spoiler') && isUnderHiddenSpoiler(target)) return;
    const quote = target.closest<HTMLElement>('.quote-like-collapsable');
    quote && onQuoteClick(e, quote);
  };

  const onClick = (e: MouseEvent) => {
    // * a peek's press is the peek's, which opens the post where its press does (a long press's, with its menu)
    if(e.defaultPrevented || props.peek) {
      return;
    }

    // * a link, a spoiler or a button of the post's own is its own, and so is what its bubble acts on: a link
    // * preview, a reply, a forward's source, a file, a voice message, a poll, a round video
    if((e.target as HTMLElement).closest(NEWS_BUBBLE_OWN)) {
      return;
    }

    // * a drag that selected text of it ends there, not in the channel
    const card = e.currentTarget as HTMLElement, selection = card.ownerDocument.getSelection();
    if(selection && !selection.isCollapsed && card.contains(selection.anchorNode)) {
      return;
    }

    // * a post cut short shows its rest first, as on iOS
    if(isCut()) {
      showRest();
      return;
    }

    props.onOpen(props.post);
  };

  let article: HTMLElement, headBox: HTMLElement, restBox: HTMLElement, growing: number;
  const showRest = () => {
    // * the room the cut text, Show more and a link's preview after it took stays as they go, till the whole text is in:
    // * the post grows from there, nothing of it shrinking first. Read once, as it is pressed
    const button = article.querySelector<HTMLElement>(`.${styles.showMore}`);
    const last = restBox?.isConnected ? restBox : button;
    if(headBox && last) {
      growing = last.offsetTop + last.offsetHeight - headBox.offsetTop;
      headBox.style.minHeight = growing + 'px';
    }

    setShowAll(true);
    wholePosts?.add(props.post.key);
    props.onExpand?.(props.post);
  };
  // * the whole text coming for what was cut short of it, once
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
      class={classNames(styles.post, isPostProtected(props.post) && 'no-forwards')}
      data-news-key={props.post.key}
      // * cut short at Show more: read as such (the feed's read metrics)
      data-news-cut={isCut() ? '' : undefined}
      data-peer-id={peerId}
      aria-label={label()}
      aria-labelledby={label() ? undefined : titleId}
      onClick={onClick}
      {...intent}
    >
      <NewsCardAvatar class={styles.postAvatar} peerId={peerId} size={42} />
      <div class={styles.postBody}>
        {/* named by what it does and the channel it opens */}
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
            <Show when={views()}>
              <span class={styles.views}>
                <IconTsx icon="channelviews_filled" class={styles.viewsIcon} />
                {formatNumber(views(), 1)}
              </span>
            </Show>
            <span class={styles.time} dir="auto">{time()}</span>
            <IconTsx icon="next" class={styles.postChevron} />
          </span>
        </A11yButton>
        {/* its spoilers are revealed by a click, as a message's are */}
        <NewsTextBox
          ref={(element) => headBox = element}
          class={classNames(styles.postBubble, 'spoilers-container')}
          element={headElement}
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
              // * the button goes: the keyboard goes on from the post it showed
              if(Modes.a11y) {
                const box = article.querySelector<HTMLElement>(`.${styles.postBubble}`);
                box.setAttribute('tabindex', '-1');
                box.focus({preventScroll: true});
              }
            }}
          >
            {i18n('News.ShowMore')}
          </A11yButton>
        </Show>
        <Show when={parts()[1]}>
          <NewsTextBox
            ref={(element) => restBox = element}
            class={classNames(styles.postBubble, 'spoilers-container')}
            element={rest.element}
            resizes
          />
        </Show>
        <Show when={gallery().length}>
          <NewsPostMedia
            parts={gallery().map((message) => ({media: message.media, message}))}
            onOpen={props.onOpenMedia && ((index, element) => props.peek || props.onOpenMedia(props.post, index, element))}
          />
        </Show>
      </div>
    </article>
  );
}

/**
 * What of an expanded post's bubble is its own to act on: not a press that opens the post. A custom emoji of the bubble
 * opens its set, as in a chat (not one of the text drawn in its place); a quote that folds is folded and unfolded by a
 * press (`onQuotePress`: on a touch screen the click comes after the press that did it)
 */
const NEWS_BUBBLE_OWN = 'a, button, .spoiler, [role="button"], .reply, .webpage, .document-container, .audio, ' +
  'audio-element, .poll, poll-element, .reply-markup, .media-round, .attachment, .peer-title, .name, .factcheck, ' +
  '.media-spoiler-container, .bubble [data-sticker-emoji], .quote-like-collapsable.is-truncated, ' +
  '.quote-like-collapsable.is-expanded';

// * an ad seen is the feed's to tell (`NEWS_AD_SHOWN_RATIO`): what is in sight there is what its header leaves
type NewsAdProps = {
  item: NewsAd,
  /** the ad's own link: reported and followed */
  /** `media`: its picture was what was pressed */
  onOpen: (ad: SponsoredMessage.sponsoredMessage, media?: boolean) => void,
  /** what can be done with the ad, from its "Ad" chip (`getNewsAdButtons`), and whether its menu may open now */
  menu: {
    buttons: (ad: SponsoredMessage.sponsoredMessage) => ButtonMenuItemOptionsVerifiable[],
    canOpen: () => boolean
  }
};

/**
 * The sponsor's picture, drawn as a photo of no peer is drawn as an avatar (`wrapPhotoToAvatar`), or the first letters of
 * its name in its colour.
 */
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
  // * the feed's first page waits for it, as for the posts' avatars
  const promise = wrapPhotoToAvatar(avatar, photo, props.size);
  useContext(NewsCardContext).loadPromises?.()?.push(promise);
  return avatar.element;
}

/**
 * "Ad ⋮": what tells an ad from a post, and opens what can be done with it under it — the chip the search's sponsored
 * results have. A press on it is its own, not the card's.
 */
function NewsAdBadge(props: {ad: SponsoredMessage.sponsoredMessage, menu: NewsAdProps['menu']}) {
  const listenerSetter = createListenerSetter();
  // * once its classes are set: the toggle's own go on them. Under it, at its end — over it where there is no room under
  // * it, a card at the window's foot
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

/** What an ad's card is in either view: the ad, whether it has a picture, and its article's own attributes. */
function useAdCard(props: NewsAdProps) {
  const ad = props.item.ad;
  return {
    ad,
    hasMedia: !!ad.media && isNewsCoverMedia(ad.media),
    article: {
      'data-news-key': props.item.key,
      'aria-label': ad.title
    }
  };
}

/** An ad in the compact grid: a cell as a post's, with the sponsor for the channel and "Ad" for the time. */
export function NewsCompactAd(props: NewsAdProps) {
  const {ad, hasMedia, article} = useAdCard(props);
  return (
    <article {...article} {...useFeedPosition(() => props.item.key)} class={classNames(styles.cell, !hasMedia && styles.cellNoThumb)}>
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
      <Show when={hasMedia}>
        <NewsCellThumb part={{media: ad.media, peerId: props.item.peerId}} />
      </Show>
    </article>
  );
}

/** An ad in the expanded feed: a post as its sponsor would post it, opening the ad's link wherever it is clicked. */
export function NewsExpandedAd(props: NewsAdProps) {
  const {ad, hasMedia, article} = useAdCard(props);
  return (
    <article
      {...article}
      {...useFeedPosition(() => props.item.key)}
      class={styles.post}
      // * not a press of its "Ad" chip's: on a touch screen its menu opens on the press, and the click comes after it
      onClick={(e) => (e.target as HTMLElement).closest(`.${styles.adBadge}`) || props.onOpen(ad)}
    >
      <NewsAdAvatar class={styles.postAvatar} ad={ad} size={42} />
      <div class={styles.postBody}>
        {/* the sponsor's line opens the ad, as a post's opens the post: the control the keyboard has for it */}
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
        {/* its picture opens it too, and tells the server so, as the iOS client's does */}
        <Show when={hasMedia}>
          <NewsPostMedia parts={[{media: ad.media, peerId: props.item.peerId}]} onOpen={() => props.onOpen(ad, true)} />
        </Show>
      </div>
    </article>
  );
}
