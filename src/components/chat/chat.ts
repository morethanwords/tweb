import type {AdminLog, ChatRights} from '@appManagers/appChatsManager';
import type {RequestWebViewOptions} from '@appManagers/appAttachMenuBotsManager';
import type {HistoryStorageKey, MessageSendingParams, MessagesStorageKey, MyMessage, RequestHistoryOptions} from '@appManagers/appMessagesManager';
import type {AppImManager, ChatNewsVisit, ChatSetPeerOptions} from '@lib/appImManager';
import type {ChatFeedSink} from '@components/chat/feedActions';
import EventListenerBase from '@helpers/eventListenerBase';
import {logger, LogTypes} from '@lib/logger';
import rootScope from '@lib/rootScope';
import ChatBubbles, {FullMid, splitFullMid} from '@components/chat/bubbles';
import ChatContextMenu from '@components/chat/contextMenu';
import ChatInput, {CHAT_INPUT_BASE_HEIGHT} from '@components/chat/input';
import ChatSelection from '@components/chat/selection';
import ChatTopbar from '@components/chat/topbar';
import {NULL_PEER_ID, REPLIES_PEER_ID, SEND_PAID_WITH_STARS_DELAY, VERIFICATION_CODES_BOT_ID} from '@appManagers/constants';
import getAutoDeleteUnavailablePeerIds from '@appManagers/utils/peers/getAutoDeleteUnavailablePeerIds';
import mediaSizes, {ScreenSize} from '@helpers/mediaSizes';
import ChatSearch from '@components/chat/search';
import IS_TOUCH_SUPPORTED from '@environment/touchSupport';
import ChatBackgroundGradientRenderer from '@components/chat/gradientRenderer';
import {ChatBackgroundTransition} from '@components/chat/bubbles/chatBackground';
import {AppManagers} from '@lib/managers';
import SlicedArray from '@helpers/slicedArray';
import themeController from '@helpers/themeController';
import AppSharedMediaTab from '@components/sidebarRight/tabs/sharedMediaTab';
import noop from '@helpers/noop';
import middlewarePromise from '@helpers/middlewarePromise';
import indexOfAndSplice from '@helpers/array/indexOfAndSplice';
import {Message, WallPaper, Chat as MTChat, Reaction, AvailableReaction, MessageEntity, PaymentsPaymentForm, InputPeer, User, StoriesStealthMode, Theme} from '@layer';
import {getChatBackgroundFromFullPeer} from '@components/chat/chatTheme';
import {toastNew} from '@components/toast';
import animationIntersector, {AnimationItemGroup} from '@components/animationIntersector';
import apiManagerProxy from '@lib/apiManagerProxy';
import deferredPromise, {CancellablePromise, bindPromiseToDeferred} from '@helpers/cancellablePromise';
import {isDialog} from '@appManagers/utils/dialogs/isDialog';
import getDialogKey from '@appManagers/utils/dialogs/getDialogKey';
import getHistoryStorageKey, {getHistoryStorageType} from '@appManagers/utils/messages/getHistoryStorageKey';
import getMessageThreadId from '@appManagers/utils/messages/getMessageThreadId';
import isForwardOfForward from '@appManagers/utils/messages/isForwardOfForward';
import getPeerId from '@appManagers/utils/peers/getPeerId';
import {SendReactionOptions} from '@appManagers/appReactionsManager';
import {MiddlewareHelper, getMiddleware} from '@helpers/middleware';
import {Accessor, createEffect, createMemo, createRoot, createSignal, on, onCleanup, Signal, untrack} from 'solid-js';
import TopbarSearch from '@components/chat/topbarSearch';
import createUnifiedSignal from '@helpers/solid/createUnifiedSignal';
import liteMode from '@helpers/liteMode';
import {useFullPeer, type PeerFull} from '@stores/fullPeers';
import {useAppConfig, useAppState} from '@stores/appState';
import callbackify from '@helpers/callbackify';
import useIsNightTheme from '@hooks/useIsNightTheme';
import useStars, {refreshStars, releaseReservedStars, reserveStars} from '@stores/stars';
import {getPendingPaidReactionKey, PENDING_PAID_REACTION_SENT_ABORT_REASON, PENDING_PAID_REACTIONS, PendingPaidReaction} from '@components/chat/reactions';
import showUndoablePaidTooltip, {paidReactionLangKeys} from '@components/chat/undoablePaidTooltip';
import namedPromises from '@helpers/namedPromises';
import {getCurrentNewMediaPopup} from '@components/popups/newMedia';
import PriceChangedInterceptor from '@components/chat/priceChangedInterceptor';
import {isVerificationBot} from '@components/chat/utils';
import isPeerSensitive from '@helpers/isPeerSensitive';
import {isChannelInNews} from '@components/news/membership';
import {isTempId} from '@appManagers/utils/messages/isTempId';
import {usePeer} from '@stores/peers';
import {useAppSettings} from '@stores/appSettings';
import useHistoryStorage from '@stores/historyStorages';
import useTopbarBarsHeight from '@stores/topbarBarsHeight';
import useAutoDownloadSettings, {ChatAutoDownloadSettings} from '@hooks/useAutoDownloadSettings';
import usePeerTranslation from '@hooks/usePeerTranslation';
import debounce from '@helpers/schedulers/debounce';
import appNavigationController from '@components/appNavigationController';
import {LEFT_COLUMN_ACTIVE_CLASSNAME, RIGHT_COLUMN_ACTIVE_CLASSNAME, APP_TABS} from '@lib/appColumns';
import {doubleRaf} from '@helpers/schedulers';
import {getHeavyAnimationPromise} from '@hooks/useHeavyAnimationCheck';
import {AckedResult} from '@lib/superMessagePort';
import SolidJSHotReloadGuardProvider, {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import hasRights from '@appManagers/utils/chats/hasRights';
import {ChatType, isConversationChatType} from '@components/chat/chatType';
import {type ChatTarget, getChatTarget, isSameChatTarget} from '@components/chat/chatTarget';
import {setMediaSourceViewport} from '@components/mediaViewer/clipPath';
import {animateSingle} from '@helpers/animation';
import {lerp} from '@helpers/lerp';
import {EASING_Y} from '@components/chat/bubbleShape';
import {measureOutgoingMessageGradientCounterMove} from '@helpers/outgoingMessageGradient';
import focusSearchInput from '@components/chat/focusSearchInput';
import createStyleRule from '@helpers/dom/createStyleRule';
import {isAgentBotPeer, isBubblelessChat} from '@components/chat/agent/agentChat';
import getBubblelessWallPaper from '@components/chat/bubblelessBackground';
import {hotHost, hotHostsBy} from '@helpers/hotModule';

export type ChatSearchKeys = Pick<RequestHistoryOptions, 'query' | 'isCacheableSearch' | 'isPublicHashtag' | 'savedReaction' | 'fromPeerId' | 'inputFilter' | 'hashtagType'>;

export type FinishPeerChangeOptions = {
  peerId: PeerId,
  isTarget?: boolean,
  isJump?: boolean,
  lastMsgId?: number,
  startParam?: string,
  middleware: () => boolean,
  text?: string,
  entities?: MessageEntity[],
  deferInputLayout?: (layout: () => void) => void
};

export const CHAT_SEARCH_KEYS: (keyof ChatSearchKeys)[] = ['query', 'isCacheableSearch', 'isPublicHashtag', 'savedReaction', 'fromPeerId', 'inputFilter', 'hashtagType'];

const STUCK_SET_PEER_TIMEOUT = 15000;

export default class Chat extends EventListenerBase<{
  setPeer: (mid: number | undefined, isTopMessage: boolean) => void
}> {
  public container: HTMLElement;
  public bubblesViewport: HTMLElement;

  public topbar: ChatTopbar;
  public bubbles: ChatBubbles;
  public input: ChatInput;
  public selection: ChatSelection;
  public contextMenu: ChatContextMenu;
  public search: ChatSearch | undefined;

  private priceChangedInterceptor: PriceChangedInterceptor;

  public wasAlreadyUsed: boolean;

  public peerId: PeerId;
  public threadId: number | undefined;
  public monoforumThreadId: number | undefined;
  public savedReaction: (Reaction.reactionCustomEmoji | Reaction.reactionEmoji)[];
  public isPublicHashtag: boolean;
  public isCacheableSearch: boolean;
  public query: string;
  public inputFilter: RequestHistoryOptions['inputFilter'];
  public hashtagType: 'this' | 'my' | 'public';
  public peerIdSignal: Signal<PeerId>;
  public chatPaddingTop: Signal<number>;
  public chatPaddingBottom: Signal<number>;

  public setPeerPromise: Promise<void> | null | undefined;
  private setPeerPromiseStartedAt: number;
  private setPeerPromiseOpens: boolean;
  private setPeerPromiseChangesSearch: boolean;
  private jumpAfterOpening: ChatSetPeerOptions | undefined;
  private bubblelessAfterSetPeer: Promise<void> | undefined;
  /** The parts (the top bar, the composer) are the open chat's: `false` till its first screen is in */
  public peerChanged: boolean;

  public log: ReturnType<typeof logger>;

  public type: ChatType;
  public messagesStorageKey: MessagesStorageKey;
  public disposeHistoryStorage: (() => void) | undefined;
  public isStandalone: boolean;

  public noForwards: boolean;

  /** Preview mode (Shift+Click on a dialog): no readHistory / readMessages / incrementMessageViews, no global background swap. */
  public isPreview: boolean;

  /** Set by the preview popup before `setPeer`: the topbar's close button tears down the popup instead of `chat.pop()` against `appImManager.chat`. */
  public onPreviewClose?: () => void;

  public inited: boolean | undefined;
  private wasInited = false;

  public isRestricted: boolean;
  public autoDownload: ChatAutoDownloadSettings;

  public sharedMediaTab: AppSharedMediaTab | undefined;
  public sharedMediaTabs: AppSharedMediaTab[];

  public isBot: boolean;
  public isChannel: boolean;
  public isBroadcast: boolean;
  public isLikeGroup: boolean;
  public isAnyGroup: boolean;
  public isMegagroup: boolean;
  public isForum: boolean;
  public isAllMessagesForum: boolean;
  public isAnonymousSending: boolean;
  private isRefreshingStars?: boolean;
  public isUserBlocked: boolean | undefined;
  public isPremiumRequired: boolean;
  public isMonoforum: boolean;
  public isBotforum: boolean;
  public isAgentPeer: boolean;
  public isAgent: boolean;
  /** Snapshot the mode for the whole render so messages agree even if the setting changes mid-open. */
  public isBubbleless: boolean;
  public canManageDirectMessages: boolean;
  public canManageBotforumTopics: boolean;
  public isTemporaryThread: boolean;
  public noInput: boolean;
  public fromNews: boolean;
  /** Reopened after a lock under another chat: it reads nothing till it is returned to */
  public isCovered: boolean;
  /**
   * Attribute reads to the recommendation that opened the channel: `opened` for that post, `neighbour` for the
   * others.
   */
  private _newsVisit: ChatNewsVisit | undefined;
  /** Where media opened in this chat's bubbles is told of, in place of the channel's own reporting (News). */
  public feedSink?: ChatFeedSink;

  /** The visit a recommendation began here: the reads on screen end under the old one and go on under the new (iOS). */
  public get newsVisit(): ChatNewsVisit | undefined {
    return this._newsVisit;
  }

  public set newsVisit(visit: ChatNewsVisit | undefined) {
    if(this._newsVisit === visit) return;
    this._newsVisit = visit;
    this.bubbles?.scheduleReadMetricsBatch();
  }
  public scrollHostTo: (element: HTMLElement) => void;

  public starsAmount: number | undefined;
  public stealthMode: StoriesStealthMode | undefined;

  public animationGroup: AnimationItemGroup;

  public destroyPromise: CancellablePromise<void>;

  public middlewareHelper: MiddlewareHelper;
  public destroyMiddlewareHelper: MiddlewareHelper;

  public searchSignal: ReturnType<typeof createUnifiedSignal<Parameters<Chat['initSearch']>[0]>>;

  public currentTheme: Parameters<typeof themeController['getThemeSettings']>[0] | undefined;
  public currentWallPaper: WallPaper | undefined;
  public preferredBackgroundTransition?: ChatBackgroundTransition;
  public themeOverride = createSignal<{theme?: Theme, wallPaper?: WallPaper}>();
  public themeChooser: {close: () => void} | undefined;

  /**
   * Invoked by `revealPreparedBackground` from `bubbles.setPeer` in the same sync block as `scrollable.replaceChildren`,
   * so wallpaper flip, theme vars and bubble mount land in one paint. `undefined` outside a peer change.
   */
  private pendingBackgroundReveal: (() => void) | undefined;
  /** A same-bg short-circuit in the same peer-change scope must not downgrade a real flip to a noop one. */
  private pendingBackgroundRevealIsReal: boolean;
  /** Lets `deferReveal` callbacks arriving after the bubbles mount fire their reveal inline. */
  private bubblesRevealCalled: boolean;

  /**
   * True while this chat is off-screen on mobile: a theme/wallpaper finishing its load then must not drive the global
   * background. Reset on peer change, re-asserted on return (`setBackgroundHidden`).
   */
  private backgroundHidden = false;

  /** The chat whose own change of view must leave its search open. A copy: this chat may go to another one first */
  private searchKeptFor: ChatTarget | undefined;
  /** what is searched for right now, for a hot update to open it again */
  public openSearch: Parameters<Chat['initSearch']>[0];

  public stars: Accessor<Long>;
  public appState: ReturnType<typeof useAppState>[0];
  public setAppState: ReturnType<typeof useAppState>[1];
  public appSettings: ReturnType<typeof useAppSettings>[0];
  public setAppSettings: ReturnType<typeof useAppSettings>[1];
  public appConfig: ReturnType<typeof useAppConfig>;
  public peer: ReturnType<typeof usePeer<PeerId>>;
  public historyStorage: ReturnType<typeof useHistoryStorage>;
  public historyStorageNoThreadId: ReturnType<typeof useHistoryStorage>;
  public peerTranslation: ReturnType<typeof usePeerTranslation>;
  public fullPeer: Accessor<PeerFull>;

  public staticMessages: MyMessage[] = [];

  constructor(
    public appImManager: AppImManager,
    public managers: AppManagers,
    public isMainChat: boolean,
    public excludeParts: Partial<{
      elements: boolean,
      sharedMedia: boolean
    }> = {}
  ) {
    super();

    this.log = logger('CHAT', LogTypes.Log | LogTypes.Warn | LogTypes.Debug | LogTypes.Error);
    this.log.warn('constructor');

    this.type = ChatType.Chat;
    this.animationGroup = `chat-${Math.round(Math.random() * 65535)}`;
    this.middlewareHelper = getMiddleware();
    this.destroyMiddlewareHelper = getMiddleware();

    if(!this.excludeParts.elements) {
      this.container = document.createElement('div');
      this.container.classList.add('chat', 'tabs-tab');
      if(import.meta.hot && isMainChat) hotHost(import.meta.hot, this.container, {own: true, rerender: () => void appImManager.reopenChat(this)});
    }

    this.peerIdSignal = createSignal(this.peerId = NULL_PEER_ID);
    this.chatPaddingTop = createSignal(0);
    this.chatPaddingBottom = createSignal(0);
    this.recomputePaddings();

    this.sharedMediaTabs = [];

    createRoot((dispose) => {
      this.destroyMiddlewareHelper.onDestroy(dispose);
      this.stars = useStars();
      [this.appState, this.setAppState] = useAppState();
      [this.appSettings, this.setAppSettings] = useAppSettings();
      this.appConfig = useAppConfig();
      this.fullPeer = createMemo(() => useFullPeer(this.peerIdSignal[0]())());
      createEffect(on(useTopbarBarsHeight(), (height) => this.updateTopRoom(this.pinnedFloatingHeightPx, height)));
      createEffect(on(() => this.appSettings.bubbleMode, () => this.updateBubbleless(), {defer: true}));
    });
  }

  public get gradientRenderer(): ChatBackgroundGradientRenderer | undefined {
    return this.appImManager.appChatBackground.getActiveGradientRenderer();
  }

  private chatInputSurplusPx = 0;
  private chatInputKeyboardPx = 0;
  private chatInputUnderPx = {keyboard: 0, emoticons: 0};
  private bottomRoomFinish: {[kind in 'keyboard' | 'panel']?: () => void} = {};
  private bottomRoomMove: {inner: HTMLElement, animation: Animation, from: number, to: number} | undefined;
  private inputSurplusPx = 0;
  private bottomPanelSurplusPx: number | undefined;
  private pinnedFloatingHeightPx = 0;
  private topbarBarsPx = 0;
  private preservePaddingScrollAbort?: () => void;

  public updateChatInputHeight(surplus: number) {
    this.inputSurplusPx = surplus;
    this.applyChatInputSurplus();
  }

  public setBottomPanelHeight(height: number | undefined, duration?: number) {
    this.bottomRoomFinish.panel?.();
    this.bottomPanelSurplusPx = height === undefined ? undefined : height - CHAT_INPUT_BASE_HEIGHT;
    if(duration === undefined) {
      this.applyChatInputSurplus();
      return;
    }

    const surplus = this.bottomPanelSurplusPx ?? this.inputSurplusPx;
    const delta = surplus - this.chatInputSurplusPx;
    if(!delta) return;
    this.chatInputSurplusPx = surplus;
    this.moveBottomRoom('panel', delta, '--chat-input-height-surplus', () => this.chatInputSurplusPx, duration);
  }

  private applyChatInputSurplus() {
    const surplus = this.bottomPanelSurplusPx ?? this.inputSurplusPx;
    if(this.chatInputSurplusPx === surplus) return;
    this.preservePaddingScroll();
    this.chatInputSurplusPx = surplus;
    this.recomputePaddings();
    this.setChatInputRuleProperty('--chat-input-height-surplus', surplus);
  }

  /** Kept apart from the surplus (which the corner buttons also read): each of the two tells its own height. */
  public setChatInputKeyboardHeight(height: number, duration?: number, under: keyof Chat['chatInputUnderPx'] = 'keyboard') {
    this.bottomRoomFinish.keyboard?.();
    this.chatInputUnderPx[under] = height;
    height = this.chatInputUnderPx.keyboard + this.chatInputUnderPx.emoticons;
    const delta = height - this.chatInputKeyboardPx;
    if(!delta) return;
    this.chatInputKeyboardPx = height;
    this.moveBottomRoom('keyboard', delta, '--chat-input-keyboard-height', () => height, duration);
  }

  public handOverChatInputRoom(to: keyof Chat['chatInputUnderPx']) {
    const from = to === 'keyboard' ? 'emoticons' : 'keyboard';
    const px = this.chatInputUnderPx[to] += this.chatInputUnderPx[from];
    this.chatInputUnderPx[from] = 0;
    return px;
  }

  private moveBottomRoom(kind: keyof Chat['bottomRoomFinish'], delta: number, property: string, value: () => number, duration?: number) {
    const bubbles = this.bubbles;
    const scrollable = bubbles?.scrollable;
    const inner = bubbles?.chatInner;
    const atEnd = !!inner?.isConnected && scrollable.isScrolledToEnd;
    const commit = () => {
      // * read before the writes, which would have it laid out for the read
      const position = atEnd ? scrollable.scrollPosition : 0;
      const roomChange = this.recomputePaddings(true);
      this.setChatInputRuleProperty(property, value());
      if(atEnd) scrollable.setScrollPositionSilently(position + delta + roomChange);
    };

    // The answer spacer absorbs the padding change. Translating the list would displace the question.
    if(!duration || !liteMode.isAvailable('motion') || bubbles?.hasAgentAnswerRoom()) {
      commit();
      return;
    }

    let finish: () => void;
    if(!atEnd) {
      if(delta > 0) {
        commit();
        return;
      }

      const timeout = window.setTimeout(() => finish(), duration);
      finish = () => {
        clearTimeout(timeout);
        this.bottomRoomFinish[kind] = undefined;
        commit();
      };
    } else {
      if(delta < 0) commit();
      const from = delta > 0 ? 0 : delta;
      const to = delta > 0 ? -delta : 0;
      const options: KeyframeAnimationOptions = {duration, easing: EASING_Y, fill: 'forwards'};
      const moveGradient = measureOutgoingMessageGradientCounterMove(inner, from, to);
      // * a gradient the move would take in and cannot give back: it is laid out where it ends at once
      if(moveGradient === null) {
        if(delta > 0) commit();
        return;
      }

      const animations = [
        inner.animate([{translate: `0px ${from}px`}, {translate: `0px ${to}px`}], options),
        ...(moveGradient?.(options) || [])
      ];
      const move = this.bottomRoomMove = {inner, animation: animations[0], from, to};
      finish = () => {
        this.bottomRoomFinish[kind] = undefined;
        if(this.bottomRoomMove === move) this.bottomRoomMove = undefined;
        if(delta > 0) commit();
        animations.forEach((animation) => animation.cancel());
      };
      animations[0].finished.then(() => {
        if(this.bottomRoomFinish[kind] === finish) finish();
      }, noop);
    }

    this.bottomRoomFinish[kind] = finish;
  }

  /**
   * While the list slides with the room under it: `shift` is how far it is drawn from where it is laid out, `left` how
   * far up it has yet to slide (negative when down). A rect read meanwhile has the first in it
   */
  public getBottomRoomSlide() {
    // the list of a chat opened meanwhile does not slide
    if(!this.bottomRoomMove || this.bottomRoomMove.inner !== this.bubbles?.chatInner) return {shift: 0, left: 0};
    const {animation, from, to} = this.bottomRoomMove;
    const shift = lerp(from, to, animation.effect?.getComputedTiming().progress ?? 0);
    return {shift, left: shift - to};
  }

  // not inherited (_chat.scss): a custom property set on the chat is recomputed for every element in it
  private chatInputRule: ReturnType<typeof createStyleRule> | undefined;
  private setChatInputRuleProperty(property: string, px: number) {
    if(!this.container) {
      return;
    }

    if(!this.chatInputRule) {
      const className = 'chat-surplus-' + this.animationGroup;
      this.container.classList.add(className);
      this.chatInputRule = createStyleRule(
        this.container,
        // * a list rather than an `:is()`: a selector whose own element is a class is looked at for
        // * elements of that class alone, an `:is()` for every element of every restyle
        [
          '.bubbles-viewport',
          '.bubbles-inner',
          '.bubbles-group-avatar',
          '.bubbles-corner-button',
          '.bubbles-scrollable',
          '.emoji-dropdown',
          '.reply-keyboard-scrollable'
        ].map((c) => `.${className} ${c}`).join(', ')
      );
    }

    this.chatInputRule.set(property, px + 'px');
  }

  public updatePinnedFloatingHeight(value: number) {
    this.updateTopRoom(value, this.topbarBarsPx);
  }

  private updateTopRoom(plates: number, bars: number) {
    if(this.pinnedFloatingHeightPx === plates && this.topbarBarsPx === bars) return;
    this.pinnedFloatingHeightPx = plates;
    this.topbarBarsPx = bars;
    const inner = this.bubbles?.chatInner;
    const mounted = !!inner?.isConnected;
    const wasTop = mounted ? inner.getBoundingClientRect().top : 0;
    this.recomputePaddings();
    // not left to scroll anchoring: the list's least height changes with the room (`--bubbles-padding-height`), which suppresses it
    const moved = mounted ? inner.getBoundingClientRect().top - wasTop : 0;
    if(moved) {
      const {scrollable} = this.bubbles;
      scrollable.setScrollPositionSilently(scrollable.scrollPosition + moved);
    }
  }

  private preservePaddingScroll() {
    if(
      !this.bubbles ||
      !this.bubbles.scrollable.isScrolledToEnd
    ) return;
    this.preservePaddingScrollAbort?.();
    let aborted = false;
    const {scrollable, paddingBottom} = this.bubbles;
    const until = Date.now() + 250;
    this.preservePaddingScrollAbort = () => {
      aborted = true;
      this.preservePaddingScrollAbort = undefined;
    };
    animateSingle(() => {
      if(aborted) {
        return false;
      }

      scrollable.setScrollPositionSilently(99999);
      // on a slow computer the padding is still growing by then
      return Date.now() < until || !!paddingBottom.getAnimations().length;
    }, scrollable.container);
  }

  // hands scroll control to an imminent new-message reveal: the pin would otherwise swallow its animation
  public cancelPreservePaddingScroll() {
    this.preservePaddingScrollAbort?.();
  }

  /** Returns the change in the agent answer spacer, not the change in padding. */
  public recomputePaddings(instant?: boolean) {
    const rem = 16;
    // the preview shows no floating-plate buffers, nor do handhelds: spacers collapse to match (kept in sync by the 'changeScreen' listener)
    const collapse = this.isPreview || mediaSizes.isMobile;
    const topBase = collapse ? 3.5 : 4.5;
    const bottomBase = collapse ? 3.5 : 4;
    const bars = this.isPreview ? 0 : this.topbarBarsPx;
    const top = Math.round(topBase * rem + this.pinnedFloatingHeightPx + bars);
    const bottom = Math.round(bottomBase * rem + this.chatInputSurplusPx + this.chatInputKeyboardPx);
    const bottomChanged = bottom !== this.chatPaddingBottom[0]();
    const changed = bottomChanged || top !== this.chatPaddingTop[0]();
    this.chatPaddingTop[1](top);
    this.chatPaddingBottom[1](bottom);
    const roomChange = changed && this.bubbles?.followChatPadding(bottomChanged && !instant) || 0;
    this.setChatInputRuleProperty('--bubbles-padding-height', top + bottom);
    if(this.bubbles?.paddingTop) this.bubbles.paddingTop.style.height = top + 'px';
    const paddingBottom = this.bubbles?.paddingBottom;
    if(paddingBottom) {
      // * the change is styled without a transition first, and only then may it have one again
      if(instant) {
        paddingBottom.classList.add('no-transition');
        doubleRaf().then(() => paddingBottom.classList.remove('no-transition'));
      }

      paddingBottom.style.height = bottom + 'px';
    }

    this.bubbles?.updateStickyIntersectorRootMargin?.();
    return roomChange;
  }

  public canChooseTheme() {
    const {peerId} = this;
    return this.type === ChatType.Chat &&
      peerId.isUser() &&
      peerId !== REPLIES_PEER_ID &&
      peerId !== VERIFICATION_CODES_BOT_ID &&
      !(this.peer as User.user)?.pFlags?.deleted &&
      !this.isPremiumRequired;
  }

  public async toggleThemeChooser() {
    if(this.themeChooser) {
      this.themeChooser.close();
      return;
    }

    if(this.appConfig.freeze_since_date) {
      import('@components/popups/frozen').then(({default: showFrozenPopup}) => showFrozenPopup());
      return;
    }

    if(this.input.recording) {
      toastNew({langPackKey: 'ChatThemeCantVoice'});
      return;
    }

    const middleware = this.middlewareHelper.get();
    const {openChatThemeChooser} = await import('@components/chat/themeChooser');
    if(middleware() && !this.themeChooser) {
      openChatThemeChooser(this);
    }
  }

  /** Alive while the person stays where they are now. The app's open chat tells it: a post's chat in News is never that one. */
  public getScreenMiddleware() {
    const {appImManager} = this;
    const {chat} = appImManager;
    return chat.middlewareHelper.get(() => appImManager.chat === chat);
  }

  public applyContainerTheme() {
    if(!this.container) return;
    const newTheme = this.currentTheme ?? themeController.getTheme();
    themeController.applyTheme(newTheme, this.container);
  }

  public publishBackground(
    transition: ChatBackgroundTransition = 'auto',
    onCachedStatus?: (cached: boolean) => void,
    deferReveal?: (reveal: () => void) => void
  ): Promise<void> {
    if(this !== this.appImManager.chat || this.backgroundHidden) {
      onCachedStatus?.(true);
      deferReveal?.(noop);
      return Promise.resolve();
    }

    const finalTransition = this.preferredBackgroundTransition ?? transition;
    this.preferredBackgroundTransition = undefined;

    // with `deferReveal` the hsla applies in the bundled reveal, or bubbles read it while the old wallpaper is still on screen
    let pendingHsla: string | undefined;
    const applyPendingHsla = () => {
      if(pendingHsla === undefined || !this.container) return;
      themeController.applyHighlightingColor({hsla: pendingHsla, element: this.container});
    };

    return this.appImManager.appChatBackground.setBackground({
      theme: this.currentTheme,
      wallPaper: this.hasBubblelessPage ? getBubblelessWallPaper(this.container) : this.currentWallPaper,
      resolveWallPaper: this.hasBubblelessPage ? () => getBubblelessWallPaper(this.container) : undefined,
      transition: finalTransition,
      onCachedStatus,
      // scoped to this chat's container: on root it would leak into other chats
      onHighlightColor: (hsla) => {
        if(deferReveal) {
          pendingHsla = hsla;
          return;
        }
        if(this.container) {
          themeController.applyHighlightingColor({hsla, element: this.container});
        }
      },
      deferReveal: deferReveal ? (slotReveal) => {
        deferReveal(() => {
          slotReveal();
          applyPendingHsla();
        });
      } : undefined
    });
  }

  private setBackgroundHidden(hidden: boolean) {
    if(this.backgroundHidden === hidden) {
      return;
    }

    this.backgroundHidden = hidden;
    if(!hidden && this === this.appImManager.chat && this.peerId) {
      this.publishBackground('auto');
    }
  }

  private _handleBackgrounds() {
    const log = this.log.bindPrefix('handleBackgrounds');
    const deferred = deferredPromise<() => void>();
    this.pendingBackgroundReveal = undefined;
    this.pendingBackgroundRevealIsReal = false;
    this.bubblesRevealCalled = false;

    const publish = () => {
      const applyTheme = () => this.applyContainerTheme();
      // the first publish in a peer-change scope owns the staging-slot reveal; later ones reveal inline
      const isFirstPublish = !deferred.isFulfilled;

      // not-cached wallpaper: `applyTheme` already runs via `callbacks.forEach` and must not run again in the bundled reveal
      let themeOwnedByCallbacks = false;

      const deferRevealCb = isFirstPublish ? (reveal: () => void) => {
        const isReal = reveal !== noop;
        const bundled = themeOwnedByCallbacks ? reveal : () => {
          reveal();
          applyTheme();
        };

        if(this.bubblesRevealCalled) {
          bundled();
          return;
        }

        // a same-bg short-circuit (the `noop` sentinel) must not downgrade a real pending reveal
        if(!isReal && this.pendingBackgroundRevealIsReal) {
          return;
        }
        this.pendingBackgroundReveal = bundled;
        this.pendingBackgroundRevealIsReal = isReal;
      } : undefined;

      const promise = this.publishBackground('auto', (cached) => {
        if(!cached && !deferred.isFulfilled) {
          themeOwnedByCallbacks = true;
          deferred.resolve(applyTheme);
        }
      }, deferRevealCb);

      promise.then(() => {
        if(!deferred.isFulfilled) {
          // `applyTheme` is bundled into the reveal: resolve with `noop` so `callbacks.forEach` does not apply it earlier
          deferred.resolve(noop);
        } else {
          applyTheme();
        }
      });
    };

    const peerId = this.peerId;
    const update = () => {
      // the peer has changed and this root is on its way out: the theme picker letting go of its preview must not repaint the chat being left
      if(this.peerId !== peerId) {
        return;
      }

      const override = this.themeOverride[0]();
      const {theme, wallPaper} = override || getChatBackgroundFromFullPeer(fullPeer(), isNightTheme());

      // the same background already waits for the bubbles: published again, it would go up ahead of them
      const isStaged = this.pendingBackgroundReveal && theme === this.currentTheme && wallPaper === this.currentWallPaper;
      this.currentTheme = theme;
      this.currentWallPaper = wallPaper;

      log('updating', theme, wallPaper);
      if(!isStaged) publish();

      createEffect(on(isNightTheme, update, {defer: true}));
    };

    const isNightTheme = useIsNightTheme();
    const fullPeer = useFullPeer(this.peerId);
    createEffect(() => {
      update();
    });

    // a global theme toggle replaces props (dropping our per-chat onHighlightColor): re-apply the container theme and highlighting color
    const onThemeChanged = async() => {
      this.applyContainerTheme();
      await this.appImManager.appChatBackground.getReadyPromise();
      if(!this.container) return;
      const rootHsla = getComputedStyle(document.documentElement).getPropertyValue('--message-highlighting-color').trim();
      if(rootHsla) {
        themeController.applyHighlightingColor({hsla: rootHsla, element: this.container});
      }
    };
    rootScope.addEventListener('theme_changed', onThemeChanged);
    onCleanup(() => rootScope.removeEventListener('theme_changed', onThemeChanged));

    return deferred;
  }

  public revealPreparedBackground() {
    const reveal = this.pendingBackgroundReveal;
    this.pendingBackgroundReveal = undefined;
    this.pendingBackgroundRevealIsReal = false;
    this.bubblesRevealCalled = true;
    reveal?.();
  }

  private handleBackgrounds() {
    if(this.type === ChatType.Stories || this.isPreview) {
      return Promise.resolve(noop);
    }

    return createRoot((dispose) => {
      this.middlewareHelper.get().onClean(dispose);
      return this._handleBackgrounds();
    });
  }

  public setType(type: ChatType) {
    this.type = type;
  }

  public init() {
    this.topbar = new ChatTopbar(this, hotReloadGuard.appSidebarRight, this.managers);
    this.bubbles = new ChatBubbles(this, this.managers);
    this.input = new ChatInput(this, this.appImManager, this.managers, 'chat-input-main');
    this.contextMenu = new ChatContextMenu(this, this.managers);
    this.selection = new ChatSelection(this, this.bubbles, this.input, this.managers);

    this.priceChangedInterceptor = new PriceChangedInterceptor({
      chat: this,
      listenerSetter: this.bubbles.listenerSetter,
      managers: this.managers
    });

    this.topbar.constructUtils();
    this.topbar.constructPeerHelpers();

    this.topbar.construct();
    this.input.construct();

    this.bubbles.constructPeerHelpers();
    this.input.constructPeerHelpers();

    this.priceChangedInterceptor.init();

    if(!IS_TOUCH_SUPPORTED) {
      this.bubbles.setReactionsHoverListeners();
    }

    this.bubbles.attachContainerListeners();

    this.bubblesViewport = document.createElement('div');
    this.bubblesViewport.classList.add('bubbles-viewport', 'disable-hover');
    setMediaSourceViewport(this.bubbles.scrollable.container, () => this.bubblesViewport.getBoundingClientRect());

    this.container.append(this.topbar.container, this.bubbles.container, this.bubblesViewport, this.input.chatInput);

    this.bubbles.listenerSetter.add(rootScope)('dialog_migrate', ({migrateFrom, migrateTo}) => {
      if(this.peerId === migrateFrom) {
        this.input?.copyDraftTo(migrateTo);
        this.setPeer({peerId: migrateTo});
      }
    });

    this.bubbles.listenerSetter.add(mediaSizes)('changeScreen', () => {
      this.recomputePaddings();
    });

    // Neither a preview nor the News renderer owns the active chat.
    if(!this.isPreview && this.type !== ChatType.News) {
      this.bubbles.listenerSetter.add(rootScope)('dialog_drop', (dialog) => {
        if(
          dialog.peerId === this.peerId &&
          (isDialog(dialog) || this.threadId === getDialogKey(dialog)) &&
          // A channel moved to News leaves the chat list but remains followed.
          !isChannelInNews(this.peer as MTChat.channel)
        ) {
          this.appImManager.closeChat(this, false);
        }
      });

      this.bubbles.listenerSetter.add(rootScope)('history_delete', ({peerId, msgs}) => {
        if(this.type === ChatType.Discussion && peerId === this.peerId && this.threadId && msgs.has(this.threadId)) {
          this.appImManager.closeChat(this);
        }
      });

      this.bubbles.listenerSetter.add(rootScope)('monoforum_dialogs_drop', ({ids, parentPeerId}) => {
        if(parentPeerId === this.peerId && this.monoforumThreadId !== undefined && ids.includes(this.monoforumThreadId)) {
          this.appImManager.closeChat(this, false);
        }
      });
    }

    const onChatOrFullUpdate = async(chatId: ChatId) => {
      const {peerId} = this;
      if(peerId.isAnyChat() && peerId.toChatId() === chatId) {
        const {
          starsAmount,
          isAnonymousSending,
          canManageDirectMessages
        } = await namedPromises({
          starsAmount: this.managers.appChatsManager.getStarsAmount(chatId),
          isAnonymousSending: this.managers.appMessagesManager.isAnonymousSending(peerId),
          canManageDirectMessages: this.managers.appPeersManager.canManageDirectMessages(peerId)
        });

        if(peerId === this.peerId) {
          this.canManageDirectMessages = canManageDirectMessages;
          this.isAnonymousSending = isAnonymousSending;
          this.updateStarsAmount(starsAmount);
        }
      }
    };

    // A popup over the feed belongs to another chat.
    if(this.type !== ChatType.News) {
      this.bubbles.listenerSetter.add(rootScope)('chat_update', onChatOrFullUpdate);
      this.bubbles.listenerSetter.add(rootScope)('chat_full_update', onChatOrFullUpdate);
    }

    this.bubbles.listenerSetter.add(rootScope)('botforum_pending_topic_created', ({peerId, tempId, newId}) => {
      if(peerId !== this.peerId || (this.threadId && this.threadId !== tempId)) return;

      !newId && this.input.clearInput();

      this.setPeer({
        peerId,
        threadId: newId || tempId,
        fromTemporaryThread: !!newId
      });
    });

    this.bubbles.listenerSetter.add(rootScope)('botforum_pending_topic_failed', ({peerId, tempId}) => {
      if(peerId !== this.peerId || this.threadId !== tempId) return;
      this.setPeer({peerId});
    });


    const freezeObservers = (freeze: boolean) => {
      const cb = () => {
        // * the unfreeze is delayed, and the chat can be destroyed by then (an account switch closes it)
        this.bubbles?.observer?.toggleObservingNew(freeze);
        animationIntersector.toggleIntersectionGroup(this.animationGroup, freeze);
        if(freeze) {
          animationIntersector.checkAnimations(freeze, this.animationGroup);
        }
      };

      if(!freeze) {
        setTimeout(() => {
          cb();
        }, 400);
      } else {
        cb();
      }
    };

    if(this.type !== ChatType.News) {
      this.bubbles.listenerSetter.add(this.appImManager)('chat_changing', ({to}) => {
        freezeObservers(to !== this);
      });

      this.bubbles.listenerSetter.add(this.appImManager)('tab_changing', (tabId) => {
        const offScreenOnMobile = tabId !== APP_TABS.CHAT && mediaSizes.activeScreen === ScreenSize.mobile;
        freezeObservers(this.appImManager.chat !== this || offScreenOnMobile);
        this.setBackgroundHidden(offScreenOnMobile);
      });
    }

    const setInChatQueryDebounced = debounce((query: string) => {
      this.bubbles.setInChatQuery(query);
    }, 300, false, true);

    const hasInChatQuery = () => this.type === ChatType.Logs;

    this.searchSignal = createUnifiedSignal();
    createRoot((dispose) => {
      this.middlewareHelper.get().onDestroy(dispose);

      const animateElements = async(topbarSearch: HTMLElement, visible: boolean) => {
        const animate = liteMode.isAvailable('animations');
        const keyframes: Keyframe[] = [{opacity: 0}, {opacity: 1}];
        const options: KeyframeAnimationOptions = {fill: 'forwards', duration: animate ? 200 : 0, easing: 'ease-in-out'};
        if(!visible) {
          keyframes.reverse();
        }

        const elements = this.topbar.container.querySelectorAll<HTMLElement>('.content, .chat-utils');

        const promises: Promise<any>[] = [];
        const promise = topbarSearch.animate(keyframes, options).finished;
        keyframes.reverse();
        const otherPromises = Array.from(elements).map((element) => element.animate(keyframes, options).finished);
        promises.push(promise, ...otherPromises);
        return Promise.all(promises);
      };

      const [needSearch, setNeedSearch] = createSignal(false);
      const [query, setQuery] = createSignal('', {equals: false});
      const [filterPeerId, setFilterPeerId] = createSignal<PeerId | undefined>(undefined, {equals: false});
      const [reaction, setReaction] = createSignal<Reaction | undefined>(undefined, {equals: false});
      createEffect<HTMLElement | undefined>((prevTopbarSearch) => {
        if(!needSearch()) {
          if(!prevTopbarSearch) {
            return;
          }

          animateElements(prevTopbarSearch, false).then(() => {
            prevTopbarSearch.remove();
          });
          return;
        }

        const topbarSearch = untrack(() => TopbarSearch({
          chat: this,
          chatType: this.type,
          peerId: this.peerId,
          // TODO: Check here for monoforumThreadId
          threadId: this.threadId,
          canFilterSender: this.type !== ChatType.Logs && this.isAnyGroup,
          query,
          filterPeerId,
          reaction,
          noList: hasInChatQuery(),
          onValueChange: hasInChatQuery() ? setInChatQueryDebounced : undefined,
          onClose: () => {
            this.searchSignal(undefined);
            this.bubbles.setInChatQuery('');
          },
          onDatePick: this.type === ChatType.Logs ? undefined : (timestamp) => {
            this.bubbles.onDatePick(timestamp);
          },
          onActive: (active, showingReactions, isSmallScreen) => {
            const className = 'is-search-active';
            const isActive = active && !isSmallScreen && showingReactions;
            const hidePinned = active && isSmallScreen;
            if(this.container.classList.contains(className) === isActive &&
              this.topbar.container.classList.contains('hide-pinned') === hidePinned) {
              return;
            }

            const scrollSaver = this.bubbles.createScrollSaver();
            scrollSaver.save();
            this.container.classList.toggle(className, isActive);
            this.topbar.container.classList.toggle('hide-pinned', hidePinned);
            this.topbar.setFloating();
            scrollSaver.restore();
          },
          onSearchTypeChange: () => {
            this.searchKeptFor = getChatTarget(this);
          }
        })) as HTMLElement;
        this.topbar.container.append(topbarSearch);
        animateElements(topbarSearch, true);
        return topbarSearch;
      });

      createEffect(() => {
        const s = this.searchSignal();
        setQuery(s?.query ?? '');
        setFilterPeerId(s?.filterPeerId);
        setReaction(s?.reaction);
        setNeedSearch(!!s);
      });
    });
  }

  public beforeDestroy() {
    this.destroyPromise = deferredPromise();
    this.bubbles?.cleanup();
    this.searchSignal?.(undefined);
  }

  public destroy() {
    this.destroyPromise?.resolve();
    this.destroySharedMediaTabs();
    this.topbar?.destroy();
    this.bubbles?.destroy();
    this.input?.destroy();
    this.contextMenu?.destroy();
    this.selection?.attachListeners(undefined, undefined);
    this.destroyMiddlewareHelper.destroy();
    // the per-peer helper too: its roots (the theme_changed subscription) are disposed only by its clean/destroy, which nothing else calls once the chat is gone
    this.middlewareHelper.destroy();
    // * a keyboard's or a panel's way that would lay it out later would make the rule again, on a chat that is gone
    Object.values(this.bottomRoomFinish).forEach((finish) => finish?.());
    this.chatInputRule?.remove();

    this.chatInputRule = undefined;
    this.topbar = undefined!;
    this.bubbles = undefined!;
    this.input = undefined!;
    this.contextMenu = undefined!;
    this.selection = undefined!;

    this.container?.remove();

    this.changeHistoryStorageKey(undefined, undefined);
  }

  public cleanup(helperToo = true) {
    this.input?.cleanup(helperToo);
    this.topbar?.cleanup();
    this.selection?.cleanup();
    this.priceChangedInterceptor?.cleanup();

    const {searchKeptFor} = this;
    this.searchKeptFor = undefined;
    if(!searchKeptFor || !isSameChatTarget(searchKeptFor, this)) this.searchSignal?.(undefined);
  }

  public get ownsBackground() {
    return !!(this.currentTheme || this.currentWallPaper || this.hasBubblelessPage);
  }

  public get hasBubblelessPage() {
    return !!(this.peerId && this.isBubbleless);
  }

  public get inlineVideoPlayer() {
    return this.isPreview ? undefined : {news: this.type === ChatType.News};
  }

  public get isForumTopic() {
    return !!(this.isForum && this.threadId);
  }

  public get isUnjoinedDiscussion() {
    return !!this.threadId && !this.isForum && this.peer?._ === 'channel' && !!this.peer.pFlags.left;
  }

  private toggleBubblelessClasses() {
    this.container.classList.toggle('is-bubbleless', !!this.isBubbleless);
  }

  /**
   * Bubble Mode changes the markup. Interrupting `setPeer` to rebuild it can leave the top bar and composer
   * unfinished or lose a pending jump.
   */
  public updateBubbleless() {
    if(!this.peerId || this.isBubbleless === undefined) {
      return;
    }

    const settling = this.setPeerPromise;
    if(settling) {
      if(this.bubblelessAfterSetPeer !== settling) {
        this.bubblelessAfterSetPeer = settling;
        const middleware = this.destroyMiddlewareHelper.get();
        settling.then(() => {
          if(!middleware() || this.bubblelessAfterSetPeer !== settling) return;
          this.bubblelessAfterSetPeer = undefined;
          if(this.setPeerPromise !== settling) this.updateBubbleless();
        });
      }

      return;
    }

    const isBubbleless = isBubblelessChat({peerId: this.peerId, type: this.type, isAgent: this.isAgentPeer, isPreview: this.isPreview});
    if(isBubbleless === this.isBubbleless) {
      return;
    }

    const position = this.bubbles.getScrollPosition();
    this.isBubbleless = isBubbleless;
    if(this.container) {
      this.toggleBubblelessClasses();
    }

    this.bubbles.updateMessageAvatarsClass();
    this.bubbles.reload(position);
    this.publishBackground('fade');
  }

  public get isSensitive() {
    return isPeerSensitive(this.peerId);
  }

  public async onChangePeer(options: ChatSetPeerOptions, m: ReturnType<typeof middlewarePromise>) {
    const {peerId, threadId} = options;

    if(!this.excludeParts.elements && this.type !== ChatType.News) {
      const searchTab = hotReloadGuard.appSidebarRight.getTab(hotReloadGuard.tabs.AppPrivateSearchTab);
      searchTab?.close();
    }

    const isForum = apiManagerProxy.isForum(peerId);
    const isBotforum = apiManagerProxy.isBotforum(peerId);
    const canManageBotforumTopics = apiManagerProxy.canManageBotforumTopics(peerId);

    if(threadId && !isForum && !isBotforum) {
      options.type = options.peerId === rootScope.myId ? ChatType.Saved : ChatType.Discussion;
    }

    if(options.query) {
      options.type = ChatType.Search;
    }

    const type = options.type ?? ChatType.Chat;
    this.setType(type);

    const {
      noForwards,
      isRestricted,
      isLikeGroup,
      isRealGroup,
      isMegagroup,
      isBroadcast,
      isChannel,
      isBot,
      isAnonymousSending,
      isUserBlocked,
      isPremiumRequired,
      starsAmount,
      chat,
      canManageDirectMessages
    } = await m(namedPromises({
      noForwards: this.managers.appPeersManager.noForwards(peerId),
      isRestricted: this.managers.appPeersManager.isPeerRestricted(peerId),
      isLikeGroup: this._isLikeGroup(peerId),
      isRealGroup: this.managers.appPeersManager.isAnyGroup(peerId),
      isMegagroup: this.managers.appPeersManager.isMegagroup(peerId),
      isBroadcast: this.managers.appPeersManager.isBroadcast(peerId),
      isChannel: this.managers.appPeersManager.isChannel(peerId),
      isBot: this.managers.appPeersManager.isBot(peerId),
      isAnonymousSending: this.managers.appMessagesManager.isAnonymousSending(peerId),
      isUserBlocked: peerId.isUser() && this.managers.appProfileManager.isCachedUserBlocked(peerId),
      isPremiumRequired: this.isPremiumRequiredToContact(peerId),
      starsAmount: this.managers.acknowledged.appPeersManager.getStarsAmount(peerId),
      chat: peerId.isAnyChat() ? this.peer as MTChat : undefined,
      canManageDirectMessages: this.managers.appPeersManager.canManageDirectMessages(peerId)
    }, this.log));

    // ! WARNING: TEMPORARY, HAVE TO GET TOPIC
    if(isForum && threadId) {
      await m(this.managers.dialogsStorage.getForumTopicOrReload(peerId, threadId));
    }

    this.noForwards = noForwards;
    this.isLikeGroup = isLikeGroup;
    this.isAnyGroup = isRealGroup;
    this.isMegagroup = isMegagroup;
    this.isBroadcast = isBroadcast;
    this.isChannel = isChannel;
    this.isBot = isBot;
    this.isForum = isForum;
    this.isAllMessagesForum = isForum && !threadId && type !== ChatType.Welcome;
    this.isAnonymousSending = isAnonymousSending;
    this.isUserBlocked = isUserBlocked;
    this.isPremiumRequired = isPremiumRequired;
    this.isMonoforum = !!(chat?._ === 'channel' && chat.pFlags?.monoforum);
    this.isBotforum = isBotforum;
    this.isAgentPeer = isBot && isAgentBotPeer(peerId, this.appConfig);
    this.isAgent = this.isAgentPeer && type === ChatType.Chat;
    this.isBubbleless = isBubblelessChat({peerId, type, isAgent: this.isAgentPeer, isPreview: this.isPreview});
    this.canManageDirectMessages = canManageDirectMessages;
    this.canManageBotforumTopics = canManageBotforumTopics;

    if(starsAmount.cached) {
      this.starsAmount = await starsAmount.result;
    } else {
      const middleware = this.middlewareHelper.get();
      starsAmount.result.then((starsAmount) => {
        if(!middleware()) {
          return;
        }
        this.updateStarsAmount(starsAmount);
      });
    }

    this.isRestricted = isRestricted;

    if(this.selection) {
      this.selection.isScheduled = type === ChatType.Scheduled;
    }

    // ChatType.Logs is intentionally not mapped to `_logs`: it works through other paths (bubbles hold the message objects, getMessageByPeer falls back to `_logs`)
    this.messagesStorageKey = `${this.peerId}_${
      this.type === ChatType.Scheduled ? 'scheduled' :
        this.type === ChatType.Welcome ? 'welcome' :
          'history'
    }`;

    if(!this.excludeParts.sharedMedia) {
      this.sharedMediaTab = hotReloadGuard.appSidebarRight.createSharedMediaTab();
      this.sharedMediaTabs.push(this.sharedMediaTab);
      const linkedMonoforumId = chat?._ === 'channel' && chat.pFlags?.monoforum && chat.linked_monoforum_id ?
        chat.linked_monoforum_id.toPeerId(true) :
        undefined;
      this.sharedMediaTab.setPeer(this.monoforumThreadId || linkedMonoforumId || peerId, threadId);
    }

    this.input?.clearHelper();
    this.selection?.cleanup();
  }

  // the list holds other chats' messages: the open chat's number for one is another message, or none
  public get isOtherChatsSearch() {
    return !!this.hashtagType && this.hashtagType !== 'this';
  }

  public get requestHistoryOptionsPart(): RequestHistoryOptions {
    const options: RequestHistoryOptions = {
      peerId: this.peerId,
      threadId: this.threadId,
      monoforumThreadId: this.monoforumThreadId
    };

    CHAT_SEARCH_KEYS.forEach((key) => {
      // @ts-ignore
      options[key] = this[key];
    });

    if(this.isOtherChatsSearch) {
      options.peerId = NULL_PEER_ID;
      options.threadId = undefined;
      options.monoforumThreadId = undefined;
    }

    return options;
  }

  public setPeer(options: ChatSetPeerOptions) {
    const isSamePeer = this.appImManager.isSamePeer(this, options);
    const isInFlight = !!this.setPeerPromise && (Date.now() - this.setPeerPromiseStartedAt) < STUCK_SET_PEER_TIMEOUT;
    // * the opening failed or is stuck, and the last chat's parts are still up: the chat is opened anew, or its list
    // * would come under them, with a field that is not its own
    const reopens = isSamePeer && !isInFlight && this.peerChanged === false;
    if(reopens) options = {...options, type: options.type ?? this.type};

    const {peerId, threadId, monoforumThreadId, messages, type} = options;
    if(!peerId) {
      this.inited = undefined;
    } else if(!this.inited) {
      if(!this.wasInited) {
        this.init?.();
        this.wasInited = true;
      }

      this.inited = true;
    }

    const samePeer = isSamePeer && !reopens;
    this.isCovered = options.afterLock === 'covered';
    if(samePeer && options.hasOwnProperty('newsVisit')) {
      this.newsVisit = options.newsVisit;
    }

    let takesOverSearchChange = false;
    if(!samePeer) {
      if(this.type !== ChatType.News) this.appImManager.dispatchEvent('peer_changing', this);
      this.peerIdSignal[1](this.peerId = peerId || NULL_PEER_ID);
      this.threadId = threadId;
      this.monoforumThreadId = monoforumThreadId;
      // * the price of the chat before it, which the new one keeps until its own is known
      this.starsAmount = undefined;
      // `onChangePeer` assigns `isForum` only after its await: set it here too, or the `chat_update` listener in bubbles resets the threadId of a just-created topic in a cold forum
      this.isForum = apiManagerProxy.isForum(this.peerId);
      this.isTemporaryThread = !!threadId && isTempId(threadId);
      this.noInput = type !== undefined && [ChatType.Static, ChatType.Logs, ChatType.News].includes(type);
      this.fromNews = !!options.fromNews;
      this.newsVisit = options.newsVisit;
      this.middlewareHelper.clean();
      this.backgroundHidden = false;

      createRoot((dispose) => {
        this.middlewareHelper.get().onClean(dispose);
        this.peer = usePeer(peerId);
        this.peerTranslation = usePeerTranslation(peerId);

        createEffect(() => {
          this.autoDownload = useAutoDownloadSettings(this.peer, this.appSettings);
        });
      });
    } else if(isInFlight) {
      // a peer change in flight is deduplicated only while it can still finish; past the deadline start a fresh one (`bubbles.setPeer` bumps `setPeerTempId`).
      // Going somewhere in the chat (a message, a search) is no duplicate: it takes over from a jump on its way, and waits out the opening of the chat (`finishPeerChange`).
      const isJump = options.lastMsgId !== undefined || CHAT_SEARCH_KEYS.some((key) => options.hasOwnProperty(key));
      if(!isJump) {
        return;
      }

      if(this.setPeerPromiseOpens) {
        const jump = this.jumpAfterOpening = options;
        this.setPeerPromise!.then(() => {
          if(this.jumpAfterOpening !== jump) return;
          this.jumpAfterOpening = undefined;
          if(this.appImManager.isSamePeer(this, options)) {
            this.setPeer(options);
          }
        });
        return;
      }

      takesOverSearchChange = this.setPeerPromiseChangesSearch;
    }

    this.jumpAfterOpening = undefined;

    this.staticMessages = messages || [];

    if(!peerId) {
      this.peerIdSignal[1](this.peerId = 0);
      let promise: Promise<any> | undefined;

      if(this === this.appImManager.chat) {
        this.currentTheme = undefined;
        this.currentWallPaper = undefined;
        promise = this.publishBackground('auto');
      }

      // * a chat opened before the default background is up finishes it with its own: the closing is over then, and
      // * taking the parts away would take the opened chat's (its list load, input, side media) instead
      const middleware = this.middlewareHelper.get();
      callbackify(promise, () => {
        if(!middleware()) {
          return;
        }

        hotReloadGuard.appSidebarRight.toggleSidebar(false);
        this.cleanup(true);
        this.bubbles.setPeer({peerId, samePeer: false, sameSearch: false});
        this.type !== ChatType.News && this.appImManager.dispatchEvent('peer_changed', this);

        if(!this.excludeParts.sharedMedia) {
          hotReloadGuard.appSidebarRight.replaceSharedMediaTab();
          this.destroySharedMediaTabs();
          this.sharedMediaTab = undefined;
        }
      });

      return;
    }

    this.peerChanged = samePeer;

    let sameSearch = !takesOverSearchChange;
    if(!samePeer || CHAT_SEARCH_KEYS.some((key) => options.hasOwnProperty(key))) {
      CHAT_SEARCH_KEYS.forEach((key) => {
        // @ts-ignore
        this[key] = options[key];
      });
      sameSearch = false;
    }

    const {requestHistoryOptionsPart} = this;
    const forKey: Parameters<typeof getHistoryStorageKey>[0] = {
      type: getHistoryStorageType(requestHistoryOptionsPart),
      ...requestHistoryOptionsPart
    };
    this.changeHistoryStorageKey(
      getHistoryStorageKey(forKey),
      getHistoryStorageKey({...forKey, threadId: undefined})
    );

    if(options.fromTemporaryThread) {
      return Promise.resolve({
        cached: true,
        promise: this.finishPeerChange({
          peerId,
          middleware: () => {
            return this.peerId === peerId && this.threadId === threadId;
          }
        })
      });
    }

    const bubblesSetPeerPromise = this.bubbles.setPeer({...options, samePeer, sameSearch});
    this.setPeerPromiseStartedAt = Date.now();
    this.setPeerPromiseOpens = !samePeer;
    this.setPeerPromiseChangesSearch = !sameSearch;
    const setPeerPromise = this.setPeerPromise = bubblesSetPeerPromise.then((result): Promise<void> | void => {
      return result?.promise ?? undefined;
    }).catch(noop).finally(() => {
      if(this.setPeerPromise === setPeerPromise) {
        this.setPeerPromise = null;
      }
    });

    return bubblesSetPeerPromise;
  }

  private changeHistoryStorageKey(key?: HistoryStorageKey, keyNoThreadId?: HistoryStorageKey) {
    this.disposeHistoryStorage?.();
    this.disposeHistoryStorage = undefined;
    if(!key) {
      return;
    }

    this.disposeHistoryStorage = createRoot((dispose) => {
      this.historyStorage = useHistoryStorage(key);
      this.historyStorageNoThreadId = keyNoThreadId ? useHistoryStorage(keyNoThreadId) : undefined;

      this.managers.appMessagesManager.toggleHistoryKeySubscription(key, true);
      onCleanup(() => {
        this.managers.appMessagesManager.toggleHistoryKeySubscription(key, false);
      });

      // * comments change it with no dialog to tell of it
      createEffect(on(() => this.historyStorage?.unreadCount, () => this.input?.setUnreadCount(), {defer: true}));
      // Without a group dialog, the thread's cursor updates without a dialog_unread event.
      if(this.historyStorage?.type === 'replies' && this.isUnjoinedDiscussion) {
        createEffect(on(() => this.historyStorage?.readOutboxMaxId, () => this.bubbles.updateUnreadByDialog(), {defer: true}));
      }

      return dispose;
    });
  }

  private destroySharedMediaTabs() {
    this.sharedMediaTabs.slice().forEach((tab) => this.destroySharedMediaTab(tab));
  }

  public destroySharedMediaTab(tab = this.sharedMediaTab) {
    if(!tab) {
      return;
    }

    indexOfAndSplice(this.sharedMediaTabs, tab);
    hotReloadGuard.appSidebarRight.destroySharedMediaTab(tab);
  }

  public setMessageId(options: Partial<Pick<ChatSetPeerOptions,
    'lastMsgId' | 'lastMsgPeerId' | 'mediaTimestamp' | 'pollOption' | 'highlight' | 'type'
  > & ChatSearchKeys> = {}) {
    return this.setPeer({
      peerId: this.peerId,
      threadId: this.threadId,
      monoforumThreadId: this.monoforumThreadId,
      ...options
    });
  }

  public async finishPeerChange(options: FinishPeerChangeOptions) {
    const apply = await this.prepareFinishPeerChange(options, true);
    apply?.();
  }

  /** The chat on screen stays as it is until the returned function is called, in the same task as the new bubbles are mounted: a microtask in between let the composer's editor read the selection and lay out the list on its way out. */
  public async prepareFinishPeerChange(options: FinishPeerChangeOptions, cleanupNow?: boolean): Promise<(() => void) | undefined> {
    if(this.peerChanged) return;

    const peerId = this.peerId;
    this.wasAlreadyUsed = true;

    const {middleware} = options;

    if(cleanupNow) {
      this.cleanup(false);
    }

    const sharedMediaTab = this.sharedMediaTab;
    const sharedMediaShown = !!sharedMediaTab && document.body.classList.contains(RIGHT_COLUMN_ACTIVE_CLASSNAME);

    const callbacksObj = await namedPromises({
      topbar: this.topbar?.finishPeerChange(options),
      bubbles: this.bubbles?.finishPeerChange(),
      input: this.input?.finishPeerChange(options),
      sharedMedia: sharedMediaShown && sharedMediaTab ? sharedMediaTab.fillProfileElements() : undefined,
      backgrounds: this.handleBackgrounds()
    }, this.log);

    const callbacks = Object.values(callbacksObj);
    return () => {
      if(!middleware()) {
        return;
      }

      this.peerChanged = true;
      if(!cleanupNow) {
        this.cleanup(false);
        if(!middleware()) return;
      }

      callbacks.forEach((callback) => {
        callback?.();
      });

      // rendered late, the chat over it is up already: the right column and the address are that one's, and its own again
      // once it is gone back to
      const isUnderAnother = this.isCovered && this.appImManager.chat !== this;
      if(sharedMediaTab) {
        isUnderAnother || hotReloadGuard.appSidebarRight.replaceSharedMediaTab(sharedMediaTab);
        const destroyOthers = () => {
          this.sharedMediaTabs.filter((tab) => tab !== sharedMediaTab).forEach((tab) => this.destroySharedMediaTab(tab));
        };
        if(sharedMediaShown) {
          // Start loading the media even if the panel closed during the await. Reopening its history does not start the load again.
          sharedMediaTab.ensureLoaded().catch(noop);
          destroyOthers();
        } else {
          this.loadHiddenSharedMedia(sharedMediaTab, destroyOthers);
        }
      }

      if(this.container) {
        this.container.dataset.type = this.type === ChatType.Search ? 'chat' : this.type;
        this.container.classList.toggle('can-click-date', isConversationChatType(this.type));
        this.toggleBubblelessClasses();
      }

      this.log.setPrefix('CHAT-' + peerId + '-' + this.type);

      if(this.isMainChat && !isUnderAnother) {
        this.type !== ChatType.News && this.appImManager.dispatchEvent('peer_changed', this);
      }
    };
  }

  private loadHiddenSharedMedia(tab: AppSharedMediaTab, onLoaded: () => void) {
    const middleware = this.middlewareHelper.get();
    Promise.all([this.setPeerPromise, getHeavyAnimationPromise()])
    .then(() => doubleRaf())
    .then(() => {
      if(!middleware() || this.sharedMediaTab !== tab) return;
      // * the profiles it replaces go once it listens to the updates itself: the shared media lists they keep are
      // * common to all of them, and an update in between would be lost to them
      return tab.ensureLoaded().catch(noop).then(() => middleware() && onLoaded());
    })
    .catch(noop);
  }

  public getMessage(mid: number | FullMid) {
    if(typeof(mid) === 'string') {
      const {peerId, mid: _mid} = splitFullMid(mid);
      // a scheduled message's bare id resolved via getMessageByPeer would return another chat's message: read this chat's scheduled storage
      if((this.type === ChatType.Scheduled || this.type === ChatType.Welcome) && peerId === this.peerId) {
        return apiManagerProxy.getMessageFromStorage(this.messagesStorageKey, _mid);
      }

      return apiManagerProxy.getMessageByPeer(peerId, _mid);
    }

    return apiManagerProxy.getMessageFromStorage(this.messagesStorageKey, mid);
  }

  public getMessageByPeer(peerId: PeerId, mid: number) {
    // Search and News can render messages from other peers with the same mid.
    if(!this.query && this.type !== ChatType.News) {
      return this.getMessage(mid);
    }

    return apiManagerProxy.getMessageByPeer(peerId, mid);
  }

  public async getMidsByMid(peerId: PeerId, mid: number) {
    const message = this.getMessageByPeer(peerId, mid);
    if(!message) {
      return [];
    }

    return this.managers.appMessagesManager.getMidsByMessage(message);
  }

  public getHistoryStorage(ignoreThreadId?: boolean) {
    return ignoreThreadId ? this.historyStorageNoThreadId : this.historyStorage;
  }

  public hasMessages() {
    return !!this.getHistoryStorage(true)?.history?.length;
  }

  public getDialogOrTopic() {
    return this.managers.dialogsStorage.getAnyDialog(this.peerId, (this.isForum || this.type === ChatType.Saved) ? this.threadId : undefined);
  }

  public getHistoryMaxId() {
    return this.getHistoryStorage()?.maxId;
  }

  public async _isLikeGroup(peerId: PeerId) {
    if(peerId === rootScope.myId) return true;
    if(peerId === REPLIES_PEER_ID) return true;
    if(this.type === ChatType.Search && this.hashtagType !== 'this') return true;
    if(this.type === ChatType.Logs) return true;

    const {isBotforum, isLikeGroup} = await namedPromises({
      isLikeGroup: this.managers.appPeersManager.isLikeGroup(peerId),
      isBotforum: this.managers.appPeersManager.isBotforum(peerId)
    });

    return !isBotforum && isLikeGroup;
  }

  public resetSearch() {
    this.searchSignal?.(undefined);
  }

  public initSearch(options: {query?: string, filterPeerId?: PeerId, reaction?: Reaction, focus?: boolean} = {}): void {
    if(!this.peerId) return;
    options.query ||= '';
    this.searchSignal(options);
    if(options.focus) {
      focusSearchInput(this.topbar.container);
    }
  }

  public canSend(action?: ChatRights) {
    if(isVerificationBot(this.peerId)) return Promise.resolve(false);
    if(this.type === ChatType.Welcome) {
      return this.managers.appChatsManager.hasRights(this.peerId.toChatId(), 'manage_welcome_messages');
    }
    if(this.type === ChatType.Saved && this.threadId !== this.peerId) {
      return Promise.resolve(false);
    }

    return this.managers.appMessagesManager.canSendToPeer(this.peerId, this.threadId, action);
  }

  /**
   * A message replied to that has a peer of its own is in another chat or another topic. Its thread is not the one open here,
   * unless a forum is shown as one list
   */
  public isReplyElsewhere(replyToPeerId: PeerId | undefined) {
    return !!replyToPeerId && (replyToPeerId !== this.peerId || (this.isForum && !this.isAllMessagesForum));
  }

  /** A button stands in place of the field: to unblock the user, or to get Premium they ask for */
  public get isUserUnreachable() {
    return this.peerId.isUser() && !!(this.isUserBlocked || this.isPremiumRequired);
  }

  /** The right to send is not enough while the input asks to join first: a reply from such a chat goes to another chat. */
  public async canReplyHere(message?: MyMessage) {
    if(this.input.getJoinButtonType() || this.isUserUnreachable) {
      return false;
    }

    // * the topics of a forum shown as one list may be closed each by itself
    return message && this.isAllMessagesForum ?
      this.managers.appMessagesManager.canSendToPeer(this.peerId, getMessageThreadId(message, {isForum: true})) :
      this.canSend();
  }

  public isStartButtonNeeded() {
    return Promise.all([
      this.managers.appPeersManager.isBot(this.peerId),
      this.managers.appMessagesManager.getDialogOnly(this.peerId),
      this.getHistoryStorage(true),
      this.peerId.isUser() ? this.managers.appProfileManager.isCachedUserBlocked(this.peerId.toUserId()) : undefined,
      this.managers.appPeersManager.isBotforum(this.peerId)
    ]).then(([isBot, dialog, historyStorage, isUserBlocked, isBotforum]) => {
      if(!isBot || isVerificationBot(this.peerId) || isBotforum) {
        return false;
      }

      // * only a history the server has answered as empty (`count` stays null until then):
      // * no START while it is still loading, the way iOS and Android do it
      return (!dialog && !!historyStorage && !historyStorage.history?.length && historyStorage.count === 0) || !!isUserBlocked;
    });
  }

  public isPremiumRequiredToContact(peerId = this.peerId) {
    if(!peerId.isUser()) {
      return Promise.resolve(false);
    }

    return this.managers.appUsersManager.getRequirementToContact(peerId.toUserId(), true)
    .then((requirement) => requirement?._ === 'requirementToContactPremium');
  }

  public getMessageSendingParams(): MessageSendingParams {
    return {
      peerId: this.peerId,
      threadId: this.threadId,
      updateStickersetOrder: this.appSettings.stickers.dynamicPackOrder,
      ...(this.input && {
        ...(this.input.getReplyTo() || false),
        ...(this.input.suggestedPost ? {
          replyToMsgId: this.input.suggestedPost.changeMid
        } : {}),
        scheduleDate: this.input.scheduleDate,
        scheduleRepeatPeriod: this.input.scheduleRepeatPeriod,
        silent: this.input.sendSilent,
        sendAsPeerId: this.input.sendAsPeerId,
        effect: this.input.effect(),
        suggestedPost: this.input.suggestedPost,
        ...this.input.getEphemeralSendingParams()
      }),
      replyToMonoforumPeerId: this.input?.suggestedPost?.monoforumThreadId || this.input?.getReplyTo()?.replyToMonoforumPeerId || this.monoforumThreadId,
      savedReaction: this.savedReaction,
      ...(this.type === ChatType.Welcome ? {ephemeral: true, welcome: true} : {})
    };
  }

  public isOurMessage(message: Message.message | Message.messageService) {
    // Android previews welcome messages as the recipient would see them. News also shows own channel posts as
    // incoming.
    if((message as Message.message).pFlags?.welcome_template || this.type === ChatType.News) {
      return false;
    }

    if(this.isMegagroup) {
      return !!message.pFlags.out;
    }

    if(message.fromId === rootScope.myId && !message.pFlags.post) {
      return true;
    }

    if((message as Message.message).fwd_from?.pFlags?.saved_out) {
      return true;
    }

    return false;
  }

  public isOutMessage(message: Message.message | Message.messageService) {
    const fwdFrom = (message as Message.message).fwd_from;
    const isOut = this.isOurMessage(message) && (!fwdFrom || this.peerId !== rootScope.myId || this.threadId);
    return !!isOut;
  }

  public isPinnedMessagesNeeded() {
    // the type alone decides: `|| this.isForum` also matched a forum's Pinned / Scheduled / Search tabs
    return this.type === ChatType.Chat;
  }

  public isForwardOfForward(message: Message) {
    let is = isForwardOfForward(message);
    const savedFromId = (message as Message.message).fwd_from?.saved_from_id;
    if(
      is &&
      savedFromId &&
      this.type === ChatType.Saved &&
      getPeerId(savedFromId) === this.threadId
    ) {
      is = false;
    }

    return is;
  }

  public getPostAuthor(message: Message.message) {
    if(this.isLikeGroup) {
      return;
    }

    const fwdFrom = message.fwd_from;
    const isPost = !!(message.pFlags.post || (fwdFrom?.post_author && !this.isOutMessage(message)));
    if(!isPost) {
      return;
    }

    return message.post_author || fwdFrom?.post_author;
  }

  public async canGiftPremium() {
    const peerId = this.peerId;
    if(!peerId.isUser()) {
      return false;
    }

    const [canGiftPremium, isPremiumPurchaseBlocked] = await Promise.all([
      this.managers.appProfileManager.canGiftPremium(this.peerId.toUserId()),
      apiManagerProxy.isPremiumPurchaseBlocked()
    ]);

    return peerId.isUser() && canGiftPremium && !isPremiumPurchaseBlocked;
  }

  public async openWebApp(options: Partial<RequestWebViewOptions>, sendingParams = this.getMessageSendingParams()) {
    // A Mini App covers the composer without triggering its viewer overlay handling.
    this.input?.stopDictationForHandOff();
    Object.assign(options, sendingParams);
    options.peerId ??= this.peerId;
    return this.appImManager.openWebApp(options);
  }

  public async sendReaction(options: SendReactionOptions) {
    const isPaidReaction = options.reaction._ === 'reactionPaid';
    const count = options.count ?? 1;
    const {peerId} = this;
    if(isPaidReaction && +this.stars() < count) {
      // * the presses made meanwhile would each offer to buy stars
      if(this.isRefreshingStars) return;
      this.isRefreshingStars = true;
      await refreshStars().finally(() => this.isRefreshingStars = false);
    }

    if(isPaidReaction) {
      const key = getPendingPaidReactionKey(options.message as Message.message);
      let pending = PENDING_PAID_REACTIONS.get(key);
      const hadPending = !!pending;
      // every call's stars leave as one request: a call that does not say whom it is sent as keeps what an earlier one chose, as Telegram Desktop's scheduleSendPaid does
      if(pending && options.sendAsPeerId === undefined) {
        options = {...options, sendAsPeerId: pending.sendAsPeerId};
      }

      // The displayed balance already excludes the stars reserved for pending taps.
      if(+this.stars() < count) {
        hotReloadGuard.showStarsPopup({
          itemPrice: count,
          onTopup: () => {
            this.sendReaction(options);
          },
          purpose: 'reaction',
          peerId,
          spendPurposePeerId: peerId
        });

        return;
      }

      if(!pending) {
        const [count, setCount] = createSignal(0);
        const [sendTime, setSendTime] = createSignal(0);
        const abortController = new AbortController();
        const created: PendingPaidReaction = {
          count,
          setCount,
          sendTime,
          setSendTime,
          sendTimeout: 0,
          send: noop,
          abortController
        };
        abortController.signal.addEventListener('abort', () => {
          clearTimeout(created.sendTimeout);
          created.setSendTime(0);
          PENDING_PAID_REACTIONS.delete(key);

          if(abortController.signal.reason !== PENDING_PAID_REACTION_SENT_ABORT_REASON && created.reservationId) {
            releaseReservedStars(created.reservationId);
          }

          const {peerId, mid} = options.message;
          const message = peerId !== undefined && mid !== undefined ?
            this.getMessageByPeer(peerId, mid) :
            undefined;
          if(message) {
            rootScope.dispatchEventSingle('messages_reactions', [{
              message,
              changedResults: [],
              removedResults: []
            }]);
          }
        });

        PENDING_PAID_REACTIONS.set(key, pending = created);
      } else {
        clearTimeout(pending.sendTimeout);
      }

      const activePending = pending;
      activePending.sendAsPeerId = options.sendAsPeerId;
      activePending.setCount((_count) => _count + count);
      activePending.setSendTime(Date.now() + SEND_PAID_WITH_STARS_DELAY);
      activePending.send = () => {
        const count = activePending.count();
        activePending.abortController.abort(PENDING_PAID_REACTION_SENT_ABORT_REASON);
        return this.managers.appReactionsManager.sendReaction({
          ...options,
          count,
          reservationId: activePending.reservationId
        });
      };
      activePending.sendTimeout = window.setTimeout(activePending.send, SEND_PAID_WITH_STARS_DELAY);

      activePending.reservationId = reserveStars(count, activePending.reservationId);

      if(!hadPending) {
        showUndoablePaidTooltip({
          titleCount: activePending.count,
          subtitleCount: activePending.count,
          sendTime: activePending.sendTime,
          onUndo: () => void activePending.abortController.abort(),
          ...paidReactionLangKeys
        });
      }
    }

    const messageReactions = await this.managers.appReactionsManager.sendReaction({
      ...options,
      count: isPaidReaction ? 0 : count,
      onlyReturn: isPaidReaction
    });

    if(isPaidReaction && messageReactions) {
      const {message} = options;
      message.reactions = messageReactions;
      rootScope.dispatchEventSingle('messages_reactions', [{
        message: message as Message.message,
        changedResults: [messageReactions.results[0]],
        removedResults: []
      }]);
    }
  }

  public updateStarsAmount(starsAmount: number | undefined) {
    this.starsAmount = starsAmount;
    this.input.setStarsAmount(starsAmount);
    getCurrentNewMediaPopup()?.setStarsAmount(starsAmount || 0);
  }

  public async getAutoDeletePeriod(): Promise<AckedResult<number>> {
    try {
      const dialog = await this.managers.dialogsStorage.getDialogOnly(this.peerId);
      if(dialog) return {
        cached: true,
        result: Promise.resolve(dialog.ttl_period || 0)
      };

      const fullPeer = this.peerId.isUser() ?
        await this.managers.acknowledged.appProfileManager.getProfile(this.peerId.toUserId()) :
        await this.managers.acknowledged.appProfileManager.getChatFull(this.peerId.toChatId());

      return {
        cached: fullPeer.cached,
        result: fullPeer.result.then((fullPeer) => {
          return ('ttl_period' in fullPeer ? fullPeer.ttl_period : 0) || 0;
        })
      };
    } catch{
      return {
        cached: true,
        result: Promise.resolve(0)
      };
    }
  }

  /** None is pinned any more: the list closes, and the plate of the chat under it goes at once, not after the transition */
  public closePinnedMessages() {
    const {appImManager, peerId} = this;
    appImManager.closeChat(this);
    const {chat} = appImManager;
    if(chat.peerId === peerId) chat.topbar.pinnedMessage?.setHidden(true);
  }

  public async openAutoDeleteMessagesCustomTimePopup() {
    const {peerId} = this;
    const middleware = this.getScreenMiddleware();
    const {
      popup: {default: showAutoDeleteMessagesCustomTimePopup},
      autoDeletePeriod
    } = await namedPromises({
      popup: import('../sidebarLeft/tabs/autoDeleteMessages/customTimePopup'),
      autoDeletePeriod: this.getAutoDeletePeriod().then(ackedResult => ackedResult.result)
    });

    if(!middleware()) return;
    showAutoDeleteMessagesCustomTimePopup({
      HotReloadGuard: SolidJSHotReloadGuardProvider,
      descriptionLangKey: this.isBroadcast ? 'AutoDeleteMessages.InfoChannel' : 'AutoDeleteMessages.InfoChat',
      period: autoDeletePeriod,
      onFinish: (period) => {
        this.managers.appPrivacyManager.setAutoDeletePeriodFor(peerId, period);
      }
    });
  }

  public canManageAutoDelete = async() => {
    if(this.peerId === rootScope.myId || getAutoDeleteUnavailablePeerIds().includes(this.peerId)) return false;

    if(this.peerId.isUser()) return true;

    const {chat, isMonoforum}  = await namedPromises({
      chat: this.managers.appChatsManager.getChat(this.peerId.toChatId()),
      isMonoforum: this.managers.appChatsManager.isMonoforum(this.peerId.toChatId())
    });

    return !isMonoforum && hasRights(chat, 'change_info');
  }

  public toggleChatIfMedium() {
    if(mediaSizes.activeScreen === ScreenSize.medium && document.body.classList.contains(LEFT_COLUMN_ACTIVE_CLASSNAME)) {
      this.appImManager.selectTab(APP_TABS.CHAT);
      return true;
    }

    return false;
  }

  public pop() {
    if(this.toggleChatIfMedium()) return;

    const isFirstChat = this.appImManager.chats.indexOf(this) === 0;
    appNavigationController.back(isFirstChat ? 'im' : 'chat');
  }

  public popIfMoreThanOne() {
    if(this.toggleChatIfMedium()) return true;

    const isFirstChat = this.appImManager.chats.indexOf(this) === 0;
    if(isFirstChat) return false;

    appNavigationController.back('chat');
    return true;
  }
}

if(import.meta.hot) {
  import.meta.hot.accept();
  hotHostsBy(import.meta.hot, '.chat.active', Chat, {own: true});
}
