import {isKeyOfFocusedControl, keepsKeyFromComposer, shouldPreserveKeyboardFocus} from '@helpers/dom/isKeyboardControl';
import isImeKeyEvent from '@helpers/dom/isImeKeyEvent';
import isTargetAnInput from '@helpers/dom/isTargetAnInput';
import {isWebPageUrl} from '@lib/richTextProcessor/matchUrlProtocol';
import getBubblelessWallPaper from '@components/chat/bubblelessBackground';
import {type ChatTarget, getChatTarget, getChatTargetKey, isSameChatTarget, type TypedChatTarget} from '@components/chat/chatTarget';
import type {GroupCallId, MyGroupCall} from '@appManagers/appGroupCallsManager';
import type {ApiLimitType} from '@appManagers/apiManagerMethods';
import type {UserTyping} from '@appManagers/appProfileManager';
import type {NewsPostOrigin} from '@appManagers/appNewsManager';
import type GroupCallInstance from '@lib/calls/groupCallInstance';
import getHangUpReason from '@lib/calls/helpers/getHangUpReason';
import type CallInstance from '@lib/calls/callInstance';
import animationIntersector from '@components/animationIntersector';
import appSidebarLeft from '@components/sidebarLeft';
import {LEFT_COLUMN_ACTIVE_CLASSNAME, RIGHT_COLUMN_ACTIVE_CLASSNAME, APP_TABS} from '@lib/appColumns';
import appSidebarRight from '@components/sidebarRight';
import mediaSizes, {ScreenSize} from '@helpers/mediaSizes';
import {bindActiveWindowListener, getAppWindow, getOverlayRoot} from '@helpers/appWindow';
import {logger, LogTypes} from '@lib/logger';
import rootScope, {BroadcastEvents} from '@lib/rootScope';
import Chat, {ChatSearchKeys} from '@components/chat/chat';
import {ChatType, getMessageChatType, isConversationChatType} from '@components/chat/chatType';
import getBubbleFullMid from '@components/chat/getBubbleFullMid';
import showNewMediaPopup, {canSendNewMedia, getCurrentNewMediaPopup} from '@components/popups/newMedia';
import MarkupTooltip from '@components/chat/markupTooltip';
import IS_TOUCH_SUPPORTED from '@environment/touchSupport';
import SetTransition from '@components/singleTransition';
import {showTextSpoiler} from '@components/messageSpoilerOverlay/reveal';
import {SPOILER_VISIBLE} from '@helpers/dom/linkPress';
import ChatDragAndDrop from '@components/chat/dragAndDrop';
import {doubleRaf} from '@helpers/schedulers';
import useHeavyAnimationCheck, {dispatchHeavyAnimationEvent} from '@hooks/useHeavyAnimationCheck';
import {MOUNT_CLASS_TO} from '@config/debug';
import Modes from '@config/modes';
import appNavigationController, {USE_NAVIGATION_API} from '@components/appNavigationController';
import {AppPrivateSearchTab} from '@components/solidJsTabs/tabs';
import I18n, {i18n, join, LangPackKey} from '@lib/langPack';
import {ChatFull, Game, Message, MessageAction, MessageMedia, SendMessageAction, User, Chat as MTChat, UrlAuthResult, WallPaper, Config, AttachMenuBot, InputChannel, HelpPeerColors, MessageEntity, SponsoredMessage, InputGroupCall} from '@layer';
import PeerTitle from '@components/peerTitle';
import {PopupPeerCheckboxOptions} from '@components/popups/peer';
import blurActiveElement from '@helpers/dom/blurActiveElement';
import cancelEvent from '@helpers/dom/cancelEvent';
import cancelClickOrNextIfNotClick from '@helpers/dom/cancelClickOrNextIfNotClick';
import keepLeftToRight from '@helpers/dom/keepLeftToRight';
import {setLinkHandler} from '@helpers/addAnchorListener';
import openTextLinkMenu from '@helpers/dom/openTextLinkMenu';
import disableTransition from '@helpers/dom/disableTransition';
import type {TextHighlightMatch} from '@helpers/dom/textHighlight';
import clearMediaElementSource from '@helpers/dom/clearMediaElementSource';
import crossfadeContent, {STATUS_CROSSFADE_DURATION} from '@helpers/dom/crossfadeContent';
import whichChild from '@helpers/dom/whichChild';
import singleInstance from '@lib/singleInstance';
import {hideToast, toast, toastNew} from '@components/toast';
import toastError from '@components/toastError';
import showSendError from '@components/showSendError';
import getOAuthUrl from '@lib/richTextProcessor/getOAuthUrl';
import debounce from '@helpers/schedulers/debounce';
import pause from '@helpers/schedulers/pause';
import withTimeout from '@helpers/schedulers/withTimeout';
import MEDIA_MIME_TYPES_SUPPORTED from '@environment/mediaMimeTypesSupport';
import {isConvertibleMov} from '@helpers/movToVideo';
import IMAGE_MIME_TYPES_SUPPORTED from '@environment/imageMimeTypesSupport';
import {NULL_PEER_ID, STARS_CURRENCY} from '@appManagers/constants';
import telegramMeWebManager from '@lib/telegramMeWebManager';
import {formatDate, ONE_DAY} from '@helpers/date';
import createTopbarCall, {showOngoingCall, TopbarCallController} from '@components/topbarCall';
import confirmationPopup from '@components/confirmationPopup';
import requestPhone, {type RequestPhoneOptions} from '@components/requestPhone';
import IS_GROUP_CALL_SUPPORTED from '@environment/groupCallSupport';
import IS_CONFERENCE_CALL_SUPPORTED from '@environment/conferenceCallSupport';
import IS_CALL_SUPPORTED from '@environment/callSupport';
import type {CallType} from '@lib/calls/types';
import {Modify, SendMessageEmojiInteractionData} from '@types';
import htmlToSpan from '@helpers/dom/htmlToSpan';
import getVisibleRect from '@helpers/dom/getVisibleRect';
import {simulateClickEvent} from '@helpers/dom/clickEvent';
import {attachSkipToContent, setLandmarkLabels} from '@helpers/dom/appLandmarks';
import showCallPopup from '@components/call';
import toastCallRequestError, {toastCallRefusal} from '@components/call/requestError';
import numberThousandSplitter from '@helpers/number/numberThousandSplitter';
import appChatBackground, {AppChatBackground} from '@components/chat/bubbles/chatBackground';
import {IS_APPLE, IS_CHROMIUM, IS_FIREFOX} from '@environment/userAgent';
import compareVersion from '@helpers/compareVersion';
import {AppManagers, ReadingManagers, TabManagers} from '@lib/managers';
import uiNotificationsManager from '@lib/uiNotificationsManager';
import isNotificationOfOpenChat from '@lib/notifications/isNotificationOfOpenChat';
import isOwnScheduledMessage from '@appManagers/utils/messages/isOwnScheduledMessage';
import appMediaPlaybackController from '@components/appMediaPlaybackController';
import wrapEmojiText from '@lib/richTextProcessor/wrapEmojiText';
import wrapRichText, {ENTITY_ELEMENT_MAP} from '@lib/richTextProcessor/wrapRichText';
import wrapUrl from '@lib/richTextProcessor/wrapUrl';
import getUserStatusString from '@components/wrappers/getUserStatusString';
import getChatMembersString from '@components/wrappers/getChatMembersString';
import {DEFAULT_BACKGROUND_SLUG} from '@config/app';
import CacheStorageController from '@lib/files/cacheStorage';
import themeController from '@helpers/themeController';
import {pinObjectURL} from '@helpers/objectUrl';
import overlayCounter from '@helpers/overlayCounter';
import contextMenuController from '@helpers/contextMenuController';
import appDialogsManager from '@lib/appDialogsManager';
import idleController from '@helpers/idleController';
import EventListenerBase from '@helpers/eventListenerBase';
import {AckedResult} from '@lib/superMessagePort';
import callTransitionCoordinator from '@lib/calls/callTransitionCoordinator';
import {CallAccount, captureCallAccount, showCallAccount} from '@lib/calls/callAccount';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import groupCallsController from '@lib/calls/groupCallsController';
import {chooseGroupCallJoinAs, confirmGroupCallJoin} from '@components/groupCall/joinAs';
import pickConferenceInvitees, {getConferenceFreeSlots} from '@components/groupCall/pickConferenceInvitees';
import showConferenceJoinPopup from '@components/call/conferenceJoinPopup';
import conferenceInvitesController from '@lib/calls/conferenceInvitesController';
import GROUP_CALL_STATE from '@lib/calls/groupCallState';
import callsController from '@lib/calls/callsController';
import preloadCallAssets from '@lib/calls/helpers/preloadCallAssets';
import getConferenceInviteErrorLangKey, {isConferenceInviteInvalidError} from '@lib/calls/conferenceInviteError';
import {groupCallToInput} from '@lib/calls/helpers/groupCallUpdates';
import sameInputGroupCall from '@lib/calls/helpers/sameInputGroupCall';
import getFilesFromEvent from '@helpers/files/getFilesFromEvent';
import getFileMimeType from '@helpers/files/getFileMimeType';
import apiManagerProxy from '@lib/apiManagerProxy';
import toastCopyRestricted from '@components/chat/toastCopyRestricted';
import getChatMigratedTo from '@appManagers/utils/peers/getChatMigratedTo';
import getForumLayout from '@appManagers/utils/chats/getForumLayout';
import paymentsWrapCurrencyAmount from '@helpers/paymentsWrapCurrencyAmount';
import findUpClassName from '@helpers/dom/findUpClassName';
import wrapPeerTitle from '@components/wrappers/peerTitle';
import getPeerTitle from '@components/wrappers/getPeerTitle';
import NBSP from '@helpers/string/nbsp';
import {makeMediaSize, MediaSize} from '@helpers/mediaSize';
import {MiddleEllipsisElement} from '@components/middleEllipsis';
import parseUriParams from '@helpers/string/parseUriParams';
import preventInlineBotQuery from '@lib/richTextProcessor/preventInlineBotQuery';
import getChatRoutePeer from '@lib/getChatRoutePeer';
import getMessageThreadId from '@appManagers/utils/messages/getMessageThreadId';
import isLocalMessage from '@appManagers/utils/messages/isLocalMessage';
import findUpTag from '@helpers/dom/findUpTag';
import showForwardPopup from '@components/popups/forward';
import {AppBackgroundTab} from '@components/sidebarLeft/tabs/background';
import partition from '@helpers/array/partition';
import indexOfAndSplice from '@helpers/array/indexOfAndSplice';
import liteMode, {LiteModeKey} from '@helpers/liteMode';
import applyAnimationLevelClasses from '@helpers/dom/applyAnimationLevelClasses';
import {CHANNEL_AWAY_WAIT, fadeAway} from '@components/news/motion';
import {isNewsOpen} from '@components/news/openState';
import {isNewsLinkTarget, NewsLinkTarget} from '@components/news/linkTarget';
import LottiePlayer from '@lib/lottie/lottiePlayer';
import showGiftPremiumPopup from '@components/popups/giftPremium';
import internalLinkProcessor from '@lib/internalLinkProcessor';
import {INTERNAL_LINK_TYPE} from '@lib/internalLink';
import {createStoriesViewerWithPeer} from '@components/stories/viewer';
import type {CustomEmojiRendererElement} from '@lib/customEmoji/renderer';
import type {ChatInviteJoinWebView} from '@appManagers/appChatsManager';
import {Middleware} from '@helpers/middleware';
import lottieLoader from '@lib/lottie/lottieLoader';
import wrapStickerAnimation, {emojiAnimationContainer} from '@components/wrappers/stickerAnimation';
import onMediaLoad from '@helpers/onMediaLoad';
import throttle from '@helpers/schedulers/throttle';
import appDownloadManager from '@lib/appDownloadManager';
import getServerMessageId from '@appManagers/utils/messageId/getServerMessageId';
import isLegacyMessageId from '@appManagers/utils/messageId/isLegacyMessageId';
import {isTempId} from '@appManagers/utils/messages/isTempId';
import {findUpAvatar} from '@components/avatarNew';
import safePlay from '@helpers/dom/safePlay';
import getPeerId from '@appManagers/utils/peers/getPeerId';
import {RequestWebViewOptions} from '@appManagers/appAttachMenuBotsManager';
import showWebAppPopup from '@components/popups/webApp';
import {getWebAppCacheKey} from '@components/webApp';
import {setMyPeerColor, setPeerColors} from '@appManagers/utils/peers/getPeerColorById';
import {PENDING_PAID_MESSAGES} from '@components/chat/pendingUndoableMessage';
import {PENDING_PAID_REACTIONS, savedReactionTags} from '@components/chat/reactions';
import {setAppState, useAppConfig, useAppState} from '@stores/appState';
import isWhitelistedBot from '@appManagers/utils/bots/isWhitelistedBot';
import rtmpCallsController, {RtmpCallInstance} from '@lib/calls/rtmpCallsController';
import openRtmpCallViewer from '@lib/calls/openRtmpCallViewer';
import {
  dragEventHasFiles,
  shouldPreventDefaultFilePaste,
  shouldInsertRichMediaFiles
} from '@components/chat/inputEditor/mediaPaste';
import useProfileColors from '@hooks/useProfileColors';
import type {FullMid} from '@appManagers/utils/messages/fullMid';
import getSelectedNodes from '@helpers/dom/getSelectedNodes';
import showChatToast from '@components/chat/chatToast';
import anchorCallback from '@helpers/dom/anchorCallback';
import showPremiumPopup from '@components/popups/premium';
import safeWindowOpen from '@helpers/dom/safeWindowOpen';
import {createUrlButtonAnchor} from '@components/wrappers/urlButtonAnchor';
import {openWebAppInAppBrowser, openGameInAppBrowser, isInAppBrowserShown, launchWebAppOnce} from '@components/browser';
import {getFullScreenElement} from '@helpers/dom/fullScreen';
import {createProxiedManagersForAccount} from '@lib/getProxiedManagers';
import {getAccountSession, getCurrentAccount, getManagersSession, isSessionLeaving, type AccountSession} from '@lib/accounts/getCurrentAccount';
import type {ActiveAccountNumber} from '@lib/accounts/types';
import ChatBackgroundStore from '@lib/chatBackgroundStore';
import useLockScreenShortcut from '@appManagers/utils/useLockScreenShortcut';
import IS_WEB_APP_BROWSER_SUPPORTED from '@environment/webAppBrowserSupport';
import createChatAudio, {ChatAudioController} from '@components/chat/audio';
import AudioAssetPlayer from '@helpers/audioAssetPlayer';
import {joinDeepPath} from '@helpers/object/setDeepProperty';
import {useAppSettings} from '@stores/appSettings';
import useReducedMotion from '@stores/reducedMotion';
import {MessageSendingParams, MyMessage} from '@appManagers/appMessagesManager';
import {canUploadAsWhenEditing} from '@components/chat/utils';
import getPeerActiveUsernames from '@appManagers/utils/peers/getPeerActiveUsernames';
import {usePeer} from '@stores/peers';
import {createEffect, createRoot, on, untrack} from 'solid-js';
import {ButtonMenuItemOptions} from '@components/buttonMenu';
import {copyTextToClipboard} from '@helpers/clipboard';
import showDatePickerPopup from '@components/popups/datePicker';
import showScheduleSendingPopup from '@components/popups/scheduleSendingPopup';
import {getServerTime, getServerTimeOffset} from '@stores/serverTime';
import noop from '@helpers/noop';
import {getDialogElementChat} from '@components/dialogElement';
import {registerHotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {hotPiece, hotReload} from '@helpers/hotModule';
import PopupElement from '@components/popups/indexTsx';

export type ChatSavedPosition = {
  /** Present only when the user left the chat scrolled away from the bottom. Always paired (`mids` ↔ `top`), checked via `savedPosition?.mids` at consumers. */
  mids?: number[],
  top?: number,
  /** The bubble at the top of the screen (by its message's peer as well: a group's history before its upgrade has its old one) and how far below the screen's top it stood: the chat goes back to it, rendering what fills the screen around it first, and the rest of `mids` after that frame */
  anchor?: {fullMid: FullMid, top: number},
  /** Captured on exit, restored on re-entry so the plate paints atomically with bubbles. Saved independently of `mids`/`top` so the hint survives even when the user scrolls to the bottom before leaving. */
  pinnedMessages?: {mid: number, index: number, count: number}
};

/**
 * `opened`: the recommended post's messages in the visited channel (an album's every part) with the recommendation
 * each came in; the channel's other posts are its neighbours.
 */
export type ChatNewsVisit = {opened: Record<number, NewsPostOrigin>, recommendationId: string | number, rank: number};

type PendingNewsLink = {target: NewsLinkTarget, until: number};

function getPendingNewsLink(pending: PendingNewsLink | undefined, peerId: PeerId) {
  return pending && Date.now() < pending.until && isNewsLinkTarget(peerId, pending.target) ? pending : undefined;
}

export type ChatSetPeerOptions = {
  peerId: PeerId,
  lastMsgId?: number,
  pollOption?: string | Uint8Array,
  highlight?: TextHighlightMatch,
  wholeAlbum?: boolean,
  lastMsgPeerId?: PeerId,
  threadId?: number,
  monoforumThreadId?: PeerId,
  startParam?: string,
  stack?: {peerId: PeerId, mid: number, message?: Message.message, isOut?: boolean},
  commentId?: number,
  type?: ChatType,
  mediaTimestamp?: number,
  text?: string,
  entities?: MessageEntity[],
  call?: string | number,
  isDeleting?: boolean,
  fromTemporaryThread?: boolean,
  messages?: MyMessage[],
  fromNews?: boolean,
  /** Omit for in-chat navigation; pass `undefined` explicitly to end a visit. */
  newsVisit?: ChatNewsVisit,
  /**
   * On mobile and with a floating sidebar, Back normally keeps the chat behind the list. News needs the column
   * vacated.
   */
  forNews?: boolean,
  /** The floating chat list stays over the chat opened */
  behindList?: boolean,
  /** Reopened after a lock, which may be late: the focus stays where it is by then. `covered`: the next chat is opened over it */
  afterLock?: 'open' | 'covered'
} & Partial<ChatSearchKeys>;

export type ChatSetInnerPeerOptions = Modify<ChatSetPeerOptions, {
  peerId: PeerId,
  type?: ChatType
}>;

function migrateChatTarget(options: Partial<ChatSetPeerOptions>, from: PeerId, to?: PeerId) {
  if(!to) return from;
  // The supergroup shows both histories, but a pre-migration message still belongs to the basic group.
  if(options.lastMsgId && isLegacyMessageId(options.lastMsgId)) options.lastMsgPeerId ??= from;
  return to;
}

type ChatPlace = {
  options: TypedChatTarget & Pick<ChatSetPeerOptions, 'behindList' | 'afterLock'>,
  /** the chat's own and, in Saved Messages and in a channel's direct ones, the thread's: its history is asked for by it */
  peers: {peerId: PeerId, username?: string}[],
  position?: ChatSavedPosition,
  /** the post under discussion and the messages of `position`, with the rest of their albums: of one only the message its bubble goes by is there */
  mids: number[]
};

const PLACE_LOAD_TIMEOUT = 1500;

// the rest shows what only the one who opened it knows (a search, a list of messages handed to it)
const REOPENED_CHAT_TYPES: Set<ChatType> = new Set([ChatType.Chat, ChatType.Discussion, ChatType.Saved, ChatType.Scheduled]);

type JoinChatFlow = {
  active: boolean,
  isWebAppOpen: boolean,
  queryIds: Set<string>,
  pendingWebViewUrl?: string
};

export type JoinConferenceOptions = {
  /** Pressing Accept on a ringing invitation: skip the "join this call?" confirmation. Leaving a running call is still confirmed separately. */
  confirmed?: boolean,
  /** The confirmation names who invited us, as tdesktop names the message's sender (window_session_controller.cpp:1023) */
  inviterPeerId?: PeerId,
  /** Who the call was with: once it is over, or nobody is left in it, a new one with them is offered, as on Android */
  peerIds?: PeerId[],
  /** A ringing invitation's account, which the tab may no longer show; the tab's when left out */
  account?: CallAccount
};

export type ConferenceInviteRequest = {
  peerId: PeerId,
  video?: boolean
};

export type CreateConferenceOptions = {
  invite?: ConferenceInviteRequest[],
  confirm?: boolean
};

class CallSwitchCancelledError extends Error {}

/** What a status line says, its numbers and names aside: a change of that is worth a crossfade ("online" giving way to "last seen just now"), the minutes and counts ticking are not */
function getStatusWording(nodes: Iterable<Node>) {
  const keys: string[] = [];
  for(const node of nodes) {
    if(!(node instanceof HTMLElement) || node.classList.contains('crossfade-leaving')) {
      continue;
    }

    if(node.classList.contains('peer-typing-container')) {
      return 'typing';
    }

    for(const element of [node, ...node.querySelectorAll<HTMLElement>('.i18n')]) {
      const intl = I18n.weakMap.get(element);
      if(intl instanceof I18n.IntlElement && intl.key) {
        keys.push(intl.key);
      }
    }
  }

  return keys.join();
}

// another side's taps on a big emoji are played back as tdesktop plays them (`EmojiInteractions`): one at least
// 200 ms after the one before (kMinDelay), within the couple of seconds a report of them covers (kMaxDelay); the full
// screen effects of one emoji, three at a time
const EMOJI_INTERACTION_MIN_INTERVAL = 200;
const EMOJI_INTERACTION_MAX_DELAY = 2000;
const EMOJI_INTERACTION_MAX_EFFECTS = 3;

/**
 * The video chat or the live stream of the chat the user is in already, on this account, is shown: nothing is asked and
 * nothing joined again (tdesktop Instance::activateCurrentCall)
 */
function showCurrentCallOfChat(chatId: ChatId, {accountNumber}: CallAccount) {
  const {groupCall} = groupCallsController;
  const currentCall = groupCall && groupCallsController.isCurrentGroupCall(groupCall) ? groupCall : rtmpCallsController.currentCall;
  if(currentCall && currentCall.accountNumber === accountNumber && currentCall.chatId === chatId) {
    showOngoingCall(currentCall);
    return currentCall;
  }
}

export class AppImManager extends EventListenerBase<{
  chat_changing: (details: {from: Chat, to: Chat}) => void,
  peer_changed: (chat: Chat) => void,
  peer_changing: (chat: Chat) => void,
  peer_leaving: (chat: Chat) => void,
  peer_leaving_canceled: (chat: Chat) => void,
  peer_ready: (chat: Chat) => void,
  tab_changing: (tabId: number) => void,
  web_app_opened: () => void,
  premium_toggle: (premium: boolean) => void
}> {
  public columnEl = document.getElementById('column-center') as HTMLDivElement;
  public chatsContainer: HTMLElement;
  public appChatBackground: AppChatBackground;

  public offline = false;
  public updateStatusInterval = 0;
  private isSwitchingAccount = false;
  // a link opened in the locked tab: it is where the app opens after the lock
  private hashWhileLocked?: string;
  /** ends the chat a hot update puts another in the place of */
  private retireChat?: () => void;
  private nextFromNews: PendingNewsLink | undefined;

  public log: ReturnType<typeof logger>;

  public setPeerPromise: Promise<void> | null = null;
  private peersAskedFor = 0;

  private tabId: APP_TABS | undefined;
  private tabChange: Promise<any>;

  public chats: Chat[] = [];
  private prevTab: HTMLElement | undefined;
  private chatsCovering = new WeakMap<HTMLElement, () => boolean>();
  private chatsSelectTabDebounced: () => void;

  private joinChatFlowsByQueryId = new Map<string, JoinChatFlow>();
  private callTransitions = callTransitionCoordinator;
  private isOfferingConference = false;

  private topbarCall: TopbarCallController;
  private chatAudio: ChatAudioController;

  public managers: TabManagers;

  public cacheStorage = new CacheStorageController('cachedFiles');
  public customEmojiSize: MediaSize;

  public isShiftLockShortcut = false;

  private audioAssetPlayer: AudioAssetPlayer<Record<'message_sent', string>>;

  private chatPositions: {
    [peerId_threadId: string]: ChatSavedPosition;
  };

  private lastOpenedPeerId: PeerId = NULL_PEER_ID;

  get myId() {
    return rootScope.myId;
  }

  get chat(): Chat {
    return this.chats[this.chats.length - 1];
  }

  private showLimitReplacedToast(limitType: ApiLimitType, subtitleKey: LangPackKey, subtitlePremiumKey: LangPackKey) {
    if(rootScope.premium) {
      toastNew({langPackKey: subtitlePremiumKey});
      return;
    }

    this.managers.apiManager.getLimit(limitType, true).then((limitPremium) => {
      toastNew({
        langPackKey: subtitleKey,
        langPackArguments: [
          anchorCallback(() => {
            hideToast();
            showPremiumPopup({feature: 'double_limits'});
          }),
          limitPremium
        ]
      });
    });
  }

  public construct(managers: TabManagers) {
    this.managers = managers;
    internalLinkProcessor.construct(managers);

    uiNotificationsManager.constructAndStartAll();

    appMediaPlaybackController.construct(managers);

    window.addEventListener('beforeunload', this.onBeforeUnload);

    this.log = logger('IM', LogTypes.Log | LogTypes.Warn | LogTypes.Debug | LogTypes.Error);

    this.selectTab(APP_TABS.CHATLIST);

    const skipLink = document.getElementById('skip-to-content');
    if(skipLink && Modes.a11y) attachSkipToContent(skipLink, this.columnEl);
    setLandmarkLabels(appSidebarLeft.sidebarEl, appSidebarRight.sidebarEl);

    idleController.addEventListener('change', (idle) => {
      this.offline = idle;
      // mid-switch the status is neither account's to set: the switch sets the new one's when it is done
      if(!this.isSwitchingAccount) {
        this.scheduleStatusUpdates();
      }
    });
    // Typing the passcode can wake the tab before the chat list starts listening.
    if(!idleController.isIdle) this.scheduleStatusUpdates();

    this.appChatBackground = appChatBackground;
    this.appChatBackground.attach(document.body);

    this.chatsContainer = document.createElement('div');
    this.chatsContainer.classList.add('chats-container', 'tabs-container');
    this.chatsContainer.dataset.animation = 'navigation';

    this.appendEmojiAnimationContainer(mediaSizes.activeScreen);

    this.columnEl.append(this.chatsContainer);

    this.renderChatTips();
    this.renderNews();

    this.createNewChat();
    this.chatsSelectTab(this.chat);

    appNavigationController.onHashChange = this.onHashChange;

    this.setSettings();
    rootScope.addEventListener('settings_updated', this.setSettings);
    rootScope.addEventListener('settings_updated', ({key}) => {
      if(key === joinDeepPath('settings', 'tabsInSidebar')) this.adjustChatPatternBackground();
    });
    createRoot(() => createEffect(on(useReducedMotion(), this.setAnimationLevel, {defer: true})));

    const onPremiumToggle = (isPremium: boolean) => {
      if(document.body.classList.contains('is-premium') === isPremium) {
        return;
      }

      document.body.classList.toggle('is-premium', isPremium);
      this.dispatchEvent('premium_toggle', isPremium);
    };
    rootScope.addEventListener('premium_toggle', onPremiumToggle);

    rootScope.addEventListener('join_chat_webview_decision', (update) => {
      const flow = this.joinChatFlowsByQueryId.get(String(update.query_id));
      if(!flow) {
        return;
      }

      if(update.result._ === 'joinChatBotResultWebView') {
        if(!flow.isWebAppOpen) {
          flow.pendingWebViewUrl = update.result.url;
        }

        return;
      }

      const hadOpenWebApp = flow.isWebAppOpen;
      this.closeJoinChatFlow(flow);

      const peerId = getPeerId(update.peer);
      const peer = apiManagerProxy.getPeer(peerId);
      // the chat is unknown on an invite-link join that was declined or queued, so the toast must
      // not depend on its title — like the official clients, only the group/channel wording differs
      const isBroadcast = (peer as MTChat.channel)?._ === 'channel' && !!(peer as MTChat.channel).pFlags.broadcast;
      const langPackKey: LangPackKey = update.result._ === 'joinChatBotResultApproved' ?
        (isBroadcast ? 'GroupRequestApprovedChannel' : 'GroupRequestApproved') :
        update.result._ === 'joinChatBotResultDeclined' ?
          (isBroadcast ? 'GroupRequestDeclinedChannel' : 'GroupRequestDeclined') :
          (isBroadcast ? 'GroupRequestSentChannel' : 'GroupRequestSent');

      toastNew({langPackKey});
      if(hadOpenWebApp && update.result._ === 'joinChatBotResultApproved' && peer) {
        // `open` (not `setInnerPeer`) so a forum lands on its topics tab, like PopupJoinChatInvite
        void this.open({peerId});
      }
    });

    onPremiumToggle(rootScope.premium);
    this.managers.rootScope.getPremium().then(onPremiumToggle);

    useHeavyAnimationCheck(() => {
      animationIntersector.setOnlyOnePlayableGroup('lock');
      animationIntersector.checkAnimations2(true);
    }, () => {
      animationIntersector.setOnlyOnePlayableGroup();
      animationIntersector.checkAnimations2(false);
    });

    themeController.AppBackgroundTab = AppBackgroundTab;
    themeController.appChatBackground = appChatBackground;

    if(IS_FIREFOX && apiManagerProxy.oldVersion && compareVersion(apiManagerProxy.oldVersion, '1.4.3') === -1) {
      this.deleteFilesIterative((response) => {
        return response.headers.get('Content-Type') === 'image/svg+xml';
      }).then(() => {
        this.applyCurrentTheme({noSetTheme: true});
      });
    } else {
      this.applyCurrentTheme({noSetTheme: true});
    }

    ChatBackgroundStore.deleteWallPapersNotOfAppThemes().catch(noop);

    mediaSizes.addEventListener('changeScreen', (from, to) => {
      if(document.body.classList.contains(LEFT_COLUMN_ACTIVE_CLASSNAME) &&
        document.body.classList.contains(RIGHT_COLUMN_ACTIVE_CLASSNAME)) {
        appSidebarRight.toggleSidebar(false);
      }

      this.appendEmojiAnimationContainer(to);
      this.coverHiddenColumns();
      this.updateColumnAccessibility();
      this.updateOpenedChats();
    });

    mediaSizes.addEventListener('resize', () => {
      this.adjustChatPatternBackground();
    });

    const onPeerChanging = (chat: Chat) => {
      this.saveChatPosition(chat);
    };

    const onPeerChanged = () => {
      this.addEventListener('peer_changing', onPeerChanging, {once: true});
    };

    this.addEventListener('peer_changed', onPeerChanged);

    this.addEventListener('peer_changed', () => {
      this.managers.appReactionsManager.getPaidReactionPrivacy();
    }, {once: true});

    rootScope.addEventListener('theme_changed', () => {
      // Chat._handleBackgrounds already publishes the day/night variant, so skip the global wallpaper cache lookup.
      if(this.chat?.ownsBackground) return;
      this.applyCurrentTheme({
        broadcastEvent: true,
        noSetTheme: true,
        skipAnimation: true
      });
    });

    rootScope.addEventListener('choosing_sticker', (choosing) => {
      this.setChoosingStickerTyping(!choosing);
    });

    rootScope.addEventListener('peer_title_edit', ({peerId, threadId}) => {
      if(this.chat?.peerId === peerId && !threadId && this.tabId !== undefined) {
        this.overrideHash(this.chat);
      }
    });

    rootScope.addEventListener('peer_typings', (event) => this.onPeerTypings(event));

    rootScope.addEventListener('message_error', (event) => {
      if(apiManagerProxy.isLeastIdleTab()) showSendError(event);
    });

    rootScope.addEventListener('ephemeral_send_error', ({retryId}) => {
      const retry = anchorCallback(() => {
        hideToast();
        this.managers.appMessagesManager.retryEphemeralMessage(retryId).catch(noop);
      });
      retry.append(i18n('Ephemeral.Retry'));

      const content = document.createDocumentFragment();
      content.append(i18n('Ephemeral.SendFailed'), ' ', retry);
      toast(content, undefined, 6000);
    });

    rootScope.addEventListener('ephemeral_send_blocked', ({reason}) => {
      toastNew({
        langPackKey: reason === 'ambiguous' ?
          'Ephemeral.CommandAmbiguous' :
          'Ephemeral.SendUnavailable'
      });
    });

    rootScope.addEventListener('file_speed_limited', ({increaseTimes, isUpload}) => {
      const {hide} = showChatToast({
        icon: 'premium_speed_filled',
        title: i18n(isUpload ? 'UploadSpeedLimited' : 'DownloadSpeedLimited'),
        textElement: i18n(isUpload ? 'Chat.UploadLimit.Text' : 'Chat.DownloadLimit.Text', [
          increaseTimes,
          anchorCallback(() => {
            hide();
            showPremiumPopup({feature: 'faster_download'});
          })
        ]),
        duration: 10000
      });
    });

    this.addEventListener('chat_changing', ({to}) => {
      this.toggleChatGradientAnimation(to);
    });

    rootScope.addEventListener('service_notification', (update) => {
      if(!apiManagerProxy.isLeastIdleTab()) return;
      confirmationPopup({
        button: {langKey: 'OK', isCancel: true},
        description: wrapRichText(update.message)
      });
    });

    rootScope.addEventListener('payment_sent', async({peerId, mid, receiptMessage}) => {
      const message = await this.managers.appMessagesManager.getMessageByPeer(peerId, mid);
      if(!message) {
        return;
      }

      const action = receiptMessage.action as MessageAction.messageActionPaymentSent;
      toastNew({
        langPackKey: 'PaymentInfoHint',
        langPackArguments: [
          paymentsWrapCurrencyAmount(action.total_amount, action.currency),
          wrapEmojiText(((message as Message.message).media as MessageMedia.messageMediaInvoice).title)
        ]
      });
    });

    useLockScreenShortcut();

    (window as any).onSpoilerClick = (e: MouseEvent) => {
      const spoiler = findUpClassName(e.target, 'spoiler');
      const parentElement = findUpClassName(spoiler, 'spoilers-container') || spoiler.parentElement;

      if(parentElement.querySelector('.message-spoiler-overlay')) return;

      const isVisible = parentElement.classList.contains(SPOILER_VISIBLE);
      if(!isVisible) {
        cancelEvent(e);
        cancelClickOrNextIfNotClick(e);
      }

      showTextSpoiler(parentElement, !isVisible);
    };

    setLinkHandler('onFormattedDateClick', async(element: HTMLAnchorElement, e: MouseEvent) => {
      cancelEvent(e);

      const bubble = findUpClassName(element, 'bubble') as HTMLDivElement;
      if(!bubble) {
        return;
      }

      const fullMid = getBubbleFullMid(bubble);
      const message = fullMid ? this.chat.getMessage(fullMid) : undefined;
      const canForward = !!message &&
        !isLocalMessage(message) &&
        getMessageChatType(message as Message.message) === ChatType.Chat &&
        await this.managers.appMessagesManager.canForward(message);
      const entity = ENTITY_ELEMENT_MAP.get(element);
      const timestamp = (entity as MessageEntity.messageEntityFormattedDate).date;
      const date = new Date(timestamp * 1000);
      const dateElement = formatDate(date, {withTime: true});
      const text = dateElement.textContent;

      const buttons: ButtonMenuItemOptions[] = [{
        icon: 'calendar',
        regularText: dateElement,
        onClick: () => {}
      }, {
        icon: 'copy',
        text: 'FormattedDate.CopyDate',
        onClick: () => {
          copyTextToClipboard(text);
          toastNew({langPackKey: 'FormattedDate.DateCopied'});
        }
      }];

      if(canForward && message && message.mid !== undefined && message.peerId !== undefined) {
        const messageMid = message.mid;
        const messagePeerId = message.peerId;
        buttons.push({
          icon: 'scheduled',
          text: 'Chat.Send.SetReminder',
          onClick: () => {
            this.setReminder(timestamp, messagePeerId, messageMid);
          }
        });
      }

      openTextLinkMenu({link: element, event: e, buttons});
    });

    bindActiveWindowListener((w) => w.document, 'mousemove', (e) => {
      const mediaStickerWrapper = findUpClassName(e.target, 'media-sticker-wrapper');
      if(!mediaStickerWrapper ||
        mediaStickerWrapper.classList.contains('custom-emoji') ||
        findUpClassName(e.target, 'emoji-big')) {
        return;
      }

      const animations = animationIntersector.getAnimations(mediaStickerWrapper);
      animations?.forEach((animationItem) => {
        const {liteModeKey, animation} = animationItem;
        if(!liteModeKey || !animation?.paused || liteMode.isAvailable(liteModeKey)) {
          return;
        }

        if(animation instanceof LottiePlayer) {
          animation.playOrRestart();
        } else {
          animation.play();
        }
      });
    });

    rootScope.addEventListener('sticker_updated', ({type, faved, limitReached}) => {
      if(type === 'faved') {
        if(faved && limitReached) {
          this.showLimitReplacedToast('favedStickers', 'LimitReachedFavoriteStickersSubtitle', 'LimitReachedFavoriteStickersSubtitlePremium');
          return;
        }

        toastNew({
          langPackKey: faved ? 'AddedToFavorites' : 'RemovedFromFavorites'
        });
      } else if(!faved) {
        toastNew({
          langPackKey: 'RemovedFromRecent'
        });
      }
    });

    rootScope.addEventListener('gif_updated', ({saved, limitReached}) => {
      if(saved && limitReached) {
        this.showLimitReplacedToast('gifs', 'LimitReachedFavoriteGifsSubtitle', 'LimitReachedFavoriteGifsSubtitlePremium');
        return;
      }

      toastNew({langPackKey: saved ? 'GifSavedHint' : 'RemovedGIFFromFavorites'});
    });

    apiManagerProxy.addEventListener('notificationBuild', async(options) => {
      if('message' in options && options.message.peerId !== undefined) {
        const {accountNumber} = options;
        const {peerId} = options.message;
        const managers = createProxiedManagersForAccount(accountNumber);
        const [isForum, isBotforum] = await Promise.all([
          managers.appPeersManager.isForum(peerId),
          managers.appPeersManager.isBotforum(peerId)
        ]);
        const isColumnShown = this.isChatColumnShown();
        // * a chat opened whole has our scheduled message in sight, whatever thread or saved dialog it is in;
        // * on the screen of scheduled ones this also keeps "Send Now" quiet
        const isInSight = !options.peerReaction && !this.chat.threadId && !this.chat.monoforumThreadId && isColumnShown && isOwnScheduledMessage(options.message, rootScope.myId);
        const threadId = isInSight ? undefined : getMessageThreadId(options.message, {isForum, isBotforum});

        if(isNotificationOfOpenChat(
          // * tdesktop notifies of the topics of a forum open whole only if it shows them as a list, not as tabs
          {accountNumber, peerId, threadId, hasTopics: isForum && getForumLayout(this.chat.peer as MTChat) === 'list'},
          {
            accountNumber: getCurrentAccount(),
            peerId: this.chat.peerId,
            type: this.chat.type,
            threadId: this.chat.threadId,
            monoforumThreadId: this.chat.monoforumThreadId,
            // * on a phone the chat gone back from is still the current one
            idle: idleController.isIdle || !isColumnShown
          }
        )) {
          return;
        }
      }

      uiNotificationsManager.buildNotificationQueue(options);
    });

    this.addEventListener('peer_changed', ({peerId}) => {
      if(this.lastOpenedPeerId && this.lastOpenedPeerId !== peerId) {
        this.managers.appUsersManager.pushRecentlyClosedChat(this.lastOpenedPeerId);
      }

      this.lastOpenedPeerId = peerId;
    });

    this.addEventListener('peer_changed', async(chat) => {
      const {peerId} = chat;
      document.body.classList.toggle('has-chat', !!peerId);

      emojiAnimationContainer.textContent = '';

      this.overrideHash(chat);

      this.updateOpenedChats();
    });

    this.chatPositions = {};

    if(IS_CALL_SUPPORTED || IS_GROUP_CALL_SUPPORTED) {
      this.topbarCall = hotPiece(import.meta.hot, () => createTopbarCall(managers));
      this.columnEl.append(this.topbarCall.container);
    }

    this.chatAudio = hotPiece(import.meta.hot, () => createChatAudio(this, managers));
    this.columnEl.append(this.chatAudio.container);

    this.audioAssetPlayer = new AudioAssetPlayer({
      message_sent: 'message_sent.mp3'
    });

    rootScope.addEventListener('message_sent', () => {
      const [appSettings] = useAppSettings();
      if(!appSettings.notifications.sentMessageSound) {
        return;
      }

      if(apiManagerProxy.isLeastIdleTab()) {
        this.audioAssetPlayer.playWithThrottle({name: 'message_sent', volume: 0.2}, 300);
      }
    });

    if(IS_CALL_SUPPORTED) {
      callsController.addEventListener('instance', ({instance}) => {
        instance.addEventListener('acceptCallOverride', (accept) => {
          return this.callTransitions.run(async() => {
            try {
              const leaveCurrentCall = await this.confirmLeavingCurrentCall(instance.interlocutorUserId.toPeerId(), 'Call', undefined, instance);
              if(instance.isClosing) return; // * the caller gave up while the question was open
              await leaveCurrentCall?.();
            } catch(err) {
              if(err instanceof CallSwitchCancelledError) return;
              throw err;
            }

            callsController.dispatchEvent('accepting', instance);
            await accept();
          });
        });

        showCallPopup(instance, {
          onClose: () => {
            if(callsController.isOtherCallActive(instance) && !instance.wasTryingToJoin) {
              void instance.hangUp('phoneCallDiscardReasonBusy').catch((err) => {
                this.log.error('busy discard after superseded P2P popup close failed', err);
              });
            }
          }
        });
      });

      callsController.addEventListener('incompatible', (userId) => {
        toastCallRefusal('VoipPeerIncompatible', userId);
      });

      callsController.addEventListener('requestFailed', toastCallRequestError);
    }

    if(IS_GROUP_CALL_SUPPORTED) {
      // A ringing conference invitation opens the same panel an incoming call does (tdesktop reuses `Calls::Panel`,
      // calls_instance.cpp:1204). Closing the panel is not declining: the invitation keeps ringing in the registry until
      // answered, revoked or superseded, like a 1-on-1 popup that gets closed.
      conferenceInvitesController.addEventListener('instance', (instance) => {
        // Unlike a 1-on-1 call, an invitation has nowhere else to live once its panel is gone (no top bar entry), so closing
        // the panel is the same answer the Decline button gives. Declining one already accepted or revoked is a no-op.
        showCallPopup(instance, {
          onClose: () => {
            void instance.hangUp().catch((err) => {
              this.log.error('declining a conference invitation from its popup failed', err);
            });
          }
        });
      });
    }

    // ! do not remove this line
    // ! instance can be deactivated before the UI starts, because it waits in background for RAF that is delayed
    singleInstance.activateInstance();

    const setAuthorized = () => {
      telegramMeWebManager.setAuthorized(true);
    };

    // ! Chromium bug: https://issues.chromium.org/issues/328755781
    if(IS_CHROMIUM) bindActiveWindowListener((w) => w.document, 'visibilitychange', () => {
      const doc = getAppWindow().document;
      if(doc.hidden) {
        return;
      }

      const canvases = Array.from(doc.querySelectorAll('canvas')) as HTMLCanvasElement[];
      canvases.forEach((canvas) => {
        if(canvas.dataset.offscreen) { // control transferred to a worker - getContext would throw
          return;
        }

        let context: CanvasRenderingContext2D | null = null;
        try {
          context = canvas.getContext('2d');
        } catch(err) {}

        if(!context) {
          return;
        }

        const oldFillStyle = context.fillStyle;
        context.fillStyle = 'transparent';
        context.fillRect(0, 0, 1, 1);
        context.fillStyle = oldFillStyle;
      });

      lottieLoader.nudgeOffscreenPlayers();
    });

    setInterval(setAuthorized, ONE_DAY);
    setAuthorized();

    this.loadSavedReactionTags();

    this.onHashChange(location.hash, true);
    this.attachKeydownListener();
    this.attachCopyListener();
    this.handleAutologinDomains();
    this.handlePeerColors();
    this.checkForShare();
    this.init();
  }

  public adjustChatPatternBackground() {
    this.appChatBackground.resize();
  }

  private checkForShare() {
    const share = apiManagerProxy.share;
    if(!share) {
      return;
    }

    apiManagerProxy.share = undefined;
    const {files} = share;
    if(files?.length) {
      showForwardPopup(undefined, async(peerId, threadId, monoforumThreadId) => {
        await this.setPeer({peerId, threadId, monoforumThreadId});
        const foundMedia = files.some((file) => MEDIA_MIME_TYPES_SUPPORTED.has(getFileMimeType(file)) || isConvertibleMov(file));
        showNewMediaPopup(this.chat, files, foundMedia ? 'media' : 'document');
      });
      return;
    }

    // `/share/` is a form target any origin can POST to (Web Share Target), so its text takes the `t.me/share/url` route:
    // a draft in the chosen chat, which the user sees and sends, never an immediate `sendText`.
    internalLinkProcessor.processInternalLink({
      _: INTERNAL_LINK_TYPE.SHARE,
      url: share.url,
      text: share.text || share.title
    }).catch(noop);
  }

  public async confirmBotWebViewInner({
    botId,
    requestWriteAccess,
    showDisclaimer
  }: Parameters<AppImManager['confirmBotWebView']>[0]) {
    const peerId = botId.toPeerId();
    if(showDisclaimer) {
      const checkbox: Parameters<typeof confirmationPopup>[0]['checkbox'] = {
        text: 'WebApp.Disclaimer.Check',
        textArgs: [wrapRichText(I18n.format('WebAppDisclaimerUrl', true))]
      };

      return confirmationPopup({
        titleLangKey: 'TermsOfUse',
        descriptionLangKey: 'BotWebAppDisclaimerSubtitle',
        checkbox,
        button: {
          langKey: 'Continue',
          onlyWithCheckbox: checkbox
        }
      });
    }

    const title = await wrapPeerTitle({peerId});
    if(requestWriteAccess) {
      return confirmationPopup({
        title,
        descriptionLangKey: 'BotWebViewStartPermission',
        checkbox: {
          text: 'OpenUrlOption2',
          textArgs: [await wrapPeerTitle({peerId})],
          checked: true
        },
        button: {
          langKey: 'BotWebAppInstantViewOpen'
        },
        peerId
      });
    }

    await confirmationPopup({
      title,
      descriptionLangKey: 'BotWebViewStartPermission',
      button: {
        langKey: 'BotWebAppInstantViewOpen'
      },
      peerId
    });
    return undefined;
  }

  public async pushBotIdAsConfirmed(botId: BotId, key: 'confirmedWebViews' | 'confirmedGames' = 'confirmedWebViews') {
    const [appState, setAppState] = useAppState();
    if(appState[key].includes(botId)) {
      return;
    }

    await setAppState(key, [...appState[key], botId]);
  }

  /** Once per bot, and not for a verified one (tdesktop's and Android's question before a game) */
  // Opening a game's page gives the bot the user's name and ID, so ask before loading the first game.
  private async confirmBotGame(botId: BotId, session: AccountSession) {
    const [appState] = useAppState();
    if(appState.confirmedGames.includes(botId) || apiManagerProxy.getUser(botId)?.pFlags.verified) {
      return;
    }

    const peerId = botId.toPeerId();
    const [title, name] = await Promise.all([wrapPeerTitle({peerId}), wrapPeerTitle({peerId})]);
    if(isSessionLeaving(session)) throw undefined;
    await confirmationPopup({
      title,
      descriptionLangKey: 'BotPermissionGameAlert',
      descriptionLangArgs: [name],
      button: {
        langKey: 'Allow'
      },
      peerId
    });
    if(isSessionLeaving(session)) throw undefined;
    await this.pushBotIdAsConfirmed(botId, 'confirmedGames');
  }

  public async confirmBotWebView(options: {
    botId: BotId,
    requestWriteAccess?: boolean,
    ignoreConfirmedState?: boolean,
    showDisclaimer?: boolean
  }): Promise<boolean | undefined> {
    const [appState] = useAppState();
    if(
      options.ignoreConfirmedState ||
      options.showDisclaimer ||
      !(appState.confirmedWebViews.includes(options.botId) || isWhitelistedBot(options.botId, useAppConfig()))
    ) {
      const haveWriteAccess = await this.confirmBotWebViewInner(options);
      await this.pushBotIdAsConfirmed(options.botId);
      return haveWriteAccess;
    }
  }

  public async toggleBotInAttachMenu(
    botId: BotId,
    enable: boolean,
    attachMenuBot?: AttachMenuBot
  ) {
    const managers = bindManagersToSession(this.managers);
    attachMenuBot ??= await managers.appAttachMenuBotsManager.getAttachMenuBot(botId);

    if(!!attachMenuBot.pFlags.inactive === !enable) {
      return attachMenuBot;
    }

    if(attachMenuBot.pFlags.inactive) {
      await this.acceptAttachMenuBotDisclaimer(managers, attachMenuBot);

      toastNew({
        langPackKey: attachMenuBot.pFlags.show_in_attach_menu && attachMenuBot.pFlags.show_in_side_menu ?
          'BotAttachMenuShortcatAddedAttachAndSide' : (
            attachMenuBot.pFlags.show_in_attach_menu ?
              'BotAttachMenuShortcatAddedAttach' :
              'BotAttachMenuShortcatAddedSide'
          ),
        langPackArguments: [wrapEmojiText(attachMenuBot.short_name)]
      });
    } else {
      await managers.appAttachMenuBotsManager.toggleBotInAttachMenu(botId, false);
      attachMenuBot.pFlags.inactive = true;

      toastNew({
        langPackKey: attachMenuBot.pFlags.show_in_attach_menu && attachMenuBot.pFlags.show_in_side_menu ?
          'WebApp.AttachRemove.SuccessAll' : (
            attachMenuBot.pFlags.show_in_attach_menu ?
              'WebApp.AttachRemove.Success' :
              'WebApp.AttachRemove.SuccessSide'
          ),
        langPackArguments: [wrapEmojiText(attachMenuBot.short_name)]
      });
    }

    return attachMenuBot;
  }

  // a bot not in the menu is added with them; one in the menu already that still asks for them
  // (side_menu_disclaimer_needed) is asked them here, as Android's side menu does: toggleBotInAttachMenu has nothing to
  // add, so it would ask nothing
  private acceptAttachMenuBotTerms(managers: AppManagers, attachMenuBot: AttachMenuBot) {
    return attachMenuBot.pFlags.inactive ?
      this.toggleBotInAttachMenu(attachMenuBot.bot_id, true, attachMenuBot) :
      this.acceptAttachMenuBotDisclaimer(managers, attachMenuBot);
  }

  /** The server is told as the bot is added: with the right to write to the user, as tdesktop (AllowedToWrite) and Android add it after the terms */
  private async acceptAttachMenuBotDisclaimer(managers: AppManagers, attachMenuBot: AttachMenuBot) {
    const botId = attachMenuBot.bot_id;
    await this.confirmBotWebView({botId, showDisclaimer: true});
    await managers.appAttachMenuBotsManager.toggleBotInAttachMenu(botId, true, true);
    delete attachMenuBot.pFlags.inactive;
    delete attachMenuBot.pFlags.side_menu_disclaimer_needed;
  }

  // the guard-bot disclaimer names both the chat and the bot, and is shown on every join attempt
  // (the mini app gets to see the user before they are a member) — same as tdesktop's forced confirmation
  public async confirmGuardBotWebView({botId, chatTitle}: {botId: BotId, chatTitle: string}) {
    const peerId = botId.toPeerId(false);
    return confirmationPopup({
      titleLangKey: 'TermsOfUse',
      descriptionLangKey: 'WebAppGuardDisclaimerText',
      descriptionLangArgs: [
        chatTitle,
        await getPeerTitle({peerId, plainText: true}),
        wrapRichText(I18n.format('WebAppDisclaimerUrl', true))
      ],
      button: {
        langKey: 'BotWebAppInstantViewOpen'
      },
      peerId
    });
  }

  public async openWebApp(options: Partial<RequestWebViewOptions> & {
    onClose?: () => void,
    onAgeVerified?: () => void,
    joinChat?: {
      queryId: Long,
      flow: JoinChatFlow,
      chatTitle: string
    }
  }) {
    const managers = bindManagersToSession(this.managers);
    const botId = options.botId ??= options.attachMenuBot?.bot_id;
    if(!botId) {
      return;
    }

    options.themeParams ??= {
      _: 'dataJSON',
      data: JSON.stringify(themeController.getThemeParamsForWebView())
    };

    const {onClose, onAgeVerified} = options;
    const joinChat = options.joinChat;
    delete options.onClose; // to avoid passing it to the worker
    delete options.onAgeVerified;
    delete options.joinChat;

    const cacheKey = getWebAppCacheKey(options, joinChat?.queryId);
    const inPopup = !IS_WEB_APP_BROWSER_SUPPORTED || !!options.forcePopup;
    const launch = (release: () => void) => this.launchWebApp(managers, options, {botId, cacheKey, onClose, onAgeVerified, joinChat, release, inPopup});
    // an app in a popup of its own (age verification, a browser without the in-app one) is its caller's, as each one
    // is told how it closed: only a page of the in-app browser is the one launch of its app
    if(inPopup) {
      return launch(noop);
    }

    // the side menu's, with its terms still to ask (side_menu_disclaimer_needed), asks them though the app is open or
    // opening from elsewhere, as tdesktop's instance of the side menu's source does; agreed to, it is the app's launch
    // as any other: the one on its way, or the page open
    const attachMenuBot = options.attachMenuBot;
    if(options.fromSideMenu && attachMenuBot?.pFlags?.side_menu_disclaimer_needed) {
      return launchWebAppOnce(`${cacheKey} terms`, async() => {
        await this.acceptAttachMenuBotTerms(managers, attachMenuBot);
        return launchWebAppOnce(cacheKey, launch);
      });
    }

    let launched = false;
    const opened = launchWebAppOnce(cacheKey, (release) => {
      launched = true;
      return launch(release);
    });
    // the app open or on its way already is not asked for again, though a launch tells the server the write access
    // the user has just allowed (a named app's question, write_allowed): the bot is allowed so
    if(!launched && options.writeAllowed) {
      managers.appBotsManager.allowSendMessage(botId).catch(noop);
    }

    if(!launched && isInAppBrowserShown()) {
      this.dispatchEvent('web_app_opened');
    }

    return opened;
  }

  private async launchWebApp(managers: AppManagers, options: Partial<RequestWebViewOptions>, {botId, cacheKey, onClose, onAgeVerified, joinChat, release, inPopup}: {
    botId: BotId,
    cacheKey: string,
    onClose?: () => void,
    onAgeVerified?: () => void,
    joinChat: Parameters<AppImManager['openWebApp']>[0]['joinChat'],
    release: () => void,
    inPopup: boolean
  }) {
    if(
      !joinChat &&
      !options.attachMenuBot
    ) {
      try {
        options.attachMenuBot = await managers.appAttachMenuBotsManager.getAttachMenuBot(botId);
      } catch(err) {}
    }

    if(!options.noConfirmation) {
      if(joinChat) {
        await this.confirmGuardBotWebView({
          botId,
          chatTitle: joinChat.chatTitle
        });
        await this.pushBotIdAsConfirmed(botId);
      } else {
        const attachMenuBot = options.attachMenuBot;
        let needDisclaimer = false;
        if(options.fromSideMenu) {
          if(attachMenuBot?.pFlags?.side_menu_disclaimer_needed) {
            needDisclaimer = true;
          } else {
            await this.pushBotIdAsConfirmed(botId);
          }
        } else {
          const user = apiManagerProxy.getUser(botId);
          needDisclaimer = !!(user.pFlags.bot_attach_menu && attachMenuBot?.pFlags?.inactive);
        }

        if(needDisclaimer && attachMenuBot) {
          await this.acceptAttachMenuBotTerms(managers, attachMenuBot);
        } else {
          await this.confirmBotWebView({
            botId
          });
        }
      }
    }

    if(joinChat && !joinChat.flow.active) {
      return;
    }

    try {
      const webViewResultUrl = joinChat ?
        await managers.appChatInvitesManager.requestChatJoinWebView(joinChat.queryId, options.themeParams) :
        await managers.appAttachMenuBotsManager.requestWebView(options as RequestWebViewOptions);
      if(joinChat && !joinChat.flow.active) {
        return;
      }

      if(joinChat && webViewResultUrl.query_id !== undefined) {
        this.addJoinChatQueryId(joinChat.flow, webViewResultUrl.query_id);
      }
      if(joinChat?.flow.pendingWebViewUrl) {
        webViewResultUrl.url = joinChat.flow.pendingWebViewUrl;
        joinChat.flow.pendingWebViewUrl = undefined;
      }

      const joinChatQueryIds = joinChat ?
        [joinChat.queryId, webViewResultUrl.query_id].filter((queryId) => queryId !== undefined) :
        undefined;
      const webAppOnClose = joinChat ? () => {
        try {
          onClose?.();
        } finally {
          this.closeJoinChatFlow(joinChat.flow);
        }
      } : onClose;

      const webAppOptions: Parameters<typeof openWebAppInAppBrowser>[0] = {
        webViewResultUrl,
        webViewOptions: options as RequestWebViewOptions,
        attachMenuBot: options.attachMenuBot,
        cacheKey,
        onClose: webAppOnClose,
        onAgeVerified,
        onClosing: release,
        joinChat: joinChatQueryIds ? {queryIds: joinChatQueryIds} : undefined
      };
      if(joinChat) {
        joinChat.flow.isWebAppOpen = true;
      }

      if(inPopup) {
        showWebAppPopup(webAppOptions);
      } else {
        await openWebAppInAppBrowser(webAppOptions);
        this.dispatchEvent('web_app_opened');
      }
    } catch(err) {
      if(joinChat) {
        joinChat.flow.isWebAppOpen = false;
      }

      if((err as ApiError).type === 'PEER_ID_INVALID' && options.attachMenuBot) {
        toastNew({
          langPackKey: 'BotAlreadyAddedToAttachMenu'
        });
      } else if(joinChat) {
        throw err;
      } else {
        toastError(err as ApiError, 'open web app error', managers);
      }
    }
  }

  public async openJoinChatWebView({botId, queryId, peerId}: ChatInviteJoinWebView, chatTitle?: string) {
    const flow = this.createJoinChatFlow(queryId);
    if(!flow) {
      return;
    }

    // an invite-link join has no chat yet, so the title comes from the invite the caller showed
    chatTitle ??= peerId ? await getPeerTitle({peerId, plainText: true, useManagers: true}) : '';

    try {
      await this.openWebApp({
        botId,
        peerId: peerId ?? botId.toPeerId(false),
        joinChat: {queryId, flow, chatTitle}
      });
    } catch(err) {
      const type = (err as ApiError)?.type;
      if(type) {
        toast(type);
      }
    } finally {
      if(!flow.isWebAppOpen) {
        this.closeJoinChatFlow(flow);
      }
    }
  }

  private createJoinChatFlow(queryId: Long) {
    if(this.joinChatFlowsByQueryId.has(String(queryId))) {
      return;
    }

    const flow: JoinChatFlow = {
      active: true,
      isWebAppOpen: false,
      queryIds: new Set()
    };
    this.addJoinChatQueryId(flow, queryId);
    return flow;
  }

  private addJoinChatQueryId(flow: JoinChatFlow, queryId: Long) {
    const key = String(queryId);
    flow.queryIds.add(key);
    this.joinChatFlowsByQueryId.set(key, flow);
  }

  private closeJoinChatFlow(flow: JoinChatFlow) {
    if(!flow.active) {
      return;
    }

    flow.active = false;
    flow.isWebAppOpen = false;
    for(const queryId of flow.queryIds) {
      if(this.joinChatFlowsByQueryId.get(queryId) === flow) {
        this.joinChatFlowsByQueryId.delete(queryId);
      }
    }
  }

  public async playGame(message: Message.message) {
    const media = message.media as MessageMedia.messageMediaGame;
    const game = media?.game as Game.game;
    const {peerId, mid} = message;
    if(game?._ !== 'game' || peerId === undefined || mid === undefined) {
      return;
    }

    const managers = bindManagersToSession(this.managers);
    const session = getManagersSession(managers);
    try {
      const callbackAnswer = await managers.appInlineBotsManager.callbackButtonClick(
        peerId,
        mid,
        undefined,
        true
      );
      if(!callbackAnswer?.url) {
        return;
      }

      const botPeerId = message.viaBotId || message.fromId;
      if(!botPeerId) {
        return;
      }

      // before the page loads: nothing of it reaches the bot's site until the user agrees
      await this.confirmBotGame(botPeerId.toUserId(), session);
      if(isSessionLeaving(session)) {
        return;
      }

      openGameInAppBrowser({
        game,
        message,
        url: callbackAnswer.url
      });

      // the chat sees that a game is being played, as tdesktop shows it (api_bot.cpp) - a channel's
      // readers excepted
      if(!(await managers.appPeersManager.isBroadcast(peerId))) {
        managers.appMessagesManager.setTyping(peerId, {_: 'sendMessageGamePlayAction'});
      }
    } catch(err) {}
  }

  public handleUrlAuth(options: {
    peerId?: PeerId,
    mid?: number,
    buttonId?: number,
    url: string,
    /** The app was opened with this link (openLaunchUrl): a login started elsewhere, with no page of its own to open */
    isLaunchUrl?: boolean
  }): Promise<void> {
    const {peerId, mid, buttonId, url, isLaunchUrl} = options;
    if(!isLaunchUrl && getOAuthUrl(url)) {
      return Promise.resolve();
    }

    const managers = bindManagersToSession(this.managers);
    const session = getManagersSession(managers);

    // ! the url comes off a keyboard button, i.e. off the wire, so it opens through the same helper as every other url in
    // the client: protocol filter and lookalike-host confirmation included. The link the login gave, else the button's
    // own; a login that gave none has nothing to open (tdesktop, Android). Says whether it opened one
    const openUrlAuthResult = (urlAuthResult?: UrlAuthResult) => {
      const link = urlAuthResult?._ === 'urlAuthResultAccepted' ? urlAuthResult.url : url;
      if(link) safeWindowOpen(link);
      return !!link;
    };
    // a request the server refused opens the link all the same, as tdesktop does (but for an account left meanwhile).
    // A login agreed to from a link and refused does not: the site would open as if it had gone through
    const onRefused = (open: () => void, isRequest?: boolean) => (err: ApiError) => {
      // an expired link still opens from a button when the login could not even be asked for
      if(err?.type === 'URL_EXPIRED' && !(isRequest && mid)) {
        if(!isSessionLeaving(session)) toastNew({langPackKey: 'BotAuthLoggedInFailNoDomain'});
      } else if(isLaunchUrl || !(isRequest || mid)) {
        toastError(err, 'url auth', managers);
      } else if(err?.type !== 'MIDDLEWARE') {
        open();
      }
    };
    const onUrlAuthError = onRefused(() => openUrlAuthResult());
    // a login the server took, with no link to go on to: the user is told it went through (Android's
    // OAuthSheet, tdesktop's url_auth_box) - on the account that logged in, not over the one a switch is bringing in
    const onLoggedIn = (acceptedResult: UrlAuthResult, name: HTMLElement, withoutPhone?: boolean) => {
      if(isSessionLeaving(session)) {
        return;
      }

      const isAccepted = acceptedResult._ === 'urlAuthResultAccepted';
      if(!mid && !isAccepted) {
        toastError(undefined, 'url auth not accepted', managers);
        return;
      }

      const opened = openUrlAuthResult(acceptedResult);
      if(!opened && isAccepted) {
        toastNew({
          langPackKey: withoutPhone ? 'BotAuthLoggedInSuccessWithoutPhoneNumber' : 'BotAuthLoggedInSuccess',
          langPackArguments: [name]
        });
      }
    };
    // no login to offer (the server's default, or its refusal): the button is a link whose address the user has not
    // seen, and opens as a link button does - asked about first, unless the server vouches for its host
    // (tdesktop's HiddenUrlClickHandler::Open in url_auth_box.cpp). Clicked in the main window's document, where its
    // onclick finds the app's link handlers and Electron's external opener listens (even with the client in Document
    // PiP, which has neither), and marked as asked about its login already, which the question's copy of it keeps: a
    // url_auth domain's link does not go round again (tdesktop's skipBotAutoLogin)
    const openHiddenUrl = () => {
      const anchor = createUrlButtonAnchor(url);
      anchor.dataset.urlAuthAsked = '';
      anchor.classList.add('hide');
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
    };

    const onUrlAuthResult = async(urlAuthResult: UrlAuthResult): Promise<void> => {
      if(urlAuthResult._ === 'urlAuthResultRequest') {
        const {pFlags, match_codes: matchCodes, user_id_hint: userIdHint, browser, platform, ip, region} = urlAuthResult;
        // what the question of a plain login has no place for
        if(
          isLaunchUrl || pFlags.is_app || pFlags.request_phone_number ||
          matchCodes?.length || userIdHint || browser || platform || ip || region
        ) {
          try {
            const {default: showUrlAuthPopup} = await import('@components/popups/urlAuth');
            const login = await showUrlAuthPopup({
              managers,
              url,
              request: urlAuthResult,
              button: peerId && mid ? {peerId, mid, buttonId} : undefined
            });
            if(login === 'declined') safeWindowOpen(url);
            else if(login) onLoggedIn(login.result, login.name, login.withoutPhone);
          } catch(err) {
            // a wrong code or a refusal here does not let on to the site as if logged in (Android's OAuthSheet)
            onRefused(() => toastError(err as ApiError, 'url auth', managers))(err as ApiError);
          }

          return;
        }

        const b = document.createElement('b');
        b.append(urlAuthResult.domain);
        const peerTitle = await wrapPeerTitle({peerId: rootScope.myId});
        const botPeerTitle = await wrapPeerTitle({peerId: urlAuthResult.bot.id.toPeerId()});

        const logInCheckbox: PopupPeerCheckboxOptions = {
          text: 'OpenUrlOption1',
          textArgs: [b.cloneNode(true), peerTitle],
          checked: true
        };

        const allowMessagesCheckbox: PopupPeerCheckboxOptions | undefined = urlAuthResult.pFlags.request_write_access ? {
          text: 'OpenUrlOption2',
          textArgs: [botPeerTitle],
          checked: true
        } : undefined;

        const checkboxes: PopupPeerCheckboxOptions[] = [logInCheckbox];
        if(allowMessagesCheckbox) {
          checkboxes.push(allowMessagesCheckbox);
        }

        const confirmationPromise = confirmationPopup({
          titleLangKey: 'OpenUrlTitle',
          button: {
            langKey: 'Open'
          },
          descriptionLangKey: 'OpenUrlAlert2',
          descriptionLangArgs: [b],
          checkboxes
        });

        if(allowMessagesCheckbox && logInCheckbox.checkboxField && allowMessagesCheckbox.checkboxField) {
          const logInField = logInCheckbox.checkboxField;
          const allowMessagesField = allowMessagesCheckbox.checkboxField;
          logInField.input.addEventListener('change', () => {
            const disabled = !logInField.checked;
            allowMessagesField.toggleDisability(disabled);

            if(disabled) {
              allowMessagesField.checked = false;
            }
          });
        }

        let answer: boolean[];
        try {
          answer = await confirmationPromise;
        } catch{
          // closing the question of a link is a refusal, of a button is nothing (tdesktop's RequestUrl and RequestButton)
          if(!mid && !isSessionLeaving(session)) managers.appSeamlessLoginManager.declineUrlAuth(url).catch(noop);
          return;
        }

        const [logInChecked, allowMessagesChecked] = answer;

        if(!logInChecked) {
          managers.appSeamlessLoginManager.declineUrlAuth(url).catch(noop);
          safeWindowOpen(url);
          return;
        }

        // a button's link opens whatever the answer, as tdesktop's UrlAuthBox does: a refusal, or the question asked again,
        // opens it as it is
        return managers.appSeamlessLoginManager.acceptUrlAuth(
          url,
          peerId,
          mid,
          buttonId,
          allowMessagesChecked
        ).then((acceptedResult) => {
          const domain = b.cloneNode(true) as HTMLElement;
          keepLeftToRight(domain);
          onLoggedIn(acceptedResult, domain);
        }, onUrlAuthError);
      } else if(urlAuthResult._ === 'urlAuthResultAccepted') {
        openUrlAuthResult(urlAuthResult);
      } else if(isLaunchUrl) {
        toastError(undefined, 'url auth not offered', managers);
      } else {
        openHiddenUrl();
      }
    };

    return managers.appSeamlessLoginManager.requestUrlAuth(
      url,
      peerId,
      mid,
      buttonId
    ).then((urlAuthResult) => {
      onUrlAuthResult(urlAuthResult);
    }, onRefused(openHiddenUrl, true));
  }

  private handleAutologinDomains() {
    let appConfig: MTAppConfig | undefined, config: Config.config | undefined;
    rootScope.addEventListener('app_config', (_appConfig) => appConfig = _appConfig);
    rootScope.addEventListener('config', (_config) => config = _config);
    const loadConfigs = () => {
      appConfig = config = undefined;
      // through the tab's cached copy, which the widgets' switch reads synchronously (isWidgetRenderingEnabled)
      Promise.resolve(apiManagerProxy.getAppConfig()).then((_appConfig) => appConfig = _appConfig);
      this.managers.apiManager.getConfig().then((_config) => config = _config);
    };
    loadConfigs();
    rootScope.addEventListener('account_switched', loadConfigs);

    const onAuthAnchorClick = (element: HTMLAnchorElement) => {
      if(!appConfig) {
        return;
      }

      // element.href can be an unparseable value (e.g. in-page fragment links render as `https://#anchor`),
      // in which case it's certainly not an autologin/url_auth domain — bail instead of throwing.
      let url: URL;
      try {
        url = new URL(element.href);
      } catch(e) {
        return;
      }

      if(appConfig.url_auth_domains?.includes(url.hostname) && element.dataset.urlAuthAsked === undefined) {
        this.handleUrlAuth({url: element.href});
        cancelEvent();
        return;
      }

      const autologinToken = config?.autologin_token;
      if(!autologinToken || !appConfig.autologin_domains) {
        return;
      }

      const originalUrl = element.dataset.originalUrl ??= element.href;
      if(appConfig.autologin_domains.includes(url.hostname) && isWebPageUrl(url)) {
        // the token signs the user in, so it never travels in plaintext: an http link goes out as https,
        // the way tdesktop and tdlib upgrade it, and no other scheme gets the token at all
        url.protocol = 'https:';
        url.searchParams.set('autologin_token', autologinToken);
        element.href = url.toString();

        setTimeout(() => {
          element.href = originalUrl;
          delete element.dataset.originalUrl;
        }, 0);
      }
    };

    const onSponsoredAnchorClick = (element: HTMLAnchorElement) => {
      // the ad's box reports its press itself (onSponsoredBoxClick)
      if(element.classList.contains('webpage')) {
        return;
      }

      const bubble = findUpClassName(element, 'bubble');
      if(!bubble) {
        return;
      }

      const message = (bubble as any).message as Message.message;
      this.clickIfSponsoredMessage(message);
    };

    bindActiveWindowListener((w) => w.document, 'click', async(e) => {
      const anchor = findUpTag(e.target as HTMLElement, 'A') as HTMLAnchorElement;
      if(anchor?.href) {
        onAuthAnchorClick(anchor);
      }

      if(anchor) {
        onSponsoredAnchorClick(anchor);
      }

      const avatar = e.target && findUpAvatar(e.target);
      if(avatar && avatar.classList.contains('has-stories') && !findUpClassName(e.target, 'stories-list')) {
        this.openStoriesFromAvatar(avatar);
      }
    });
  }

  private handlePeerColors() {
    let lastHelpPeerColors: HelpPeerColors.helpPeerColors;
    const onHelpPeerColors = (helpPeerColors: HelpPeerColors.helpPeerColors = lastHelpPeerColors) => {
      const user = apiManagerProxy.getUser(rootScope.myId.toUserId());
      setPeerColors(helpPeerColors.colors, user);
      lastHelpPeerColors = helpPeerColors;
    };
    rootScope.addEventListener('theme_changed', () => onHelpPeerColors());
    this.managers.apiManager.getPeerColors().then(onHelpPeerColors);
    rootScope.addEventListener('account_switched', () => lastHelpPeerColors && onHelpPeerColors());
    rootScope.addEventListener('user_update', (userId) => {
      if(userId === rootScope.myId.toUserId()) {
        setMyPeerColor(apiManagerProxy.getUser(userId));
      }
    });

    const [_, setProfileColors] = useProfileColors();
    this.managers.apiManager.getPeerProfileColors().then((helpPeerColors) => {
      setProfileColors(helpPeerColors.colors);
    });
  }

  public clickIfSponsoredMessage(message: Message.message) {
    const sponsoredMessage = message?.sponsoredMessage;
    if(!sponsoredMessage) {
      return;
    }

    this.managers.appMessagesManager.clickSponsoredMessage(sponsoredMessage.random_id);
  }

  public async openStoriesFromAvatar(avatar: HTMLElement) {
    if(!avatar.dataset.peerId) {
      return;
    }

    const storyId = avatar.dataset.storyId ? +avatar.dataset.storyId : undefined;
    createStoriesViewerWithPeer({
      target: () => avatar,
      peerId: avatar.dataset.peerId.toPeerId(),
      id: storyId || undefined
    });
  }

  public openStoriesForPeer(peerId: PeerId, storyId?: number) {
    return createStoriesViewerWithPeer({peerId, id: storyId});
  }

  public getStackFromElement(element: HTMLElement): ChatSetPeerOptions['stack'] {
    let possibleBubble: HTMLElement | null = findUpClassName(element, 'bubble');
    if(!possibleBubble) {
      const group = findUpClassName(element, 'bubbles-group');
      if(group) {
        possibleBubble = group.querySelector('.bubble');
      }
    }

    if(!possibleBubble) {
      return;
    }

    const chatContainer = findUpClassName(possibleBubble, 'chat');
    const chat = chatContainer && this.chats.find((chat) => chat.container === chatContainer);
    const peerId = chat ? chat.peerId : possibleBubble.dataset.peerId?.toPeerId();
    if(peerId === undefined) {
      return;
    }

    const mid = +(possibleBubble.dataset.mid ?? NaN);
    const message = possibleBubble.message || (peerId && apiManagerProxy.getMessageByPeer(peerId, mid));
    return {
      peerId,
      mid,
      message: message as Message.message,
      isOut: message ? !!(message as Message.message).pFlags.out : undefined
    };
  }

  private deleteFilesIterative(callback: (response: Response) => boolean) {
    return this.cacheStorage.timeoutOperation((cache) => {
      const perf = performance.now();
      return cache.keys().then((requests) => {
        const promises = requests.map((request) => {
          return cache.match(request).then((response) => {
            return response ? callback(response) : false;
          });
        });

        return Promise.all(promises).then((values) => {
          values.map((isBad, idx) => {
            if(!isBad) {
              return;
            }

            const request = requests[idx];
            return cache.delete(request);
          });

          return Promise.all(values.filter(Boolean));
        });
      }).then(() => {
        this.log('deleted files', performance.now() - perf);
      });
    });
  }

  private toggleChatGradientAnimation(activatingChat: Chat) {
  }

  private appendEmojiAnimationContainer(screen: ScreenSize) {
    const appendTo = screen === ScreenSize.mobile ? this.columnEl : document.body;
    if(emojiAnimationContainer.parentElement !== appendTo) {
      appendTo.append(emojiAnimationContainer)
    }
  }

  private attachKeydownListener() {
    const onKeyDown = async(e: KeyboardEvent) => {
      const managers = bindManagersToSession(this.managers);
      const key = e.key;
      const isSelectionCollapsed = (e.target as HTMLElement).ownerDocument.getSelection()?.isCollapsed ?? true;
      const selection = this.chat?.selection;
      const noModifiers = !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;
      const deleteSelectedBtn = (key === 'Delete' || key === 'Backspace') &&
        noModifiers &&
        selection?.isSelecting &&
        !contextMenuController.isOpened() &&
        selection.selectionDeleteBtn;
      if(
        keepsKeyFromComposer(e) ||
        // beside the chat Enter on a button would send its draft, and an arrow in a field open its last message for
        // editing. What is typed there still goes to the composer: a click leaves the focus on a button too
        (Modes.a11y ?
          // the checkbox a message is selected with has no use of its own for the key
          shouldPreserveKeyboardFocus(e) && (!deleteSelectedBtn || e.defaultPrevented) :
          !this.columnEl.contains(e.target as Node) && isKeyOfFocusedControl(e)) ||
        overlayCounter.isOverlayActive ||
        !e.isTrusted
      ) return;

      const target = e.target as HTMLElement;

      // Without the a11y layer, what counted as an input before it: any <input> but a checkbox or a
      // radio. A seek bar (range) that took the focus on a click then keeps its keys, Enter included,
      // instead of handing them to the composer, which would send the draft.
      const targetIsInput = Modes.a11y ? isTargetAnInput(target) : !!target && (
        target.tagName === 'INPUT' && !['checkbox', 'radio'].includes((target as HTMLInputElement).type) ||
        target.tagName === 'TEXTAREA' ||
        target.isContentEditable
      );

      const chat = this.chat;
      if(Modes.a11y && targetIsInput && target !== chat?.input?.messageInput) return;
      // the theme picker stands in for the composer while it is up: no key reaches the draft it hides. Nor while
      // something may stand over the chat: the in-app browser (a Mini App), or what is in full screen
      const composerTakesKeys = () => {
        const fullScreen = getFullScreenElement();
        // Clicking a player button focuses it even with tab stops off. Enter there must never send a draft.
        return !chat?.themeChooser && !isInAppBrowserShown() && !target.closest('.media-video-mini') &&
          !(fullScreen && !fullScreen.contains(chat?.input?.messageInput));
      };

      // Hand keyboard focus to the bubbles scroll container so the browser scrolls it natively.
      // (overflow:auto + outline:none → focus is invisible.)
      const handoffScroll = () => {
        const container = chat?.bubbles?.scrollable?.container;
        if(container && document.activeElement !== container) {
          container.focus({preventScroll: true});
        }
      };

      if(this.isShiftLockShortcut && e.shiftKey) return;
      // the arrows go over an input method's candidates
      if(key.startsWith('Arrow') && isImeKeyEvent(e)) return;

      if((key.startsWith('Arrow') || (e.shiftKey && key === 'Shift')) && !isSelectionCollapsed) {
        return;
      } else if(
        deleteSelectedBtn &&
        // the composer may keep the focus under the selection's plate
        (!targetIsInput || target === chat?.input?.messageInput) &&
        this.isChatColumnShown() &&
        composerTakesKeys()
      ) {
        cancelEvent(e);
        if(!e.repeat && !deleteSelectedBtn.hasAttribute('disabled')) {
          simulateClickEvent(deleteSelectedBtn);
        }
        return;
      } else if(
        (key === 'PageUp' || key === 'PageDown') &&
        !targetIsInput &&
        noModifiers
      ) {
        handoffScroll();
        return;
      } else if(e.shiftKey && (key === 'ArrowUp' || key === 'ArrowDown')) {
        // selects the text being typed, with any other modifier too
        return;
      } else if(e.altKey && (key === 'ArrowUp' || key === 'ArrowDown')) {
        cancelEvent(e);
        // * held down, they would ask about the recording again and again
        if(e.repeat && chat?.input?.recording) return;
        managers.dialogsStorage.getNextDialog(
          this.chat.peerId,
          key === 'ArrowDown',
          appDialogsManager.filterId,
          appDialogsManager.xd?.getShownPeerIds()
        ).then((dialog) => {
          if(dialog) {
            this.leaveRecording(() => this.setPeer({peerId: dialog.peerId}));
          }
        });
        return;
      } else if((key === 'ArrowUp' || key === 'ArrowDown') && composerTakesKeys() && this.chat?.type !== ChatType.Scheduled && this.chat?.type !== ChatType.Welcome) {
        if(chat?.input && !chat.input.canTypePlain()) {
          handoffScroll();
          return;
        }

        // on a Mac Cmd with an arrow moves the caret to the text's edge: it replies from an empty field only, as in tdesktop
        const forReply = e.metaKey || e.ctrlKey;
        const acceptsShortcut = () => !appDialogsManager.contextMenu?.hasAddToFolderOpen() &&
          !appDialogsManager.selection.hasAddToFolderOpen() &&
          chat?.input && !chat.input.editMsgId && (forReply ? !IS_APPLE || chat.input.isInputEmpty() : (!chat.selection?.isSelecting && !chat.input.recordingOrDictating && chat.input.isInputEmpty()));
        if(acceptsShortcut()) {
          const turn = chat.input.getDictationTurn();
          const doc = chat.input.messageInput.ownerDocument;
          const focused = doc.activeElement;
          const sameInput = !forReply && chat.input.captureMessageInputContext();
          const up = key === 'ArrowUp';
          const {replyToMsgId} = this.chat.input;
          const {peerId, threadId, monoforumThreadId} = this.chat;
          if((!forReply && !up) || (forReply && !up && !replyToMsgId)) {
            return;
          }

          cancelEvent(e);
          const middleware = this.chat.bubbles.getMiddleware();
          if(forReply && !(await chat.canSend())) {
            return;
          }

          if(!middleware()) {
            return;
          }

          managers.appMessagesManager.getFirstMessageToEdit({
            peerId,
            threadId,
            monoforumThreadId,
            forReply,
            mid: forReply ? replyToMsgId : undefined,
            up
          }).then(async(message) => {
            if(chat !== this.chat || !middleware()) {
              return;
            }

            if(!message) {
              if(forReply && chat.input.replyToMsgId === replyToMsgId) {
                chat.input.onHelperCancel();
              }

              return;
            }

            if(forReply) {
              const bubble = chat.bubbles.getBubble(message.peerId ?? peerId, message.mid);
              await chat.input.initMessageReply(chat.input.getChatInputReplyToFromMessage(message));
              if(bubble) {
                chat.bubbles.scrollToBubble(bubble, 'center');
                chat.bubbles.highlightBubble(bubble);
              } else {
                chat.setMessageId({
                  lastMsgId: message.mid,
                  lastMsgPeerId: message.peerId
                });
              }
            } else if(
              sameInput && sameInput() && acceptsShortcut() && composerTakesKeys() && chat.input.canSendPlain() &&
              !overlayCounter.isOverlayActive && chat.input.messageInput.ownerDocument === doc &&
              doc.hasFocus() && doc.activeElement === focused && doc.getSelection()?.isCollapsed &&
              !chat.input.isDictationNewerThan(turn) && chat.input.replyToMsgId === replyToMsgId &&
              message.mid !== undefined
            ) {
              chat.input.initMessageEditing(message.mid);
            }
          });
        }

        return;
      } else if(key === 'ArrowDown') {
        return;
      }

      if(
        chat?.input?.messageInput &&
        target !== chat.input.messageInput &&
        !targetIsInput &&
        !IS_TOUCH_SUPPORTED &&
        this.isChatColumnShown() &&
        !chat.selection.isSelecting &&
        !chat.input.recording &&
        composerTakesKeys() &&
        !chat.input.isFieldReplaced &&
        chat.input.messageInput.isContentEditable
      ) {
        chat.input.passEventToInput(e);
      }
    };

    bindActiveWindowListener((w) => w.document.body, 'keydown', onKeyDown);
  }

  private attachCopyListener() {
    // Follow the active app window: if it never rebinds in Document PiP, no-forwards text becomes copyable out of PiP (SECURITY).
    bindActiveWindowListener((w) => w.document, 'copy', (e) => {
      let peerId: PeerId | undefined;
      const nodes = getSelectedNodes();
      const foundRestrictedNode = nodes.some((node) => {
        let element: HTMLElement | null = node as HTMLElement;
        if(node.nodeType !== node.ELEMENT_NODE) {
          element = node.parentElement;
        }

        // a widget's text sits in its shadow root (one it lets be selected): the bubble is around the root's host
        for(let root = element?.getRootNode(); root instanceof ShadowRoot; root = element?.getRootNode()) {
          element = root.host as HTMLElement;
        }

        const restricted = findUpClassName(element, 'no-forwards');
        if(!restricted) {
          return false;
        }

        const bubble = findUpClassName(element, 'bubble') || (restricted.dataset.peerId ? restricted : undefined);
        if(!bubble) {
          return false;
        }

        const rawPeerId = bubble.dataset.peerId || restricted.dataset.peerId;
        if(rawPeerId) {
          peerId = rawPeerId.toPeerId();
        }
        return true;
      });

      // A selection can cross a protected post between two unprotected endpoints. Ignore cards hidden behind a
      // chat.
      let passesRestricted = false;
      if(!foundRestrictedNode) {
        const doc = e.currentTarget as Document;
        const selection = doc.getSelection();
        if(selection?.rangeCount) {
          const protectedPosts = Array.from(doc.querySelectorAll<HTMLElement>('.no-forwards[data-news-key][data-peer-id]'));
          const view = doc.defaultView;
          const isShown = (element: HTMLElement) => (view ? view.getComputedStyle(element) : getComputedStyle(element)).visibility !== 'hidden';
          for(let i = 0; i < selection.rangeCount && !passesRestricted; ++i) {
            const range = selection.getRangeAt(i);
            const post = protectedPosts.find((element) => range.intersectsNode(element) && isShown(element));
            if(post?.dataset.peerId) {
              peerId = post.dataset.peerId.toPeerId();
              passesRestricted = true;
            }
          }
        }
      }

      if(foundRestrictedNode || passesRestricted) {
        e.preventDefault();
        if(peerId !== undefined) {
          toastCopyRestricted(peerId);
        }
      }
    });
  }

  public openUrl(url: string, newWindowIfNoClick?: boolean) {
    const {url: wrappedUrl, onclick} = wrapUrl(url);
    if(!onclick) {
      if(newWindowIfNoClick) {
        safeWindowOpen(wrappedUrl);
      }

      return;
    }

    const a = document.createElement('a');
    a.href = wrappedUrl;
    return (window as any)[onclick](a);
  }

  /** The link the app was opened with from outside (`#?tgaddr=`) */
  private openLaunchUrl(url: string) {
    const oauthUrl = getOAuthUrl(url);
    if(oauthUrl) {
      this.handleUrlAuth({url: oauthUrl, isLaunchUrl: true});
    } else {
      this.openUrl(url);
    }
  }

  private onHashChange = (hash: string, saveState?: boolean) => {
    if(apiManagerProxy.isLocked()) {
      this.hashWhileLocked = hash;
      return;
    }

    try {
      this.onHashChangeUnsafe(hash, saveState);
    } catch(err) {
      this.log.error('hash change error', err);
    }
  };

  private onHashChangeUnsafe = (hash: string, saveState?: boolean) => {
    if(!saveState) {
      if(!USE_NAVIGATION_API) {
        appNavigationController.replaceState();
      }
    }

    const splitted = hash.split('?');
    const params = parseUriParams(hash, splitted);
    this.log('hashchange', hash, splitted[0], params);
    if(!hash) {
      return;
    }

    if(params.tgaddr) {
      appNavigationController.replaceState();
      this.openLaunchUrl(params.tgaddr);
      return;
    }

    switch(splitted[0]) {
      default:
      case '#/im': {
        // Only a username or a peer id is a route. Any other bare fragment (an
        // in-page anchor such as the skip link's #column-center) would otherwise
        // open a NaN peer.
        const p = getChatRoutePeer(splitted[0], params.p);
        if(!p) {
          break;
        }

        const postId = params.post !== undefined ? +params.post : undefined;
        const messageId = postId || (params.message !== undefined ? +params.message : undefined);
        const threadId = params.thread !== undefined ? +params.thread : undefined;
        const commentId = params.comment !== undefined ? +params.comment : undefined;

        switch(p[0]) {
          case '@': {
            this.openUsername({
              userName: p,
              lastMsgId: messageId,
              threadId,
              commentId
            });
            break;
          }

          default: {
            const peerId = postId ? p.toPeerId(true) : p.toPeerId();
            if(params.story !== undefined) {
              // story_id opens that exact story instead of the peer's whole ring
              this.openStoriesForPeer(peerId, params.story_id !== undefined ? +params.story_id : undefined);
              break;
            }

            if(params.community !== undefined && !peerId.isUser()) {
              this.managers.appCommunitiesManager
              .getJoinedCommunities()
              .then((communities) => {
                const community = communities.find(({id}) => {
                  return id.toPeerId(true) === peerId;
                });
                this.op({
                  peer: community,
                  lastMsgId: messageId,
                  threadId,
                  commentId,
                  call: params.call
                });
              })
              .catch((error) => {
                this.log.error('open community route error', error);
              });
              break;
            }

            const cachedCommunity = !peerId.isUser() ?
              apiManagerProxy.getChat(peerId.toChatId()) :
              undefined;
            const peerPromise = cachedCommunity ?
              Promise.resolve(cachedCommunity) :
              Promise.all([
                this.managers.appPeersManager.getPeer(peerId),
                !peerId.isUser() ?
                  this.managers.appChatsManager.getChat(
                    peerId.toChatId()
                  ) :
                  undefined
              ]).then(([peer, community]) => community || peer);
            peerPromise.then((peer) => {
              this.op({
                peer,
                lastMsgId: messageId,
                threadId,
                commentId,
                call: params.call
              });
            });
            break;
          }
        }
      }
    }
  };

  public onSponsoredBoxClick = (message: Message.message, media?: boolean) => {
    const sponsoredMessage = message.sponsoredMessage;
    if(!sponsoredMessage) return;
    this.onSponsoredMessageClick(sponsoredMessage, media);
  };

  public onSponsoredMessageClick = (message: SponsoredMessage, media?: boolean) => {
    this.managers.appMessagesManager.clickSponsoredMessage(message.random_id, media);
    const wrapped = wrapUrl(message.url);

    if(wrapped.onclick) {
      this.chat.appImManager.openUrl(message.url);
    } else {
      safeWindowOpen(wrapped.url);
    }
  }

  /** `isStillWanted` is asked once the place is found, which may take requests: by then the person may have gone elsewhere */
  public async open(options: Omit<Parameters<AppImManager['op']>[0], 'peer'> & {peerId: PeerId}, isStillWanted?: () => boolean) {
    const community = !options.peerId.isUser() ?
      apiManagerProxy.getChat(options.peerId.toChatId()) :
      undefined;
    return this.op({
      ...options,
      peer: community ||
        apiManagerProxy.getPeer(options.peerId) ||
        await this.managers.appPeersManager.getPeer(options.peerId)
    }, isStillWanted);
  }

  public async op(options: {
    peer?: User.user | MTChat
  } & Omit<ChatSetPeerOptions, 'peerId'>, isStillWanted?: () => boolean) {
    const managers = bindManagersToSession(this.managers);
    if(!options.peer) {
      return;
    }
    const {peer} = options;
    if(peer._ === 'community') {
      const {CommunityForumTab} = await import(
        '@components/forumTab/communityForumTab'
      );
      // a community of the account it was asked on: not opened once the tab is on another
      if(isSessionLeaving(getManagersSession(managers))) return;
      return appDialogsManager.toggleForumTabByPeerId(
        peer.id.toPeerId(true),
        true,
        false,
        CommunityForumTab
      );
    }

    const isUser = peer._ === 'user';
    const isChannel = peer._ === 'channel';
    let peerId = peer.id.toPeerId(!isUser);

    const keys: Extract<keyof typeof options, 'commentId' | 'lastMsgId' | 'threadId'>[] = [
      'commentId',
      'lastMsgId',
      'threadId'
    ];

    const channelId = isChannel ? (peer as MTChat.channel).id : undefined;
    const isForum = !!(peer as MTChat.channel).pFlags.forum;
    const isBotforum = !!(isUser && (peer as User.user).pFlags.bot_forum_view);

    await Promise.all(keys.map(async(key) => {
      options[key] &&= await managers.appMessagesIdsManager.generateMessageId(options[key], channelId);
    }));

    const migratedTo = (peer as MTChat.chat).migrated_to;
    if(migratedTo) {
      const channelId = (migratedTo as InputChannel.inputChannel).channel_id;
      options.peer = await managers.appChatsManager.getChat(channelId);
      peerId = migrateChatTarget(options, peerId, channelId.toPeerId(true));
    }

    let {commentId, threadId, lastMsgId} = options;

    if(!commentId && !threadId && !lastMsgId && isForum) {
      appDialogsManager.toggleForumTabByPeerId(peerId, true, true);
      return;
    }

    if(isBotforum && this.chat.peerId !== peerId) {
      appDialogsManager.toggleForumTabByPeerId(peerId, true);
    }

    if(lastMsgId && !threadId) {
      if(isForum) {
        const message = await managers.appMessagesManager.reloadMessage(peerId, lastMsgId);
        threadId = options.threadId = message ? getMessageThreadId(message, {isForum}) : lastMsgId;
        // A topic link leaves the reading position to the chat, as in Desktop.
        if(!message || (!commentId && threadId === lastMsgId)) {
          lastMsgId = options.lastMsgId = undefined;
        }
      } else if(isBotforum) {
        const topic = await managers.dialogsStorage.getForumTopicById(peerId, lastMsgId);
        if(topic) {
          threadId = options.threadId = lastMsgId;
          lastMsgId = options.lastMsgId = undefined;
        }
      }
    }

    if(options.call) {
      await callsController.ringRequestedCall(options.call);
    }

    // a comment wins over a thread, as in tdesktop: `?comment=` names the post's own thread
    if(commentId && lastMsgId) {
      return this.openComment({
        peerId,
        msgId: lastMsgId,
        commentId,
        wholeAlbum: options.wholeAlbum
      });
    } else if(threadId) {
      return this.openThread({
        ...(options as any as Parameters<AppImManager['openThread']>[0]),
        peerId
      }, isStillWanted);
    }

    if(isStillWanted && !isStillWanted()) return;
    return this.setInnerPeer({
      ...options,
      peerId
    });
  }

  public openPremiumBot() {
    return this.managers.apiManager.getAppConfig().then((appConfig) => {
      if(!appConfig.premium_bot_username) {
        return;
      }

      return this.openUsername({userName: appConfig.premium_bot_username});
    });
  }

  public async openUsername(options: {
    userName: string
  } & Omit<ChatSetPeerOptions, 'peerId'>) {
    const {userName} = options;
    const peer = await internalLinkProcessor.resolveLinkUsername(userName, bindManagersToSession(this.managers));
    return peer && this.op({
      peer,
      ...options
    });
  }

  public async openThread(options: {
    peerId: PeerId,
    lastMsgId?: number,
    threadId: number
  } & Pick<ChatSetPeerOptions, 'stack' | 'wholeAlbum'>, isStillWanted?: () => boolean) {
    const managers = bindManagersToSession(this.managers);
    // * a chat picked while the thread is on its way stays: a reload opens the one in the address too
    const isAskedFor = this.askForPeer();
    if(await managers.appChatsManager.isForum(options.peerId.toChatId()) || await managers.appPeersManager.isBotforum(options.peerId)) {
      await managers.dialogsStorage.getForumTopicOrReload(options.peerId, options.threadId);
      if(!isAskedFor() || isStillWanted && !isStillWanted()) return;
      return this.setInnerPeer(options);
    }

    return managers.appMessagesManager.reloadMessage(options.peerId, options.threadId).then(async(message) => {
      if(!isAskedFor() || isStillWanted && !isStillWanted()) return;
      if(!message) {
        options.lastMsgId = undefined;
      }

      return this.setInnerPeer({
        ...options,
        type: ChatType.Discussion
      });
    });
  }

  public async openComment(options: {
    peerId: PeerId,
    msgId: number,
    commentId: number
  } & Pick<ChatSetPeerOptions, 'wholeAlbum'>) {
    const managers = bindManagersToSession(this.managers);
    // A comments link names the channel but opens its discussion.
    const fromNews = getPendingNewsLink(this.nextFromNews, options.peerId);
    let message: Awaited<ReturnType<typeof managers.appMessagesManager.getDiscussionMessage>>;
    try {
      message = await managers.appMessagesManager.getDiscussionMessage(options.peerId, options.msgId);
    } catch(err) {
      if(isSessionLeaving(getManagersSession(managers))) return;
      // tdesktop's showRepliesForMessage says why the comments did not open
      const type = (err as ApiError)?.type;
      if(type === 'CHANNEL_PRIVATE' || type === 'USER_BANNED_IN_CHANNEL') {
        toastNew({langPackKey: 'Community.GroupNotAccessible'});
      } else if(type === 'MSG_ID_INVALID') {
        toastNew({langPackKey: 'MessageNotFound'});
      }
      return;
    }

    if(isSessionLeaving(getManagersSession(managers))) return;
    if(!message || message.peerId === undefined || message.mid === undefined) {
      toastNew({langPackKey: 'MessageNotFound'});
      return;
    }

    if(fromNews && this.nextFromNews === fromNews) {
      this.nextFromNews = {target: {chatId: message.peerId.toChatId()}, until: fromNews.until};
    }

    return this.openThread({
      peerId: message.peerId,
      lastMsgId: options.commentId,
      threadId: message.mid,
      wholeAlbum: options.wholeAlbum
    });
  }

  public callUser(userId: UserId, type: CallType): Promise<void> {
    preloadCallAssets();
    // the account the call is placed from: the tab can switch to another while this waits its turn
    const account = captureCallAccount(this.managers);
    return this.callTransitions.run(async() => {
      const call = callsController.getCallByUserId(userId, account.accountNumber);
      if(call) {
        showOngoingCall(call);
        return;
      }

      const userFull = await account.managers.appProfileManager.getProfile(userId);
      if(userFull.pFlags.phone_calls_private) {
        // This informational modal is not part of the call switch: kept detached so the global transition reservation is
        // released at once, but observing both title loading and popup cancellation.
        void (async() => {
          try {
            const element = await wrapPeerTitle({peerId: userId.toPeerId()});
            try {
              await confirmationPopup({
                descriptionLangKey: 'Call.PrivacyErrorMessage',
                descriptionLangArgs: [element],
                button: {
                  langKey: 'OK',
                  isCancel: true
                }
              });
            } catch{
            }
          } catch(err) {
            this.log.error('opening call privacy notice failed', err);
            toastNew({langPackKey: 'Error.AnError'});
          }
        })();

        return;
      }

      await this.discardCurrentCall(userId.toPeerId(), 'Call');

      await callsController.startCallInternal(userId, type === 'video', account);
    });
  }

  private async discardCurrentCall(...args: Parameters<AppImManager['confirmLeavingCurrentCall']>): Promise<void> {
    const leave = await this.confirmLeavingCurrentCall(...args);
    await leave?.();
  }

  /** Resolves to what leaves the current call, or to nothing when there is none; rejects with CallSwitchCancelledError when declined */
  private confirmLeavingCurrentCall(toPeerId: PeerId, toType: 'Live' | 'Voice' | 'Call' | 'Conference', ignoreGroupCall?: GroupCallInstance, ignoreCall?: CallInstance, ignoreLive?: RtmpCallInstance): Promise<(() => Promise<void>) | undefined> {
    // * an incoming call may be of an account the tab does not show
    const toAccountNumber = ignoreCall?.accountNumber;
    if(groupCallsController.groupCall && groupCallsController.groupCall !== ignoreGroupCall) return this.confirmLeavingGroupCall(toPeerId, toType, toAccountNumber);
    else if(callsController.currentCall && callsController.currentCall !== ignoreCall) return this.confirmLeavingCall(toPeerId, toType, toAccountNumber);
    else if(rtmpCallsController.currentCall && rtmpCallsController.currentCall !== ignoreLive) return this.confirmLeavingLive(toPeerId, toType, toAccountNumber);
    else return Promise.resolve(undefined);
  }

  private async discardAnyCallConfirmation(currentCall: {accountNumber: ActiveAccountNumber}, fromPeerId: PeerId, toPeerId: PeerId, fromType: Parameters<AppImManager['discardCurrentCall']>[1], toType: Parameters<AppImManager['discardCurrentCall']>[1], toAccountNumber?: ActiveAccountNumber) {
    const [title1, title2] = await Promise.all([
      fromType === 'Conference' ? '' : wrapPeerTitle({peerId: fromPeerId, accountNumber: currentCall.accountNumber}),
      toType === 'Conference' ? '' : wrapPeerTitle({peerId: toPeerId, accountNumber: toAccountNumber})
    ]);
    const destination = toType === 'Live' ? 'JoinLive' : `To${toType}` as const;
    const change = `${fromType}.${destination}` as const;

    try {
      await confirmationPopup({
        titleLangKey: `Call.Confirm.Discard.${fromType}.Header`,
        // `Call.ToCall` in the server's pack speaks of a video chat
        descriptionLangKey: change === 'Call.ToCall' ? 'Call.Confirm.Discard.Call.NewCall.Text' : `Call.Confirm.Discard.${change}.Text`,
        descriptionLangArgs: [title1, title2],
        button: {
          langKey: 'OK'
        }
      });
    } catch{
      // confirmationPopup rejects when the user cancels/closes it. Give that
      // expected outcome its own identity so a later hangUp/leave rejection
      // is not mistaken for cancellation by the conference entry points.
      throw new CallSwitchCancelledError();
    }
  }

  private handleConferenceSwitchError(context: string, err: unknown): boolean {
    if(err instanceof CallSwitchCancelledError) return true;
    this.log.error(context, err);
    toastNew({langPackKey: 'Error.AnError'});
    return false;
  }

  private async confirmLeavingGroupCall(toPeerId: PeerId, toType: Parameters<AppImManager['discardCurrentCall']>[1], toAccountNumber?: ActiveAccountNumber) {
    const currentCall = groupCallsController.groupCall;
    if(!currentCall) {
      return;
    }

    // A GroupCallInstance carrying an e2e worker is a TdE2E conference — it has
    // no backing chat (chatId is NULL_PEER_ID), so render it as `Conference`
    // (its strings omit the peer) instead of an empty `video chat in ""`.
    // Legacy SFU voice chats keep `Voice`.
    const fromType = currentCall.e2e ? 'Conference' : 'Voice';
    await this.discardAnyCallConfirmation(currentCall, currentCall.chatId.toPeerId(true), toPeerId, fromType, toType, toAccountNumber);

    return async() => {
      if(groupCallsController.groupCall === currentCall) {
        await currentCall.hangUp();
      }
    };
  }

  private async confirmLeavingCall(toPeerId: PeerId, toType: Parameters<AppImManager['discardCurrentCall']>[1], toAccountNumber?: ActiveAccountNumber) {
    const currentCall = callsController.currentCall;
    if(!currentCall) {
      return;
    }

    await this.discardAnyCallConfirmation(currentCall, currentCall.interlocutorUserId.toPeerId(false), toPeerId, 'Call', toType, toAccountNumber);

    return async() => {
      if(!currentCall.isClosing) {
        await currentCall.hangUp(getHangUpReason(currentCall));
      }
    };
  }

  private async confirmLeavingLive(toPeerId: PeerId, toType: Parameters<AppImManager['discardCurrentCall']>[1], toAccountNumber?: ActiveAccountNumber) {
    const currentCall = rtmpCallsController.currentCall;
    if(!currentCall) {
      return;
    }

    await this.discardAnyCallConfirmation(currentCall, currentCall.chatId.toPeerId(true), toPeerId, 'Live', toType, toAccountNumber);

    return async() => {
      if(rtmpCallsController.currentCall === currentCall) {
        await rtmpCallsController.leaveCall();
      }
    };
  }

  /** Who to be is asked before the current call is left: dismissing the question leaves it be, and gives `undefined` */
  private async chooseJoinAsAndLeaveCurrentCall(options: Parameters<typeof chooseGroupCallJoinAs>[0]) {
    const joinAs = await chooseGroupCallJoinAs(options);
    if(joinAs !== undefined) {
      await this.discardCurrentCall(options.peerId, 'Voice');
    }

    return joinAs;
  }

  public joinGroupCall(peerId: PeerId, groupCallId?: GroupCallId): Promise<void> {
    preloadCallAssets();
    // the account the call is joined on: the tab can switch to another while this waits its turn
    const account = captureCallAccount(this.managers);
    const {managers} = account;
    return this.callTransitions.run(async() => {
      const chatId = peerId.toChatId();
      if(showCurrentCallOfChat(chatId, account)) {
        return;
      }

      const hasRights = await managers.appChatsManager.hasRights(chatId, 'manage_call');
      if(groupCallId) {
        const groupCall = await managers.appGroupCallsManager.getGroupCallFull(groupCallId);
        if(groupCall._ === 'groupCallDiscarded') {
          if(!hasRights) {
            toastNew({
              langPackKey: 'VoiceChat.Chat.Ended'
            });

            return;
          }

          await confirmationPopup({
            descriptionLangKey: 'VoiceChat.Chat.StartNew',
            button: {
              langKey: 'VoiceChat.Chat.StartNew.OK'
            }
          });
        }
      }

      // the chat as it is now: none when it has neither a call to join nor the right to start one
      const getTargetChatFull = async() => {
        const chatFull = await managers.appProfileManager.getChatFull(chatId);
        return chatFull._ === 'communityFull' || (!chatFull.call && !hasRights) ? undefined : chatFull;
      };

      let chatFull = await getTargetChatFull();
      if(!chatFull) {
        return;
      }

      const joinAs = await this.chooseJoinAsAndLeaveCurrentCall({account, peerId, hasCall: !!chatFull.call});
      if(joinAs === undefined) {
        return;
      }

      // The call may have ended or been replaced while the join questions were open.
      chatFull = await getTargetChatFull();
      if(!chatFull) {
        return;
      }

      const call: MyGroupCall = (chatFull.call as InputGroupCall.inputGroupCall) ||
        await managers.appGroupCallsManager.createGroupCall(chatId);
      await groupCallsController.joinGroupCall(chatId, call.id, true, false, undefined, account, joinAs);
    });
  }

  /** The conference-call counterpart of `joinGroupCall` and the single policy entry point: it owns the support gate, the leave-current-call confirmation, the same-call short-circuit and the dead-link error UX, so the link/anchor sites stay dumb */
  public async joinConference(input: InputGroupCall, options: JoinConferenceOptions = {}): Promise<void> {
    preloadCallAssets();
    // the account it is joined on: the tab can switch to another while this waits its turn
    const account = options.account ?? captureCallAccount(this.managers);
    const isOver = await this.callTransitions.run(() => this.joinConferenceInternal(input, {...options, account}));
    // out of the queue, where an incoming call to answer would wait for the people to be picked
    if(isOver && options.peerIds) await this.offerNewConference(account, options.peerIds);
  }

  /** `invite` seeds it with people the way tdesktop's `startOrJoinConferenceCall({.invite})` does: the call is created first and each person is then called into it, one server verdict per person. `confirm` is what the New Call screen turns off: picking people there IS the confirmation */
  public createConference(options?: CreateConferenceOptions): Promise<void> {
    preloadCallAssets();
    // the account it is started on: the tab can switch to another while this waits its turn
    const account = captureCallAccount(this.managers);
    return this.callTransitions.run(() => this.createConferenceInternal(account, options));
  }

  private async createConferenceInternal(account: CallAccount, options: CreateConferenceOptions = {}): Promise<void> {
    if(!IS_GROUP_CALL_SUPPORTED || !IS_CONFERENCE_CALL_SUPPORTED) {
      toastNew({langPackKey: 'ConferenceCall.Unsupported'});
      return;
    }
    if(groupCallsController.groupCall || callsController.currentCall || rtmpCallsController.currentCall) {
      try {
        await this.discardCurrentCall(NULL_PEER_ID, 'Conference');
      } catch(err) {
        if(!this.handleConferenceSwitchError('createConference: failed to leave current call', err)) {
          throw err;
        }
        return;
      }
    } else if(options.confirm !== false) {
      try {
        await confirmationPopup({
          titleLangKey: 'ConferenceCall.Create.Title',
          descriptionLangKey: 'ConferenceCall.Create.Text',
          button: {langKey: 'ConferenceCall.Create.Button'}
        });
      } catch(err) {
        return;
      }
    }

    try {
      await groupCallsController.startConference({
        selfUserId: BigInt(account.myId),
        muted: true,
        joinVideo: false,
        account
      });
    } catch(err) {
      this.log.error('createConference failed', err);
      toastNew({langPackKey: 'Error.AnError'});
      throw err;
    }

    const invite = options.invite;
    if(!invite?.length) {
      return;
    }

    // The call is live at this point, so a failed invite is not a failed
    // creation — it is reported in the batch toast and the call stays up.
    const {inviteConferenceParticipants, showConferenceInviteResultToast} =
      await import('@components/groupCall/inviteParticipants');
    const result = await inviteConferenceParticipants(
      invite.map(({peerId}) => peerId),
      {video: (peerId) => !!invite.find((request) => request.peerId === peerId)?.video}
    );
    await showConferenceInviteResultToast(result);
  }

  private async offerNewConference(account: CallAccount, againPeerIds: PeerId[]) {
    // * the second press of a double one
    if(this.isOfferingConference) return;
    this.isOfferingConference = true;
    const peerIds = await pickConferenceInvitees({
      managers: account.managers,
      accountNumber: account.accountNumber,
      excludePeerIds: [account.myId],
      occupiedSlots: 1,
      againPeerIds
    }).finally(() => {
      this.isOfferingConference = false;
    });
    if(peerIds) {
      const invite = peerIds.map((peerId) => ({peerId}));
      await this.callTransitions.run(() => this.createConferenceInternal(account, {invite, confirm: false}));
    }
  }

  /** @returns whether the call turned out to be over */
  private async joinConferenceInternal(input: InputGroupCall, options?: JoinConferenceOptions): Promise<boolean | void> {
    if(!IS_GROUP_CALL_SUPPORTED) {
      toastNew({langPackKey: 'ConferenceCall.Unsupported'});
      return;
    }
    // Per-frame E2E requires RTCRtpScriptTransform. Unsupported browsers must
    // explain the capability gap instead of treating a valid invite as dead.
    if(!IS_CONFERENCE_CALL_SUPPORTED) {
      toastNew({langPackKey: 'ConferenceCall.Unsupported'});
      return;
    }

    const account = options?.account ?? captureCallAccount(this.managers);
    let canonicalInput = input as InputGroupCall;
    // Who is already in the call — the join confirmation names them, so the
    // resolve that has to happen anyway brings them along.
    let participantPeerIds: PeerId[] = [];
    let participantsCount = 0;
    let isOver = false;
    if(input._ !== 'inputGroupCall') {
      try {
        const preview = await account.managers.appGroupCallsManager.resolveConferenceCallPreview(input);
        const resolved = preview.call;
        if(resolved._ === 'groupCallDiscarded') {
          isOver = true;
        } else {
          canonicalInput = groupCallToInput(resolved);
          participantPeerIds = preview.participantPeerIds;
          participantsCount = resolved.participants_count;
        }
      } catch(err) {
        this.log.error('resolveConferenceCall failed', err);
        isOver = isConferenceInviteInvalidError(err);
        if(!isOver) {
          toastNew({langPackKey: getConferenceInviteErrorLangKey(err)});
          return;
        }
      }
    }

    if(isOver) {
      if(!options?.peerIds) toastNew({langPackKey: 'InviteExpired'});
      return true;
    }

    // Don't rejoin a call we're already in: the Join affordances (pinned bar, web-page preview, invite service message)
    // stay visible in the call, and a second click would tear down the live GroupCallInstance and re-run the join.
    // Slug/invite references were resolved above, so this is based on the canonical server id. The call is the same only
    // on the same account: in it on one account, joined from another, it is a call to leave first (tdesktop's PeerData of
    // each session is a different peer of the same chat).
    const currentCall = groupCallsController.groupCall;
    const currentCallInput = currentCall?.toInputGroupCall();
    if(currentCall && currentCall.state !== GROUP_CALL_STATE.CLOSED &&
      currentCall.accountNumber === account.accountNumber &&
      canonicalInput._ === 'inputGroupCall' && currentCallInput &&
      sameInputGroupCall(canonicalInput, currentCallInput)) {
      showOngoingCall(currentCall);
      return;
    }

    // * nobody is left in it: a new one, as on Android. After the check above: the server may have dropped us from a call that is reconnecting here
    if(options?.peerIds && !participantsCount && !participantPeerIds.length) {
      return true;
    }

    const {conference_call_size_limit: sizeLimit} = await account.managers.apiManager.getAppConfig();
    if(!getConferenceFreeSlots(sizeLimit, participantsCount)) {
      toastNew({langPackKey: 'ConferenceCall.Full'});
      return;
    }

    // Joining a DIFFERENT call: leave whatever we're in first (1-on-1, live stream, legacy voice chat, another conference)
    // behind the standard "leave current call?" confirmation, as `joinGroupCall` / `joinLiveStream` do. Conferences have
    // no backing peer (NULL_PEER_ID), so the `Conference` toType keys the prompt off the call being left. Confirm BEFORE
    // anything destructive: a call announces your presence to everyone in it the moment you arrive, and this must precede
    // discardCurrentCall, which hangs up the current call, so asking afterwards would leave a cancelling user in no call
    // at all. Cancelling rejects, which is a no-op here.
    if(groupCallsController.groupCall || callsController.currentCall || rtmpCallsController.currentCall) {
      try {
        await this.discardCurrentCall(NULL_PEER_ID, 'Conference');
      } catch(err) {
        if(!this.handleConferenceSwitchError('joinConference: failed to leave current call', err)) {
          throw err;
        }
        return;
      }
    } else if(!options?.confirmed) {
      // Accepting a ringing invitation already IS the answer to this prompt —
      // tdesktop joins straight from `Call::acceptConferenceInvite`
      // (calls_call.cpp:435) with no box in between.
      try {
        await showConferenceJoinPopup({
          inviterPeerId: options?.inviterPeerId,
          participantPeerIds,
          participantsCount
        });
      } catch(err) {
        return;
      }
    }

    try {
      await groupCallsController.joinConference({
        // Preserve the link/message as the actual authorization through chain fetch + join: replacing it with id+access_hash
        // would let a link revoked during confirmation still enter the call.
        input,
        expectedCanonicalInput: canonicalInput._ === 'inputGroupCall' ? canonicalInput : undefined,
        selfUserId: BigInt(account.myId),
        muted: true,
        joinVideo: false,
        account
      });
    } catch(err) {
      // Server's "this invite link is dead / call ended" responses match tdesktop's `lng_confcall_link_inactive` UX
      // (window_session_controller.cpp:1052). Transport / chain / unknown failures keep the generic error fallback.
      toastNew({langPackKey: getConferenceInviteErrorLangKey(err)});
      console.error('joinConference failed', err);
      throw err;
    }
  }

  public joinLiveStream(peerId: PeerId): Promise<void> {
    // the account the stream is watched on: the tab can switch to another while this waits its turn
    const account = captureCallAccount(this.managers);
    return this.callTransitions.run(async() => {
      if(showCurrentCallOfChat(peerId.toChatId(), account)) {
        return;
      }

      await this.discardCurrentCall(peerId, 'Live');
      await this.watchLiveStream(peerId, account);
    });
  }

  // `callId`: the stream asked for, when only that one will do (see rtmpCallsController.joinCall)
  private async watchLiveStream(peerId: PeerId, account: CallAccount, callId?: GroupCallId) {
    try {
      await rtmpCallsController.joinCall(peerId.toChatId(), account, callId);
    } catch(err) {
      console.error(err);
      toastNew({
        langPackKey: 'Error.AnError'
      });
      return;
    }

    try {
      await openRtmpCallViewer(peerId);
    } catch(err) {
      this.log.error('opening RTMP viewer failed', err);
      toastNew({langPackKey: 'Error.AnError'});
    }
  }

  /**
   * Only the call running there, the one the link names when it names one, never a new one, and only once the user said
   * so (tdesktop SessionNavigation::joinVoiceChatFromLink → Instance::startOrJoinGroupCall with JoinConfirm::Always).
   * The call the user is in already is only shown; in another call, the one question is whether to leave it
   * (Instance::confirmLeaveCurrent). A live stream is watched and any other call joined, whatever the link called it;
   * `inviteHash`, a speaker invite (?voicechat=<hash>), goes with the join.
   */
  public joinCallFromLink(peerId: PeerId, groupCallId?: GroupCallId, inviteHash?: string): Promise<void> {
    // the account the call is joined on: the tab can switch to another while this waits its turn
    const account = captureCallAccount(this.managers);
    return this.callTransitions.run(async() => {
      const chatId = peerId.toChatId();
      // before the link's own call is looked for: an earlier call of the chat is not running any more
      const currentCall = showCurrentCallOfChat(chatId, account);
      if(currentCall) {
        // its speaker invite is used when an admin keeps us muted there; a stream has no one to speak: tdesktop makes
        // no speaker invite for one
        const {groupCall} = groupCallsController;
        const isSameCall = groupCallId === undefined || String(groupCallId) === String(groupCall?.id);
        if(inviteHash && groupCall && currentCall === groupCall && isSameCall) {
          await groupCallsController.rejoinWithInviteHash(groupCall, inviteHash).catch((err) => {
            this.log.error('rejoin with the invite of a link', err);
          });
        }
        return;
      }

      const call = await account.managers.appGroupCallsManager.getRunningGroupCall(chatId, groupCallId).catch((err): undefined => {
        // a chat that cannot be had is one with no call to join
        this.log.warn('the call of a link', err);
        return undefined;
      });
      if(!call) {
        toastNew({langPackKey: 'VoiceChat.LinkInvalid'});
        return;
      }

      const isLive = !!call.pFlags.rtmp_stream;
      if(!isLive && !IS_GROUP_CALL_SUPPORTED) {
        return;
      }

      // in another call, leaving it is what is asked, and joining this one is then asked no more; every
      // question is the joining account's: the tab goes back to it first
      if(!await showCallAccount(account.accountNumber)) {
        return;
      }

      let leaveCurrentCall: (() => Promise<void>) | undefined;
      try {
        leaveCurrentCall = await this.confirmLeavingCurrentCall(peerId, isLive ? 'Live' : 'Voice');
      } catch(err) {
        if(err instanceof CallSwitchCancelledError) return;
        throw err;
      }

      const confirm = !leaveCurrentCall;
      if(isLive) {
        if(confirm && !(await confirmGroupCallJoin(account, peerId, call.title))) {
          return;
        }

        await leaveCurrentCall?.();
        await this.watchLiveStream(peerId, account, call.id);
        return;
      }

      preloadCallAssets();
      // who to be is asked before the call we are in is left: dismissing the question leaves it be
      const joinAs = await chooseGroupCallJoinAs({account, peerId, hasCall: true, confirm, callTitle: call.title});
      if(joinAs === undefined) {
        return;
      }

      await leaveCurrentCall?.();
      await groupCallsController.joinGroupCall(chatId, call.id, true, false, undefined, account, joinAs, inviteHash);
    });
  }

  public setCurrentBackground(broadcastEvent = false, skipAnimation?: boolean): Promise<void> {
    const theme = themeController.getTheme();
    const themeSettings = themeController.getThemeSettings(theme);

    const slug = (themeSettings?.wallpaper as WallPaper.wallPaper)?.slug;
    // the default pattern comes with the app (the chat background draws it from assets/) and is never in the
    // cache, so there is nothing to look up for it
    if(slug && slug !== DEFAULT_BACKGROUND_SLUG) {
      return Promise.resolve(ChatBackgroundStore.getBackground({
        slug,
        managers: this.managers,
        appDownloadManager
      })).then(() => {
        return this.setBackground(broadcastEvent, skipAnimation);
      }, () => {
        // the wallpaper cannot be had now (the cache, the server): the background is put on as it can be, once - the
        // chat background keeps the one it has when it cannot load its own. Nothing is written to the theme (the
        // settings store's own node: writing to it directly does nothing, and a fall back that called this again
        // looked the same wallpaper up without end), so what was chosen stays and is asked for again next time
        return this.setBackground(true, undefined);
      });
    }

    return this.setBackground(broadcastEvent, skipAnimation);
  }

  public setBackground(broadcastEvent = true, skipAnimation?: boolean): Promise<void> {
    this.log('setBackground', broadcastEvent, skipAnimation);
    const transition = skipAnimation ? 'instant' : 'fade';
    const {chat} = this;
    const promise = chat?.ownsBackground ?
      chat.publishBackground(transition) :
      this.appChatBackground.setBackground({transition});
    return promise.then(() => {
      if(broadcastEvent) {
        rootScope.dispatchEvent('background_change');
      }
    });
  }

  public saveChatPosition(chat: Chat) {
    if(!isConversationChatType(chat.type) || !chat.peerId) {
      return;
    }

    const chatBubbles = chat.bubbles;
    const key = getChatTargetKey(chat);

    const chatPositions = this.chatPositions;
    const pinnedMessages = chat.topbar?.pinnedMessage?.pinnedMessages;
    // Positions are keyed by chat, not tag. Restoring a filtered position in an unfiltered history can open the
    // wrong page. The page does not know the newest message of a thread of a channel's direct messages and would
    // take the restored ones for the end.
    const position = chat.savedReaction || chat.monoforumThreadId ? undefined : chatBubbles.getScrollPosition();

    if(position) {
      position.pinnedMessages = pinnedMessages;
      chatPositions[key] = position;
      this.log('saved chat position:', position);
    } else if(pinnedMessages) {
      // Position itself isn't worth restoring, but the pinned hint is —
      // keep it so the next prepareInitial paints the plate with the
      // real count/index instead of the fullPeer fallback (count=1),
      // which would otherwise animate when the true count resolves.
      chatPositions[key] = {pinnedMessages};
      this.log('saved pinned-only hint:', pinnedMessages);
    } else {
      delete chatPositions[key];
      this.log('deleted chat position');
    }

    this.chatPositions = chatPositions;
  }

  public getChatSavedPosition(chat: Chat): ChatSavedPosition | undefined {
    if(!isConversationChatType(chat.type) || !chat.peerId) {
      return;
    }

    return this.chatPositions[getChatTargetKey(chat)];
  }

  public applyCurrentTheme({
    slug,
    backgroundUrl,
    broadcastEvent,
    noSetTheme,
    skipAnimation
  }: {
    slug?: string,
    backgroundUrl?: string,
    broadcastEvent?: boolean,
    noSetTheme?: boolean,
    skipAnimation?: boolean
  } = {}) {
    if(backgroundUrl && slug) {
      ChatBackgroundStore.setBackgroundUrlToCache({slug, url: backgroundUrl});
    }

    !noSetTheme && themeController.setTheme();

    return this.setCurrentBackground(
      broadcastEvent === undefined ? !!slug : broadcastEvent,
      skipAnimation
    );
  }

  /**
   * The paid messages and stars said to be sent go now, not when their undo runs out: the tab is about to leave them
   * (as Telegram Desktop's Reactions::isQuitPrevent). The stars' sends settle once they are on their way
   */
  public sendPendingPaid() {
    return [
      ...[...PENDING_PAID_MESSAGES].map((batch) => batch.sendNow()),
      ...[...PENDING_PAID_REACTIONS.values()].map(({send}) => send())
    ];
  }

  /** Shortcuts and notifications open a chat past the recording's own guard of presses: asks first, as Desktop and iOS do */
  public leaveRecording(open: () => unknown) {
    if(!this.chat?.input?.recordingController?.preventsClose(open)) return open();
  }

  // leaving the page ends a call, stops what is playing, drops what is recorded, may cut off what `sendPendingPaid` has
  // just sent and, with no other tab to keep the worker, loses a message not sent yet, so the browser asks first - unless
  // the app leaves it itself (a log out, a restart), which is not to be stayed on
  private onBeforeUnload = (e: BeforeUnloadEvent) => {
    const hadPendingPaid = !!this.sendPendingPaid().length;
    if(appNavigationController.leaving) {
      return;
    }

    const media = appMediaPlaybackController.getPlayingMedia();
    if(callsController.wouldUnloadEndCall() || (media && !media.paused) || hadPendingPaid || this.chat?.input?.recording ||
      (apiManagerProxy.getOpenTabsCount() <= 1 && apiManagerProxy.hasUnsentMessages())) {
      e.preventDefault();
      e.returnValue = ''; // * Chrome before 119 asks only when it is set
    }
  };

  private setAnimationLevel = () => {
    applyAnimationLevelClasses(liteMode.getAnimationLevel());
  };

  private setSettings = () => {
    const [appSettings] = useAppSettings();
    const {messagesTextSize} = appSettings;

    this.customEmojiSize = makeMediaSize(messagesTextSize + 4, messagesTextSize + 4);
    document.documentElement.style.setProperty('--messages-text-size', messagesTextSize + 'px');

    const firstTime = !this.customEmojiSize;
    if(!firstTime) {
      const ellipsisElements = document.querySelectorAll<MiddleEllipsisElement>('middle-ellipsis-element');
      ellipsisElements.forEach((element) => {
        element.disconnectedCallback();
        element.dataset.fontSize = '' + messagesTextSize;
        if(element.title) element.textContent = element.title;
        element.connectedCallback();
      });

      const renderers = document.querySelectorAll<CustomEmojiRendererElement>('.chat custom-emoji-renderer-element');
      renderers.forEach((renderer) => {
        renderer.forceRenderAfterSize = true;
      });
    }

    this.setAnimationLevel();

    // Firefox keeps no-backdrop unconditionally — it renders backdrop-filter poorly.
    document.documentElement.classList.toggle('no-backdrop', !liteMode.isAvailable('blur') || IS_FIREFOX);

    this.chatsSelectTabDebounced = debounce(() => {
      // a chat no peer has been opened in yet has neither
      const {topbar, bubbles} = this.chat;
      topbar?.pinnedMessage?.setCorrectIndex(0);

      if(bubbles) this.managers.apiFileManager.setQueueId(bubbles.lazyLoadQueue.queueId);
    }, liteMode.isAvailable('animations') ? 250 : 0, false, true);

    const c: LiteModeKey[] = ['stickers_chat', 'stickers_panel'];
    const changedLoop = animationIntersector.setLoop(appSettings.stickers.loop);
    const changedAutoplay = !!c.filter((key) => animationIntersector.setAutoplay(liteMode.isAvailable(key), key)).length;
    if(changedLoop || changedAutoplay) {
      animationIntersector.checkAnimations2(false);
    }

    I18n.setTimeFormat(appSettings.timeFormat);

    this.toggleChatGradientAnimation(this.chat);
  };

  // не могу использовать тут TransitionSlider, так как мне нужен отрисованный блок рядом
  // (или под текущим чатом) чтобы правильно отрендерить чат (напр. scrollTop)
  private chatsSelectTab(chat: Chat, animate?: boolean) {
    const tab = chat.container;
    if(this.prevTab === tab) {
      return;
    }

    if(animate === false && this.prevTab) {
      disableTransition([tab, this.prevTab].filter(Boolean));
    }

    this.uncoverChat(tab);
    if(this.prevTab) {
      this.prevTab.classList.remove('active');
      this.chatsSelectTabDebounced();

      // for as long as the chats cross: that is over well before the time a fixed pause held, and what waits for it -
      // the first page of a chat opened from the server among it - waits no longer. That time stays the most it holds
      const animated = liteMode.isAvailable('animations') && animate !== false;
      if(animated) {
        let onEnd: (e: TransitionEvent) => void;
        const crossed = new Promise<void>((resolve) => {
          onEnd = (e) => e.target === tab && e.propertyName === 'opacity' && resolve();
          tab.addEventListener('transitionend', onEnd);
          tab.addEventListener('transitioncancel', onEnd);
        });

        dispatchHeavyAnimationEvent(Promise.race([crossed, pause(250 + 150)]).then(() => {
          tab.removeEventListener('transitionend', onEnd);
          tab.removeEventListener('transitioncancel', onEnd);
        }));
      }

      this.coverChatWhenFaded(this.prevTab, animated);

      const prevIdx = whichChild(this.prevTab);
      const idx = whichChild(tab);
      if(idx > prevIdx) {
        const found = appNavigationController.findItemByContext(chat);
        appNavigationController.spliceItems(
          found ? found.index : appNavigationController.getNextIndex(),
          0,
          {
            type: 'chat',
            onPop: (canAnimate) => {
              this.setPeer({}, canAnimate);
              blurActiveElement();
            }
          }
        );
      }
    }

    tab.classList.add('active');
    this.prevTab = tab;
    chat.bubbles?.updateLoadingSkeletonLayout?.();
  }

  /**
   * The chat left under the one opened over it keeps its layout (its scroll is where it was when gone back to), but once
   * faded out nothing of it is styled or drawn (`.chat.is-covered`): its CSS animations (a channel's paid-reaction
   * sparkles) were restyled in every frame the page made. Its own fade has to be over, not the crossing: one turned back
   * midway is cancelled and runs anew
   */
  private coverChatWhenFaded(tab: HTMLElement, animated: boolean) {
    const cover = (): boolean => {
      if(this.chatsCovering.get(tab) !== cover) {
        return true;
      }

      if(animated && getComputedStyle(tab).opacity !== '0') {
        return false;
      }

      this.chatsCovering.delete(tab);
      tab.classList.add('is-covered');
      return true;
    };

    this.chatsCovering.set(tab, cover);
    if(!animated) {
      cover();
      return;
    }

    const onEnd = (e: TransitionEvent) => {
      if(e.target === tab && e.propertyName === 'opacity' && cover()) {
        off();
      }
    };

    // for a fade that ends with no event of it (no transition ran at all): one still running is waited for
    const timeout = window.setTimeout(() => {
      if(cover()) {
        off();
      }
    }, 1000);

    const off = () => {
      clearTimeout(timeout);
      tab.removeEventListener('transitionend', onEnd);
      tab.removeEventListener('transitioncancel', onEnd);
    };

    tab.addEventListener('transitionend', onEnd);
    tab.addEventListener('transitioncancel', onEnd);
  }

  private uncoverChat(tab: HTMLElement) {
    this.chatsCovering.delete(tab);
    tab.classList.remove('is-covered');
  }

  private init() {
    bindActiveWindowListener((w) => w.document, 'paste', this.onDocumentPaste, true);
    this.attachDragAndDropListeners();
    MarkupTooltip.getInstance().handleSelection();
    MarkupTooltip.showDatePickerPopup = showDatePickerPopup;
  }

  private attachDragAndDropListeners() {
    const log = this.log.bindPrefix('dragAndDrop');
    const debug = false;
    const drops: ChatDragAndDrop[] = [];
    const mediaDrops: ChatDragAndDrop[] = [];
    let mounted = false, lastDialogElement: HTMLElement | undefined;

    function clearLastDialogElement() {
      if(!lastDialogElement) {
        return;
      }

      lastDialogElement.classList.remove('is-dragover');
      lastDialogElement = undefined;
    }

    const toggle = async(e: DragEvent, mount: boolean) => {
      if(mount === mounted) {
        return;
      }

      const isFiles = dragEventHasFiles(e);

      const newMediaPopup = getCurrentNewMediaPopup();
      const types: string[] = await getFilesFromEvent(e, true);
      const richMessageEditorExpanded = (
        !newMediaPopup &&
        this.chat.input?.isRichMessageEditorExpanded()
      );
      const richMediaPasteTarget = mount && richMessageEditorExpanded ?
        this.chat.input?.captureRichMediaPasteTarget(e) :
        undefined;
      const canInsertAsRichMedia = !!richMediaPasteTarget;
      if(mount) {
        if(
          !isFiles ||
          richMessageEditorExpanded && !canInsertAsRichMedia ||
          (!(await this.canDrag(canInsertAsRichMedia)) && !newMediaPopup)
        ) {
          mount = false;
        }

        if(mount === mounted) {
          return;
        }
      }

      const rights = await canSendNewMedia({...this.chat.getMessageSendingParams(), onlyVisible: true});

      const _dropsContainer = newMediaPopup ? mediaDropsContainer : dropsContainer;
      const _drops = newMediaPopup ? mediaDrops : drops;

      if(mount && !_drops.length) {
        const force = isFiles && !types.length; // * can't get file items not from 'drop' on Safari

        if(canInsertAsRichMedia && !newMediaPopup) {
          _drops.push(new ChatDragAndDrop(_dropsContainer, {
            icon: 'dragmedia',
            header: 'Chat.DropTitle',
            subtitle: 'Chat.DropQuickDesc',
            onDrop: (event: DragEvent) => {
              toggle(event, false);
              log('drop rich media', event);
              this.onDocumentPaste(event);
            }
          }));
          this.chat.container.append(_dropsContainer);
        } else {
          // a .mov counts as media — it gets converted to mp4 in the send popup
          const [foundMedia, foundDocuments] = partition(types, (t) => MEDIA_MIME_TYPES_SUPPORTED.has(t) || t === 'video/quicktime');
          const [foundPhotos, foundVideos] = partition(foundMedia, (t) => IMAGE_MIME_TYPES_SUPPORTED.has(t));

          if(!rights.send_docs) {
            foundDocuments.length = 0;
          } else {
            foundDocuments.push(...foundMedia);
          }

          if(!rights.send_photos) {
            foundPhotos.forEach((mimeType) => indexOfAndSplice(foundMedia, mimeType));
            foundPhotos.length = 0;
          }

          if(!rights.send_videos) {
            foundVideos.forEach((mimeType) => indexOfAndSplice(foundMedia, mimeType));
            foundVideos.length = 0;
          }

          log('drag files', types, foundMedia, foundDocuments, foundPhotos, foundVideos);

          if(newMediaPopup) {
            newMediaPopup.appendDrops(_dropsContainer);

            const length = (rights.send_docs ? [foundDocuments] : [foundPhotos, foundVideos]).reduce((acc, v) => acc + v.length, 0);
            if(length || force) {
              _drops.push(new ChatDragAndDrop(_dropsContainer, {
                header: 'Preview.Dragging.AddItems',
                headerArgs: [length],
                onDrop: (event: DragEvent) => {
                  toggle(event, false);
                  log('drop', event);
                  this.onDocumentPaste(event, 'document');
                }
              }));
            }
          } else {
            const canDragMediaWhenEditing = canUploadAsWhenEditing({message: this.chat.input?.editMessage, asWhat: 'media'});
            const canDragDocumentWhenEditing = canUploadAsWhenEditing({message: this.chat.input?.editMessage, asWhat: 'document'});

            if(canDragDocumentWhenEditing && (foundDocuments.length || force)) {
              _drops.push(new ChatDragAndDrop(_dropsContainer, {
                icon: 'dragfiles',
                header: 'Chat.DropTitle',
                subtitle: 'Chat.DropAsFilesDesc',
                onDrop: (event: DragEvent) => {
                  toggle(event, false);
                  log('drop', event);
                  this.onDocumentPaste(event, 'document');
                }
              }));
            }

            if(canDragMediaWhenEditing && (foundMedia.length || force)) {
              _drops.push(new ChatDragAndDrop(_dropsContainer, {
                icon: 'dragmedia',
                header: 'Chat.DropTitle',
                subtitle: 'Chat.DropQuickDesc',
                onDrop: (event: DragEvent) => {
                  toggle(event, false);
                  log('drop', event);
                  this.onDocumentPaste(event, 'media');
                }
              }));
            }

            this.chat.container.append(_dropsContainer);
          }
        }
      }

      SetTransition({
        element: _dropsContainer,
        className: 'is-visible',
        forwards: mount,
        duration: 200,
        onTransitionEnd: () => {
          if(!mount) {
            _drops.forEach((drop) => {
              drop.destroy();
            });

            _drops.length = 0;
          }
        }
      });

      if(mount) {
        _drops.forEach((drop) => {
          drop.setPath();
        });
      } else {
        counter = 0;
        clearTimeout(dragTimeout);
        clearLastDialogElement();
      }

      getOverlayRoot().classList.toggle('is-dragging', mount);
      mounted = mount;
    };

    let counter = 0;
    let dragTimeout: number;
    bindActiveWindowListener((w) => w.document.body, 'dragenter', (e) => {
      debug && log('dragenter', e, counter);
      ++counter;
    });

    bindActiveWindowListener((w) => w.document.body, 'dragover', (e) => {
      debug && log('dragover', e);
      toggle(e, true);
      cancelEvent(e);

      // 'dragover' keeps firing (at least every ~350ms) while a drag is held over the page and stops the instant the drag
      // leaves the window or is released outside it. For an external file drag neither 'drop' nor 'dragend' fires, so
      // without this watchdog the overlay (and the body.is-dragging pointer-events lock) would stay stuck over the chat.
      // Re-armed on every 'dragover'; a still-active drag re-shows it at once.
      clearTimeout(dragTimeout);
      dragTimeout = window.setTimeout(() => {
        counter = 0;
        toggle(e, false);
      }, 500);

      const target = e.target as HTMLElement;
      const dialogElement = findUpClassName(target, 'chatlist-chat');
      if(dialogElement && !dialogElement.dataset.communityId) {
        if(lastDialogElement !== dialogElement) {
          dialogElement.classList.add('is-dragover');
          lastDialogElement = dialogElement;
        }
      } else {
        clearLastDialogElement();
      }
    });

    bindActiveWindowListener((w) => w.document.body, 'dragleave', (e) => {
      debug && log('dragleave', e, counter);
      if(--counter === 0) {
        toggle(e, false);
      }

      clearLastDialogElement();
    });

    bindActiveWindowListener((w) => w.document.body, 'drop', async(e) => {
      debug && log('body drop', e, counter);

      // dropped on a chat of the account shown: read once the tab is on another, the files are for no chat
      const session = getAccountSession();
      const dialogElement = lastDialogElement;
      if(dialogElement) {
        cancelEvent(e);
        const files = await getFilesFromEvent(e);
        if(isSessionLeaving(session)) {
          clearLastDialogElement();
        } else {
          this.setPeer(getDialogElementChat(dialogElement)).then(() => {
            this.onDocumentPaste(e, undefined, files);
            clearLastDialogElement();
          });
        }
      } else if(
        !getCurrentNewMediaPopup() &&
        this.chat.input?.isRichMessageEditorExpanded() &&
        dragEventHasFiles(e)
      ) {
        cancelEvent(e);
        const files = await getFilesFromEvent(e);
        if(!isSessionLeaving(session)) {
          await this.onDocumentPaste(e, undefined, files);
        }
      }

      toggle(e, false);
    });

    const dropsContainer = document.createElement('div');
    dropsContainer.classList.add('drops-container');

    const mediaDropsContainer = dropsContainer.cloneNode(true) as HTMLElement;
  }

  private async canDrag(
    insertingRichMedia = false,
    ephemeral = this.chat?.input?.isEphemeralComposerMode()
  ) {
    const chat = this.chat;
    const peerId = chat?.peerId;
    const good = !(!peerId || overlayCounter.isOverlayActive || (!ephemeral && !(await chat.canSend('send_media'))));
    if(good && !ephemeral && !insertingRichMedia && !chat.input?.editMessage) {
      if(await this.chat.input.showSlowModeTooltipIfNeeded({
        element: this.chat.input.attachMenu
      })) {
        return false;
      }
    }

    return good;
  }

  private onDocumentPaste = async(
    e: ClipboardEvent | DragEvent,
    attachType?: 'media' | 'document',
    files?: Awaited<ReturnType<typeof getFilesFromEvent>>
  ) => {
    const newMediaPopup = getCurrentNewMediaPopup();
    // the chat the files came in on: once another takes its place while they are read (an account switch
    // puts the next account's chat there), they are for no chat shown
    const chat = this.chat;
    const isChatGone = () => this.chat !== chat;
    const ephemeralSnapshot = chat?.input?.getEphemeralSendingSnapshot();
    const chatInput = chat.input;
    const richMessageEditorExpanded = (
      !newMediaPopup &&
      chatInput?.isRichMessageEditorExpanded()
    );
    const richMediaPasteTarget = !newMediaPopup && attachType !== 'document' ?
      chatInput?.captureRichMediaPasteTarget(e) :
      undefined;

    if('dataTransfer' in e && dragEventHasFiles(e)) { // cross-realm-safe `instanceof DragEvent` (Document PiP window)
      cancelEvent(e);
    }

    // Prevent Chromium from inserting the same raw image into the focused
    // contenteditable while the async attachment path prepares its preview.
    if('clipboardData' in e && shouldPreventDefaultFilePaste(
      e,
      !!newMediaPopup || !!chatInput
    )) {
      cancelEvent(e);
    }

    files ??= await getFilesFromEvent(e);
    if(!files.length || isChatGone()) {
      return;
    }

    const insertAsRichMedia = shouldInsertRichMediaFiles(files, richMediaPasteTarget);
    if(richMessageEditorExpanded && !insertAsRichMedia) return;
    if(!(
      await this.canDrag(
        insertAsRichMedia,
        !!ephemeralSnapshot || chatInput.isEphemeralComposerMode()
      )
    ) && !newMediaPopup || isChatGone()) {
      return;
    }

    if((ephemeralSnapshot || chatInput.isEphemeralComposerMode()) && files.length > 1) {
      files = files.slice(0, 1);
      toastNew({langPackKey: 'Ephemeral.SingleAttachment'});
    }

    if(newMediaPopup) {
      newMediaPopup.addFiles(files);
      return;
    }

    if(!chatInput.canPaste()) {
      return;
    }

    if(insertAsRichMedia && richMediaPasteTarget) {
      await chatInput.insertRichMediaFiles(files as File[], richMediaPasteTarget, attachType === 'document');
      return;
    }

    if(chatInput.editMessage) {
      const file = files[0];
      const canUploadAsMedia = (MEDIA_MIME_TYPES_SUPPORTED.has(getFileMimeType(file)) || isConvertibleMov(file)) && canUploadAsWhenEditing({message: chatInput.editMessage, asWhat: 'media'});
      const canUploadAsDocument = canUploadAsWhenEditing({message: chatInput.editMessage, asWhat: 'document'});
      const willAttachType = canUploadAsMedia ? 'media' : canUploadAsDocument ? 'document' : undefined;

      if(willAttachType) {
        chatInput.willAttachType = willAttachType;
        showNewMediaPopup(
          chat,
          [file],
          willAttachType,
          undefined,
          undefined,
          ephemeralSnapshot
        );
      }

      return;
    }

    chatInput.willAttachType = attachType || ((MEDIA_MIME_TYPES_SUPPORTED.has(getFileMimeType(files[0])) || isConvertibleMov(files[0])) ? 'media' : 'document');
    showNewMediaPopup(
      chat,
      files,
      chatInput.willAttachType,
      undefined,
      undefined,
      ephemeralSnapshot
    );
  };

  private overrideHash(chat?: Chat) {
    let str: string | undefined;
    if(chat?.peerId) {
      const {peerId, threadId} = chat;
      const username = untrack(() => getPeerActiveUsernames(usePeer(peerId))[0]);
      str = username ? '@' + username : '' + peerId;
      // * a topic being made has no id of the server's yet, and a chat of Saved Messages is no thread
      if(threadId && !isTempId(threadId) && peerId !== rootScope.myId) {
        str += '?thread=' + getServerMessageId(threadId);
      }
    }

    appNavigationController.overrideHash(str);
  }

  public selectTab(id: APP_TABS, animate?: boolean, keepFocus?: boolean) {
    if(animate === false) {
      disableTransition([appSidebarLeft.sidebarEl, this.columnEl, appSidebarRight.sidebarEl]);
    }

    this.getSideColumn(id)?.classList.remove('is-covered');
    document.body.classList.toggle(LEFT_COLUMN_ACTIVE_CLASSNAME, id === APP_TABS.CHATLIST);

    const prevTabId = this.tabId;
    if(prevTabId !== undefined) {
      this.overrideHash(id > APP_TABS.CHATLIST ? this.chat : undefined);
      this.dispatchEvent('tab_changing', id);
    }

    this.log('selectTab', id, prevTabId);

    // the columns slide with full animations only - below them there is nothing to wait for
    let animationPromise: Promise<any> = liteMode.isAvailable('motion') ? doubleRaf() : Promise.resolve();
    if(
      prevTabId !== undefined &&
      prevTabId !== id &&
      liteMode.isAvailable('motion') &&
      animate !== false &&
      mediaSizes.activeScreen !== ScreenSize.large
    ) {
      const transitionTime = (mediaSizes.isMobile ? 250 : 200) + 100; // * cause transition time could be > 250ms
      animationPromise = pause(transitionTime);
      dispatchHeavyAnimationEvent(animationPromise, transitionTime);
    }

    this.tabId = id;
    if(mediaSizes.isMobile && prevTabId !== id) this.updateOpenedChats();
    // with reduced animations the columns fade, which nothing else waits for
    const isFading = liteMode.isAvailable('animations') && !liteMode.isAvailable('motion');
    const tabChange = this.tabChange = isFading ? pause(300) : animationPromise;
    tabChange.then(() => tabChange === this.tabChange && this.coverHiddenColumns());
    this.updateColumnAccessibility();
    keepFocus || blurActiveElement();
    if(mediaSizes.isMobile && prevTabId === APP_TABS.PROFILE && id < APP_TABS.PROFILE) {
      appSidebarRight.hide();
    }

    if(prevTabId !== undefined && id > prevTabId) {
      if(id < APP_TABS.PROFILE || !appNavigationController.findItemByType('im')) {
        // under what the chat shown has put up already (its theme picker, a bot's keyboard): the chat comes in once
        // its background is ready, which can be well after, and Escape is theirs first - as `chatsSelectTab` has it
        const found = this.chat && appNavigationController.findItemByContext(this.chat);
        appNavigationController.spliceItems(
          found ? found.index : appNavigationController.getNextIndex(),
          0,
          {
            type: 'im',
            onPop: (canAnimate) => {
              this.setPeer({}, canAnimate);
            }
          }
        );
      }
    }

    const onImTabChange = (window as any).onImTabChange;
    onImTabChange?.(id);

    return animationPromise;
  }

  private updateOpenedChats() {
    // a chat left for the list on a phone stays behind it, and is open no more
    const chats = mediaSizes.isMobile && this.tabId === APP_TABS.CHATLIST ? [] : this.chats;
    apiManagerProxy.updateTabState('chatPeerIds', chats.map((chat) => chat.peerId).filter(Boolean));
  }

  private getSideColumn(id: APP_TABS) {
    return id === APP_TABS.CHATLIST ? appSidebarLeft.sidebarEl : (id === APP_TABS.PROFILE ? appSidebarRight.sidebarEl : undefined);
  }

  /** A phone shows one column at a time: the side ones out of sight keep their layout, but are neither styled, drawn nor animated (`.is-covered`). */
  private coverHiddenColumns() {
    for(const id of [APP_TABS.CHATLIST, APP_TABS.PROFILE]) {
      const isShown = id === this.tabId || (id === APP_TABS.PROFILE && document.body.classList.contains(RIGHT_COLUMN_ACTIVE_CLASSNAME));
      this.getSideColumn(id)!.classList.toggle('is-covered', mediaSizes.isMobile && !isShown);
    }
  }

  private updateColumnAccessibility() {
    if(!Modes.a11y) return;
    // Mobile columns stay mounted offscreen, so make the hidden column inert to keyboard and assistive technology.
    appSidebarLeft.sidebarEl.inert = mediaSizes.isMobile && this.tabId !== APP_TABS.CHATLIST;
    this.columnEl.inert = !this.isChatColumnShown();
  }

  public isChatColumnShown() {
    return !mediaSizes.isMobile || this.tabId === APP_TABS.CHAT;
  }

  public updateStatus() {
    return this.managers.appUsersManager.updateMyOnlineStatus(this.offline);
  }

  public goOffline() {
    this.offline = true;
    this.updateStatus();
  }

  // Tip cards for the empty column - the account's own top peers and recently closed chats. Imported
  // lazily so this module (which the SolidJS hot-reload guard provider imports) isn't part of an
  // import cycle with the components the cards use. A second render replaces the first.
  private renderChatTips() {
    import('@components/chatTips').then(({renderChatTips}) => renderChatTips(this.chatsContainer));
  }

  private renderNews() {
    import('@components/news').then(({mountNewsColumn}) => mountNewsColumn(this.chatsContainer));
  }

  private loadSavedReactionTags() {
    this.managers.appReactionsManager.getSavedReactionTags().then((tags) => {
      savedReactionTags.splice(0, savedReactionTags.length, ...tags);
    });
  }

  /** The open chat's draft is saved first, while this account is still the current one */
  public closeForAccountSwitch(to: ActiveAccountNumber) {
    this.isSwitchingAccount = true;
    this.offline = true;
    // through this account's session: the answer comes when the tab is on the next one already
    bindManagersToSession(this.managers).appUsersManager.updateMyOnlineStatus(true);
    clearInterval(this.updateStatusInterval);

    // while the chat is still the open one: its listeners (the draft, the emoji dropdown) look it up
    if(this.chat?.peerId) {
      this.dispatchEvent('peer_changing', this.chat);
    }

    this.sendPendingPaid();
    const chats = this.chats.splice(0, this.chats.length);
    chats.forEach((chat) => {
      chat.beforeDestroy();
      chat.destroy();
    });
    if(import.meta.hot) this.retireChat?.();

    new Set(this.joinChatFlowsByQueryId.values()).forEach((flow) => this.closeJoinChatFlow(flow));
    this.prevTab = undefined;
    this.chatPositions = {};
    this.lastOpenedPeerId = NULL_PEER_ID;
    this.setPeerPromise = null;
    emojiAnimationContainer.textContent = '';
    document.body.classList.remove('has-chat');

    // an empty chat of the next account takes the place at once: plenty reads `this.chat` while the
    // switch is under way - a notification, a closing overlay
    this.createNewChat(to);
    this.chatsSelectTab(this.chat);
    apiManagerProxy.updateTabState('chatPeerIds', []);
  }

  /** Closed as for a switch, but answers what `openAfterLock` opens again: the chats open one over another and where they are scrolled to */
  public closeForLock(): ChatPlace[] {
    const isListShown = this.tabId === APP_TABS.CHATLIST;
    const chats = mediaSizes.isMobile && isListShown ? [] : this.chats.filter(({type, peerId}) => peerId && REOPENED_CHAT_TYPES.has(type));
    const places = chats.map((chat): ChatPlace => {
      // a topic the bot is still creating is unknown to the next worker: the bot's chat is opened instead
      const {isTemporaryThread} = chat;
      // one still being opened has the messages of the chat before
      if(chat.peerChanged) this.saveChatPosition(chat);
      const position = isTemporaryThread ? undefined : this.getChatSavedPosition(chat);
      return {
        options: {
          ...getChatTarget(chat),
          type: chat.type,
          ...(isTemporaryThread && {threadId: undefined}),
          behindList: isListShown && mediaSizes.isFloatingLeftSidebar
        },
        peers: [chat.peerId, chat.type === ChatType.Saved ? chat.threadId : chat.monoforumThreadId].flatMap((peerId) => {
          const peer = peerId && apiManagerProxy.getPeer(peerId);
          return peer ? {peerId, username: getPeerActiveUsernames(peer)[0]} : [];
        }),
        position,
        mids: [
          ...(chat.type === ChatType.Discussion && chat.threadId ? [chat.threadId] : []),
          ...(position?.mids ?? [])
        ].flatMap((mid) => {
          const groupedId = (chat.getMessage(mid) as Message.message | undefined)?.grouped_id;
          return groupedId ? apiManagerProxy.getMidsByGroupedId(groupedId) : mid;
        })
      };
    });
    this.closeForAccountSwitch(getCurrentAccount());
    // the closed chat may have a wallpaper of its own: a plain colour takes its place at once, whether the theme's loads or not
    this.appChatBackground.setBackground({wallPaper: getBubblelessWallPaper(this.chat.container), transition: 'instant'})
    .then(() => this.chat.publishBackground('instant')).catch(noop);
    import('@components/chatTips').then(({closeChatTips}) => closeChatTips(this.chatsContainer));
    return places;
  }

  public async openAfterLock(places: ChatPlace[]) {
    const {hashWhileLocked} = this;
    this.hashWhileLocked = undefined;
    if(hashWhileLocked) {
      this.onHashChange(hashWhileLocked);
      return;
    }

    const managers = bindManagersToSession(this.managers);
    const session = getManagersSession(managers);
    let askedFor = this.peersAskedFor;
    // the worker keeps the peers of the account's own lists only: one opened by a link has to be found again
    const findPeer = async({peerId, username}: ChatPlace['peers'][0]) => {
      const peer = await managers.appPeersManager.getPeer(peerId);
      if(!username || (peer && !(peer as User.user | MTChat.channel).pFlags.min)) return peer;
      await withTimeout(managers.appUsersManager.resolveUsername(username).catch(noop), PLACE_LOAD_TIMEOUT);
      // the username may be another's by now
      return managers.appPeersManager.getPeer(peerId);
    };
    const found = await Promise.all(places.map(({peers}) => Promise.all(peers.map(findPeer))));
    const lost = found.findIndex((peers) => !peers.every(Boolean));
    if(lost !== -1) places = places.slice(0, lost);

    // the messages a position is made of went with the lock. Without them the chat opens where it does by itself
    let isOpened = false;
    await withTimeout(Promise.all(places.map(async({options, position, mids: midsToLoad}) => {
      if(!midsToLoad.length) return;
      const messages = await managers.appMessagesManager.reloadMessages(options.peerId, midsToLoad).catch(noop);
      const loaded = new Set(messages?.map((message) => message?.mid));
      const mids = position?.mids?.filter((mid) => loaded.has(mid));
      if(mids?.length && !isOpened && !isSessionLeaving(session)) this.chatPositions[getChatTargetKey(options)] = {...position, mids};
    })), PLACE_LOAD_TIMEOUT);
    isOpened = true;

    for(const [idx, {options}] of places.entries()) {
      const {chat} = this;
      // it is `setPeer`'s answer that comes before a chat opened where it was scrolled to is up: last, it would take the
      // address and the shared media from the one over it
      if(idx && !chat.peerChanged) await withTimeout(Promise.resolve(chat.setPeerPromise), PLACE_LOAD_TIMEOUT);
      // another chat was picked meanwhile
      if(isSessionLeaving(session) || askedFor !== this.peersAskedFor) return;
      ++askedFor;
      options.afterLock = idx < places.length - 1 ? 'covered' : 'open';
      if(!idx) {
        await this.setPeer(options, false);
        continue;
      }

      // * `setPeer` selects them later only: on a phone a chat opened from the chat list takes the place of the one there, and
      // * a chat not selected before the next one is opened over it is left without its Back
      options.behindList || this.selectTab(APP_TABS.CHAT, false, true);
      this.chatsSelectTab(chat, false);
      await this.setInnerPeer(options);
    }
  }

  public openNextFromNews(target: NewsLinkTarget | undefined, timeout: number) {
    this.nextFromNews = target && {target, until: Date.now() + timeout};
  }

  public openAfterAccountSwitch() {
    this.isSwitchingAccount = false;
    this.offline = idleController.isIdle;
    this.scheduleStatusUpdates();

    this.tabId = undefined;
    this.selectTab(APP_TABS.CHATLIST);
    this.chat.publishBackground('auto');
    this.loadSavedReactionTags();
    this.renderChatTips();
  }

  private scheduleStatusUpdates() {
    this.updateStatus();
    clearInterval(this.updateStatusInterval);
    if(!this.offline) {
      this.updateStatusInterval = window.setInterval(() => this.updateStatus(), 50e3);
    }
  }

  private createNewChat(accountNumber = getCurrentAccount()) {
    // a chat is closed with its account, so whatever it sends late goes to that account; what comes
    // back once it is destroyed has nothing left to land on
    let isChatGone = false;
    const chat = new Chat(
      this,
      createProxiedManagersForAccount(accountNumber, () => !isChatGone),
      true
    );
    chat.destroyMiddlewareHelper.onDestroy(() => isChatGone = true);

    this.chatsContainer.append(chat.container);

    this.chats.push(chat);

    return chat;
  }

  /** For a hot update that a live chat cannot take: a new one opens in its place, with its draft, its search and where it was scrolled to */
  public async reopenChat(chat: Chat) {
    if(!import.meta.hot || chat !== this.chat) return;
    const isMobile = mediaSizes.activeScreen === ScreenSize.mobile;
    const held = this.isSwitchingAccount ? 'the account is being switched' :
      this.chats.length > 1 ? 'the chats under the open one would stay as they are' :
      isMobile && this.tabId === APP_TABS.PROFILE ? 'the profile over it is a part of it' :
      PENDING_PAID_REACTIONS.size || chat.input?.paidMessageInterceptor?.['pendingUndoableMessage'].timeoutId ? 'a payment can still be taken back in it' :
      PopupElement.POPUPS.length ? 'an open popup may send through the chat it was opened from' :
      chat.type === ChatType.Search ? 'where it searches is not known to a new one' : undefined;
    if(held) {
      hotReload('/src/components/chat/chat.ts', held);
      return;
    }

    const {threadId, monoforumThreadId, type, staticMessages, fromNews, newsVisit, openSearch} = chat;
    if(openSearch) {
      // it takes its filter off the open chat as it ends, a moment later: not off the next one
      chat.searchSignal(undefined);
      await pause(0);
      if(chat !== this.chat) return;
    }

    // left for the chat list on a phone, it is opened again from there
    const isLeft = isMobile && this.tabId === APP_TABS.CHATLIST;
    const peerId = isLeft ? NULL_PEER_ID : chat.peerId;
    if(chat.peerId) this.dispatchEvent('peer_changing', chat);
    const next = this.createNewChat();
    // one that comes after the open one is one gone to, with a way back from it
    chat.container.before(next.container);
    indexOfAndSplice(this.chats, chat);
    // the opening ends the search there was: this one comes after that
    if(openSearch && peerId) this.addEventListener('peer_changed', (changed) => changed === next && next.initSearch(openSearch), {once: true});
    // out of the chats by now, it is seen till the next one is there
    this.retireChat = () => {
      this.retireChat = undefined;
      this.destroyChats([chat]);
    };
    const {retireChat} = this;
    const giveUp = (err: ApiError) => {
      // with no peer yet, it failed as it was set up
      if(this.chat === next && (!next.peerId || next.peerId === peerId) && err?.type !== 'MIDDLEWARE') hotReload('/src/components/chat/chat.ts', 'it could not be opened again', err);
    };
    // the opening goes on after `setPeer` of this class, which does not wait for it
    next.setPeer = (...args) => {
      delete (next as Partial<Chat>).setPeer;
      const result = next.setPeer(...args);
      Promise.resolve(result).then((result) => result?.promise).catch(giveUp);
      return result;
    };
    try {
      if(peerId) {
        await this.setPeer({peerId, threadId, monoforumThreadId, type, messages: staticMessages, fromNews, newsVisit}, false);
      } else {
        next.publishBackground('auto');
        if(chat.peerId) this.dispatchEvent('peer_changed', next);
      }
    } catch(err) {
      giveUp(err as ApiError);
    } finally {
      if(this.retireChat === retireChat) retireChat();
    }

    if(this.chat === next) this.chatsSelectTab(next, false);
  }

  private spliceChats(fromIndex: number, justReturn = true, animate?: boolean, spliced?: Chat[]) {
    if(fromIndex >= this.chats.length) return;

    // When `spliced` is passed in, the caller already trimmed the stack (so `this.chat` is
    // already the destination); the chat we're actually leaving is the top of `spliced`.
    const chatFrom = spliced?.length ? spliced[spliced.length - 1] : this.chat;
    if(this.chats.length > 1 && justReturn) {
      this.dispatchEvent('peer_changing', this.chat);
    }

    if(!spliced) {
      spliced = this.chats.splice(fromIndex, this.chats.length - fromIndex);
    }

    const chatTo = this.chat;
    chatTo.isCovered = false;
    this.dispatchEvent('chat_changing', {from: chatFrom, to: chatTo});

    for(let i = 0; i < spliced.length - 1; ++i) {
      appNavigationController.removeByType('chat', true);
    }

    if(spliced.length > 1) {
      spliced.slice(0, -1).forEach((chat) => {
        chat.container.remove();
      });
    }

    this.chatsSelectTab(chatTo, animate);

    // Re-publish the destination's background when returning to it — the chat we left may have
    // applied its own theme/wallpaper to the global background. Skip when `justReturn` is false:
    // the caller is rebuilding the stack and its recursive `setPeer` publishes the new background.
    if(justReturn && chatTo !== chatFrom && chatTo.peerId) {
      chatTo.publishBackground(animate === false ? 'auto' : 'crossfade-backwards');
    }

    if(justReturn) {
      this.dispatchEvent('peer_changed', chatTo);

      const searchTab = appSidebarRight.getTab(AppPrivateSearchTab);
      searchTab?.close();

      appSidebarRight.replaceSharedMediaTab(chatTo.sharedMediaTab);
    }

    this.destroyChats(spliced);
  }

  private destroyChats(chats: Chat[]) {
    chats.forEach((chat) => {
      chat.beforeDestroy();
    });

    setTimeout(() => {
      chats.forEach((chat) => {
        chat.destroy();
      });
    }, 250 + 100);
  }

  /** Closes `chat` wherever it is in the stack. `goBack` returns to the chat under it, if there is one */
  public closeChat(chat: Chat, goBack = true) {
    const index = this.chats.indexOf(chat);
    if(index === -1) return;

    if(chat !== this.chat) {
      this.chats.splice(index, 1);
      appNavigationController.removeByType('chat', true);
      chat.container.remove();
      chat.beforeDestroy();
      setTimeout(() => chat.destroy(), 0);
    } else if(goBack && index > 0) {
      // a chat not shown yet has no Back of its own
      if(this.prevTab === chat.container) appNavigationController.removeByType('chat', true);
      this.spliceChats(index);
    } else {
      this.setPeer({isDeleting: true});
    }
  }

  /** The page mirrors the chat already, so no round trip to the worker before the chat starts opening (on a busy main thread it waits for a whole frame). A peer the page does not know asks the worker */
  private getPeerMigratedTo(peerId: PeerId, managers: ReadingManagers) {
    if(!peerId || peerId.isUser()) {
      return;
    }

    const chat = apiManagerProxy.getChat(peerId.toChatId());
    return chat ? getChatMigratedTo(chat) : managers.appPeersManager.getPeerMigratedTo(peerId);
  }

  /** For a chat opened only after something loads: whether no other one, nor another account, was asked for meanwhile */
  public askForPeer() {
    const askedFor = ++this.peersAskedFor;
    const session = getManagersSession(bindManagersToSession(this.managers));
    return () => askedFor === this.peersAskedFor && !isSessionLeaving(session);
  }

  public async setPeer(options: Partial<ChatSetInnerPeerOptions> = {}, animate?: boolean): Promise<boolean | undefined> {
    if(options.peerId && getPendingNewsLink(this.nextFromNews, options.peerId)) {
      options.fromNews ??= true;
      this.nextFromNews = undefined;
    }

    const managers = bindManagersToSession(this.managers);
    // a chat closed because it was deleted is nobody's going elsewhere
    const askedFor = options.isDeleting ? this.peersAskedFor : ++this.peersAskedFor;
    options.peerId ??= NULL_PEER_ID;
    const migratedTo = await this.getPeerMigratedTo(options.peerId, managers);
    options.peerId = migrateChatTarget(options, options.peerId, migratedTo);

    const {peerId} = options;
    // Entering a chat on its own (not from News, nor by a link in one of its own messages) ends the visit a
    // recommendation began in it, as tdesktop's `EntersOnItsOwn`.
    if(peerId && !options.fromNews && !('newsVisit' in options) && options.stack?.peerId !== peerId) {
      options.newsVisit = undefined;
    }

    if(peerId && askedFor !== this.peersAskedFor) {
      return false;
    }

    const chat = this.chat;
    const chatIndex = this.chats.indexOf(chat);
    const isSamePeer = this.isSamePeer(chat, options as any);
    if(options.text) {
      const {text, entities} = preventInlineBotQuery({text: options.text, entities: options.entities});
      Object.assign(options, {text, entities});
    }

    // a link's message to write (`?text=`, a business chat link with its formatting) for the chat already open goes into
    // its draft, which the open input takes: that input is not built again (an opening chat's takes the text as it is
    // built, `updateMessageInput`), and the chat may not even be set again. The one place it is written for a chat that is
    // open: a private one only, as an opening chat's input takes it (tdesktop sets a link's draft for users only)
    if(isSamePeer && options.text && peerId.isUser()) {
      managers.appDraftsManager.setDraft(peerId, options.threadId, options.text, options.entities);
    }

    const sharesScreen = mediaSizes.activeScreen === ScreenSize.mobile || mediaSizes.isFloatingLeftSidebar;
    const backToNews = !peerId && sharesScreen && chat?.fromNews && isNewsOpen();
    const clears = backToNews || (!peerId && options.forNews);
    if(!peerId) {
      if(
        chat?.fromNews &&
        animate !== false &&
        !options.isDeleting &&
        chatIndex <= 0 &&
        !sharesScreen
      ) {
        this.dispatchEvent('peer_leaving', chat);
        const away = fadeAway(chat.container);
        if(away) {
          // Animation completion is not guaranteed in a background tab.
          await Promise.race([away.finished.catch(noop), pause(CHANNEL_AWAY_WAIT)]);
          if(askedFor !== this.peersAskedFor || this.chat !== chat) {
            away.cancel();
            this.dispatchEvent('peer_leaving_canceled', chat);
            return false;
          }

          this.addEventListener('peer_changed', () => away.cancel(), {once: true});
        }
      }

      if(options.isDeleting) {
        await this.selectTab(APP_TABS.CHATLIST, animate);
        await chat.setPeer(options as any as Parameters<Chat['setPeer']>[0]);
        return;
      }

      if(chatIndex > 0) {
        if(options.forNews) appNavigationController.removeByType('chat', true);
        this.spliceChats(chatIndex, undefined, animate);
        return;
      } else if(mediaSizes.isFloatingLeftSidebar && !clears) {
        this.selectTab(+!this.tabId, animate);
        return;
      }
    } else if(chatIndex > 0 && chat.peerId && !isSamePeer) {
      // The list trims the stack before spliceChats can emit peer_changing for the top chat.
      if(chat.peerChanged) this.saveChatPosition(chat);
      const spliced = this.chats.splice(1, this.chats.length - 1);
      // * another topic of the chat under is another chat
      if(this.isSamePeer(this.chat, options as any)) {
        if('newsVisit' in options) this.chat.newsVisit = options.newsVisit;
        this.spliceChats(0, true, true, spliced);
        if(options.lastMsgId) return this.setPeer(options);
        if(document.body.classList.contains(LEFT_COLUMN_ACTIVE_CLASSNAME)) this.selectTab(APP_TABS.CHAT, animate);
        return;
      } else {
        const ret = this.setPeer(options);
        this.spliceChats(0, false, false, spliced);
        return ret;
      }
    }

    // A chat whose opening did not finish still has the last one's parts: Chat.setPeer opens it anew.
    const showAgain = isSamePeer && !options.lastMsgId && chat.peerChanged !== false &&
      mediaSizes.activeScreen <= ScreenSize.medium && document.body.classList.contains(LEFT_COLUMN_ACTIVE_CLASSNAME);

    if(showAgain || peerId || clears || mediaSizes.activeScreen !== ScreenSize.mobile) {
      const result = showAgain ? null : await chat.setPeer(options as any as Parameters<Chat['setPeer']>[0]);

      // Both showing the chat behind the list and scrolling to a mounted bubble skip the unread mark reset in ChatBubbles.
      if(result === null && peerId && options.type === ChatType.Chat && !options.lastMsgId && !options.threadId && !options.afterLock) {
        managers.appMessagesManager.markDialogUnread({peerId, monoforumThreadId: options.monoforumThreadId, read: true, markOnly: true}).catch(noop);
      }

      if(showAgain) {
        if('newsVisit' in options) chat.newsVisit = options.newsVisit;
        this.selectTab(APP_TABS.CHAT, animate);
        return false;
      }

      const promise = result?.cached ? result.promise : Promise.resolve();
      if(peerId) {
        if(chat.fromNews) Promise.all([result?.promise, this.appChatBackground.getReadyPromise()]).then(() => {
          if(this.chat === chat && chat.peerId === peerId) {
            this.dispatchEvent('peer_ready', chat);
          }
        }, noop);

        Promise.all([
          promise,
          this.appChatBackground.getReadyPromise()
        ]).then(() => {
          setTimeout(() => {
            setTimeout(() => {
              this.chatsSelectTab(this.chat, undefined);
            }, 0);
            if(options.behindList && mediaSizes.isFloatingLeftSidebar) this.overrideHash();
            else this.selectTab(APP_TABS.CHAT, animate, !!options.afterLock);
          }, 0);
        });
      }
    }

    if(!peerId) {
      if(!clears || !sharesScreen) {
        this.selectTab(APP_TABS.CHATLIST, animate);
      } else {
        this.overrideHash();
      }

      if(options.forNews && !sharesScreen) {
        appNavigationController.removeByType('im', true);
      }

      return false;
    }
  }

  private async loadMinPeer(managers: AppManagers, peerId: PeerId, stack: NonNullable<ChatSetPeerOptions['stack']>) {
    const peer = apiManagerProxy.getPeer(peerId);
    const isMin = peer && (peer as User.user).pFlags.min;
    if(isMin && peerId.isUser()) {
      await managers.appUsersManager.getApiUsers([{
        _: 'inputUserFromMessage',
        msg_id: getServerMessageId(stack.mid) ?? 0,
        peer: await managers.appPeersManager.getInputPeerById(stack.peerId),
        user_id: peerId.toUserId()
      }]);
    } else if(isMin) {
      await managers.appChatsManager.resolveChannel({
        _: 'inputChannelFromMessage',
        msg_id: getServerMessageId(stack.mid) ?? 0,
        peer: await managers.appPeersManager.getInputPeerById(stack.peerId),
        channel_id: peerId.toChatId()
      });
    }
  }

  public async setInnerPeer(options: ChatSetInnerPeerOptions) {
    let {peerId} = options;
    if(peerId === NULL_PEER_ID || !peerId) {
      return;
    }

    const managers = bindManagersToSession(this.managers);
    const askedFor = ++this.peersAskedFor;
    const migratedTo = await this.getPeerMigratedTo(peerId, managers);
    peerId = options.peerId = migrateChatTarget(options, peerId, migratedTo);
    // before the new chat is made: given up after that, it would stay the current one, empty and unseen
    if(options.stack) {
      await this.loadMinPeer(managers, peerId, options.stack);
    }

    if(askedFor !== this.peersAskedFor) {
      return;
    }

    // `setPeer` counts it itself: one opening is one asked for (`openAfterLock` relies on it)
    --this.peersAskedFor;

    if(!options.type) {
      if(options.threadId) {
        if(options.peerId === rootScope.myId) {
          options.type = ChatType.Saved;
        } else if(!apiManagerProxy.isForum(options.peerId) && !apiManagerProxy.isBotforum(options.peerId)) {
          options.type = ChatType.Discussion;
        }
      }

      options.type ??= ChatType.Chat;
    }

    const existingIndex = this.chats.findIndex((chat) => this.isSamePeer(chat, options) || (mediaSizes.activeScreen === ScreenSize.mobile && this.tabId === 0));
    if(existingIndex !== -1) {
      this.spliceChats(existingIndex + 1);
      return this.setPeer(options);
    }

    const oldChat = this.chat;
    let chat = oldChat;
    if(oldChat.inited) {
      chat = this.createNewChat();
    }

    if(chat !== oldChat && oldChat.peerId) {
      chat.preferredBackgroundTransition = 'crossfade-forwards';
    }

    this.dispatchEvent('chat_changing', {from: oldChat, to: chat});

    return this.setPeer(options);
  }

  /** `timestamp` is the server's, as the date in a message's text */
  private setReminder(timestamp: number, peerId: PeerId, mid: number) {
    showScheduleSendingPopup({
      // * one that has passed, or is about to, is of no use: some minutes from now, as any other message (tdesktop)
      initDate: timestamp > getServerTime() + 60 ?
        new Date((Math.floor(timestamp / 60) * 60 - getServerTimeOffset()) * 1000) :
        undefined,
      onPick: (scheduleDate, scheduleRepeatPeriod, silent) => {
        this.managers.appMessagesManager.forwardMessages({
          peerId: rootScope.myId,
          scheduleDate,
          scheduleRepeatPeriod,
          silent,
          mids: [mid],
          fromPeerId: peerId
        });

        const {hide} = showChatToast({
          icon: 'saved_filled',
          textElement: i18n('ReminderScheduled', [
            anchorCallback(() => {
              hide();
              this.openScheduled(rootScope.myId);
            })
          ]),
          duration: 5000
        });
      }
    });
  }

  public openScheduled(peerId: PeerId, threadId?: number) {
    this.setInnerPeer({
      peerId,
      threadId,
      type: ChatType.Scheduled
    });
  }

  public async toggleViewAsMessages(peerId: PeerId, enabled: boolean) {
    if(peerId === rootScope.myId) {
      setAppState('savedAsForum', !enabled);
    } else {
      await this.managers.appChatsManager.toggleViewForumAsMessages(peerId.toChatId(), enabled);
    }

    this.selectTab(APP_TABS.CHATLIST);
    appDialogsManager.toggleForumTabByPeerId(peerId, !enabled, false);
  }

  private getTypingElement(action: SendMessageAction) {
    const el = document.createElement('span');
    let c = 'peer-typing';
    el.classList.add(c);
    el.dataset.action = action._;
    switch(action._) {
      case 'sendMessageChooseContactAction':
      case 'sendMessageGeoLocationAction':
      case 'sendMessageTypingAction': {
        c += '-text';
        for(let i = 0; i < 3; ++i) {
          const cc = c + '-dot';
          const dot = document.createElement('span');
          dot.className = cc + (i === 0 ? ' ' + cc + '-first' : (i === 2 ? ' ' + cc + '-last' : ''));
          el.append(dot);
        }
        break;
      }

      case 'sendMessageUploadAudioAction':
      case 'sendMessageUploadDocumentAction':
      case 'sendMessageUploadRoundAction':
      case 'sendMessageUploadVideoAction':
      case 'sendMessageUploadPhotoAction': {
        c += '-upload';
        break;
      }

      case 'sendMessageRecordAudioAction':
      case 'sendMessageRecordRoundAction':
      case 'sendMessageRecordVideoAction': {
        c += '-record';
        break;
      }

      case 'sendMessageEmojiInteractionSeen':
      case 'sendMessageChooseStickerAction': {
        c += '-choosing-sticker';
        for(let i = 0; i < 2; ++i) {
          const eye = document.createElement('div');
          eye.className = c + '-eye';
          el.append(eye);
        }
        break;
      }
    }

    el.classList.add(c);

    return el;
  }

  public async getPeerTyping(peerId: PeerId, container?: HTMLElement, threadId?: number) {
    const managers = bindManagersToSession(this.managers);

    // asked for every dialog element that gets built, so the cheap check that
    // answers "no" for almost every peer goes first
    const allTypings = await managers.appProfileManager.getPeerTypings(peerId, threadId);
    if(!allTypings?.length) {
      return;
    }

    const isUser = peerId.isUser();

    // a peer that hasn't reached the mirror yet has no title to render and would be
    // named "Deleted", so it doesn't get counted either — a private chat never names anyone
    const typings = allTypings.filter((typing): typing is UserTyping & {action: SendMessageAction} => {
      if(!typing.action) {
        return false;
      }

      return isUser || (typing.userId !== undefined && !!apiManagerProxy.getPeer(typing.userId.toPeerId(false)));
    });
    if(!typings.length) {
      return;
    }

    const typing = typings[0];

    const langPackKeys: {
      [peerType in 'private' | 'chat' | 'multi' | 'pair']: Partial<{[action in SendMessageAction['_']]: LangPackKey}>
    } = {
      private: {
        'sendMessageTypingAction': 'Peer.Activity.User.TypingText',
        'sendMessageUploadAudioAction': 'Peer.Activity.User.SendingFile',
        'sendMessageUploadDocumentAction': 'Peer.Activity.User.SendingFile',
        'sendMessageUploadPhotoAction': 'Peer.Activity.User.SendingPhoto',
        'sendMessageUploadVideoAction': 'Peer.Activity.User.SendingVideo',
        'sendMessageUploadRoundAction': 'Peer.Activity.User.SendingVideo',
        'sendMessageRecordVideoAction': 'Peer.Activity.User.RecordingVideo',
        'sendMessageRecordAudioAction': 'Peer.Activity.User.RecordingAudio',
        'sendMessageRecordRoundAction': 'Peer.Activity.User.RecordingVideo',
        'sendMessageGamePlayAction': 'Peer.Activity.User.PlayingGame',
        'sendMessageChooseStickerAction': 'Peer.Activity.User.ChoosingSticker',
        'sendMessageEmojiInteractionSeen': 'Peer.Activity.User.EnjoyingAnimations',
        'sendMessageChooseContactAction': 'SelectingContact',
        'sendMessageGeoLocationAction': 'SelectingLocation'
      },
      chat: {
        'sendMessageTypingAction': 'Peer.Activity.Chat.TypingText',
        'sendMessageUploadAudioAction': 'Peer.Activity.Chat.SendingFile',
        'sendMessageUploadDocumentAction': 'Peer.Activity.Chat.SendingFile',
        'sendMessageUploadPhotoAction': 'Peer.Activity.Chat.SendingPhoto',
        'sendMessageUploadVideoAction': 'Peer.Activity.Chat.SendingVideo',
        'sendMessageUploadRoundAction': 'Peer.Activity.Chat.SendingVideo',
        'sendMessageRecordVideoAction': 'Peer.Activity.Chat.RecordingVideo',
        'sendMessageRecordAudioAction': 'Peer.Activity.Chat.RecordingAudio',
        'sendMessageRecordRoundAction': 'Peer.Activity.Chat.RecordingVideo',
        'sendMessageGamePlayAction': 'Peer.Activity.Chat.PlayingGame',
        'sendMessageChooseStickerAction': 'Peer.Activity.Chat.ChoosingSticker',
        'sendMessageEmojiInteractionSeen': 'Peer.Activity.Chat.EnjoyingAnimations',
        'sendMessageChooseContactAction': 'IsSelectingContact',
        'sendMessageGeoLocationAction': 'IsSelectingLocation'
      },
      multi: {
        'sendMessageTypingAction': 'Peer.Activity.Chat.Multi.TypingText1',
        'sendMessageUploadAudioAction': 'Peer.Activity.Chat.Multi.SendingFile1',
        'sendMessageUploadDocumentAction': 'Peer.Activity.Chat.Multi.SendingFile1',
        'sendMessageUploadPhotoAction': 'Peer.Activity.Chat.Multi.SendingPhoto1',
        'sendMessageUploadVideoAction': 'Peer.Activity.Chat.Multi.SendingVideo1',
        'sendMessageUploadRoundAction': 'Peer.Activity.Chat.Multi.SendingVideo1',
        'sendMessageRecordVideoAction': 'Peer.Activity.Chat.Multi.RecordingVideo1',
        'sendMessageRecordAudioAction': 'Peer.Activity.Chat.Multi.RecordingAudio1',
        'sendMessageRecordRoundAction': 'Peer.Activity.Chat.Multi.RecordingVideo1',
        'sendMessageGamePlayAction': 'Peer.Activity.Chat.Multi.PlayingGame1',
        'sendMessageChooseStickerAction': 'Peer.Activity.Chat.Multi.ChoosingSticker1',
        'sendMessageChooseContactAction': 'Peer.Activity.Chat.Multi.TypingText1',
        'sendMessageGeoLocationAction': 'Peer.Activity.Chat.Multi.TypingText1'
      },
      pair: {
        'sendMessageTypingAction': 'Peer.Activity.Chat.Pair.TypingText',
        'sendMessageUploadAudioAction': 'Peer.Activity.Chat.Pair.SendingFile',
        'sendMessageUploadDocumentAction': 'Peer.Activity.Chat.Pair.SendingFile',
        'sendMessageUploadPhotoAction': 'Peer.Activity.Chat.Pair.SendingPhoto',
        'sendMessageUploadVideoAction': 'Peer.Activity.Chat.Pair.SendingVideo',
        'sendMessageUploadRoundAction': 'Peer.Activity.Chat.Pair.SendingVideo',
        'sendMessageRecordVideoAction': 'Peer.Activity.Chat.Pair.RecordingVideo',
        'sendMessageRecordAudioAction': 'Peer.Activity.Chat.Pair.RecordingAudio',
        'sendMessageRecordRoundAction': 'Peer.Activity.Chat.Pair.RecordingVideo',
        'sendMessageGamePlayAction': 'Peer.Activity.Chat.Pair.PlayingGame',
        'sendMessageChooseStickerAction': 'Peer.Activity.Chat.Pair.ChoosingSticker',
        'sendMessageChooseContactAction': 'Peer.Activity.Chat.Pair.TypingText',
        'sendMessageGeoLocationAction': 'Peer.Activity.Chat.Pair.TypingText'
      }
    };

    const isPair = typings.length === 2;
    const mapa = isUser ? langPackKeys.private : (isPair ? langPackKeys.pair : (typings.length > 1 ? langPackKeys.multi : langPackKeys.chat));
    let action = typing.action;

    if(typings.length > 1) {
      const s: any = {};
      typings.forEach((typing) => {
        const type = typing.action._;
        if(s[type] === undefined) s[type] = 0;
        ++s[type];
      });

      if(Object.keys(s).length > 1) {
        action = {
          _: 'sendMessageTypingAction'
        };
      }
    }

    const langPackKey = mapa[action._];
    if(!langPackKey) {
      return;
    }

    let args: any[] | undefined;
    if(peerId.isAnyChat()) {
      const peerTitles = typings.slice(0, isPair ? 2 : 1).map((typing) => {
        const peerTitle = new PeerTitle();
        const promise = typing.userId !== undefined ?
          peerTitle.update({peerId: typing.userId.toPeerId(false), onlyFirstName: true}) :
          Promise.resolve();
        return {peerTitle, promise};
      });

      args = peerTitles.map(({peerTitle}) => peerTitle.element);
      if(!isPair) {
        args.push(typings.length - 1);
      }

      await Promise.all(peerTitles.map(({promise}) => promise));
    }

    if(!container) {
      container = document.createElement('span');
      container.classList.add('online', 'peer-typing-container');
    }

    container.classList.toggle('peer-typing-flex', action._ === 'sendMessageChooseStickerAction' || action._ === 'sendMessageEmojiInteractionSeen');

    let typingElement = container.firstElementChild as HTMLElement;
    if(!typingElement) {
      typingElement = this.getTypingElement(action);
      container.prepend(typingElement);
    } else {
      if(typingElement.dataset.action !== action._) {
        typingElement.replaceWith(this.getTypingElement(action));
      }
    }

    if(action._ === 'sendMessageEmojiInteractionSeen') {
      if(args) {
        args.pop();
      } else {
        args = [];
      }

      const span = htmlToSpan(wrapEmojiText(action.emoticon));
      args.push(span);
    }

    const descriptionElement = i18n(langPackKey, args);
    descriptionElement.classList.add('peer-typing-description');

    if(container.childElementCount > 1 && container.lastElementChild) container.lastElementChild.replaceWith(descriptionElement);
    else container.append(descriptionElement);

    return container;
  }

  private async getChatStatus(chatId: ChatId, noTyping?: boolean): Promise<AckedResult<HTMLElement>> {
    const managers = bindManagersToSession(this.managers);
    const typingEl = noTyping ? undefined : await this.getPeerTyping(chatId.toPeerId(true));
    if(typingEl) {
      return {cached: true, result: Promise.resolve(typingEl)};
    }

    const chatFullResult = await managers.acknowledged.appProfileManager.getChatFull(chatId);
    const dooo = async(chatFull: ChatFull) => {
      let [subtitle, onlinesResult] = await Promise.all([
        getChatMembersString(chatId, undefined, undefined, undefined, chatFull),
        managers.acknowledged.appProfileManager.getOnlines(chatId)
      ]);

      return {
        cached: onlinesResult.cached,
        // * the number of members is shown even when that of those online is refused
        result: onlinesResult.result.catch(() => 0).then((onlines) => {
          if(onlines > 1) {
            const span = document.createElement('span');

            span.append(...join([subtitle, i18n('OnlineCount', [numberThousandSplitter(onlines)])], false));
            subtitle = span;
          }

          return subtitle;
        })
      };
    };

    const result = chatFullResult.result.then(dooo);
    return {
      cached: chatFullResult.cached ? (await result).cached : chatFullResult.cached,
      result: result.then((r) => r.result)
    };
  }

  private async getUserStatus(userId: UserId, ignoreSelf?: boolean, inProfile?: boolean) {
    const result: AckedResult<HTMLElement | undefined> = {
      cached: true,
      result: Promise.resolve(undefined)
    };

    const user = await this.managers.appUsersManager.getUser(userId);
    if(!user || (user.pFlags.self && !ignoreSelf)) {
      return result;
    }

    const subtitle = getUserStatusString(user, inProfile);

    if(!user.pFlags.support) {
      let typingEl = await this.getPeerTyping(userId.toPeerId());
      if(!typingEl && !user.pFlags.bot && user.status?._ === 'userStatusOnline') {
        typingEl = document.createElement('span');
        typingEl.classList.add('online');
        typingEl.append(subtitle);
      }

      if(typingEl) {
        result.result = Promise.resolve(typingEl);
        return result;
      }
    }

    result.result = Promise.resolve(subtitle);
    return result;
  }

  private async getPeerStatus(peerId: PeerId, ignoreSelf?: boolean, noTyping?: boolean, inProfile?: boolean) {
    if(!peerId) return;
    let promise: Promise<AckedResult<HTMLElement | undefined>>;
    if(peerId.isAnyChat()) {
      promise = this.getChatStatus(peerId.toChatId(), noTyping);
    } else {
      promise = this.getUserStatus(peerId.toUserId(), ignoreSelf, inProfile);
    }

    return promise;
  }

  public async setPeerStatus(options: {
    peerId: PeerId,
    element: HTMLElement,
    needClear: boolean,
    useWhitespace: boolean,
    middleware: () => boolean,
    ignoreSelf?: boolean,
    noTyping?: boolean,
    inProfile?: boolean,
    resize?: boolean
  }) {
    const {peerId, element, needClear, useWhitespace, middleware, ignoreSelf, noTyping, inProfile, resize} = options;

    if(!needClear) {
      // not the one still fading out after the last activity (`crossfadeContent`)
      const typingContainer = element.querySelector(':scope > .peer-typing-container') as HTMLElement;
      if(typingContainer && await this.getPeerTyping(peerId, typingContainer)) {
        return;
      }
    }

    const result = await this.getPeerStatus(peerId, ignoreSelf, noTyping, inProfile);
    if(!middleware()) {
      return;
    }

    const set = async() => {
      const subtitle = result && await result.result;
      if(!middleware()) {
        return;
      }

      return () => {
        const content = subtitle || placeholder;
        const isReworded = getStatusWording(typeof(content) === 'string' ? [] : [content]) !==
          getStatusWording(element.childNodes);
        if(needClear === false && !isReworded && subtitle && element.childNodes.length === 1 &&
          subtitle.isEqualNode(element.firstChild)) {
          const intl = I18n.weakMap.get(subtitle);
          if(intl instanceof I18n.IntlElement && !intl.args?.length) return;
        }

        crossfadeContent(
          element,
          content,
          needClear !== false ? 'replace' : isReworded ? 'crossfade' : 'update',
          {resize, duration: STATUS_CROSSFADE_DURATION}
        );
      };
    };

    const placeholder = useWhitespace ? NBSP : '';
    if(!result || result.cached || needClear === undefined) {
      return set();
    } else if(needClear) {
      return () => {
        element.textContent = placeholder;
        return set().then((callback) => callback?.());
      };
    }

    // * dropped, it would leave "typing" on screen after the typing has ended; someone may type again while it is on its way
    const callback = await set().catch(noop);
    if(callback && (noTyping || !await this.getPeerTyping(peerId)) && middleware()) return callback;
  }

  public setChoosingStickerTyping(cancel: boolean) {
    // the stickers helper hides after a transition: its chat can be closed by then (an account switch)
    const {chat} = this;
    if(!chat?.peerId || chat.input?.sendAsPeerId?.isAnyChat()) {
      return;
    }

    chat.managers.appMessagesManager.setTyping(chat.peerId, {_: cancel ? 'sendMessageCancelAction' : 'sendMessageChooseStickerAction'}, undefined, chat.threadId);
  }

  public isSamePeer(options1: TypedChatTarget, options2: typeof options1) {
    return isSameChatTarget(options1, options2) &&
      (options1.type !== ChatType.Static && options2.type !== ChatType.Static) &&
      (options1.type !== ChatType.Logs && options2.type !== ChatType.Logs) &&
      (typeof(options1.type) !== typeof(options2.type) || options1.type === options2.type);
  }

  public giftPremium(peerId: PeerId) {
    this.managers.appPaymentsManager.getPremiumGiftCodeOptions().then((giftCodeOptions) => {
      showGiftPremiumPopup(
        peerId,
        giftCodeOptions.filter((option) => option.users === 1 && option.currency !== STARS_CURRENCY)
      );
    });
  }

  public requestPhone(options: RequestPhoneOptions) {
    return requestPhone({...options, managers: bindManagersToSession(this.managers)});
  }

  public async requestLocation(options: Pick<MessageSendingParams, 'peerId' | 'threadId' | 'replyToMsgId'>) {
    // the account session asked: a switch to another account while the browser finds the position leaves it there
    const managers = bindManagersToSession(this.managers);
    try {
      await confirmationPopup({
        titleLangKey: 'ShareYouLocationTitle',
        descriptionLangKey: 'ShareYouLocationInfo',
        button: {
          langKey: 'OK'
        }
      });
    } catch{
      return;
    }

    let position: GeolocationPosition;
    try {
      position = await new Promise<GeolocationPosition>((resolve, reject) => {
        navigator.geolocation.getCurrentPosition(resolve, reject, {timeout: 10_000});
      });
    } catch{
      toastNew({langPackKey: 'ShareYouLocationUnable'});
      return;
    }

    const {latitude: lat, longitude: long, accuracy} = position.coords;
    const accuracy_radius = accuracy ? Math.round(accuracy) : undefined;
    return managers.appMessagesManager.sendOther({
      ...options,
      inputMedia: {
        _: 'inputMediaGeoPoint',
        geo_point: {_: 'inputGeoPoint', lat, long, accuracy_radius}
      },
      geoPoint: {_: 'geoPoint', lat, long, access_hash: 0, accuracy_radius}
    });
  }

  public async initGifting() {
    const managers = bindManagersToSession(this.managers);
    const appConfig = await managers.apiManager.getAppConfig();
    if(!appConfig.premium_bot_username) {
      return;
    }

    const user = await managers.appUsersManager.resolveUsername(appConfig.premium_bot_username);
    const peerId = user.id.toPeerId(false);
    managers.appMessagesManager.sendText({peerId, text: '/gift'});
    this.setInnerPeer({peerId});
  }

  /** The taps play here too, and the other side is told the user is watching, only where the user is: the window has their attention (tdesktop plays them in an active window), nothing covers the chat, the message is in sight */
  public onPeerTypings({peerId, typings}: BroadcastEvents['peer_typings']) {
    const chat = this.chat;
    if(
      !chat ||
      chat.peerId !== peerId ||
      idleController.isIdle ||
      overlayCounter.isOverlayActive || (
        mediaSizes.activeScreen === ScreenSize.mobile &&
        this.tabId !== APP_TABS.CHAT
      )
    ) {
      return;
    }

    const action = typings.find(
      (typing): typing is UserTyping & {action: SendMessageAction.sendMessageEmojiInteraction} => {
        return typing.action?._ === 'sendMessageEmojiInteraction';
      }
    )?.action;
    if(!action) {
      return;
    }

    const bubble = chat.bubbles.getBubble(peerId, action.msg_id);
    if(!bubble?.classList.contains('emoji-big') || !getVisibleRect(bubble, chat.bubbles.scrollable.container)) {
      return;
    }

    const stickerWrapper = bubble.querySelector<HTMLElement>('.media-sticker-wrapper:not(.bubble-hover-reaction-sticker):not(.reaction-sticker)');
    if(!stickerWrapper) {
      return;
    }

    let data: SendMessageEmojiInteractionData | undefined;
    try {
      data = JSON.parse(action.interaction.data);
    } catch{}

    let lastDelay = -Infinity;
    for(const {t} of Array.isArray(data?.a) ? data.a : []) {
      const delay = Math.round(t * 1000);
      if(!(delay >= 0 && delay <= EMOJI_INTERACTION_MAX_DELAY && delay - lastDelay >= EMOJI_INTERACTION_MIN_INTERVAL)) {
        continue;
      }

      lastDelay = delay;
      setTimeout(() => {
        simulateClickEvent(stickerWrapper);
      }, delay);
    }

    // told once something plays, as tdesktop tells it when the first tap starts
    if(lastDelay < 0) {
      return;
    }

    this.managers.appMessagesManager.setTyping(peerId, {
      _: 'sendMessageEmojiInteractionSeen',
      emoticon: action.emoticon
    });
  }

  public onEmojiStickerClick = async({event, container, managers, peerId, middleware}: {
    event: Event,
    container: HTMLElement,
    managers: AppManagers,
    peerId: PeerId,
    middleware: Middleware
  }) => {
    cancelEvent(event);

    const bubble = findUpClassName(container, 'bubble');
    const emoji = container.dataset.stickerEmoji;

    const animation = !container.classList.contains('custom-emoji') ? lottieLoader.getAnimation(container) : undefined;
    if(animation?.paused) {
      const doc = emoji ? await managers.appStickersManager.getAnimatedEmojiSoundDocument(emoji) : undefined;
      if(doc) {
        if(!middleware()) {
          return false;
        }

        const audio = document.createElement('audio');
        audio.style.display = 'none';
        container.parentElement?.append(audio);
        let cleaned = false;
        let unpin: (() => void) | undefined;
        const cleanup = () => {
          if(cleaned) {
            return;
          }

          cleaned = true;
          clearMediaElementSource(audio);
          audio.remove();
          unpin?.();
        };
        middleware.onClean(cleanup);
        audio.addEventListener('ended', cleanup, {once: true});

        try {
          const url = await appDownloadManager.downloadMediaURL({media: doc});
          if(!middleware()) {
            cleanup();
            return false;
          }

          unpin = pinObjectURL(url);
          audio.src = url;
          safePlay(audio);
          await onMediaLoad(audio, undefined, true);
        } catch(err) {
          cleanup();
        }
      }

      animation.autoplay = true;
      animation.restart();
    }

    if(!emoji || !peerId.isUser() || !liteMode.isAvailable('effects_emoji')) {
      return false;
    }

    const activeAnimations: Set<{}> = (container as any).activeAnimations ??= new Set();
    if(activeAnimations.size >= EMOJI_INTERACTION_MAX_EFFECTS) {
      return true;
    }

    const doc = await managers.appStickersManager.getAnimatedEmojiSticker(emoji, true);
    if(!doc) {
      return false;
    }

    // counted again: the presses that came while this one waited for the sticker may have started theirs
    if(activeAnimations.size >= EMOJI_INTERACTION_MAX_EFFECTS) {
      return true;
    }

    const data: SendMessageEmojiInteractionData = (container as any).emojiData ??= {
      a: [],
      v: 1
    };

    const sendInteractionThrottled: () => void = (container as any).sendInteractionThrottled ??= throttle(() => {
      const length = data.a.length;
      if(!length) {
        return;
      }

      const firstTime = data.a[0].t;

      data.a.forEach((a) => {
        a.t = (a.t - firstTime) / 1000;
      });

      // the chat the sticker is in: when the throttle fires, the open one can be another, or none
      if(!middleware()) {
        return;
      }

      const threadId = this.chat?.peerId === peerId ? this.chat.threadId : undefined;

      const bubble = findUpClassName(container, 'bubble');
      const mid = bubble?.dataset.mid ? getServerMessageId(+bubble.dataset.mid) : undefined;
      if(mid !== undefined) {
        managers.appMessagesManager.setTyping(peerId, {
          _: 'sendMessageEmojiInteraction',
          msg_id: mid,
          emoticon: emoji,
          interaction: {
            _: 'dataJSON',
            data: JSON.stringify(data)
          }
        }, true, threadId);
      }

      data.a.length = 0;
    }, 1000, false);

    const o = {};
    activeAnimations.add(o);

    const isOut = bubble ? bubble.classList.contains('is-out') : undefined;
    // the bubble's physical side: outgoing ones sit on the left of a right-to-left chat
    const isOnRight = !!isOut !== I18n.getIsRTL();
    const {animationDiv} = wrapStickerAnimation({
      doc,
      middleware,
      side: isOnRight ? 'right' : 'left',
      size: 360,
      target: container,
      play: true,
      withRandomOffset: true,
      onUnmount: () => {
        activeAnimations.delete(o);
      },
      scrollable: this.chat.bubbles.scrollable
    });

    if(isOut !== undefined && !isOnRight) {
      animationDiv.classList.add('reflect-x');
    }

    // using a trick here: simulated event from interlocutor's interaction won't fire ours
    if(event.isTrusted) {
      data.a.push({
        i: 1,
        t: Date.now()
      });

      sendInteractionThrottled();
    }

    return true;
  }
}

// made once: a hot update keeps it and moves it onto the edited class (see @helpers/hotRegistry)
const appImManager = new AppImManager();
MOUNT_CLASS_TO && (MOUNT_CLASS_TO.appImManager = appImManager);
registerHotReloadGuard({appImManager});
export default appImManager;

if(import.meta.hot) import.meta.hot.accept();
