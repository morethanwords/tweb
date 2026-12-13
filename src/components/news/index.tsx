import {createStore, reconcile} from 'solid-js/store';
import {batch, children as resolveChildren, createComputed, createEffect, createMemo, createSignal, createUniqueId, For, JSX, mapArray, on, onCleanup, onMount, Show, untrack} from 'solid-js';
import LazyLoadQueue from '@components/lazyLoadQueue';
import {insert} from 'solid-js/web';
import mountAfter from '@components/mountAfter';
import type {Chat, Message, SponsoredMessage} from '@layer';
import apiManagerProxy from '@lib/apiManagerProxy';
import {FullMid, makeFullMid} from '@appManagers/utils/messages/fullMid';
import createMiddleware from '@helpers/solid/createMiddleware';
import pause from '@helpers/schedulers/pause';
import withTimeout from '@helpers/schedulers/withTimeout';
import debounce from '@helpers/schedulers/debounce';
import getLayoutScale from '@helpers/dom/getLayoutScale';
import ButtonMenuToggle from '@components/buttonMenuToggle';
import matchTelegramUrlHost, {matchUrlHost} from '@lib/richTextProcessor/matchTelegramUrlHost';
import {toastNew} from '@components/toast';
import toastError from '@components/toastError';
import NewsInterests from '@components/news/interests';
import {createNewsMenu, getNewsAdButtons} from '@components/news/menu';
import Modes from '@config/modes';
import tabId from '@config/tabId';
import classNames from '@helpers/string/classNames';
import tsNow from '@helpers/tsNow';
import liteMode from '@helpers/liteMode';
import findUpAsChild from '@helpers/dom/findUpAsChild';
import whichChild from '@helpers/dom/whichChild';
import {subscribeOn} from '@helpers/solid/subscribeOn';
import {createCurrentTime} from '@helpers/solid/createCurrentTime';
import I18n, {i18n, LangPackKey} from '@lib/langPack';
import {useHotReloadGuard} from '@lib/solidjs/hotReloadGuard';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import useAnimationGroupActive from '@hooks/useAnimationGroupActive';
import appNavigationController, {NavigationItem} from '@components/appNavigationController';
import mediaSizes, {useMediaSizes} from '@helpers/mediaSizes';
import fastSmoothScroll, {fastSmoothScrollToStart} from '@helpers/fastSmoothScroll';
import {cancelAnimationByKey} from '@helpers/animation';
import isTargetAnInput from '@helpers/dom/isTargetAnInput';
import handleTabSwipe from '@helpers/dom/handleTabSwipe';
import cancelEvent from '@helpers/dom/cancelEvent';
import cancelClickOrNextIfNotClick from '@helpers/dom/cancelClickOrNextIfNotClick';
import {CLICK_EVENT_NAME, isKeyboardClick} from '@helpers/dom/clickEvent';
import {PEEK_HOLD_DELAY} from '@components/mediaPeek/press';
import contextMenuController from '@helpers/contextMenuController';
import {APP_TABS, LEFT_COLUMN_ACTIVE_CLASSNAME} from '@lib/appColumns';
import Button from '@components/buttonTsx';
import A11yButton from '@components/a11yButton';
import Scrollable, {ScrollableContextValue} from '@components/scrollable2';
import ScrollSaver from '@helpers/scrollSaver';
import {setMediaSourceViewport} from '@components/mediaViewer/clipPath';
import getOffsetTopIn from '@helpers/dom/getOffsetTopIn';
import Tabs from '@components/tabs';
import {selectTarget} from '@components/horizontalMenu';
import {fastRaf} from '@helpers/schedulers';
import ReadMetricsTracker, {createReadMetricsActivity, ReadMetricEntry} from '@helpers/readMetricsTracker';
import NewsBubbleHost, {getBubbleOpenTarget, getNewsBubbleParts, getNewsGallery, NewsBubbles, NewsBubbleText} from '@components/news/bubbleHost';
import {getNewsShownText} from '@components/news/postText';
import {observeResize} from '@components/resizeObserver';
import InputSearch from '@components/inputSearch';
import NewsSkeleton from '@components/news/skeleton';
import {IconTsx} from '@components/iconTsx';
import {focusNewsControl, NEWS_ANIMATION_GROUP, NewsCompactAd, NewsCompactCell, NewsExpandedAd, NewsExpandedPost, NewsCardContext, newsControlsOfKind} from '@components/news/newsCard';
import {createNewsFeed, getNewsAdKey, getNewsCover, getNewsPostKey, getNewsWholeRows, isNewsAd, NEWS_AD_SHOWN_RATIO, NewsAdAnchor, NewsFeed, NewsItem, NewsPost, NewsTab, placeNewsAds} from '@components/news/feed';
import {channelArrive, fadeInNews, fadeIsland, fadeAway, fadeOutSkeleton, moveSkeleton, standSkeleton, tintFresh, NEWS_IN_COUNT, NewsZoomDirection, peekIn, peekOut, slideArrive, slideAway, swapIn, switchPeek, zoomArrive, zoomAway} from '@components/news/motion';
import NewsDismissedPost, {NewsDismissal} from '@components/news/dismissed';
import {isNewsOpen, newsHoldsColumn, newsOpening, setNewsCovered, setNewsHoldsColumn, setNewsOpen, setNewsOpening, setNewsPosts} from '@components/news/openState';
import {getNewsLinkTarget} from '@components/news/linkTarget';
import isNewsChannelRestricted, {isNewsSensitiveBlocked} from '@components/news/restriction';
import {usePageIgnoredRestrictionReasons} from '@stores/contentSettings';
import {isCutByFoldedQuote} from '@helpers/dom/onQuoteClick';
import isInSight from '@helpers/dom/isInSight';
import {isUnderHiddenSpoiler} from '@helpers/dom/linkPress';
import watchListEnd from '@helpers/solid/watchListEnd';
import {createNewsTranslator} from '@components/news/translation';
import NewsTranslationPrompt from '@components/news/translationPrompt';
import showTooltip from '@components/tooltip';
import {useAppSettings} from '@stores/appSettings';
import {isNewsAvailable} from '@components/news/access';
import {appState, setAppState} from '@stores/appState';
import type {NewsFeedEvent} from '@appManagers/appNewsManager';
import IS_TOUCH_SUPPORTED from '@environment/touchSupport';
import {bindActiveWindowListener, createAppWindowFrameScheduler, doubleAppWindowFrame, getAppWindow, onAppWindowChange, requestAppWindowFrame} from '@helpers/appWindow';
import createAppWindowIntersectionObserver from '@helpers/dom/createAppWindowIntersectionObserver';
import useIsOverlayActive from '@hooks/useIsOverlayActive';
import useIsAppDocumentVisible from '@hooks/useIsAppDocumentVisible';
import {getHeavyAnimationPromise} from '@hooks/useHeavyAnimationCheck';
import {getManagersSession, isSessionLeaving} from '@lib/accounts/getCurrentAccount';
import bindManagersToAccount from '@lib/accounts/bindManagersToAccount';
import setNewsHiddenChannels from '@components/news/hiddenChannels';
import cancelSelection from '@helpers/dom/cancelSelection';
import swallowNextClick from '@helpers/dom/swallowNextClick';
import noop from '@helpers/noop';
import {hasMediaSpoiler} from '@components/wrappers/mediaSpoiler';
import pickNewsLanguage from '@components/news/pickLanguage';
import openMediaViewerAt from '@components/mediaViewer/openAt';
import styles from '@components/news/news.module.scss';

/**
 * News: channel posts laid out as a news site, on an island beside the chat list. It opens from the
 * newspaper beside the chat list's search (`headerToggle.ts`) and from the main menu, and takes the whole empty chat
 * column, in a place of its own there (`mountNewsColumn`). Two feeds, as
 * tabs beside the search: **For you** — the latest posts of the channels Telegram recommends — and
 * **Added** — those of the channels joined. As in the iOS client, compact is a grid of cells of one height
 * (the picture beside three lines of text), expanded a feed of whole posts as their channel shows them. A
 * post opens its channel at it; closing the chat comes back here. Escape, Back or the cross closes it.
 */

const TABS: {tab: NewsTab, key: LangPackKey}[] = [
  {tab: 'forYou', key: 'News.ForYou'},
  {tab: 'added', key: 'News.Added'}
];
const tabIndex = (tab: NewsTab) => TABS.findIndex((item) => item.tab === tab);

export {isNewsOpen, setNewsOpen, newsHoldsColumn};

/** The refresh arrow turns at least this long, so a feed back at once still shows it was asked. */
const REFRESH_MIN_SPIN = 600;
/** One turn of the refresh arrow (`.refreshIconSpinning`). */
const REFRESH_TURN = 800;
/** How long a chat opened from a post may take to be drawn before it is let be seen as it is. */
const OPEN_TIMEOUT = 4e3;
/** Pages in a row that showed nothing read by themselves, before the feed waits for a press. */
const IDLE_PAGES_MAX = 3;
/** How long a drawn chat is waited for to have the pictures it shows in full, before it comes all the same. */
const MEDIA_WAIT = 200;

/**
 * Resolves once the pictures in sight in a chat have their full images in, rather than their blurred stand-ins,
 * or once `timeout` has passed. Read every frame of the app's window while it waits: once, as a chat opened from a post
 * comes.
 */
function waitForChatMedia(container: HTMLElement, timeout: number) {
  return new Promise<void>((resolve) => {
    let cancelFrame: () => void;
    // * not by the frames: a window behind another (the tab under a Picture-in-Picture one) may draw none
    const timer = setTimeout(() => {
      cancelFrame?.();
      resolve();
    }, timeout);
    const check = () => {
      const height = container.ownerDocument.defaultView.innerHeight;
      const pending = Array.from(container.querySelectorAll<HTMLElement>('.bubble .media-container')).some((media) => {
        const rect = media.getBoundingClientRect();
        if(rect.bottom < 0 || rect.top > height) {
          return false;
        }

        const full = media.querySelector<HTMLImageElement | HTMLVideoElement>('img.media-photo:not(.thumbnail), video');
        return !full || (full instanceof HTMLImageElement && !full.complete);
      });

      if(!pending) {
        clearTimeout(timer);
        resolve();
      } else {
        cancelFrame = requestAppWindowFrame(check);
      }
    };

    check();
  });
}
/** How many more pages are loaded to find the post a news widget opened News at. */
const FOCUS_PAGES = 3;
/** For you is refreshed as News is opened once this long has passed since it last was: every refresh is a batch of its own. */
const FOR_YOU_OPEN_REFRESH = 10 * 60e3;
/** The longest a peek waits for its post's bubbles past the hold, and a move onto another post for that one's. */
const PEEK_DRAW_WAIT = 300;
/** About how tall a row of the silhouettes is: a compact cell with the gap under it, an expanded post. */
const SKELETON_CELL_HEIGHT = 115;
const SKELETON_POST_HEIGHT = 330;
/** The longest the first page waits for its cards' avatars, as the chat list waits for its rows. */
const FIRST_PAGE_WAIT = 1000;
/** How long the place kept over posts come above it is held after, while they finish growing, unless the feed is touched. */
const SCROLL_ANCHOR_HOLD = 3000;
/**
 * The cards put away (`putAwayFar`), as the chat slices its history: so long after the feed last moved, those this many
 * screens from sight; they are drawn again as they come within `BRING_BACK_SCREENS` of it.
 */
const PUT_AWAY_AFTER = 3000;
const PUT_AWAY_SCREENS = 2;
const BRING_BACK_SCREENS = 1;
/** How long the switch to the expanded view waits for the posts' bubbles past the feed's going. */
const BUBBLES_WAIT = 400;
/** How many posts' bubbles are drawn ahead in one go. */
const BUBBLES_AT_ONCE = 10;
/**
 * How many posts above the one kept in sight the switch to the expanded view draws first, with those under it: it is put
 * as low as the middle of the screen, and short posts above it fill that half.
 */
const BUBBLES_ABOVE = 4;
/**
 * After more is said of a post said not to be of interest, as the iOS client times it: when the channel's other posts
 * in sight start fading out, one a step after another, and when the confirmation goes — at least so long after, or a
 * while after the last of them.
 */
/** The pages a link opens as Instant View, which the iOS client tells of as such (`open_iv`). */
const INSTANT_VIEW_HOSTS = ['telegra.ph', 'te.legra.ph'];
/** How long a timed action waits for something to come over News before it is sent untimed, as the iOS client waits. */
const TIMED_COVER_WAIT = 2000;
const FEEDBACK_OTHERS_DELAY = 450;
const FEEDBACK_OTHERS_STEP = 120;
const FEEDBACK_LEAVE_AFTER = 600;
const FEEDBACK_LEAVE_MIN = 1700;
/** How far a pinch goes (the wheel's delta with Ctrl) before it switches the view, and the pause that ends one. */
const PINCH_STEP = 40;
const PINCH_END = 300;
/** A press that moves this far before its peek shows (`PEEK_HOLD_DELAY`, the media peek's) is something else. */
const PEEK_MOVE_TOLERANCE = 6;
/** How many of the feed's posts are in other languages before it asks whether to translate them. */
const TRANSLATION_ASK_POSTS = 2;


/**
 * The icon font's `expand`, arrow by arrow, turned to the diagonal from the bottom left to the top right as the
 * iOS client has it: pointing out while the feed is compact (it expands), pointing in while it is expanded (it
 * collapses). Each arrow turns half a turn about its own middle, which lands it on the font's `collapse`; the
 * outlines are the font's, so its weight is every other icon's.
 */
// * The view button's arrows, ↙ and ↗, in the font's 1.66 line: 16 over all rather than the 24's corners, as large as
// * the header's other glyphs read
const ARROWS = ['M10.25 19.25h-5.5v-5.5M4.75 19.25l5.5-5.5', 'M13.75 4.75h5.5v5.5M19.25 4.75l-5.5 5.5'];
// * each arrow's way to the icon's middle, from its own (7.5, 16.5 and 16.5, 7.5)
const ARROW_TO_MIDDLE: [number, number][] = [[4.5, -4.5], [-4.5, 4.5]];

function ExpandIcon(props: {collapse: boolean}) {
  const arrows: SVGPathElement[] = [];

  // * The view changing: the arrows dive to the middle, shrinking and fading, turn about there and come back out the
  // * other way round. Movement, so with the full animations only; the reduced ones fade them out and back in turned,
  // * where they stand; with none they turn at once (the stylesheet's rest)
  createEffect(on(() => props.collapse, (collapse) => {
    const from = collapse ? 0 : 180, to = collapse ? 180 : 0;
    arrows.forEach((arrow, i) => {
      arrow.getAnimations().forEach((animation) => animation.cancel());
      if(liteMode.isAvailable('motion')) {
        const [dx, dy] = ARROW_TO_MIDDLE[i];
        const middle = `translate(${dx * .75}px, ${dy * .75}px)`;
        arrow.animate([
          {transform: `translate(0, 0) rotate(${from}deg) scale(1)`, opacity: 1, easing: 'cubic-bezier(.5, 0, .9, .5)'},
          {transform: `${middle} rotate(${from}deg) scale(.35)`, opacity: .2, offset: .48},
          {transform: `${middle} rotate(${to}deg) scale(.35)`, opacity: .2, offset: .52, easing: 'cubic-bezier(.1, .5, .3, 1)'},
          {transform: `translate(0, 0) rotate(${to}deg) scale(1)`, opacity: 1}
        ], {duration: 300});
      } else if(liteMode.isAvailable('animations')) {
        arrow.animate([
          {transform: `rotate(${from}deg)`, opacity: 1},
          {transform: `rotate(${from}deg)`, opacity: 0, offset: .5},
          {transform: `rotate(${to}deg)`, opacity: 0, offset: .5},
          {transform: `rotate(${to}deg)`, opacity: 1}
        ], {duration: 200});
      }
    });
  }, {defer: true}));

  return (
    <svg
      class={classNames(styles.modeIcon, props.collapse && styles.modeIconCollapse)}
      viewBox="0 0 24 24"
      aria-hidden="true"
    >
      <g fill="none" stroke="currentColor" stroke-width="1.66" stroke-linecap="round" stroke-linejoin="round">
        <For each={ARROWS}>{(d, i) => (
          <path ref={(element) => arrows[i()] = element} class={styles.modeArrow} d={d} />
        )}</For>
      </g>
    </svg>
  );
}

/** The tabs as the chat list's folders have them: the same row, sizes and sliding plate. */
// * a tab, by the feed's panel it controls (`panel`), which it labels while it is the one chosen
const newsTabId = (panel: string, tab: NewsTab) => `${panel}-${tab}`;

function NewsTabs(props: {
  value: NewsTab,
  panel: string,
  onChange: (tab: NewsTab) => void,
  /** the tab shown, pressed again */
  onReselect: () => void
}) {
  let menu: HTMLDivElement;

  // * the tab chosen in the other bar — the island's, the column's — is the one chosen here too
  let selected = -1;
  const shownTab = () => Array.from(menu.children).findIndex((child) => child.classList.contains('active'));
  // * the tab chosen last, where it is still not the one drawn: drawn at once
  const drawSelected = (id: number) => {
    const shown = shownTab();
    if(selected === id && shown !== id) {
      selectTarget({target: menu.children[id] as HTMLElement, id, tabs: menu, prevId: shown, animate: false});
    }
  };
  createEffect(on(() => props.value, (value) => {
    const id = tabIndex(value);
    if(id !== selected) {
      selectTarget({target: menu.children[id] as HTMLElement, id, tabs: menu, prevId: shownTab(), animate: false});
      selected = id;
      return;
    }

    // * Chosen here, its selection is drawn in a frame of the tab's window, which a Document PiP window's app may not
    // * get: once the app's window has drawn, one still not drawn is drawn at once
    doubleAppWindowFrame().then(() => drawSelected(id));
  }));

  const onClick = (e: MouseEvent) => {
    const target = findUpAsChild(e.target as HTMLElement, menu);
    if(!target) {
      return;
    }

    // * against the tab chosen last, which the feed shown may not be yet (its switch on its way)
    const id = whichChild(target);
    const prevId = selected;
    if(id === prevId) {
      props.onReselect();
      return;
    }

    selectTarget({target, id, tabs: menu, prevId});
    selected = id;
    props.onChange(TABS[id].tab);
    // * one chosen before the choice before it was drawn (a frame away, as the plate slides) is drawn after it: the last
    // * one chosen stands
    fastRaf(() => drawSelected(id));

    // * the plate slides onto the tab pressed: its hover gives way to it rather than standing under it on the way, and
    // * comes back only once the pointer has left the tab
    target.classList.add(styles.tabPressed);
    target.addEventListener('pointerleave', () => target.classList.remove(styles.tabPressed), {once: true});
  };

  return (
    <Tabs.Menu ref={menu} class={classNames(styles.tabs, 'no-scrollbar')} onClick={onClick}>
      <For each={TABS}>{(item) => (
        <Tabs.MenuTab id={newsTabId(props.panel, item.tab)} controls={props.panel}>
          <span class="text-super">{i18n(item.key)}</span>
        </Tabs.MenuTab>
      )}</For>
    </Tabs.Menu>
  );
}

// * the switch between compact and expanded, in the island's bar and the column's
function NewsModeButton(props: {expanded: boolean, onClick: () => void}) {
  return (
    <Button
      class={classNames('btn-icon', styles.modeButton)}
      aria-label={I18n.format('News.Expanded', true)}
      aria-pressed={props.expanded}
      tabIndex={Modes.a11y ? undefined : -1}
      onClick={props.onClick}
    >
      <ExpandIcon collapse={props.expanded} />
    </Button>
  );
}

function NewsIsland(props: {chatOpen: boolean}) {
  // * open, it is seen while no chat is
  const visible = () => isNewsOpen() && !props.chatOpen;
  // * what is under something over it — its settings (on a phone, the whole screen), the media viewer, a popup — is not
  // * read, nor in a tab behind another
  const overlaid = useIsOverlayActive();
  const documentVisible = useIsAppDocumentVisible();
  const reading = () => visible() && !overlaid() && documentVisible();
  // * and what of the feed is seen: not a first page held unseen till its cards are drawn (`revealFirstPage`)
  const [revealing, setRevealing] = createSignal(false);
  const readable = () => reading() && !revealing();
  const sizes = useMediaSizes();
  const {appImManager, rootScope, showForwardPopup} = useHotReloadGuard();
  const [tab, setTab] = createSignal<NewsTab>('forYou');
  const [query, setQuery] = createSignal('');
  const now = createCurrentTime({fn: () => tsNow(true), updateInterval: 60e3});

  // * the account the island shows: taken again when the tab switches accounts
  let managers = bindManagersToSession(rootScope.managers);
  // * The account's own, for good: what its switch ends — the reads on their way (`reads`), the channels kept
  // * (`keepFeedChannels`), an action timed (`endTimed`) — still goes through it, after its session is over
  const bindToAccount = () => bindManagersToAccount(managers, getManagersSession(managers).accountNumber);
  let accountManagers = bindToAccount();
  const [appSettings, setAppSettings] = useAppSettings();
  // * compact or expanded, kept as the iOS client keeps it
  const expanded = () => !!appSettings.news.expanded;
  const setExpanded = (value: boolean) => setAppSettings('news', 'expanded', value);
  const translator = createNewsTranslator(() => managers);

  // * the two feeds without a query stay, so a tab switched back to is as it was left; a query's feed goes with the
  // * query. A query is the server's search of For you, whichever tab it is typed in
  const feeds = new Map<string, NewsFeed>();
  // * changes as feeds come and go: what follows all of them (the channels kept) follows that
  const [feedsVersion, setFeedsVersion] = createSignal(0);
  const [feed, setFeed] = createSignal<NewsFeed>();
  // * a tab's own feed, and a query's (of either tab)
  const tabFeedKey = (feedTab: NewsTab) => feedTab + '\n';
  const feedKey = () => query() ? '\n' + query() : tabFeedKey(tab());

  // * The feed's pictures load as they come near its screen. What a list made anew (another feed, the view switched)
  // * leaves in the queue is dropped as the switch is made, before the new list is drawn: its pictures queue as it is,
  // * and a computation following the switch, run after them as often as not, took theirs with it
  const lazyLoadQueue = new LazyLoadQueue();
  onCleanup(() => lazyLoadQueue.clear());

  // * An expanded post's content is its channel's bubble, drawn by the chat (`bubbleHost.ts`): before a page's cards are
  // * shown, so each has its bubble from its first frame — of the text it shows, translated or not
  // * of the account the island is for: made anew with its managers as it switches. Its pictures and custom emoji load
  // * through a queue of their own, which a switch of the list keeps: the bubbles are drawn before it, for the list it
  // * makes, and the cards' queue dropped what they had asked for
  const bubblesLazyLoadQueue = new LazyLoadQueue();
  onCleanup(() => bubblesLazyLoadQueue.clear());
  const makeBubbleHost = () => new NewsBubbleHost(managers, {
    animationGroup: NEWS_ANIMATION_GROUP,
    lazyLoadQueue: bubblesLazyLoadQueue,
    // * a post's anchor is brought up under the header, as the arrows bring a post; one in the peek is where it is seen
    scrollTo: (element) => scrollable.contains(element) && glideToTop(element)
  });
  const bubbles = new NewsBubbles(makeBubbleHost());
  onCleanup(() => bubbles.destroy());
  const bubbleTextOf = (post: NewsPost): NewsBubbleText => getNewsShownText(post.message, translator.shownText(post));
  // * a post's bubbles, of the text its card shows: cut short where it is long, as the feed shows it, or `whole` (a peek)
  const preparePostBubbles = (post: NewsPost, whole: boolean) => {
    const text = bubbleTextOf(post);
    return Promise.all(getNewsBubbleParts(post, text, whole).map((part) => bubbles.prepare(post, text, part)));
  };
  // * `always`: whatever the view now (the switch to the expanded one draws them as the feed goes). A few at a time,
  // * the page's thread let go between them: a page of a hundred drawn at once was one task of 150 ms. They stop where
  // * the account switched meanwhile (another host draws), or the page is not wanted any more (`alive`)
  const prepareBubbles = async(posts: NewsPost[], always?: boolean, alive: (post: NewsPost) => boolean = () => true) => {
    if(!always && !untrack(expanded)) return;
    const host = bubbles.getHost();
    for(let i = 0; i < posts.length; i += BUBBLES_AT_ONCE) {
      if(i) await pause(0);
      if(!bubbles.isHost(host)) return;
      await Promise.all(posts.slice(i, i + BUBBLES_AT_ONCE).filter(alive).map((post) => preparePostBubbles(post, false)));
    }
  };
  const switchFeed = (next: NewsFeed) => {
    if(next !== untrack(feed)) {
      lazyLoadQueue.clear();
    }

    setFeed(next);
  };
  const dropFeeds = (filter: (key: string) => boolean) => {
    let dropped = false;
    feeds.forEach((feed, key) => {
      if(filter(key)) {
        feed.destroy();
        feeds.delete(key);
        dropped = true;
      }
    });
    if(dropped) setFeedsVersion((version) => version + 1);

    // * what was kept of their posts' texts goes with them, but for the posts of the feeds kept, and so do their bubbles
    if(dropped) {
      // * and what was new in them, and where Added was opened
      if(untrack(fresh) && destroyedFeed(untrack(fresh).of)) setFresh(undefined);
      if(untrack(openedAt) && destroyedFeed(untrack(openedAt).of)) setOpenedAt(undefined);
      const kept = [...feeds.values()].flatMap((feed) => feed.posts());
      translator.prune(kept);
      const keptSet = new Set(kept);
      bubbles.prune((post) => keptSet.has(post));
    }
  };

  // * Nothing is asked of the server before News is first seen: the island is put together with the app, and For you's
  // * every batch is one the server hands out once
  const [started, setStarted] = createSignal(false);
  createEffect(() => {
    if(visible() && isNewsAvailable()) {
      setStarted(true);
    }
  });

  // * when For you last took a batch from the top: opening News refreshes it only once in a while
  let forYouRefreshedAt = 0;

  const makeFeed = (feedTab: NewsTab, feedQuery: string) => untrack(() => {
    const created: NewsFeed = createNewsFeed({
      managers,
      tab: feedTab,
      query: feedQuery,
      // * the posts the feed shows: not those of channels hidden, now or by the time they are sent
      prepare: (posts, alive) => {
        const shown = posts.filter((post) => isShown(post, {tab: feedTab, query: feedQuery}));
        const isAlive = (post: NewsPost) => alive() && untrack(() => isShown(post, {tab: feedTab, query: feedQuery}));
        // * translated first: a bubble is of the text its card shows
        return Promise.resolve(translator.prepare(shown, isAlive)).then(() => alive() && prepareBubbles(shown, false, isAlive));
      },
      beforePrepend: () => created === untrack(feed) ? keepScrollAnchor(created) : undefined
    });
    return created;
  });

  const destroyedFeed = (feed: NewsFeed) => ![...feeds.values()].includes(feed);
  const showFeed = () => {
    if(!started()) {
      return;
    }

    const key = feedKey();
    dropFeeds((other) => other !== key && !other.endsWith('\n'));
    let current = feeds.get(key);
    if(!current) {
      const created = current = makeFeed(tab(), query());
      feeds.set(key, created);
      setFeedsVersion((version) => version + 1);
      // * For you's first batch is the server's newest: the next open's refresh waits a while — but what this device kept
      // * of it, shown first, is old by then: a batch from the server goes on top of it at once
      if(created.tab === 'forYou' && !created.query) {
        forYouRefreshedAt = Date.now();
        Promise.resolve(created.loadMore()).then(() => created.restored() && !destroyedFeed(created) && refreshFeed(created));
      } else {
        created.loadMore();
      }
    } else if(!current.query) {
      // * a tab chosen is a tab opened
      openRefresh(current);
    }

    switchFeed(current);
  };

  createEffect(on([tab, query, started], showFeed));

  // * Newer posts, above those shown, as News is opened: For you's once in a while, Added's every time. What is on
  // * screen stays where it is, at the top of the feed too, and a pill says they came, as on iOS. Only the feed's
  // * newest asked for (`toTop`: the refresh button) shows them, from the top
  // * For you's posts its refreshes brought, till they are seen: kept with its feed, which may be shown again after
  // * another (a tab, a search) with them still above
  const [fresh, setFresh] = createSignal<{of: NewsFeed, keys: ReadonlySet<string>}>();
  const noKeys: ReadonlySet<string> = new Set();
  const freshKeysOf = (of: NewsFeed) => fresh()?.of === of ? fresh().keys : noKeys;
  const refreshingToTop = new WeakSet<NewsFeed>();
  // * the refresh's own way to the top, while it goes (`refresh`)
  let scrollingToTop: Promise<void>;
  const refreshFeed = async(current: NewsFeed, toTop?: boolean) => {
    if(current.tab === 'forYou') {
      forYouRefreshedAt = Date.now();
    }

    if(toTop) refreshingToTop.add(current);
    // * one already on its way answers for this one too (the feed's `refresh` gives nothing meanwhile): it shows what it
    // * brings from the top where this one asked for that, and lets go of that once it is in
    if(current.refreshing()) return;
    const count = await current.refresh().finally(() => refreshingToTop.delete(current));
    if(!count || destroyedFeed(current)) {
      return;
    }

    const keys = current.posts().slice(0, count).map((post) => post.key);
    // * shown from the top, they are tinted a few seconds, as a block of new posts — where the feed is the one shown
    if(toTop && current === untrack(feed)) {
      requestAppWindowFrame(() => {
        const rgb = getComputedStyle(island).getPropertyValue('--primary-color-rgb').trim();
        keys.forEach((key) => {
          const element = liveCardOf(key);
          // * on the plate a hover shows: a compact cell's is its control, an expanded post's is the post
          if(element) tintFresh(element.querySelector<HTMLElement>(`.${styles.cellButton}`) ?? element, rgb);
        });
      });
    }
    // * and new, the feed shown or not: one shown again after another has them above where it was left
    if(current.tab === 'forYou') {
      setFresh((was) => ({of: current, keys: new Set([...(was?.of === current ? was.keys : []), ...keys])}));
    }
  };

  const openRefresh = (current: NewsFeed) => {
    if(current.tab === 'forYou' && Date.now() - forYouRefreshedAt < FOR_YOU_OPEN_REFRESH) {
      return;
    }

    refreshFeed(current);
  };

  // * the browser's tab come back to with News on screen is News opened again, as the app coming to the foreground is
  // * on iOS
  createEffect(on(documentVisible, (shown, wasShown) => {
    const current = untrack(feed);
    if(shown && !wasShown && untrack(visible) && current && !current.query) openRefresh(current);
  }, {defer: true}));

  createEffect(on(visible, (shown, wasShown) => {
    const current = untrack(feed);
    if(shown && !wasShown && current && !current.query) {
      openRefresh(current);
    }

    if(shown && focusSearchOnShow) {
      focusSearchOnShow = false;
      if(!openedFrom) requestAppWindowFrame(() => inputSearch.input.focus({preventScroll: true}));
    }

    // * back from what a card opened: to the control it was opened by (a link of its text) where it is still reachable,
    // * else the card's first
    const was = openedFrom;
    if(shown && !wasShown && was) {
      openedFrom = undefined;
      requestAppWindowFrame(() => {
        const card = liveCardOf(was.key);
        focusCardOrSearch(card, card && was.index !== undefined ? newsControlsOfKind(card, was.kind)[was.index] : undefined);
      });
    }
  }, {defer: true}));

  // * Added read further on another device
  subscribeOn(rootScope)('news_feed_read', (position) => feeds.get(tabFeedKey('added'))?.onRead(position));

  // * the posts' views as the app counts them since their cards were made (a chat's count, a feed's answer), the larger:
  // * of the posts the feed shown holds only (only its cards are drawn), and for as long as it holds them. Which those
  // * are is read again only once the feed's posts have changed: a count told of a chat's messages costs a look-up each
  const [viewCounts, setViewCounts] = createStore<Record<string, number>>({});
  let heldViews: {list: NewsPost[], fullMids: Set<string>};
  subscribeOn(rootScope)('messages_views', (list) => {
    const shown = untrack(posts);
    if(heldViews?.list !== shown) heldViews = {list: shown, fullMids: new Set(shown.flatMap((post) => post.parts.map((part) => makeFullMid(part))))};
    const held = heldViews.fullMids;
    const told = list.filter(({peerId, mid}) => held.has(makeFullMid(peerId, mid)));
    if(!told.length) return;
    const next: Record<string, number> = {};
    for(const key in viewCounts) if(held.has(key as FullMid)) next[key] = viewCounts[key];
    told.forEach(({peerId, mid, views}) => next[makeFullMid(peerId, mid)] = views);
    setViewCounts(reconcile(next));
  });
  subscribeOn(rootScope)('account_switched', () => setViewCounts(reconcile({})));
  subscribeOn(rootScope)('sponsored_messages_toggle', (enabled) => feeds.forEach((feed) => feed.toggleAds(enabled)));
  const viewsOf = (message: Message.message) => {
    const counted = viewCounts[makeFullMid(message)];
    return counted !== undefined && counted > (message.views ?? 0) ? counted : message.views;
  };

  // * a post deleted goes from every feed it is in, an album with what is left of it; one edited is shown as it is now
  subscribeOn(rootScope)('history_delete', ({peerId, msgs}) => feeds.forEach((feed) => feed.removeMessages(peerId, msgs)));
  // * a channel's, whether or not its chat has them cached (`history_delete` names only those)
  subscribeOn(rootScope)('news_posts_deleted', ({peerId, mids}) => {
    const gone = new Set(mids);
    feeds.forEach((feed) => feed.removeMessages(peerId, gone));
  });
  // * and those a channel's history cutoff hides now, shown or held
  subscribeOn(rootScope)('news_channel_cutoff', ({peerId, availableMinMid}) => {
    feeds.forEach((feed) => feed.cutOff(peerId, availableMinMid));
  });
  subscribeOn(rootScope)('message_edit', ({storageKey, message}) => {
    // * a channel's history's: a scheduled post's ids are of their own, and may be a published one's
    if(message?._ !== 'message' || !storageKey.endsWith('_history')) return;
    feeds.forEach((feed) => feed.editMessage(message));
  });
  // * a channel's posts asked about again, by any tab (For you's kept ones answered late among them): as they are now
  subscribeOn(rootScope)('news_posts_reread', ({peerId, posts, gone}) => {
    feeds.forEach((feed) => feed.revalidate(peerId, Promise.resolve({posts, gone}), true));
  });
  // * A channel's history read anew, its changes since not told one by one: its posts are asked about again — once for
  // * every feed, what one of them shows another may show too
  const rereadChannel = (peerId: PeerId) => {
    const mids = [...new Set([...feeds.values()].flatMap((feed) => feed.channelMids(peerId)))];
    // * none shown yet: each feed still asks about the pages on its way once they are in
    const reread = mids.length ? Promise.resolve(managers.appNewsManager.reloadPosts(peerId, mids)) : undefined;
    feeds.forEach((feed) => feed.revalidate(peerId, reread));
  };
  subscribeOn(rootScope)('history_reload', rereadChannel);
  // * The channels of what the feeds hold are kept by News (`keepFeedChannels`): a gap too long to be told clears the chats
  // * no one holds, and theirs are read again by their inputs then; let go with News
  // * Through the account's own managers (bound to it for good): a switch away lets go of its pins after its session is
  // * over, as do News going and the page
  const retainedChannels = () => [...new Set([...feeds.values()].flatMap((retained) => retained.channels()))];
  // * as what any feed holds changes, the one shown or not (a page coming to one switched away from) — its posts that make
  // * no card too —, and as feeds come and go: read once the change is over
  let pinsQueued = false;
  createEffect(on(() => (feedsVersion(), [...feeds.values()].map((retained) => retained.channels())), () => {
    if(pinsQueued) return;
    pinsQueued = true;
    queueMicrotask(() => {
      pinsQueued = false;
      accountManagers.appNewsManager.keepFeedChannels(retainedChannels(), tabId);
    });
  }));
  // * this tab's own (`tabId`): let go with News, and as the page goes
  const letGoOfChannels = () => accountManagers.appNewsManager.keepFeedChannels([], tabId);
  onCleanup(letGoOfChannels);
  // * the tab's own page (not a Document PiP window the app may be in)
  subscribeOn(window)('pagehide', letGoOfChannels);
  // * and every channel's, where the updates had a gap too long to be told (`state_cleared`): what was missed is not known —
  // * of the posts held out too (an edit missed may let them be shown)
  subscribeOn(rootScope)('state_cleared', () => retainedChannels().forEach(rereadChannel));

  // * A channel restricted where the app is (but for sensitive content, a cover over its media), or forbidden, is out of every feed at
  // * once, cards and all; one left — taken out of News — out of Added. Either comes back with what the feed brings next
  // * the channels last found restricted: checked again, with those shown, when what the account may see changes
  const restrictedChannels = new Set<PeerId>();
  const checkChannel = (chatId: ChatId) => {
    const chat = feeds.size && apiManagerProxy.getChat(chatId) as Chat.channel | Chat.channelForbidden;
    if((chat?._ !== 'channel' && chat?._ !== 'channelForbidden') || !chat.pFlags.broadcast) {
      return;
    }

    const peerId = chatId.toPeerId(true);
    // * one that cannot be read any more (private now, or banned from) is as gone
    const restricted = isNewsChannelRestricted(chat);
    restricted ? restrictedChannels.add(peerId) : restrictedChannels.delete(peerId);
    const left = chat._ === 'channel' && !!chat.pFlags.left && !chat.pFlags.in_news;
    feeds.forEach((feed) => feed.setChannelGone(peerId, restricted || (left && feed.tab === 'added' && !feed.query)));
  };
  subscribeOn(rootScope)('chat_update', checkChannel);
  // * sensitive content the account can no longer turn on, or a reason it no longer ignores: as the channels' own change,
  // * and the posts' own restrictions too
  createEffect(on([isNewsSensitiveBlocked, usePageIgnoredRestrictionReasons()], () => {
    const shown = [...feeds.values()].flatMap((feed) => feed.posts().flatMap((post) => post.parts.map((part) => part.peerId)));
    new Set([...restrictedChannels, ...shown]).forEach((peerId) => checkChannel(peerId.toChatId()));
    feeds.forEach((feed) => feed.recheck());
  }, {defer: true}));

  // * a channel come into Added — joined, or put into News — has its posts all through it: its next refresh reads it anew
  subscribeOn(rootScope)('news_channel_added', () => feeds.get(tabFeedKey('added'))?.invalidate());

  // * a post about to be opened has its channel's first page loaded into the channel's history meanwhile, so
  // * the chat opened at it is drawn from there at once; once for a post
  const preloaded = new Set<string>();
  const preload = (post: NewsPost) => {
    // * and what its peek shows, drawn as the pointer rests on its cell rather than as it is pressed, where drawing it
    // * would take the frames of the press's ripple
    if(!untrack(expanded)) preparePeek(post).catch(noop);
    if(preloaded.has(post.key)) {
      return;
    }

    preloaded.add(post.key);
    Promise.resolve(managers.appMessagesManager.preloadChannelHistoryAround(post.message.peerId, post.message.mid))
    .catch(() => preloaded.delete(post.key));
  };

  // * another account's posts are not this one's news, nor its ads
  subscribeOn(rootScope)('account_switched', () => {
    // * The old account's cards go first, and what they asked for with them (its channels kept, let go of through its own
    // * managers); then the translator forgets that account, and only then are the new one's managers taken: nothing of
    // * the old account goes through them
    letGoOfChannels();
    batch(() => {
      dropFeeds(() => true);
      switchFeed(undefined);
    });
    setTranslationPicking(false);
    translator.reset();
    // * the reads on their way are the old account's, sent through its managers (bound to it for good: its session is
    // * over by now), and so is an action timed, untimed; its posts' bubbles go with its chat
    reads.finalizeAll();
    endTimed();
    managers = bindManagersToSession(rootScope.managers);
    accountManagers = bindToAccount();
    // * what the old account's bubbles asked to load goes with them
    bubblesLazyLoadQueue.clear();
    bubbles.setHost(makeBubbleHost());
    // * a vote of the old account still on its way holds up none of the new one's
    votes.clear();
    preloaded.clear();
    seenAds.clear();
    forYouRefreshedAt = 0;
    inputSearch.value = '';
    adAnchors = new WeakMap();
    batch(() => {
      setDismissed(new Map<string, NewsDismissal>());
      setFresh(undefined);
      setQuery('');
      setStarted(untrack(visible) && untrack(isNewsAvailable));
    });
    showFeed();
  });

  // * no News for this account any more: it closes
  createEffect(() => {
    if(!isNewsAvailable() && untrack(isNewsOpen)) {
      setNewsOpen(false);
    }
  });

  onCleanup(() => dropFeeds(() => true));

  // * the chat list's own search field
  const inputSearch = new InputSearch({
    placeholder: 'News.Search',
    oldStyle: true,
    debounceTime: 400,
    onChange: (value) => setQuery(value.trim())
  });
  inputSearch.container.classList.add(styles.searchInput);
  onCleanup(() => inputSearch.remove());

  // * the refresh stands at the field's end; its clear button, once there is something to clear, before it
  const [refreshing, setRefreshing] = createSignal(false);
  let refreshIcon: HTMLElement, spinUntil = 0, spins = 0;
  insert(inputSearch.container, () => (
    <Button
      class={classNames('btn-icon', styles.searchRefresh)}
      aria-label={I18n.format('News.Refresh', true)}
      tabIndex={Modes.a11y ? undefined : -1}
      onClick={() => refresh()}
    >
      <IconTsx
        ref={(el: HTMLElement) => refreshIcon = el}
        icon="rotate_right"
        class={classNames(styles.refreshIcon, refreshing() && styles.refreshIconSpinning)}
      />
    </Button>
  ));

  // * Escape and Back close it, whatever else was opened since sits on top of it
  createEffect(() => {
    if(!isNewsOpen()) {
      return;
    }

    const item: NavigationItem = {
      type: 'news',
      onPop: () => {
        setNewsOpen(false);
      }
    };
    appNavigationController.pushItem(item);
    onCleanup(() => appNavigationController.removeItem(item));
    // * with the keyboard layer the search takes the focus as News is first seen: now, or once a chat that stands over it
    // * yet has gone
    if(!Modes.a11y) return;
    if(untrack(visible)) inputSearch.input.focus();
    else focusSearchOnShow = true;
  });
  let focusSearchOnShow = false;

  // * opened from a news widget: the post the widget showed — one of the tab's — is brought into sight and flashes
  createEffect(on(isNewsOpen, (open) => {
    const opening = open && untrack(newsOpening);
    if(!opening) {
      return;
    }

    setNewsOpening(undefined);
    focusPost(opening.key);
  }, {defer: true}));

  // * The post to bring into sight, in the tab's own feed: once it has it — a page or a few on, if it is further
  // * down; none past that, or past the feed's end, and the feed stays at its top
  const [focusKey, setFocusKey] = createSignal<string>();
  let focusPages = 0;
  const focusPost = (key: string) => {
    batch(() => {
      if(query()) {
        inputSearch.value = '';
        setQuery('');
      }

      focusPages = 0;
      setFocusKey(key);
    });
  };

  createEffect(() => {
    const key = focusKey(), current = feed();
    if(!key || !current) {
      return;
    }

    if(posts().some((post) => post.key === key)) {
      setFocusKey(undefined);
      revealPost(key);
    } else if(!current.loading()) {
      if(current.isEnd() || focusPages++ >= FOCUS_PAGES) {
        setFocusKey(undefined);
      } else {
        current.loadMore();
      }
    }
  });

  // * in the middle of what is seen, at once — the island is coming in — and flashing, as a chat flashes the message
  // * it opens at; the keyboard is taken there too
  const revealPost = (key: string) => {
    const element = liveCardBack(key);
    if(!element) {
      return;
    }

    const box = scrollable.getBoundingClientRect(), rect = element.getBoundingClientRect();
    scrollable.scrollTop += (rect.top - box.top - (box.height - rect.height) / 2) / getLayoutScale(scrollable, box);
    // * its own animation's end (not one of what is in it), and none where it does not play
    if(liteMode.isAvailable('animations')) {
      element.classList.add(styles.flash);
      const onEnd = (e: AnimationEvent) => {
        if(e.target !== element) return;
        element.removeEventListener('animationend', onEnd);
        element.classList.remove(styles.flash);
      };
      element.addEventListener('animationend', onEnd);
    }
    if(Modes.a11y) {
      focusNewsControl(element);
    }
  };

  // * nothing in the feed plays while the island is not to be seen
  useAnimationGroupActive(NEWS_ANIMATION_GROUP, visible, () => island);


  let scrollable: HTMLDivElement, content: HTMLDivElement, sentinel: HTMLDivElement, header: HTMLElement;
  let scrollableContext: ScrollableContextValue;

  // * a card, or what is left of one said not to be of interest (its Undo), by its post's key
  const CARD = '[data-news-key], [data-news-dismissed]';
  const keyOf = (card: Element) => (card as HTMLElement).dataset.newsKey ?? (card as HTMLElement).dataset.newsDismissed;
  const liveCardOf = (key: string) => content.querySelector<HTMLElement>(`[data-news-key="${CSS.escape(key)}"]`);
  const cardOf = (key: string) => liveCardOf(key) ?? content.querySelector<HTMLElement>(`[data-news-dismissed="${CSS.escape(key)}"]`);
  // * with the keyboard layer: the focus to a card's `control` where it still takes it, else to the card's first, and to
  // * the search where there is no card or nothing of it takes it
  const focusCardOrSearch = (card: HTMLElement | undefined, control?: HTMLElement) => {
    if(!card || !focusNewsControl(card, control)) inputSearch.input.focus({preventScroll: true});
  };

  // * The card in the middle of what is in sight, and where it stands under the top, put back by its post: the view
  // * switching makes every card anew, of other sizes, and this one is put back in sight — its top between the header and
  // * the middle, so about the same posts are seen; a tab shown again has it where it stood (`exact`). In the feed's own px
  // * (`getOffsetTopIn`), which the zoom of the switch and the slide of the tabs do not change. Says whether the post is
  // * there to be put back
  const captureFeedAnchor = (exact?: boolean) => {
    const line = scrollable.scrollTop + scrollable.clientHeight / 2;
    const anchor = Array.from(content.querySelectorAll<HTMLElement>('[data-news-key]'))
    .find((element) => getOffsetTopIn(element, scrollable) + element.offsetHeight > line);
    if(!anchor) {
      return;
    }

    const key = anchor.dataset.newsKey;
    const offset = getOffsetTopIn(anchor, scrollable) - scrollable.scrollTop;
    return Object.assign(() => {
      const same = liveCardOf(key);
      if(!same) {
        return false;
      }

      const room = parseFloat(getComputedStyle(content.parentElement).paddingTop);
      scrollable.scrollTop = getOffsetTopIn(same, scrollable) -
        (exact ? offset : Math.min(Math.max(offset, room), scrollable.clientHeight / 2));
      return true;
    }, {key});
  };

  // * What is in sight stays where it is as the cards change around it (`ScrollSaver`, as a chat's history keeps its place):
  // * by the first card in sight. In the feed's own px: the island grows as it opens (a refresh comes then), and the feed
  // * zooms in as the view switches, while the place is read and put back
  const createScrollSaver = () => new ScrollSaver(scrollableContext, '[data-news-key]', true, true);

  // * The feed runs on under the header: a picture opened in the media viewer grows out from under it, as from under a
  // * chat's topbar — fading through the header's ground as the feed does: from where its solid stretch ends, seen whole
  // * past its fade
  onMount(() => setMediaSourceViewport(scrollable, () => {
    const box = scrollable.getBoundingClientRect(), style = getComputedStyle(header);
    const solid = header.getBoundingClientRect().top + parseFloat(style.getPropertyValue('--news-header-solid'));
    const fade = parseFloat(style.getPropertyValue('--news-header-fade'));
    return {top: Math.max(box.top, solid), right: box.right, bottom: box.bottom, left: box.left, fade};
  }));

  // * how many columns the compact grid has (`--news-columns`, by the feed's width): read as the list changes its size
  const [columns, setColumns] = createSignal(1);

  // * Posts going in among those shown (`beforePrepend`: above them, or at their place in the feed's order) keep what is
  // * on screen where it is — at the top of the feed too, but for a refresh that shows the feed from its top
  // * (`refreshFeed`'s `toTop`). They go on growing a moment after they are in (a bubble drawn late, their pictures): the
  // * place is kept through that too, until the feed is touched
  const keepScrollAnchor = (of: NewsFeed) => {
    if(
      !scrollable?.isConnected ||
      !content.querySelector('[data-news-key]') ||
      ((scrollable.scrollTop < 1 || scrollingToTop) && refreshingToTop.has(of))
    ) {
      return;
    }

    const saver = createScrollSaver();
    saver.save();
    // * what is drawn above the first card in sight: its column is where it is among what is drawn (`holdOdd`)
    const anchor = !untrack(expanded) && saver.findElements()[0]?.element;
    const anchorKey = anchor && keyOf(anchor);
    const drawnAbove = () => {
      const keys = untrack(items).map((item) => item.key);
      const at = keys.indexOf(anchorKey);
      return at === -1 ? undefined : keys.slice(0, at);
    };
    const above = anchorKey && drawnAbove();
    return () => {
      if(above) holdOdd(of, anchorKey, drawnAbove, new Set(above));
      saver.restore();
      holdScrollAnchor(saver);
    };
  };

  /**
   * Posts going above those shown in the compact grid leave each shown one in its column, with no cell left empty: as
   * many go in as make whole rows, and the rest — less than a row — are held back, not drawn. Added holds its newest, as it
   * is read in order: the pill counts them, and they are drawn as the feed is shown from its top (the pill, the refresh).
   * For you, the last of those come, next to what is shown: drawn once their place is below the screen (`drawHeldBelow`).
   * Held ones still above when more come are counted with them. All are drawn as the list is made anew
   */
  const [held, setHeld] = createSignal<ReadonlySet<string>>(new Set());
  const holdOdd = (of: NewsFeed, anchorKey: string, drawnAbove: () => string[] | undefined, before: Set<string>) => {
    // * those held above the card in sight: they came above it as these did
    const order = untrack(placedItems).map((item) => item.key);
    const anchorAt = order.indexOf(anchorKey);
    const heldAbove = [...untrack(held)].filter((key) => order.indexOf(key) < anchorAt);
    if(heldAbove.length) setHeld((keys) => new Set([...keys].filter((key) => !heldAbove.includes(key))));

    // * every grid but the last ends with whole rows (`segments`): a card's column is where it is among all that is drawn
    const above = drawnAbove();
    const odd = above && above.length > before.size ? (above.length - before.size) % untrack(columns) : 0;
    if(!odd) {
      return;
    }

    const came = above.filter((key) => !before.has(key));
    const hold = of.tab === 'added' ? came.slice(0, odd) : came.slice(-odd);
    setHeld((keys) => new Set([...keys, ...hold]));
  };
  const drawHeld = () => untrack(held).size && setHeld(new Set<string>());
  createEffect(on([feed, expanded, () => feed()?.adsVersion()], drawHeld, {defer: true}));
  // * a held one whose place is below the screen — the card drawn before it is — goes in unseen
  const drawHeldBelow = () => {
    const keys = untrack(held);
    if(!keys.size) return;
    const order = untrack(placedItems);
    const bottom = scrollable.getBoundingClientRect().bottom;
    const below = [...keys].filter((key) => {
      const before = order.slice(0, order.findIndex((item) => item.key === key)).reverse().find((item) => !keys.has(item.key));
      const escaped = before && CSS.escape(before.key);
      // * or its stand-in, where it was put away
      const cell = escaped && content.querySelector(
        `[data-news-key="${escaped}"], [data-news-dismissed="${escaped}"], [data-news-stand-in="${escaped}"]`
      );
      return cell && cell.getBoundingClientRect().top >= bottom;
    });
    if(below.length) setHeld((keys) => new Set([...keys].filter((key) => !below.includes(key))));
  };
  onMount(() => subscribeOn(scrollable)('scroll', drawHeldBelow, {passive: true}));
  // * the place put back as the cards go on changing, a while, until the feed is touched or scrolled by News itself
  let releaseScrollAnchor: () => void;
  const holdScrollAnchor = (saver: ScrollSaver) => {
    releaseScrollAnchor?.();
    const inputs = ['pointerdown', 'wheel', 'touchstart', 'keydown'] as const;
    const release = () => {
      unobserve();
      clearTimeout(timeout);
      inputs.forEach((type) => island.removeEventListener(type, release));
      if(releaseScrollAnchor === release) releaseScrollAnchor = undefined;
    };
    const unobserve = observeResize(content, () => saver.restore());
    const timeout = window.setTimeout(release, SCROLL_ANCHOR_HOLD);
    inputs.forEach((type) => island.addEventListener(type, release, {passive: true}));
    releaseScrollAnchor = release;
  };
  onCleanup(() => releaseScrollAnchor?.());
  // * a card put back in sight (`captureFeedAnchor`) and held there while the cards around it are drawn; none where its
  // * post is gone: a hold of no card would take the feed to its end as it grows
  const putBackFeedAnchor = (anchor: ReturnType<typeof captureFeedAnchor>) => {
    if(!anchor()) {
      releaseScrollAnchor?.();
      return;
    }

    const saver = createScrollSaver();
    saver.save();
    holdScrollAnchor(saver);
  };

  // * The cards far from what is in sight are put away, as a chat slices its history: those two screens or more from it,
  // * a few seconds after the feed last moved, each leave a stand-in of their height in their place — nothing moves, and
  // * the scrollbar is of the whole feed — and are drawn again as they come within a screen of sight. Of the list drawn
  // * now: one made anew (another tab, the view, another feed) has all its cards. The card the focus is in stays
  const [putAway, setPutAway] = createSignal<{of: NewsFeed, expanded: boolean, heights: ReadonlyMap<string, number>}>();
  const putAwayHeights = () => {
    const away = putAway();
    return away && away.of === feed() && away.expanded === expanded() ? away.heights : undefined;
  };
  const isPutAway = (key: string) => !!putAwayHeights()?.has(key);
  // * forgotten as another list is drawn, or the same one is drawn anew when it comes back
  createEffect(on([feed, expanded], () => setPutAway(undefined), {defer: true}));
  const schedulePutAway = debounce(() => putAwayFar(), PUT_AWAY_AFTER, false, true);
  onCleanup(() => schedulePutAway.clearTimeout());
  // * in the feed's own px (`getOffsetTopIn`): what is around the screen, `screens` of its height either way
  const aroundSight = (screens: number) => {
    const height = scrollable.clientHeight;
    return {top: scrollable.scrollTop - screens * height, bottom: scrollable.scrollTop + (screens + 1) * height};
  };
  const putAwayFar = () => {
    const current = untrack(feed);
    // * not while the feed is not laid out (a chat over the column: till it is scrolled again), nor while it changes by
    // * itself
    if(!current || !scrollable.clientHeight) return;
    if(switching || !getHeavyAnimationPromise().isFulfilled) {
      schedulePutAway();
      return;
    }

    const {top, bottom} = aroundSight(PUT_AWAY_SCREENS);
    const active = content.ownerDocument.activeElement;
    const heights = new Map(untrack(putAwayHeights));
    const before = heights.size;
    content.querySelectorAll<HTMLElement>(CARD).forEach((card) => {
      const offset = getOffsetTopIn(card, scrollable), height = card.offsetHeight;
      if(offset + height <= top || offset >= bottom) {
        if(!card.contains(active)) heights.set(keyOf(card), height);
      }
    });
    if(heights.size !== before) setPutAway({of: current, expanded: untrack(expanded), heights});
  };
  // * drawn again, as they come near or one is brought into sight (`revealPost`): a post of the height it left till the
  // * browser draws it, which it does only once it is nearer (`content-visibility`)
  const bringBack = (keys: string[]) => {
    const away = untrack(putAway), heights = untrack(putAwayHeights);
    const back = heights && keys.filter((key) => heights.has(key));
    if(!back?.length) return;
    const rest = new Map(heights);
    back.forEach((key) => rest.delete(key));
    setPutAway({...away, heights: rest});
    // * a cell's guess is every cell's height already
    if(away.expanded) back.forEach((key) => {
      const card = cardOf(key);
      if(card) card.style.containIntrinsicSize = `auto ${heights.get(key)}px`;
    });
  };
  // * a card drawn again where it was put away, to be found where it is
  const liveCardBack = (key: string) => {
    bringBack([key]);
    return liveCardOf(key);
  };
  // * those within a screen of sight: the stand-ins are in the feed's order, the first one reaching down past the top
  // * found by halves
  const bringBackNear = () => {
    if(!untrack(putAwayHeights)?.size || !scrollable.clientHeight) return;
    const {top, bottom} = aroundSight(BRING_BACK_SCREENS);
    const standIns = content.querySelectorAll<HTMLElement>('[data-news-stand-in]');
    let low = 0, high = standIns.length;
    while(low < high) {
      const middle = (low + high) >> 1, element = standIns[middle];
      if(getOffsetTopIn(element, scrollable) + element.offsetHeight > top) high = middle;
      else low = middle + 1;
    }

    const near: string[] = [];
    for(let i = low; i < standIns.length && getOffsetTopIn(standIns[i], scrollable) < bottom; ++i) {
      near.push(standIns[i].dataset.newsStandIn);
    }

    bringBack(near);
  };
  const scheduleBringBack = createAppWindowFrameScheduler(bringBackNear);
  onMount(() => {
    subscribeOn(scrollable)('scroll', () => {
      scheduleBringBack();
      schedulePutAway();
    }, {passive: true});
    // * and as the feed changes its height: a post drawn again comes to be of its own height, not the guess it was left
    // * at (one never drawn before is of `contain-intrinsic-size`), and what is after it moves up, nearer
    onCleanup(observeResize(scrollable, () => scheduleBringBack()));
    onCleanup(observeResize(content, () => scheduleBringBack()));
    createEffect(on([items, expanded], () => schedulePutAway()));
  });
  // * read whole by their Show more: so drawn again once put away
  const wholePosts = new Set<string>();
  // * a card of the feed, or its stand-in while it is put away: a post's of the height it left, a cell of every cell's.
  // * In a slot of its own, which the list keeps as they change places: changed in the list itself, the cards around
  // * were taken out and put back as they stood (a list's change where more go than stay), which plays their
  // * animations again — the press's ripple, the hover's plate — on the very card under the pointer
  const drawnOrStandIn = (item: NewsItem, compact: boolean, card: () => JSX.Element) => (
    <div class={styles.slot}>
      <Show when={isPutAway(item.key)} fallback={card()}>
        {compact ?
          <div class={styles.standInCell} data-news-stand-in={item.key} /> :
          <div data-news-stand-in={item.key} style={`height: ${untrack(putAwayHeights)?.get(item.key)}px`} />}
      </Show>
    </div>
  );

  // * What of the feed is in sight, by its cards: the first of them, which the pill counts above, and in Added each one
  // * in sight whole, which reads the feed up to it — while Added is what is seen
  const inSight = new Set<string>();
  const [firstInSight, setFirstInSight] = createSignal(0);
  const observed = new Set<HTMLElement>();
  const isWatched = (target: Element) => target.isConnected && observed.has(target as HTMLElement);
  let sightObserver: ReturnType<typeof createAppWindowIntersectionObserver>, headerHeight = 0;
  // * the list's window's height, in pixels, followed as it changes: the lines across it are drawn by it
  let listHeight = 0;
  const sightOptions = (top: number): IntersectionObserverInit => ({
    root: scrollable,
    threshold: [0, NEWS_AD_SHOWN_RATIO, 1],
    rootMargin: `-${top}px 0px 0px 0px`
  });
  // * A card taller than the list's window is never all in it: it is read once the list is scrolled through it — read
  // * down, its end going up over a line at the window's bottom; read up (Added, from its read mark), its start going
  // * down under one at the window's top, under the header. Only such a change counts: where a card is as it is first
  // * watched (`firstSeen`) says nothing of what was seen
  type LineWatch = {
    observer: ReturnType<typeof createAppWindowIntersectionObserver>,
    firstSeen: WeakSet<Element>,
    update: () => void
  };
  const lines: LineWatch[] = [];
  // * all of the window but a line, `top` from its top and `bottom` from its bottom
  const lineOptions = (top: number, bottom: number): IntersectionObserverInit => ({
    root: scrollable,
    rootMargin: `-${Math.max(0, top)}px 0px -${Math.max(0, bottom)}px 0px`
  });
  // * every card is reported once more, where it is then: the line drawn anew, the window the app is in changed
  const lookAgain = (line: LineWatch) => observed.forEach((element) => line.firstSeen.add(element));
  // * not before it is put at its read mark (`placeAtReadMark`): what is in sight till then is not where it opens
  const markAddedRead = (key: string) => {
    const current = untrack(feed);
    if(untrack(readable) && current?.tab === 'added' && !current.query && placedAtReadMark.has(current)) {
      const post = findPost(key);
      post && current.markRead(post);
    }
  };
  // * by the feed's own list: a hidden channel's posts are not drawn, so never in sight
  const findPost = (key: string) => untrack(feed)?.posts().find((post) => post.key === key);
  const recountSight = () => {
    const index = untrack(feed)?.posts().findIndex((post) => inSight.has(post.key)) ?? -1;
    if(index !== -1) {
      setFirstInSight(index);
    }
  };

  onMount(() => {
    sightObserver = createAppWindowIntersectionObserver((entries) => {
      const current = feed();
      for(const entry of entries) {
        // * an answer about a card gone (another tab chosen) says nothing of what is in sight now
        if(!isWatched(entry.target)) continue;
        const key = (entry.target as HTMLElement).dataset.newsKey;
        if(entry.isIntersecting) inSight.add(key);
        else inSight.delete(key);

        if(entry.intersectionRatio > .99) {
          markAddedRead(key);
        }

        // * an ad half in sight while nothing stands over the feed is seen
        if(entry.intersectionRatio >= NEWS_AD_SHOWN_RATIO && untrack(readable)) {
          const item = untrack(items).find((item) => item.key === key);
          item && isNewsAd(item) && onAdShown(item.ad);
        }
      }

      recountSight();
      scheduleReads();
      // * a new post of For you's refresh seen is no longer new
      const freshKeys = freshKeysOf(current);
      if(freshKeys.size && [...freshKeys].some((key) => inSight.has(key))) {
        setFresh({of: current, keys: new Set([...freshKeys].filter((key) => !inSight.has(key)))});
      }
    }, sightOptions(0));
    // * The header stands over the list's top (taller where it is narrow, its rows wrapped): what is under it is not in
    // * sight, nor read. Watched from the window the app is in (`observeResize`) — the list's height too, which the end
    // * line is drawn by
    // * `crossed`: whether a card the line no longer crosses went past it the way it is read
    const watchLine = (options: () => IntersectionObserverInit, crossed: (entry: IntersectionObserverEntry) => boolean) => {
      const firstSeen = new WeakSet<Element>();
      const observer = createAppWindowIntersectionObserver((entries) => {
        for(const entry of entries) {
          if(!isWatched(entry.target)) continue;
          if(firstSeen.has(entry.target)) {
            firstSeen.delete(entry.target);
          } else if(!entry.isIntersecting && crossed(entry)) {
            markAddedRead((entry.target as HTMLElement).dataset.newsKey);
          }
        }
      }, options());
      const line: LineWatch = {observer, firstSeen, update: () => (lookAgain(line), observer.setOptions(options()))};
      lines.push(line);
      return line;
    };
    listHeight = scrollable.clientHeight;
    watchLine(() => lineOptions(listHeight, 0), (entry) => entry.boundingClientRect.bottom <= entry.rootBounds.bottom);
    const startLine = watchLine(
      () => lineOptions(headerHeight, listHeight - headerHeight),
      (entry) => entry.boundingClientRect.top >= entry.rootBounds.top
    );
    const unobserveList = observeResize(scrollable, () => {
      setColumns(+getComputedStyle(content).getPropertyValue('--news-columns') || 1);
      const height = scrollable.clientHeight;
      if(height !== listHeight) {
        listHeight = height;
        lines.forEach((line) => line.update());
      }
    });
    const unobserveHeader = observeResize(header, (entry) => {
      orderHeader();
      const height = Math.round(entry.borderBoxSize?.[0]?.blockSize ?? entry.contentRect.height);
      if(height !== headerHeight) {
        headerHeight = height;
        sightObserver.setOptions(sightOptions(height));
        startLine.update();
        // * what is brought into view (a control focused) comes clear of the header over the list's top
        scrollable.style.setProperty('--news-header-height', height + 'px');
      }
    });
    // * the observers are made anew in the window the app moves to
    const unfollowWindow = onAppWindowChange(() => lines.forEach(lookAgain));
    onCleanup(() => {
      unfollowWindow();
      unobserveList();
      unobserveHeader();
      sightObserver.disconnect();
      lines.forEach((line) => line.observer.disconnect());
    });

    createEffect(on([items, expanded, putAway], () => observeCards(), {defer: true}));
    createEffect(on(readable, (shown) => shown && observeCards(true), {defer: true}));
  });

  // * the cards drawn are watched as they come; once the feed is seen again — nothing over it — anew: what is in sight
  // * then is read then
  const observeCards = (again?: boolean) => {
    let left = false;
    observed.forEach((element) => {
      if(!element.isConnected) {
        sightObserver.unobserve(element);
        lines.forEach((line) => line.observer.unobserve(element));
        observed.delete(element);
        // * gone (said not to be of interest, its channel hidden): no answer says it left sight
        left = inSight.delete(element.dataset.newsKey) || left;
      }
    });
    if(left) recountSight();

    content.querySelectorAll<HTMLElement>('[data-news-key]').forEach((element) => {
      if(again) {
        sightObserver.unobserve(element);
        lines.forEach((line) => line.observer.unobserve(element));
      } else if(observed.has(element)) {
        return;
      }

      observed.add(element);
      sightObserver.observe(element);
      lines.forEach((line) => {
        line.firstSeen.add(element);
        line.observer.observe(element);
      });
    });
  };
  createEffect(on(feed, () => {
    inSight.clear();
    setFirstInSight(0);
  }, {defer: true}));
  // * and as the feed's posts change: those come above what is in sight move it down the feed, drawn or held back
  // * (`holdOdd`), where no card moves and nothing is told of sight
  createEffect(on(() => feed()?.posts(), recountSight, {defer: true}));

  // * The pill over the feed, read further down: For you's refresh brought posts above (no count, it has no read mark),
  // * Added has unread ones above, or newer ones than a refresh could bring, which the feed is read anew for
  const newPosts = createMemo((): {count?: number, reload?: boolean} | undefined => {
    const current = feed();
    if(!current || current.query) {
      return;
    }

    if(current.tab === 'added' && current.hasNewer()) {
      return {reload: true};
    }

    // * what is not drawn is not new to anyone
    const above = current.posts().slice(0, firstInSight()).filter((post) => isShown(post, current) && !dismissalOf(post));
    if(current.tab === 'forYou') {
      const freshKeys = freshKeysOf(current);
      return above.some((post) => freshKeys.has(post.key)) ? {} : undefined;
    }

    current.readPosition();
    const count = above.filter((post) => current.isUnread(post)).length;
    // * the newest held back (`holdOdd`) are new here all the same, read or not
    return count ? {count} : above.some((post) => held().has(post.key)) ? {} : undefined;
  });

  const onNewPosts = (e?: MouseEvent) => {
    const current = feed();
    // * with the keyboard layer the focus goes with the button: to the feed's first post (the newest), the search where
    // * there is none
    // * once the feed read anew is drawn, and only where the focus is still the button's (or nowhere): one the user moved
    // * meanwhile stays where it is
    const button = e?.currentTarget as HTMLElement;
    const doc = content.ownerDocument;
    const hadFocus = Modes.a11y && !!button && doc.activeElement === button;
    if(fresh()?.of === current) setFresh(undefined);
    drawHeld();
    const read = newPosts()?.reload ? reloadFeed(current) : Promise.resolve();

    // * as the chat list goes to its top: the app's curve and time, none at the reduced level. A place kept over posts
    // * come above lets go: it would pull the list back down
    releaseScrollAnchor?.();
    fastSmoothScrollToStart(scrollable, 'y');
    if(hadFocus) read.catch(noop).then(() => requestAppWindowFrame(() => {
      const active = doc.activeElement;
      if(feed() !== current || (active && active !== doc.body && active !== button && active.isConnected)) return;
      focusFirstCard();
    }));
  };
  // * with the keyboard layer: the focus to the feed's first card, drawn again where it was put away (`putAwayFar`) — not
  // * the first of those drawn, far down the feed — or to the search where there is none
  const focusFirstCard = () => {
    const key = untrack(items)[0]?.key;
    if(key) bringBack([key]);
    focusCardOrSearch(key ? cardOf(key) : undefined);
  };

  // * The feed's newest: For you's next batch from the top, Added read anew from its newest post, a search asked again;
  // * the list goes back to its top. The arrow turns while it loads, at least once, and stops where a turn ends
  const refresh = async() => {
    const current = feed();
    if(!current) {
      return;
    }

    // * to the top as the New posts pill goes there, as the chat list goes to its top (`onNewPosts`): the newest coming
    // * on the way are shown from the top all the same (`keepScrollAnchor`)
    releaseScrollAnchor?.();
    drawHeld();
    const scroll = scrollingToTop = Promise.resolve(fastSmoothScrollToStart(scrollable, 'y')).catch(noop).finally(() => {
      if(scrollingToTop === scroll) scrollingToTop = undefined;
    });
    spinUntil = Date.now() + REFRESH_MIN_SPIN;
    ++spins;
    setRefreshing(true);
    if(current.query) {
      dropFeeds((other) => other === feedKey());
      showFeed();
    } else if(current.tab === 'added') {
      reloadFeed(current);
    } else {
      refreshFeed(current, true);
    }
  };
  createEffect(on(() => !!(feed()?.loading() || feed()?.refreshing()), (loading) => {
    if(loading || !refreshing()) {
      return;
    }

    // * only the refresh that is turning it stops it: one pressed meanwhile turns it on; and where the turn will not end
    // * (animations off meanwhile), by a turn's time
    const spin = spins;
    const stop = () => spin === spins && setRefreshing(false);
    if(!liteMode.isAvailable('animations')) {
      stop();
      return;
    }

    setTimeout(() => {
      refreshIcon.addEventListener('animationiteration', stop, {once: true});
      setTimeout(stop, REFRESH_TURN);
    }, Math.max(0, spinUntil - Date.now()));
  }));

  /**
   * Compact and expanded swap what the feed is made of. The post in the middle of the screen stays in sight,
   * and the change goes through a zoom about the middle of what is in sight: expanding, the compact grid
   * grows away and the posts come up to their size; collapsing, the other way. Once per press, so the layout
   * is read there and then.
   */
  let switching = false;
  const toggleMode = async() => {
    if(switching) {
      return;
    }

    switching = true;
    const sessionManagers = managers;
    const toExpanded = !expanded();
    const direction: NewsZoomDirection = toExpanded ? 'in' : 'out';
    // * at the feed's top it stays at the top
    const restoreAnchor = scrollable.scrollTop >= 1 ? captureFeedAnchor() : undefined;
    // * the other tab opens at its top in the view it was not read in
    tabAnchors.clear();

    // * The feed's window zooms, about its middle — what is in sight — not what it scrolls: the place is kept while the
    // * new view comes in, as posts above grow (`holdScrollAnchor`), and a zoom of what scrolls would carry each such
    // * correction in as a slide
    const away = zoomAway(scrollable, direction);
    // * the posts' bubbles are drawn while the feed goes, those that come in sight first, and those are waited for a
    // * while: the expanded cards come with them; the rest are drawn after. The feed stays gone meanwhile (the animation
    // * holds its end), and is let go only with the other view in its place
    let drawn: Promise<void>;
    if(toExpanded) {
      const list = untrack(posts);
      const at = Math.max(0, list.findIndex((post) => post.key === restoreAnchor?.key));
      drawn = prepareBubbles(list.slice(Math.max(0, at - BUBBLES_ABOVE), at + BUBBLES_AT_ONCE), true).catch(noop);
      // * not the old account's posts in the next one's chat, where it switched meanwhile
      drawn.then(() => isLeft(sessionManagers) ? undefined : prepareBubbles(list, true)).catch(noop);
    }

    await away?.finished.catch(noop);
    if(drawn) await withTimeout(drawn, BUBBLES_WAIT);
    // * the account switched meanwhile: the feed is the next one's, and so is the view to keep
    if(isLeft(sessionManagers)) {
      away?.cancel();
      switching = false;
      return;
    }

    lazyLoadQueue.clear();
    setExpanded(toExpanded);
    away?.cancel();
    // * The posts above go on changing a moment after (the bubbles drawn after those in sight, one late shown by its text
    // * first): what is in sight keeps its place through that, as when posts come above it, until the feed is touched —
    // * as each change is laid out, the zoom coming in included
    if(restoreAnchor) {
      putBackFeedAnchor(restoreAnchor);
    }

    zoomArrive(scrollable, direction);
    switching = false;
  };

  // * On a touch screen the tabs are swiped through over the feed, as the chat list's folders are (for you, then Added)
  onMount(() => {
    if(!IS_TOUCH_SUPPORTED) return;
    const swipes = handleTabSwipe({
      element: scrollable,
      onSwipe: (xDiff) => {
        const next: NewsTab = xDiff < 0 ? 'added' : 'forYou';
        if(next !== untrack(tab)) switchTab(next);
      }
    });
    onCleanup(() => swipes.removeListeners());
  });

  // * A pinch over the feed switches the view, as the iOS client's does: apart expands, together compacts. A trackpad's
  // * pinch comes as the wheel with Ctrl, which is also how Ctrl with a mouse's wheel goes — the browser's own zoom, taken
  // * over the feed only
  onMount(() => {
    let pinched = 0, pinchEnd: number;
    const onPinch = (e: WheelEvent) => {
      if(!e.ctrlKey) {
        return;
      }

      e.preventDefault();
      clearTimeout(pinchEnd);
      pinchEnd = window.setTimeout(() => pinched = 0, PINCH_END);
      pinched += e.deltaY;
      if(switching || Math.abs(pinched) < PINCH_STEP) {
        return;
      }

      const toExpanded = pinched < 0;
      pinched = 0;
      if(toExpanded !== expanded()) toggleMode();
    };
    subscribeOn(scrollable)('wheel', onPinch, {passive: false});
    onCleanup(() => clearTimeout(pinchEnd));
  });

  // * The arrows step through the feed, as a reader's do: Down brings the next post's top up under the header, where the
  // * first one stands at the feed's top, Up the one before — in the compact grid a row at a time, its cells standing
  // * level. Not while typing, nor with focus outside the island (the chat list has arrows of its own), nor under a
  // * window or a menu over it.
  const topRoom = () => parseFloat(getComputedStyle(content.parentElement).paddingTop);
  // * as the app glides to what it shows: its curve and time, none at the reduced level
  const glideToTop = (element: HTMLElement, room = topRoom()) => {
    releaseScrollAnchor?.();
    fastSmoothScroll({container: scrollable, element, position: 'start', margin: room});
  };

  const stepPost = (step: 1 | -1) => {
    const room = topRoom();
    const line = scrollable.getBoundingClientRect().top + room;
    const posts = Array.from(content.querySelectorAll<HTMLElement>('[data-news-key]'));
    if(step < 0) posts.reverse();
    const target = posts.find((element) => {
      const top = element.getBoundingClientRect().top;
      return step > 0 ? top > line + 1 : top < line - 1;
    });
    if(!target) {
      return false;
    }

    glideToTop(target, room);
    if(Modes.a11y) {
      focusNewsControl(target);
    }

    return true;
  };

  createEffect(() => {
    if(!visible()) {
      return;
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if((e.key !== 'ArrowDown' && e.key !== 'ArrowUp') || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) {
        return;
      }

      // * nor under something over the app: the media viewer, a popup
      if(overlaid()) {
        return;
      }

      // * of the window the app is in now: the tab's, or its Picture-in-Picture window's
      const doc = island.ownerDocument;
      const active = doc.activeElement as HTMLElement;
      // * nor where the focus takes the arrows itself: a slider (an audio post's seek)
      if(
        (active && active !== doc.body && !island.contains(active)) ||
        isTargetAnInput(active) ||
        active?.closest('input[type="range"], [role="slider"]') ||
        contextMenuController.isOpened()
      ) {
        return;
      }

      if(stepPost(e.key === 'ArrowDown' ? 1 : -1)) {
        e.preventDefault();
      }
    };

    onCleanup(bindActiveWindowListener((win) => win.document, 'keydown', onKeyDown));
  });

  // * The tabs change by a slide, a tenth of the feed's width with a fade: the feed going moves away from the tab
  // * chosen, the one coming in from its side — mirrored right to left. Each tab keeps where it was read to, by its post
  // * (`captureFeedAnchor`): a feed drawn again is of other heights than it was left at, and has had posts come since. The
  // * view switching forgets it (`toggleMode`), and a post that is gone with it: the tab opens at its top
  const tabAnchors = new Map<NewsTab, ReturnType<typeof captureFeedAnchor>>();
  // * another account's tabs open at their tops: what they were read to is the one left's
  subscribeOn(rootScope)('account_switched', () => tabAnchors.clear());
  let tabSwitch = 0;
  const switchTab = async(next: NewsTab) => {
    const id = ++tabSwitch;
    const forward = tabIndex(next) > tabIndex(tab());
    const side = (forward ? -1 : 1) * (I18n.getIsRTL() ? -1 : 1) as 1 | -1;
    // * of the tab's own feed only: a search shown is either tab's, and keeps none
    if(!query()) tabAnchors.set(tab(), scrollable.scrollTop >= 1 ? captureFeedAnchor(true) : undefined);

    const away = slideAway(content, side);
    if(away) {
      await away.finished.catch(noop);
      away.cancel();
      // * a tab chosen meanwhile takes over
      if(id !== tabSwitch) {
        return;
      }
    }

    // * the outgoing tab's way to its top (New posts, a refresh) stops, and the tab coming opens at its top: where it was
    // * left, or at its read mark as Added is first seen, either put as it comes
    cancelAnimationByKey(scrollable);
    scrollable.scrollTop = 0;
    setTab(next);
    const anchor = query() ? undefined : tabAnchors.get(next);
    // * the hold of the tab left goes with it
    anchor ? putBackFeedAnchor(anchor) : releaseScrollAnchor?.();
    slideArrive(content, -side as 1 | -1);
  };

  // * A post said not to be of interest is left in its place as a block that asks for more (`NewsDismissedPost`); a
  // * channel whose posts are said not to be shown leaves the feed, but for that block, and the feeds read it no further
  const [dismissed, setDismissed] = createSignal<ReadonlyMap<string, NewsDismissal>>(new Map());
  // * kept for the account, and in the settings, which show them again
  const hiddenChannels = createMemo(() => new Set(appState.newsHiddenChannels ?? []));
  const isChannelShown = (peerId: PeerId) => !hiddenChannels().has(peerId);
  // * none of its parts of a channel hidden: a For you group may have posts of several. Hidden from For you alone, as
  // * on iOS: Added is the channels joined, and a search finds what it finds
  const isShown = (post: NewsPost, of: Pick<NewsFeed, 'tab' | 'query'>) => of?.tab !== 'forYou' || !!of.query ||
    post.parts.every((part) => isChannelShown(part.peerId));
  // * what was said of a post is said in For you, and stays there: the same post in Added or found by a search is shown
  const dismissalOf = (post: NewsPost, of = feed()) => of?.tab === 'forYou' && !of.query ? dismissed().get(post.key) : undefined;
  // * The posts shown: one said not to be of interest as what is left of it, till that has gone; a channel's hidden
  // * meanwhile fading out one by one (`lingering`) till each has
  const [lingering, setLingering] = createSignal<ReadonlySet<string>>(new Set());
  const posts = createMemo(() => {
    const current = feed();
    return (current?.posts() ?? []).filter((post) => {
      const dismissal = dismissalOf(post, current);
      return dismissal ? !dismissal.gone : isShown(post, current) || lingering().has(post.key);
    });
  });

  // * What a news widget shows: the tab's own feed as it is here, whatever is searched meanwhile — kept while a search
  // * is shown (`showFeed`), and read again when a feed is made anew (a refresh, another account). None while its first
  // * page is on its way: the widget waits for them then, rather than says there are none
  createEffect(() => {
    feed();
    const tabFeed = feeds.get(tabFeedKey(tab()));
    const list = tabFeed?.posts();
    setNewsPosts(!list || (!list.length && tabFeed.loading()) ?
      undefined :
      list.filter((post) => !dismissalOf(post, tabFeed) && isShown(post, tabFeed)));
  });
  onCleanup(() => setNewsPosts(undefined));

  // * A post and what is left of it taking each other's place: the one coming comes in from the other's height. With
  // * the keyboard layer the focus goes along, to the first control of what came
  const swapPost = (key: string, change: () => void, faded = true, focus = faded) => {
    const fromHeight = cardOf(key)?.offsetHeight;
    change();
    const element = cardOf(key);
    if(!element || fromHeight === undefined) {
      return;
    }

    // * Its height is read in the frame, before that is drawn: a post's bubble goes in a moment after the post. And just
    // * put in, a post or a cell is of `content-visibility: auto`'s guess at its size till a frame has drawn it: laid out
    // * whole until it has swapped in — contained as `auto` contains what it draws, or its height is another
    Object.assign(element.style, {contentVisibility: 'visible', contain: 'layout style paint'});
    const settle = () => {
      element.style.removeProperty('content-visibility');
      element.style.removeProperty('contain');
    };
    requestAppWindowFrame(() => {
      const swap = element.isConnected && swapIn(element, fromHeight, faded);
      swap ? swap.finished.catch(noop).then(settle) : settle();
    });
    // * once the menu it may have been asked from has gone, and given the focus back to its opener, which is gone too;
    // * only where the focus was lost so — one the user has put elsewhere meanwhile (typing a search) stays there
    if(Modes.a11y && focus) doubleAppWindowFrame().then(() => {
      const active = element.ownerDocument.activeElement;
      const lost = !active || active === element.ownerDocument.body || !active.isConnected || element.contains(active);
      if(lost && element.isConnected) focusNewsControl(element);
    });
  };

  // * With the keyboard layer, a card drawn anew while a control of it had the focus (its post edited, read anew) gives
  // * the focus to the same control of the new one — of the same kind (its first class), the same of its kind (a picture of
  // * an album), whatever came before it (a "Show more"); the card's first where that one is gone. A card gone (deleted,
  // * restricted) gives it to the card after it, or before it, as they stood — the search where none is left. Not where
  // * the focus went elsewhere: only where it went with the card
  let focusedInCard: {element: HTMLElement, key: string, kind: string, index: number, neighbours: string[]};
  onMount(() => {
    if(!Modes.a11y) return;
    const onFocusIn = (e: FocusEvent) => {
      const element = e.target as HTMLElement;
      const card = element.closest<HTMLElement>(CARD);
      if(!card) {
        focusedInCard = undefined;
        return;
      }

      const cards = Array.from(content.querySelectorAll<HTMLElement>(CARD));
      const at = cards.indexOf(card);
      focusedInCard = {
        element,
        key: keyOf(card),
        kind: element.classList[0],
        index: newsControlsOfKind(card, element.classList[0]).indexOf(element),
        neighbours: [cards[at + 1], cards[at - 1]].filter(Boolean).map(keyOf)
      };
    };
    subscribeOn(content)('focusin', onFocusIn);
  });
  createEffect(on(posts, () => {
    const was = focusedInCard;
    if(!Modes.a11y || !was || was.element.isConnected) return;
    const doc = content.ownerDocument, active = doc.activeElement;
    if(active && active !== doc.body && active.isConnected) return;
    // * the card's, where it still has one to take it — not the confirmation of what more was said, which has none
    const card = cardOf(was.key);
    if(card && focusNewsControl(card, newsControlsOfKind(card, was.kind)[was.index])) {
      return;
    }

    focusCardOrSearch(was.neighbours.map(cardOf).find(Boolean));
  }, {defer: true}));

  const setDismissal = (key: string, dismissal: NewsDismissal | undefined) => {
    const next = new Map(dismissed());
    dismissal ? next.set(key, dismissal) : next.delete(key);
    setDismissed(next);
  };

  const setChannelMuted = (peerId: PeerId, muted: boolean) => {
    const next = new Set(hiddenChannels());
    muted ? next.add(peerId) : next.delete(peerId);
    setNewsHiddenChannels(managers, [...next]);
  };

  // * One action timed at a time, as on iOS — a link, Instant View, the media viewer — from the press till News is seen
  // * again, which sends it with how long that took: untimed where nothing came over News within a while, and as it
  // * stands where another action comes first. It is told as it starts, held (`reportEvent`'s `held`): one the tab
  // * goes in the middle of is still sent, untimed
  // * Told and sent through the account's own managers (`through`): ended as the tab switches accounts, it still goes
  // * through those of the account it was told in
  let timed: {event: NewsFeedEvent, id: Promise<string | number>, through: typeof accountManagers, at: number, covered: boolean, timeout: number};
  const endTimed = (duration?: number) => {
    if(!timed) return;
    clearTimeout(timed.timeout);
    const {id, through} = timed;
    timed = undefined;
    id.then((id) => through.appNewsManager.releaseEvent(id, duration));
  };
  createEffect(on(reading, (seen) => {
    if(!timed) return;
    if(!seen) timed.covered = true;
    else if(timed.covered) endTimed(Date.now() - timed.at);
  }, {defer: true}));
  onCleanup(() => endTimed());

  // * the list a feed is, as its events and reads tell it
  const surfaceOf = (of: NewsFeed) => of?.query ? 'search' : of?.tab === 'added' ? 'added' : 'feed';
  // * what was done with a post, for what For you recommends: where it was done, and the recommendation it came in
  // * `about`: the post's part the event is about — its first, but for a channel hidden, the one whose channel it is
  // * the recommendation named is the one the post it is about came in (a part joining the card later came in another)
  // * `isTimed`: timed till News is seen again (above)
  const reportEvent = (post: NewsPost, action: string, kind?: string, about = post.parts[0], isTimed?: boolean) => {
    const current = untrack(feed);
    const recommendation = current?.recommendationOf(about);
    const event: NewsFeedEvent = {
      peerId: about.peerId,
      mid: about.mid,
      action,
      surface: surfaceOf(current),
      kind
    };
    if(recommendation?.id !== undefined) {
      Object.assign(event, {
        recommendation_id: recommendation.id,
        recommendation_rank: recommendation.rank,
        recommendation_role: 'preview'
      });
    }

    endTimed();
    if(!isTimed) {
      managers.appNewsManager.reportEvent(event);
      return;
    }

    const through = accountManagers;
    timed = {
      event,
      id: through.appNewsManager.reportEvent(event, true),
      through,
      at: Date.now(),
      covered: false,
      timeout: window.setTimeout(() => timed?.event === event && !timed.covered && endTimed(), TIMED_COVER_WAIT)
    };
  };

  // * Interesting and Not Interested go to the server as they are said; Undo takes Not Interested back
  // * a post's votes go one after another: Undo never overtakes the Not Interested it takes back
  const votes = new Map<string, Promise<unknown>>();
  // * `undoes`: the vote it takes back (a dismissal's), which it is sent after — and not at all where that one was not
  // * taken. A post's votes go one after another, whichever that is
  const getVoteTarget = (post: NewsPost): NewsDismissal['target'] => ({peerId: post.parts[0].peerId, mid: post.parts[0].mid});
  // * `target`: the post it is about — the card's first part, its channel's and its id (a group's text may be of another
  // * channel), or for an Undo the one Not Interested was said of. One gone since has nothing to take back on the server
  const vote = (post: NewsPost, like: boolean, undoes?: Promise<unknown>, target: NewsDismissal['target'] = getVoteTarget(post)) => {
    const sessionManagers = managers;
    const before: Promise<unknown> = votes.get(post.key) ?? Promise.resolve();
    const parts = post.parts.map((part) => makeFullMid(part));
    const gone = !post.parts.some((part) => part.peerId === target.peerId && part.mid === target.mid);
    const send = () => gone ?
      sessionManagers.appNewsManager.forgetDismissal(parts) :
      sessionManagers.appNewsManager.votePost(target.peerId, target.mid, like, parts);
    const sent = before.catch(noop).then(() => undoes ? undoes.then((taken) => taken ? send() : true, () => true) : send());
    // * kept as the last: Undo asks it whether there is anything to take back
    votes.set(post.key, sent);
    return sent;
  };
  // * a vote's failure is said, and its change taken back, only in the account it was made in
  const isLeft = (sessionManagers: typeof managers) => isSessionLeaving(getManagersSession(sessionManagers));
  // * `failed` where the server did not take the vote, said so or failing; `taken` where it did
  const whenVoted = (sent: Promise<unknown>, failed: (err?: ApiError) => void, taken?: () => void) =>
    sent.then((ok) => ok ? taken?.() : failed(), failed);
  const sayVoteFailed = (err: ApiError | undefined, sessionManagers: typeof managers) =>
    toastError(err, 'news: the vote was not taken', sessionManagers);

  // * Not Interested stands as it is said, and is taken back where the server did not take it: the post again, and why
  const dismiss = (post: NewsPost) => {
    const sessionManagers = managers;
    const sent = vote(post, false);
    swapPost(post.key, () => setDismissal(post.key, {vote: sent, target: getVoteTarget(post)}));
    const failed = (err?: ApiError) => {
      if(isLeft(sessionManagers)) return;
      // * taken back but where its channel was hidden meanwhile (kept, which its Undo takes back)
      const now = dismissed().get(post.key);
      if(now?.vote === sent && now.reason !== 'channel') swapPost(post.key, () => setDismissal(post.key, undefined));
      sayVoteFailed(err, sessionManagers);
    };
    whenVoted(sent, failed);
  };
  // * Undo takes back Not Interested, which every answer after it stood on, and the channel hidden by one
  // * as it is said, and said again where the server did not take it: the post is out again, as it was
  const undoDismissal = (post: NewsPost) => {
    const previous = dismissed().get(post.key);
    swapPost(post.key, () => batch(() => {
      if(previous?.reason === 'channel') {
        setChannelMuted(previous.channel, false);
      }

      setDismissal(post.key, undefined);
    }));

    const sessionManagers = managers;
    const failed = (err?: ApiError) => {
      if(isLeft(sessionManagers)) return;
      if(previous && !dismissed().get(post.key)) swapPost(post.key, () => batch(() => {
        if(previous.reason === 'channel') setChannelMuted(previous.channel, true);
        setDismissal(post.key, previous);
      }));
      sayVoteFailed(err, sessionManagers);
    };
    whenVoted(vote(post, true, previous?.vote ?? Promise.resolve(true), previous?.target), failed);
  };
  // * What more was said is confirmed in the post's place, with no Undo, as on iOS: a channel hidden has its other posts
  // * in sight fade out one by one (the rest are gone at once), then the confirmation goes, and the post with it
  const confirmChoice = (post: NewsPost, others: string[]) => {
    // * only what is still going, in the feed it goes from: not a post brought back meanwhile (its vote not taken), nor
    // * the same post in another feed shown since — a fade holds its end
    const of = untrack(feed);
    const fadeOut = (key: string, going: () => boolean, gone: () => void) => {
      const element = untrack(feed) === of && going() ? cardOf(key) : undefined;
      const fading = element && fadeAway(element);
      fading ? fading.finished.then(gone, gone) : gone();
    };
    others.forEach((key, index) => setTimeout(() => fadeOut(key, () => lingering().has(key), () => setLingering((keys) => {
      const next = new Set(keys);
      next.delete(key);
      return next;
    })), FEEDBACK_OTHERS_DELAY + index * FEEDBACK_OTHERS_STEP));
    const leaveAfter = Math.max(FEEDBACK_LEAVE_MIN, FEEDBACK_OTHERS_DELAY + others.length * FEEDBACK_OTHERS_STEP + FEEDBACK_LEAVE_AFTER);
    setTimeout(() => fadeOut(post.key, () => !!dismissed().get(post.key)?.reason, () => {
      const now = dismissed().get(post.key);
      if(now?.reason) setDismissal(post.key, {...now, gone: true});
    }), leaveAfter);
  };
  // * the channel of the post as it is shown — the one named — is the one hidden
  const hideChannel = (post: NewsPost) => {
    const channel = post.message.peerId;
    const others = posts()
    .filter((other) => other !== post && !dismissalOf(other) && other.parts.some((part) => part.peerId === channel))
    .map((other) => other.key)
    .filter((key) => {
      const element = cardOf(key);
      return element && isInSight(element);
    });
    swapPost(post.key, () => batch(() => {
      reportEvent(post, 'hide_channel', undefined, post.message);
      setLingering((keys) => new Set([...keys, ...others]));
      setDismissal(post.key, {...dismissed().get(post.key), reason: 'channel', channel});
      setChannelMuted(channel, true);
    }), false, true);
    confirmChoice(post, others);
  };
  const hideSimilar = (post: NewsPost) => {
    swapPost(post.key, () => {
      setDismissal(post.key, {...dismissed().get(post.key), reason: 'similar'});
    }, false, true);
    confirmChoice(post, []);
  };

  // * The feed's ads, where the server says they go (`placeNewsAds`): each, once seen, stays after the post it was put
  // * after for as long as the feed is; one not seen yet goes where the slots say, as on iOS. None among what is searched
  let adAnchors = new WeakMap<NewsFeed, {version: number, anchors: Map<string, NewsAdAnchor>}>();
  // * the ads seen, by key (`onAdShown`)
  const seenAds = new Set<string>();
  const placedItems = createMemo(() => {
    const list = posts();
    const current = feed();
    if(!current || current.query) {
      return list;
    }

    // * a feed read anew places its ads anew
    let placing = adAnchors.get(current);
    if(placing?.version !== current.adsVersion()) adAnchors.set(current, placing = {version: current.adsVersion(), anchors: new Map()});
    placing.anchors.forEach((_, key) => seenAds.has(key) || placing.anchors.delete(key));
    const placed = placeNewsAds(list.map((post) => post.key), current.ads(), current.adRule(), placing.anchors);
    return list.flatMap((post): NewsItem[] => placed.has(post.key) ? [post, placed.get(post.key)] : [post]);
  });
  // * Added opens at its read mark once per feed (`placeAtReadMark`): the card it was put at, or is to be put at (its
  // * `readAnchor`) till it is
  const placedAtReadMark = new WeakSet<NewsFeed>();
  const [openedAt, setOpenedAt] = createSignal<{of: NewsFeed, key: string}>();
  const readMarkKey = () => {
    const current = feed();
    if(current?.tab !== 'added' || current.query) return;
    const placed = openedAt();
    return placed?.of === current ? placed.key : current.readAnchor();
  };
  // * what is drawn: all but what is held back (`holdOdd`) — but the card Added opens at, which has to be drawn to be put
  // * there (`placeAtReadMark`). In the grid, while more comes after it, its last row is drawn whole too
  // * (`getNewsWholeRows`) — but the row Added opens at, which is drawn as it is
  const items = createMemo(() => {
    const list = placedItems(), keys = held(), mark = readMarkKey();
    const drawn = keys.size ? list.filter((item) => !keys.has(item.key) || item.key === mark) : list;
    return getNewsWholeRows(drawn, !expanded() && !feed()?.isEnd() ? columns() : 1, mark);
  });
  // * where each card is in the feed, from 1, for those who hear it: they are not all drawn (`putAwayFar`)
  const positions = createMemo(() => new Map(items().map((item, index) => [item.key, index + 1])));

  // * "What are you interested in?" stands where the server put it among For you's posts — after a post, or at the top
  const segments = createMemo((): [NewsItem[], NewsItem[]] | undefined => {
    const current = feed();
    const after = current?.query ? undefined : current?.interestsAfter();
    if(after === undefined) {
      return;
    }

    // * its post not shown (its channel hidden): after the nearest one before it that is, or at the top
    const list = items();
    let at = 0;
    if(after !== null) {
      const all = current.posts(), index = all.findIndex((post) => post.key === after);
      const drawn = new Set(list.map((item) => item.key));
      const anchor = all.slice(0, index + 1).reverse().find((post) => drawn.has(post.key));
      at = anchor ? list.findIndex((item) => item.key === anchor.key) + 1 : 0;
    }

    // * after the post's ad, if it has one; at the end of a row of the grid, or it would leave the row part empty
    if(list[at] && isNewsAd(list[at])) ++at;
    if(!expanded()) at -= at % columns();
    return [list.slice(0, at), list.slice(at)];
  });
  const firstItems = () => segments()?.[0] ?? items();
  const restItems = () => segments()?.[1] ?? [];

  // * The question asked at the top of the feed until it is answered: whether posts in other languages are translated —
  // * asked once some posts are in other languages, while the feed may be translated; and, translated, which languages
  // * not to translate, offered as they were asked (`askedLanguages`), until Done. An answer shows where it can be changed
  const [translationPicking, setTranslationPicking] = createSignal(false);
  const [askedLanguages, setAskedLanguages] = createSignal<ReadonlyMap<TranslatableLanguageISO, number>>();
  // * each post's worked out once (`mapArray`): a page coming in, or a post's language found, works out no other post's.
  // * None once the question is answered
  const postLanguages = mapArray(
    () => appSettings.news.translate === undefined && translator.canTranslateFeed() ? posts() : [],
    (post) => createMemo(() => translator.getForeignLanguages([post]).keys().next().value)
  );
  const feedLanguages = createMemo(() => {
    const counts = new Map<TranslatableLanguageISO, number>();
    for(const languageOf of postLanguages()) {
      const language = languageOf();
      if(language) counts.set(language, (counts.get(language) || 0) + 1);
    }

    return counts;
  });
  const askTranslation = () => translationPicking() || (
    appSettings.news.translate === undefined &&
    !query() &&
    [...feedLanguages().values()].reduce((sum, count) => sum + count, 0) >= TRANSLATION_ASK_POSTS
  );

  // * the answer is kept as it is given; the languages after it stay until News is opened again
  // * with the keyboard layer, the focus goes on from an answer that goes: to the languages it brings, or to the feed
  const focusAfterPrompt = (focus: () => void) => Modes.a11y && requestAppWindowFrame(() => focus());

  const translateFeed = () => {
    batch(() => {
      setAskedLanguages(feedLanguages());
      setTranslationPicking(true);
      setAppSettings('news', 'translate', true);
    });
    showSaved();
    focusAfterPrompt(() => (content.querySelector<HTMLElement>(`.${styles.interest}`) ?? inputSearch.input).focus({preventScroll: true}));
  };

  // * the languages not to translate, answered with picks, stay while News is seen, the picks kept as they are made, and
  // * are gone once it is opened again
  createEffect(on(isNewsOpen, (open) => {
    if(!open) {
      setTranslationPicking(false);
    }
  }, {defer: true}));

  // * an answer, here or in the settings: "Settings saved", over the gear that opens them
  let settingsButton: HTMLElement;
  const showSaved = () => {
    if(!settingsButton?.isConnected || !visible()) {
      return;
    }

    const title = i18n('News.Settings.Saved');
    title.classList.add('text-bold');
    showTooltip({
      element: settingsButton,
      container: island,
      vertical: 'bottom',
      paddingX: 12,
      textElement: title,
      subtitleElement: i18n('News.Settings.Saved.Text'),
      auto: true
    });
  };

  // * the settings' screen loaded while News is seen, before the gear is pressed: it opens at once
  createEffect(() => visible() && import('@components/news/settingsTab').then(({preloadNewsSettings}) => preloadNewsSettings(), noop));

  // * one window at a time: a press while it loads, or while it is open, opens no second
  let settingsOpen = false;
  const openSettings = async() => {
    if(settingsOpen) return;
    settingsOpen = true;
    const sessionManagers = managers;
    try {
      const {default: showNewsSettings} = await import('@components/news/settingsTab');
      // * not where News was left while it loaded (closed, a chat opened over it)
      if(!untrack(visible) || isLeft(sessionManagers)) {
        settingsOpen = false;
        return;
      }

      await showNewsSettings({
        managers: sessionManagers,
        feedLanguages: untrack(() => translator.getForeignLanguages(posts())),
        canTranslateFeed: untrack(translator.canTranslateFeed),
        // * News still seen as the window is ready: not over a chat opened from a post meanwhile, nor another account's
        canShow: () => untrack(visible) && !isLeft(sessionManagers),
        onSaved: showSaved,
        onClose: () => settingsOpen = false
      });
    } catch(err) {
      settingsOpen = false;
      throw err;
    }
  };

  const topPrompt = () => (
    <Show when={askTranslation()}>
      <NewsTranslationPrompt
        picking={translationPicking()}
        language={translator.language()}
        feedLanguages={() => askedLanguages() ?? feedLanguages()}
        onTranslate={translateFeed}
        onNotNow={() => {
          setAppSettings('news', 'translate', false);
          showSaved();
          focusAfterPrompt(focusFirstCard);
        }}
      />
    </Show>
  );

  // * the first picks of a visit say where they can be changed
  let interestsSaved = false;
  createEffect(on(isNewsOpen, () => interestsSaved = false));
  const interestsPrompt = () => (
    <Show when={segments()}>
      <NewsInterests
        managers={() => managers}
        loadPromises={firstPagePromises}
        onSaved={() => {
          if(!interestsSaved) {
            interestsSaved = true;
            showSaved();
          }

          // * the server recommends by the picks now: For you with no post has nothing to lose by asking again
          const forYou = feeds.get(tabFeedKey('forYou'));
          if(forYou && !forYou.posts().length) refreshFeed(forYou);
        }}
      />
    </Show>
  );

  // * Silhouettes enough to fill the island while its first page loads — as many rows as its height takes, as many to
  // * a row as the grid has columns — and a row of them under the list for each next page. Measured once, as the
  // * loading starts.
  const skeletonCount = () => {
    // * the island not laid out yet, as it is put together: the window's height stands in for its own, and two
    // * columns for the grid's, which at worst draws more than is seen
    const laidOut = scrollable?.isConnected;
    const height = laidOut ? scrollable.clientHeight : innerHeight;
    const across = expanded() ? 1 : laidOut ? columns() : 2;
    if(posts().length) {
      return across;
    }

    const rows = Math.ceil(height / (expanded() ? SKELETON_POST_HEIGHT : SKELETON_CELL_HEIGHT));
    return Math.max(1, rows) * across;
  };

  // * The silhouettes: while a page loads and the island is seen, as many as were measured as it started. As the page
  // * comes they stay a moment — over the news coming in where they stood, fading out as those fade in (below) — and
  // * go once they have; a page of nothing, or no animations, takes them at once. The first page's keep them till it is
  // * in (`revealFirstPage`), whatever loads meanwhile
  const [skeleton, setSkeleton] = createSignal<{count: number}>();
  let skeletonGroup: HTMLElement, skeletonLeaving: Animation;
  // * what the first page's cards being made wait for (their avatars, the topics of For you's question), while they do
  let firstPagePromises: Promise<any>[];
  const loadingSeen = () => !!feed()?.loading() && visible();
  createEffect(on(loadingSeen, (loading) => {
    if(revealing()) {
      return;
    }

    if(loading) {
      skeletonLeaving?.cancel();
      skeletonLeaving = undefined;
      setSkeleton({count: untrack(skeletonCount)});
      if(!untrack(posts).length) firstPagePromises = [];
      return;
    }

    // * after the news' own effect, which may have taken the silhouettes over them; a first page of nothing waits for
    // * nothing more
    queueMicrotask(() => {
      if(untrack(revealing)) return;
      firstPagePromises = undefined;
      skeletonLeaving || setSkeleton(undefined);
    });
  }));

  /**
   * Added opens at its read mark, as on iOS: the post it opens at (`readAnchor`, the oldest unread of its first page) at
   * the bottom of the screen, the newer ones above it, read on up (`loadNewer` brings what is over the top). Once per
   * feed, as it is first seen — drawn while News was not (closed, a chat over it), as News shows it —, and done only once
   * that card is put there: one not drawn yet (put away) is tried again as the cards change. Nothing of the feed is read
   * before (`markAddedRead`). One with none to open at — read anew, none of its first page unread — opens at its top
   */
  const placeAtReadMark = (current: NewsFeed) => {
    if(
      current?.tab !== 'added' || current.query || placedAtReadMark.has(current) || !current.posts().length ||
      !untrack(visible) || !scrollable.clientHeight
    ) {
      return;
    }

    const key = current.readAnchor();
    if(!key) {
      placedAtReadMark.add(current);
      return;
    }

    const card = liveCardBack(key);
    if(!card) return;
    placedAtReadMark.add(current);
    setOpenedAt({of: current, key});
    const box = scrollable.getBoundingClientRect();
    scrollable.scrollTop = Math.max(0, scrollable.scrollTop + (card.getBoundingClientRect().bottom - box.bottom) / getLayoutScale(scrollable, box));
    // * what is in sight from there is read from there
    observeCards(true);
  };
  // * as it is first seen, whichever way: its first page come while News is seen (held unseen meanwhile,
  // * `revealFirstPage`), or come unseen — News closed, a chat over it, the other tab shown — and seen as News or the tab
  // * is shown again (`switchTab` leaves it its place); and again as the cards drawn change, till it is put there
  createEffect(on([feed, items, visible, putAway], () => placeAtReadMark(untrack(feed))));

  // * read up to the top of what Added holds, while newer posts are over it: they come, the screen kept where it is
  const loadNewerNearTop = () => {
    const current = untrack(feed);
    if(current?.tab === 'added' && !current.query && untrack(current.hasNewer) && scrollable.scrollTop < scrollable.clientHeight) {
      current.loadNewer();
    }
  };
  onMount(() => subscribeOn(scrollable)('scroll', loadNewerNearTop, {passive: true}));
  // * and as newer posts are found over it, once the feed is free to read them: a refresh finds them while it still goes
  createEffect(on(() => {
    const current = feed();
    return !!current?.hasNewer() && !current.loading() && !current.refreshing();
  }, (ready) => ready && loadNewerNearTop(), {defer: true}));

  /**
   * The first page, drawn under the silhouettes, is held out of sight till what its cards draw is ready — a second at
   * most, as the chat list waits for its rows — and comes in whole, in one fade, the silhouettes fading out over it
   * where they stood: no card is seen before its avatar, nor the question before its topics
   */
  const revealFirstPage = (waiting: Promise<any>[]) => {
    reveal?.cut();
    const group = untrack(skeleton) && skeletonGroup?.isConnected ? skeletonGroup : undefined;
    // * from this frame on: the page is laid out above them, and they stand where it starts
    const held = content.animate([{opacity: 0}, {opacity: 0}], {fill: 'forwards'});
    const shiftOf = () => getOffsetTopIn(content, scrollable) - getOffsetTopIn(group, scrollable);
    const standing = group && standSkeleton(group, shiftOf());
    const unfollow = group ? followSkeleton(standing, shiftOf, false) : noop;
    setRevealing(true);
    // * once: as what it waits for is in, or cut short (another feed shown meanwhile, which it does not hold unseen)
    const end = () => {
      if(reveal !== current) return false;
      reveal = undefined;
      held.cancel();
      // * seen from now: what is in sight is read, and its ads are seen
      setRevealing(false);
      unfollow();
      return true;
    };
    // * then the next page's row, if one is loading by now
    const next = () => setSkeleton(untrack(loadingSeen) ? {count: untrack(skeletonCount)} : undefined);
    const current = reveal = {
      of: untrack(feed),
      cut: () => {
        if(!end()) return;
        standing?.cancel();
        next();
      }
    };
    withTimeout(Promise.all(waiting), FIRST_PAGE_WAIT).catch(noop).then(() => {
      if(!end()) return;
      const shown = liteMode.isAvailable('animations') && untrack(visible) && !content.ownerDocument.hidden;
      if(shown) fadeInNews(content, 0);
      if(!shown || !group?.isConnected) {
        standing?.cancel();
        next();
        return;
      }

      leaveSkeleton(group, shiftOf, next);
      standing.cancel();
    });
  };
  // * the first page's reveal on its way (`revealFirstPage`)
  let reveal: {of: NewsFeed, cut: () => void};
  createEffect(on(feed, (shown) => reveal && reveal.of !== shown && reveal.cut(), {defer: true}));

  // * The silhouettes going, faded out over what came in their place (`shiftOf` from where they stand) and kept over it
  // * as it moves; `done` once they have, where none came back meanwhile
  const leaveSkeleton = (group: HTMLElement, shiftOf: () => number, done: () => void) => {
    const leaving = skeletonLeaving = fadeOutSkeleton(group, shiftOf());
    const unfollow = followSkeleton(leaving, shiftOf, true);
    leaving.finished.then(() => {
      if(skeletonLeaving === leaving) {
        skeletonLeaving = undefined;
        done();
      }
    }, noop).finally(unfollow);
  };

  /**
   * The silhouettes over what came in their place, kept over it as the feed goes on changing under them while they
   * stand or go: the rest of the page coming in, a batch at a time, and posts growing as their bubbles are drawn. `to`:
   * where they stand, in the list's own px (offsets, as their transform is)
   */
  const followSkeleton = (animation: Animation, to: () => number, fading: boolean) => {
    return observeResize(content, () => moveSkeleton(animation, to(), fading));
  };

  // * News that come in with a page — the first, after the silhouettes, or the next, an ad among them — fade in
  // * where they stand, one a little after another, rather than all in one frame. A list made anew of a feed it
  // * already has (a tab, the view switched) comes with that change's own instead. Only those seen: not a page coming
  // * below the screen, nor one coming while News is covered (a chat over it) or the window is hidden
  let shownFeed: NewsFeed, shownKeys = new Set<string>();
  createEffect(on(items, (list) => {
    const current = feed();
    const fresh = current === shownFeed ? new Set(list.filter((item) => !shownKeys.has(item.key)).map((item) => item.key)) : undefined;
    shownFeed = current;
    shownKeys = new Set(list.map((item) => item.key));
    const waiting = firstPagePromises;
    if(waiting && list.length) {
      firstPagePromises = undefined;
      revealFirstPage(waiting);
      return;
    }

    if(!fresh?.size || !liteMode.isAvailable('animations') || !untrack(visible) || content.ownerDocument.hidden) {
      return;
    }

    let index = 0, first: HTMLElement;
    for(const element of content.querySelectorAll<HTMLElement>('[data-news-key]')) {
      if(fresh.has(element.dataset.newsKey) && isInSight(element)) {
        first ??= element;
        fadeInNews(element, index);
        if(++index === NEWS_IN_COUNT) {
          break;
        }
      }
    }

    // * once per page: where the first of the news stands is where the silhouettes stood
    if(first && skeletonGroup?.isConnected && untrack(skeleton) && !skeletonLeaving) {
      const group = skeletonGroup;
      leaveSkeleton(group, () => getOffsetTopIn(first, scrollable) - getOffsetTopIn(group, scrollable), () => setSkeleton(undefined));
    }
  }, {defer: true}));

  // * not an ad of the account the tab is leaving: what it opens would be the next one's
  const onAdOpen = (ad: SponsoredMessage.sponsoredMessage, media?: boolean) => isLeft(managers) || appImManager.onSponsoredMessageClick(ad, media);
  // * seen while the island is (the cards wait for that)
  // * once for the account, not once for each card it is drawn in (another view, the tab again, a peek)
  const onAdShown = (ad: SponsoredMessage.sponsoredMessage) => {
    const key = getNewsAdKey(ad);
    if(seenAds.has(key)) return;
    seenAds.add(key);
    managers.appMessagesManager.viewSponsoredMessage(ad.random_id).catch(() => seenAds.delete(key));
  };
  // * reported, it goes for good: from where it was put, and from what the feeds have to put — whichever is shown by
  // * the time the report is taken
  const onAdHidden = (ad: SponsoredMessage.sponsoredMessage) => {
    const key = getNewsAdKey(ad);
    // * with the keyboard layer: the card the focus goes on to, the ad's menu having gone with the ad
    if(Modes.a11y) {
      const cards = Array.from(content.querySelectorAll<HTMLElement>('[data-news-key]'));
      const index = cards.findIndex((card) => card.dataset.newsKey === key);
      if(index !== -1) focusAfterAd = (cards[index + 1] ?? cards[index - 1])?.dataset.newsKey ?? '';
      if(!untrack(overlaid)) focusAfterHiddenAd();
    }

    feeds.forEach((other) => {
      adAnchors.get(other)?.anchors.delete(key);
      other.removeAd(key);
    });
  };

  // * once what reported it has gone too (its popup), where the focus was lost with it: the card next to the ad, or the
  // * search where there is none
  let focusAfterAd: string;
  const focusAfterHiddenAd = () => {
    const key = focusAfterAd;
    if(key === undefined) return;
    focusAfterAd = undefined;
    doubleAppWindowFrame().then(() => {
      const doc = island.ownerDocument;
      if(doc.activeElement && doc.activeElement !== doc.body && doc.activeElement.isConnected) return;
      focusCardOrSearch(key ? liveCardOf(key) : undefined);
    });
  };
  createEffect(on(overlaid, (isOverlaid) => !isOverlaid && focusAfterHiddenAd(), {defer: true}));


  const emptyKey = (): LangPackKey => {
    if(query()) return 'News.NothingFound';
    return tab() === 'added' ? 'News.Empty.Added' : 'News.Empty.ForYou';
  };

  // * A post opens its channel at the post. The island stays up over the channel while it is put together, kept
  // * unseen; drawn, the channel fades in where it stands as the island fades out over it. Back — the channel's
  // * cross, Escape — the channel fades out as the island fades back in.
  let island: HTMLElement, unseenChat: Animation, islandFade: Animation;
  // * faded out under an open channel: it fades in again as the channel goes
  let islandHidden = false;

  // * The channel is put together before it is drawn, and its top bar and input stand above the island: from the
  // * tap on it is kept unseen, until it is drawn (`peer_ready`) with its pictures sharp, and comes then. Only the
  // * channel a tap here is opening; any other chat coming ends it, and nothing keeps a chat unseen long either way.
  let opening: PeerId;
  const showChat = () => {
    unseenChat?.cancel();
    unseenChat = undefined;
  };
  const stopOpening = () => {
    opening = undefined;
    showChat();
    setNewsHoldsColumn(false);
  };
  onCleanup(stopOpening);

  // * The chat stands over News: Back and Escape leave it for News, by an entry of its own above News's — the chat
  // * column's own may be there already, below News's. Closed another way, or another chat taking its place, the entry
  // * goes with it; a chat opened over it (a post's comments) leaves it there, for Back from the chat. Opened once the
  // * chats say so (`peer_changed`): one asked for that failed may stand in their stack unopened
  // * the channels whose way back is held now (a chat gone back to, one over it closed, is not given a second), and how
  // * each is let go — all of them as the account switches (its navigation goes, telling no chat), and with News
  const heldWayBack = new Map<PeerId, () => void>();
  const releaseWayBacks = () => [...heldWayBack.values()].forEach((release) => release());
  subscribeOn(rootScope)('account_switched', releaseWayBacks);
  onCleanup(releaseWayBacks);
  const holdWayBack = (peerId: PeerId, opened = false) => {
    const item: NavigationItem = {type: 'im', onPop: (canAnimate) => void appImManager.setPeer({}, canAnimate)};
    const isOpen = () => appImManager.chats.some((chat) => chat.peerId === peerId);
    const release = () => {
      if(heldWayBack.get(peerId) === release) heldWayBack.delete(peerId);
      appImManager.removeEventListener('peer_changed', onChanged);
      appNavigationController.removeItem(item);
    };
    heldWayBack.set(peerId, release);
    const onChanged = () => {
      if(isOpen()) opened = true;
      else release();
    };
    appNavigationController.pushItem(item);
    appImManager.addEventListener('peer_changed', onChanged);
    return {release, opened: () => opened};
  };

  // * with the keyboard layer: the card a post was opened from, and the control of it (a link: of its kind, the how-manyth),
  // * for the focus to come back to as the feed does
  let openedFrom: {key: string, kind?: string, index?: number};
  const onOpen = (post: NewsPost) => {
    // * a card of the account the tab is leaving: its channel and message are not the next one's
    if(isLeft(managers)) return;
    // * the card is the newer word: a link pressed before it opens nothing from News
    forgetLinkTarget();
    if(Modes.a11y) openedFrom = {key: post.key};
    reportEvent(post, 'open_post');
    showChat();
    const peerId = opening = post.message.peerId;
    // * up over the channel opening under it, until the channel comes
    setNewsHoldsColumn(true);
    unseenChat = appImManager.chat?.container.animate([{opacity: 0}], {fill: 'forwards'});
    const wayBack = holdWayBack(peerId);

    // * an opening that never comes to a drawn chat (one that cannot be read) leaves everything as it is, its way back
    // * too where the channel did not open
    // * Slow, it is waited for no longer by the island (it shows what is under it), but its way back stays: the channel
    // * may come yet, or Back closes the opening. Failed, not opened (the chat stack may hold the peer asked for), it goes
    setTimeout(() => opening === peerId && stopOpening(), OPEN_TIMEOUT);
    // * a post For you recommends: the channel's reads carry the recommendation while the visit lasts (`Chat.newsVisit`) —
    // * the one of the message it opens at, which a For you group's other parts may not share
    const recommendation = untrack(feed)?.recommendationOf(post.message);
    Promise.resolve(appImManager.setPeer({
      peerId,
      lastMsgId: post.message.mid,
      fromNews: true,
      newsVisit: recommendation?.id !== undefined ? {mid: post.message.mid, recommendationId: recommendation.id, rank: recommendation.rank} : undefined
    })).catch(() => {
      if(opening === peerId) stopOpening();
      if(!wayBack.opened()) wayBack.release();
    });
  };

  // * A link of a post pressed, told as the iOS client tells it, timed till News is seen again: Instant View for a
  // * telegra.ph page; else a link the app opens itself (a mention, a Telegram link, `target`: a chat it names) or one it
  // * hands to the browser
  const reportLink = (anchor: HTMLElement, target: ReturnType<typeof getNewsLinkTarget>) => {
    const card = anchor?.closest<HTMLElement>('[data-news-key]');
    const post = card && untrack(posts).find((post) => post.key === card.dataset.newsKey);
    if(!post) return;
    let url: URL;
    try {
      url = new URL((anchor as HTMLAnchorElement).href);
    } catch(err) {}

    if(url && matchUrlHost(url, INSTANT_VIEW_HOSTS)) {
      reportEvent(post, 'open_iv', undefined, undefined, true);
      return;
    }

    const external = !!url && ['http:', 'https:'].includes(url.protocol) && !matchTelegramUrlHost(url) && !target;
    reportEvent(post, 'open_link', external ? 'external' : 'in_app', undefined, true);
  };

  // * a chat a post's link opens (a t.me link of its text) stands over News as one its card opens does: News is its way
  // * back. A link pressed is waited for a while: what it opens may be resolved first, or be no chat at all. Which chat
  // * that is the chats say (`fromNews`, `openNextFromNews`): a link to a post's comments opens its channel's discussion
  let linkPressedUntil = 0, linkPressedIn: typeof openedFrom;
  onMount(() => {
    // * A post's bubble opens the chat of what it names, as its own chat does: the reply's, a forward's source, a name. On
    // * the press the bubble acts on (`attachBubbleClicks`, as `attachClickEvent` takes it), before it: a touch screen's is
    // * the primary button's press down, and a key's click with the keyboard layer — not the click after a press down
    // * pressed, a control of a card, kept with the keyboard layer for the focus to come back to (`openedFrom`): its card,
    // * its kind, the how-manyth of its kind
    const pressed = (control: HTMLElement) => {
      linkPressedUntil = Date.now() + OPEN_TIMEOUT;
      const card = control.closest<HTMLElement>('[data-news-key]');
      const kind = control.classList[0];
      linkPressedIn = card && {key: card.dataset.newsKey, kind, index: newsControlsOfKind(card, kind).indexOf(control)};
    };
    const onNamedPress = (e: MouseEvent) => {
      if(e.type === 'mousedown' ? e.button !== 0 : CLICK_EVENT_NAME !== 'click' && !isKeyboardClick(e)) return;
      const target = e.target as HTMLElement;
      const named = getBubbleOpenTarget(target);
      if(!named) return;
      pressed(target.closest<HTMLElement>('button, [role="button"], a[href]') ?? target);
      appImManager.openNextFromNews({peerId: named}, OPEN_TIMEOUT);
    };
    // * a link to a chat (a t.me link of one, a mention), which the app opens in the chat column: that chat, as it opens,
    // * is from News, as a card's channel is — its back arrow and closing go back to News
    const onLinkPress = (e: MouseEvent) => {
      if(getBubbleOpenTarget(e.target as HTMLElement)) return;
      const anchor = (e.target as HTMLElement).closest<HTMLElement>('a[href]');
      if(!anchor) return;
      // * not one the press does not follow: a link a folded quote's fold cuts (it unfolds the quote), or a hidden
      // * spoiler's (it is revealed)
      if(isCutByFoldedQuote(anchor) || isUnderHiddenSpoiler(anchor)) return;
      const target = getNewsLinkTarget(anchor);
      reportLink(anchor, target);
      if(!target) return;
      pressed(anchor);
      appImManager.openNextFromNews(target, OPEN_TIMEOUT);
    };
    subscribeOn(content)(CLICK_EVENT_NAME, onNamedPress, {capture: true});
    if(CLICK_EVENT_NAME !== 'click' && Modes.a11y) subscribeOn(content)('click', onNamedPress, {capture: true});
    subscribeOn(content)('click', onLinkPress, {capture: true});
    // * and what else a post's bubble acts on is the chat's (`bubbleHost.ts`)
    bubbles.attachClicks(content);
  });
  // * nor one pressed in News closed since, or another account's
  const forgetLinkTarget = () => {
    linkPressedUntil = 0;
    appImManager.openNextFromNews(undefined, 0);
  };
  createEffect(on(isNewsOpen, (open) => open || forgetLinkTarget(), {defer: true}));
  subscribeOn(rootScope)('account_switched', forgetLinkTarget);
  // * Any chat opened from News (`fromNews`: a link of a post, the media viewer's author) has News for its way back, as a
  // * card's own opening holds it (`onOpen`); not twice
  subscribeOn(appImManager)('peer_changed', (chat) => {
    if(!chat?.peerId || !chat.fromNews || !untrack(isNewsOpen) || heldWayBack.has(chat.peerId)) return;
    if(Modes.a11y && linkPressedIn && Date.now() <= linkPressedUntil) openedFrom = linkPressedIn;
    linkPressedUntil = 0;
    // * one opened over another chat (a post's discussion) has a way back of its own, which closes it (`chatsSelectTab`)
    if(appImManager.chats.indexOf(chat) > 0) return;
    holdWayBack(chat.peerId, true);
  });

  // * the channel drawn: it comes in as the island fades out, and the island is let go once out of sight
  const revealChat = (container: HTMLElement) => {
    opening = undefined;
    showChat();
    channelArrive(container);
    islandFade?.cancel();
    const fade = islandFade = fadeIsland(island, false);
    const release = () => {
      if(islandFade !== fade) {
        return;
      }

      islandFade = undefined;
      islandHidden = true;
      // * let go hidden, then shown again, in one task: never seen at its full opacity over the channel
      setNewsHoldsColumn(false);
      fade?.cancel();
    };

    if(fade) {
      fade.finished.then(release, noop);
    } else {
      release();
    }
  };

  subscribeOn(appImManager)('peer_changed', (chat) => {
    // * the channel gone back from is closed, or another chat came: the island is the column's again
    if(!chat.peerId || chat.peerId !== opening) {
      stopOpening();
    }
  });

  subscribeOn(appImManager)('peer_ready', async(chat) => {
    const peerId = opening;
    if(!peerId || chat.peerId !== peerId) {
      return;
    }

    // * its pictures come sharp, not first blurred and then sharpening as it comes in
    await waitForChatMedia(chat.container, MEDIA_WAIT);
    if(opening !== peerId) {
      return;
    }

    revealChat(chat.container);
  });

  // * back: the island fades in over the channel going out — back from where it was, if it was still fading out —
  // * and is up until the channel has closed (`peer_changed`)
  subscribeOn(appImManager)('peer_leaving', (chat) => {
    if(!chat.fromNews || !isNewsOpen()) {
      return;
    }

    setNewsHoldsColumn(true);
    const fade = islandFade;
    islandFade = undefined;
    if(fade?.playState === 'running') {
      fade.reverse();
      fade.finished.then(() => fade.cancel(), noop);
    } else if(islandHidden) {
      islandFade = fadeIsland(island, true);
    }

    islandHidden = false;
  });

  // * a close called off (the same chat asked for again as it went): News goes back under it, as it was
  subscribeOn(appImManager)('peer_leaving_canceled', (chat) => {
    if(!chat.fromNews || appImManager.chat !== chat) {
      return;
    }

    islandFade?.cancel();
    islandFade = undefined;
    islandHidden = true;
    setNewsHoldsColumn(false);
  });

  // * A compact cell held down shows its post as the expanded feed would, in the middle of the island, for as long as
  // * it is held; let go, it goes, and the press opens nothing. With a mouse, as the chat's media peek is. On a touch
  // * screen a long press shows it with the post's menu, as on iOS (`tappable`): a tap on it opens the post
  const [peeked, setPeeked] = createSignal<NewsItem>();
  const [peekTappable, setPeekTappable] = createSignal(false);
  let peekLayer: HTMLDivElement, peekCard: HTMLDivElement, peekClosing = false;
  // * The post's bubbles, drawn before it shows (as it is held): drawn while it comes in, they took the animation's
  // * frames. The last asked shows, and none once the peek is put away meanwhile
  const preparePeek = (item: NewsItem) => isNewsAd(item) ? Promise.resolve() : preparePostBubbles(item, true);
  // * the switch from one post to another on its way: one dragged onto meanwhile waits for it to end
  let peekAsked = 0, peekWanted: string, peekSwitch: Promise<unknown>;
  // * a post still drawn in the feed as it is: one deleted or restricted meanwhile, or made anew (an album a part of which
  // * went, an edit), is not shown, and its peek goes
  const isPeekable = (item: NewsItem) => untrack(items).includes(item);
  createEffect(on(items, () => {
    const shown = untrack(peeked);
    if(shown && !isPeekable(shown)) hidePeek();
  }, {defer: true}));
  const showPeek = async(item: NewsItem, tappable?: boolean) => {
    if(item.key === peekWanted) {
      return;
    }

    peekWanted = item.key;
    const asked = ++peekAsked;
    await withTimeout(preparePeek(item).catch(noop), PEEK_DRAW_WAIT);
    // * a switch is not cut short by the next: dragged on quickly, the peek goes from one it shows to the one under the
    // * pointer once it has, past those dragged over meanwhile
    while(peekSwitch && asked === peekAsked) {
      await peekSwitch;
    }

    // * back onto the post shown meanwhile: it stays; one gone from the feed meanwhile (deleted, restricted) shows not
    if(asked !== peekAsked || (item.key === peeked()?.key && !peekClosing) || !isPeekable(item)) {
      return;
    }

    // * dragged onto another post, the peek shows that one in its place (as the media peek does): the card goes from the
    // * one's height to the other's, the posts in it fading through (`switchPeek`)
    const switching = !!peeked() && !peekClosing;
    const fromHeight = switching ? peekCard.offsetHeight : 0;
    // * the post left behind, as a picture of it over the one coming in: the card itself is the new post's at once
    let leaving: HTMLElement;
    if(switching && liteMode.isAvailable('animations')) {
      leaving = peekCard.firstElementChild.cloneNode(true) as HTMLElement;
      leaving.classList.add(styles.peekLeaving);
      leaving.setAttribute('aria-hidden', 'true');
      leaving.inert = true;
    }

    peekClosing = false;
    setPeekTappable(!!tappable);
    setPeeked(item);
    // * once, as it shows: a post taller than the island fades out at its bottom
    peekCard.classList.toggle(styles.peekCardOverflow, peekCard.scrollHeight > peekCard.clientHeight);
    if(leaving) {
      const incoming = peekCard.firstElementChild as HTMLElement;
      peekCard.append(leaving);
      const done: Promise<unknown> = switchPeek(peekCard, fromHeight, incoming, leaving).then(() => {
        leaving.remove();
        if(peekSwitch === done) peekSwitch = undefined;
      });
      peekSwitch = done;
    } else if(!switching) {
      peekIn(peekCard, peekLayer);
    }
  };
  const hidePeek = () => {
    ++peekAsked;
    peekWanted = undefined;
    if(!peeked() || peekClosing) {
      return;
    }

    peekClosing = true;
    const item = peeked();
    peekOut(peekCard, peekLayer).then(() => {
      if(peekClosing && peeked() === item) {
        peekClosing = false;
        setPeeked(undefined);
      }
    });
  };
  // * A tap on the peek a long press shows with the post's menu opens the post. The menu's overlay is over the whole app,
  // * the peek too, and the tap would only close the menu: it is read by where it is, before the overlay takes it — but
  // * on the menu's own items
  createEffect(() => {
    if(!peekTappable() || !peeked()) return;
    subscribeOn(island.ownerDocument)(CLICK_EVENT_NAME, (e: MouseEvent) => {
      const shown = untrack(peeked);
      const rect = peekCard?.isConnected && peekCard.getBoundingClientRect();
      const inside = rect && e.clientX >= rect.left && e.clientX < rect.right && e.clientY >= rect.top && e.clientY < rect.bottom;
      if(e.button || !inside || !shown || isNewsAd(shown) || peekClosing || (e.target as HTMLElement).closest?.('.btn-menu')) return;
      // * and the click after the press too: it lands on the peek, still there as it goes, and would follow a link in it
      cancelEvent(e);
      cancelClickOrNextIfNotClick(e);
      contextMenuController.close();
      onOpen(shown);
    }, {capture: true});
  });

  // * Reads (`messages.reportReadMetrics`), as the iOS client reads News: a post is in view while half of it shows under
  // * the header — or half of the list's window, for one taller than it —, and read while the feed is seen (nothing over
  // * it, the tab shown), on its list's surface, with the recommendation it came in (Added's: none, rank 0) and its
  // * layout as the role: a card (compact), a post cut short (Show more) or a whole one. Another layout ends a read and
  // * starts the next; leaving the feed ends them all. The post held in the peek is read instead, whole, in the peek.
  // * Ads read nothing
  const reads = new ReadMetricsTracker(({peerId, metric}) => accountManagers.appMessagesManager.reportReadMetrics(peerId, metric));
  const scheduleReads = createAppWindowFrameScheduler(() => updateReads());
  const updateReads = () => {
    const current = untrack(feed);
    if(!untrack(readable) || !current || !scrollable?.isConnected) {
      reads.finalizeAll();
      return;
    }

    const surface = surfaceOf(current);
    const entryOf = (post: NewsPost, role: string): ReadMetricEntry => {
      const recommendation = current.recommendationOf(post.message);
      return {
        peerId: post.message.peerId,
        attribution: {
          surface,
          recommendation_id: recommendation?.id,
          recommendation_rank: recommendation?.rank ?? 0,
          recommendation_role: role
        }
      };
    };

    const held = untrack(peeked);
    if(held) {
      // * the post whole, of which the peek shows what it holds: one taller than it is cut there, and not seen whole
      const post = peekCard?.isConnected && peekCard.firstElementChild as HTMLElement;
      const box = post && peekCard.getBoundingClientRect();
      reads.startBatch(undefined, box ? box.top : 0, box ? box.bottom : 0);
      if(post && !isNewsAd(held)) {
        const rect = post.getBoundingClientRect();
        reads.push(held.message.mid, rect.top, rect.height, entryOf(held, 'whole'));
      }
      reads.endBatch();
      return;
    }

    const box = scrollable.getBoundingClientRect();
    const top = box.top + headerHeight, bottom = box.bottom, height = bottom - top;
    reads.startBatch(undefined, top, bottom);
    inSight.forEach((key) => {
      const post = findPost(key);
      const element = post && liveCardOf(key);
      if(!element) return;
      const rect = element.getBoundingClientRect();
      if(Math.min(rect.bottom, bottom) - Math.max(rect.top, top) < Math.min(rect.height, height) / 2) return;
      const role = !untrack(expanded) ? 'card' : element.hasAttribute('data-news-cut') ? 'cut' : 'whole';
      reads.push(post.message.mid, rect.top, rect.height, entryOf(post, role));
    });
    reads.endBatch();
  };
  // * the user's input on the feed (and News shown) makes the time of a read active
  const onReadsActivity = createReadMetricsActivity(() => reads);
  createEffect(on(readable, (seen) => {
    if(seen) onReadsActivity();
    // * ended as the feed stops being seen, not in the frame after: a tab hidden draws none, and its reads would go on
    // * counting the time it is hidden
    else reads.finalizeAll();
    scheduleReads();
  }));
  createEffect(on([feed, items, expanded, peeked], () => scheduleReads(), {defer: true}));
  onMount(() => {
    subscribeOn(scrollable)('scroll', () => {
      onReadsActivity();
      scheduleReads();
    }, {passive: true});
    const activity = ['pointerdown', 'pointermove', 'wheel', 'touchstart', 'keydown'] as const;
    activity.forEach((type) => subscribeOn(island)(type, onReadsActivity, {passive: true}));
  });
  onCleanup(() => {
    scheduleReads.cancel();
    reads.finalizeAll();
  });

  const attachPeek = () => {
    if(IS_TOUCH_SUPPORTED) {
      return;
    }

    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      const element = target.closest<HTMLElement>('[data-news-key]');
      // * the ad's badge is a control of its own
      if(e.button !== 0 || e.buttons > 1 || expanded() || !element || target.closest(`.${styles.adBadge}`)) {
        return;
      }

      const item = items().find((item) => item.key === element.dataset.newsKey);
      if(!item) {
        return;
      }

      const win = getAppWindow();
      const doc = win.document;
      const startX = e.clientX, startY = e.clientY;
      let shown = false;
      // * drawn while it is held
      preparePeek(item).catch(noop);
      const timeout = win.setTimeout(() => {
        shown = true;
        doc.body.classList.add('no-select');
        cancelSelection();
        showPeek(item);
      }, PEEK_HOLD_DELAY);

      // * an image the browser lets drag (Firefox) would take the pointer from the peek for good: held, it is the peek's;
      // * before, the press is a drag (as the media peek has it)
      const onDragStart = (e: DragEvent) => {
        if(shown) cancelEvent(e);
        else release();
      };
      const onMove = (e: MouseEvent) => {
        // * moved before it showed: the press is a drag or a selection, not a hold
        if(!shown) {
          if(Math.hypot(e.clientX - startX, e.clientY - startY) > PEEK_MOVE_TOLERANCE) release();
          return;
        }

        // * dragged onto another post: the peek shows that one (the peek itself lets the pointer through)
        const over = (e.target as HTMLElement).closest?.<HTMLElement>('[data-news-key]');
        const next = over && content.contains(over) && items().find((item) => item.key === over.dataset.newsKey);
        if(next) showPeek(next);
      };
      const release = () => {
        win.clearTimeout(timeout);
        doc.removeEventListener('mousemove', onMove);
        doc.removeEventListener('mouseup', release, {capture: true});
        doc.removeEventListener('dragstart', onDragStart, {capture: true});
        win.removeEventListener('blur', release);
        stopFollowingWindow();
        if(shown) {
          // * the release ends the peek; the post it was held on is not opened
          swallowNextClick(win);
          doc.body.classList.remove('no-select');
          hidePeek();
        }
      };

      doc.addEventListener('mousemove', onMove);
      doc.addEventListener('mouseup', release, {capture: true});
      doc.addEventListener('dragstart', onDragStart, {capture: true});
      win.addEventListener('blur', release);
      // * the app moving between the tab and its Picture-in-Picture window: this window's release never comes
      const stopFollowingWindow = onAppWindowChange(release);
    };

    subscribeOn(content)('mousedown', onMouseDown);
  };

  // * An expanded post's picture opens in the media viewer, paging through the post's own pictures: an album's boxes
  // * row after row, which is its order, past those still behind the sensitive-content cover, as the shared media's
  const onOpenMedia = (post: NewsPost, index: number, element: HTMLElement) => {
    // * a card of the account the tab is leaving: the viewer would be the next one's
    if(isLeft(managers)) return;
    const parts = getNewsGallery(post);
    // * about the part opened: a picture of an album may have come in another recommendation than the card's first
    // * of the kinds the iOS client tells apart, a card's pictures are these
    const video = getNewsCover(parts[index]?.media).video;
    const mediaKind = !video ? 'photo' : video.type === 'gif' || video.type === 'round' ? video.type : 'video';
    reportEvent(post, 'open_media', mediaKind, parts[index] ?? post.parts[0], true);
    const album = element.closest<HTMLElement>(`.${styles.postAlbum}`);
    const elements = album ? Array.from(album.querySelectorAll<HTMLElement>(`.${styles.postAlbumItem}`)) : [element];
    const targets = parts.map((message, i) => ({
      element: elements[i],
      message,
      mid: message.mid,
      peerId: message.peerId,
      index: i
    })).filter((target) => target.element === element || (
      target.element &&
      // * a cover still on its way counts as one: what it covers is not shown before it is asked for
      !target.element.classList.contains('is-spoiler-pending') &&
      !hasMediaSpoiler(target.element)
    ));
    openMediaViewerAt({
      targets,
      at: targets.findIndex((target) => target.element === element),
      target: element,
      fromNews: true
    });
  };

  // * not under a chat, once News has closed, or while a held post is peeked at: a menu made meanwhile does not open
  const canOpenMenu = () => (!peeked() || peekTappable()) && untrack(visible);
  const adMenu = {buttons: (ad: SponsoredMessage.sponsoredMessage) => getNewsAdButtons(ad, onAdHidden), canOpen: canOpenMenu};

  // * a post, or what is left of it once it was said not to be of interest
  const renderPost = (post: NewsPost, compact: boolean, card: () => JSX.Element) => (
    <Show when={dismissalOf(post)} fallback={card()}>{(dismissal) => (
      <NewsDismissedPost
        post={post}
        dismissal={dismissal()}
        compact={compact}
        onUndo={() => undoDismissal(post)}
        onHideChannel={() => hideChannel(post)}
        onHideSimilar={() => hideSimilar(post)}
      />
    )}</Show>
  );
  const renderCompact = (item: NewsItem) => drawnOrStandIn(item, true, () => isNewsAd(item) ?
    <NewsCompactAd item={item} onOpen={onAdOpen} menu={adMenu} /> :
    renderPost(item, true, () => <NewsCompactCell post={item} now={now} onOpen={onOpen} onIntent={preload} />));
  // * `peek`: held, where nothing of it is pressed. Not a second argument of the list's: `For` passes its index there
  const renderExpandedPost = (item: NewsItem, peek?: boolean) => isNewsAd(item) ?
    <NewsExpandedAd item={item} onOpen={onAdOpen} menu={adMenu} /> :
    renderPost(item, false, () => (
      <NewsExpandedPost
        post={item}
        now={now}
        onOpen={onOpen}
        onIntent={preload}
        onOpenMedia={onOpenMedia}
        onExpand={(post) => {
          reportEvent(post, 'expand');
          // * cut short no more: its read is of a whole post from now
          scheduleReads();
        }}
        peek={peek}
      />
    ));
  const renderExpanded = (item: NewsItem) => drawnOrStandIn(item, false, () => renderExpandedPost(item));

  // * With the keyboard layer, a press on a control that goes as the feed loads (Show more, Retry) leaves the focus at the
  // * feed's end — its last post, whence the keyboard goes on into what comes; the search where there is none
  const focusFeedEnd = (e: MouseEvent) => {
    if(!Modes.a11y || content.ownerDocument.activeElement !== e.currentTarget) return;
    const cards = content.querySelectorAll<HTMLElement>('[data-news-key]');
    const last = cards[cards.length - 1];
    if(!last || !focusNewsControl(last)) inputSearch.input.focus({preventScroll: true});
  };

  // * Pages in a row that showed nothing (their posts all of channels hidden): a few are read by themselves, the list's
  // * end staying in sight; then the feed waits for a press, or it would read all of itself unseen. A feed of its own
  // * starts again
  const [idlePages, setIdlePages] = createSignal(0);
  createEffect(on(feed, () => setIdlePages(0)));
  // * and a feed read anew from its top (Added's refresh, New Posts), once that is in
  const reloadFeed = (current: NewsFeed) => current.reload().then(() => {
    if(current === untrack(feed) && !current.failed()) setIdlePages(0);
  });
  // * whether every one of them may be forwarded, as the account `sessionManagers` are of sees them
  const canForwardAll = (messages: Message.message[], sessionManagers: typeof managers) =>
    Promise.all(messages.map((message) => sessionManagers.appMessagesManager.canForward(message))).then((can) => can.every(Boolean));
  const loadMoreShown = async() => {
    const current = feed();
    if(!current) return;
    const shownBefore = posts().length;
    await current.loadMore();
    if(current === untrack(feed)) setIdlePages(untrack(posts).length > shownBefore ? 0 : untrack(idlePages) + 1);
  };

  onMount(() => {
    const menu = createNewsMenu({
      listenTo: content,
      findItem: (key) => items().find((item) => item.key === key),
      canOpen: canOpenMenu,
      canVote: () => {
        const current = feed();
        return current?.tab === 'forYou' && !current.query;
      },
      // * said once the server has taken it
      onInteresting: (post) => {
        whenVoted(vote(post, true), (err) => sayVoteFailed(err, managers), () => toastNew({langPackKey: 'News.Feedback.More'}));
      },
      onNotInterested: dismiss,
      getTranslationState: (post) => translator.getPostMenuState(post),
      onTranslate: (post) => translator.translatePost(post),
      onTranslateTo: (post) => pickNewsLanguage(false).then((lang) => translator.translatePost(post, lang), noop),
      onShowOriginal: (post) => translator.showOriginal(post),
      // * What the card shows goes, by its channels (a For you group's text and media may be of two): each part with its
      // * album whole, as a chat forwards it
      onShare: async(post) => {
        // * in the account it was pressed in: one switched away from meanwhile shares nothing
        const sessionManagers = managers;
        // * one part of each album asked for it (its parts' readings would each read the history again), a post of none
        // * on its own
        const asked = new Set<string>();
        const leads = post.parts.filter((part) => {
          const key = getNewsPostKey(part);
          return !asked.has(key) && !!asked.add(key);
        });
        // * the rest of an album still on its way (a page not read yet) is read first: an album goes whole, or nothing goes
        // * (a part of it would) — the failure is said, and Share pressed again tries again
        let midsOf: (readonly [PeerId, number[]])[];
        try {
          midsOf = await Promise.all(leads.map(async(part) => {
            if(part.grouped_id) {
              await sessionManagers.appMessagesManager.preloadChannelHistoryAround(part.peerId, part.mid);
            }

            // * those still there: one deleted since the card was drawn (its menu open, its album read) goes with nothing —
            // * and all of them may be forwarded, the rest of an album read too (one protected since opens nothing, as its menu
            // * would have offered no Share)
            const mids = await sessionManagers.appMessagesManager.getMidsByMessage(part);
            const there = await Promise.all(mids.map((mid) => sessionManagers.appMessagesManager.getMessageByPeer(part.peerId, mid)));
            const messages = there.filter((message): message is Message.message => message?._ === 'message');
            if(!await canForwardAll(messages, sessionManagers)) throw undefined;
            return [part.peerId, messages.map((message) => message.mid)] as const;
          }));
        } catch(err) {
          // * none said for one that may not be forwarded (`undefined`): its menu would have offered no Share
          if(err !== undefined && !isLeft(sessionManagers)) toastError(err as ApiError, 'news: the post was not read to share', sessionManagers);
          return;
        }

        if(isSessionLeaving(getManagersSession(sessionManagers))) {
          return;
        }

        const byPeer = new Map<PeerId, Set<number>>();
        midsOf.forEach(([peerId, mids]) => mids.forEach((mid) => (byPeer.get(peerId) ?? byPeer.set(peerId, new Set()).get(peerId)).add(mid)));
        // * nothing of it left (deleted while it was read): nothing to share
        if(!byPeer.size) return;
        return showForwardPopup(Object.fromEntries([...byPeer].map(([peerId, mids]) => [peerId, [...mids].sort((a, b) => a - b)])));
      },
      // * all it would forward may be forwarded
      canShare: (post) => canForwardAll(post.parts, managers),
      onAdHidden,
      onShown: (item) => IS_TOUCH_SUPPORTED && !expanded() && !isNewsAd(item) && showPeek(item, true),
      onHidden: () => IS_TOUCH_SUPPORTED && hidePeek(),
      middleware: createMiddleware().get()
    });
    onCleanup(() => menu.destroy());
    attachPeek();

    // * the next page from 800 px before the end; none while News is not seen, while one is on its way, after the last,
    // * after one that failed, or after a few in a row that showed nothing
    watchListEnd({
      root: () => scrollable,
      end: () => sentinel,
      canLoad: () => {
        const current = feed();
        return visible() && isNewsAvailable() && !!current && idlePages() < IDLE_PAGES_MAX &&
          !current.loading() && !current.refreshing() && !current.isEnd() && !current.failed();
      },
      loadMore: loadMoreShown,
      margin: 800
    });
  });

  // * The header's controls, made once: the island has them in a row of its own, a phone in two rows — the way back
  // * first, the tabs last. The keyboard goes as they stand, so they are put in the document in the order of either.
  // * Each as the node it is drawn as, which is moved
  let headerLead: HTMLDivElement, headerActions: HTMLDivElement;
  const settingsControl = resolveChildren(() => (
    <Button.Icon
      ref={(element) => settingsButton = element}
      class={styles.settingsButton}
      icon="settings"
      aria-label={I18n.format('News.Settings', true)}
      onClick={openSettings}
    />
  ));
  const feedPanelId = createUniqueId();
  // * the tab shown pressed again goes to the feed's top, Added's newest read anew where it has newer, as on iOS
  const tabsControl = resolveChildren(() => <NewsTabs value={tab()} panel={feedPanelId} onChange={switchTab} onReselect={() => onNewPosts()} />);
  const searchControl = <div class={styles.search}>{inputSearch.container}</div> as HTMLElement;
  const modeControl = resolveChildren(() => <NewsModeButton expanded={expanded()} onClick={toggleMode} />);
  // * the feed's menu, as the iOS client's tab bar holds it: the feed read anew from its top, Added read up to its newest
  const moreControl = ButtonMenuToggle({
    direction: 'bottom-left',
    buttons: [{
      icon: 'rotate_right',
      text: 'News.ReloadFeed',
      onClick: () => refresh()
    }, {
      icon: 'readchats',
      text: 'MarkAllAsRead',
      onClick: () => feed()?.markAllRead(),
      verify: () => feed()?.tab === 'added' && !feed().query
    }],
    canOpen: () => untrack(visible)
  });
  moreControl.classList.add(styles.moreButton);
  // * on a phone News is a screen of its own: its way back, where the chat list has its menu
  const closeControl = resolveChildren(() => (
    <Button.Icon
      class={classNames(styles.closeButton, sizes.isMobile && styles.backButton)}
      icon={sizes.isMobile ? 'left' : 'close'}
      aria-label={I18n.format(sizes.isMobile ? 'AccDescr.Back' : 'Close', true)}
      onClick={() => setNewsOpen(false)}
    />
  ));
  // * by the layout the island's width gives the header (`--news-header-layout`, its container queries'): read as the
  // * header is put together and as its size changes (the header's observer), moved only where it changed
  let headerLayout: string;
  const orderHeader = () => {
    const layout = header.ownerDocument.defaultView.getComputedStyle(header).getPropertyValue('--news-header-layout').trim();
    if(layout === headerLayout) return;
    headerLayout = layout;
    // * a control of it focused stays so, and a search typed in keeps where the caret was: a move would blur them
    const doc = header.ownerDocument, focused = doc.activeElement as HTMLElement;
    const keep = focused && header.contains(focused) ? focused : undefined;
    const input = keep instanceof doc.defaultView.HTMLInputElement ? keep : undefined;
    const selection = input && [input.selectionStart, input.selectionEnd] as const;
    const [close, mode, settings, tabs] = [closeControl, modeControl, settingsControl, tabsControl].map((control) => control() as Node);
    if(layout === 'phone') {
      // * the way back, the search, the mode, the settings, the menu; the tabs under them
      header.append(close, searchControl, mode, settings, moreControl, tabs);
    } else if(layout === 'tiny') {
      // * the settings and the buttons, the tabs under them, the search under those
      headerLead.append(settings);
      headerActions.append(moreControl, mode, close);
      header.append(headerLead, headerActions, tabs, searchControl);
    } else {
      headerLead.append(settings, tabs);
      headerActions.append(moreControl, mode, close);
      // * one row; or two, the search under the rest
      if(layout === 'narrow') header.append(headerLead, headerActions, searchControl);
      else header.append(headerLead, searchControl, headerActions);
    }

    if(keep?.isConnected && doc.activeElement !== keep) {
      keep.focus({preventScroll: true});
      if(selection) input.setSelectionRange(selection[0], selection[1]);
    }
  };
  onMount(orderHeader);

  return (
    <NewsCardContext.Provider value={{
      lazyLoadQueue,
      query,
      translator,
      viewsOf,
      bubbles,
      loadPromises: () => firstPagePromises,
      wholePosts,
      positionOf: (key) => positions().get(key),
      feedSize: () => feed()?.isEnd() ? items().length : -1
    }}>
      <section
        ref={island}
        class={classNames(styles.island, isNewsOpen() && styles.islandOpen)}
        // * with the keyboard layer, nothing of it is reached while it is not to be seen — as it fades out, or is held
        // * under a chat coming. Drawn with it, before any effect moves the focus
        inert={Modes.a11y && !visible() ? true : undefined}
        aria-label={I18n.format('News', true)}
      >
        <div class={styles.islandContent}>
          {/* over the feed, which scrolls under it and fades into it, as the chat list does under its tabs */}
          <header ref={header} class={styles.header}>
            <div ref={headerLead} class={styles.lead} />
            {searchControl}
            <div ref={headerActions} class={styles.actions} />
          </header>
          <Show when={newPosts()}>{(shown) => (
            <A11yButton class={styles.newPosts} ripple onClick={onNewPosts}>
              <IconTsx icon="arrow_up" class={styles.newPostsIcon} />
              {shown().count ? i18n('News.NewPostsCount', [shown().count]) : i18n('News.NewPosts')}
            </A11yButton>
          )}</Show>
          <Scrollable
            ref={(el) => scrollable = el}
            contextRef={(context) => scrollableContext = context}
            class={styles.scrollable}
            relative
          >
            <div class={styles.feed} role="tabpanel" id={feedPanelId} aria-labelledby={newsTabId(feedPanelId, tab())}>
              {/* with the keyboard layer, a first page held unseen (`revealFirstPage`) is not reached either */}
              <div
                ref={content}
                class={styles.content}
                role="feed"
                aria-busy={!!feed()?.loading()}
                inert={Modes.a11y && revealing() ? true : undefined}
              >
                <Show
                  when={expanded()}
                  fallback={
                    <>
                      {topPrompt()}
                      <div class={styles.grid}>
                        <For each={firstItems()}>{renderCompact}</For>
                      </div>
                      <Show when={segments()}>
                        {interestsPrompt()}
                        <div class={styles.grid}>
                          <For each={restItems()}>{renderCompact}</For>
                        </div>
                      </Show>
                    </>
                  }
                >
                  <div class={styles.list}>
                    {topPrompt()}
                    <For each={firstItems()}>{renderExpanded}</For>
                    {interestsPrompt()}
                    <For each={restItems()}>{renderExpanded}</For>
                  </div>
                </Show>
              </div>
              <Show when={!posts().length && feed()?.isEnd()}>
                <div class={styles.empty}>
                  {i18n(emptyKey())}
                  {/* For you with nothing to show asks for the next batch, as on iOS */}
                  <Show when={tab() === 'forYou' && !query()}>
                    <Button class={classNames('btn-transparent', styles.retry)} onClick={refresh}>
                      {i18n('News.Refresh')}
                    </Button>
                  </Show>
                </div>
              </Show>
              <Show when={idlePages() >= IDLE_PAGES_MAX && !feed()?.isEnd() && !feed()?.failed()}>
                <div class={styles.empty}>
                  <Button class={classNames('btn-transparent', styles.retry)} onClick={(e) => (focusFeedEnd(e), setIdlePages(0))}>
                    {i18n('News.ShowMore')}
                  </Button>
                </div>
              </Show>
              {/* asked again only by a press: the server answers the same way until something changes */}
              <Show when={feed()?.failed()}>
                <div class={styles.empty}>
                  {i18n('News.LoadFailed')}
                  <Button class={classNames('btn-transparent', styles.retry)} onClick={(e) => (focusFeedEnd(e), feed().retry())}>
                    {i18n('News.Retry')}
                  </Button>
                </div>
              </Show>
              {/* the first screen of silhouettes, then a row of them for each next page: while the feed is seen. The
                  island loading unseen (the feed at the app's start) draws none, and measures nothing for them */}
              <Show when={skeleton()}>{(shown) => (
                <NewsSkeleton ref={(element) => skeletonGroup = element} expanded={expanded()} count={shown().count} />
              )}</Show>
              <div ref={sentinel} class={styles.sentinel} />
            </div>
          </Scrollable>
        </div>
        <Show when={peeked()}>{(item) => (
          <div ref={peekLayer} class={styles.peekLayer} inert={Modes.a11y || undefined}>
            <div
              ref={peekCard}
              class={classNames(styles.peekCard, peekTappable() && styles.peekCardTappable)}
            >
              {renderExpandedPost(item(), true)}
            </div>
          </div>
        )}</Show>
      </section>
    </NewsCardContext.Provider>
  );
}

/**
 * The island stays in the empty column, open or not: its feed is in before it is first opened, and it opens and
 * closes by its own transition. `chatOpen` hides it with the rest of the column while a chat is on screen.
 */
export function NewsIslandMount(props: {chatOpen: boolean}) {
  return <NewsIsland chatOpen={props.chatOpen} />;
}

/**
 * News's own place in the empty chat column, over `#column-center`'s whole box (the island sizes itself to the part
 * of it in sight): hidden with the column while a chat is on screen, but while the island holds it (`newsHoldsColumn`).
 */
function NewsColumn() {
  const {appImManager, rootScope} = useHotReloadGuard();
  const [peerId, setPeerId] = createSignal(appImManager.chat?.peerId);
  const cover = (chat: {peerId: PeerId, fromNews: boolean}) => setNewsCovered(!!chat?.peerId && !chat.fromNews);
  cover(appImManager.chat);
  subscribeOn(appImManager)('peer_changed', (chat) => {
    setPeerId(chat.peerId);
    cover(chat);
  });
  const chatOpen = () => !!peerId();
  // * Another account: News closes with the screens of the one it was open on (their way back is gone with them), and
  // * the chat it stood under is the new account's empty one, whose opening says nothing (`peer_changed`). The focus
  // * stays where the switch puts it
  let switchingAccount = false;
  subscribeOn(rootScope)('account_switched', () => {
    switchingAccount = true;
    batch(() => {
      setPeerId(appImManager.chat?.peerId);
      cover(appImManager.chat);
      setNewsOpen(false);
    });
    switchingAccount = false;
  });

  // * With the keyboard layer, focus goes back to what opened News once it closes — the newspaper beside the search, a
  // * menu's item — or to that newspaper where the opener is gone; not when a chat opened from News took its place.
  // * The opener is kept by a computed, which runs before the island's effect moves focus into its search.
  // * in the window the app is in: the tab's, or its Picture-in-Picture window's
  let opener: HTMLElement;
  createComputed(on(isNewsOpen, (open, wasOpen) => {
    if(open && !wasOpen) opener = getAppWindow().document.activeElement as HTMLElement;
  }, {defer: true}));
  createEffect(on(isNewsOpen, (open, wasOpen) => {
    if(!Modes.a11y || open || !wasOpen || chatOpen() || switchingAccount) return;
    const win = getAppWindow();
    const target = opener?.isConnected && opener !== win.document.body ?
      opener :
      win.document.querySelector<HTMLElement>('.sidebar-news-button');
    win.requestAnimationFrame(() => target?.focus());
  }, {defer: true}));

  // * On a phone the empty column is a screen of its own, as a chat is: News slides it in as it opens and out as it
  // * closes — by the chat screen's own way back, which is where Back goes too — and closes as the chat list comes back
  // * by another way (a swipe)
  // * — opened already as the column is put in (pressed while its module was on its way) as well, or opened as the chat
  // * left goes (its background on its way): once it is gone
  // * — and the layout becoming a phone's with News open
  let openingOverChat = false;
  const sizes = useMediaSizes();
  createEffect(on([isNewsOpen, chatOpen, () => sizes.isMobile], ([open, isChatOpen, isMobile], previous) => {
    const [wasOpen, wasChatOpen, wasMobile] = previous ?? [false, isChatOpen, false];
    if(!open) openingOverChat = false;
    // * closed, the chat list comes back where it comes over the column — a phone, and a floating sidebar too, which a
    // * channel opened from News put out of sight
    if(
      !open && wasOpen && !isChatOpen &&
      (isMobile || sizes.isFloatingLeftSidebar) &&
      !document.body.classList.contains(LEFT_COLUMN_ACTIVE_CLASSNAME)
    ) {
      if(appNavigationController.findItemByType('im')) appNavigationController.back('im');
      else appImManager.selectTab(APP_TABS.CHATLIST);
      return;
    }

    if(!isMobile) return;
    if(isChatOpen) {
      if(open && (!wasOpen || !wasMobile)) openingOverChat = true;
      return;
    }

    if(open && (!wasOpen || !wasMobile || (wasChatOpen && openingOverChat))) {
      openingOverChat = false;
      appImManager.selectTab(APP_TABS.CHAT);
    }
  }));
  subscribeOn(appImManager)('tab_changing', (id) => {
    if(mediaSizes.isMobile && id === APP_TABS.CHATLIST && !chatOpen()) setNewsOpen(false);
  });

  return (
    <div class={classNames(styles.host, chatOpen() && !newsHoldsColumn() && styles.hostHidden)}>
      <NewsIslandMount chatOpen={chatOpen()} />
    </div>
  );
}

/** Puts News's place after `anchor`, the chats' container, as the empty column's tips are; a second one replaces it. */
export function mountNewsColumn(anchor: HTMLElement) {
  // * found again by a plain class: the stylesheet's own is hashed anew as it changes
  mountAfter(anchor, 'news-column-mount', () => <NewsColumn />).classList.add(styles.mount);
}
