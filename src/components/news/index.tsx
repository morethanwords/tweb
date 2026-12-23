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

const TABS: {tab: NewsTab, key: LangPackKey}[] = [
  {tab: 'forYou', key: 'News.ForYou'},
  {tab: 'added', key: 'News.Added'}
];
const tabIndex = (tab: NewsTab) => TABS.findIndex((item) => item.tab === tab);

export {isNewsOpen, setNewsOpen, newsHoldsColumn};

/** Keep the refresh visible even on an immediate response. */
const REFRESH_MIN_SPIN = 600;
const REFRESH_TURN = 800;
const OPEN_TIMEOUT = 4e3;
const IDLE_PAGES_MAX = 3;
const MEDIA_WAIT = 200;

function waitForChatMedia(container: HTMLElement, timeout: number) {
  return new Promise<void>((resolve) => {
    let cancelFrame: () => void;
    // A background tab behind Document PiP may get no animation frames.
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
const FOCUS_PAGES = 3;
const FOR_YOU_OPEN_REFRESH = 10 * 60e3;
const PEEK_DRAW_WAIT = 300;
const SKELETON_CELL_HEIGHT = 115;
const SKELETON_POST_HEIGHT = 330;
const FIRST_PAGE_WAIT = 1000;
const SCROLL_ANCHOR_HOLD = 3000;
const PUT_AWAY_AFTER = 3000;
const PUT_AWAY_SCREENS = 2;
const BRING_BACK_SCREENS = 1;
const BUBBLES_WAIT = 400;
/** Rendering a full 100-post page at once took about 150 ms on the main thread. */
const BUBBLES_AT_ONCE = 10;
const BUBBLES_ABOVE = 4;
const INSTANT_VIEW_HOSTS = ['telegra.ph', 'te.legra.ph'];
/** Match iOS's grace period for an action to cover News before reporting it untimed. */
const TIMED_COVER_WAIT = 2000;
const FEEDBACK_OTHERS_DELAY = 450;
const FEEDBACK_OTHERS_STEP = 120;
const FEEDBACK_LEAVE_AFTER = 600;
const FEEDBACK_LEAVE_MIN = 1700;
const PINCH_STEP = 40;
const PINCH_END = 300;
const PEEK_MOVE_TOLERANCE = 6;
const TRANSLATION_ASK_POSTS = 2;


const ARROWS = ['M10.25 19.25h-5.5v-5.5M4.75 19.25l5.5-5.5', 'M13.75 4.75h5.5v5.5M19.25 4.75l-5.5 5.5'];
// Offsets from the two arrow centres (7.5, 16.5 and 16.5, 7.5) to the centre of the glyph.
const ARROW_TO_MIDDLE: [number, number][] = [[4.5, -4.5], [-4.5, 4.5]];

function ExpandIcon(props: {collapse: boolean}) {
  const arrows: SVGPathElement[] = [];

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

const newsTabId = (panel: string, tab: NewsTab) => `${panel}-${tab}`;

function NewsTabs(props: {
  value: NewsTab,
  panel: string,
  onChange: (tab: NewsTab) => void,
  onReselect: () => void
}) {
  let menu: HTMLDivElement;

  let selected = -1;
  const shownTab = () => Array.from(menu.children).findIndex((child) => child.classList.contains('active'));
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

    // The selection normally paints on the tab's next frame, which may never run in Document PiP.
    doubleAppWindowFrame().then(() => drawSelected(id));
  }));

  const onClick = (e: MouseEvent) => {
    const target = findUpAsChild(e.target as HTMLElement, menu);
    if(!target) {
      return;
    }

    const id = whichChild(target);
    const prevId = selected;
    if(id === prevId) {
      props.onReselect();
      return;
    }

    selectTarget({target, id, tabs: menu, prevId});
    selected = id;
    props.onChange(TABS[id].tab);
    fastRaf(() => drawSelected(id));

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
  const visible = () => isNewsOpen() && !props.chatOpen;
  const overlaid = useIsOverlayActive();
  const documentVisible = useIsAppDocumentVisible();
  const reading = () => visible() && !overlaid() && documentVisible();
  const [revealing, setRevealing] = createSignal(false);
  const readable = () => reading() && !revealing();
  const sizes = useMediaSizes();
  const {appImManager, rootScope, showForwardPopup} = useHotReloadGuard();
  const [tab, setTab] = createSignal<NewsTab>('forYou');
  const [query, setQuery] = createSignal('');
  const now = createCurrentTime({fn: () => tsNow(true), updateInterval: 60e3});

  let managers = bindManagersToSession(rootScope.managers);
  // The outgoing account still owns pending reads, timed actions and channel pins after its session ends.
  const bindToAccount = () => bindManagersToAccount(managers, getManagersSession(managers).accountNumber);
  let accountManagers = bindToAccount();
  const [appSettings, setAppSettings] = useAppSettings();
  const expanded = () => !!appSettings.news.expanded;
  const setExpanded = (value: boolean) => setAppSettings('news', 'expanded', value);
  const translator = createNewsTranslator(() => managers);

  const feeds = new Map<string, NewsFeed>();
  const [feedsVersion, setFeedsVersion] = createSignal(0);
  const [feed, setFeed] = createSignal<NewsFeed>();
  const tabFeedKey = (feedTab: NewsTab) => feedTab + '\n';
  const feedKey = () => query() ? '\n' + query() : tabFeedKey(tab());

  const lazyLoadQueue = new LazyLoadQueue();
  onCleanup(() => lazyLoadQueue.clear());

  // Prepared bubbles queue media before the view switches. Clearing the card queue must not cancel those loads.
  const bubblesLazyLoadQueue = new LazyLoadQueue();
  onCleanup(() => bubblesLazyLoadQueue.clear());
  const makeBubbleHost = () => new NewsBubbleHost(managers, {
    animationGroup: NEWS_ANIMATION_GROUP,
    lazyLoadQueue: bubblesLazyLoadQueue,
    scrollTo: (element) => scrollable.contains(element) && glideToTop(element)
  });
  const bubbles = new NewsBubbles(makeBubbleHost());
  onCleanup(() => bubbles.destroy());
  const bubbleTextOf = (post: NewsPost): NewsBubbleText => getNewsShownText(post.message, translator.shownText(post));
  const preparePostBubbles = (post: NewsPost, whole: boolean) => {
    const text = bubbleTextOf(post);
    return Promise.all(getNewsBubbleParts(post, text, whole).map((part) => bubbles.prepare(post, text, part)));
  };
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
      // Reactive cleanup would run too late and could cancel images already queued by the new cards.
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

    if(dropped) {
      if(untrack(fresh) && destroyedFeed(untrack(fresh).of)) setFresh(undefined);
      if(untrack(openedAt) && destroyedFeed(untrack(openedAt).of)) setOpenedAt(undefined);
      const kept = [...feeds.values()].flatMap((feed) => feed.posts());
      translator.prune(kept);
      const keptSet = new Set(kept);
      bubbles.prune((post) => keptSet.has(post));
    }
  };

  // Mounting happens at startup. Wait until News is visible to consume a recommendation batch.
  const [started, setStarted] = createSignal(false);
  createEffect(() => {
    if(visible() && isNewsAvailable()) {
      setStarted(true);
    }
  });

  let forYouRefreshedAt = 0;

  const makeFeed = (feedTab: NewsTab, feedQuery: string) => untrack(() => {
    const created: NewsFeed = createNewsFeed({
      managers,
      tab: feedTab,
      query: feedQuery,
      prepare: (posts, alive) => {
        const shown = posts.filter((post) => isShown(post, {tab: feedTab, query: feedQuery}));
        const isAlive = (post: NewsPost) => alive() && untrack(() => isShown(post, {tab: feedTab, query: feedQuery}));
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
      if(created.tab === 'forYou' && !created.query) {
        forYouRefreshedAt = Date.now();
        Promise.resolve(created.loadMore()).then(() => created.restored() && !destroyedFeed(created) && refreshFeed(created));
      } else {
        created.loadMore();
      }
    } else if(!current.query) {
      openRefresh(current);
    }

    switchFeed(current);
  };

  createEffect(on([tab, query, started], showFeed));

  const [fresh, setFresh] = createSignal<{of: NewsFeed, keys: ReadonlySet<string>}>();
  const noKeys: ReadonlySet<string> = new Set();
  const freshKeysOf = (of: NewsFeed) => fresh()?.of === of ? fresh().keys : noKeys;
  const refreshingToTop = new WeakSet<NewsFeed>();
  let scrollingToTop: Promise<void>;
  const refreshFeed = async(current: NewsFeed, toTop?: boolean) => {
    if(current.tab === 'forYou') {
      forYouRefreshedAt = Date.now();
    }

    if(toTop) refreshingToTop.add(current);
    if(current.refreshing()) return;
    const count = await current.refresh().finally(() => refreshingToTop.delete(current));
    if(!count || destroyedFeed(current)) {
      return;
    }

    const keys = current.posts().slice(0, count).map((post) => post.key);
    if(toTop && current === untrack(feed)) {
      requestAppWindowFrame(() => {
        const rgb = getComputedStyle(island).getPropertyValue('--primary-color-rgb').trim();
        keys.forEach((key) => {
          const element = liveCardOf(key);
          if(element) tintFresh(element.querySelector<HTMLElement>(`.${styles.cellButton}`) ?? element, rgb);
        });
      });
    }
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

    const was = openedFrom;
    if(shown && !wasShown && was) {
      openedFrom = undefined;
      requestAppWindowFrame(() => {
        const card = liveCardOf(was.key);
        focusCardOrSearch(card, card && was.index !== undefined ? newsControlsOfKind(card, was.kind)[was.index] : undefined);
      });
    }
  }, {defer: true}));

  subscribeOn(rootScope)('news_feed_read', (position) => feeds.get(tabFeedKey('added'))?.onRead(position));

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

  subscribeOn(rootScope)('history_delete', ({peerId, msgs}) => feeds.forEach((feed) => feed.removeMessages(peerId, msgs)));
  subscribeOn(rootScope)('news_posts_deleted', ({peerId, mids}) => {
    const gone = new Set(mids);
    feeds.forEach((feed) => feed.removeMessages(peerId, gone));
  });
  subscribeOn(rootScope)('news_channel_cutoff', ({peerId, availableMinMid}) => {
    feeds.forEach((feed) => feed.cutOff(peerId, availableMinMid));
  });
  subscribeOn(rootScope)('message_edit', ({storageKey, message}) => {
    // A scheduled post can have the same ID as a published one.
    if(message?._ !== 'message' || !storageKey.endsWith('_history')) return;
    feeds.forEach((feed) => feed.editMessage(message));
  });
  subscribeOn(rootScope)('news_posts_reread', ({peerId, posts, gone}) => {
    feeds.forEach((feed) => feed.revalidate(peerId, Promise.resolve({posts, gone}), true));
  });
  const rereadChannel = (peerId: PeerId) => {
    const mids = [...new Set([...feeds.values()].flatMap((feed) => feed.channelMids(peerId)))];
    const reread = mids.length ? Promise.resolve(managers.appNewsManager.reloadPosts(peerId, mids)) : undefined;
    feeds.forEach((feed) => feed.revalidate(peerId, reread));
  };
  subscribeOn(rootScope)('history_reload', rereadChannel);
  const retainedChannels = () => [...new Set([...feeds.values()].flatMap((retained) => retained.channels()))];
  let pinsQueued = false;
  createEffect(on(() => (feedsVersion(), [...feeds.values()].map((retained) => retained.channels())), () => {
    if(pinsQueued) return;
    pinsQueued = true;
    queueMicrotask(() => {
      pinsQueued = false;
      accountManagers.appNewsManager.keepFeedChannels(retainedChannels(), tabId);
    });
  }));
  const letGoOfChannels = () => accountManagers.appNewsManager.keepFeedChannels([], tabId);
  onCleanup(letGoOfChannels);
  // The tab owns the pins even when the app moves into Document PiP.
  subscribeOn(window)('pagehide', letGoOfChannels);
  subscribeOn(rootScope)('state_cleared', () => retainedChannels().forEach(rereadChannel));

  const restrictedChannels = new Set<PeerId>();
  const checkChannel = (chatId: ChatId) => {
    const chat = feeds.size && apiManagerProxy.getChat(chatId) as Chat.channel | Chat.channelForbidden;
    if((chat?._ !== 'channel' && chat?._ !== 'channelForbidden') || !chat.pFlags.broadcast) {
      return;
    }

    const peerId = chatId.toPeerId(true);
    const restricted = isNewsChannelRestricted(chat);
    restricted ? restrictedChannels.add(peerId) : restrictedChannels.delete(peerId);
    const left = chat._ === 'channel' && !!chat.pFlags.left && !chat.pFlags.in_news;
    feeds.forEach((feed) => feed.setChannelGone(peerId, restricted || (left && feed.tab === 'added' && !feed.query)));
  };
  subscribeOn(rootScope)('chat_update', checkChannel);
  createEffect(on([isNewsSensitiveBlocked, usePageIgnoredRestrictionReasons()], () => {
    const shown = [...feeds.values()].flatMap((feed) => feed.posts().flatMap((post) => post.parts.map((part) => part.peerId)));
    new Set([...restrictedChannels, ...shown]).forEach((peerId) => checkChannel(peerId.toChatId()));
    feeds.forEach((feed) => feed.recheck());
  }, {defer: true}));

  subscribeOn(rootScope)('news_channel_added', () => feeds.get(tabFeedKey('added'))?.invalidate());

  const preloaded = new Set<string>();
  const preload = (post: NewsPost) => {
    if(!untrack(expanded)) preparePeek(post).catch(noop);
    if(preloaded.has(post.key)) {
      return;
    }

    preloaded.add(post.key);
    Promise.resolve(managers.appMessagesManager.preloadChannelHistoryAround(post.message.peerId, post.message.mid))
    .catch(() => preloaded.delete(post.key));
  };

  subscribeOn(rootScope)('account_switched', () => {
    // Dispose the old cards and translation queue before rebinding managers to the new account.
    letGoOfChannels();
    batch(() => {
      dropFeeds(() => true);
      switchFeed(undefined);
    });
    setTranslationPicking(false);
    translator.reset();
    reads.finalizeAll();
    endTimed();
    managers = bindManagersToSession(rootScope.managers);
    accountManagers = bindToAccount();
    bubblesLazyLoadQueue.clear();
    bubbles.setHost(makeBubbleHost());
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

  createEffect(() => {
    if(!isNewsAvailable() && untrack(isNewsOpen)) {
      setNewsOpen(false);
    }
  });

  onCleanup(() => dropFeeds(() => true));

  const inputSearch = new InputSearch({
    placeholder: 'News.Search',
    oldStyle: true,
    debounceTime: 400,
    onChange: (value) => setQuery(value.trim())
  });
  inputSearch.container.classList.add(styles.searchInput);
  onCleanup(() => inputSearch.remove());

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
    if(!Modes.a11y) return;
    if(untrack(visible)) inputSearch.input.focus();
    else focusSearchOnShow = true;
  });
  let focusSearchOnShow = false;

  createEffect(on(isNewsOpen, (open) => {
    const opening = open && untrack(newsOpening);
    if(!opening) {
      return;
    }

    setNewsOpening(undefined);
    focusPost(opening.key);
  }, {defer: true}));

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

  const revealPost = (key: string) => {
    const element = liveCardBack(key);
    if(!element) {
      return;
    }

    const box = scrollable.getBoundingClientRect(), rect = element.getBoundingClientRect();
    scrollable.scrollTop += (rect.top - box.top - (box.height - rect.height) / 2) / getLayoutScale(scrollable, box);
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

  useAnimationGroupActive(NEWS_ANIMATION_GROUP, visible, () => island);


  let scrollable: HTMLDivElement, content: HTMLDivElement, sentinel: HTMLDivElement, header: HTMLElement;
  let scrollableContext: ScrollableContextValue;

  const CARD = '[data-news-key], [data-news-dismissed]';
  const keyOf = (card: Element) => (card as HTMLElement).dataset.newsKey ?? (card as HTMLElement).dataset.newsDismissed;
  const liveCardOf = (key: string) => content.querySelector<HTMLElement>(`[data-news-key="${CSS.escape(key)}"]`);
  const cardOf = (key: string) => liveCardOf(key) ?? content.querySelector<HTMLElement>(`[data-news-dismissed="${CSS.escape(key)}"]`);
  const focusCardOrSearch = (card: HTMLElement | undefined, control?: HTMLElement) => {
    if(!card || !focusNewsControl(card, control)) inputSearch.input.focus({preventScroll: true});
  };

  // Switching views replaces the DOM nodes, so restore by post key rather than element. Tabs restore the exact
  // offset; a new layout keeps the middle post in sight.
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

  const createScrollSaver = () => new ScrollSaver(scrollableContext, '[data-news-key]', true, true);

  onMount(() => setMediaSourceViewport(scrollable, () => {
    const box = scrollable.getBoundingClientRect(), style = getComputedStyle(header);
    const solid = header.getBoundingClientRect().top + parseFloat(style.getPropertyValue('--news-header-solid'));
    const fade = parseFloat(style.getPropertyValue('--news-header-fade'));
    return {top: Math.max(box.top, solid), right: box.right, bottom: box.bottom, left: box.left, fade};
  }));

  const [columns, setColumns] = createSignal(1);

  // Preserve the anchor even at scrollTop zero: a background refresh must not displace the first visible row.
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
   * Prepending a partial row would move visible cards between columns. Hold the newest posts in Added to
   * preserve chronology. In For you, defer the tail of the batch until its slot is offscreen.
   */
  const [held, setHeld] = createSignal<ReadonlySet<string>>(new Set());
  const holdOdd = (of: NewsFeed, anchorKey: string, drawnAbove: () => string[] | undefined, before: Set<string>) => {
    const order = untrack(placedItems).map((item) => item.key);
    const anchorAt = order.indexOf(anchorKey);
    const heldAbove = [...untrack(held)].filter((key) => order.indexOf(key) < anchorAt);
    if(heldAbove.length) setHeld((keys) => new Set([...keys].filter((key) => !heldAbove.includes(key))));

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
  const drawHeldBelow = () => {
    const keys = untrack(held);
    if(!keys.size) return;
    const order = untrack(placedItems);
    const bottom = scrollable.getBoundingClientRect().bottom;
    const below = [...keys].filter((key) => {
      const before = order.slice(0, order.findIndex((item) => item.key === key)).reverse().find((item) => !keys.has(item.key));
      const escaped = before && CSS.escape(before.key);
      const cell = escaped && content.querySelector(
        `[data-news-key="${escaped}"], [data-news-dismissed="${escaped}"], [data-news-stand-in="${escaped}"]`
      );
      return cell && cell.getBoundingClientRect().top >= bottom;
    });
    if(below.length) setHeld((keys) => new Set([...keys].filter((key) => !below.includes(key))));
  };
  onMount(() => subscribeOn(scrollable)('scroll', drawHeldBelow, {passive: true}));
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
  const putBackFeedAnchor = (anchor: ReturnType<typeof captureFeedAnchor>) => {
    if(!anchor()) {
      releaseScrollAnchor?.();
      return;
    }

    const saver = createScrollSaver();
    saver.save();
    holdScrollAnchor(saver);
  };

  const [putAway, setPutAway] = createSignal<{of: NewsFeed, expanded: boolean, heights: ReadonlyMap<string, number>}>();
  const putAwayHeights = () => {
    const away = putAway();
    return away && away.of === feed() && away.expanded === expanded() ? away.heights : undefined;
  };
  const isPutAway = (key: string) => !!putAwayHeights()?.has(key);
  createEffect(on([feed, expanded], () => setPutAway(undefined), {defer: true}));
  const schedulePutAway = debounce(() => putAwayFar(), PUT_AWAY_AFTER, false, true);
  onCleanup(() => schedulePutAway.clearTimeout());
  const aroundSight = (screens: number) => {
    const height = scrollable.clientHeight;
    return {top: scrollable.scrollTop - screens * height, bottom: scrollable.scrollTop + (screens + 1) * height};
  };
  const putAwayFar = () => {
    const current = untrack(feed);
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
  const bringBack = (keys: string[]) => {
    const away = untrack(putAway), heights = untrack(putAwayHeights);
    const back = heights && keys.filter((key) => heights.has(key));
    if(!back?.length) return;
    const rest = new Map(heights);
    back.forEach((key) => rest.delete(key));
    setPutAway({...away, heights: rest});
    if(away.expanded) back.forEach((key) => {
      const card = cardOf(key);
      if(card) card.style.containIntrinsicSize = `auto ${heights.get(key)}px`;
    });
  };
  const liveCardBack = (key: string) => {
    bringBack([key]);
    return liveCardOf(key);
  };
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
    // A rendered post can be shorter than its placeholder, bringing more cards into range without a scroll.
    onCleanup(observeResize(scrollable, () => scheduleBringBack()));
    onCleanup(observeResize(content, () => scheduleBringBack()));
    createEffect(on([items, expanded], () => schedulePutAway()));
  });
  const wholePosts = new Set<string>();
  // A stable slot keeps Solid from reinserting visible siblings during reconciliation, which would restart hover
  // and ripple animations.
  const drawnOrStandIn = (item: NewsItem, compact: boolean, card: () => JSX.Element) => (
    <div class={styles.slot}>
      <Show when={isPutAway(item.key)} fallback={card()}>
        {compact ?
          <div class={styles.standInCell} data-news-stand-in={item.key} /> :
          <div data-news-stand-in={item.key} style={`height: ${untrack(putAwayHeights)?.get(item.key)}px`} />}
      </Show>
    </div>
  );

  const inSight = new Set<string>();
  const [firstInSight, setFirstInSight] = createSignal(0);
  const observed = new Set<HTMLElement>();
  const isWatched = (target: Element) => target.isConnected && observed.has(target as HTMLElement);
  let sightObserver: ReturnType<typeof createAppWindowIntersectionObserver>, headerHeight = 0;
  let listHeight = 0;
  const sightOptions = (top: number): IntersectionObserverInit => ({
    root: scrollable,
    threshold: [0, NEWS_AD_SHOWN_RATIO, 1],
    rootMargin: `-${top}px 0px 0px 0px`
  });
  // A tall post never fits in the viewport. Count a crossing in the reading direction, not the observer's
  // initial sample. Added can be read upwards from the read mark.
  type LineWatch = {
    observer: ReturnType<typeof createAppWindowIntersectionObserver>,
    firstSeen: WeakSet<Element>,
    update: () => void
  };
  const lines: LineWatch[] = [];
  const lineOptions = (top: number, bottom: number): IntersectionObserverInit => ({
    root: scrollable,
    rootMargin: `-${Math.max(0, top)}px 0px -${Math.max(0, bottom)}px 0px`
  });
  const lookAgain = (line: LineWatch) => observed.forEach((element) => line.firstSeen.add(element));
  // Before placement the observer sees a temporary viewport, not what the user read.
  const markAddedRead = (key: string) => {
    const current = untrack(feed);
    if(untrack(readable) && current?.tab === 'added' && !current.query && placedAtReadMark.has(current)) {
      const post = findPost(key);
      post && current.markRead(post);
    }
  };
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
        if(!isWatched(entry.target)) continue;
        const key = (entry.target as HTMLElement).dataset.newsKey;
        if(entry.isIntersecting) inSight.add(key);
        else inSight.delete(key);

        if(entry.intersectionRatio > .99) {
          markAddedRead(key);
        }

        if(entry.intersectionRatio >= NEWS_AD_SHOWN_RATIO && untrack(readable)) {
          const item = untrack(items).find((item) => item.key === key);
          item && isNewsAd(item) && onAdShown(item.ad);
        }
      }

      recountSight();
      scheduleReads();
      const freshKeys = freshKeysOf(current);
      if(freshKeys.size && [...freshKeys].some((key) => inSight.has(key))) {
        setFresh({of: current, keys: new Set([...freshKeys].filter((key) => !inSight.has(key)))});
      }
    }, sightOptions(0));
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
        scrollable.style.setProperty('--news-header-height', height + 'px');
      }
    });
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

  const observeCards = (again?: boolean) => {
    let left = false;
    observed.forEach((element) => {
      if(!element.isConnected) {
        sightObserver.unobserve(element);
        lines.forEach((line) => line.observer.unobserve(element));
        observed.delete(element);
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
  createEffect(on(() => feed()?.posts(), recountSight, {defer: true}));

  const newPosts = createMemo((): {count?: number, reload?: boolean} | undefined => {
    const current = feed();
    if(!current || current.query) {
      return;
    }

    if(current.tab === 'added' && current.hasNewer()) {
      return {reload: true};
    }

    const above = current.posts().slice(0, firstInSight()).filter((post) => isShown(post, current) && !dismissalOf(post));
    if(current.tab === 'forYou') {
      const freshKeys = freshKeysOf(current);
      return above.some((post) => freshKeys.has(post.key)) ? {} : undefined;
    }

    current.readPosition();
    const count = above.filter((post) => current.isUnread(post)).length;
    return count ? {count} : above.some((post) => held().has(post.key)) ? {} : undefined;
  });

  const onNewPosts = (e?: MouseEvent) => {
    const current = feed();
    const button = e?.currentTarget as HTMLElement;
    const doc = content.ownerDocument;
    const hadFocus = Modes.a11y && !!button && doc.activeElement === button;
    if(fresh()?.of === current) setFresh(undefined);
    drawHeld();
    const read = newPosts()?.reload ? reloadFeed(current) : Promise.resolve();

    releaseScrollAnchor?.();
    fastSmoothScrollToStart(scrollable, 'y');
    if(hadFocus) read.catch(noop).then(() => requestAppWindowFrame(() => {
      const active = doc.activeElement;
      if(feed() !== current || (active && active !== doc.body && active !== button && active.isConnected)) return;
      focusFirstCard();
    }));
  };
  const focusFirstCard = () => {
    const key = untrack(items)[0]?.key;
    if(key) bringBack([key]);
    focusCardOrSearch(key ? cardOf(key) : undefined);
  };

  const refresh = async() => {
    const current = feed();
    if(!current) {
      return;
    }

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

  let switching = false;
  const toggleMode = async() => {
    if(switching) {
      return;
    }

    switching = true;
    const sessionManagers = managers;
    const toExpanded = !expanded();
    const direction: NewsZoomDirection = toExpanded ? 'in' : 'out';
    const restoreAnchor = scrollable.scrollTop >= 1 ? captureFeedAnchor() : undefined;
    tabAnchors.clear();

    // Zoom the viewport, not the content. Scroll corrections as posts above grow would turn a content zoom into
    // a slide.
    const away = zoomAway(scrollable, direction);
    let drawn: Promise<void>;
    if(toExpanded) {
      const list = untrack(posts);
      const at = Math.max(0, list.findIndex((post) => post.key === restoreAnchor?.key));
      drawn = prepareBubbles(list.slice(Math.max(0, at - BUBBLES_ABOVE), at + BUBBLES_AT_ONCE), true).catch(noop);
      drawn.then(() => isLeft(sessionManagers) ? undefined : prepareBubbles(list, true)).catch(noop);
    }

    await away?.finished.catch(noop);
    if(drawn) await withTimeout(drawn, BUBBLES_WAIT);
    if(isLeft(sessionManagers)) {
      away?.cancel();
      switching = false;
      return;
    }

    lazyLoadQueue.clear();
    setExpanded(toExpanded);
    away?.cancel();
    if(restoreAnchor) {
      putBackFeedAnchor(restoreAnchor);
    }

    zoomArrive(scrollable, direction);
    switching = false;
  };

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

  // Trackpad pinches arrive as Ctrl+wheel. Only intercept browser zoom over the feed.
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

  const topRoom = () => parseFloat(getComputedStyle(content.parentElement).paddingTop);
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

      if(overlaid()) {
        return;
      }

      const doc = island.ownerDocument;
      const active = doc.activeElement as HTMLElement;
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

  const tabAnchors = new Map<NewsTab, ReturnType<typeof captureFeedAnchor>>();
  subscribeOn(rootScope)('account_switched', () => tabAnchors.clear());
  let tabSwitch = 0;
  const switchTab = async(next: NewsTab) => {
    const id = ++tabSwitch;
    const forward = tabIndex(next) > tabIndex(tab());
    const side = (forward ? -1 : 1) * (I18n.getIsRTL() ? -1 : 1) as 1 | -1;
    if(!query()) tabAnchors.set(tab(), scrollable.scrollTop >= 1 ? captureFeedAnchor(true) : undefined);

    const away = slideAway(content, side);
    if(away) {
      await away.finished.catch(noop);
      away.cancel();
      if(id !== tabSwitch) {
        return;
      }
    }

    cancelAnimationByKey(scrollable);
    scrollable.scrollTop = 0;
    setTab(next);
    const anchor = query() ? undefined : tabAnchors.get(next);
    anchor ? putBackFeedAnchor(anchor) : releaseScrollAnchor?.();
    slideArrive(content, -side as 1 | -1);
  };

  const [dismissed, setDismissed] = createSignal<ReadonlyMap<string, NewsDismissal>>(new Map());
  const hiddenChannels = createMemo(() => new Set(appState.newsHiddenChannels ?? []));
  const isChannelShown = (peerId: PeerId) => !hiddenChannels().has(peerId);
  // A recommendation can group posts from several channels. Hiding a channel applies only to For you, as on iOS.
  const isShown = (post: NewsPost, of: Pick<NewsFeed, 'tab' | 'query'>) => of?.tab !== 'forYou' || !!of.query ||
    post.parts.every((part) => isChannelShown(part.peerId));
  const dismissalOf = (post: NewsPost, of = feed()) => of?.tab === 'forYou' && !of.query ? dismissed().get(post.key) : undefined;
  const [lingering, setLingering] = createSignal<ReadonlySet<string>>(new Set());
  const posts = createMemo(() => {
    const current = feed();
    return (current?.posts() ?? []).filter((post) => {
      const dismissal = dismissalOf(post, current);
      return dismissal ? !dismissal.gone : isShown(post, current) || lingering().has(post.key);
    });
  });

  createEffect(() => {
    feed();
    const tabFeed = feeds.get(tabFeedKey(tab()));
    const list = tabFeed?.posts();
    setNewsPosts(!list || (!list.length && tabFeed.loading()) ?
      undefined :
      list.filter((post) => !dismissalOf(post, tabFeed) && isShown(post, tabFeed)));
  });
  onCleanup(() => setNewsPosts(undefined));

  const swapPost = (key: string, change: () => void, faded = true, focus = faded) => {
    const fromHeight = cardOf(key)?.offsetHeight;
    change();
    const element = cardOf(key);
    if(!element || fromHeight === undefined) {
      return;
    }

    // The bubble mounts after its card. Force real layout for the next frame's measurement while preserving the
    // containment imposed by `content-visibility: auto`.
    Object.assign(element.style, {contentVisibility: 'visible', contain: 'layout style paint'});
    const settle = () => {
      element.style.removeProperty('content-visibility');
      element.style.removeProperty('contain');
    };
    requestAppWindowFrame(() => {
      const swap = element.isConnected && swapIn(element, fromHeight, faded);
      swap ? swap.finished.catch(noop).then(settle) : settle();
    });
    if(Modes.a11y && focus) doubleAppWindowFrame().then(() => {
      const active = element.ownerDocument.activeElement;
      const lost = !active || active === element.ownerDocument.body || !active.isConnected || element.contains(active);
      if(lost && element.isConnected) focusNewsControl(element);
    });
  };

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

  // As on iOS, time one action until News becomes visible again. Queue it at the start so closing the tab
  // doesn't lose it.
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

  const surfaceOf = (of: NewsFeed) => of?.query ? 'search' : of?.tab === 'added' ? 'added' : 'feed';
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

  // Serialize votes per post so Undo cannot overtake the dismissal.
  const votes = new Map<string, Promise<unknown>>();
  const getVoteTarget = (post: NewsPost): NewsDismissal['target'] => ({peerId: post.parts[0].peerId, mid: post.parts[0].mid});
  const vote = (post: NewsPost, like: boolean, undoes?: Promise<unknown>, target: NewsDismissal['target'] = getVoteTarget(post)) => {
    const sessionManagers = managers;
    const before: Promise<unknown> = votes.get(post.key) ?? Promise.resolve();
    const parts = post.parts.map((part) => makeFullMid(part));
    const gone = !post.parts.some((part) => part.peerId === target.peerId && part.mid === target.mid);
    const send = () => gone ?
      sessionManagers.appNewsManager.forgetDismissal(parts) :
      sessionManagers.appNewsManager.votePost(target.peerId, target.mid, like, parts);
    const sent = before.catch(noop).then(() => undoes ? undoes.then((taken) => taken ? send() : true, () => true) : send());
    votes.set(post.key, sent);
    return sent;
  };
  const isLeft = (sessionManagers: typeof managers) => isSessionLeaving(getManagersSession(sessionManagers));
  const whenVoted = (sent: Promise<unknown>, failed: (err?: ApiError) => void, taken?: () => void) =>
    sent.then((ok) => ok ? taken?.() : failed(), failed);
  const sayVoteFailed = (err: ApiError | undefined, sessionManagers: typeof managers) =>
    toastError(err, 'news: the vote was not taken', sessionManagers);

  const dismiss = (post: NewsPost) => {
    const sessionManagers = managers;
    const sent = vote(post, false);
    swapPost(post.key, () => setDismissal(post.key, {vote: sent, target: getVoteTarget(post)}));
    const failed = (err?: ApiError) => {
      if(isLeft(sessionManagers)) return;
      const now = dismissed().get(post.key);
      if(now?.vote === sent && now.reason !== 'channel') swapPost(post.key, () => setDismissal(post.key, undefined));
      sayVoteFailed(err, sessionManagers);
    };
    whenVoted(sent, failed);
  };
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
  const confirmChoice = (post: NewsPost, others: string[]) => {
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

  // Like iOS, pin only ads that have actually been seen. Unseen ads can still move as posts arrive.
  let adAnchors = new WeakMap<NewsFeed, {version: number, anchors: Map<string, NewsAdAnchor>}>();
  const seenAds = new Set<string>();
  const placedItems = createMemo(() => {
    const list = posts();
    const current = feed();
    if(!current || current.query) {
      return list;
    }

    let placing = adAnchors.get(current);
    if(placing?.version !== current.adsVersion()) adAnchors.set(current, placing = {version: current.adsVersion(), anchors: new Map()});
    placing.anchors.forEach((_, key) => seenAds.has(key) || placing.anchors.delete(key));
    const placed = placeNewsAds(list.map((post) => post.key), current.ads(), current.adRule(), placing.anchors);
    return list.flatMap((post): NewsItem[] => placed.has(post.key) ? [post, placed.get(post.key)] : [post]);
  });
  const placedAtReadMark = new WeakSet<NewsFeed>();
  const [openedAt, setOpenedAt] = createSignal<{of: NewsFeed, key: string}>();
  const readMarkKey = () => {
    const current = feed();
    if(current?.tab !== 'added' || current.query) return;
    const placed = openedAt();
    return placed?.of === current ? placed.key : current.readAnchor();
  };
  const items = createMemo(() => {
    const list = placedItems(), keys = held(), mark = readMarkKey();
    const drawn = keys.size ? list.filter((item) => !keys.has(item.key) || item.key === mark) : list;
    return getNewsWholeRows(drawn, !expanded() && !feed()?.isEnd() ? columns() : 1, mark);
  });
  const positions = createMemo(() => new Map(items().map((item, index) => [item.key, index + 1])));

  const segments = createMemo((): [NewsItem[], NewsItem[]] | undefined => {
    const current = feed();
    const after = current?.query ? undefined : current?.interestsAfter();
    if(after === undefined) {
      return;
    }

    const list = items();
    let at = 0;
    if(after !== null) {
      const all = current.posts(), index = all.findIndex((post) => post.key === after);
      const drawn = new Set(list.map((item) => item.key));
      const anchor = all.slice(0, index + 1).reverse().find((post) => drawn.has(post.key));
      at = anchor ? list.findIndex((item) => item.key === anchor.key) + 1 : 0;
    }

    if(list[at] && isNewsAd(list[at])) ++at;
    if(!expanded()) at -= at % columns();
    return [list.slice(0, at), list.slice(at)];
  });
  const firstItems = () => segments()?.[0] ?? items();
  const restItems = () => segments()?.[1] ?? [];

  const [translationPicking, setTranslationPicking] = createSignal(false);
  const [askedLanguages, setAskedLanguages] = createSignal<ReadonlyMap<TranslatableLanguageISO, number>>();
  // `mapArray` avoids redetecting every post when a page arrives or one language resolves.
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

  createEffect(on(isNewsOpen, (open) => {
    if(!open) {
      setTranslationPicking(false);
    }
  }, {defer: true}));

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

  createEffect(() => visible() && import('@components/news/settingsTab').then(({preloadNewsSettings}) => preloadNewsSettings(), noop));

  let settingsOpen = false;
  const openSettings = async() => {
    if(settingsOpen) return;
    settingsOpen = true;
    const sessionManagers = managers;
    try {
      const {default: showNewsSettings} = await import('@components/news/settingsTab');
      if(!untrack(visible) || isLeft(sessionManagers)) {
        settingsOpen = false;
        return;
      }

      await showNewsSettings({
        managers: sessionManagers,
        feedLanguages: untrack(() => translator.getForeignLanguages(posts())),
        canTranslateFeed: untrack(translator.canTranslateFeed),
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

          const forYou = feeds.get(tabFeedKey('forYou'));
          if(forYou && !forYou.posts().length) refreshFeed(forYou);
        }}
      />
    </Show>
  );

  const skeletonCount = () => {
    const laidOut = scrollable?.isConnected;
    const height = laidOut ? scrollable.clientHeight : innerHeight;
    const across = expanded() ? 1 : laidOut ? columns() : 2;
    if(posts().length) {
      return across;
    }

    const rows = Math.ceil(height / (expanded() ? SKELETON_POST_HEIGHT : SKELETON_CELL_HEIGHT));
    return Math.max(1, rows) * across;
  };

  const [skeleton, setSkeleton] = createSignal<{count: number}>();
  let skeletonGroup: HTMLElement, skeletonLeaving: Animation;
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

    queueMicrotask(() => {
      if(untrack(revealing)) return;
      firstPagePromises = undefined;
      skeletonLeaving || setSkeleton(undefined);
    });
  }));

  /**
   * Added opens with the oldest unread post at the bottom, as on iOS. Don't mark placement complete until its
   * card is mounted.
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
    observeCards(true);
  };
  createEffect(on([feed, items, visible, putAway], () => placeAtReadMark(untrack(feed))));

  const loadNewerNearTop = () => {
    const current = untrack(feed);
    if(current?.tab === 'added' && !current.query && untrack(current.hasNewer) && scrollable.scrollTop < scrollable.clientHeight) {
      current.loadNewer();
    }
  };
  onMount(() => subscribeOn(scrollable)('scroll', loadNewerNearTop, {passive: true}));
  createEffect(on(() => {
    const current = feed();
    return !!current?.hasNewer() && !current.loading() && !current.refreshing();
  }, (ready) => ready && loadNewerNearTop(), {defer: true}));

  const revealFirstPage = (waiting: Promise<any>[]) => {
    reveal?.cut();
    const group = untrack(skeleton) && skeletonGroup?.isConnected ? skeletonGroup : undefined;
    const held = content.animate([{opacity: 0}, {opacity: 0}], {fill: 'forwards'});
    const shiftOf = () => getOffsetTopIn(content, scrollable) - getOffsetTopIn(group, scrollable);
    const standing = group && standSkeleton(group, shiftOf());
    const unfollow = group ? followSkeleton(standing, shiftOf, false) : noop;
    setRevealing(true);
    const end = () => {
      if(reveal !== current) return false;
      reveal = undefined;
      held.cancel();
      setRevealing(false);
      unfollow();
      return true;
    };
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
  let reveal: {of: NewsFeed, cut: () => void};
  createEffect(on(feed, (shown) => reveal && reveal.of !== shown && reveal.cut(), {defer: true}));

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

  const followSkeleton = (animation: Animation, to: () => number, fading: boolean) => {
    return observeResize(content, () => moveSkeleton(animation, to(), fading));
  };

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

    if(first && skeletonGroup?.isConnected && untrack(skeleton) && !skeletonLeaving) {
      const group = skeletonGroup;
      leaveSkeleton(group, () => getOffsetTopIn(first, scrollable) - getOffsetTopIn(group, scrollable), () => setSkeleton(undefined));
    }
  }, {defer: true}));

  const onAdOpen = (ad: SponsoredMessage.sponsoredMessage, media?: boolean) => isLeft(managers) || appImManager.onSponsoredMessageClick(ad, media);
  const onAdShown = (ad: SponsoredMessage.sponsoredMessage) => {
    const key = getNewsAdKey(ad);
    if(seenAds.has(key)) return;
    seenAds.add(key);
    managers.appMessagesManager.viewSponsoredMessage(ad.random_id).catch(() => seenAds.delete(key));
  };
  const onAdHidden = (ad: SponsoredMessage.sponsoredMessage) => {
    const key = getNewsAdKey(ad);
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

  let island: HTMLElement, unseenChat: Animation, islandFade: Animation;
  let islandHidden = false;

  // The top bar and composer stack above News. Hide the opening chat until `peer_ready` so neither flashes
  // through.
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

  let openedFrom: {key: string, kind?: string, index?: number};
  const onOpen = (post: NewsPost) => {
    if(isLeft(managers)) return;
    forgetLinkTarget();
    if(Modes.a11y) openedFrom = {key: post.key};
    reportEvent(post, 'open_post');
    showChat();
    const peerId = opening = post.message.peerId;
    setNewsHoldsColumn(true);
    unseenChat = appImManager.chat?.container.animate([{opacity: 0}], {fill: 'forwards'});
    const wayBack = holdWayBack(peerId);

    setTimeout(() => opening === peerId && stopOpening(), OPEN_TIMEOUT);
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

  let linkPressedUntil = 0, linkPressedIn: typeof openedFrom;
  onMount(() => {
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
    const onLinkPress = (e: MouseEvent) => {
      if(getBubbleOpenTarget(e.target as HTMLElement)) return;
      const anchor = (e.target as HTMLElement).closest<HTMLElement>('a[href]');
      if(!anchor) return;
      // The first press unfolds the quote or reveals the spoiler; it isn't a link visit.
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
    bubbles.attachClicks(content);
  });
  const forgetLinkTarget = () => {
    linkPressedUntil = 0;
    appImManager.openNextFromNews(undefined, 0);
  };
  createEffect(on(isNewsOpen, (open) => open || forgetLinkTarget(), {defer: true}));
  subscribeOn(rootScope)('account_switched', forgetLinkTarget);
  subscribeOn(appImManager)('peer_changed', (chat) => {
    if(!chat?.peerId || !chat.fromNews || !untrack(isNewsOpen) || heldWayBack.has(chat.peerId)) return;
    if(Modes.a11y && linkPressedIn && Date.now() <= linkPressedUntil) openedFrom = linkPressedIn;
    linkPressedUntil = 0;
    if(appImManager.chats.indexOf(chat) > 0) return;
    holdWayBack(chat.peerId, true);
  });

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
    if(!chat.peerId || chat.peerId !== opening) {
      stopOpening();
    }
  });

  subscribeOn(appImManager)('peer_ready', async(chat) => {
    const peerId = opening;
    if(!peerId || chat.peerId !== peerId) {
      return;
    }

    await waitForChatMedia(chat.container, MEDIA_WAIT);
    if(opening !== peerId) {
      return;
    }

    revealChat(chat.container);
  });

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

  subscribeOn(appImManager)('peer_leaving_canceled', (chat) => {
    if(!chat.fromNews || appImManager.chat !== chat) {
      return;
    }

    islandFade?.cancel();
    islandFade = undefined;
    islandHidden = true;
    setNewsHoldsColumn(false);
  });

  const [peeked, setPeeked] = createSignal<NewsItem>();
  const [peekTappable, setPeekTappable] = createSignal(false);
  let peekLayer: HTMLDivElement, peekCard: HTMLDivElement, peekClosing = false;
  const preparePeek = (item: NewsItem) => isNewsAd(item) ? Promise.resolve() : preparePostBubbles(item, true);
  let peekAsked = 0, peekWanted: string, peekSwitch: Promise<unknown>;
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
    while(peekSwitch && asked === peekAsked) {
      await peekSwitch;
    }

    if(asked !== peekAsked || (item.key === peeked()?.key && !peekClosing) || !isPeekable(item)) {
      return;
    }

    const switching = !!peeked() && !peekClosing;
    const fromHeight = switching ? peekCard.offsetHeight : 0;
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
  createEffect(() => {
    if(!peekTappable() || !peeked()) return;
    subscribeOn(island.ownerDocument)(CLICK_EVENT_NAME, (e: MouseEvent) => {
      const shown = untrack(peeked);
      const rect = peekCard?.isConnected && peekCard.getBoundingClientRect();
      const inside = rect && e.clientX >= rect.left && e.clientX < rect.right && e.clientY >= rect.top && e.clientY < rect.bottom;
      if(e.button || !inside || !shown || isNewsAd(shown) || peekClosing || (e.target as HTMLElement).closest?.('.btn-menu')) return;
      // The trailing click can land on a link in the departing peek.
      cancelEvent(e);
      cancelClickOrNextIfNotClick(e);
      contextMenuController.close();
      onOpen(shown);
    }, {capture: true});
  });

  // iOS counts half a post or, for tall posts, half a viewport. A peek replaces the feed's reads and reports the
  // whole-post role.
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
  const onReadsActivity = createReadMetricsActivity(() => reads);
  createEffect(on(readable, (seen) => {
    if(seen) onReadsActivity();
    // A hidden tab may get no further frames. End reads now or hidden time will count.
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
      preparePeek(item).catch(noop);
      const timeout = win.setTimeout(() => {
        shown = true;
        doc.body.classList.add('no-select');
        cancelSelection();
        showPeek(item);
      }, PEEK_HOLD_DELAY);

      // Native image dragging in Firefox steals the pointer from the peek.
      const onDragStart = (e: DragEvent) => {
        if(shown) cancelEvent(e);
        else release();
      };
      const onMove = (e: MouseEvent) => {
        if(!shown) {
          if(Math.hypot(e.clientX - startX, e.clientY - startY) > PEEK_MOVE_TOLERANCE) release();
          return;
        }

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
          swallowNextClick(win);
          doc.body.classList.remove('no-select');
          hidePeek();
        }
      };

      doc.addEventListener('mousemove', onMove);
      doc.addEventListener('mouseup', release, {capture: true});
      doc.addEventListener('dragstart', onDragStart, {capture: true});
      win.addEventListener('blur', release);
      const stopFollowingWindow = onAppWindowChange(release);
    };

    subscribeOn(content)('mousedown', onMouseDown);
  };

  const onOpenMedia = (post: NewsPost, index: number, element: HTMLElement) => {
    if(isLeft(managers)) return;
    const parts = getNewsGallery(post);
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

  const canOpenMenu = () => (!peeked() || peekTappable()) && untrack(visible);
  const adMenu = {buttons: (ad: SponsoredMessage.sponsoredMessage) => getNewsAdButtons(ad, onAdHidden), canOpen: canOpenMenu};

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
  // Don't pass this directly to `For`: its index accessor would be mistaken for `peek`.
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
          scheduleReads();
        }}
        peek={peek}
      />
    ));
  const renderExpanded = (item: NewsItem) => drawnOrStandIn(item, false, () => renderExpandedPost(item));

  const focusFeedEnd = (e: MouseEvent) => {
    if(!Modes.a11y || content.ownerDocument.activeElement !== e.currentTarget) return;
    const cards = content.querySelectorAll<HTMLElement>('[data-news-key]');
    const last = cards[cards.length - 1];
    if(!last || !focusNewsControl(last)) inputSearch.input.focus({preventScroll: true});
  };

  // Consecutive hidden pages leave the sentinel visible and could load the entire feed unattended.
  const [idlePages, setIdlePages] = createSignal(0);
  createEffect(on(feed, () => setIdlePages(0)));
  const reloadFeed = (current: NewsFeed) => current.reload().then(() => {
    if(current === untrack(feed) && !current.failed()) setIdlePages(0);
  });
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
      onInteresting: (post) => {
        whenVoted(vote(post, true), (err) => sayVoteFailed(err, managers), () => toastNew({langPackKey: 'News.Feedback.More'}));
      },
      onNotInterested: dismiss,
      getTranslationState: (post) => translator.getPostMenuState(post),
      onTranslate: (post) => translator.translatePost(post),
      onTranslateTo: (post) => pickNewsLanguage(false).then((lang) => translator.translatePost(post, lang), noop),
      onShowOriginal: (post) => translator.showOriginal(post),
      onShare: async(post) => {
        const sessionManagers = managers;
        // Each album lookup reads history. Ask once even when several parts are visible.
        const asked = new Set<string>();
        const leads = post.parts.filter((part) => {
          const key = getNewsPostKey(part);
          return !asked.has(key) && !!asked.add(key);
        });
        // Albums can span unloaded pages. Abort on lookup failure rather than forwarding only the visible parts.
        let midsOf: (readonly [PeerId, number[]])[];
        try {
          midsOf = await Promise.all(leads.map(async(part) => {
            if(part.grouped_id) {
              await sessionManagers.appMessagesManager.preloadChannelHistoryAround(part.peerId, part.mid);
            }

            const mids = await sessionManagers.appMessagesManager.getMidsByMessage(part);
            const there = await Promise.all(mids.map((mid) => sessionManagers.appMessagesManager.getMessageByPeer(part.peerId, mid)));
            const messages = there.filter((message): message is Message.message => message?._ === 'message');
            if(!await canForwardAll(messages, sessionManagers)) throw undefined;
            return [part.peerId, messages.map((message) => message.mid)] as const;
          }));
        } catch(err) {
          if(err !== undefined && !isLeft(sessionManagers)) toastError(err as ApiError, 'news: the post was not read to share', sessionManagers);
          return;
        }

        if(isSessionLeaving(getManagersSession(sessionManagers))) {
          return;
        }

        const byPeer = new Map<PeerId, Set<number>>();
        midsOf.forEach(([peerId, mids]) => mids.forEach((mid) => (byPeer.get(peerId) ?? byPeer.set(peerId, new Set()).get(peerId)).add(mid)));
        if(!byPeer.size) return;
        return showForwardPopup(Object.fromEntries([...byPeer].map(([peerId, mids]) => [peerId, [...mids].sort((a, b) => a - b)])));
      },
      canShare: (post) => canForwardAll(post.parts, managers),
      onAdHidden,
      onShown: (item) => IS_TOUCH_SUPPORTED && !expanded() && !isNewsAd(item) && showPeek(item, true),
      onHidden: () => IS_TOUCH_SUPPORTED && hidePeek(),
      middleware: createMiddleware().get()
    });
    onCleanup(() => menu.destroy());
    attachPeek();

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

  // Move the controls into visual order so keyboard navigation follows the responsive layout.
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
  const tabsControl = resolveChildren(() => <NewsTabs value={tab()} panel={feedPanelId} onChange={switchTab} onReselect={() => onNewPosts()} />);
  const searchControl = <div class={styles.search}>{inputSearch.container}</div> as HTMLElement;
  const modeControl = resolveChildren(() => <NewsModeButton expanded={expanded()} onClick={toggleMode} />);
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
  const closeControl = resolveChildren(() => (
    <Button.Icon
      class={classNames(styles.closeButton, sizes.isMobile && styles.backButton)}
      icon={sizes.isMobile ? 'left' : 'close'}
      aria-label={I18n.format(sizes.isMobile ? 'AccDescr.Back' : 'Close', true)}
      onClick={() => setNewsOpen(false)}
    />
  ));
  let headerLayout: string;
  const orderHeader = () => {
    const layout = header.ownerDocument.defaultView.getComputedStyle(header).getPropertyValue('--news-header-layout').trim();
    if(layout === headerLayout) return;
    headerLayout = layout;
    // Moving a focused input can blur it and lose the caret.
    const doc = header.ownerDocument, focused = doc.activeElement as HTMLElement;
    const keep = focused && header.contains(focused) ? focused : undefined;
    const input = keep instanceof doc.defaultView.HTMLInputElement ? keep : undefined;
    const selection = input && [input.selectionStart, input.selectionEnd] as const;
    const [close, mode, settings, tabs] = [closeControl, modeControl, settingsControl, tabsControl].map((control) => control() as Node);
    if(layout === 'phone') {
      header.append(close, searchControl, mode, settings, moreControl, tabs);
    } else if(layout === 'tiny') {
      headerLead.append(settings);
      headerActions.append(moreControl, mode, close);
      header.append(headerLead, headerActions, tabs, searchControl);
    } else {
      headerLead.append(settings, tabs);
      headerActions.append(moreControl, mode, close);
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
        inert={Modes.a11y && !visible() ? true : undefined}
        aria-label={I18n.format('News', true)}
      >
        <div class={styles.islandContent}>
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
              <Show when={feed()?.failed()}>
                <div class={styles.empty}>
                  {i18n('News.LoadFailed')}
                  <Button class={classNames('btn-transparent', styles.retry)} onClick={(e) => (focusFeedEnd(e), feed().retry())}>
                    {i18n('News.Retry')}
                  </Button>
                </div>
              </Show>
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

export function NewsIslandMount(props: {chatOpen: boolean}) {
  return <NewsIsland chatOpen={props.chatOpen} />;
}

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

  let openingOverChat = false;
  const sizes = useMediaSizes();
  createEffect(on([isNewsOpen, chatOpen, () => sizes.isMobile], ([open, isChatOpen, isMobile], previous) => {
    const [wasOpen, wasChatOpen, wasMobile] = previous ?? [false, isChatOpen, false];
    if(!open) openingOverChat = false;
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

export function mountNewsColumn(anchor: HTMLElement) {
  // CSS module hashes change on hot reload. The mount needs a stable lookup key.
  mountAfter(anchor, 'news-column-mount', () => <NewsColumn />).classList.add(styles.mount);
}
