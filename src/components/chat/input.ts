import RichMessageInput, {RichMessageInputController} from '@components/richMessageInput';
import type {RichMediaUploadServices} from '@components/richMessageInput/media';
import createAiEditorContext from '@components/chat/inputState/createAiEditorContext';
import setAriaDisabled from '@helpers/dom/setAriaDisabled';
import {
  AiSendStyle,
  formatAiSendStyleLabel,
  getAiSendStyleOfChatStyle,
  hasTextToRewrite,
  isSameAiSendStyle
} from '@components/chat/aiSendStyles';
import getAiEditorRequest from '@components/richMessageInput/aiRequest';
import type {ComposeMessageWithAiResult} from '@appManagers/aiTonesManager';
import AiSendSparkles from '@components/chat/aiSendSparkles';
import AiRewriteEffect from '@components/chat/aiRewriteEffect';
import AiSendFlight from '@components/chat/aiSendFlight';
import liteMode from '@helpers/liteMode';
import {appState} from '@stores/appState';
import {unwrap} from 'solid-js/store';
import anchorCallback from '@helpers/dom/anchorCallback';
import type {MyDocument} from '@appManagers/appDocsManager';
import getDocumentInput from '@appManagers/utils/docs/getDocumentInput';
import sliceMessageEntities from '@helpers/sliceMessageEntities';
import type {MyDraftMessage} from '@appManagers/appDraftsManager';
import type {AppMessagesManager, MessageForwardParams, MessageSendingParams, MyMessage, SuggestedPostPayload} from '@appManagers/appMessagesManager';
import type Chat from '@components/chat/chat';
import type {AppImManager} from '@lib/appImManager';
import IS_TOUCH_SUPPORTED from '@environment/touchSupport';
import Modes from '@config/modes';
import ChatRecording from '@components/chat/recording/chatRecording';
import {ButtonMenuItemOptions, ButtonMenuItemOptionsVerifiable, ButtonMenuSync} from '@components/buttonMenu';
import emoticonsDropdown, {EmoticonsDropdown} from '@components/emoticonsDropdown';
import showNewMediaPopup, {getCurrentNewMediaPopup} from '@components/popups/newMedia';
import isBirthdayOnDate from '@helpers/date/isBirthdayOnDate';
import {toast, toastNew} from '@components/toast';
import {
  MessageEntity,
  DraftMessage,
  WebPage,
  Message,
  UserFull,
  BotMenuButton,
  MessageMedia,
  InputReplyTo,
  Chat as MTChat,
  User,
  ChatFull,
  Dialog,
  TextWithEntities,
  GlobalPrivacySettings,
  RichMessage,
  InputMedia,
  AttachMenuBot
} from '@layer';
import StickersHelper from '@components/chat/stickersHelper';
import ChatInputPlate, {CHAT_INPUT_PLATE_SINGLE_CLASS} from '@components/chat/controlPlate';
import NewsChannelControls from '@components/news/channelControls';
import {isNewsChannel} from '@components/news/membership';
import {isNewsAvailable} from '@components/news/access';
import showSendGiftPopup from '@components/popups/sendGift';
import ButtonIcon from '@components/buttonIcon';
import ButtonMenuToggle from '@components/buttonMenuToggle';
import ListenerSetter from '@helpers/listenerSetter';
import Button, {replaceButtonIcon} from '@components/button';
import showScheduleSendingPopup, {refuseScheduleTimeInPast, ScheduleSendingPopupOptions} from '@components/popups/scheduleSendingPopup';
import SendMenu from '@components/chat/sendContextMenu';
import rootScope from '@lib/rootScope';
import showPinMessagePopup from '@components/popups/unpinMessage';
import tsNow from '@helpers/tsNow';
import noop from '@helpers/noop';
import mediaSizes from '@helpers/mediaSizes';
import appNavigationController, {NavigationItem} from '@components/appNavigationController';
import {IS_MOBILE, IS_MOBILE_SAFARI} from '@environment/userAgent';
import I18n, {FormatterArguments, i18n, join, LangPackKey} from '@lib/langPack';
import {
  AttachedMediaType,
  canUploadAsWhenEditing,
  generateTail,
  getMediaTypeForMessage,
  shouldUseReplaceMediaIcon,
  slowModeTimer
} from '@components/chat/utils';
import findUpClassName from '@helpers/dom/findUpClassName';
import ButtonCorner from '@components/buttonCorner';
import blurActiveElement from '@helpers/dom/blurActiveElement';
import cancelEvent from '@helpers/dom/cancelEvent';
import cancelSelection from '@helpers/dom/cancelSelection';
import {attachClickEvent} from '@helpers/dom/clickEvent';
import isInputEmpty from '@helpers/dom/isInputEmpty';
import isSendShortcutPressed from '@helpers/dom/isSendShortcutPressed';
import placeCaretAtEnd from '@helpers/dom/placeCaretAtEnd';
import getRichValueWithCaret from '@helpers/dom/getRichValueWithCaret';
import getVisibleRect from '@helpers/dom/getVisibleRect';
import classifyInputKeyup from '@helpers/dom/classifyInputKeyup';
import isPlausibleEmojiQuery from '@components/chat/isPlausibleEmojiQuery';
import EmojiHelper from '@components/chat/emojiHelper';
import CommandsHelper from '@components/chat/commandsHelper';
import AutocompleteHelperController from '@components/chat/autocompleteHelperController';
import AutocompleteHelper from '@components/chat/autocompleteHelper';
import MentionsHelper from '@components/chat/mentionsHelper';
import fixSafariStickyInput from '@helpers/dom/fixSafariStickyInput';
import ReplyKeyboard from '@components/chat/replyKeyboard';
import {KEYBOARD_DURATION} from '@components/chat/keyboardTiming';
import {canSlideComposer, slideComposer} from '@components/chat/composerSlide';
import InlineHelper from '@components/chat/inlineHelper';
import debounce, {DebounceReturnType} from '@helpers/schedulers/debounce';
import {putPreloader} from '@components/putPreloader';
import SetTransition from '@components/singleTransition';
import PeerTitle from '@components/peerTitle';
import {fastRaf} from '@helpers/schedulers';
import indexOfAndSplice from '@helpers/array/indexOfAndSplice';
import showDeleteMessagesPopup from '@components/popups/deleteMessages';
import fixSafariStickyInputFocusing, {IS_STICKY_INPUT_BUGGED} from '@helpers/dom/fixSafariStickyInputFocusing';
import showPeerPopup from '@components/popups/peer';
import {BOT_START_PARAM, GENERAL_TOPIC_ID, HIDDEN_PEER_ID, NULL_PEER_ID, REPLIES_PEER_ID, SEND_WHEN_ONLINE_TIMESTAMP, SERVICE_PEER_ID} from '@appManagers/constants';
import DropdownHover from '@helpers/dropdownHover';
import {positionMenuTrigger} from '@helpers/positionMenu';
import {getAppWindow, getOverlayRoot} from '@helpers/appWindow';
import findUpTag from '@helpers/dom/findUpTag';
import toggleDisability from '@helpers/dom/toggleDisability';
import callbackify from '@helpers/callbackify';
import ChatBotCommands from '@components/chat/botCommands';
import copy from '@helpers/object/copy';
import getEmojiEntityFromEmoji from '@lib/richTextProcessor/getEmojiEntityFromEmoji';
import {splitGraphemesPlain} from '@lib/richTextProcessor/graphemes';
import {matchUrlProtocolText} from '@lib/richTextProcessor/matchUrlProtocol';
import mergeEntities from '@lib/richTextProcessor/mergeEntities';
import parseEntities from '@lib/richTextProcessor/parseEntities';
import getEmojisInText from '@lib/richTextProcessor/getEmojisInText';
import parseMarkdown from '@lib/richTextProcessor/parseMarkdown';
import preventInlineBotQuery from '@lib/richTextProcessor/preventInlineBotQuery';
import trimRichText from '@lib/richTextProcessor/trimRichText';
import draftTextWithEntities from '@lib/richTextProcessor/draftTextWithEntities';
import wrapMessageForReply from '@components/wrappers/messageForReply';
import getServerMessageId from '@appManagers/utils/messageId/getServerMessageId';
import {AppManagers} from '@lib/managers';
import contextMenuController from '@helpers/contextMenuController';
import {emojiFromCodePoints} from '@vendor/emoji';
import {modifyAckedPromise} from '@helpers/modifyAckedResult';
import ChatSendAs from '@components/chat/sendAs';
import filterAsync from '@helpers/array/filterAsync';
import InputFieldAnimated from '@components/inputFieldAnimated';
import getStickerEffectThumb from '@appManagers/utils/stickers/getStickerEffectThumb';
import {STICKERS_POPUP_KIND} from '@components/popups/stickers';
import PopupElementTsx from '@components/popups/indexTsx';
import {DATE_PICKER_POPUP_KIND} from '@components/popups/datePicker';
import overlayCounter from '@helpers/overlayCounter';
import wrapPeerTitle from '@components/wrappers/peerTitle';
import wrapReply from '@components/wrappers/reply';
import wrapStarsAmount from '@components/wrappers/starsAmount';
import {getEmojiFromElement} from '@components/emoticonsDropdown/tabs/emoji';
import RichInputHandler from '@helpers/dom/richInputHandler';
import draftsAreEqual from '@appManagers/utils/drafts/draftsAreEqual';
import isWebPageMediaSmall from '@appManagers/utils/webPage/isWebPageMediaSmall';
import wrapEmojiText from '@lib/richTextProcessor/wrapEmojiText';
import wrapEmojiTextSpan from '@lib/richTextProcessor/wrapEmojiTextSpan';
import {ObjectURLScope} from '@helpers/objectUrlScope';
import attachMenuBotMatchesPeer from '@appManagers/utils/attachMenuBots/attachMenuBotMatchesPeer';
import getAttachMenuBotIcon from '@appManagers/utils/attachMenuBots/getAttachMenuBotIcon';
import {resolveRichMessageLimits, type RichMessageValidationResult} from '@appManagers/utils/richMessage/validateRichMessage';
import forEachReverse from '@helpers/array/forEachReverse';
import {MARKDOWN_ENTITIES} from '@lib/richTextProcessor';
import {
  RICH_MESSAGE_AUDIO_FILE_EXTENSIONS_SUPPORTED,
  RICH_MESSAGE_AUDIO_MIME_TYPES_SUPPORTED
} from '@environment/audioMimeTypeSupport';
import IMAGE_MIME_TYPES_SUPPORTED from '@environment/imageMimeTypesSupport';
import VIDEO_MIME_TYPES_SUPPORTED from '@environment/videoMimeTypesSupport';
import {ChatRights} from '@appManagers/appChatsManager';
import {POSTING_NOT_ALLOWED_MAP} from '@components/chat/postingNotAllowedMap';
import getPeerActiveUsernames from '@appManagers/utils/peers/getPeerActiveUsernames';
import getChatMembershipAction from '@appManagers/utils/chats/getChatMembershipAction';
import replaceContent from '@helpers/dom/replaceContent';
import getTextWidth from '@helpers/canvas/getTextWidth';
import {FontFullBold} from '@config/font';
import {ChatType, isNonHistoryChatType} from './chatType';
import deferredPromise, {CancellablePromise} from '@helpers/cancellablePromise';
import idleController from '@helpers/idleController';
import getFileMimeType from '@helpers/files/getFileMimeType';
import Icon from '@components/icon';
import {createSendGlyph} from '@components/chat/sendGlyph';
import {setBadgeCount} from '@helpers/setBadgeContent';
import createBadge from '@helpers/createBadge';
import deepEqual from '@helpers/object/deepEqual';
import MarkupTooltip from '@components/chat/markupTooltip';
import showPickUserPopup, {showReplyPickerPopup} from '@components/popups/pickUser';
import {canShareContact} from '@components/shareContact';
import getPeerId from '@appManagers/utils/peers/getPeerId';
import {isSavedDialog} from '@appManagers/utils/dialogs/isDialog';
import getFwdFromName from '@appManagers/utils/messages/getFwdFromName';
import getMessageThreadId from '@appManagers/utils/messages/getMessageThreadId';
import forwardKeepsAuthor from '@appManagers/utils/messages/forwardKeepsAuthor';
import apiManagerProxy from '@lib/apiManagerProxy';
import showTooltip from '@components/tooltip';
import createContextMenu from '@helpers/dom/createContextMenu';
import {Accessor, createComponent, createEffect, createRoot, createSignal, on, onCleanup, Setter} from 'solid-js';
import {unwrapSolidElement, wrapSolidComponent} from '@helpers/solid/wrapSolidComponent';
import {AGENT_COMPOSER_TOOLBAR_HEIGHT, AgentModelChip, attachAgentModelMenu} from '@components/chat/agent/agentComposer';
import {AGENT_API_AVAILABLE} from '@components/chat/agent/agentChat';
import SelectedEffect from '@components/chat/selectedEffect';
import windowSize from '@helpers/windowSize';
import formatStarsAmount from '@appManagers/utils/payments/formatStarsAmount';
import accumulate from '@helpers/array/accumulate';
import splitStringByLength from '@helpers/string/splitStringByLength';
import PaidMessagesInterceptor, {PAYMENT_REJECTED} from '@components/chat/paidMessagesInterceptor';
import asyncThrottle from '@helpers/schedulers/asyncThrottle';
import focusInput from '@helpers/dom/focusInput';
import {setDirection} from '@helpers/dom/setInnerHTML';
import showChecklistPopup from '@components/popups/checklist';
import assumeType from '@helpers/assumeType';
import {formatFullSentTime} from '@helpers/date';
import useStars from '@stores/stars';
import SolidJSHotReloadGuardProvider, {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {makeMessageMediaInputForSuggestedPost} from '@appManagers/utils/messages/makeMessageMediaInput';
import showFrozenPopup from '@components/popups/frozen';
import {wrapAsyncClickHandler} from '@helpers/wrapAsyncClickHandler';
import {setPeerColorToElement} from '@components/peerColors';
import getMainGroupedMessage from '@lib/appManagers/utils/messages/getMainGroupedMessage';
import AttachMenuButton from './attachMenuButton';
import appDownloadManager, {DownloadBlob} from '@lib/appDownloadManager';
import {canEditMessageMediaWithEditor, getEditMediaLangKey, getOpenMediaPayload, getSourceSize} from './editMessageMedia';
import pause from '@helpers/schedulers/pause';
import {Middleware, getMiddleware, MiddlewareHelper} from '@helpers/middleware';
import {getManagersSession, isSessionLeaving} from '@lib/accounts/getCurrentAccount';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import {createAutoDeleteIcon} from '@components/autoDeleteIcon';
import compareUint8Arrays from '@helpers/bytes/compareUint8Arrays';
import {LocalTextWithEntities, LocalTextWithOptionalEntities} from '@types';
import createChatInputState, {ChatInputState} from './inputState';
import {ChatInputEditor, ChatInputEditorInputEvent, ChatInputRichMessage} from './inputEditor';
import {getChatInputEditor} from './inputEditor/registry';
import showMediaUploadingError from '@components/chat/inputEditor/showMediaUploadingError';
import canSafelyEditRichMessage from './inputEditor/richMessageEditability';
import {getAttachRichMediaTarget, RichMediaItemInsertAction} from '@components/chat/inputEditor/mediaPaste';
import {entitiesFittingPlainMessage} from '@components/chat/inputEditor/model';
import {flattenRichMessageContent, getInputReplyQuote, richMessageToPlainMessage} from '@lib/richMessage';
import {getReplyQuote} from '@lib/richQuote';
import {canShowAttachMenuAction} from '@components/chat/inputEditor/attachMenuPolicy';
import type {RichMessageAttachMenuAction} from '@components/chat/inputEditor/attachMenuPolicy';
import {getRichMessageMediaRequiredRight} from '@helpers/files/richMessageMediaInsertPolicy';
import {SupportedMediaType} from '@components/popups/createPoll/storeContext';
import {runWithHotReloadGuard} from '@lib/solidjs/runWithHotReloadGuard';
import isEphemeralMessage from '@appManagers/utils/messages/isEphemeralMessage';
import isMentionUnread, {isMentionReadOnSight} from '@appManagers/utils/messages/isMentionUnread';
import resolveEphemeralCommand, {
  EphemeralCommandCandidate,
  EphemeralCommandResolution
} from '@appManagers/utils/bots/resolveEphemeralCommand';
import generatePremiumIcon from '@components/generatePremiumIcon';
import deriveEditorDraftContent from '@components/chat/inputEditor/draftContent';
import captureInputContent from '@components/chat/inputEditor/captureInputContent';
import {getFieldDocumentRevision} from '@components/chat/inputEditor/reload';
import {ChatTarget, getChatTarget, getChatTargetKey, isSameChatTarget, TypedChatTarget} from '@components/chat/chatTarget';
import captureChatSending from '@components/chat/captureChatSending';
import getMessagesByPeers from '@components/chat/getMessagesByPeers';
import getRichMessagePostingChoice from '@components/chat/inputEditor/richMessagePostingChoice';
import {APP_TABS} from '@lib/appColumns';
import verifyMenuItem from '@helpers/verifyMenuItem';
import {isWalletAvailable, isWalletReleased} from '@lib/wallet/release';
import toastError from '@components/toastError';
import matchInlineBotQuery from '@components/chat/matchInlineBotQuery';
import {getServerTime} from '@stores/serverTime';
import {usePeer} from '@stores/peers';
import {hasEnoughBoosts} from '@appManagers/utils/chats/hasRights';
import eachSecond from '@helpers/eachSecond';
import ComposerDictation from '@components/chat/dictation';
import {hotHostsBy, hotListen} from '@helpers/hotModule';

const HOT_CHAT_INPUTS = import.meta.hot ? [] as ChatInput[] : null;
let botCommandsListId = 0;

function showRichMessageValidationError(validation: RichMessageValidationResult) {
  if(validation.valid) return false;

  const {limits, metrics} = validation;
  const error = validation.error;
  if(error === 'empty' || error === 'content' || error === 'unsupported' || error === 'invalid') {
    toastNew({langPackKey: 'RichMessage.Error.UnsupportedContent'});
    return true;
  }
  const details = error === 'length' ? [metrics.textLength, limits.lengthLimit] :
    error === 'blocks' ? [metrics.blockCount, limits.maxBlocks] :
    error === 'depth' ? [metrics.maxDepth, limits.maxDepth] :
    error === 'media' ? [metrics.mediaCount, limits.maxMedia] :
    error === 'size' ? [metrics.serializedSize, limits.serializedSizeLimit] :
    [metrics.maxTableColumns, limits.maxTableColumns];
  const key = error === 'length' ? 'RichMessage.Error.TooLong' :
    error === 'blocks' ? 'RichMessage.Error.TooManyBlocks' :
    error === 'depth' ? 'RichMessage.Error.TooDeep' :
    error === 'media' ? 'RichMessage.Error.TooManyMedia' :
    error === 'size' ? 'RichMessage.Error.TooLarge' :
    'RichMessage.Error.TooManyTableColumns';
  toastNew({langPackKey: key, langPackArguments: details});
  return true;
}

if(import.meta.hot) {
  import.meta.hot.accept('./inputState', (newModule) => {
    if(!newModule) return;
    const create = (newModule as unknown as typeof import('./inputState')).default;
    HOT_CHAT_INPUTS!.forEach((input) => input.reloadInputState(create));
  });
}

const REPLY_IN_TOPIC = false;
export const CHAT_INPUT_BASE_HEIGHT = 48;

// a media caption stays a caption: only a message without media (a link preview aside) is edited into a rich one, and a
// suggested post's media is checked apart (`suggestedPost.hasMedia`)
const canEditIntoRichMessage = (message: Message.message) => !message.media || message.media._ === 'messageMediaWebPage';

type ChatInputHelperType = 'edit' | 'webpage' | 'forward' | 'reply' | 'suggested';

type ChatInputOffset = {type: 'commands' | 'as' | null, forwards: boolean};
type ChatSendBtnIcon = 'send' | 'record' | 'record-video' | 'edit' | 'schedule' | 'forward' | 'stop' | 'slowmode';
type SendingFlags = Pick<ChatInput, 'scheduleDate' | 'scheduleRepeatPeriod' | 'sendSilent' | 'sendWithoutAiStyle'>;
// * `saveRevision`: the field's saves as the send left it - a save after it is of the next message, not of the clear
type OwnSend = {clears: number, until: number, saveRevision: number};
const OWN_DRAFT_CLEAR_TIMEOUT = 30e3;
type ChatInputAttachMenuButton = ButtonMenuItemOptionsVerifiable & {
  richMessageAction?: RichMessageAttachMenuAction
};

export type ForwardDrops = Pick<MessageForwardParams, 'dropAuthor' | 'dropCaptions'>;

export type ChatInputReplyTo = Pick<MessageSendingParams, 'replyToMsgId' | 'replyToQuote' | 'replyToPollOption' | 'replyToStoryId' | 'replyToPeerId' | 'replyToMonoforumPeerId'>;

const hasSlowMode = (chat: MTChat.channel) => chat.pFlags.slowmode_enabled && !chat.pFlags.creator && !chat.admin_rights;
const slowModeLeft = (until?: number) => Math.max(0, (until || 0) - getServerTime());

const CLASS_NAME = 'chat-input';
const PEER_EXCEPTIONS = new Set<ChatType>([ChatType.Scheduled, ChatType.Stories, ChatType.Saved, ChatType.Welcome]);
const DRAFT_CHAT_TYPES = new Set<ChatType>([ChatType.Chat, ChatType.Discussion, ChatType.Search]);

// * edits left unfinished, as Desktop keeps them: a draft on the server names no edited message, and holds the next one
const editDrafts = new Map<string, {mid: number, draft: MyDraftMessage}>();
hotListen(import.meta.hot, rootScope, 'account_switched', () => editDrafts.clear());

const getLinks = (text: string, entities: MessageEntity[] = []) => entities
.filter((entity): entity is MessageEntity.messageEntityUrl | MessageEntity.messageEntityTextUrl => (
  entity._ === 'messageEntityUrl' || entity._ === 'messageEntityTextUrl'
))
.map((entity) => {
  const isTextUrl = entity._ === 'messageEntityTextUrl';
  const url = isTextUrl ? entity.url : text.slice(entity.offset, entity.offset + entity.length);
  const withoutProtocol = !isTextUrl && !matchUrlProtocolText(url);
  return {url, withoutProtocol, isLookedUp: isTextUrl || withoutProtocol || /^https?:\/\//i.test(url)};
});

/** Of Saved Messages shown as chats, the only one with a field: its draft is Saved Messages' own, as on Android (`computeDraftThreadId`) */
const isMyNotes = ({type, peerId, threadId}: TypedChatTarget) => threadId === peerId && (type === ChatType.Saved || type === ChatType.Search);
const hasNoDraft = (chat: TypedChatTarget) => PEER_EXCEPTIONS.has(chat.type!) && !isMyNotes(chat);

type WatchDownloadProgressArgs<T> = {
  getDownloadPromise: () => DownloadBlob;
  getResult: () => Promise<T>;
  middleware: Middleware;
  cancel: () => void;
};

export default class ChatInput {
  private richMessageInput: RichMessageInputController;
  public get messageInputField() {return this.richMessageInput?.field;}
  private get messageInputEditor() {return this.richMessageInput?.editor;}
  private get messageInputExpanded() {return this.richMessageInput?.expanded;}

  public getAiEditorContext() {return createAiEditorContext(this);}

  public hasAiEditor() {return !!this.richMessageInput;}

  public isAiEditorOffered() {return this.hasAiEditor() && this.inputState.store.messageCount === 1;}

  public captureMessageInputContext() {
    const {peerId, threadId} = this.chat;
    const editMsgId = this.editMsgId;
    const inputGeneration = this.inputValueGeneration;
    // * the chat's, not its bubbles': those are let go of by a jump within the chat (a pinned message, a reply's
    // * quote, a search result not loaded) and by a search in it, while the field stays with what it holds - an upload
    // * in it would be thrown away as it ends
    const middleware = this.chat.middlewareHelper.get();
    return () => middleware() && this.chat.peerId === peerId && this.chat.threadId === threadId &&
      this.editMsgId === editMsgId && this.inputValueGeneration === inputGeneration;
  }

  private captureSendMenuTarget() {
    const target = getChatTarget(this.chat);
    const editMsgId = this.editMsgId;
    const middleware = this.chat.middlewareHelper.get();
    const generation = this.targetGeneration;
    return () => middleware() && isSameChatTarget(this.chat, target) && this.editMsgId === editMsgId &&
      this.targetGeneration === generation;
  }

  private captureRichMessageInputContext() {
    // Stop dictation before capturing the draft revision, since a dictated update would invalidate the picker's result.
    this.stopDictationForHandOff();
    return this.captureMessageInputContext();
  }

  private createMediaServices(): RichMediaUploadServices {
    return {
      capture: () => {
        const peerId = this.chat.peerId;
        const isCurrent = this.captureMessageInputContext();
        return {
          isCurrent,
          authorize: async(files) => {
            const rights = [...new Set(files.map(({file, asFile}) => getRichMessageMediaRequiredRight(getFileMimeType(file), file.name, asFile)))];
            const allowed = await Promise.all(rights.map(right => this.chat.canSend(right)));
            if(!isCurrent()) return false;
            const denied = rights.find((_right, index) => !allowed[index]);
            const deniedKey = denied && POSTING_NOT_ALLOWED_MAP[denied];
            if(deniedKey) toastNew({langPackKey: deniedKey});
            return !denied;
          },
          prepare: (sendFileDetails, uploadingFileName, asFile) => this.managers.appMessagesManager.prepareRichMessageMedia({sendFileDetails, uploadingFileName, asFile}),
          upload: (sendFileDetails, uploadingFileName, asFile) => this.managers.appMessagesManager.uploadRichMessageMedia({peerId, sendFileDetails, uploadingFileName, asFile}),
          cancel: (fileName) => {void this.managers.appMessagesManager.cancelRichMessageMedia(fileName);}
        };
      },
      subscribeProgress: (listener) => {
        rootScope.addEventListener('download_progress', listener);
        return () => rootScope.removeEventListener('download_progress', listener);
      }
    };
  }

  private mountMessageInput() {
    runWithHotReloadGuard(() => wrapSolidComponent(() => createComponent(RichMessageInput, {
      layoutElement: this.chatInput,
      expandable: this.className === 'chat-input-main' && !this.chat.isPreview,
      captureContext: () => this.captureRichMessageInputContext(),
      media: this.createMediaServices(),
      ai: this.getAiEditorContext(),
      isAiHidden: () => !this.isAiEditorOffered(),
      canInsertMap: async() => {
        if(!await this.managers.appMessagesManager.isRichMessageMapAvailable()) return false;
        if(rootScope.premium) return true;
        hotReloadGuard.showPremiumPopup({feature: 'rich_formatting'});
        return false;
      },
      getPremiumRequired: async() => {
        const state = await this.managers.appMessagesManager.getRichMessagePostingState();
        return state.mode === 'premium' && !state.allowed;
      },
      // as Android has it: where the server turned rich messages off, the field is a plain one
      canWriteRich: async() => (await this.managers.appMessagesManager.getRichMessagePostingState()).available,
      // without Premium the folded field is a plain one: no lists from `1. `, no Premium formatting
      canSendRich: async() => (await this.managers.appMessagesManager.getRichMessagePostingState()).allowed,
      isEditing: () => !!this.editMsgId,
      // its toast is the chat's, which a story's reply field is not over
      pasteMarkdown: this.className === 'chat-input-main' ?
        () => (!this.editMessage || canEditIntoRichMessage(this.editMessage)) && !this.suggestedPost?.hasMedia :
        undefined,
      // the server's, from the app config the chat has loaded by then: the defaults until it has
      richMessageLimits: () => {
        const appConfig = apiManagerProxy.getAppConfig();
        return resolveRichMessageLimits(appConfig instanceof Promise ? undefined : appConfig);
      },
      subscribeCapabilities: (update) => {
        rootScope.addEventListener('premium_toggle', update);
        rootScope.addEventListener('app_config', update);
        return () => {
          rootScope.removeEventListener('premium_toggle', update);
          rootScope.removeEventListener('app_config', update);
        };
      },
      onSubmit: () => {void this.sendMessage();},
      onInput: this.onMessageInput,
      onHeightChange: (height) => {this.messageInputNaturalHeight = height; this.notifyChatInputHeight();},
      onExpandedChange: (expanded) => {
        if(!expanded) {
          this.replyKeyboard?.resume();
          return;
        }

        this.emoticonsDropdown?.toggle(false);
        this.replyKeyboard?.suspend();
        this.autocompleteHelperController?.hideOtherHelpers();
      },
      onResizeEnd: () => this.replyKeyboard?.resume(),
      onReadOnlyClick: () => toastNew({langPackKey: this.chat.isTemporaryThread ? 'WaitForTopicCreation' : POSTING_NOT_ALLOWED_MAP.send_plain!}),
      onChooseMedia: (selection, action) => {void this.onAttachClick(false, true, true, selection, false, action);},
      ref: (field) => {this.richMessageInput = field; this.messageInput = field.input;}
    }), this.middlewareHelper.get()));
  }

  public setMessageInputExpanded(expanded: boolean, animate = false) {this.richMessageInput?.setExpanded(expanded, animate);}
  public captureRichMediaPasteTarget(event: ClipboardEvent | DragEvent) {return this.richMessageInput?.captureMediaTarget(event);}
  public insertRichMediaFiles(files: File[], selection: ReturnType<ChatInputEditor['captureSelection']>, asFile?: boolean) {
    if(!files.length || !selection) return Promise.resolve(false);
    return this.richMessageInput?.insertMedia(files, selection, undefined, asFile) || Promise.resolve(false);
  }
  public isRichMessageEditorExpanded() {return !!this.richMessageInput?.expanded;}

  readonly Class = ChatInput;
  private static AUTO_COMPLETE_REG_EXP = /(\s|^)((?:(?:@|^\/)\S*)|(?::|^[^:@\/])(?!.*[:@\/]).*)$/;
  public messageInput: HTMLElement;

  private messageInputNaturalHeight = 0;
  private helperVisible = false;
  /** @internal — used by ChatInput input state */
  public fileInput: HTMLInputElement;
  /** @internal — used by ChatInput input state */
  public inputMessageContainer: HTMLDivElement;
  /** @internal — used by ChatRecording */
  public btnSend: HTMLButtonElement;
  public btnCancelRecord: HTMLButtonElement;
  public btnReaction: HTMLButtonElement;
  public lastUrl = '';
  private lastTimeType = 0;
  public noRipple: boolean;

  public chatInput: HTMLElement;
  public inputContainer: HTMLElement;
  public rowsWrapper: HTMLDivElement;
  /** @internal — used by ChatRecording */
  public newMessageWrapper: HTMLDivElement;
  /** @internal — used by ChatInput input state */
  public btnToggleEmoticons: HTMLButtonElement;

  private btnToggleReplyMarkup: HTMLButtonElement;
  private dictation: ComposerDictation;
  public btnSendContainer: HTMLDivElement;
  private streamStoppable = false;
  private sendBtnIcon: ChatSendBtnIcon;
  private slowModeTime = '';

  private replyKeyboard: ReplyKeyboard;
  private keepReplyMarkupToggle = false;

  public attachMenu: InstanceType<typeof AttachMenuButton>;
  private isAgentComposer: boolean;
  private agentModelChip: HTMLElement;
  private agentPeerId = createSignal<PeerId>(NULL_PEER_ID);
  private attachMenuButtons: ChatInputAttachMenuButton[];

  public btnSuggestPost: HTMLElement;

  private btnAutoDeletePeriod: HTMLElement;
  private btnSilentPosting: HTMLButtonElement;
  private btnSendGift: HTMLButtonElement;

  private sendMenu: SendMenu;

  private replyElements: {
    container: HTMLElement,
    preview: ReturnType<typeof wrapReply>,
    cancelBtn: HTMLButtonElement,
    iconBtn: HTMLButtonElement,
    menuContainer: HTMLElement,
    replyInAnother: ButtonMenuItemOptions,
    doNotReply: ButtonMenuItemOptions,
    doNotQuote: ButtonMenuItemOptions,
    content: HTMLElement
  } = {} as any;

  private forwardElements: {
    changePeer: ButtonMenuItemOptions,
    showSender: ButtonMenuItemOptions,
    hideSender: ButtonMenuItemOptions,
    showCaption: ButtonMenuItemOptions,
    hideCaption: ButtonMenuItemOptions,
    container: HTMLElement,
    modifyArgs: ButtonMenuItemOptions[]
  };
  private webPageElements: {
    above: ButtonMenuItemOptions,
    below: ButtonMenuItemOptions,
    larger: ButtonMenuItemOptions,
    smaller: ButtonMenuItemOptions,
    container: HTMLElement
  };
  private forwardHover: DropdownHover;
  private webPageHover: DropdownHover;
  private replyHover: DropdownHover;
  private currentHover?: DropdownHover;
  private forwardWasDroppingAuthor: boolean;
  private updateForwardPreview?: () => void;

  private getWebPagePromise?: Promise<void>;
  public willSendWebPage: WebPage | null = null;
  public webPageOptions: NonNullable<Parameters<AppMessagesManager['sendText']>[0]['webPageOptions']> = {};
  /** @internal — used by ChatRecording */
  public forwarding?: {[fromPeerId: PeerId]: number[]};
  public forwardingVideoTimestamp?: number;
  public forwardingWithMyScore?: boolean;
  private forwardingKeepsAuthor = false;
  public replyToMsgId: MessageSendingParams['replyToMsgId'];
  public replyToStoryId: MessageSendingParams['replyToStoryId'];
  public replyToQuote: MessageSendingParams['replyToQuote'];
  public replyToPollOption: MessageSendingParams['replyToPollOption'];
  public replyToPeerId: MessageSendingParams['replyToPeerId'];
  public replyToMonoforumPeerId: MessageSendingParams['replyToMonoforumPeerId'];
  public editMsgId?: number;
  public editMessage?: Message.message;
  private messageEditingGeneration = 0;
  private inputValueGeneration = 0;
  private sendingMessage?: Promise<void>;
  private savingEdit?: Promise<void>;
  private dictationHandOffHolds = 0;
  private darkOverlays: number;
  /**
   * the times the composer stopped writing to what it showed (`onTargetLeaving`): another chat covering it keeps its
   * peer, topic and middleware, so what was captured for it before (`captureSendMenuTarget`) is told by this
   */
  private targetGeneration = 0;
  private ownSends: OwnSend[] = [];
  /**
   * The field's draft as the server has it, as far as the field knows: set as a draft from there fills the field and
   * as a save of the field's own goes through, dropped as one goes out. A draft from elsewhere takes only a field that
   * still holds it (`canTakeDraftFromElsewhere`)
   */
  private appliedInputDraft?: {value?: DraftMessage.draftMessage};
  private draftSaveRevision = 0;
  /** The field's save still on its way: the same is not sent once more, over what another tab may have written since */
  private sentInputDraft?: {value?: DraftMessage.draftMessage, generation: number, saving?: Promise<void>};
  /** The text has come back into the field, to be saved over nothing but an empty draft: one written elsewhere since it was taken stays the chat's */
  private givenBackGeneration?: number;
  /**
   * The chat whose content the field holds: given it as the field is cleared to take that chat's draft back
   * (`clearInput`, which the chat's opening does), and the only one the field's draft is saved for (`getFieldOwner`).
   * `Chat.setPeer` changes the chat's ids before the next chat's opening clears the field, so a save in between (the
   * chat left again at once, a save that waited) would write the field under the next chat's ids. tdesktop's field is
   * the draft source of its own history alone (`HistoryWidget::registerDraftSource`). `type`: a chat with no drafts may
   * have the ids of one that has them (its scheduled messages)
   */
  private fieldOwner?: TypedChatTarget;
  /** The reply was set by a bot's force reply or a draft, not chosen by the person */
  private replyIsAutomatic?: boolean;
  /**
   * The field as `clearInput` left it to take the chat's draft back, until that restore is through: while it is so, it
   * holds nothing of the draft yet, and saved then it would erase it. What is written in it meanwhile is saved as ever
   */
  private fieldRefill?: ReturnType<ChatInput['captureFieldRefill']>;
  private noWebPage?: true;
  public scheduleDate?: number;
  public scheduleRepeatPeriod?: number;
  public sendSilent?: true;
  public sendWithoutAiStyle?: true;
  private setAiSendStylePeerId: Setter<PeerId | undefined>;
  private aiSendSparkles: {icon: ChatSendBtnIcon, sparkles: AiSendSparkles}[];
  private stopAiSendStyle?: () => void;
  private editableBeforeAiSendStyle: boolean;
  private aiStyledContent?: {style: AiSendStyle, isCurrent: (editor?: ChatInputEditor) => boolean};
  public startParam?: string;
  public invertMedia: boolean;
  public effect: Accessor<DocId | undefined>;

  public setEffect: Setter<DocId | undefined>;

  public recordingController: ChatRecording;
  private blurringByTap = false;
  private draftRestoring?: Promise<unknown>;

  public helperType?: Exclude<ChatInputHelperType, 'webpage'>;
  private helperFunc?: (edited?: MyMessage) => void | Promise<void>;
  private helperWaitingForward: boolean;
  private helperWaitingReply: boolean;

  public willAttachType: AttachedMediaType;

  /** @internal — used by ChatInput input state */
  public autocompleteHelperController: AutocompleteHelperController;
  private stickersHelper: StickersHelper;
  private emojiHelper: EmojiHelper;
  private commandsHelper: CommandsHelper;
  private mentionsHelper: MentionsHelper;
  private inlineHelper: InlineHelper;
  // * lowercased usernames known to be guest bots (bot_guestchat). a leading @guestbot in the
  // * composer is a plain, sendable message, not an inline query — this cache keeps typing flicker-free
  private knownGuestBots: Set<string> = new Set();
  private inlineQueryGeneration = 0;
  /** @internal — used by ChatRecording */
  public listenerSetter: ListenerSetter;
  private middlewareHelper: MiddlewareHelper;
  private hoverListenerSetter: ListenerSetter;

  private pinnedControlBtn: HTMLButtonElement;
  private openChatBtn: HTMLButtonElement;

  private goDownBtn: HTMLButtonElement;
  private goDownUnreadBadge: HTMLElement;
  private unreadCountChatKey: string;
  private goMentionBtn: HTMLButtonElement;
  private goMentionUnreadBadge: HTMLSpanElement;
  private goReactionBtn: HTMLButtonElement;
  private goReactionUnreadBadge: HTMLElement;
  private goPollVoteBtn: HTMLButtonElement;
  private goPollVoteUnreadBadge: HTMLElement;
  private btnScheduled: HTMLButtonElement;

  private btnPreloader: HTMLButtonElement;

  private saveDraftDebounced: DebounceReturnType<() => void>;
  private suppressDraftSyncForUnsupportedRichMessage = false;

  private fakeRowsWrapper: HTMLDivElement;

  private previousQuery?: string;
  private previousFullQuery?: string;

  private botStartBtn: HTMLButtonElement;
  private botStartBtnText: I18n.IntlElement;
  private unblockBtn: HTMLButtonElement;
  private onlyPremiumBtn: HTMLButtonElement;
  private onlyPremiumBtnText: I18n.IntlElement;
  private frozenBtn: HTMLButtonElement;
  private welcomeLimitPlate: HTMLElement;
  private welcomeLimitText: I18n.IntlElement;
  private welcomeLimitReached?: number;
  private joinBtn: HTMLButtonElement;
  private channelMuteBtn: HTMLButtonElement;
  private newsControls: NewsChannelControls;
  // Until the new chat finishes layout, the visible controls still belong to the previous peer.
  private newsControlsPeerId: PeerId;
  private directControlBtn: HTMLButtonElement;
  private giftControlBtn: HTMLButtonElement;
  private controlPlate: HTMLElement;
  private rowsWrapperWrapper: HTMLDivElement;
  private controlContainer: HTMLElement;
  private fakeSelectionWrapper: HTMLDivElement;
  /** @internal — used by ChatInput input state */
  public starsBadge: HTMLElement;
  /** @internal — used by ChatInput input state */
  public starsBadgeStars: HTMLElement;

  private fakeWrapperTo?: HTMLElement;
  private toggleControlButtonDisability?: () => void;

  private botCommandsToggle: HTMLElement;
  private botCommandsLabel: I18n.IntlElement;
  private botCommands: ChatBotCommands;
  private botCommandsIcon: HTMLElement;
  private botCommandsView: HTMLElement;
  private botMenuButton?: BotMenuButton.botMenuButton;
  private hasBotCommands?: boolean;

  private sendAs?: ChatSendAs;
  private replacedSendAs: ChatSendAs[];
  public sendAsPeerId?: PeerId;

  private replyInTopicOverlay: HTMLDivElement;
  private restoreInputLock?: () => void;

  private freezedFocused: boolean;
  private peerChanging: boolean;
  private laidOutPeerId: PeerId;
  // * the composer's layouts under way (finishPeerChange) share one middleware until the open chat's profile changes,
  // * which cleans it: each layout begun before the change - one still on its way too - draws it anew once it is done
  private profileLayouts = getMiddleware();
  private profileChangedPeerId: PeerId;
  public onFocusChange?: (isFocused: boolean) => void;
  public isFocusHeldByDictation: () => boolean;
  public onDictationChange?: (active: boolean) => void;
  public onMenuToggle?: (isOpen: boolean) => void;
  public onUpdateSendBtn?: (icon: ChatSendBtnIcon) => void;
  /**
   * A message went from the composer (a story reply's viewer lets the field go then). `composerTaken`: a dictation
   * started since the send began owns the field now - the send is told, the field and its focus stay that dictation's
   */
  public onMessageSent2?: (composerTaken?: boolean) => void;
  public forwardStoryCallback?: (e: MouseEvent) => void;
  public confirmSending?: () => Promise<boolean>;

  public emoticonsDropdown: EmoticonsDropdown;

  public excludeParts: Partial<{
    scheduled: boolean,
    replyMarkup: boolean,
    downButton: boolean,
    reply: boolean,
    forwardOptions: boolean,
    mentionButton: boolean,
    botCommands: boolean,
    attachMenu: boolean,
    commandsHelper: boolean,
    emoticons: boolean
  }>;
  public globalMentions: boolean;

  public onFileSelection?: (promise: Promise<File[]>) => void;

  private hasOffset?: ChatInputOffset;
  private canForwardStory: boolean;
  private processingDraftMessage?: DraftMessage.draftMessage;

  private fileSelectionPromise?: CancellablePromise<File[]>;
  private fileSelectionIsCurrent?: () => boolean;
  private fileSelectionEphemeralSnapshot?: MessageSendingParams;
  private richMediaInsertSelection?: ReturnType<ChatInputEditor['captureSelection']>;
  private richMediaItemAction?: RichMediaItemInsertAction;

  public paidMessageInterceptor: PaidMessagesInterceptor;

  public inputState: ChatInputState;

  public suggestedPost?: SuggestedPostPayload;
  /** What the chat asks for first has a button for it, in place of the field or under an edit (`getNeededFakeContainer`) */
  private isButtonNeeded?: boolean;
  /** What was in the field before an edit, in a chat that keeps no draft (`isFieldDraft`) to restore it from */
  private fieldBeforeEdit?: DraftMessage.draftMessage;
  /** The reply chosen during an edit: the edit stays, and the reply comes up once it is over, as in tdesktop */
  private replyAfterEdit?: ChatInputReplyTo;
  private inputHelperNavigationItem: NavigationItem;
  private placeholderParamsMiddlewareHelper: MiddlewareHelper;
  private placeholderParams: Parameters<ChatInput['updateMessageInputPlaceholder']>[0];
  private keyboardPlaceholder?: string;
  private keyboardPlaceholderElement: HTMLElement;
  private dictationPlaceholder?: HTMLElement;
  private dictationPlaceholderShown = false;

  private savedReplyToPollOption?: {
    msgId: number;
    option: Uint8Array;
    text: TextWithEntities;
  };
  private replyIsEphemeral = false;
  private ephemeralComposer = false;
  private get isWelcomeComposer() {
    return this.chat?.type === ChatType.Welcome;
  }
  /** A scheduled message, a story's reply and a welcome message are written apart from the chat's draft: sending one leaves it be */
  public get keepsChatDraft() {
    return this.isWelcomeComposer || this.chat?.type === ChatType.Stories || this.chat?.type === ChatType.Scheduled;
  }
  private ephemeralCommandReceiverId?: UserId;
  private ephemeralCommandResolution: EphemeralCommandResolution = {state: 'none'};

  constructor(
    public chat: Chat,
    private appImManager: AppImManager,
    /** @internal — used by ChatRecording */
    public managers: AppManagers,
    private className: string
  ) {
    this.listenerSetter = new ListenerSetter();
    this.hoverListenerSetter = new ListenerSetter();
    this.middlewareHelper = getMiddleware();
    this.excludeParts = {};
    this.emoticonsDropdown = emoticonsDropdown;
  }

  public get recording() {
    return this.recordingController?.active ?? false;
  }

  public get recordingOrDictating() {
    return this.recordingController?.busy || this.dictation?.isActive;
  }

  public construct() {
    const className2 = this.className;

    this.chatInput = document.createElement('div');
    this.chatInput.classList.add(CLASS_NAME, className2, 'hide');

    this.inputContainer = document.createElement('div');
    this.inputContainer.classList.add(`${CLASS_NAME}-container`, `${className2}-container`);

    this.rowsWrapperWrapper = document.createElement('div');
    this.rowsWrapperWrapper.classList.add('rows-wrapper-wrapper');

    this.rowsWrapper = document.createElement('div');
    this.rowsWrapper.classList.add(
      'rows-wrapper',
      `${CLASS_NAME}-wrapper`,
      `${className2}-wrapper`,
      ...(this.chat.type !== ChatType.Stories ? ['chat-rows-wrapper'] : [])
    );

    this.rowsWrapperWrapper.append(this.rowsWrapper);

    const fakeRowsWrapper = this.fakeRowsWrapper = document.createElement('div');
    fakeRowsWrapper.classList.add('fake-wrapper', 'fake-rows-wrapper');

    const fakeSelectionWrapper = this.fakeSelectionWrapper = document.createElement('div');
    fakeSelectionWrapper.classList.add('fake-wrapper', 'fake-selection-wrapper');

    this.inputContainer.append(this.rowsWrapperWrapper, fakeRowsWrapper, fakeSelectionWrapper);
    this.chatInput.append(this.inputContainer);

    if(!this.excludeParts.downButton) {
      this.constructGoDownButton();
    }

    this.placeholderParamsMiddlewareHelper = getMiddleware();

    const c = this.controlContainer = document.createElement('div');
    c.classList.add('chat-input-control', 'chat-input-wrapper');
    this.inputContainer.append(c);

    this.paidMessageInterceptor = new PaidMessagesInterceptor(this.chat, this.managers);
    this.getMiddleware().onDestroy(() => {
      this.paidMessageInterceptor.dispose();
    });

    this.inputState = runWithHotReloadGuard(() => createChatInputState(this));

    if(HOT_CHAT_INPUTS) {
      HOT_CHAT_INPUTS.push(this);
      this.chat.destroyMiddlewareHelper.onDestroy(() => {
        const idx = HOT_CHAT_INPUTS.indexOf(this);
        if(idx !== -1) HOT_CHAT_INPUTS.splice(idx, 1);
      });
    }
  }

  /** @internal — used to hot-reload the input state with freshly evaluated code */
  public reloadInputState(create: typeof createChatInputState) {
    if(!this.inputState) return;
    const carried = {...this.inputState.store};
    this.inputState.dispose();
    this.inputState = runWithHotReloadGuard(() => create(this, carried));
    this.richMessageInput?.sync();
  }


  public freezeFocused(focused: boolean) {
    if(this.freezedFocused === focused) {
      return;
    }

    this.freezedFocused = focused;
    this.updateSendBtn();
  }

  public createButtonIcon(...args: Parameters<typeof ButtonIcon>) {
    if(this.noRipple) {
      args[1] ??= {};
      args[1].noRipple = true;
    }

    const button = ButtonIcon(...args);
    if(!Modes.a11y) button.tabIndex = -1;
    return button;
  }

  private constructGoDownButton() {
    this.goDownBtn = ButtonCorner({
      icon: 'arrow_down',
      className: 'bubbles-corner-button chat-secondary-button bubbles-go-down hide',
      ariaLabel: 'Chat.GoToLatestMessage'
    });
    this.inputContainer.append(this.goDownBtn);

    attachClickEvent(this.goDownBtn, (e) => {
      cancelEvent(e);
      this.chat.bubbles.onGoDownClick();
    }, {listenerSetter: this.listenerSetter});
  }

  private constructReplyElements() {
    this.replyElements.container = document.createElement('div');
    this.replyElements.container.classList.add('reply-wrapper', 'rows-wrapper-row');

    this.replyElements.content = document.createElement('div');
    this.replyElements.content.classList.add('reply-wrapper-content');

    this.replyElements.iconBtn = this.createButtonIcon('');
    this.replyElements.iconBtn.tabIndex = -1;
    this.replyElements.iconBtn.setAttribute('aria-hidden', 'true');
    this.replyElements.cancelBtn = this.createButtonIcon('close reply-cancel', {noRipple: true, ariaLabel: 'Cancel'});

    this.replyElements.content.append(this.replyElements.iconBtn, this.replyElements.cancelBtn);
    this.replyElements.container.append(this.replyElements.content);

    // * a press must not take focus from the message field: Enter on a focused cancel button both sends
    // * what is in the field and presses the button again, cancelling an edit that is being saved
    attachClickEvent(this.replyElements.cancelBtn, this.onHelperCancelByUser, {listenerSetter: this.listenerSetter, cancelMouseDown: true});
    attachClickEvent(this.replyElements.content, this.onHelperClick, {listenerSetter: this.listenerSetter});

    const buttons: ButtonMenuItemOptions[] = [{
      icon: 'message_jump',
      text: 'ShowMessage',
      onClick: () => {
        this.onHelperClick();
        this.replyHover?.toggle(false);
      }
    }, this.replyElements.replyInAnother = {
      icon: 'replace_circles',
      text: 'ReplyToAnotherChat',
      onClick: () => this.changeReplyRecipient()
    }, this.replyElements.doNotReply = {
      icon: 'delete',
      text: 'DoNotReply',
      onClick: this.onHelperCancelByUser,
      danger: true
    }, this.replyElements.doNotQuote = {
      icon: 'delete',
      text: 'DoNotQuote',
      onClick: () => this.removeReplyQuote(),
      danger: true
    }];
    const btnMenu = this.replyElements.menuContainer = ButtonMenuSync({
      buttons,
      listenerSetter: this.listenerSetter
    });
    btnMenu.classList.add('reply-line-menu', 'top-right');

    if(!IS_TOUCH_SUPPORTED) {
      this.replyHover = this.createReplyLineHover(btnMenu);
    }
  }

  private constructForwardElements() {
    const onHideAuthorClick = () => {
      isChangingAuthor = true;
    };

    const onHideCaptionClick = () => {
      isChangingAuthor = false;
    };

    const forwardElements: ChatInput['forwardElements'] = this.forwardElements = {} as any;
    let isChangingAuthor = false;
    const forwardButtons: ButtonMenuItemOptions[] = [
      forwardElements.showSender = {
        text: 'Chat.Alert.Forward.Action.Show1',
        onClick: onHideAuthorClick,
        checkForClose: () => this.canToggleHideAuthor(),
        radioGroup: 'author'
      },
      forwardElements.hideSender = {
        text: 'Chat.Alert.Forward.Action.Hide1',
        onClick: onHideAuthorClick,
        checkForClose: () => this.canToggleHideAuthor(),
        radioGroup: 'author'
      },
      forwardElements.showCaption = {
        text: 'Chat.Alert.Forward.Action.ShowCaption',
        onClick: onHideCaptionClick,
        radioGroup: 'caption'
      },
      forwardElements.hideCaption = {
        text: 'Chat.Alert.Forward.Action.HideCaption',
        onClick: onHideCaptionClick,
        radioGroup: 'caption'
      },
      forwardElements.changePeer = {
        text: 'Chat.Alert.Forward.Action.Another',
        onClick: () => {
          this.changeForwardRecipient();
        },
        icon: 'replace_squares'
      },
      {
        icon: 'delete',
        text: 'DoNotForward',
        onClick: this.onHelperCancel,
        danger: true
      }
    ];
    const forwardBtnMenu = forwardElements.container = ButtonMenuSync({
      buttons: forwardButtons,
      radioGroups: [{
        name: 'author',
        onChange: (value) => {
          const checked = !!+value;
          if(isChangingAuthor) {
            this.forwardWasDroppingAuthor = !checked;
          }

          this.updateForwardPreview?.();
        },
        checked: 0
      }, {
        name: 'caption',
        onChange: (value) => {
          const checked = !!+value;
          let b: ButtonMenuItemOptions;
          if(checked && this.forwardWasDroppingAuthor !== undefined) {
            b = this.forwardWasDroppingAuthor ? forwardElements.hideSender : forwardElements.showSender;
          } else {
            b = checked ? forwardElements.showSender : forwardElements.hideSender;
          }

          b.checkboxField!.checked = true;
        },
        checked: 0
      }],
      listenerSetter: this.listenerSetter
    });

    forwardBtnMenu.classList.add('reply-line-menu', 'top-right');

    if(!IS_TOUCH_SUPPORTED) {
      this.forwardHover = this.createReplyLineHover(forwardBtnMenu);
    }

    forwardElements.modifyArgs = forwardButtons.slice(0, -2);
  }

  private constructWebPageElements() {
    this.webPageElements = {} as any;
    const buttons: ButtonMenuItemOptions[] = [this.webPageElements.above = {
      text: 'AboveMessage',
      onClick: () => {},
      radioGroup: 'position'
    }, this.webPageElements.below = {
      text: 'BelowMessage',
      onClick: () => {},
      radioGroup: 'position'
    }, this.webPageElements.larger = {
      text: 'LargerMedia',
      onClick: () => {},
      radioGroup: 'size'
    }, this.webPageElements.smaller = {
      text: 'SmallerMedia',
      onClick: () => {},
      radioGroup: 'size'
    }, {
      text: 'WebPage.RemovePreview',
      onClick: () => {
        this.onHelperCancel();
      },
      icon: 'delete',
      danger: true
    }];
    const btnMenu = this.webPageElements.container = ButtonMenuSync({
      buttons,
      radioGroups: [{
        name: 'position',
        onChange: (value) => {
          this.invertMedia = !!+value;
          this.saveDraftDebounced?.();
        },
        checked: 0
      }, {
        name: 'size',
        onChange: (value) => {
          this.webPageOptions.largeMedia = !!+value;
          this.webPageOptions.smallMedia = !+value;
          this.saveDraftDebounced?.();
        },
        checked: 0
      }],
      listenerSetter: this.listenerSetter
    });

    btnMenu.classList.add('reply-line-menu', 'top-right');

    if(!IS_TOUCH_SUPPORTED) {
      this.webPageHover = this.createReplyLineHover(btnMenu);
    }
  }

  private constructMentionButton(kind: 'mention' | 'reaction' | 'pollVote' = 'mention') {
    const isReaction = kind === 'reaction';
    const isPollVote = kind === 'pollVote';
    const icon: Icon = isPollVote ? 'poll' : (isReaction ? 'reactions' : 'mention');
    const btn = ButtonCorner({
      icon,
      className: 'bubbles-corner-button chat-secondary-button bubbles-go-mention bubbles-go-reaction',
      ariaLabel: isPollVote ?
        'Chat.GoToNextPollVote' :
        (isReaction ? 'Chat.GoToNextReaction' : 'Chat.GoToNextMention')
    });
    const badge = createBadge('span', 24, 'primary');
    btn.append(badge);
    this.inputContainer.append(btn);

    let visited: {middleware: Middleware, mid: number} | undefined;
    attachClickEvent(btn, (e) => {
      cancelEvent(e);
      const middleware = this.getMiddleware();
      // lives until another chat or topic is opened: the one above is over with a jump far away too
      const chatMiddleware = this.chat.middlewareHelper.get();
      const peerId = this.chat.peerId;
      // * seeing a voice or video message does not read its mention: pressing again at it does, as in tdesktop, or the button leads to it until it is played
      const visitedMessage = !isReaction && !isPollVote && visited?.middleware() && this.chat.getMessageByPeer(peerId, visited.mid);
      const visitedBubble = visitedMessage && this.chat.bubbles.getBubble(peerId, visitedMessage.mid!);
      visited = undefined;
      // on the screen: the scroll to it may be still on its way, and its sender would be told it was listened to
      if(
        visitedMessage && isMentionUnread(visitedMessage) && !isMentionReadOnSight(visitedMessage) &&
        visitedBubble && getVisibleRect(visitedBubble, this.chat.bubbles.container)
      ) {
        this.managers.appMessagesManager.readMessages(peerId, [visitedMessage.mid!]);
      }

      this.managers.appMessagesManager.goToNextMention({...getChatTarget(this.chat), isReaction, isPollVote}).then(async(mid) => {
        if(!middleware() || !mid) {
          return;
        }

        // Re-arm the intersection observer only once the message is rendered and scrolled into view:
        // an already visible target never fires a fresh callback and would stay unread.
        const result = await this.chat.setMessageId({lastMsgId: mid});
        // setMessageId resolves before scrolling finishes. The promise in its result waits for the target to be positioned.
        await result?.promise?.catch(() => {});
        if(chatMiddleware()) {
          visited = {middleware: chatMiddleware, mid};
        }

        if(!middleware()) {
          return;
        }

        this.chat.bubbles.reobserveUnreadContent(peerId, mid);
      });
    }, {listenerSetter: this.listenerSetter});

    createContextMenu({
      buttons: [{
        icon: 'readchats',
        text: isPollVote ? 'ReadAllPollVotes' : (isReaction ? 'ReadAllReactions' : 'ReadAllMentions'),
        onClick: () => {
          this.managers.appMessagesManager.readMentions(this.chat.peerId, this.chat.threadId, isReaction, isPollVote, this.chat.monoforumThreadId);
        }
      }],
      listenTo: btn,
      listenerSetter: this.listenerSetter
    });

    if(isPollVote) {
      this.goPollVoteUnreadBadge = badge;
      this.goPollVoteBtn = btn;
    } else if(isReaction) {
      this.goReactionUnreadBadge = badge;
      this.goReactionBtn = btn;
    } else {
      this.goMentionUnreadBadge = badge;
      this.goMentionBtn = btn;
    }
  }

  /** The topic whose scheduled messages are shown and written; comments have no list of their own */
  private getScheduledThreadId() {
    const {isForum, isBotforum, threadId} = this.chat;
    return isForum || isBotforum ? threadId : undefined;
  }

  private constructScheduledButton() {
    this.btnScheduled = this.createButtonIcon('schedule btn-scheduled float hide', {noRipple: true, ariaLabel: 'ScheduledMessages'});

    attachClickEvent(this.btnScheduled, (e) => {
      this.appImManager.openScheduled(this.chat.peerId, this.getScheduledThreadId());
    }, {listenerSetter: this.listenerSetter});

    const onScheduled = (peerId?: PeerId, threadId?: number) => {
      const scheduledThreadId = this.getScheduledThreadId();
      if(this.chat.peerId !== peerId || (scheduledThreadId && threadId !== scheduledThreadId)) {
        return false;
      }

      this.btnScheduled.classList.remove('hide');
      return true;
    };

    this.listenerSetter.add(rootScope)('scheduled_new', (message) => {
      const {isForum, isBotforum} = this.chat;
      onScheduled(message.peerId, getMessageThreadId(message, {isForum, isBotforum}));
    });

    this.listenerSetter.add(rootScope)('sent_to_scheduled', ({peerId, threadId, isVideoProcessing}) => {
      const {appImManager} = this;
      if(!onScheduled(peerId, threadId) || this.chat.type !== ChatType.Chat || appImManager.chat !== this.chat ||
        !appImManager.isChatColumnShown() || idleController.isIdle) {
        return;
      }

      appImManager.openScheduled(peerId, this.getScheduledThreadId());
      if(isVideoProcessing) toastNew({langPackKey: 'ScheduledVideoProcessing'});
    });

    this.listenerSetter.add(rootScope)('scheduled_delete', ({peerId}) => {
      if(this.chat.peerId !== peerId) {
        return;
      }

      this.managers.appMessagesManager.getScheduledMessagesOfThread(this.chat.peerId, this.getScheduledThreadId()).then((value) => {
        this.btnScheduled.classList.toggle('hide', !value?.length);
      });
    });
  }

  private constructReplyMarkup() {
    this.btnToggleReplyMarkup = this.createButtonIcon('botcom toggle-reply-markup float hide', {noRipple: true, ariaLabel: 'General.Keyboard'});
    this.replyKeyboard = new ReplyKeyboard({
      appendTo: this.chatInput,
      listenerSetter: this.listenerSetter,
      managers: this.managers,
      btnHover: this.btnToggleReplyMarkup,
      chatInput: this,
      middleware: this.middlewareHelper.get()
    });
    this.listenerSetter.add(this.replyKeyboard)('open', () => {
      this.btnToggleReplyMarkup.classList.add('active');
      if(this.emoticonsUnderHeight) {
        this.emoticonsUnderHeight = 0;
        this.replyKeyboard.takeOverRoom();
      }

      if(this.emoticonsDropdown?.isActive()) this.emoticonsDropdown.toggle(false);
      // * one under the field is out of it at once, closed now or still fading (it is no more active then, but laid
      // * out for its time): the two would stand one on another, the field on both
      const element = this.emoticonsDropdown?.getElement();
      if(element?.classList.contains('is-under') && this.emoticonsDropdown.chatInput === this) {
        element.style.display = 'none';
        this.emoticonsClosing = false;
        this.emoticonsSlide?.cancel();
        this.emoticonsSlide = undefined;
        this.updateEmoticonsUnder();
      }
      this.updateReplyMarkupToggle();
      this.updateKeyboardPlaceholder();
    });
    this.listenerSetter.add(this.replyKeyboard)('close', () => {
      this.btnToggleReplyMarkup.classList.remove('active');
      this.updateReplyMarkupToggle();
      this.updateKeyboardPlaceholder();
    });
    this.listenerSetter.add(rootScope)('language_apply', () => {
      if(this.keyboardPlaceholder) this.updateKeyboardPlaceholder();
    });
  }

  public updateReplyMarkupToggle(isInputEmpty = this.isInputEmpty()) {
    this.btnToggleReplyMarkup?.classList.toggle(
      'show',
      (isInputEmpty || this.keepReplyMarkupToggle || this.replyKeyboard.isActive()) &&
        !this.replyKeyboard.isPermanent() &&
        this.chat.type !== ChatType.Scheduled &&
        !this.isWelcomeComposer
    );
  }

  public canShowReplyKeyboard() {
    return !this.chat.noInput &&
      this.chat.type !== ChatType.Scheduled &&
      !this.recording &&
      !this.fakeWrapperTo &&
      !this.messageInputExpanded &&
      !this.chatInput.classList.contains('is-message-input-resizing') &&
      !this.chatInput.classList.contains('is-choosing-theme') &&
      !this.chatInput.classList.contains('is-hidden');
  }

  public canShowReplyKeyboardItself() {
    return this.canShowReplyKeyboard() && !this.draftRestoring && this.isInputEmpty() && !this.editMsgId;
  }

  public focusMessageInput() {
    const editor = getChatInputEditor(this.messageInput);
    if(editor) editor.focusAtEnd(true);
    else this.messageInput.focus();
  }

  private constructDictation() {
    this.dictation = new ComposerDictation({
      getEditor: () => this.messageInputEditor,
      middleware: this.middlewareHelper.get(),
      managers: this.managers,
      visuals: {
        field: this.rowsWrapper,
        textBox: this.messageInputField.heightWrapper,
        input: this.messageInput,
        holdHeight: (hold) => this.messageInputField?.holdHeight(hold)
      },
      screen: {
        field: this.rowsWrapper,
        sendButton: this.btnSend,
        emojiButton: this.btnToggleEmoticons
      },
      canOpenSettings: () => this.chat.type !== ChatType.Stories,
      // * a story's reply is focused as the viewer holds it (`freezeFocused`): a dictation that alone held it, let go as
      // * it ended, leaves its caret at the end without focusing it - that would pause the story again
      mayFocusField: () => this.mayDictationFocusField(),
      enhance: {
        root: this.inputMessageContainer,
        isAllowed: () => this.isAiEditorOffered() && !this.ephemeralComposer && !this.editMsgId,
        peerId: () => this.chat.peerId
      },
      canStart: () => this.canStartDictation(),
      onActiveChange: (active) => {
        this.onDictationChange?.(active);
        this.updateSendBtn();
      },
      onSendButtonChange: () => this.updateSendBtn(),
      // * the first answer may come within this constructor, before the send button's parts are all built
      onAvailabilityChange: () => this.recordingController && this.updateSendBtn(),
      onSendHeldChange: (held) => setAriaDisabled(this.btnSend, held),
      setPlaceholder: (placeholder) => {
        this.dictationPlaceholder = placeholder;
        this.updateKeyboardPlaceholder();
      }
    });
    this.listenerSetter.add(rootScope)('language_change', () => void this.dictation.refresh());
    this.stopDictationOnCalls().catch(noop);
  }

  /** What is said in a call is not for the draft. An incoming one only ringing stops nothing: it may be left unanswered */
  private async stopDictationOnCalls() {
    const middleware = this.middlewareHelper.get();
    // * the app has them loaded: imported on demand only to stay out of the composer's import graph
    const [{default: callsController}, {default: groupCallsController}] = await Promise.all([
      import('@lib/calls/callsController'),
      import('@lib/calls/groupCallsController')
    ]);
    if(!middleware()) return;

    this.listenerSetter.add(callsController)('accepting', () => this.stopDictationForHandOff());
    this.listenerSetter.add(callsController)('instance', ({instance}) => {
      if(instance.isOutgoing) this.stopDictationForHandOff();
    });
    this.listenerSetter.add(groupCallsController)('instance', (_groupCall, isRecovery) => {
      if(!isRecovery) this.stopDictationForHandOff();
    });
  }

  public isDictationAvailable() {
    return !!this.dictation?.isAvailable();
  }

  private canDictateFromSendMenu() {
    return !this.recording &&
      !this.dictation?.isActive &&
      !this.isInputEmpty() &&
      this.isDictationAvailable() &&
      this.canStartDictation();
  }

  private isSendHeldByDictation() {
    return !!this.dictation?.onSendPress();
  }

  private sendFromMenu(send: () => void) {
    if(!this.isSendHeldByDictation()) send();
  }

  public startDictation() {
    void this.dictation?.start();
  }

  public cancelDictation() {
    this.dictation?.cancel();
  }

  /**
   * The draft goes to another surface — the media popup, a poll or a checklist, a gift, a song, the AI editor, a schedule,
   * a sticker's or a GIF's send (its payment asked first): every such hand-off stops a running dictation here first,
   * keeping its words, so nothing is heard into a field the person no longer looks at. `turn`: a hand-off that runs late
   * (after an await, a scheduled retry) passes the turn its action began in (`getDictationTurn`), and a dictation started
   * since is not its to stop
   */
  public stopDictationForHandOff(turn?: number) {
    if(this.isDictationNewerThan(turn)) return;
    this.dictation?.stopForHandOff();
  }

  /**
   * A hand-off that takes the draft late (the media popup, once its limits and previews are in): the dictation stops as
   * above, and none starts into the field until the returned release — the surface has the draft, or was given up
   */
  public holdDictationForHandOff() {
    this.stopDictationForHandOff();
    ++this.dictationHandOffHolds;
    let held = true;
    return () => {
      if(!held) return;
      held = false;
      --this.dictationHandOffHolds;
    };
  }

  public handOffForQuickSend(turn?: number) {
    // * the new message would take the typed edit away, where new ones are not written
    if(this.isSendHeldByOpening() || this.isEditInPlaceOfButton) return false;
    if(!this.isDictationNewerThan(turn) && this.dictation?.isFinishing) return false;
    this.stopDictationForHandOff(turn);
    return true;
  }

  public pressDictationStop() {
    return !!this.dictation?.isActive && this.dictation.pressStop();
  }

  public onRecordingChange(recording: boolean) {
    if(recording) {
      this.dictation?.cancel();
      this.replyKeyboard?.suspend();
    } else this.replyKeyboard?.resume();
  }

  public onThemeChooserChange(open: boolean) {
    if(!open) {
      this.replyKeyboard?.resume();
      return false;
    }

    this.dictation?.cancel();
    const wasOpen = !!this.replyKeyboard?.isActive();
    this.replyKeyboard?.suspend(false);
    return wasOpen;
  }

  private constructBotCommands() {
    this.botCommands = new ChatBotCommands(this.rowsWrapper, this, this.managers);
    this.botCommands.container.id = `chat-bot-commands-${++botCommandsListId}`;
    this.botCommands.container.setAttribute('aria-hidden', 'true');
    this.botCommandsToggle = document.createElement('div');
    this.botCommandsToggle.classList.add('new-message-bot-commands');
    this.botCommandsToggle.setAttribute('role', 'button');
    this.botCommandsLabel = new I18n.IntlElement({element: this.botCommandsToggle, key: 'Chat.BotCommands', property: 'aria-label'});
    if(Modes.a11y) this.botCommandsToggle.tabIndex = -1;
    this.botCommandsToggle.append(Icon('webview', 'new-message-bot-commands-view-icon'));

    const scaler = document.createElement('div');
    scaler.classList.add('new-message-bot-commands-icon-scale');

    const icon = this.botCommandsIcon = document.createElement('div');
    icon.classList.add('animated-menu-icon', 'animated-menu-close-icon');
    scaler.append(icon);

    this.botCommandsView = document.createElement('div');
    this.botCommandsView.classList.add('new-message-bot-commands-view');
    setDirection(this.botCommandsView);
    this.botCommandsToggle.append(scaler, this.botCommandsView);

    let webViewTempId = 0, waitingForWebView = false;
    attachClickEvent(this.botCommandsToggle, (e) => {
      cancelEvent(e);
      if(this.hasOffset?.type !== 'commands' || !this.hasOffset.forwards) {
        return;
      }

      const botId = this.chat.peerId.toUserId();
      const {botMenuButton} = this;
      if(botMenuButton) {
        if(waitingForWebView) {
          return;
        }

        const tempId = ++webViewTempId;
        waitingForWebView = true;

        Promise.resolve().then(() => {
          if(webViewTempId !== tempId) {
            return;
          }

          return this.chat.openWebApp({
            botId,
            url: botMenuButton.url,
            buttonText: botMenuButton.text,
            fromBotMenu: true
          });
        }).finally(() => {
          if(webViewTempId === tempId) {
            waitingForWebView = false;
          }
        });
        return;
      }

      // * a menu button that comes while the profile loads takes the list's place: the list does not open under it
      const middleware = this.getMiddleware(() => !this.botMenuButton && this.helperType !== 'edit');
      const isShown = icon.classList.contains('state-back');
      if(isShown) {
        this.botCommands.toggle(true);
      } else {
        this.botCommands.setUserId(botId, middleware);
      }
    }, {listenerSetter: this.listenerSetter});

    this.botCommands.addEventListener('visible', () => {
      icon.classList.add('state-back');
      this.botCommands.container.removeAttribute('aria-hidden');
      if(!this.botMenuButton) {
        this.botCommandsToggle.setAttribute('aria-expanded', 'true');
      }
    });

    this.botCommands.addEventListener('hiding', () => {
      icon.classList.remove('state-back');
      this.botCommands.container.setAttribute('aria-hidden', 'true');
      if(!this.botMenuButton) {
        this.botCommandsToggle.setAttribute('aria-expanded', 'false');
      }
    });
  }

  private constructRecorder() {
    this.recordingController = new ChatRecording(this);
  }

  public constructPeerHelpers() {
    if(!this.excludeParts.reply) {
      this.constructReplyElements();

      if(!this.excludeParts.forwardOptions) {
        this.constructForwardElements();
        this.constructWebPageElements();
      }
    }

    this.mountMessageInput();
    this.newMessageWrapper = this.richMessageInput.row;
    this.inputMessageContainer = this.richMessageInput.content;

    if(REPLY_IN_TOPIC) {
      this.replyInTopicOverlay = document.createElement('div');
      this.replyInTopicOverlay.classList.add('reply-in-topic-overlay', 'hide');
      this.replyInTopicOverlay.append(i18n('Chat.Input.ReplyToAnswer'));
    }

    if(!this.excludeParts.emoticons) this.btnToggleEmoticons = this.createButtonIcon('smile toggle-emoticons', {noRipple: true, ariaLabel: 'Emoji'});

    this.btnSendGift = this.createButtonIcon('gift toggle-send-gift float hide', {
      noRipple: true,
      ariaLabel: 'Chat.Menu.SendGift'
    });
    attachClickEvent(this.btnSendGift, () => {
      this.stopDictationForHandOff();
      showSendGiftPopup({peerId: this.chat.peerId});
    }, {listenerSetter: this.listenerSetter});

    if(this.goDownBtn) {
      this.goDownUnreadBadge = createBadge('span', 24, 'primary');
      this.goDownBtn.append(this.goDownUnreadBadge);
    }

    if(!this.excludeParts.mentionButton) {
      this.constructMentionButton();
      this.constructMentionButton('reaction');
      this.constructMentionButton('pollVote');
    }

    if(!this.excludeParts.scheduled) {
      this.constructScheduledButton();
    }

    if(!this.excludeParts.replyMarkup) {
      this.constructReplyMarkup();
    }

    if(!this.excludeParts.botCommands) {
      this.constructBotCommands();
    }

    const inputThis = this;
    let attachMenuEditorSelection: ReturnType<ChatInputEditor['captureSelection']>;
    const createAttachPremiumLabel = (key: LangPackKey, richMessage?: boolean) => {
      const label = i18n(key);
      if(richMessage) {
        label.append(this.richMessageInput.toolbar.createPremiumIndicator());
        return label;
      }
      const indicator = generatePremiumIcon();
      indicator.classList.add('message-input-editor-premium-star');
      indicator.hidden = rootScope.premium;
      label.append(indicator);
      this.listenerSetter.add(rootScope)('premium_toggle', () => {
        indicator.hidden = rootScope.premium;
      });
      return label;
    };
    const runAttachEditorCommand = (
      command: (editor: ChatInputEditor) => boolean
    ) => {
      const editor = this.messageInputEditor;
      if(!editor) return false;
      if(attachMenuEditorSelection) {
        editor.restoreSelection(attachMenuEditorSelection, false);
      }
      return command(editor);
    };

    this.attachMenuButtons = [{
      icon: 'image',
      richMessageAction: 'visualMedia',
      text: 'Chat.Input.Attach.PhotoOrVideo',
      onClick: () => this.onAttachClick(
        false,
        true,
        true,
        getAttachRichMediaTarget(
          this.messageInputExpanded,
          attachMenuEditorSelection
        )
      ),
      verify: () => canUploadAsWhenEditing({asWhat: 'media', message: this.editMessage})
    }, {
      icon: 'note',
      richMessageAction: 'audio',
      textElement: createAttachPremiumLabel('Chat.Input.Editor.Toolbar.Audio', true),
      onClick: () => this.onAttachClick(
        false,
        false,
        false,
        getAttachRichMediaTarget(
          this.messageInputExpanded,
          attachMenuEditorSelection
        ),
        true
      ),
      verify: () => (
        this.messageInputExpanded &&
        canUploadAsWhenEditing({asWhat: 'media', message: this.editMessage})
      )
    },
    {
      icon: 'document',
      richMessageAction: 'document',
      text: 'Chat.Input.Attach.Document',
      onClick: () => this.onAttachClick(true),
      verify: () => canUploadAsWhenEditing({asWhat: 'document', message: this.editMessage})
    }, {
      icon: 'note',
      text: 'SharedMusicTab2',
      onClick: async() => {
        const middleware = this.chat.middlewareHelper.get();
        if(!this.ephemeralComposer && !(await this.canAttach('send_audios')) || !middleware()) {
          return;
        }

        this.stopDictationForHandOff();
        const {default: showMusicSearchPopup} = await import('@components/popups/musicSearch');
        if(!middleware()) return;
        showMusicSearchPopup({chat: this.chat});
      },
      verify: async() => {
        if(this.editMsgId || this.isWelcomeComposer) return false;
        const {appSavedMusicManager} = this.managers;
        const {music_search_username} = await apiManagerProxy.getAppConfig();
        return !!music_search_username || appSavedMusicManager.hasCachedMusic();
      }
    }, {
      icon: 'location',
      richMessageAction: 'location',
      textElement: createAttachPremiumLabel('AttachLocation'),
      onClick: () => void this.richMessageInput.showMap(attachMenuEditorSelection),
      verify: () => (
        !this.editMsgId &&
        !!this.messageInputEditor &&
        !!this.richMessageInput?.canWriteRich &&
        this.managers.appMessagesManager.isRichMessageMapAvailable()
      )
    }, {
      icon: 'text_add',
      richMessageAction: 'article',
      textElement: createAttachPremiumLabel('Chat.Input.Attach.Article', true),
      onClick: () => {
        this.setMessageInputExpanded(true, true);
        // the menu's focus trap would pull the caret back and then hand it to the attach button
        contextMenuController.close();
        runAttachEditorCommand((editor) => {
          editor.focus();
          return true;
        });
      },
      verify: () => !!this.richMessageInput?.expandable
    }, {
      icon: 'group',
      richMessageAction: 'groupCollage',
      textElement: createAttachPremiumLabel('Chat.Input.Editor.Media.GroupAsCollage', true),
      onClick: () => runAttachEditorCommand((editor) => (
        editor.groupSelectedRichMedia('collage')
      )),
      verify: () => (
        !this.editMsgId &&
        !!this.messageInputEditor?.canGroupSelectedRichMedia()
      )
    }, {
      icon: 'flip',
      richMessageAction: 'groupSlideshow',
      textElement: createAttachPremiumLabel('Chat.Input.Editor.Media.GroupAsSlideshow', true),
      onClick: () => runAttachEditorCommand((editor) => (
        editor.groupSelectedRichMedia('slideshow')
      )),
      verify: () => (
        !this.editMsgId &&
        !!this.messageInputEditor?.canGroupSelectedRichMedia()
      )
    }, {
      icon: 'brush',
      richMessageAction: 'editMedia',
      get text() {
        return getEditMediaLangKey(inputThis.editMessage);
      },
      onClick: () => this.editMediaWithEditor(),
      verify: () => canEditMessageMediaWithEditor(this.editMessage)
    }, {
      icon: 'gift',
      richMessageAction: 'giftPremium',
      text: 'GiftPremium',
      onClick: () => this.giftPremium(),
      verify: () => {
        if(this.editMsgId || this.isWelcomeComposer || !this.chat) return false;
        return Promise.all([
          this.chat.canGiftPremium(),
          this.managers.apiManager.getAppConfig()
        ]).then(([canGift, {premium_gift_attach_menu_icon}]) => !!(canGift && premium_gift_attach_menu_icon));
      }
    }, {
      icon: 'wallet',
      richMessageAction: 'sendMoney',
      text: 'WalletAttachMoney',
      onClick: () => this.sendMoney(),
      verify: async() => {
        const peerId = this.chat.peerId;
        if(!isWalletReleased() || this.editMsgId || this.ephemeralComposer || this.isWelcomeComposer) return false;
        if(!peerId.isUser() || peerId === rootScope.myId || this.chat.isBot) return false;
        const [regular, appConfig] = await Promise.all([
          this.managers.appUsersManager.isRegularUser(peerId.toUserId()),
          this.managers.apiManager.getAppConfig()
        ]);
        return regular && isWalletAvailable(appConfig);
      }
    }, {
      icon: 'poll',
      richMessageAction: 'poll',
      text: 'Poll',
      onClick: () => this.openPollCreation(),
      verify: () => {
        if(this.editMsgId || this.ephemeralComposer || this.isWelcomeComposer) return false;
        return (!this.chat.isMonoforum && this.chat.peerId.isAnyChat()) || this.chat.isBot || this.chat.peerId === rootScope.myId;
      }
    }, {
      icon: 'user',
      text: 'AttachContact',
      onClick: () => this.shareContacts(),
      verify: () => this.canShareContacts()
    }, {
      icon: 'checkround',
      richMessageAction: 'standaloneChecklist',
      text: 'Checklist',
      onClick: async() => {
        if(this.ephemeralComposer) {
          return;
        }

        const middleware = this.chat.middlewareHelper.get();
        if(!(await this.canAttach('send_polls')) || !middleware()) {
          return;
        }

        if(!rootScope.premium) {
          hotReloadGuard.showPremiumPopup({feature: 'todo'});
          return;
        }

        if(this.ephemeralComposer) {
          return;
        }

        this.stopDictationForHandOff();
        showChecklistPopup({chat: this.chat});
      },
      verify: () => !this.editMsgId && !this.chat.isBroadcast && !this.chat.isMonoforum && !this.ephemeralComposer && !this.isWelcomeComposer
    }];

    const attachMenuButtons = this.attachMenuButtons.slice();
    this.attachMenu = new AttachMenuButton;

    ButtonMenuToggle({
      container: this.attachMenu,
      buttonOptions: {noRipple: true},
      listenerSetter: this.listenerSetter,
      direction: 'top-right',
      buttons: this.attachMenuButtons,
      onOpenBefore: this.excludeParts.attachMenu ? undefined : async() => {
        attachMenuEditorSelection = this.messageInputEditor?.captureSelection();
        const richMessageEditorExpanded = this.messageInputExpanded;
        const attachMenuBots = (
          this.chat.isMonoforum ||
          this.isWelcomeComposer ||
          this.editMsgId ||
          !canShowAttachMenuAction('attachBot', richMessageEditorExpanded)
        ) ? [] : await Promise.race([
          // * with no connection there is no answer at all, and the files are chosen from this menu too
          pause(30).then((): AttachMenuBot[] => []),
          this.managers.appAttachMenuBotsManager.getAttachMenuBots().catch((): AttachMenuBot[] => [])
        ]);
        const buttons = attachMenuButtons.filter((button) => (
          canShowAttachMenuAction(
            button.richMessageAction,
            richMessageEditorExpanded
          )
        ));
        const attachMenuBotsButtons = attachMenuBots.filter((attachMenuBot) => {
          return attachMenuBot.pFlags.show_in_attach_menu;
        }).map((attachMenuBot) => {
          const icon = getAttachMenuBotIcon(attachMenuBot);
          const button: typeof buttons[0] = {
            richMessageAction: 'attachBot',
            regularText: wrapEmojiText(attachMenuBot.short_name),
            onClick: () => {
              this.chat.openWebApp({attachMenuBot, fromAttachMenu: true});
            },
            iconDoc: icon?.icon as MyDocument,
            verify: async() => attachMenuBotMatchesPeer(attachMenuBot, this.chat)
          };

          return button;
        });

        buttons.splice(buttons.length, 0, ...attachMenuBotsButtons);
        this.attachMenuButtons.splice(0, this.attachMenuButtons.length, ...buttons);
      },
      onOpen: () => {
        this.emoticonsDropdown?.toggle(false);
        this.onMenuToggle?.(true);
      },
      onClose: () => {
        this.onMenuToggle?.(false);
      }
    });
    this.attachMenu.classList.add('attach-file');

    this.btnSuggestPost = ButtonIcon('suggested hide', {ariaLabel: 'SuggestedPosts.SuggestAPost'});
    attachClickEvent(this.btnSuggestPost, wrapAsyncClickHandler(async() => {
      await this.openSuggestPostPopup();
    }));

    this.btnAutoDeletePeriod = ButtonIcon('auto_delete_circle_clock hide', {ariaLabel: 'AutoDeleteMessages'});
    attachClickEvent(this.btnAutoDeletePeriod, wrapAsyncClickHandler(() => this.openAutoDeletePopup()));

    this.btnSilentPosting = this.createButtonIcon('unmute float hide', {noRipple: true, ariaLabel: 'ChannelSilentBroadcast'});
    attachClickEvent(this.btnSilentPosting, wrapAsyncClickHandler(() => this.toggleSilentPosting()), {listenerSetter: this.listenerSetter});

    this.fileInput = document.createElement('input');
    this.fileInput.type = 'file';
    this.fileInput.multiple = true;
    this.fileInput.style.display = 'none';

    this.richMessageInput.mountAccessories([this.botCommandsToggle, this.attachMenu].filter(Boolean), [
      this.btnScheduled,
      this.btnToggleReplyMarkup,
      this.btnSuggestPost,
      this.btnAutoDeletePeriod,
      this.btnSilentPosting,
      this.btnSendGift,
      this.btnReaction,
      this.btnToggleEmoticons,
      this.fileInput
    ].filter(Boolean));

    if(this.replyElements?.container) this.rowsWrapper.append(this.replyElements.container);
    this.autocompleteHelperController = new AutocompleteHelperController();
    this.stickersHelper = new StickersHelper(this.rowsWrapper, this.autocompleteHelperController, this.chat, this.managers);
    this.emojiHelper = new EmojiHelper(this.rowsWrapper, this.autocompleteHelperController, this, this.managers);
    this.emojiHelper.addSibling(this.stickersHelper);
    this.emojiHelper.attachStickersHelper(this.stickersHelper);
    if(!this.excludeParts.commandsHelper) this.commandsHelper = new CommandsHelper(this.rowsWrapper, this.autocompleteHelperController, this, this.managers);
    this.mentionsHelper = new MentionsHelper(this.rowsWrapper, this.autocompleteHelperController, this, this.managers);
    this.inlineHelper = new InlineHelper(this.rowsWrapper, this.autocompleteHelperController, this.chat, this.managers);
    this.rowsWrapper.append(this.newMessageWrapper);

    this.btnCancelRecord = this.createButtonIcon('bin_filled btn-circle btn-record-cancel chat-input-secondary-button chat-secondary-button', {ariaLabel: 'Delete'});

    this.btnSendContainer = document.createElement('div');
    this.btnSendContainer.classList.add('btn-send-container');

    this.btnSend = this.createButtonIcon();
    this.btnSend.classList.add('btn-circle', 'btn-send', 'animated-button-icon');
    const icons: [Icon, string][] = [
      ['microphone_filled', 'record'],
      ['recordround_filled', 'record-video'],
      ['forward', 'forward']
    ];
    const getIconClasses = (type: string) => ['animated-button-icon-icon', 'btn-send-icon-' + type];
    const stopSquare = document.createElement('span');
    stopSquare.classList.add(...getIconClasses('stop'));
    const timer = document.createElement('span');
    timer.classList.add(...getIconClasses('slowmode'));
    timer.dir = 'ltr';
    this.btnSend.append(
      timer,
      ...(['send', 'schedule', 'edit'] as const).map((type) => createSendGlyph(type, ...getIconClasses(type))),
      ...icons.map(([name, type]) => Icon(name, ...getIconClasses(type))),
      stopSquare
    );
    this.aiSendSparkles = (['send', 'schedule'] as const).map((icon) => ({
      icon,
      sparkles: new AiSendSparkles(this.btnSend.querySelector<HTMLElement>('.btn-send-icon-' + icon)!, icon === 'schedule')
    }));

    this.addStarsBadge();

    this.btnSendContainer.append(this.btnSend);

    this.listenerSetter.add(rootScope)('language_apply', () => {
      if(this.sendBtnIcon) this.updateSendBtnLabel();
    });

    createRoot((dispose) => {
      this.chat.destroyMiddlewareHelper.onDestroy(dispose);
      const [effect, setEffect] = createSignal<DocId>();
      this.effect = effect;
      this.setEffect = setEffect;
      this.btnSendContainer.append(unwrapSolidElement(SelectedEffect({effect: () => this.effect() ?? ''})) as HTMLElement);

      createEffect(on(() => {
        const full = this.chat.fullPeer();
        if(full?._ !== 'channelFull' || !full.slowmode_next_send_date) return;
        const chat = usePeer(this.chat.peerId);
        if(chat?._ === 'channel' && hasSlowMode(chat) && !hasEnoughBoosts(full)) return full.slowmode_next_send_date;
      }, (until) => {
        if(!until && !this.slowModeTime) return;
        const tick = () => {
          const left = slowModeLeft(until);
          const visibilityChanged = !!left !== !!this.slowModeTime;
          timer.textContent = this.slowModeTime = left ? `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` : '';
          if(visibilityChanged) this.updateSendBtn();
          else if(this.sendBtnIcon === 'slowmode') this.updateSendBtnLabel();
          if(!left) dispose();
        };
        const dispose = eachSecond(tick, false);
        onCleanup(dispose);
        tick();
      }));

      const [aiSendStylePeerId, setAiSendStylePeerId] = createSignal<PeerId>();
      this.setAiSendStylePeerId = setAiSendStylePeerId;
      createEffect(() => {
        const peerId = aiSendStylePeerId();
        const chatStyle = peerId && appState.aiChatStyles?.[peerId];
        // * read here, so that the label follows the mirror, which changes a style in place
        const style = chatStyle ? getAiSendStyleOfChatStyle(chatStyle) : undefined;
        this.btnSend.classList.toggle('has-ai-send-style', !!chatStyle);
        if(this.sendBtnIcon) {
          this.updateSendBtnLabel(style);
          this.updateAiSendSparkles();
        }
      });
      createEffect(on(() => liteMode.getAnimationLevel(), () => {
        this.aiSendSparkles?.forEach(({sparkles}) => sparkles.updateLevel());
      }, {defer: true}));
    });

    const menuSend = (send: () => void) => () => this.sendFromMenu(send);
    this.sendMenu = new SendMenu({
      onSilentClick: menuSend(() => {
        this.sendSilent = true;
        if(this.recording) this.recordingController.finishRecordingFromMenu();
        else this.sendMessage();
      }),
      aiSendStyleLabel: () => {
        const style = !this.recording && this.getAiSendStyle();
        return style ? formatAiSendStyleLabel(style) : '';
      },
      onSendWithoutAiStyleClick: menuSend(() => this.sendAsWritten()),
      onRemoveAiStyleClick: async() => {
        // * said of the chat it was asked in, while in sight: the composer may have gone to another one meanwhile, or
        // * another chat may cover it
        const isSameTarget = this.captureSendMenuTarget();
        if(await this.saveAiSendStyle(undefined) && isSameTarget()) {
          toastNew({langPackKey: 'AiEditor.ApplyOnSend.Removed'});
        }
      },
      onScheduleClick: menuSend(() => {
        if(this.recording) this.recordingController.scheduleRecording();
        else this.scheduleSending(undefined);
      }),
      onSendWhenOnlineClick: menuSend(() => {
        if(this.recording) this.setScheduleTimestamp(SEND_WHEN_ONLINE_TIMESTAMP, () => this.recordingController.finishRecordingFromMenu());
        else this.setScheduleTimestamp(SEND_WHEN_ONLINE_TIMESTAMP, this.sendMessage.bind(this, true));
      }),
      middleware: this.chat.destroyMiddlewareHelper.get(),
      openSide: 'top-left',
      onContextElement: this.btnSend,
      onOpen: () => {
        const good = !this.ephemeralComposer &&
          this.chat.type !== ChatType.Scheduled &&
          !this.isWelcomeComposer &&
          this.sendBtnIcon !== 'stop' &&
          !this.stopAiSendStyle &&
          !this.isSendHeldByDictation() &&
          (this.recording || !this.isInputEmpty() || !!(this.forwarding && Object.keys(this.forwarding).length)) &&
          !this.editMsgId;
        if(good || this.canDictateFromSendMenu()) {
          this.emoticonsDropdown?.toggle(false);
        }

        return good;
      },
      canDictate: () => this.canDictateFromSendMenu(),
      captureTarget: () => this.captureSendMenuTarget(),
      onDictationClick: () => {
        contextMenuController.close();
        this.startDictation();
      },
      onToggle: (open) => this.recordingController.setVoiceRecordingMenuGuard(open),
      canSendWhenOnline: this.canSendWhenOnline,
      withEffects: () => this.chat.peerId.isUser() && this.chat.peerId !== rootScope.myId,
      effectsWithinMenu: () => mediaSizes.isLessThanFloatingLeftSidebar,
      effect: () => this.effect() ?? '',
      onEffect: (effect) => {
        this.setEffect(effect);
        this.saveDraftDebounced();
      }
    });

    // btnCancelRecord is built above but intentionally not appended to the DOM.
    this.newMessageWrapper.append(this.btnSendContainer);

    this.constructDictation();


    if(this.btnToggleEmoticons) {
      this.emoticonsDropdown.attachButtonListener(this.btnToggleEmoticons, this.listenerSetter);
      this.listenerSetter.add(this.emoticonsDropdown)('open', this.onEmoticonsOpen);
      this.listenerSetter.add(this.emoticonsDropdown)('close', this.onEmoticonsClose);

      if(emoticonsDropdown === this.emoticonsDropdown) {
        const observer = new ResizeObserver(this.updateEmoticonsUnder);
        this.listenerSetter.add(this.emoticonsDropdown)('openAfterLayout', () => {
          this.emoticonsClosing = false;
          this.updateEmoticonsUnder();
        });
        this.listenerSetter.add(this.emoticonsDropdown)('closed', () => {
          this.emoticonsClosing = false;
          this.emoticonsSlide?.cancel();
          this.emoticonsSlide = undefined;
          this.updateEmoticonsUnder();
          if(this.emoticonsDropdown.chatInput === this) this.replyKeyboard?.resume();
        });
        observer.observe(this.chatInput);
        this.chat.destroyMiddlewareHelper.onDestroy(() => {
          observer.disconnect();
          this.emoticonsSlide?.cancel();
        });
        createRoot((dispose) => {
          this.chat.destroyMiddlewareHelper.onDestroy(dispose);
          createEffect(() => {
            const shouldBeTop = windowSize.height >= 570 && windowSize.width > 600;
            this.emoticonsDropdown.getElement().classList.toggle('is-under', !shouldBeTop);
            if(!shouldBeTop && this.emoticonsDropdown.isActive()) this.emoticonsDropdown.chatInput.onEmoticonsUnder();
          });
        });
      }
    }

    this.attachMessageInputListeners();
    if(IS_STICKY_INPUT_BUGGED) fixSafariStickyInputFocusing(this.messageInput);

    this.listenerSetter.add(rootScope)('streamed_message_stoppable', ({peerId, threadId, stoppable}) => {
      this.setStreamStoppable(stoppable, peerId, threadId);
    });

    this.listenerSetter.add(rootScope)('settings_updated', () => {
      if(this.stickersHelper || this.emojiHelper) {
        this.previousQuery = '';
        this.checkAutocomplete();
      }

      this.messageInputField?.measureHeight();
    });

    if(this.chat) {
      this.setChatListeners();
    }

    this.constructRecorder();

    this.updateSendBtn();

    this.listenerSetter.add(this.fileInput)('change', (e) => {
      const fileList = (e.target as HTMLInputElement & EventTarget).files;
      this.handleSelectedFiles(fileList ? Array.from(fileList) : []);
    }, false);
    this.listenerSetter.add(this.fileInput)('cancel', () => this.handleSelectedFiles([]));

    attachClickEvent(this.btnSend, this.onBtnSendClick, {listenerSetter: this.listenerSetter, touchMouseDown: true});

    this.saveDraftDebounced = debounce(() => this.saveDraft(), 2500, false, true);

    const makeControlButton = (langKey: LangPackKey | HTMLElement, filled?: boolean) => {
      const button = Button(`btn-primary ${filled ? 'btn-color-primary' : 'btn-transparent'} text-bold chat-input-control-button chat-input-plate-button`);
      button.append(langKey instanceof HTMLElement ? langKey : i18n(langKey));
      return button;
    };

    this.botStartBtnText = new I18n.IntlElement({key: 'BotStart'});
    this.botStartBtn = makeControlButton(this.botStartBtnText.element);
    this.unblockBtn = makeControlButton('Unblock');
    this.joinBtn = this.chat.topbar && makeControlButton('ChannelJoin', true);
    this.channelMuteBtn = makeControlButton('ChatList.Context.Mute');
    this.channelMuteBtn.classList.add('hide');
    this.newsControls = this.chat.topbar && new NewsChannelControls({
      getPeerId: () => this.newsControlsPeerId,
      managers: this.managers,
      listenerSetter: this.listenerSetter,
      makeButton: makeControlButton,
      onChange: () => this.updateNewsControls()
    });
    this.onlyPremiumBtnText = new I18n.IntlElement({key: 'Chat.Input.PremiumRequiredButton', args: [0, document.createElement('a')]});
    this.onlyPremiumBtn = makeControlButton(this.onlyPremiumBtnText.element);
    const frozenText = document.createElement('span');
    frozenText.classList.add('chat-input-frozen-text');
    const frozenText1 = i18n('Chat.Input.FrozenButton1');
    frozenText1.classList.add('danger');
    const frozenText2 = i18n('Chat.Input.FrozenButton2');
    frozenText2.classList.add('secondary', 'chat-input-frozen-text-subtitle');
    frozenText.append(frozenText1, frozenText2);
    this.frozenBtn = makeControlButton(frozenText);
    this.welcomeLimitText = new I18n.IntlElement({key: 'WelcomeMessages.LimitReached', args: [0]});
    this.welcomeLimitPlate = document.createElement('div');
    this.welcomeLimitPlate.classList.add('chat-input-plate-button', 'chat-input-welcome-limit');
    this.welcomeLimitPlate.setAttribute('role', 'status');
    this.welcomeLimitPlate.append(this.welcomeLimitText.element);

    // * the last chat's button is on screen till the next chat is, whose id the actions would take. Checked here and not in
    // * them: a link with a start parameter starts the bot while it is being opened (`ChatBubbles`)
    const attachControlClick = (button: HTMLElement, callback: () => void) => {
      attachClickEvent(button, () => {
        if(!this.isSendHeldByOpening()) callback();
      }, {listenerSetter: this.listenerSetter});
    };

    attachControlClick(this.botStartBtn, this.startBot);
    attachControlClick(this.unblockBtn, this.unblockUser);
    attachClickEvent(this.onlyPremiumBtn, () => {
      hotReloadGuard.showPremiumPopup();
    }, {listenerSetter: this.listenerSetter});
    attachClickEvent(this.frozenBtn, () => {
      showFrozenPopup();
    }, {listenerSetter: this.listenerSetter});
    this.joinBtn && attachControlClick(this.joinBtn, () => this.chat.topbar.onJoinClick(this.joinBtn));
    attachControlClick(this.channelMuteBtn, () => {
      this.managers.appMessagesManager.togglePeerMute({peerId: this.chat.peerId});
    });

    this.pinnedControlBtn = Button('btn-primary btn-transparent text-bold chat-input-control-button chat-input-plate-button', {icon: 'unpin'});

    this.listenerSetter.add(this.pinnedControlBtn)('click', () => {
      const peerId = this.chat.peerId;

      showPinMessagePopup(peerId, 0, true, () => this.chat.closePinnedMessages(), this.chat.threadId || this.chat.monoforumThreadId);
    });

    this.openChatBtn = makeControlButton('OpenChat');
    attachClickEvent(this.openChatBtn, () => {
      if(!this.chat.threadId) return;
      this.chat.appImManager.setInnerPeer({
        peerId: this.chat.threadId
      });
    }, {listenerSetter: this.listenerSetter});

    this.directControlBtn = this.createButtonIcon('comments hide', {ariaLabel: 'OpenChat'});
    attachClickEvent(this.directControlBtn, () => {
      const channel = this.chat.peer as MTChat.channel;
      const monoforumId = channel?.linked_monoforum_id;
      if(monoforumId) {
        this.chat.appImManager.setInnerPeer({peerId: monoforumId.toPeerId(true)});
      }
    }, {listenerSetter: this.listenerSetter});

    this.giftControlBtn = this.createButtonIcon('gift hide', {ariaLabel: 'Chat.Menu.SendGift'});
    attachControlClick(this.giftControlBtn, () => {
      showSendGiftPopup({peerId: this.chat.peerId});
    });

    const controlPlate = this.controlPlate = ChatInputPlate({
      class: CHAT_INPUT_PLATE_SINGLE_CLASS,
      left: this.directControlBtn,
      right: this.giftControlBtn,
      center: [
        this.botStartBtn,
        this.unblockBtn,
        this.joinBtn,
        this.channelMuteBtn,
        ...(this.newsControls?.buttons ?? []),
        this.onlyPremiumBtn,
        this.frozenBtn,
        this.welcomeLimitPlate,
        this.pinnedControlBtn,
        this.openChatBtn
      ].filter(Boolean)
    }) as HTMLElement;

    this.controlContainer.append(...[
      controlPlate,
      this.replyInTopicOverlay
    ].filter(Boolean));
  }

  private setChatListeners() {
    // * closed, reloaded or put away by a phone, the page may not live to the pause in the typing the draft waits for
    const saveTyped = () => {
      if(this.saveDraftDebounced.isDebounced()) this.saveDraft();
    };
    this.listenerSetter.add(document)('visibilitychange', () => {
      if(document.hidden) saveTyped();
    });
    this.listenerSetter.add(window)('pagehide', saveTyped);

    this.listenerSetter.add(rootScope)('global_privacy_update', () => {
      this.updateGiftButtonVisibility();
    });

    this.listenerSetter.add(rootScope)('chat_update', (chatId) => {
      const {peerId} = this.chat;
      if(peerId?.isAnyChat() && peerId.toChatId() === chatId) {
        this.updateNewsControls();
      }
    });
    createRoot((dispose) => {
      this.chat.destroyMiddlewareHelper.onDestroy(dispose);
      createEffect(on(isNewsAvailable, () => this.chat.peerId?.isAnyChat() && this.updateNewsControls(), {defer: true}));
    });

    this.listenerSetter.add(rootScope)('welcome_message_new', (message) => {
      if(this.isWelcomeComposer && message.peerId === this.chat.peerId) void this.updateWelcomeMessagesLimit();
    });

    this.listenerSetter.add(rootScope)('welcome_messages_delete', ({peerId, mids}) => {
      if(!this.isWelcomeComposer || peerId !== this.chat.peerId) return;
      if(this.editMsgId !== undefined && mids.includes(this.editMsgId)) this.onEditedMessageDeleted();
      void this.updateWelcomeMessagesLimit();
    });

    this.listenerSetter.add(rootScope)('peer_full_update', (peerId) => {
      if(peerId === this.chat?.peerId) {
        this.updateGiftButtonVisibility();
        this.updateSilentPosting();
        this.updateEphemeralComposer();
        this.profileChangedPeerId = peerId;
        this.profileLayouts.clean();
        this.refreshBotCommands(peerId);
        if(this.previousQuery?.startsWith('/')) {
          this.previousQuery = undefined;
          this.checkAutocomplete();
        }
      }
    });

    this.listenerSetter.add(rootScope)('draft_updated', ({peerId, threadId, monoforumThreadId, draft, force}) => {
      if(isMyNotes(this.chat) && this.chat.peerId === peerId) threadId ??= this.chat.threadId;

      // a message that left the field is on its way: what is there now is the next message's, for neither its
      // draft clear nor a draft saved before it went to touch
      if(this.takeOwnDraftUpdate(peerId, threadId, monoforumThreadId, !!draft, force)) {
        return;
      }

      // A local media placeholder cannot be represented in a server draft yet.
      // Keep it authoritative until the upload resolves instead of letting an
      // echo of the partial/empty draft remove the visible preview.
      if(
        this.chat.peerId === peerId &&
        this.messageInputEditor?.hasPendingRichMediaUploads()
      ) return;

      // A send in another tab only clears the ordinary draft.
      if(!draft && force && this.editMsgId !== undefined) return;
      if(!isSameChatTarget(this.chat, {peerId, threadId, monoforumThreadId}) || hasNoDraft(this.chat)) return;
      // a forced clear is our OWN send completing (clearDraft: true): what was still to be saved went with it, and
      // it clears the field whatever it holds - otherwise the input never clears after sending while typing. Any
      // other draft takes the field only while it holds what the server has (`canTakeDraftFromElsewhere`)
      if(!draft && force) this.saveDraftDebounced.clearTimeout();
      this.setDraft(draft, true, force);
    });

    this.listenerSetter.add(this.appImManager)('peer_changing', (chat) => this.onPeerChanging(chat));

    this.listenerSetter.add(this.appImManager)('chat_changing', ({from, to}) => {
      if(this.chat === from) {
        this.autocompleteHelperController.toggleListNavigation(false);
        // * the only word a chat over another gets when one is picked in the list: no `peer_changing` comes for it
        this.onPeerChanging(from);
      } else if(this.chat === to) {
        this.autocompleteHelperController.toggleListNavigation(true);
      }
    });

    this.listenerSetter.add(this.appImManager)('tab_changing', (tabId) => this.onTabChanging(tabId));

    this.darkOverlays = overlayCounter.hasDarkOverlays;
    this.listenerSetter.add(overlayCounter)('change', () => this.onOverlaysChange());

    this.listenerSetter.add(rootScope)('scheduled_delete', ({peerId, mids}) => {
      if(this.chat.type === ChatType.Scheduled && this.chat.peerId === peerId && this.editMsgId !== undefined && mids.includes(this.editMsgId)) {
        this.onEditedMessageDeleted();
      }
    });

    this.listenerSetter.add(rootScope)('message_edit', ({storageKey, peerId, mid, message}) => {
      if(this.helperType !== 'reply' || this.replyToMsgId !== mid || this.replyToQuote || this.replyToPollOption) return;
      if((this.replyToPeerId ?? this.chat.peerId) !== peerId || !storageKey.endsWith('_history')) return;
      this.helperFunc?.(message);
    });

    this.listenerSetter.add(rootScope)('history_delete', ({peerId, msgs}) => {
      if(hasNoDraft(this.chat)) return;

      if(this.chat.peerId === peerId && this.editMsgId !== undefined && msgs.has(this.editMsgId)) {
        this.onEditedMessageDeleted();
      }

      if((this.replyToPeerId ?? this.chat.peerId) === peerId && this.replyToMsgId && msgs.has(this.replyToMsgId)) {
        this.dropReply();
      }

      const forwardingMids = this.forwarding?.[peerId];
      if(forwardingMids?.some((mid) => msgs.has(mid))) {
        const {[peerId]: _, ...forwarding} = this.forwarding!;
        const mids = forwardingMids.filter((mid) => !msgs.has(mid));
        if(mids.length) forwarding[peerId] = mids;

        if(Object.keys(forwarding).length) {
          this.forwarding = forwarding;
          this.helperFunc?.();
        } else {
          this.clearHelper();
          this.updateSendBtn();
        }
      }
    });

    this.listenerSetter.add(rootScope)('ephemeral_history_delete', ({peerId, msgs}) => {
      if(this.chat.peerId === peerId && this.replyToMsgId && msgs.has(this.replyToMsgId)) {
        this.dropReply();
      }
    });

    this.listenerSetter.add(rootScope)('dialogs_multiupdate', (dialogs) => {
      if(dialogs.has(this.chat.peerId) && (this.chat.type === ChatType.Chat || this.chat.type === ChatType.Discussion)) {
        if(this.startParam === BOT_START_PARAM) {
          this.setStartParam();
        } else {
          this.center(true);
        }
      }
    });

    this.listenerSetter.add(rootScope)('auto_delete_period_update', ({peerId, period}) => {
      if(this.chat.peerId !== peerId) return;

      if(period) {
        this.btnAutoDeletePeriod.replaceChildren(createAutoDeleteIcon(period));
        this.btnAutoDeletePeriod.classList.remove('hide');
      } else {
        this.btnAutoDeletePeriod.classList.add('hide');
      }
    });

    this.listenerSetter.add(rootScope)('dialog_notify_settings', (dialog) => {
      if(this.chat.peerId === dialog.peerId) {
        this.updateChannelMuteButton();
        this.updateSilentPosting();
      }
    });

    // * the setting of all channels, which the button goes by too
    this.listenerSetter.add(rootScope)('notify_settings', ({peer}) => {
      if(peer._ === 'notifyBroadcasts') this.updateChannelMuteButton();
    });
  }

  private setSilentPosting(silent: boolean) {
    if(this.btnSilentPosting.ariaPressed === '' + silent) return false;
    this.btnSilentPosting.ariaPressed = '' + silent;
    replaceButtonIcon(this.btnSilentPosting, silent ? 'mute' : 'unmute');
    return true;
  }

  private async updateSilentPosting() {
    if(!this.btnSilentPosting || this.btnSilentPosting.classList.contains('hide')) return;
    const {peerId} = this.chat;
    const silent = await this.managers.appNotificationsManager.isSilentPosting(peerId);
    if(this.chat.peerId !== peerId || !this.setSilentPosting(silent)) return;
    const params = await this.getPlaceholderParams();
    if(this.chat.peerId === peerId) this.updateMessageInputPlaceholder(params);
  }

  private async toggleSilentPosting() {
    if(this.isSendHeldByOpening()) return;
    const {managers} = this;
    const {peerId} = this.chat;
    const silent = this.btnSilentPosting.ariaPressed !== 'true';
    try {
      await managers.appNotificationsManager.setSilentPosting(peerId, silent);
    } catch(err) {
      toastError(err as ApiError, 'silent posting error', managers);
      return;
    }

    if(this.chat.peerId !== peerId) return;
    await this.updateSilentPosting();
    toastNew({langPackKey: silent ? 'ChannelNotifyMembersInfoOff' : 'ChannelNotifyMembersInfoOn'});
  }

  private handleSelectedFiles(selectedFiles: File[]) {
    const current = this.fileSelectionIsCurrent?.();
    const ephemeralSnapshot = this.fileSelectionEphemeralSnapshot;
    const isEphemeral = !!ephemeralSnapshot || this.ephemeralComposer || this.isWelcomeComposer;
    const files = !current ? [] : isEphemeral ? selectedFiles.slice(0, 1) : selectedFiles;
    if(current && files.length !== selectedFiles.length) {
      toastNew({langPackKey: 'Ephemeral.SingleAttachment'});
    }
    const selection = this.richMediaInsertSelection;
    const action = this.richMediaItemAction;
    this.fileSelectionIsCurrent = undefined;
    this.fileSelectionEphemeralSnapshot = undefined;
    this.richMediaInsertSelection = undefined;
    this.richMediaItemAction = undefined;
    this.fileInput.multiple = true;
    this.fileInput.value = '';
    this.fileSelectionPromise?.resolve(files);
    if(!files.length) return;

    const newMediaPopup = getCurrentNewMediaPopup();
    if(selection) {
      void this.richMessageInput.insertMedia(files, selection, action, this.willAttachType === 'document');
    } else if(newMediaPopup) {
      newMediaPopup.addFiles(files);
    } else {
      showNewMediaPopup(this.chat, files, this.willAttachType, undefined, undefined, ephemeralSnapshot);
    }
  }

  private async getReachedWelcomeMessagesLimit(load?: boolean) {
    const {peerId} = this.chat;
    const [count, limit] = await Promise.all([
      this.managers.appMessagesManager.getWelcomeMessagesCount(peerId, load),
      this.managers.appMessagesManager.getWelcomeMessagesLimit()
    ]);
    return count >= limit ? limit : undefined;
  }

  private async checkWelcomeMessagesLimit() {
    if(!this.isWelcomeComposer || this.editMsgId) return true;
    const limit = await this.getReachedWelcomeMessagesLimit();
    if(limit === undefined) return true;
    toastNew({langPackKey: 'WelcomeMessages.LimitReached', langPackArguments: [limit]});
    return false;
  }

  private async updateWelcomeMessagesLimit(load?: boolean) {
    const {peerId} = this.chat;
    const limit = this.isWelcomeComposer ? await this.getReachedWelcomeMessagesLimit(load) : undefined;
    if(this.chat.peerId !== peerId || this.welcomeLimitReached === limit) return;
    this.welcomeLimitReached = limit;
    if(limit) this.welcomeLimitText.compareAndUpdate({args: [limit]});
    void this.center(true);
  }

  public onAttachClick = this.openAttachmentPicker.bind(this);

  private async openAttachmentPicker(
    documents?: boolean,
    photos?: boolean,
    videos?: boolean,
    richMediaInsertSelection?: ReturnType<ChatInputEditor['captureSelection']>,
    audios?: boolean,
    richMediaItemAction?: RichMediaItemInsertAction
  ) {
    const middleware = this.getMiddleware();
    const {peerId, threadId} = this.chat;
    const editMsgId = this.editMsgId;
    const editor = this.messageInputEditor;
    const inputGeneration = this.inputValueGeneration;
    const isCurrent = () => middleware() && this.chat.peerId === peerId && this.chat.threadId === threadId &&
      this.editMsgId === editMsgId && this.messageInputEditor === editor && this.inputValueGeneration === inputGeneration;
    const initialEphemeralSnapshot = this.getEphemeralSendingSnapshot();
    if(
      !richMediaInsertSelection &&
      this.messageInputExpanded &&
      this.messageInputEditor &&
      !!(documents || photos || videos || audios)
    ) {
      richMediaInsertSelection = this.messageInputEditor.captureSelection();
    }

    if(
      !initialEphemeralSnapshot &&
      !richMediaInsertSelection &&
      !this.editMessage &&
      await this.showSlowModeTooltipOnAttach()
    ) {
      return;
    }
    if(!(await this.checkWelcomeMessagesLimit()) || !isCurrent()) return;

    this.fileSelectionPromise?.resolve([]);
    const promise = this.fileSelectionPromise = deferredPromise();
    this.fileSelectionIsCurrent = isCurrent;
    this.richMediaInsertSelection = richMediaInsertSelection;
    this.richMediaItemAction = richMediaItemAction;
    this.fileInput.multiple = richMediaItemAction?.action !== 'replace';
    this.fileInput.value = '';

    promise.then(() => idleController.removeEventListener('change', onIdleChange));

    // * where the dialog has no `cancel` event, the window getting its focus back is the only sign that it closed: that
    // * settles the promise for those waiting on it (the stories viewer resumes its story), and nothing more. The focus
    // * can come back while the dialog is still open (an app embedding the page refocuses it), and the files can come
    // * later than the focus (one that is downloaded first) - the selection stays open for them till `change`, `cancel`
    // * or the next pick
    const onIdleChange = (idle: boolean) => {
      if(promise !== this.fileSelectionPromise) {
        promise.resolve([]);
        return;
      }

      if(!idle) {
        setTimeout(() => {
          promise.resolve([]);
        }, 1000);
      }
    };
    idleController.addEventListener('change', onIdleChange);

    if(documents) {
      this.fileInput.removeAttribute('accept');
      this.willAttachType = 'document';
    } else {
      const accept = [...new Set([
        ...(photos ? IMAGE_MIME_TYPES_SUPPORTED : []),
        // * .mov is selectable even when not natively playable — the send popup converts it to mp4
        ...(videos ? [...VIDEO_MIME_TYPES_SUPPORTED, 'video/quicktime'] : []),
        ...(audios ? [
          ...RICH_MESSAGE_AUDIO_MIME_TYPES_SUPPORTED,
          ...RICH_MESSAGE_AUDIO_FILE_EXTENSIONS_SUPPORTED
        ] : [])
      ])].join(', ');

      this.fileInput.setAttribute('accept', accept || '*/*');
      this.willAttachType = 'media';
    }

    this.fileSelectionEphemeralSnapshot = initialEphemeralSnapshot || this.getEphemeralSendingSnapshot();
    // * the system's picker covers the page and the app sees nothing of it: nothing is heard into the field meanwhile
    this.stopDictationForHandOff();
    this.fileInput.click();
    this.onFileSelection?.(promise);
  }

  public _center(neededFakeContainer?: HTMLElement, animate?: boolean) {
    if(!neededFakeContainer && !this.inputContainer.classList.contains('is-centering')) {
      return;
    }

    if(neededFakeContainer === this.fakeWrapperTo) {
      return;
    }

    const fakeSelectionWrapper = neededFakeContainer || this.fakeWrapperTo;
    if(!fakeSelectionWrapper) {
      return;
    }
    const forwards = !!neededFakeContainer;
    const oldFakeWrapperTo = this.fakeWrapperTo;
    let transform = '', borderRadius = '', needTranslateX = 0;
    const fakeSelectionRect = fakeSelectionWrapper.getBoundingClientRect();
    const fakeRowsRect = this.fakeRowsWrapper.getBoundingClientRect();
    const widthFrom = fakeRowsRect.width;
    const widthTo = fakeSelectionRect.width;

    if(widthFrom !== widthTo) {
      const scale = (widthTo) / widthFrom;
      const initTranslateX = (widthFrom - widthTo) / 2;
      needTranslateX = fakeSelectionRect.left - fakeRowsRect.left - initTranslateX;

      if(forwards) {
        transform = `translateX(${needTranslateX}px) scaleX(${scale})`;

        if(scale < 1) {
          const br = 16;
          borderRadius = '' + (br + br * (1 - scale)) + 'px';
        }
      }
    }

    this.fakeWrapperTo = neededFakeContainer;
    // * the field under the button is out of sight only: it would keep the focus, and Enter would send its draft unseen.
    // * Messages being selected put their bar over the button, and the field stays as it was
    if(neededFakeContainer !== this.fakeSelectionWrapper) this.rowsWrapper.inert = this.isFieldReplaced;

    if(forwards) this.replyKeyboard?.suspend();
    else this.replyKeyboard?.resume();

    const duration = animate ? 200 : 0;
    SetTransition({
      element: this.inputContainer,
      className: 'is-centering',
      forwards,
      duration
    });
    SetTransition({
      element: this.rowsWrapperWrapper,
      className: 'is-centering-to-control',
      forwards: !!(forwards && neededFakeContainer && neededFakeContainer.classList.contains('chat-input-control')),
      duration
    });
    this.rowsWrapper.style.transform = transform;
    this.rowsWrapper.style.borderRadius = borderRadius;

    return {
      transform,
      borderRadius,
      needTranslateX: oldFakeWrapperTo && (
          (
            neededFakeContainer &&
            neededFakeContainer.classList.contains('chat-input-control') &&
            oldFakeWrapperTo === this.fakeSelectionWrapper
          ) || oldFakeWrapperTo.classList.contains('chat-input-control')
        ) ? needTranslateX * -.5 : needTranslateX,
      widthFrom,
      widthTo
    };
  }

  /** Whether a text can be typed here now: the field is there, with no button in its place */
  public canTypePlain() {
    return this.canSendPlain() && !this.isFieldReplaced;
  }

  /** A reply begun by a gesture now would come up once the edit is over, behind the button */
  public get isEditInPlaceOfButton() {
    return !!(this.editMsgId && this.isButtonNeeded);
  }

  public canReplyByGesture() {
    return this.canTypePlain() && !this.isEditInPlaceOfButton;
  }

  /** The field is out of sight, with the chat's draft in it: a button stands in its place (Join, Start, Unblock…), or the list has none (Recent Actions) */
  public get isFieldReplaced() {
    return this.chat.noInput || (!!this.fakeWrapperTo && this.fakeWrapperTo === this.controlContainer);
  }

  public async center(animate = false) {
    // While a peer change is in progress the plate must switch instantly —
    // otherwise an animated centering (e.g. from `dialogs_multiupdate`) races
    // `finishPeerChange` and the control plate flickers on chat switch.
    // Captured before the await so it reflects the moment `center` was called.
    const animated = animate && !this.peerChanging;
    const neededFakeContainer = await this.getNeededFakeContainer();
    // * a selection can begin while it is asked what stands there
    return this._center(this.chat.selection?.isSelecting ? this.fakeSelectionWrapper : neededFakeContainer, animated);
  }

  public setStartParam(startParam?: string) {
    if(this.startParam === startParam) {
      return;
    }

    this.startParam = startParam;
    this.center(true);
  }

  public unblockUser = () => {
    const toggle = this.toggleControlButtonDisability = toggleDisability([this.unblockBtn], true);
    const peerId = this.chat.peerId;
    const middleware = this.getMiddleware(() => {
      return this.chat.peerId === peerId && this.toggleControlButtonDisability === toggle;
    });

    this.managers.appUsersManager.toggleBlock(peerId, false).then(() => {
      this.releaseControlButton(toggle, middleware);
    }, (err: ApiError) => {
      this.releaseControlButton(toggle, middleware);
      toastError(err, 'unblock error');
    });
  };

  public startBot = () => {
    const {startParam} = this;

    const toggle = this.toggleControlButtonDisability = toggleDisability([this.botStartBtn], true);
    const peerId = this.chat.peerId;
    const middleware = this.getMiddleware(() => {
      return this.chat.peerId === peerId &&
        this.toggleControlButtonDisability === toggle;
    });

    this.managers.appMessagesManager.startBot(peerId.toUserId(), undefined, startParam).then(() => {
      // * the bot's /start in the list may have cleared it already
      if(this.releaseControlButton(toggle, middleware) && this.startParam === startParam) {
        this.setStartParam();
      }
    }, (err: ApiError) => {
      this.releaseControlButton(toggle, middleware);
      toastError(err, 'start bot error');
    });
  };

  private releaseControlButton(toggle: () => void, middleware: () => boolean) {
    if(!middleware()) {
      return false;
    }

    toggle();
    this.toggleControlButtonDisability = undefined;
    return true;
  }

  public isReplyInTopicOverlayNeeded() {
    return REPLY_IN_TOPIC &&
      this.chat.isForum &&
      !this.chat.isForumTopic &&
      !this.replyToMsgId &&
      this.chat.type === ChatType.Chat;
  }

  public getJoinButtonType() {
    const {peerId, threadId, isMonoforum} = this.chat;
    if(peerId.isUser() || isMonoforum) {
      return;
    }

    const chat = this.chat.peer;
    const membershipAction = getChatMembershipAction(chat);
    if(
      !membershipAction ||
      membershipAction === 'leave' ||
      (chat as MTChat.channel).pFlags.broadcast
    ) {
      return;
    }

    // Forum topics require membership even where ordinary comment threads allow nonmembers to send.
    if((chat as MTChat.channel).pFlags.join_to_send || !threadId || this.chat.isForumTopic) {
      return membershipAction;
    }
  }

  public async isChannelControlNeeded() {
    if(!this.joinBtn || this.chat.type !== ChatType.Chat || this.chat.peerId.isUser() || this.chat.isMonoforum) {
      return false;
    }

    if(!(this.chat.peer as MTChat.channel)?.pFlags?.broadcast) {
      return false;
    }

    return !(await this.chat.canSend('send_messages'));
  }

  private isRepliesChat(peerId = this.chat.peerId) {
    return peerId === REPLIES_PEER_ID && this.chat.type === ChatType.Chat;
  }

  private updateChannelMuteButton() {
    if(!this.channelMuteBtn) {
      return;
    }

    const peerId = this.chat.peerId;
    this.managers.appNotificationsManager.isPeerLocalMuted({peerId}).then((muted) => {
      if(this.chat.peerId !== peerId) {
        return;
      }

      this.channelMuteBtn.replaceChildren(i18n(muted ? 'ChatList.Context.Unmute' : 'ChatList.Context.Mute'));
      this.newsControls?.setMuted(muted);
    });
  }

  private updateNewsControls() {
    if(!this.newsControls || this.chat.peerId !== this.newsControlsPeerId) {
      return;
    }

    const channel = this.chat.peer as MTChat.channel;
    const isNews = isNewsAvailable() && isNewsChannel(channel);
    const wasNews = this.newsControls.shown;
    if(!wasNews) {
      const plain = !this.joinBtn.classList.contains('hide') || !this.channelMuteBtn.classList.contains('hide');
      if(!isNews || !plain || !channel.pFlags.broadcast) return;
    }

    const centre = [this.joinBtn, this.channelMuteBtn, ...this.newsControls.buttons];
    const hadFocus = Modes.a11y && wasNews !== isNews && centre.includes(this.joinBtn.ownerDocument.activeElement as HTMLElement);

    if(isNews) {
      this.joinBtn.classList.add('hide');
      this.channelMuteBtn.classList.add('hide');
      this.newsControls.update(channel);
    } else {
      this.newsControls.update(undefined);
      const left = !!channel?.pFlags?.left;
      if(left) this.joinBtn.replaceChildren(i18n('Chat.Subscribe'));
      this.joinBtn.classList.toggle('hide', !left);
      this.channelMuteBtn.classList.toggle('hide', left);
      if(!left) this.updateChannelMuteButton();
    }

    if(hadFocus) {
      centre.find((button) => !button.classList.contains('hide'))?.focus();
    }
  }

  public async getNeededFakeContainer(startParam = this.startParam) {
    if(this.chat.selection?.isSelecting) {
      return this.fakeSelectionWrapper;
    } else if(
      this.chat.type === ChatType.Pinned ||
      (this.chat.type === ChatType.Saved && this.chat.threadId !== this.chat.peerId) ||
      (this.chat.peerId.isUser() && this.chat.isPremiumRequired) ||
      this.isRepliesChat() ||
      (this.frozenBtn && this.chat.appConfig.freeze_since_date && !(await this.chat.canSend()))
    ) {
      return this.controlContainer;
    }

    const isButtonNeeded = this.isButtonNeeded = !!(await this.chat.isStartButtonNeeded() ||
      this.isReplyInTopicOverlayNeeded() ||
      (this.chat.peerId.isUser() && this.chat.isUserBlocked) ||
      this.getJoinButtonType() ||
      await this.isChannelControlNeeded() ||
      (this.isWelcomeComposer && this.welcomeLimitReached));
    // * an edit needs the field, whatever new messages here ask for first (as Android); it can begin while that is being
    // * asked
    if(isButtonNeeded && !this.editMsgId) {
      return this.controlContainer;
    }
  }

  private onEmoticonsToggle = (open: boolean) => {
    if(!this.btnToggleEmoticons) {
      return;
    }

    if(!IS_TOUCH_SUPPORTED) {
      this.btnToggleEmoticons.classList.toggle('active', open);
    } else {
      replaceButtonIcon(this.btnToggleEmoticons, open ? 'keyboard' : 'smile');
    }
  };

  private onEmoticonsOpen = () => {
    this.onEmoticonsToggle(true);
    if(this.emoticonsDropdown.chatInput === this && this.emoticonsDropdown.getElement().classList.contains('is-under')) {
      this.onEmoticonsUnder();
    }
  };

  public onEmoticonsUnder() {
    const room = this.chat.handOverChatInputRoom('emoticons');
    this.emoticonsHandedRoom = room !== this.emoticonsUnderHeight;
    this.emoticonsUnderHeight = room;
    this.replyKeyboard?.suspend(false);
  }

  private emoticonsUnderHeight = 0;
  private emoticonsSlide?: Animation;
  private emoticonsClosing = false;
  private emoticonsHandedRoom = false;

  private updateEmoticonsUnder = () => {
    if(this.emoticonsClosing) return;
    const panel = this.emoticonsDropdown.getElement();
    const under = panel.parentElement === this.chatInput && panel.classList.contains('is-under') && panel.offsetHeight > 0;
    const style = under ? getComputedStyle(panel) : undefined;
    const height = style ? panel.offsetHeight + parseFloat(style.marginTop) -
      parseFloat(style.getPropertyValue('--emoticons-bottom-offset')) : 0;
    this.chatInput.classList.toggle('has-emoticons-under', under);
    const handed = this.emoticonsHandedRoom;
    if(under) this.emoticonsHandedRoom = false;
    if(this.emoticonsUnderHeight === height) {
      return;
    }

    const previous = this.emoticonsUnderHeight;
    this.emoticonsSlide?.cancel();
    this.emoticonsSlide = undefined;
    const motion = (!previous || !height || handed) && canSlideComposer(this.chatInput);
    this.emoticonsUnderHeight = height;
    this.chat.setChatInputKeyboardHeight(height, motion ? KEYBOARD_DURATION : undefined, 'emoticons');
    if(motion) {
      const animation = this.emoticonsSlide = slideComposer(this.chatInput, height - previous, 0);
      animation.finished.then(() => {
        if(this.emoticonsSlide !== animation) return;
        this.emoticonsSlide = undefined;
        animation.cancel();
      }, noop);
    }
  };

  private onEmoticonsClose = () => {
    this.onEmoticonsToggle(false);
    this.emoticonsHandedRoom = false;
    // * the field goes down with the panel under it, which stays laid out meanwhile (`EmoticonsDropdown.getCloseDelay`)
    // * and is cancelled once it is gone (`closed`)
    if(this.emoticonsUnderHeight && canSlideComposer(this.chatInput)) {
      const height = this.emoticonsUnderHeight;
      this.emoticonsClosing = true;
      this.emoticonsSlide?.cancel();
      this.emoticonsUnderHeight = 0;
      this.chat.setChatInputKeyboardHeight(0, KEYBOARD_DURATION, 'emoticons');
      this.emoticonsSlide = slideComposer(this.chatInput, 0, height);
    }
    // The dropdown still counts as open during this event, so resume the reply keyboard in a microtask.
    if(this.emoticonsDropdown.chatInput === this && !this.emoticonsClosing) queueMicrotask(() => this.replyKeyboard?.resume());
  };

  public isEmoticonsOpen() {
    return !!this.emoticonsDropdown?.isActive() && this.emoticonsDropdown.chatInput === this;
  }

  public getReadyToSend(callback: () => void) {
    return this.chat.type === ChatType.Scheduled ? (this.scheduleSending(callback), true) : (callback(), false);
  }

  /** What a send made outside the field goes with: in the scheduled messages its time is picked first, none if it was not */
  public async takeSendingParams() {
    if(this.chat.type !== ChatType.Scheduled) {
      return this.chat.getMessageSendingParams();
    }

    let sendingParams: MessageSendingParams | undefined;
    await this.scheduleSending(() => {
      sendingParams = this.chat.getMessageSendingParams();
      this.resetSendingFlags();
    });
    // * the picker tells of a time picked only: closed without one, it is just gone
    const picker = PopupElementTsx.getPopups(DATE_PICKER_POPUP_KIND).pop();
    if(picker) await new Promise<void>((resolve) => picker.middlewareHelper.onDestroy(resolve));
    return sendingParams;
  }

  /**
   * A bot command picked from a list (the commands helper, the bot's menu): it takes the field's place and goes as the
   * field's send does - so not while the dictation's guard holds the send (`isSendHeldByDictation`), and the draft is
   * not touched then: checked before the field is replaced, not by the send after it. `onSend`: once it went.
   */
  public sendBotCommand(text: string, ephemeralReceiverId?: UserId, onSend?: () => void) {
    if(this.isSendHeldByOpening() || this.isSendHeldByDictation()) return false;
    return this.getReadyToSend(() => {
      if(this.isSendHeldByDictation()) return;
      this.messageInputField.setValueSilently(text);
      void this.sendMessage(true, ephemeralReceiverId);
      onSend?.();
    });
  }

  /** The payment for a text sent past the field, by a press on it; what goes to a bot privately costs nothing */
  public async prepareStarsForText(text: string, ephemeral: boolean, peerId: PeerId) {
    if(ephemeral || (this.chat.peerId === peerId && this.getEphemeralCommandResolution(text).state !== 'none')) return;
    return this.prepareStarsForMessage(peerId);
  }

  /** The chat may have gone to another one while slow mode was looked at: its price and trust are not `peerId`'s */
  public prepareStarsForMessage(peerId: PeerId) {
    return this.chat.peerId === peerId ?
      this.paidMessageInterceptor.prepareStarsForPayment(1) :
      PaidMessagesInterceptor.prepareStarsForPayment({messageCount: 1, peerId});
  }

  public canSendWhenOnline = async() => {
    const peerId = this.chat.peerId;
    if(rootScope.myId === peerId || !peerId.isUser()) {
      return false;
    }

    if(!(await this.managers.appUsersManager.isUserOnlineVisible(peerId))) {
      return false;
    }

    const user = this.chat.peer as User.user;
    return user.status?._ !== 'userStatusOnline';
  };

  public setScheduleTimestamp(timestamp: number, callback: () => void, repeatPeriod?: number, silent?: boolean) {
    const middleware = this.getMiddleware();
    if(refuseScheduleTimeInPast(timestamp)) {
      return;
    }

    this.scheduleDate = timestamp;
    this.scheduleRepeatPeriod = repeatPeriod;
    this.sendSilent = silent || undefined;
    callback();

    if(this.chat.type !== ChatType.Scheduled && this.chat.type !== ChatType.Stories && timestamp) {
      setTimeout(() => { // ! need timeout here because .forwardMessages will be called after timeout
        if(!middleware()) {
          return;
        }

        PopupElementTsx.getPopups(STICKERS_POPUP_KIND).forEach((popup) => popup.hide());
        this.appImManager.openScheduled(this.chat.peerId, this.getScheduledThreadId());
      }, 0);
    }
  }

  public getMiddleware(...args: Parameters<Chat['bubbles']['getMiddleware']>) {
    return this.chat.bubbles.getMiddleware(...args);
  }

  public async scheduleSending(
    callback?: () => void,
    initDate?: Date,
    initRepeatPeriod?: number,
    dictationTurn?: number,
    silence?: Pick<ScheduleSendingPopupOptions, 'initSilent' | 'canSendSilently'>
  ) {
    // * the field's own send waits for the dictation's guard as a press does: a schedule would stop the recognizer
    // * before its last words came in
    const sendsField = !callback;
    if(sendsField && this.isSendHeldByDictation()) return;
    callback ??= this.sendMessage.bind(this, true);

    if(this.ephemeralComposer) {
      toastNew({langPackKey: 'Ephemeral.CantSchedule'});
      return;
    }

    this.stopDictationForHandOff(dictationTurn);
    const turn = this.getDictationTurn();

    const middleware = this.getMiddleware();
    const canSendWhenOnline = await this.canSendWhenOnline();
    if(!middleware() || this.isDictationNewerThan(turn)) {
      return;
    }

    showScheduleSendingPopup({
      initDate,
      onPick: (timestamp, repeatPeriod, silent) => {
        if(!middleware() || (sendsField && this.isDictationNewerThan(turn))) {
          return;
        }

        this.setScheduleTimestamp(timestamp, callback, repeatPeriod, silent);
      },
      canSendWhenOnline,
      initRepeatPeriod,
      initSilent: this.sendSilent,
      // * a channel's silent posts go without a sound whatever is picked here
      canSendSilently: this.btnSilentPosting?.ariaPressed === 'true' ? false : undefined,
      ...silence
    });
  }

  public async setUnreadCount() {
    if(!this.goDownUnreadBadge) {
      return;
    }

    // * the counts of another chat put in are not a change of these, and do not roll - whichever
    // * call puts them in first, the peer's first update or the end of the peer change
    const chatKey = [this.chat.peerId, this.chat.threadId, this.chat.monoforumThreadId].join();

    // * the group's count is not of the comments, which have their own - and are read with the group too
    const {peerId, threadId, historyStorage} = this.chat;
    const commentsCount = this.chat.type === ChatType.Discussion &&
      await this.managers.appMessagesManager.getReadMaxIdIfUnread(peerId, threadId) ?
      historyStorage?.unreadCount :
      undefined;
    const shown = this.chat.type === ChatType.Discussion ? undefined : this.chat.monoforumThreadId ?
      await this.managers.monoforumDialogsStorage.getDialogByParent(this.chat.peerId, this.chat.monoforumThreadId) :
      await this.managers.dialogsStorage.getAnyDialog(this.chat.peerId, this.chat.threadId);

    // * nothing is unread in a chat of Saved Messages, and the buttons may hold the counts of the chat before it
    const dialog = shown && isSavedDialog(shown) ? undefined : shown;
    const isChat = this.chat.type === ChatType.Chat;

    assumeType<Partial<Pick<Dialog.dialog,
      | 'unread_count'
      | 'unread_mentions_count'
      | 'unread_reactions_count'
      | 'unread_poll_votes_count'
    >>>(dialog);

    const animate = this.unreadCountChatKey === chatKey;
    this.unreadCountChatKey = chatKey;
    const count = commentsCount ?? dialog?.unread_count;
    setBadgeCount(this.goDownUnreadBadge, count, undefined, animate);
    const isPeerLocalMuted = await this.managers.appNotificationsManager.isPeerLocalMuted({
      peerId: this.chat.peerId,
      respectType: true,
      threadId: this.chat.threadId
    });
    this.goDownUnreadBadge.classList.toggle('badge-gray', isPeerLocalMuted);

    if(this.goMentionUnreadBadge) {
      const hasMentions = isChat && !!dialog?.unread_mentions_count;
      setBadgeCount(this.goMentionUnreadBadge, hasMentions ? dialog.unread_mentions_count : 0, undefined, animate);
      this.goMentionBtn.classList.toggle('is-visible', hasMentions);
    }

    if(this.goReactionUnreadBadge) {
      const hasReactions = isChat && !!dialog?.unread_reactions_count;
      setBadgeCount(this.goReactionUnreadBadge, hasReactions ? dialog.unread_reactions_count : 0, undefined, animate);
      this.goReactionBtn.classList.toggle('is-visible', hasReactions);
    }

    if(this.goPollVoteUnreadBadge) {
      const hasPollVotes = isChat && !!dialog?.unread_poll_votes_count;
      setBadgeCount(this.goPollVoteUnreadBadge, hasPollVotes ? dialog.unread_poll_votes_count : 0, undefined, animate);
      this.goPollVoteBtn.classList.toggle('is-visible', hasPollVotes);
    }
  }

  private getCurrentInputDraft(ignoreEmptyValue?: boolean): {
    draft?: DraftMessage.draftMessage,
    richMessage?: ChatInputRichMessage
  } {
    const {value, entities} = getRichValueWithCaret(this.messageInputField.input, true, false);
    const {legacyValue, richMessage} = deriveEditorDraftContent(this.messageInputEditor);
    const written = legacyValue?.value ?? value;
    let trimmed = trimRichText(written, legacyValue?.entities ?? entities);
    if(/^\s/.test(written)) trimmed = preventInlineBotQuery(trimmed);

    let draft: DraftMessage.draftMessage | undefined;
    if((richMessage || value.length || ignoreEmptyValue) || this.replyToMsgId || this.willSendWebPage) {
      // * the page of the link before this one is shown till this one's comes
      const webPage = this.getWebPagePromise ? null : this.willSendWebPage as WebPage.webPage | null;
      const webPageOptions = this.webPageOptions;
      const hasLargeMedia = !!webPage?.pFlags?.has_large_media;
      const replyTo = this.getReplyTo();
      const isBotforumAllChats = this.chat.isBotforum && !this.chat.threadId;
      draft = {
        _: 'draftMessage',
        date: tsNow(true),
        message: richMessage ? '' : trimmed.text,
        entities: !richMessage && trimmed.entities.length ? trimmed.entities : undefined,
        rich_message: richMessage?.output,
        pFlags: {
          no_webpage: richMessage ? true : this.noWebPage,
          invert_media: !richMessage && this.invertMedia || undefined
        },
        reply_to: !isBotforumAllChats && replyTo?.replyToMsgId !== undefined ? {
          _: 'inputReplyToMessage',
          reply_to_msg_id: replyTo.replyToMsgId,
          top_msg_id: isMyNotes(this.chat) ? undefined : this.chat.threadId,
          reply_to_peer_id: replyTo.replyToPeerId,
          // * a subscriber's own thread is the whole chat: the server is not told of it, as when sending
          monoforum_peer_id: this.chat.canManageDirectMessages ? replyTo.replyToMonoforumPeerId : undefined,
          poll_option: replyTo.replyToPollOption,
          ...(replyTo.replyToQuote && getInputReplyQuote(replyTo.replyToQuote))
        } : undefined,
        media: !richMessage && webPage ? {
          _: 'inputMediaWebPage',
          pFlags: {
            force_large_media: hasLargeMedia && webPageOptions?.largeMedia || undefined,
            force_small_media: hasLargeMedia && webPageOptions?.smallMedia || undefined,
            optional: true
          },
          url: webPage.url
        } : undefined,
        effect: this.effect()
      };
    }

    return {draft, richMessage};
  }

  public getCurrentInputAsDraft(ignoreEmptyValue?: boolean) {
    return this.getCurrentInputDraft(ignoreEmptyValue).draft;
  }

  /**
   * The unsupported-draft guard below protects the received copy only while the
   * composer has nothing of its own. A real user edit overrides that intent —
   * without this, everything typed after the guard armed is dropped without a
   * trace on the next chat switch.
   */
  private acceptUserEditOverUnsupportedRichMessageDraft() {
    this.suppressDraftSyncForUnsupportedRichMessage = false;
  }

  private captureFieldRefill() {
    const editor = this.messageInputEditor;
    if(!editor) {
      const isCurrent = captureInputContent(this.messageInput);
      return () => isCurrent(this.messageInputEditor);
    }

    const revision = getFieldDocumentRevision(editor);
    return () => {
      const current = this.messageInputEditor;
      return !!current && getFieldDocumentRevision(current) === revision;
    };
  }

  /**
   * Another chat is being opened, and till its first screen is in, the last one is still shown with its field: what is
   * sent from there would go to the chat being opened (`Chat.getMessageSendingParams` reads its ids)
   */
  public isSendHeldByOpening() {
    // * the next chat takes the field before its title and messages are up, when they have to be waited for
    return this.chat.peerChanged === false || this.isFieldOfAnotherChat();
  }

  private isFieldOfAnotherChat() {
    const {fieldOwner: owner, chat} = this;
    return !!owner && (
      !isSameChatTarget(owner, chat) ||
      // * a search opened over scheduled or welcome messages would publish at once what was written for them
      (!!owner.type && owner.type !== chat.type && isNonHistoryChatType(owner.type))
    );
  }

  /** Tells whether a send that began now still has its chat - and under stories, which share one field, its story - open */
  private captureSendTarget() {
    const target = getChatTarget(this.chat);
    const {replyToStoryId} = this;
    return () => isSameChatTarget(this.chat, target) &&
      (this.chat.type !== ChatType.Stories || this.replyToStoryId === replyToStoryId);
  }

  private getFieldOwner(): ChatTarget | undefined {
    const owner = this.fieldOwner;
    if(!owner || this.isFieldOfAnotherChat() || hasNoDraft(owner)) return;
    if(this.editMsgId || this.suppressDraftSyncForUnsupportedRichMessage) return;
    if(this.fieldRefill?.()) return;
    return getChatTarget(owner);
  }

  /** A scheduled message, a story's reply or a greeting is of the chat's ids, but no draft of that chat's */
  public isFieldDraft() {
    return !this.editMsgId && (DRAFT_CHAT_TYPES.has(this.chat.type) || isMyNotes(this.chat)) && !this.isMonoforumParent();
  }

  /**
   * All the direct messages of a channel in one chat, as its admin sees them: each of its threads has a draft of its
   * own, and it has none. A subscriber has a single thread, which is the chat itself, with the chat's draft
   */
  private isMonoforumParent() {
    return this.chat.isMonoforum && this.chat.canManageDirectMessages && !this.chat.monoforumThreadId;
  }

  /** For a group that became a supergroup: its own draft can no longer be opened */
  public copyDraftTo(peerId: PeerId) {
    if(this.chat.type !== ChatType.Chat || !this.getFieldOwner()) return;

    const {draft, richMessage} = this.getCurrentInputDraft();
    if(!draft?.message && !draft?.rich_message) return;
    Promise.resolve(this.managers.appDraftsManager.syncDraft({
      peerId,
      localDraft: {...draft, reply_to: undefined},
      inputRichMessage: richMessage?.input,
      onlyOverEmpty: true
    })).catch(noop);
  }

  public saveDraft() {
    const owner = this.getFieldOwner();
    if(
      !owner ||
      !this.chat.peerId ||
      hasNoDraft(this.chat) ||
      this.isMonoforumParent()
    ) {
      return;
    }

    // * all there is to save goes now: a save still waiting could only write over a newer draft from elsewhere
    this.saveDraftDebounced?.clearTimeout();
    const {draft, richMessage} = this.getCurrentInputDraft();
    // Hydration and leaving a chat must not publish the received draft back to
    // the server. The UI representation may differ from the server's flags.
    if(this.appliedInputDraft && draftsAreEqual(draft, this.appliedInputDraft.value)) return;
    const generation = this.inputValueGeneration;
    if(this.sentInputDraft?.generation === generation && draftsAreEqual(draft, this.sentInputDraft.value)) return this.sentInputDraft.saving;
    this.appliedInputDraft = undefined;
    const sent: NonNullable<typeof this.sentInputDraft> = this.sentInputDraft = {value: draft, generation};
    const onlyOverEmpty = this.givenBackGeneration === generation;
    this.givenBackGeneration = undefined;
    const revision = ++this.draftSaveRevision;
    const middleware = this.getMiddleware();
    return sent.saving = Promise.resolve(this.managers.appDraftsManager.syncDraft({
      ...owner,
      localDraft: draft,
      inputRichMessage: richMessage?.input,
      onlyOverEmpty
    })).then((saved) => {
      if(!(saved || onlyOverEmpty) || !middleware() || revision !== this.draftSaveRevision || generation !== this.inputValueGeneration) return;
      this.appliedInputDraft = {value: draft};
      if(!saved) void this.setDraft();
    }, noop).then(() => {
      if(this.sentInputDraft === sent) this.sentInputDraft = undefined;
    });
  }

  public mentionUser(peerId: PeerId, isHelper?: boolean) {
    Promise.resolve(this.managers.appPeersManager.getPeer(peerId)).then((peer) => {
      let str = '', entity: MessageEntity | undefined;
      const usernames = getPeerActiveUsernames(peer);
      if(usernames[0]) {
        str = '@' + usernames[0];
        if((peer as User.user).pFlags?.bot_guestchat) {
          this.knownGuestBots.add(usernames[0].toLowerCase());
        }
      } else {
        if(peerId.isUser()) {
          str = (peer as User.user).first_name || (peer as User.user).last_name || '';
        } else {
          str = (peer as MTChat.channel).title || '';
        }

        if(!str) {
          return;
        }

        entity = {
          _: 'messageEntityMentionName',
          length: str.length,
          offset: 0,
          user_id: peer.id
        };
      }

      str += ' ';
      this.insertAtCaret(str, entity, isHelper);
    });
  }

  public destroy() {
    this.richMessageInput?.destroy();
    this.autocompleteHelperController.destroy();
    this.placeholderParamsMiddlewareHelper.destroy();
    appNavigationController.removeItem(this.inputHelperNavigationItem);
    this.listenerSetter.removeAll();
    this.middlewareHelper.destroy();
    this.recordingController?.destroy();
    this.setCurrentHover();
    // * the draft was saved as the chat was left: the field is empty by now, and saved so it would erase that draft
    this.saveDraftDebounced?.clearTimeout();

    [
      this.replyElements?.menuContainer,
      this.forwardElements?.container,
      this.webPageElements?.container
    ].forEach((menu) => {
      // matches('body') instead of `=== document.body` so a menu floated into the Document PiP
      // window's body (getOverlayRoot) is still torn down — its parent is the PiP body, not the tab's.
      if(menu?.parentElement?.matches('body')) menu.remove();
    });
  }

  /**
   * The composer stops writing to the target it had (chat, topic, account, story or column changed, or cleanup): the
   * dictation ends first, keeping its words, so the outgoing draft saves them final. `sameDraft`: the field is only out
   * of sight - a dictation whose Stop was pressed for its own settings still writes its last words into the draft.
   */
  public onTargetLeaving(sameDraft?: boolean) {
    ++this.targetGeneration;
    this.sendMenu?.close();
    if(!sameDraft || !this.dictation?.isFinishingForSettings) this.dictation?.cancel();
    this.recordingController?.onTargetLeaving();
  }

  private onOverlaysChange() {
    const covered = overlayCounter.hasDarkOverlays > (this.darkOverlays ?? 0);
    this.darkOverlays = overlayCounter.hasDarkOverlays;
    if(covered) this.onTargetLeaving();
  }

  private onTabChanging(tabId: APP_TABS) {
    if(mediaSizes.isMobile && tabId !== APP_TABS.CHAT) this.onTargetLeaving(true);
  }

  private onPeerChanging(chat: Chat) {
    if(this.chat !== chat) return;
    this.onTargetLeaving();
    if(this.editMsgId && !hasNoDraft(chat) && !this.isMonoforumParent() && !this.isFieldOfAnotherChat()) {
      const key = getChatTargetKey(chat);
      if(!this.savingEdit && this.hasEditChanges()) editDrafts.set(key, {mid: this.editMsgId, draft: this.getCurrentInputAsDraft(true)!});
      else editDrafts.delete(key);
    }
    this.saveDraftOnLeaving();
  }

  /** Settles once the server has it */
  public saveDraftOnLeaving() {
    if(this.isFieldDraft()) return this.saveDraft();
  }

  public cleanup(helperToo = true) {
    this.onTargetLeaving();
    this.lastTimeType = 0;
    this.recordingController?.onChatTargetChange();
    this.setMessageInputExpanded(false);
    this.sendingMessage = this.savingEdit = undefined;
    this.ownSends = [];

    if(this.chat && !this.chat.peerId) {
      this.chatInput.classList.add('hide');
      this.goDownBtn.classList.add('hide');
      this.replyKeyboard?.toggle(false, false, false);
    }

    cancelSelection();

    this.startParam = undefined;
    this.fieldBeforeEdit = this.replyAfterEdit = undefined;

    if(this.toggleControlButtonDisability) {
      this.toggleControlButtonDisability();
      this.toggleControlButtonDisability = undefined;
    }

    if(this.messageInput) {
      this.clearInput();
      helperToo && this.clearHelper();
    }
  }

  private canTakeDraftFromElsewhere(saveRevision: number, currentDraft = this.getCurrentInputAsDraft()) {
    const applied = this.appliedInputDraft;
    return saveRevision === this.draftSaveRevision &&
      !!applied && draftsAreEqual(currentDraft, applied.value) &&
      !this.editMsgId && !this.forwarding && !this.suggestedPost;
  }

  public async setDraft(draft?: MyDraftMessage, fromUpdate = true, force = false) {
    // * what the media window took from the field goes back into it in a chat with no drafts too (saved there for none)
    const isGivenBack = !!draft && force && !fromUpdate;
    if(hasNoDraft(this.chat) && !isGivenBack) return false;
    // * the field takes a chat's draft once the chat's opening has given it the field (`clearInput`): till then it holds
    // * the last chat's, and a draft put into it - one from elsewhere, a layout's restore - would be saved for neither.
    // * The opening takes the drafts' latest
    if(this.isFieldOfAnotherChat()) return false;

    const middleware = this.getMiddleware();
    const generation = this.inputValueGeneration;
    const saveRevision = this.draftSaveRevision;
    // * the chat the draft is for: its ids change before its parts are let go (`Chat.setPeer`), and the next chat's
    // * draft read into the field then would be the last chat's to save
    const target = getChatTarget(this.chat);
    // * a draft from elsewhere is measured against the field as it comes: a save of the field's own ending while it
    // * waits says nothing of a draft that came before it ended
    const inStepOnArrival = fromUpdate && this.canTakeDraftFromElsewhere(saveRevision);
    // the field settles on the schema rich posting calls for first: an editor replaced while the
    // draft is fetched would drop it as stale, and an untouched rich draft would be converted
    await this.richMessageInput?.richReady;
    if(!middleware() || generation !== this.inputValueGeneration || !isSameChatTarget(this.chat, target)) return false;
    const contentIsCurrent = captureInputContent(this.messageInput, this.messageInputEditor);
    const isCurrent = () => middleware() && generation === this.inputValueGeneration && contentIsCurrent(this.messageInputEditor) &&
      isSameChatTarget(this.chat, target);

    if(!fromUpdate && !draft && !this.chat.isPreview) {
      if(this.editMsgId) return false;
      const edit = editDrafts.get(getChatTargetKey(target));
      if(edit && this.isFieldDraft() && !this.helperType && isInputEmpty(this.messageInput) && this.chat.getMessage(edit.mid)) {
        const editing = this.messageEditingGeneration + 1;
        await this.initMessageEditing(edit.mid, true, edit.draft);
        if(this.editMsgId) return true;
        // * the chat's opening asks for its draft twice: the edit is the later one's to bring back
        if(!isCurrent() || editing !== this.messageEditingGeneration) return false;
      }
    }

    if(!draft) {
      draft = !this.isMonoforumParent() ?
        await this.managers.appDraftsManager.getDraft(this.chat.peerId, this.chat.threadId || this.chat.monoforumThreadId) :
        undefined;

      if(!isCurrent()) return false;

      if(!draft) {
        this.suppressDraftSyncForUnsupportedRichMessage = false;
        if(force) {
          if(this.chat.container.classList.contains('is-helper-active')) {
            this.t();
          }

          ((this.chat.bubbles.messagesQueuePromise || Promise.resolve()) as Promise<any>).then(() => {
            fastRaf(() => {
              if(!isCurrent()) return;
              this.onMessageSent(true, undefined, true);
            });
          });
        } else if(!fromUpdate) {
          if(!this.getCurrentInputAsDraft()) this.appliedInputDraft = {value: undefined};
        } else {
          // A composer that holds no draft has nothing to clear, and
          // resetting the field would drop its undo history.
          const currentDraft = this.getCurrentInputAsDraft();
          if(currentDraft && inStepOnArrival && this.canTakeDraftFromElsewhere(saveRevision, currentDraft)) {
            this.clearInput(false, false);
            this.clearHelper();
            this.onMessageInput(undefined, true);
            this.appliedInputDraft = {value: this.getCurrentInputAsDraft()};
          }
        }

        return fromUpdate;
      }
    }

    const currentDraft = this.getCurrentInputAsDraft();
    const receivedDraftIsUnchanged = this.appliedInputDraft &&
      draftsAreEqual(currentDraft, this.appliedInputDraft.value);
    if(!force && (fromUpdate ?
      !(inStepOnArrival && this.canTakeDraftFromElsewhere(saveRevision, currentDraft)) :
      !isInputEmpty(this.messageInput) && !receivedDraftIsUnchanged
    )) return false;

    const replyTo = draft.reply_to as InputReplyTo.inputReplyToMessage;
    const draftReplyToMsgId = replyTo?.reply_to_msg_id;
    if(draftsAreEqual(draft, currentDraft)) {
      this.suppressDraftSyncForUnsupportedRichMessage = false;
      return false;
    }

    // An unsupported draft stays on the server until a local edit, but the empty field must still accept the next remote update.
    const keepInStep = () => {
      if(!force) this.appliedInputDraft = {value: this.getCurrentInputAsDraft()};
    };

    if(draft.rich_message && this.richMessageInput && !this.richMessageInput.canWriteRich) {
      this.suppressDraftSyncForUnsupportedRichMessage = true;
      keepInStep();
      return false;
    }

    if(draft.rich_message && (
      !this.messageInputEditor ||
      !canSafelyEditRichMessage(draft.rich_message)
    )) {
      toastNew({langPackKey: 'RichMessage.Error.UnsupportedContent'});
      this.suppressDraftSyncForUnsupportedRichMessage = !!draft.rich_message;
      keepInStep();
      return false;
    }

    if(fromUpdate) {
      this.clearHelper();
    }

    this.noWebPage = draft.pFlags.no_webpage;
    // * a chat opened to reply or to forward into it: the draft gives its text, not its reply
    const hasChosenHelper = !fromUpdate && !!(this.forwarding || (this.replyToMsgId && !this.replyIsAutomatic));
    const replySet = draftReplyToMsgId && !hasChosenHelper && this.initMessageReply({
      replyToMsgId: draftReplyToMsgId,
      replyToPeerId: replyTo.reply_to_peer_id && getPeerId(replyTo.reply_to_peer_id),
      replyToQuote: getReplyQuote(replyTo),
      replyToPollOption: replyTo.poll_option,
      replyToMonoforumPeerId: replyTo.monoforum_peer_id && getPeerId(replyTo.monoforum_peer_id)
    }, true);

    const inputSet = this.setInputValue(
      draftTextWithEntities(draft),
      fromUpdate,
      fromUpdate,
      draft,
      draft.rich_message
    );
    this.suppressDraftSyncForUnsupportedRichMessage = !inputSet && !!draft.rich_message;
    if(!inputSet) {
      keepInStep();
      return inputSet;
    }

    this.saveDraftDebounced.clearTimeout();

    if(isGivenBack) {
      // * the server may hold the field emptied by the window: saved as if typed, after the frame of `setInputValue`
      this.givenBackGeneration = this.inputValueGeneration;
      this.appliedInputDraft = undefined;
      fastRaf(() => {
        if(!middleware() || this.givenBackGeneration !== this.inputValueGeneration) return;
        this.appliedInputDraft = undefined;
        this.saveDraft();
      });
      return inputSet;
    }

    // * the chosen reply is the field's own change to save, after the frame of `setInputValue` too
    if(hasChosenHelper) {
      const chosenGeneration = this.inputValueGeneration;
      this.appliedInputDraft = {value: draft};
      fastRaf(() => {
        if(middleware() && chosenGeneration === this.inputValueGeneration) this.appliedInputDraft = {value: draft};
      });
    }

    // its reply is set once its message is read, after the text: what counts as applied takes the reply in then,
    // or saving the untouched field would publish the draft back. Only the reply: a change of the user's since
    // (the text, an effect) stays theirs to save
    if(replySet) {
      const appliedGeneration = this.inputValueGeneration;
      void replySet.then(() => {
        const applied = this.appliedInputDraft;
        const current = this.getCurrentInputAsDraft();
        const onlyReplyCame = applied && current && (applied.value ?
          deepEqual(current, applied.value, ['date', 'reply_to']) :
          !current.message && !current.rich_message && !current.media && !current.effect);
        if(
          middleware() &&
          appliedGeneration === this.inputValueGeneration &&
          onlyReplyCame &&
          this.replyToMsgId === draftReplyToMsgId
        ) {
          this.appliedInputDraft = {value: current};
        }
      });
    }

    return inputSet;
  }

  private createSendAs() {
    this.sendAsPeerId = undefined;

    if(
      this.chat?.isChannel &&
      !this.chat.isMonoforum &&
      (this.chat.type === ChatType.Chat || this.chat.type === ChatType.Discussion)
    ) {
      let firstChange = true;
      // The old Send As control stays mounted through the peer change and can still receive events for the outgoing chat.
      const isCurrent = () => this.sendAs === sendAs;
      const sendAs = this.sendAs = new ChatSendAs({
        managers: this.managers,
        onReady: (container, skipAnimation) => {
          if(!isCurrent()) return;
          let useRafs = 0;
          if(!container.parentElement) {
            this.newMessageWrapper.prepend(container);
            useRafs = 2;
          }

          this.updateOffset('as', true, skipAnimation, useRafs);
        },
        onChange: (sendAsPeerId) => {
          if(!isCurrent()) return;
          this.sendAsPeerId = sendAsPeerId;

          if(firstChange) {
            firstChange = false;
            return;
          }

          this.getPlaceholderParams().then((params) => {
            this.updateMessageInputPlaceholder(params);
          });
        }
      });
    } else {
      this.sendAs = undefined;
    }

    return this.sendAs;
  }

  private destroyReplacedSendAs() {
    this.replacedSendAs?.splice(0).forEach((sendAs) => sendAs.destroy());
  }

  public async finishPeerChange(options: Parameters<Chat['finishPeerChange']>[0]) {
    const {peerId, startParam, middleware} = options;
    const wasUserBlocked = this.chat.isUserBlocked;

    const profileUnchanged = this.layingOut();
    this.welcomeLimitReached = undefined;

    const {
      forwardElements,
      btnScheduled,
      replyKeyboard,
      goDownBtn,
      chatInput,
      botCommandsToggle,
      attachMenu
    } = this;

    // * kept by the composer, not by this layout: one never put up (the chat was left before its first screen) does not
    // * run what it returns, and the control it replaced would stay in the composer for good
    if(this.sendAs) (this.replacedSendAs ??= []).push(this.sendAs);
    const sendAs = this.createSendAs();
    const filteredAttachMenuButtons = this.filterAttachMenuButtons();

    const [
      isBroadcast,
      isBroadcastGroup,
      canPinMessage,
      isBot,
      canSend,
      canSendPlain,
      neededFakeContainer,
      ackedPeerFull,
      ackedScheduledMids,
      setSendAsCallback,
      peerTitleShort,
      isPremiumRequired,
      appConfig,
      autoDeletePeriod,
      canManageAutoDelete,
      peerMuted,
      silentPosting,
      ackedGlobalPrivacy,
      isAnonymousSending,
      isUserBlocked
    ] = await Promise.all([
      this.managers.appPeersManager.isBroadcast(peerId),
      this.managers.appPeersManager.isBroadcastGroup(peerId),
      this.managers.appPeersManager.canPinMessage(peerId),
      this.managers.appPeersManager.isBot(peerId),
      this.chat?.canSend('send_messages') || true,
      this.chat?.canSend('send_plain') || true,
      this.getNeededFakeContainer(startParam),
      modifyAckedPromise(this.managers.acknowledged.appProfileManager.getProfileByPeerId(peerId)),
      btnScheduled && (!this.chat.threadId || this.getScheduledThreadId()) ? modifyAckedPromise(this.managers.acknowledged.appMessagesManager.getScheduledMessagesOfThread(peerId, this.getScheduledThreadId())) : undefined,
      sendAs ? (sendAs.setPeerId(peerId), sendAs.updateManual(true)) : undefined,
      wrapPeerTitle({peerId, onlyFirstName: true}),
      this.chat.isPremiumRequiredToContact(),
      apiManagerProxy.getAppConfig(),
      modifyAckedPromise(this.chat.getAutoDeletePeriod()),
      this.chat.canManageAutoDelete(),
      this.managers.appNotificationsManager.isPeerLocalMuted({peerId}),
      this.managers.appNotificationsManager.isSilentPosting(peerId),
      this.btnSendGift ?
        modifyAckedPromise(this.managers.acknowledged.appPrivacyManager.getGlobalPrivacySettings()) :
        undefined,
      this.managers.appMessagesManager.isAnonymousSending(peerId),
      peerId.isUser() ? this.managers.appProfileManager.isCachedUserBlocked(peerId.toUserId()) : undefined
    ]);

    const placeholderParams = this.messageInput ? await this.getPlaceholderParams(canSendPlain, {
      isBroadcast,
      isBroadcastGroup,
      isAnonymousSending,
      isSilentPosting: silentPosting
    }) : undefined;

    return () => {
      if(!middleware()) {
        this.destroyReplacedSendAs();
        return;
      }

      // * the full profile may have come since the chat read it, before its listeners were there to hear of it
      // * unless an update heard meanwhile changed it: that one is newer than what was read here
      if(this.chat.isUserBlocked === wasUserBlocked) this.chat.isUserBlocked = isUserBlocked;
      const {isMonoforum, canManageDirectMessages, monoforumThreadId} = this.chat;

      chatInput.classList.toggle('hide', this.chat.noInput);

      if(goDownBtn) {
        goDownBtn.classList.toggle('is-broadcast', isBroadcast);
        goDownBtn.classList.remove('hide');
      }

      if(this.goDownUnreadBadge) {
        this.setUnreadCount();
      }

      if(this.chat?.type === ChatType.Pinned) {
        chatInput.classList.toggle('can-pin', canPinMessage);
      }

      if(btnScheduled && ackedScheduledMids) {
        btnScheduled.classList.add('hide');
        callbackify(ackedScheduledMids.result, (mids) => {
          if(!middleware() || !mids) return;
          btnScheduled.classList.toggle('hide', !mids.length);
        });
      }

      if(this.newMessageWrapper) {
        this.updateOffset(null, false, true);
      }

      if(botCommandsToggle) {
        this.hasBotCommands = undefined;
        this.botMenuButton = undefined;
        this.botCommands.toggle(true, undefined, true);
        this.updateBotCommandsToggle(true);
        botCommandsToggle.remove();
        if(isBot) {
          const result = ackedPeerFull.result;
          callbackify(result, (userFull) => {
            if(!middleware()) return;
            this.updateBotCommands(userFull as UserFull.userFull, !(result instanceof Promise));
          });
        }
      }

      this.destroyReplacedSendAs();
      // An uncached sender can mount while the first screen renders, before the offset reset above.
      if(sendAs?.container.parentElement) this.updateOffset('as', true, true);
      else setSendAsCallback?.();
      replyKeyboard?.setPeer(peerId);
      this.stopAiSendStyle?.();
      this.aiStyledContent = undefined;
      this.setAiSendStylePeerId(peerId);
      this.updateAgentComposer();

      let haveSomethingInControl = false;
      if(this.chat && this.frozenBtn) {
        const good = !haveSomethingInControl && !!appConfig.freeze_since_date && !canSend;
        haveSomethingInControl ||= good;
        this.frozenBtn.classList.toggle('hide', !good);
      }

      if(this.chat && this.joinBtn) {
        const type = this.getJoinButtonType();
        const channel = this.chat.peer as MTChat.channel;

        const cantPost = (isBroadcast || isBroadcastGroup) && !canSend &&
          this.chat.type === ChatType.Chat && !peerId.isUser() && !this.chat.isMonoforum;
        const showJoin = !!type || (cantPost && !!channel?.pFlags?.left);
        const showMute = (cantPost && !channel?.pFlags?.left) || this.isRepliesChat(peerId);
        const good = !haveSomethingInControl && (showJoin || showMute);
        haveSomethingInControl ||= good;

        const newsChannel = good && cantPost && isNewsAvailable() && isNewsChannel(channel) ? channel : undefined;
        this.newsControlsPeerId = peerId;
        this.newsControls?.update(newsChannel, peerMuted);

        this.joinBtn.classList.toggle('hide', !(good && showJoin) || !!newsChannel);
        if(good && showJoin) {
          const joinKey: LangPackKey = type === 'request' ?
            'ChannelJoinRequest' :
            isBroadcast ? 'Chat.Subscribe' : 'ChannelJoin';
          this.joinBtn.replaceChildren(i18n(joinKey));
        }

        this.channelMuteBtn.classList.toggle('hide', !(good && showMute) || !!newsChannel);
        if(good && showMute) {
          this.channelMuteBtn.replaceChildren(i18n(peerMuted ? 'ChatList.Context.Unmute' : 'ChatList.Context.Mute'));
        }

        const hasDirect = !!(good && channel?.linked_monoforum_id);
        const hasGift = good && isBroadcast;
        this.directControlBtn.classList.toggle('hide', !hasDirect);
        this.giftControlBtn.classList.toggle('hide', !hasGift);
        this.controlPlate.classList.toggle(CHAT_INPUT_PLATE_SINGLE_CLASS, !hasDirect && !hasGift);
      }

      if(this.chat && this.welcomeLimitPlate) {
        const good = !haveSomethingInControl && this.isWelcomeComposer;
        haveSomethingInControl ||= good;
        this.welcomeLimitPlate.classList.toggle('hide', !good);
      }

      if(this.chat && this.pinnedControlBtn) {
        const good = !haveSomethingInControl && this.chat.type === ChatType.Pinned;
        haveSomethingInControl ||= good;
        this.pinnedControlBtn.classList.toggle('hide', !good);
        this.pinnedControlBtn.replaceChildren(i18n(canPinMessage ? 'Chat.Input.UnpinAll' : 'Chat.Pinned.DontShow'));
      }

      if(this.chat && this.openChatBtn) {
        const savedPeerId = this.chat.threadId;
        const good = !haveSomethingInControl && this.chat.type === ChatType.Saved && savedPeerId !== undefined;
        haveSomethingInControl ||= good;
        if(good && savedPeerId !== undefined) {
          const peer = apiManagerProxy.getPeer(savedPeerId);
          const key: LangPackKey = (peer as MTChat.channel).pFlags.broadcast ? 'OpenChannel2' : (savedPeerId.isUser() ? ((peer as User.user).pFlags.bot ? 'BotWebViewOpenBot' : 'OpenChat') : 'OpenGroup2');
          const span = i18n(key);
          this.openChatBtn.querySelector('.i18n')?.replaceWith(span);
        }
        this.openChatBtn.classList.toggle('hide', !good);
      }

      if(REPLY_IN_TOPIC && this.chat) {
        const good = !haveSomethingInControl && this.chat.isForum && !this.chat.isForumTopic && this.chat.type === ChatType.Chat;
        haveSomethingInControl ||= good;
        this.replyInTopicOverlay.classList.toggle('hide', !good);
      }

      if(this.chat && this.onlyPremiumBtn) {
        const good = !haveSomethingInControl && !isBot && peerId.isUser() && isPremiumRequired;
        haveSomethingInControl ||= good;
        this.onlyPremiumBtnText.compareAndUpdate({
          args: [peerTitleShort, this.onlyPremiumBtnText.args![1]]
        });
        this.onlyPremiumBtn.classList.toggle('hide', !good);
      }

      if(this.chat) {
        const good = !haveSomethingInControl && !isBot && peerId.isUser();
        haveSomethingInControl ||= good;
        this.unblockBtn.classList.toggle('hide', !good);
      }

      if(this.chat) {
        this.btnSuggestPost.classList.toggle('hide', !this.canShowSuggestPostButton(!!this.helperType));
      }

      if(this.chat) {
        callbackify(autoDeletePeriod.result, (period) => {
          if(canManageAutoDelete && period) this.btnAutoDeletePeriod.replaceChildren(createAutoDeleteIcon(period));
          this.btnAutoDeletePeriod.classList.toggle('hide', !(canManageAutoDelete && period));
        });
      }

      if(this.btnSilentPosting) {
        this.btnSilentPosting.classList.toggle('hide', !isBroadcast || !canSend || (this.chat.type !== ChatType.Chat && this.chat.type !== ChatType.Scheduled));
        this.setSilentPosting(silentPosting);
        // it was read before the chat was drawn, and changes since then had no button to show themselves on
        this.updateSilentPosting();
      }

      if(this.btnSendGift) {
        this.btnSendGift.classList.add('hide');
        if(ackedGlobalPrivacy && this.giftButtonBasePeerEligible(peerId) && !isBot) {
          callbackify(ackedPeerFull.result, (peerFull) => {
            if(!middleware()) return;
            callbackify(ackedGlobalPrivacy.result, (globalPrivacy) => {
              if(!middleware()) return;
              this.btnSendGift.classList.toggle('hide', !this.shouldShowGiftButton(peerFull as UserFull.userFull, globalPrivacy));
            });
          });
        }
      }

      haveSomethingInControl ||= this.chat.isBotforum && this.chat.canManageBotforumTopics && !this.chat.isUserBlocked;

      this.botStartBtn.classList.toggle('hide', haveSomethingInControl);
      this.botStartBtnText.compareAndUpdate({key: this.chat.isUserBlocked ? 'BotUnblock' : 'BotStart'});

      let draftRestored: Promise<unknown> | undefined;
      if(this.messageInput) {
        draftRestored = this.updateMessageInput(
          canSend || haveSomethingInControl,
          canSendPlain && !this.chat.isTemporaryThread,
          placeholderParams,
          peerId.isUser() ? options.text : undefined,
          peerId.isUser() ? options.entities : undefined
        );
        this.messageInput.dataset.peerId = '' + peerId;

        if(filteredAttachMenuButtons && attachMenu) {
          filteredAttachMenuButtons.then((visible) => {
            if(!middleware()) {
              return;
            }

            attachMenu.toggleAttribute('disabled', !visible.length);
            attachMenu.classList.toggle('btn-disabled', !visible.length);
          });
        }
      }

      // * the same chat laid out anew (a profile that came late) names none: a link's is still to be sent
      if('startParam' in options) this.startParam = startParam;
      this.recordingController?.refreshVoiceForbidden();

      const applyLayout = () => {
        this.messageInputField?.measureHeight(undefined, true);
        // * `getNeededFakeContainer` had what the chat read, too: it knows nothing of a block that came with the profile
        this._center(neededFakeContainer ?? (this.chat.isUserBlocked && !this.editMsgId ? this.controlContainer : undefined), false);
        if(replyKeyboard) Promise.resolve(draftRestored).then(() => {
          if(middleware()) replyKeyboard.autoShow(false);
        }, noop);
      };
      if(options.deferInputLayout) options.deferInputLayout(applyLayout);
      else applyLayout();

      this.setStarsAmount(this.chat?.starsAmount);

      this.inputState.set({
        isMonoforumAllChats: isMonoforum && canManageDirectMessages && !monoforumThreadId,
        isReplying: !!this.helperType
      });

      this.laidOut(peerId, profileUnchanged);
      this.refreshStreamStoppable();
      if(this.isWelcomeComposer) void this.updateWelcomeMessagesLimit(true);
    };
  }

  private updateOffset(
    type: ChatInputOffset['type'],
    forwards: boolean,
    skipAnimation?: boolean,
    useRafs?: number,
    applySameType?: boolean
  ) {
    const prevOffset = this.hasOffset;
    const newOffset: ChatInputOffset = {type, forwards};
    if(deepEqual(prevOffset, newOffset) && !applySameType) {
      return;
    }

    this.hasOffset = newOffset;

    if(type) {
      this.newMessageWrapper.dataset.offset = type;
    } else {
      delete this.newMessageWrapper.dataset.offset;
    }

    if(prevOffset?.forwards === newOffset.forwards && !applySameType) {
      return;
    }

    SetTransition({
      element: this.newMessageWrapper,
      className: 'has-offset',
      forwards,
      duration: skipAnimation ? 0 : 300,
      useRafs
    });
  }

  private giftButtonBasePeerEligible(peerId: PeerId | undefined) {
    return !!peerId &&
      peerId.isUser() &&
      peerId !== rootScope.myId &&
      peerId !== SERVICE_PEER_ID &&
      peerId !== REPLIES_PEER_ID &&
      peerId !== HIDDEN_PEER_ID &&
      this.chat?.type === ChatType.Chat;
  }

  private shouldShowGiftButton(userFull: UserFull.userFull, globalPrivacy?: GlobalPrivacySettings) {
    if(!userFull) return false;
    const disallowed = userFull.disallowed_gifts?.pFlags;
    const allDisallowed = !!disallowed && !!disallowed.disallow_unlimited_stargifts &&
      !!disallowed.disallow_limited_stargifts &&
      !!disallowed.disallow_unique_stargifts &&
      !!disallowed.disallow_premium_gifts;
    if(allDisallowed) return false;
    const ownDisplay = !!globalPrivacy?.pFlags.display_gifts_button;
    const peerDisplay = !!userFull.pFlags.display_gifts_button;
    return ownDisplay || peerDisplay || (!!userFull.birthday && isBirthdayOnDate(userFull.birthday, new Date()));
  }

  private async updateGiftButtonVisibility() {
    if(!this.btnSendGift || !this.chat) return;
    const peerId = this.chat.peerId;
    if(!this.giftButtonBasePeerEligible(peerId)) {
      this.btnSendGift.classList.add('hide');
      return;
    }
    const [isBot, userFull, globalPrivacy] = await Promise.all([
      this.managers.appPeersManager.isBot(peerId),
      this.managers.appProfileManager.getProfile(peerId.toUserId()),
      this.managers.appPrivacyManager.getGlobalPrivacySettings()
    ]);
    if(this.chat?.peerId !== peerId) return;
    this.btnSendGift.classList.toggle('hide', isBot || !this.shouldShowGiftButton(userFull, globalPrivacy));
  }

  private layingOut() {
    this.peerChanging = true;
    return this.profileLayouts.get();
  }

  private laidOut(peerId: PeerId, profileUnchanged: Middleware) {
    this.peerChanging = false;
    this.laidOutPeerId = peerId;
    if(!profileUnchanged() && this.profileChangedPeerId === peerId) {
      void this.refreshBotCommands(peerId);
    }
  }

  private async refreshBotCommands(peerId: PeerId) {
    const isOpening = () => this.peerChanging || this.laidOutPeerId !== peerId;
    if(!this.chat.isBot || !this.botCommandsToggle || isOpening()) {
      return;
    }

    const userFull = await this.managers.appProfileManager.getCachedFullUser(peerId.toUserId());
    if(userFull && this.chat?.peerId === peerId && !isOpening()) {
      this.updateBotCommands(userFull);
    }
  }

  private updateBotCommands(userFull: UserFull.userFull, skipAnimation?: boolean) {
    const botInfo = userFull.bot_info;
    const menuButton = botInfo?.menu_button;
    const hasBotCommands = !!botInfo?.commands?.length;
    const botMenuButton = menuButton?._ === 'botMenuButton' ? menuButton : undefined;
    if(botMenuButton?.text) {
      this.botCommandsLabel.update({key: undefined});
      this.botCommandsToggle.setAttribute('aria-label', botMenuButton.text);
    } else {
      // Unconditional update refreshes the label even if the toggle was detached during a language switch.
      this.botCommandsLabel.update({key: 'Chat.BotCommands'});
    }
    if(hasBotCommands === this.hasBotCommands && deepEqual(botMenuButton, this.botMenuButton)) {
      return;
    }

    this.hasBotCommands = hasBotCommands;
    this.botMenuButton = botMenuButton;
    if((this.botMenuButton || !this.hasBotCommands) && this.botCommandsIcon.classList.contains('state-back')) {
      this.botCommands.toggle(true);
    }
    replaceContent(this.botCommandsView, this.botMenuButton ? wrapEmojiText(this.botMenuButton.text) : '');
    if(this.botMenuButton) {
      this.botCommandsToggle.removeAttribute('aria-haspopup');
      this.botCommandsToggle.removeAttribute('aria-controls');
      this.botCommandsToggle.removeAttribute('aria-expanded');
    } else {
      this.botCommandsToggle.setAttribute('aria-haspopup', 'listbox');
      this.botCommandsToggle.setAttribute('aria-controls', this.botCommands.container.id);
      this.botCommandsToggle.setAttribute(
        'aria-expanded',
        '' + this.botCommandsIcon.classList.contains('state-back')
      );
    }
    this.botCommandsIcon.classList.toggle('hide', !!this.botMenuButton);
    this.botCommandsView.classList.toggle('hide', !this.botMenuButton);
    this.botCommandsToggle.classList.toggle('is-view', !!this.botMenuButton);
    this.updateBotCommandsToggle(skipAnimation);
  }

  private updateBotCommandsToggle(skipAnimation?: boolean) {
    const {botCommandsToggle, hasBotCommands, botMenuButton} = this;

    const isNeeded = !!(hasBotCommands || botMenuButton);

    const isInputEmpty = this.isInputEmpty();
    // * a command picked while a message is edited would become its text
    const isEditing = this.helperType === 'edit';
    if(isEditing) this.botCommands.toggle(true);
    const show = isNeeded && ((isInputEmpty && !isEditing) || !!botMenuButton);
    if(Modes.a11y && !show && botCommandsToggle.contains(botCommandsToggle.ownerDocument.activeElement)) this.focusMessageInput();
    if(Modes.a11y) botCommandsToggle.tabIndex = show ? 0 : -1;
    botCommandsToggle.setAttribute('aria-hidden', '' + !show);
    if(!isNeeded) {
      if(!botCommandsToggle.parentElement) {
        return;
      }

      botCommandsToggle.remove();
    }

    const forwards = show;
    const useRafs = botCommandsToggle.parentElement ? 0 : 2;

    if(botMenuButton && isInputEmpty) {
      // the text, which iOS keeps to half the panel less 60pt so the field stays usable on a phone, then the padding,
      // the icon and its margin
      const width = Math.ceil(getTextWidth(botMenuButton.text, FontFullBold));
      this.newMessageWrapper.style.setProperty('--commands-size', `calc(min(${width}px, 50vw - 60px) + ${24 + 20 + 6}px)`);
    } else {
      this.newMessageWrapper.style.removeProperty('--commands-size');
    }

    if(!botCommandsToggle.parentElement) {
      this.newMessageWrapper.prepend(botCommandsToggle);
    }

    this.updateOffset('commands', forwards, skipAnimation, useRafs, true);
  }

  public async getPlaceholderParams(canSend?: boolean, peerState?: {
    isBroadcast: boolean,
    isBroadcastGroup: boolean,
    isAnonymousSending: boolean,
    isSilentPosting: boolean
  }): Promise<Parameters<ChatInput['updateMessageInputPlaceholder']>[0]> {
    this.placeholderParamsMiddlewareHelper.clean();
    canSend ??= await this.chat.canSend('send_plain');
    const {peerId, threadId, isForum, type} = this.chat;
    let key: LangPackKey, args: FormatterArguments | undefined, inputStarsCountEl: HTMLElement | undefined;
    let yieldsToKeyboard = false;
    if(!canSend) {
      key = 'Channel.Persmission.MessageBlock';
    } else if(type === ChatType.Welcome) {
      key = 'WelcomeMessages.Placeholder';
    } else if(threadId && !isForum && !peerId.isUser()) {
      key = 'Comment';
      yieldsToKeyboard = true;
    } else if(
      (peerState ? peerState.isBroadcast : await this.managers.appPeersManager.isBroadcast(peerId)) ||
      (peerState ? peerState.isBroadcastGroup : await this.managers.appPeersManager.isBroadcastGroup(peerId))
    ) {
      const isSilent = peerState ? peerState.isSilentPosting : await this.managers.appNotificationsManager.isSilentPosting(peerId);
      key = isSilent ? 'ChannelSilentBroadcast' : 'ChannelBroadcast';
      yieldsToKeyboard = true;
    } else if(this.chat.isMonoforum && this.chat.canManageDirectMessages) {
      key = this.inputState.store.isSuggestingUneditablePostChange ?
        'ChannelDirectMessages.CantChangeSuggestedPostMessage' :
        this.chat.monoforumThreadId || this.inputState.store.isReplying ?
          'Message' :
          'ChannelDirectMessages.ChooseMessage';
    } else if(this.chat.isBotforum && !this.chat.canManageBotforumTopics && !this.chat.threadId) {
      key = 'OffThreadMessage'
    } else if(
      (this.sendAsPeerId !== undefined && this.sendAsPeerId !== rootScope.myId) ||
      (peerState ? peerState.isAnonymousSending : await this.managers.appMessagesManager.isAnonymousSending(peerId))
    ) {
      key = 'SendAnonymously';
      yieldsToKeyboard = true;
    } else if(type === ChatType.Stories && !this.chat.starsAmount) {
      const stealthModeActiveUntilDate = this.chat.stealthMode?.active_until_date || 0;
      // * the date is the server's: what is left of it is told by the server's clock, as it is at each tick
      const getStealthModeLeft = () => stealthModeActiveUntilDate - getServerTime();
      if(getStealthModeLeft() > 0) {
        const {element, dispose} = slowModeTimer(getStealthModeLeft, () => {
          this.getPlaceholderParams().then((params) => this.updateMessageInputPlaceholder(params));
        });
        key = 'Stories.StealthMode.Placeholder';
        args = [element];
        this.placeholderParamsMiddlewareHelper.get().onClean(dispose);
      } else {
        key = peerId.isUser() ? 'Story.ReplyPlaceholder' : 'Story.CommentPlaceholder';
      }
    } else if(isForum && type === ChatType.Chat && !threadId) {
      const topic = await this.managers.dialogsStorage.getForumTopic(peerId, GENERAL_TOPIC_ID);
      if(topic) {
        key = 'TypeMessageIn';
        args = [wrapEmojiTextSpan(topic.title)];
      } else {
        key = 'Message';
      }

      yieldsToKeyboard = true;
    } else if(this.chat.isAgent && !this.chat.starsAmount) {
      key = 'AgentChat.Placeholder';
      args = [await wrapPeerTitle({peerId, onlyFirstName: true})];
      yieldsToKeyboard = true;
    } else if(this.chat.starsAmount) {
      key = 'PaidMessages.MessageForStars';
    } else {
      key = 'Message';
      yieldsToKeyboard = true;
    }

    if(key === 'PaidMessages.MessageForStars' || (key === 'Comment' && this.chat.starsAmount)) {
      const starsElement = document.createElement('span');
      const span = inputStarsCountEl = document.createElement('span');
      starsElement.append(Icon('star', 'input-message-placeholder-stars'), span);

      args = [starsElement];
    }

    return {key, args, inputStarsCountEl, yieldsToKeyboard};
  }

  public updateMessageInputPlaceholder(params: {
    key: LangPackKey,
    args?: FormatterArguments,
    inputStarsCountEl?: HTMLElement,
    yieldsToKeyboard?: boolean
  }) {
    const i = I18n.weakMap.get(this.messageInputField.placeholder) as I18n.IntlElement;
    if(!i) {
      return;
    }

    const oldKey = i.key;
    const oldArgs = i.args;
    this.placeholderParams = params;
    this.updateKeyboardPlaceholder();

    return {oldKey, oldArgs};
  }

  public updateKeyboardPlaceholder() {
    const element = this.messageInputField?.placeholder;
    const i = element && I18n.weakMap.get(element) as I18n.IntlElement;
    const params = this.placeholderParams;
    if(!i || !params) {
      return;
    }

    const {args = [], inputStarsCountEl, yieldsToKeyboard} = params;
    // Editing a comment is free. Starting and ending an edit refreshes the field with the same params.
    const key = params.key === 'Comment' && inputStarsCountEl && !this.editMsgId ? 'PaidMessages.MessageForStars' : params.key;
    const dictation = this.dictationPlaceholder;
    const text = !dictation && yieldsToKeyboard && !this.editMsgId ?
      this.replyKeyboard?.getPlaceholder(this.replyToMsgId || 0, this.replyToPeerId) :
      undefined;
    if(dictation) {
      i.key = key;
      i.args = args;
      if(dictation.parentElement !== element) element.replaceChildren(dictation);
    } else if(text) {
      i.key = key;
      i.args = args;
      const span = this.keyboardPlaceholderElement ??= document.createElement('span');
      span.dir = 'auto';
      if(text !== this.keyboardPlaceholder) span.replaceChildren(wrapEmojiText(text));
      if(span.parentElement !== element) element.replaceChildren(span);
    } else if(this.chat.isAllMessagesForum && this.chat.type === ChatType.Chat && (key === 'TypeMessageIn' || key === 'Message')) {
      i.update({key, args});
      const {replyToMsgId, replyToPeerId} = this;
      const message = replyToMsgId && (replyToPeerId ?? this.chat.peerId) === this.chat.peerId && this.chat.getMessage(replyToMsgId);
      const threadId = message && getMessageThreadId(message, {isForum: true});
      if(threadId && threadId !== GENERAL_TOPIC_ID) this.managers.dialogsStorage.getForumTopic(this.chat.peerId, threadId).then((topic) => {
        if(!topic || this.placeholderParams !== params || this.replyToMsgId !== replyToMsgId || this.replyToPeerId !== replyToPeerId) return;
        if(!this.keyboardPlaceholder && !this.dictationPlaceholder) i.update({key: 'TypeMessageIn', args: [wrapEmojiTextSpan(topic.title)]});
      });
    } else if(this.keyboardPlaceholder || this.dictationPlaceholderShown) {
      i.update({key, args});
    } else if(!i.compareAndUpdateBool({key, args})) {
      return;
    }

    this.keyboardPlaceholder = text;
    this.dictationPlaceholderShown = !!dictation;
    this.inputState.set({inputStarsCountEl});
  }

  private filterAttachMenuButtons() {
    if(!this.attachMenuButtons) return;
    return filterAsync(this.attachMenuButtons, (button) => {
      if(!canShowAttachMenuAction(
        button.richMessageAction,
        this.messageInputExpanded
      )) return false;
      return verifyMenuItem(button);
    });
  }

  private setMessageInputEditable(editable: boolean) {
    if(this.messageInputEditor) {
      this.messageInputEditor.setEditable(editable);
    } else if(this.messageInput) {
      this.messageInput.contentEditable = `${editable}`;
    }

    // * no dictation into a field that takes no plain text (an AI rewrite's lock aside, which `canSendPlain` sees past)
    this.dictation?.setAllowed(this.canSendPlain(editable));
  }

  public updateMessageInput(
    canSend: boolean,
    canSendPlain: boolean,
    placeholderParams?: Parameters<ChatInput['updateMessageInputPlaceholder']>[0],
    text?: string,
    entities?: MessageEntity[]
  ): Promise<unknown> | undefined {
    const {chatInput, messageInput} = this;
    const isHidden = chatInput.classList.contains('is-hidden');
    const willBeHidden = !canSend;
    if(willBeHidden) this.replyKeyboard?.toggle(false);
    if(isHidden !== willBeHidden) {
      chatInput.classList.add('no-transition');
      chatInput.classList.toggle('is-hidden', !canSend);
      void chatInput.offsetLeft;
      chatInput.classList.remove('no-transition');
    }

    const isEditingAndLocked = canSend && !canSendPlain && this.restoreInputLock;
    let draftRestored: Promise<unknown> | undefined;

    !isEditingAndLocked && placeholderParams && this.updateMessageInputPlaceholder(placeholderParams);

    if(isEditingAndLocked) {
      this.restoreInputLock = () => {
        placeholderParams && this.updateMessageInputPlaceholder(placeholderParams);
        this.setMessageInputEditable(false);
      };
    } else if(!canSend || !canSendPlain) {
      this.setMessageInputEditable(false);

      if(!canSendPlain) {
        this.messageInputField.measureHeight(undefined, true);
      }
    } else {
      this.restoreInputLock = undefined;
      this.setMessageInputEditable(true);
      if(text) {
        this.managers.appDraftsManager.setDraft(this.chat.peerId, undefined!, text, entities);
      }
      // * a keyboard that comes meanwhile does not open by itself over the field it is restored to
      // * (`canShowReplyKeyboardItself`): the chat's opening asks once it is there
      const restoring = this.draftRestoring = draftRestored = this.setDraft(undefined, false);
      const restored = () => {
        if(this.draftRestoring === restoring) this.draftRestoring = undefined;
      };
      restoring.then(restored, restored);

      if(!messageInput.innerHTML) {
        this.messageInputField.measureHeight(undefined, true);
      }
    }

    this.updateSendBtn();
    return draftRestored;
  }

  private updateAgentComposer() {
    const isAgent = !!this.chat?.isAgent && !this.excludeParts.attachMenu && !!this.attachMenu;
    const wasAgent = !!this.isAgentComposer;
    this.isAgentComposer = isAgent;
    this.chatInput?.classList.toggle('is-agent-composer', isAgent);
    const withChip = isAgent && AGENT_API_AVAILABLE;
    this.chatInput?.classList.toggle('has-agent-chip', withChip);
    if(!withChip) {
      this.agentModelChip?.remove();
      if(isAgent !== wasAgent) {
        this.notifyChatInputHeight();
      }

      return;
    }

    this.agentPeerId[1](this.chat.peerId);
    if(!this.agentModelChip) {
      const middleware = this.chat.destroyMiddlewareHelper.get();
      createRoot((dispose) => {
        middleware.onDestroy(dispose);
        this.agentModelChip = unwrapSolidElement(AgentModelChip({peerId: this.agentPeerId[0], account: getManagersSession(this.managers).accountNumber})) as HTMLElement;
      });

      attachAgentModelMenu({
        chip: this.agentModelChip,
        peerId: this.agentPeerId[0],
        account: getManagersSession(this.managers).accountNumber,
        middleware,
        onConnect: () => this.openAgentConnect()
      });
    }

    if(this.agentModelChip.previousElementSibling !== this.attachMenu) {
      this.attachMenu.after(this.agentModelChip);
    }

    this.notifyChatInputHeight();
  }

  private openAgentConnect() {
    const peerId = this.chat.peerId;
    const session = getManagersSession(this.managers);
    const middleware = this.getMiddleware();
    import('@components/popups/agentConnect').then(({default: showAgentConnectPopup}) => {
      if(!middleware() || isSessionLeaving(session)) return;
      showAgentConnectPopup({peerId, account: session.accountNumber});
    });
  }

  private notifyChatInputHeight() {
    const baseHeight = CHAT_INPUT_BASE_HEIGHT;
    const helperPx = this.helperVisible ? 48 : 0;
    const agentToolbarPx = this.isAgentComposer ? AGENT_COMPOSER_TOOLBAR_HEIGHT : 0;
    const collapsedHeight = Math.max(baseHeight, this.messageInputNaturalHeight + 8) + helperPx + agentToolbarPx;
    this.chatInput?.style.setProperty('--message-input-collapsed-height', `${collapsedHeight}px`);
    this.chat.updateChatInputHeight(collapsedHeight - baseHeight);
  }

  public passEventToInput(e: KeyboardEvent): void {
    if(!isSendShortcutPressed(e)) return void focusInput(this.messageInput, e);

    this.sendMessage();
    getAppWindow().document.addEventListener('keyup', () => {
      // the send may have opened a popup by now (a confirmation): focus pulled
      // back under it would take the popup's next Enter and send again
      if(!overlayCounter.isOverlayActive) focusInput(this.messageInput);
    }, {once: true});
  }

  private attachMessageInputListeners() {
    if(IS_TOUCH_SUPPORTED) {
      attachClickEvent(this.messageInput, (e) => {
        this.replyKeyboard?.giveWayToDeviceKeyboard();

        if(this.emoticonsDropdown.isActive()) {
          this.emoticonsDropdown.toggle(false);
          blurActiveElement();
          cancelEvent(e);
          return;
        }

        if(!this.chat.isStandalone) {
          // * the blur it makes on the way is not the device's keyboard going (`focusout` below): the tap brings it
          this.blurringByTap = true;
          try {
            this.appImManager.selectTab(APP_TABS.CHAT);
          } finally {
            this.blurringByTap = false;
          }
        }
      }, {listenerSetter: this.listenerSetter});

      // * the device's keyboard put away with the field still focused (Android's back, which blurs nothing - the window
      // * keeps its size, the visual viewport alone grows): the bot's comes back in its place, as on a blur (`focusout`
      // * below). Told from a zoom and a turn of the screen by the same scale and window
      const viewport = window.visualViewport;
      if(viewport) {
        let lowest = viewport.height, {scale} = viewport, windowHeight = window.innerHeight;
        this.listenerSetter.add(viewport)('resize', () => {
          if(viewport.scale !== scale || window.innerHeight !== windowHeight) {
            lowest = viewport.height;
            ({scale} = viewport);
            windowHeight = window.innerHeight;
            return;
          }

          lowest = Math.min(lowest, viewport.height);
          if(viewport.height - lowest > windowHeight / 4) {
            lowest = viewport.height;
            if(this.messageInput.contains(document.activeElement)) this.replyKeyboard?.autoShow();
          }
        });
      }
    }

    this.listenerSetter.add(this.messageInput)('click', () => {
      if(this.previousQuery) this.checkEmojiSuggestionCaret();
    });

    this.listenerSetter.add(this.messageInput)('keyup', (e) => {
      // * a content-changing key already fired an `input` event before this `keyup`, and the
      // * input handler re-parsed + ran checkAutocomplete with the parsed value — re-doing it
      // * here would just re-walk the DOM and bail at the previousQuery guard. Only re-check on
      // * a caret-move key (arrows/Home/End/PageUp/PageDown), which never fires `input`.
      if(classifyInputKeyup(e) !== 'caret-move') {
        return;
      }

      this.checkAutocomplete();
    });

    this.listenerSetter.add(this.messageInput)('focusin', () => {
      if(
        (this.chat.type === ChatType.Chat || this.chat.type === ChatType.Discussion) &&
        !overlayCounter.isDarkOverlayActive &&
        this.chat.bubbles.scrollable.loadedAll.bottom
      ) {
        this.managers.appMessagesManager.readAllHistory(getChatTarget(this.chat));
      }

      this.onFocusChange?.(true);
    });

    this.listenerSetter.add(this.messageInput)('focusout', () => {
      this.onFocusChange?.(false);
      if(IS_TOUCH_SUPPORTED && !this.blurringByTap) this.replyKeyboard?.autoShow();
    });
  }

  private canStartDictation() {
    return !this.stopAiSendStyle && !this.sendingMessage && !this.savingEdit && !this.dictationHandOffHolds &&
      this.canSendPlain();
  }

  public canSendPlain(editable?: boolean) {
    // * the AI editor's request locks the field for a while, which the chat's rights have nothing to do with
    editable = this.stopAiSendStyle ? this.editableBeforeAiSendStyle : editable ?? this.messageInput.isContentEditable;
    return editable && !this.chatInput.classList.contains('is-hidden');
  }

  public async isSendingConfirmed(confirmSending = this.confirmSending) {
    return !confirmSending || await confirmSending();
  }

  public whenSendingConfirmed(send: () => void) {
    if(!this.confirmSending) {
      send();
      return;
    }

    this.confirmSending().then((confirmed) => confirmed && send());
  }

  public isEphemeralComposerMode() {
    return this.ephemeralComposer;
  }

  public getEphemeralCommandResolution(value: string) {
    // in the welcome messages section a /command is only a template's text
    if(!this.chat.isAnyGroup || this.isWelcomeComposer) {
      return {state: 'none'} as const;
    }

    const full = this.chat.fullPeer() as ChatFull.chatFull | ChatFull.channelFull;
    const botInfos = full?.bot_info || [];
    const candidates: EphemeralCommandCandidate[] = [];
    for(const botInfo of botInfos) {
      if(!botInfo.user_id || !botInfo.commands?.length) {
        continue;
      }

      const bot = apiManagerProxy.getUser(botInfo.user_id);
      candidates.push({
        botId: botInfo.user_id,
        commands: botInfo.commands,
        username: bot?._ === 'user' ? getPeerActiveUsernames(bot)[0] : undefined,
        available: bot?._ === 'user'
      });
    }

    return resolveEphemeralCommand(value, candidates);
  }

  public getEphemeralCommandReceiver(value: string) {
    const resolution = this.getEphemeralCommandResolution(value);
    return resolution.state === 'resolved' ? resolution.receiverId : undefined;
  }

  public verifyEphemeralCommand(value?: string) {
    if(this.replyIsEphemeral) {
      return true;
    }

    const resolution = value === undefined ?
      this.ephemeralCommandResolution :
      this.getEphemeralCommandResolution(value);
    if(resolution.state === 'ambiguous') {
      toastNew({langPackKey: 'Ephemeral.CommandAmbiguous'});
      return false;
    }

    if(resolution.state === 'unavailable') {
      toastNew({langPackKey: 'Ephemeral.CommandUnavailable'});
      return false;
    }

    return true;
  }

  private giftPremium() {
    this.stopDictationForHandOff();
    this.chat.appImManager.giftPremium(this.chat.peerId);
  }

  private sendMoney() {
    this.stopDictationForHandOff();
    const userId = this.chat.peerId.toUserId();
    import('@components/wallet').then(({default: showWalletPopup}) => showWalletPopup({send: {userId}, fromChat: true}));
  }

  private canShareContacts() {
    if(this.editMsgId || this.ephemeralComposer || this.isWelcomeComposer) return false;
    // the server counts a contact as text
    return this.chat.canSend('send_plain');
  }

  private shareContacts() {
    this.stopDictationForHandOff();

    const {peerId, type} = this.chat;
    const sending = captureChatSending(this.chat);
    const managers = bindManagersToSession(rootScope.managers);
    let closed = false;

    const send = async(contactPeerIds: PeerId[]) => {
      if(await sending.getInput()?.isSendingConfirmed() === false) return false;

      const sendingParams = await sending.prepareParams(() => closed, contactPeerIds.length);
      if(!sendingParams) return false;

      for(const contactPeerId of contactPeerIds) {
        managers.appMessagesManager.sendContact({...sendingParams, peerId, contactPeerId});
      }

      const input = sending.getInput();
      input?.onMessageSent(false, !!input.suggestedPost);
      if(input?.helperType === 'reply') input.dropReply();
      return true;
    };

    let btnSend: HTMLElement;
    const popup = showPickUserPopup({
      titleLangKey: 'Contacts',
      placeholder: 'Search',
      peerType: ['contacts'],
      filterPeerTypeBy: (peer) => canShareContact((peer as User.user).id.toPeerId(false)),
      multiSelect: true,
      managers,
      onClose: () => closed = true,
      footerButtonProps: {
        langKey: 'Send',
        ref: (element) => btnSend = element,
        // the picker stays open while nothing can be sent from it
        callback: async() => {
          const contactPeerIds = (popup.selector?.getSelected() || []) as PeerId[];
          if(!contactPeerIds.length || type !== ChatType.Scheduled && await ChatInput.showSlowModeTooltipIfNeeded({
            peerId,
            managers,
            sendingFew: contactPeerIds.length > 1,
            element: btnSend,
            container: btnSend.parentElement
          })) {
            return false;
          }

          return send(contactPeerIds);
        }
      }
    });

    // * every message of a suggested post would be an offer of its own, at the full price
    if(this.suggestedPost) popup.selector?.setLimit(1, noop);
  }

  /**
   * The attach menu's Poll, and a bot keyboard asking for one (layer 229's `buttonTypeRequestPoll`),
   * whose `quiz` fixes which kind of poll it will be.
   */
  public async openPollCreation(options: {quiz?: boolean} = {}) {
    if(this.ephemeralComposer) {
      return;
    }

    this.stopDictationForHandOff();

    const middleware = this.chat.middlewareHelper.get();
    const pollsAction: ChatRights = 'send_polls';

    if(!(await this.chat.canSend(pollsAction))) {
      toastNew({langPackKey: POSTING_NOT_ALLOWED_MAP[pollsAction]!});
      return;
    }

    if(!middleware() || await this.showSlowModeTooltipOnAttach()) {
      return;
    }

    const {openCreatePollPopup} = await import('@components/popups/createPoll');

    const supportedMediaTypes: SupportedMediaType[] = ['link'];

    const supportedPromises: [Promise<boolean>, SupportedMediaType][] = [
      [this.chat.canSend('send_photos'), 'photo'],
      [this.chat.canSend('send_stickers'), 'sticker'],
      [this.chat.canSend('send_videos'), 'video'],
      [this.chat.canSend('send_gifs'), 'gif']
    ];

    for(const [canSendPromise, type] of supportedPromises) {
      if(await canSendPromise) supportedMediaTypes.push(type);
    }

    if(this.ephemeralComposer || !middleware()) {
      return;
    }

    const sending = captureChatSending(this.chat);
    openCreatePollPopup({
      isBroadcast: this.chat.isBroadcast,
      supportedMediaTypes: supportedMediaTypes,
      quiz: options.quiz,
      onSubmit: async(payload, isDiscarded) => {
        if(sending.getInput()?.isEphemeralComposerMode()) {
          return false;
        }

        const attachments = [
          payload.descriptionAttachment,
          payload.explanationAttachment,
          ...payload.pollOptions.map((option) => option.attachment)
        ];

        const requiredRights = new Set<ChatRights>();
        for(const attachment of attachments) {
          if(!attachment) continue;
          switch(attachment.type) {
            case 'photo': requiredRights.add('send_photos'); break;
            case 'sticker': requiredRights.add('send_stickers'); break;
            case 'video':
              requiredRights.add(attachment.isAnimated ? 'send_gifs' : 'send_videos');
              break;
          }
        }

        for(const right of requiredRights) {
          if(!(await sending.canSend(right))) {
            toastNew({langPackKey: POSTING_NOT_ALLOWED_MAP[right]!});
            return false;
          }
        }

        if(sending.getInput()?.isEphemeralComposerMode()) {
          return false;
        }

        const sendingParams = await sending.prepareParams(isDiscarded);
        if(!sendingParams) return false;

        void this.managers.appPollsManager.sendPollMessage(sendingParams, payload);
        const input = sending.getInput();
        if(input?.helperType === 'reply') input.dropReply();
      }
    }, SolidJSHotReloadGuardProvider);
  }

  public getEphemeralSendingParams(): Pick<MessageSendingParams, 'ephemeral' | 'ephemeralReceiverId'> | undefined {
    if(!this.ephemeralComposer) {
      return;
    }

    return {
      ephemeral: true,
      ephemeralReceiverId: this.ephemeralCommandReceiverId
    };
  }

  public getEphemeralSendingSnapshot(): MessageSendingParams | undefined {
    const sendingParams = this.chat.getMessageSendingParams();
    if(!sendingParams.ephemeral) {
      return;
    }

    return {
      ephemeral: true,
      ephemeralReceiverId: sendingParams.ephemeralReceiverId,
      peerId: sendingParams.peerId,
      threadId: sendingParams.threadId,
      replyToMsgId: sendingParams.replyToMsgId,
      replyTo: sendingParams.replyTo,
      replyToPeerId: sendingParams.replyToPeerId,
      replyToMonoforumPeerId: sendingParams.replyToMonoforumPeerId
    };
  }

  private updateEphemeralComposer(value?: string) {
    if(value === undefined && this.messageInputField) {
      value = getRichValueWithCaret(this.messageInputField.input, true, false).value;
    }

    this.ephemeralCommandResolution = this.getEphemeralCommandResolution(value || '');
    this.ephemeralCommandReceiverId = this.ephemeralCommandResolution.state === 'resolved' ?
      this.ephemeralCommandResolution.receiverId :
      undefined;
    const ephemeralComposer = this.replyIsEphemeral ||
      this.ephemeralCommandResolution.state !== 'none';
    if(this.ephemeralComposer === ephemeralComposer) {
      return;
    }

    this.ephemeralComposer = ephemeralComposer;
    this.chatInput?.classList.toggle('is-ephemeral-composer', ephemeralComposer);
    this.btnSendContainer?.classList.toggle('is-ephemeral-composer', ephemeralComposer);
    this.replyKeyboard?.setEphemeralMode(ephemeralComposer);
    if(this.fileInput) {
      this.fileInput.multiple = !ephemeralComposer;
    }

    if(ephemeralComposer) this.announceActivity();

    if(ephemeralComposer && this.inlineHelper) {
      this.inlineHelper.toggle(true, true);
      this.checkInlineAutocomplete(null, false);
    }
  }

  public announceActivity(action?: 'sendMessageTypingAction' | 'sendMessageRecordAudioAction' | 'sendMessageRecordRoundAction') {
    const {peerId, threadId, type} = this.chat;
    const {appMessagesManager} = this.managers;
    if(!action) {
      if(this.lastTimeType) {
        this.lastTimeType = 0;
        appMessagesManager.setTyping(peerId, {_: 'sendMessageCancelAction'}, undefined, threadId);
      }

      return;
    }

    // The chosen sender survives a full chat refresh, which temporarily clears default_send_as in the worker.
    if(this.sendAsPeerId?.isAnyChat() || this.ephemeralComposer || this.isWelcomeComposer || this.editMsgId || type === ChatType.Scheduled) {
      return;
    }

    // * the other side shows it for 6 s: repeated each 5 s (as tdesktop SendProgressManager), past setTyping's own wait
    const time = Date.now();
    if((time - this.lastTimeType) >= 5000) {
      this.lastTimeType = time;
      appMessagesManager.setTyping(peerId, {_: action}, true, threadId);
    }
  }

  public onMessageInput = (e?: Event, suppressDraftSync = false) => {
    if(!e) this.richMessageInput?.sync();

    const {value: richValue, entities: markdownEntities1, caretPos} = getRichValueWithCaret(this.messageInputField.input);

    const [value, markdownEntities] = parseMarkdown(richValue, markdownEntities1, true);
    const entities = mergeEntities(markdownEntities, parseEntities(value));
    this.updateEphemeralComposer(richValue);

    this.throttledSetMessageCountToBadgeState(richValue);


    this.processWebPage(value, entities);

    const isUserInput = !!(e?.isTrusted || (e as ChatInputEditorInputEvent)?.chatInputEditorUserInput);

    const isEmpty = !richValue.trim();
    if(isEmpty || isUserInput) this.announceActivity(isEmpty ? undefined : 'sendMessageTypingAction');
    if(isEmpty) {
      this.keepReplyMarkupToggle = false;
      MarkupTooltip.getInstance().hide();

      // * Chrome has a bug - it will preserve the formatting if the input with monospace text is cleared
      // * so have to reset formatting
      if(!this.messageInputEditor && document.activeElement === this.messageInput && !IS_MOBILE) {
        setTimeout(() => {
          // * re-check emptiness: a replace-style IME (e.g. Vietnamese Telex 'dd' -> 'đ') emits the
          // * delete (empty input) and the insert in the same task, so the input is filled again by
          // * the time this fires. wiping it here would eat the just-composed character
          if(document.activeElement === this.messageInput && this.isInputEmpty()) {
            this.messageInput.textContent = '1';
            placeCaretAtEnd(this.messageInput);
            this.messageInput.textContent = '';
          }
        }, 0);
      }
    } else {
      this.botCommands?.toggle(true);
      // Desktop leaves a way back after the first letter. Further typing keeps the reopened keyboard up.
      if(isUserInput && !this.keepReplyMarkupToggle && this.replyKeyboard?.isActive()) {
        this.keepReplyMarkupToggle = true;
        this.replyKeyboard.toggleByUser(false, false, true);
      }
    }

    if(this.botCommands) {
      this.updateBotCommandsToggle();
    }

    if(isUserInput) this.acceptUserEditOverUnsupportedRichMessageDraft();

    if(!this.editMsgId && !this.processingDraftMessage && !suppressDraftSync) {
      if((e as ChatInputEditorInputEvent)?.chatInputEditorStructuralChange) {
        this.saveDraft();
      } else {
        this.saveDraftDebounced();
      }
    }

    this.checkAutocomplete(richValue, caretPos, entities);


    this.updateSendBtn();
  };

  private processWebPage(
    richValue: string,
    entities: MessageEntity[],
    message?: Message.message | DraftMessage.draftMessage
  ) {
    message ??= this.processingDraftMessage || this.editMessage;
    const editMedia = this.editMessage?.media;
    const canUseNativeRichMessage = !this.editMessage || !editMedia || editMedia._ === 'messageMediaWebPage';
    if(canUseNativeRichMessage && this.messageInputEditor?.getMode() === 'rich' && !this.messageInputEditor.isEmpty()) {
      const hadWebPage = !!(this.lastUrl || this.willSendWebPage || this.getWebPagePromise);
      const hidReply = !!this.willSendWebPage && this.helperType === 'reply';
      this.lastUrl = '';
      this.getWebPagePromise = undefined;
      this.willSendWebPage = null;
      this.noWebPage = true;
      // Suppressing a nested link preview must leave its edit or reply helper in place.
      if(hadWebPage && !this.helperType) this.clearHelper();
      else if(hidReply) this.helperFunc?.();
      return;
    }

    const messageMedia = message?.media;
    const invertMedia = message?.pFlags?.invert_media;
    const webPageUrl = messageMedia?._ === 'inputMediaWebPage' ?
      messageMedia.url :
      ((messageMedia as MessageMedia.messageMediaWebPage)?.webpage as WebPage.webPage)?.url;
    const links = !messageMedia || webPageUrl ? getLinks(richValue, entities) : [];
    if(!links.length) {
      // * one left by rich content that was here would keep the preview of the next link away
      delete this.noWebPage;
      if(this.lastUrl) {
        this.lastUrl = '';
        this.dropWebPagePreview();
      }

      return;
    }

    const messageUrls = message ?
      getLinks(message.message, (message as Message.message).totalEntities ?? message.entities).map(({url}) => url) :
      [];
    // * the page's own URL often differs from the link it was made from: whether that link is still here is told by the
    // * message's text
    const previewedUrl = webPageUrl && messageUrls.includes(webPageUrl) ? webPageUrl : messageUrls[0];
    const oldWebPage = !previewedUrl || links.some(({url}) => url === previewedUrl) ? webPageUrl : undefined;
    const candidates = links.filter(({isLookedUp}) => isLookedUp);
    // As on Android and iOS, let getWebPagePreview choose the first link with a page, in text order.
    const previewText = candidates[0]?.withoutProtocol ? candidates.map(({url}) => url).join(' ') : undefined;
    const typedUrl = previewText || candidates[0]?.url;
    const foundUrl = oldWebPage || typedUrl;
    // * a draft is there only as it is put into the field, and what is typed next is compared by its link.
    // * The server may preview by itself a link not looked up here: closing its preview is remembered all the same
    // * The page may be of a link that is not the first: it goes with that one
    const isOldWebPageLink = oldWebPage && (this.editMessage || links.some(({url}) => url === oldWebPage));
    const url = (isOldWebPageLink && oldWebPage) || typedUrl || links[0].url;

    // * a draft put back with its preview closed keeps it so, and a message sent with a link and no preview gets none
    // * from an edit (as Android)
    const isPreviewClosed = this.processingDraftMessage ?
      this.processingDraftMessage.pFlags.no_webpage :
      this.editMessage && !messageMedia && messageUrls.length;
    if(isPreviewClosed) {
      this.lastUrl = url;
      this.getWebPagePromise = undefined;
      this.noWebPage = true;
      // * the plate's return to an edit is asynchronous and clears the choice: the cancel sets it again after that
      if(this.willSendWebPage) this.onHelperCancel();
      return;
    }

    if(this.lastUrl === url) {
      return;
    }

    this.lastUrl = url;
    delete this.noWebPage;
    if(!foundUrl) {
      this.getWebPagePromise = undefined;
      if(this.willSendWebPage) this.dropWebPagePreview();
      return;
    }

    const isOfDraft = !!this.processingDraftMessage;
    const promise = this.getWebPagePromise = Promise.all([
      previewText && !oldWebPage ?
        this.managers.appWebPagesManager.getWebPagePreview(previewText).then((media) => media?.webpage, () => undefined) :
        this.managers.appWebPagesManager.getWebPage(foundUrl),
      this.chat.canSend('embed_links')
    ]).then(([webPage, canEmbedLinks]) => {
      if(this.getWebPagePromise !== promise || this.lastUrl !== url) return;
      this.getWebPagePromise = undefined;
      if(webPage?._  === 'webPage' && canEmbedLinks) {
        const newReply = this.setTopInfo({
          type: 'webpage',
          callerFunc: () => {},
          title: webPage.site_name || webPage.title || 'Webpage',
          subtitle: (webPage.site_name && webPage.title) || webPage.description || webPage.url || ''
        });

        this.setCurrentHover(this.webPageHover, newReply);
        delete this.noWebPage;
        this.willSendWebPage = webPage;

        const mediaFlags = oldWebPage ? (messageMedia as MessageMedia.messageMediaWebPage).pFlags : undefined;
        if(this.webPageElements) {
          const positionElement = oldWebPage && invertMedia ? this.webPageElements.above : this.webPageElements.below;
          positionElement.checkboxField!.checked = true;

          const sizeElement = isWebPageMediaSmall(webPage, mediaFlags) ? this.webPageElements.smaller : this.webPageElements.larger;
          sizeElement.checkboxField!.checked = true;

          const sizeGroupContainer = sizeElement.element?.parentElement;
          sizeGroupContainer?.classList.toggle('hide', !webPage.pFlags.has_large_media);
        }

        this.webPageOptions = {
          optional: true,
          ...(mediaFlags ? {
            smallMedia: mediaFlags.force_small_media,
            largeMedia: mediaFlags.force_large_media
          } : {})
        };

        // * the page of a received draft comes after its text: it is no change of the user's, or the untouched draft
        // * would be saved back over its sending or erasing on another device
        const applied = isOfDraft ? this.appliedInputDraft?.value : undefined;
        const current = applied && this.getCurrentInputAsDraft();
        if(current && deepEqual(current, applied, ['date', 'media'])) this.appliedInputDraft = {value: current};
      } else if(this.willSendWebPage) {
        this.dropWebPagePreview();
      }
    });
  }

  /** It went by itself, the user has not refused it: the server may still add one */
  private dropWebPagePreview() {
    delete this.noWebPage;
    this.willSendWebPage = null;

    if(this.helperType) {
      this.helperFunc?.();
    } else {
      this.clearHelper();
    }
  }

  public insertAtCaret(insertText: string, insertEntity?: MessageEntity, isHelper = true, replaceText?: string) {
    if(!this.canSendPlain()) {
      toastNew({
        langPackKey: POSTING_NOT_ALLOWED_MAP['send_plain']!
      });
      return;
    }

    RichInputHandler.getInstance().makeFocused(this.messageInput);

    const {value: fullValue, caretPos, entities} = getRichValueWithCaret(this.messageInput);
    const pos = caretPos >= 0 ? caretPos : fullValue.length;
    const prefix = fullValue.substr(0, pos);

    const matches = isHelper ? prefix.match(ChatInput.AUTO_COMPLETE_REG_EXP) : null;

    const matchIndex = matches?.index !== undefined ? matches.index + (matches[0].length - matches[2].length) : prefix.length;

    const insertEntities = insertEntity ? [insertEntity] : [];
    if(isHelper && caretPos !== -1) {
      let replaceFrom = replaceText === undefined ? matchIndex : Math.max(0, pos - replaceText.length);
      if(replaceText && insertEntity?._ === 'messageEntityCustomEmoji') {
        let plainFrom = 0;
        for(const entity of entities) {
          if(entity._ === 'messageEntityCustomEmoji' && entity.offset < pos) plainFrom = entity.offset + entity.length;
        }
        // A suffix match alone would take the fire out of ❤️‍🔥 before 🔥🔥.
        const plain = splitGraphemesPlain(prefix.slice(plainFrom));
        if(plain.pop() !== replaceText) return;
        while(plain.pop() === replaceText) {
          replaceFrom -= replaceText.length;
          insertEntities.push({...insertEntity, offset: insertEntities.length * insertText.length});
        }
        insertText = insertText.repeat(insertEntities.length);
      }
      this.messageInputEditor.replaceTextRange(replaceFrom, pos, insertText, insertEntities);
    } else {
      this.messageInputEditor.replaceSelection(insertText, insertEntities);
    }
  }

  private checkEmojiSuggestionCaret() {
    // A pointer move fires neither input nor a navigation key. The strip still belongs to the old prefix.
    const {value, caretPos} = this.messageInputEditor.getRichValue(false);
    if(caretPos >= 0 && value.slice(0, caretPos) === this.previousQuery) return true;
    this.emojiHelper.toggle(true, true);
    return false;
  }

  public onEmojiSelected = (emoji: ReturnType<typeof getEmojiFromElement>, autocomplete: boolean, replaceText?: string) => {
    if(!emoji || !emoji.emoji) return false;
    if(autocomplete && !this.checkEmojiSuggestionCaret()) return false;
    const entity: MessageEntity = emoji.docId ? {
      _: 'messageEntityCustomEmoji',
      document_id: emoji.docId,
      length: emoji.emoji.length,
      offset: 0
    } : getEmojiEntityFromEmoji(emoji.emoji);
    // * inserting a custom emoji can leave the rich text identical (same character, different
    // * entity type) — clear previousQuery so checkAutocomplete re-evaluates the new entities
    this.previousQuery = undefined;
    this.insertAtCaret(emoji.emoji, entity, autocomplete, replaceText);
    return true;
  };

  private getCustomEmojiSuggestionEmoticon(value: string, entities: MessageEntity[]) {
    const emojiEntity = entities.find((entity) =>
      entity._ === 'messageEntityEmoji' &&
      entity.offset !== undefined &&
      entity.length !== undefined &&
      (entity.offset + entity.length) === value.length
    );
    if(!emojiEntity) {
      return undefined;
    }
    const overlappingCustom = entities.some((entity) =>
      entity._ === 'messageEntityCustomEmoji' &&
      entity.offset === emojiEntity.offset &&
      entity.length === emojiEntity.length
    );
    if(overlappingCustom) {
      return undefined;
    }
    return value.slice(emojiEntity.offset);
  }

  private async checkAutocomplete(value?: string, caretPos?: number, entities?: MessageEntity[]) {
    const hadValue = value !== undefined;
    if(value === undefined) {
      const r = getRichValueWithCaret(this.messageInputField.input, true, true);
      value = r.value;
      caretPos = r.caretPos;
      entities = r.entities;
    }

    if(caretPos === -1) {
      caretPos = value.length;
    }

    if(entities === undefined || !hadValue) {
      const [_value, newEntities] = parseMarkdown(value, entities, true);
      entities = mergeEntities(newEntities, parseEntities(_value));
    }

    const inlineMatch = matchInlineBotQuery(value);
    // Choosing a suggested sticker clears the whole draft, including anything after the caret.
    const entity = entities[0];
    const singleEmoji = (entity?._ === 'messageEntityEmoji' || entity?._ === 'messageEntityCustomEmoji') &&
      !entity.offset && entity.length === value.length && caretPos === value.length;
    // Delete can change an inline query or leave just an emoji without changing the prefix.
    const fullQuery = inlineMatch || singleEmoji ? value : '';
    value = value.slice(0, caretPos);

    if(this.previousQuery === value && this.previousFullQuery === fullQuery) {
      return;
    }

    this.previousQuery = value;
    this.previousFullQuery = fullQuery;

    const foundHelpers = new Set<AutocompleteHelper>();

    const customEmojiEmoticon = this.chat.appSettings.emoji.suggest && this.getCustomEmojiSuggestionEmoticon(value, entities);
    if(customEmojiEmoticon) {
      foundHelpers.add(this.emojiHelper);
      this.emojiHelper.checkEmoticon(customEmojiEmoticon);
    }

    const matches = value.match(ChatInput.AUTO_COMPLETE_REG_EXP);
    if(matches) {
      let query = matches[2];
      const firstChar = query[0];

      if(
        singleEmoji &&
        this.stickersHelper &&
        this.chat.appSettings.stickers.suggest !== 'none' &&
        await this.chat.canSend('send_stickers')
      ) {
        foundHelpers.add(this.stickersHelper);
        this.stickersHelper.checkEmoticon(value);
      } else if(!foundHelpers.size && firstChar === '@') {
        const topMsgId = this.chat.threadId ? getServerMessageId(this.chat.threadId) : undefined;
        // * only offer guest bots (bot_guestchat) when @ is at the very start of the message, like
        // * inline bots, and not in channels/monoforums where guest-chat sending isn't available
        const fromStart = !matches[1];
        const includeGuestBots = fromStart && this.canSendGuestChat();
        const result = this.mentionsHelper.checkQuery(
          query,
          this.chat.peerId.isUser() ? NULL_PEER_ID : this.chat.peerId,
          fromStart,
          topMsgId!,
          this.globalMentions,
          includeGuestBots
        );
        if(result) {
          foundHelpers.add(this.mentionsHelper);
        }
      } else if(!foundHelpers.size && !matches[1] && firstChar === '/') {
        if(this.commandsHelper && await this.commandsHelper.checkQuery(query, this.chat.peerId)) {
          foundHelpers.add(this.commandsHelper);
        }
      } else if(!foundHelpers.size && this.chat.appSettings.emoji.suggest) {
        query = query.replace(/^\s*/, '');
        // * an emoji is found by itself: searched for, one in a sentence would be suggested all along it
        const hasEmoji = !!getEmojisInText(query).length;
        // * gate the SharedWorker emoji search: an explicit `:foo` query always searches, but a
        // * bare-word query (typing prose) is only searched once it can match the keyword index
        // * (minChars=2) — a 1-char bare token can never yield a result, so skip the round-trip.
        if(!hasEmoji && !value.match(/^\s*:(.+):\s*$/) && !value.match(/:[;!@#$%^&*()\-=|]/) && isPlausibleEmojiQuery(query, firstChar)) {
          foundHelpers.add(this.emojiHelper);
          this.emojiHelper.checkQuery(query, firstChar);
        }
      }
    }

    // a welcome message cannot be an inline bot's result (desktop turns inline bots off there)
    const noInline = this.ephemeralComposer || this.isWelcomeComposer;
    let canSendInline = false;
    if(!noInline && !foundHelpers.size) {
      canSendInline = await this.chat.canSend('send_inline');
    }

    const inlineResult = !noInline &&
      this.checkInlineAutocomplete(inlineMatch, canSendInline, foundHelpers.values().next().value);
    if(inlineResult === this.inlineHelper) {
      foundHelpers.add(this.inlineHelper);
    }

    this.autocompleteHelperController.hideOtherHelpers(foundHelpers);
  }

  private canSendGuestChat() {
    return !this.chat.isBroadcast && !this.chat.isMonoforum;
  }

  private checkInlineAutocomplete(inlineMatch: RegExpMatchArray | null, canSendInline: boolean, foundHelper?: AutocompleteHelper): AutocompleteHelper | undefined {
    let needPlaceholder = false;

    const setPreloaderShow = (show: boolean) => {
      if(!this.btnPreloader) {
        return;
      }

      if(show && !canSendInline) {
        show = false;
      }

      SetTransition({
        element: this.btnPreloader,
        className: 'show',
        forwards: show,
        duration: 400
      });
    };

    const allowGuestChat = this.canSendGuestChat();
    if(!foundHelper) {
      // * a leading @guestbot is not an inline query — it's a plain, sendable guest-chat message,
      // * so keep the composer in normal send mode instead of opening the inline results panel
      if(inlineMatch && !(allowGuestChat && this.knownGuestBots.has(inlineMatch[1].toLowerCase()))) {
        const [prefix, username] = inlineMatch;
        const query = inlineMatch.input!.slice(prefix.length);
        needPlaceholder = !query;

        foundHelper = this.inlineHelper;

        if(!this.btnPreloader) {
          this.btnPreloader = this.createButtonIcon('none btn-preloader float show disable-hover', {noRipple: true});
          this.btnPreloader.tabIndex = -1;
          this.btnPreloader.setAttribute('aria-hidden', 'true');
          putPreloader(this.btnPreloader, true);
          this.inputMessageContainer.parentElement?.insertBefore(this.btnPreloader, this.inputMessageContainer.nextSibling);
        } else {
          setPreloaderShow(true);
        }

        // * a query a newer one replaced (skipped by the debounce, or answered late) leaves the spinner to that one;
        // * the last one stops it however it ends, a failed answer (BOT_RESPONSE_TIMEOUT, no inline mode) included
        const generation = ++this.inlineQueryGeneration;
        const hidePreloader = () => {
          if(generation === this.inlineQueryGeneration) {
            setPreloaderShow(false);
          }
        };

        this.inlineHelper.checkQuery(this.chat.peerId, username, query, canSendInline, allowGuestChat).then(({user, renderPromise, guestChat}) => {
          if(guestChat) {
            this.knownGuestBots.add(username.toLowerCase());
            needPlaceholder = false;
            this.messageInputEditor?.setInlineBotPlaceholder();
            hidePreloader();
            return;
          }

          if(needPlaceholder && user.bot_inline_placeholder) {
            this.messageInputEditor?.setInlineBotPlaceholder(user.bot_inline_placeholder);
          }

          renderPromise.then(hidePreloader, hidePreloader);
        }).catch((err: ApiError) => {
          hidePreloader();
        });
      }
    }

    if(!needPlaceholder) {
      this.messageInputEditor?.setInlineBotPlaceholder();
    }

    if(foundHelper !== this.inlineHelper) {
      setPreloaderShow(false);
    }

    return foundHelper;
  }

  public setShrinking(value?: boolean, classNames?: string[]) {
    value ||= this.recording;
    SetTransition({
      element: this.chatInput,
      className: 'is-shrinking' + (classNames ? ' ' + classNames.join(' ') : ''),
      forwards: value,
      duration: 200
    });
  }

  public setCanForwardStory(value: boolean) {
    // * true, because forward button will be hidden if it's a private story
    // * this is to correctly animate the button on changing story
    this.canForwardStory = value || true;
    this.updateSendBtn();
  }

  public static async showSlowModeTooltipIfNeeded({
    peerId,
    managers,
    element,
    container,
    sendingFew,
    textOverflow,
    scheduled,
    withTitle,
    chat: knownChat,
    emoticonsDropdown: _emoticonsDropdown
  }: {
    peerId: PeerId,
    managers: AppManagers,
    chat?: MTChat,
    element: HTMLElement,
    container?: HTMLElement | null,
    sendingFew?: boolean,
    textOverflow?: boolean,
    scheduled?: boolean,
    /** Names the chat, when it is one of several chosen */
    withTitle?: boolean,
    emoticonsDropdown?: EmoticonsDropdown
  }) {
    if(peerId.isUser()) {
      return false;
    }

    _emoticonsDropdown ??= emoticonsDropdown;
    const chatId = peerId.toChatId();
    const chat = (knownChat || await managers.appChatsManager.getChat(chatId)) as MTChat.channel;

    if(!hasSlowMode(chat)) {
      return false;
    }

    let textElement: HTMLElement, onClose: () => void;
    if(textOverflow) {
      textElement = i18n('SlowmodeSendErrorTooLong');
    } else if(sendingFew) {
      textElement = i18n('SlowmodeSendError');
    } else if(scheduled) { // * goes out later: only what no slow mode lets through at once is refused, as tdesktop
      return false;
    } else if(await managers.appMessagesManager.hasOutgoingMessage(peerId)) {
      textElement = i18n('SlowmodeSendError');
    } else {
      const chatFull = await managers.appProfileManager.getChatFull(chatId) as ChatFull.channelFull;
      if(await managers.appChatsManager.isRestrictionLiftedByBoosts(chatId)) {
        return false;
      }

      const getLeftDuration = () => slowModeLeft(chatFull.slowmode_next_send_date);
      if(!getLeftDuration()) {
        return false;
      }

      const {element: timerElement, dispose} = slowModeTimer(getLeftDuration);
      onClose = dispose;
      textElement = i18n('SlowModeHint', [timerElement]);
    }

    showTooltip({
      element,
      vertical: 'top',
      container: container || element.parentElement,
      ...(withTitle ? {textElement: await wrapPeerTitle({peerId}), subtitleElement: textElement} : {textElement}),
      onClose: () => {
        onClose?.();
        _emoticonsDropdown.setIgnoreMouseOut('tooltip', false);
      },
      auto: true
    });

    _emoticonsDropdown.setIgnoreMouseOut('tooltip', true);

    return true;
  }

  public getDefaultParamsForSlowModeTooltip(): Parameters<typeof ChatInput['showSlowModeTooltipIfNeeded']>[0] {
    return {
      element: this.btnSendContainer,
      peerId: this.chat.peerId,
      managers: this.managers,
      scheduled: this.chat.type === ChatType.Scheduled || !!this.scheduleDate
    };
  }

  public showSlowModeTooltipIfNeeded(options: Partial<Parameters<typeof ChatInput['showSlowModeTooltipIfNeeded']>[0]> = {}) {
    return ChatInput.showSlowModeTooltipIfNeeded({
      ...this.getDefaultParamsForSlowModeTooltip(),
      ...options
    });
  }

  private showSlowModeTooltipOnAttach() {
    const {peerId} = this.chat;
    return this.showSlowModeTooltipIfNeeded({
      // * Safari opens the picker only while the click is being handled, which a trip to the worker outlasts
      chat: peerId.isAnyChat() ? apiManagerProxy.getChat(peerId.toChatId()) : undefined,
      element: this.attachMenu,
      container: this.btnSendContainer.parentElement
    });
  }

  /** Asked before the attachment is made: what is refused after it is lost */
  private async canAttach(action: ChatRights) {
    if(this.chat.peerId.isAnyChat() && !(await this.chat.canSend(action))) {
      toastNew({langPackKey: POSTING_NOT_ALLOWED_MAP[action]!});
      return false;
    }

    return !(await this.showSlowModeTooltipOnAttach());
  }

  private onBtnSendClick = async(e: Event) => {
    cancelEvent(e);

    if(this.stopAiSendStyle) {
      this.stopAiSendStyle();
      return;
    }

    if(this.isSendHeldByDictation()) {
      return;
    }

    if(this.recordingController.consumeLongPressSuppression()) {
      return;
    }

    if(this.sendBtnIcon === 'slowmode') return this.showSlowModeTooltipIfNeeded();

    if(this.sendBtnIcon === 'stop') {
      this.stopStreamedDraft();
      return;
    }

    const isInputEmpty = this.isInputEmpty();
    const hasAnyRecorder = this.recordingController.hasAnyRecorder();
    if(this.chat.type === ChatType.Stories && isInputEmpty && !this.freezedFocused && this.canForwardStory) {
      this.forwardStoryCallback?.(e as MouseEvent);
      return;
    } else if(!hasAnyRecorder || this.recording || !isInputEmpty || this.forwarding || this.editMsgId || this.suggestedPost?.hasMedia) {
      if(this.recording) {
        this.recordingController.handleSendButtonClick();
      } else {
        this.sendMessage();
      }
    } else if(!((e as MouseEvent).detail > 1)) { // the second click of a double click on Send finds the field empty
      this.recordingController.startActive();
    }
  };

  /**
   * The user's own cancel of the helper - its button, its menu, Escape - not the app's clearing it (after a send, a
   * message gone): a force reply's answer dropped so is not set again (`ReplyKeyboard.onReplyDropped`). A link's
   * preview over the reply is what such a cancel takes away, the reply staying
   */
  private onHelperCancelByUser = (e?: Event) => {
    if(this.helperType === 'reply' && !this.willSendWebPage && this.replyToMsgId) {
      this.replyKeyboard?.onReplyDropped(this.replyToMsgId, this.replyToPeerId);
    }

    return this.onHelperCancel(e);
  };

  private hasEditChanges() {
    const message = this.editMessage;
    if(this.helperType !== 'edit' || !message) return false;

    const draft = this.getCurrentInputAsDraft(true);
    if(draft) {
      delete draft.pFlags.no_webpage;
    }

    const messageMedia = message?.media?._ === 'messageMediaWebPage' ? message.media : undefined;
    const hasLargeMedia = (messageMedia?.webpage as WebPage.webPage)?.pFlags?.has_large_media;
    const originalDraft: DraftMessage.draftMessage = {
      _: 'draftMessage',
      date: draft?.date ?? 0,
      message: message.rich_message ? '' : message.message,
      entities: message.rich_message ? undefined : message.entities,
      rich_message: message.rich_message,
      pFlags: {
        invert_media: message.pFlags.invert_media
      },
      media: messageMedia && {
        _: 'inputMediaWebPage',
        pFlags: {
          force_large_media: hasLargeMedia && messageMedia.pFlags.force_large_media || undefined,
          force_small_media: hasLargeMedia && messageMedia.pFlags.force_small_media || undefined,
          optional: true
        },
        url: (messageMedia.webpage as WebPage.webPage).url
      }
    };
    if(draft) {
      // * an edit never touches what the message replies to, and the field holds no reply meanwhile
      delete draft.reply_to;
      // * a link sent without its preview gets one in the field by itself, and one still being looked up is no change
      if(!messageMedia || this.getWebPagePromise) delete draft.media;
      if(this.getWebPagePromise) delete originalDraft.media;
      // * the position is the preview's: with none in the field the message keeps its own (`saveEditedMessage`)
      if(!this.willSendWebPage) draft.pFlags.invert_media = originalDraft.pFlags.invert_media;
    }

    // Resolved server resources are transport data, not an edit. The editor reconstructs
    // resource references from block ids, so ignore these arrays in the no-op comparison.
    [originalDraft, draft].forEach((draft) => {
      if(draft?.rich_message?._ !== 'richMessage') return;
      draft.rich_message = {
        ...draft.rich_message,
        documents: [],
        photos: []
      };
    });

    if(originalDraft.entities?.length || draft?.entities?.length) {
      const canPassEntitiesTypes = new Set(Object.values(MARKDOWN_ENTITIES));
      canPassEntitiesTypes.add('messageEntityCustomEmoji');
      canPassEntitiesTypes.add('messageEntityTextUrl');

      if(originalDraft?.entities) {
        originalDraft.entities = originalDraft.entities.slice();
      }

      [originalDraft, draft].forEach((draft) => {
        if(!draft?.entities) {
          return;
        }

        forEachReverse(draft.entities, (entity, idx, arr) => {
          if(!canPassEntitiesTypes.has(entity._)) {
            arr.splice(idx, 1);
          }
        });

        if(!draft.entities.length) {
          delete draft.entities;
        }
      });
    }

    return !draftsAreEqual(draft, originalDraft);
  }

  public onHelperCancel = async(e?: Event, force?: boolean) => {
    if(e) {
      cancelEvent(e);
    }

    if(this.willSendWebPage) {
      const lastUrl = this.lastUrl;
      const needReturn = !!this.helperType;

      // * has to be dropped BEFORE restoring the previous helper, otherwise
      // * setTopInfo would ignore it and the preview would stay in the plate
      this.willSendWebPage = null;

      if(needReturn) {
        await this.helperFunc?.();
        this.willSendWebPage = null;
      }

      this.lastUrl = lastUrl;
      this.noWebPage = true;

      if(needReturn) return;
    }

    if(!force && this.hasEditChanges()) {
      this.confirmDiscardEditing();
      return;
    } else if(this.helperType === 'reply') {
      this.saveDraftDebounced();
    }

    this.clearHelper();
    this.updateSendBtn();
  };

  private onHelperClick = (e?: Event) => {
    e && cancelEvent(e);

    if(e && !findUpClassName(e.target, 'reply')) return;
    let possibleBtnMenuContainer: HTMLElement | undefined;
    if(this.helperType === 'forward') {
      possibleBtnMenuContainer = this.forwardElements?.container;
    } else if(this.helperType === 'reply' && !this.willSendWebPage) {
      if(this.chat.isReplyElsewhere(this.replyToPeerId)) {
        // * a tap opens the menu below, which would stay over the other chat: its "Show Message" goes there
        if(!e || !IS_TOUCH_SUPPORTED) {
          this.chat.appImManager.open({peerId: this.replyToPeerId!, lastMsgId: this.replyToMsgId, pollOption: this.replyToPollOption}, this.chat.getScreenMiddleware());
        }
      } else {
        this.chat.setMessageId({lastMsgId: this.replyToMsgId, pollOption: this.replyToPollOption});
      }

      possibleBtnMenuContainer = this.replyElements?.menuContainer;
    } else if(this.helperType === 'edit') {
      this.chat.setMessageId({lastMsgId: this.editMsgId});
    } else if(this.helperType === 'suggested') {
      this.openSuggestPostPopup(this.suggestedPost);
    } else {
      possibleBtnMenuContainer = this.webPageElements?.container;
    }

    if(IS_TOUCH_SUPPORTED && possibleBtnMenuContainer && !possibleBtnMenuContainer.classList.contains('active')) {
      this.openReplyLineMenuTouch(possibleBtnMenuContainer);
    }
  };

  private asksToDiscardEdit(onDiscard: () => void) {
    if(!this.hasEditChanges()) return false;
    this.confirmDiscardEditing(onDiscard);
    return true;
  }

  private confirmDiscardEditing(onDiscard: () => void = () => this.onHelperCancel(undefined, true)) {
    this.stopDictationForHandOff();
    showPeerPopup('discard-editing', {
      buttons: [{
        langKey: 'Alert.Confirm.Discard',
        callback: () => {
          onDiscard();
        }
      }],
      descriptionLangKey: 'Chat.Edit.Cancel.Text'
    });
  }

  private changeForwardRecipient() {
    if(this.helperWaitingForward || !this.helperFunc || !this.forwarding) return;
    this.helperWaitingForward = true;
    this.stopDictationForHandOff();

    const forwarding = copy(this.forwarding);
    const videoTimestamp = this.forwardingVideoTimestamp;
    const withMyScore = this.forwardingWithMyScore;
    // * hidden captions hide the names by themselves: "Show caption" in the next chat brings those back
    const drops: ForwardDrops = {...this.getForwardDrops(), dropAuthor: !this.forwardingKeepsAuthor && this.forwardWasDroppingAuthor};
    const helperFunc = this.helperFunc;
    this.clearHelper();
    this.updateSendBtn();
    let selected = false;
    hotReloadGuard.showForwardPopup(
      forwarding,
      () => {
        selected = true;
      },
      undefined,
      () => {
        this.helperWaitingForward = false;

        if(!selected) {
          helperFunc();
        }
      },
      undefined,
      videoTimestamp,
      withMyScore,
      undefined,
      drops
    );
  }

  private async changeReplyRecipient() {
    const replyTo = this.getReplyTo();
    if(this.helperWaitingReply || !replyTo) return;
    this.helperWaitingReply = true;
    this.stopDictationForHandOff();

    replyTo.replyToPeerId ??= this.chat.peerId;
    const helperFunc = this.helperFunc;
    this.clearHelper();
    this.updateSendBtn();

    try {
      await this.createReplyPicker(replyTo);
    } catch(err) {
      helperFunc?.();
    }

    this.helperWaitingReply = false;
  }

  private async removeReplyQuote() {
    const promise = this.initMessageReply({...this.getReplyTo(), replyToQuote: undefined});
    // * at once: a message sent before the reply is set anew would go with the quote
    this.replyToQuote = undefined;
    await promise;
    this.saveDraftDebounced();
  }

  public async createReplyPicker(replyTo: ChatInputReplyTo) {
    const {peerId, threadId, monoforumThreadId} = await showReplyPickerPopup({
      excludeBotforums: true,
      ...(this.chat.isMonoforum ? {excludeMonoforums: true} : undefined)
    });
    this.appImManager.setInnerPeer({peerId, threadId, monoforumThreadId}).then(() => {
      replyTo.replyToMonoforumPeerId = monoforumThreadId;
      this.appImManager.chat.input.initMessageReply(replyTo);
    });
  }

  public getReplyTo(): ChatInputReplyTo | undefined {
    if(!this.replyToMsgId && !this.replyToStoryId) {
      return;
    }

    const {replyToMsgId, replyToStoryId, replyToQuote, replyToPollOption, replyToPeerId, replyToMonoforumPeerId} = this;
    return {replyToMsgId, replyToStoryId, replyToQuote, replyToPollOption, replyToPeerId, replyToMonoforumPeerId};
  }

  public async clearInput(
    canSetDraft = true,
    fireEvent = true,
    clearValue: Parameters<InputFieldAnimated['setValueSilently']>[0] = ''
  ) {
    this.keepReplyMarkupToggle = false;
    this.appliedInputDraft = undefined;
    ++this.inputValueGeneration;
    if(document.activeElement === this.messageInput && IS_MOBILE_SAFARI) { // fix first char uppercase
      const i = document.createElement('input');
      document.body.append(i);
      fixSafariStickyInput(i);
      this.messageInputField.setValueSilently(clearValue);
      fixSafariStickyInput(this.messageInput);
      i.remove();
    } else {
      this.messageInputField.setValueSilently(clearValue);
    }

    this.richMessageInput?.syncEditorSchema();

    this.setEffect();

    let set = false;
    if(canSetDraft) {
      // * the field is the open chat's now: its draft comes back into it, and what is written there is saved for it. A
      // * chat with no drafts takes nothing back (`setDraft`), and what is written there is saved for none (`getFieldOwner`)
      const {type} = this.chat;
      const owner = this.fieldOwner = {...getChatTarget(this.chat), type};
      const refill = this.fieldRefill = hasNoDraft(owner) ? undefined : this.captureFieldRefill();
      try {
        set = await this.setDraft(undefined, false);
      } finally {
        // * the restore through, the field holds the chat's draft or what the user wrote. One cut short by the chat
        // * changing leaves it holding nothing of the chat's yet, held till it is written in or cleared again (the list
        // * replaced within the chat, a jump, cuts it short too: the field is the chat's, as on its own)
        if(refill && this.fieldRefill === refill && isSameChatTarget(this.chat, owner)) this.fieldRefill = undefined;
      }
    }

    if(!set && fireEvent) {
      this.onMessageInput();
    }
  }

  public isInputEmpty() {
    return isInputEmpty(this.messageInput);
  }

  private stopStreamedDraft() {
    const {peerId, threadId} = this.chat;
    this.managers.appMessagesManager.stopStreamedMessageDraft(peerId, threadId);
    this.setStreamStoppable(false, peerId, threadId);
  }

  private setStreamStoppable(stoppable: boolean, peerId: PeerId, threadId?: number) {
    if(this.chat.peerId !== peerId || (this.chat.threadId || 0) !== (threadId || 0)) {
      return;
    }

    if(this.streamStoppable === stoppable) {
      return;
    }

    this.streamStoppable = stoppable;
    this.updateSendBtn();
  }

  /**
   * A stream can already be running when the chat opens, and the manager only announces changes —
   * so ask once per peer change. Deliberately not awaited: nothing on the chat-open path may wait
   * on a manager round-trip.
   */
  private refreshStreamStoppable() {
    const {peerId, threadId} = this.chat;
    if(this.streamStoppable) {
      this.streamStoppable = false;
      this.updateSendBtn();
    }

    if(!peerId) {
      return;
    }

    this.managers.appMessagesManager.isStreamedMessageDraftStoppable(peerId, threadId).then((stoppable) => {
      if(stoppable) {
        this.setStreamStoppable(true, peerId, threadId);
      }
    });
  }

  public updateSendBtn() {
    let icon: ChatSendBtnIcon;

    const isInputEmpty = this.isInputEmpty();

    if(this.chat.type === ChatType.Stories && isInputEmpty && !this.freezedFocused && this.canForwardStory) icon = 'forward';
    else if(this.editMsgId) icon = 'edit';
    // Stopping a bot's text stream takes the button over whatever is typed, exactly like in the
    // other clients — saving an edit, finishing a recording and a dictation (its face, name and
    // press) still win over it; its Stop comes back once they are over.
    else if(this.streamStoppable && !this.recording && !this.dictation?.holdsSendButton) icon = 'stop';
    else if(this.slowModeTime && DRAFT_CHAT_TYPES.has(this.chat.type) && !this.ephemeralComposer && !this.recordingOrDictating && !this.stopAiSendStyle) icon = 'slowmode';
    else if(!this.recordingController?.hasVoiceRecorder() || this.recording || !isInputEmpty || this.forwarding || this.suggestedPost?.hasMedia || this.isWelcomeComposer || this.dictation?.isActive) icon = this.chat.type === ChatType.Scheduled ? 'schedule' : 'send';
    else icon = this.recordingController.getActiveRecordingMediaType() === 'video' ? 'record-video' : 'record';

    this.sendBtnIcon = icon;
    ['send', 'record', 'record-video', 'edit', 'schedule', 'forward', 'stop', 'slowmode'].forEach((i) => {
      this.btnSend.classList.toggle(i, icon === i);
    });

    this.updateSendBtnLabel();
    this.updateAiSendSparkles();

    this.inputState.set({
      hasSendButton: icon === 'send',
      forwarding: accumulate(Object.values(this.forwarding || {}).map(messages => messages.length), 0)
    });

    if(this.btnScheduled) {
      this.btnScheduled.classList.toggle('show', isInputEmpty && this.chat.type !== ChatType.Scheduled && !this.isWelcomeComposer);
    }

    this.btnSilentPosting?.classList.toggle('show', isInputEmpty && !this.editMsgId);

    this.updateReplyMarkupToggle(isInputEmpty);

    if(this.btnSendGift) {
      this.btnSendGift.classList.toggle('show', isInputEmpty && !this.isWelcomeComposer);
    }

    // External send-button listeners expect the same record state for voice and video.
    this.onUpdateSendBtn?.(icon === 'record-video' ? 'record' : icon);
  }

  private updateSendBtnLabel(chatAiSendStyle = this.getAiSendStyle()) {
    const icon = this.sendBtnIcon;
    const sendBtnLabelKey: {[key in ChatSendBtnIcon]: LangPackKey} = {
      'send': 'Send',
      'record': this.recordingController?.isDictationInstead() ? 'Dictation.EntryMic' : 'UserRestrictionsSendVoices',
      'record-video': 'UserRestrictionsSendRound',
      'edit': 'Edit',
      'schedule': 'Chat.Send.ScheduledMessage',
      'forward': 'Forward',
      'stop': 'ChatAutomation.Stop',
      'slowmode': 'SlowModeHint'
    };

    let label = I18n.format(sendBtnLabelKey[icon], true, icon === 'slowmode' ? [this.slowModeTime] : undefined);
    const aiSendStyle = !this.recording && (icon === 'send' || icon === 'schedule') && chatAiSendStyle;
    if(this.stopAiSendStyle) {
      label = I18n.format('AiEditor.ApplyOnSend.Stop', true);
    } else if(aiSendStyle) {
      label = I18n.format('AiEditor.ApplyOnSend.SendLabel', true, [label, formatAiSendStyleLabel(aiSendStyle)]);
    }

    this.btnSend.setAttribute('aria-label', label);
  }

  private async addStarsBadge() {
    const starsBadge = this.starsBadge = document.createElement('span');
    starsBadge.classList.add('btn-send-stars-badge', 'stars-badge-base');

    const starsBadgeStars = this.starsBadgeStars = document.createElement('span');

    starsBadge.append(
      Icon('star', 'stars-badge-base__icon'),
      starsBadgeStars
    );

    this.btnSendContainer.append(starsBadge);

    this.inputState.set({starsBadgeInited: true});
  }

  public async setStarsAmount(starsAmount: number | undefined) {
    this.inputState.set({starsAmount});
    this.sendMenu?.setPeerParams({peerId: this.chat.peerId, isPaid: !!starsAmount});

    const params = await this.getPlaceholderParams();
    this.updateMessageInputPlaceholder(params);
  }

  private throttledSetMessageCountToBadgeState = asyncThrottle(async(value: string) => {
    if(!value?.trim()) {
      this.inputState.set({messageCount: 0});
      this.dictation?.refreshEnhance();
      return;
    }

    const config = await this.managers.apiManager.getConfig();
    const splitted = splitStringByLength(value, config.message_length_max);

    this.inputState.set({messageCount: splitted.length});
    this.dictation?.refreshEnhance();
  }, 120);

  private getValueAndEntities(input: HTMLElement) {
    const {entities: apiEntities, value} = getRichValueWithCaret(input, true, false);
    const myEntities = parseEntities(value);
    const totalEntities = mergeEntities(apiEntities, myEntities);

    return {value, totalEntities};
  }

  public canPaste() {
    return this.inputState.canPaste();
  }

  // Flags that apply to a single send only. Every send path must drop them,
  // otherwise the next message silently inherits the schedule date / silence.
  public resetSendingFlags() {
    this.scheduleDate = undefined;
    this.scheduleRepeatPeriod = undefined;
    this.sendSilent = undefined;
    this.sendWithoutAiStyle = undefined;
  }

  /**
   * Whether the dictation giving the caret back may focus the field: a story reply only while the person holds its
   * focus — one the dictation alone held (`freezeFocused` all the same) would be taken for the person's, and keep the story paused
   */
  public mayDictationFocusField() {
    return this.chat.type !== ChatType.Stories || (!!this.freezedFocused && !this.isFocusHeldByDictation?.());
  }

  public getDictationTurn() {
    return this.dictation?.turn;
  }

  public isDictationNewerThan(turn?: number) {
    return turn !== undefined && !!this.dictation && turn !== this.dictation.turn;
  }

  /**
   * `dictationTurn`: the send began then (`getDictationTurn`): a dictation started since is not its own. `refillDraft`:
   * the cleared field takes the chat's draft back (off: the send cleared it, though the worker may not yet - `clearInput`)
   */
  public onMessageSent(clearInput = true, clearReply?: boolean, skipReadHistory = false, dictationTurn?: number, refillDraft = true) {
    // * a dictation started since the send began owns the composer now: the field, its reply and its expanded editor
    // * are that draft's, so none of the send's clean-up of them runs (the dictation's own end is `finishForSend`'s)
    const composerTaken = this.isDictationNewerThan(dictationTurn);
    this.dictation?.finishForSend(dictationTurn);
    if(!skipReadHistory && !PEER_EXCEPTIONS.has(this.chat.type)) {
      this.managers.appMessagesManager.readAllHistory({...getChatTarget(this.chat), force: true});
    }

    this.resetSendingFlags();
    if(!composerTaken) {
      this.suppressDraftSyncForUnsupportedRichMessage = false;
      this.pushRecentEmoji(this.getValueAndEntities(this.messageInput).totalEntities);

      if(clearInput) {
        this.richMessageInput?.cancelMedia();
        this.forgetWebPage();
        this.clearInput(refillDraft);
      }

      if(clearReply ?? clearInput) {
        this.clearHelper();
      }

      this.setMessageInputExpanded(false, true);
    }

    this.updateSendBtn();
    this.onMessageSent2?.(composerTaken);
  }

  private onEditedMessageDeleted() {
    // * with no message to edit the window would send its media as a new one. It goes first: the text it gives back is the deleted message's
    if(this.appImManager.chat === this.chat) getCurrentNewMediaPopup()?.hide();
    this.onMessageSent();
  }

  private pushRecentEmoji(totalEntities: MessageEntity[]) {
    let nextOffset = 0;
    const emojiEntities: (MessageEntity.messageEntityEmoji | MessageEntity.messageEntityCustomEmoji)[] = totalEntities.filter((entity) => {
      if(entity._ === 'messageEntityEmoji' || entity._ === 'messageEntityCustomEmoji') {
        if(entity.offset === undefined || entity.length === undefined) return false;
        const endOffset = entity.offset + entity.length;
        return endOffset <= nextOffset ? false : (nextOffset = endOffset, true);
      }

      return false;
    }) as any;
    emojiEntities.forEach((entity) => {
      let emoji: AppEmoji;
      if(entity._ === 'messageEntityEmoji') {
        if(!entity.unicode) return;
        emoji = {emoji: emojiFromCodePoints(entity.unicode)};
      } else {
        emoji = {docId: entity.document_id, emoji: ''};
      }
      this.managers.appEmojiManager.pushRecentEmoji(emoji);
    });
  }

  private forgetWebPage() {
    this.lastUrl = '';
    delete this.noWebPage;
    this.willSendWebPage = null;
  }

  public static async sendMessageWithForward({
    sendingParams,
    inputField,
    chatType,
    forwarding,
    media,
    sendTextParams = {},
    forwardParams = {},
    slowModeParams,
    paidMessageInterceptor,
    ephemeral,
    text,
    collapseInputField,
    onSending
  }: {
    /** An array for the same to several chats: all are checked and paid for together, before the first of them gets anything */
    sendingParams: MessageSendingParams | MessageSendingParams[],
    inputField?: InputFieldAnimated,
    collapseInputField?: () => void,
    onSending?: (textMessages: number) => void | false,
    chatType?: ChatType,
    forwarding?: ChatInput['forwarding'],
    media?: InputMedia,
    sendTextParams?: Parameters<AppMessagesManager['sendText']>[0],
    forwardParams?: Pick<Parameters<AppMessagesManager['forwardMessages']>[0], 'dropAuthor' | 'dropCaptions' | 'videoTimestamp' | 'withMyScore'>,
    slowModeParams: Pick<Parameters<typeof ChatInput['showSlowModeTooltipIfNeeded']>[0], 'peerId' | 'managers' | 'element'>,
    paidMessageInterceptor?: PaidMessagesInterceptor,
    ephemeral?: boolean,
    text?: LocalTextWithOptionalEntities
  }) {
    // * the managers of the chat the message is sent from: a send still on its way when the tab switches
    // * to another account goes out from the account it was written in
    const {managers} = slowModeParams;
    const targets = Array.isArray(sendingParams) ? sendingParams : [sendingParams];
    const targetPeerIds = targets.map(({peerId}) => peerId ?? slowModeParams.peerId);
    const [{suggestedPost, scheduleDate}] = targets;
    forwarding = ephemeral ? undefined : copy(forwarding);
    let {value, entities} = inputField ?
      getRichValueWithCaret(inputField.input, true, false) :
      text ?
        {value: text.text, entities: text.entities || []} :
        {value: '', entities: [] as MessageEntity[]};

    const editor = inputField && getChatInputEditor(inputField.input);
    const contentIsCurrent = inputField && captureInputContent(inputField.input, editor);
    const editorHasContent = editor && !editor.isEmpty();
    if(editor && showMediaUploadingError(editor)) {
      return false;
    }
    if(inputField && editorHasContent && contentIsCurrent) {
      await editor.resolveAutoCodeLanguages();
      if(!contentIsCurrent(getChatInputEditor(inputField.input))) return false;
    }
    const legacyValue = editorHasContent && !sendTextParams.richMessage ?
      editor.getLegacyValueIfLossless() :
      undefined;
    if(legacyValue) {
      value = legacyValue.value;
      entities = legacyValue.entities;
    }
    let richMessage = sendTextParams.richMessage || (
      editorHasContent && !legacyValue ?
        editor.getRichMessage() :
        undefined
    );
    if(richMessage) {
      const postingChoice = await getRichMessagePostingChoice(managers);
      if(postingChoice === 'cancel') return false;
      if(postingChoice === 'plain') {
        // Collapse before converting so the expanded editor cannot turn a plain quote back into a rich block. The user can review and undo before sending.
        if(!sendTextParams.richMessage) {
          const currentEditor = inputField && getChatInputEditor(inputField.input);
          if(currentEditor && contentIsCurrent?.(currentEditor)) {
            collapseInputField?.();
            currentEditor.convertToPlainMessage();
          }
          return false;
        }

        const plain = richMessageToPlainMessage(richMessage.output);
        value = plain.text;
        entities = entitiesFittingPlainMessage(plain.entities);
        richMessage = undefined;
      }
    }
    const trimmedValue = value.trim();
    if(richMessage && suggestedPost?.hasMedia) {
      toastNew({langPackKey: 'RichMessage.Error.MediaUnsupported'});
      return false;
    }

    if(richMessage?.input._ === 'inputRichMessage') {
      try {
        const validation = await managers.appMessagesManager.validateRichMessage(richMessage.input);
        if(showRichMessageValidationError(validation)) return false;
      } catch{
        toastNew({langPackKey: 'RichMessage.Error.ResourcesUnavailable'});
        return false;
      }
    }

    let messageCount = media ? 1 : 0;
    if(forwarding) {
      for(const fromPeerId in forwarding) messageCount += forwarding[fromPeerId.toPeerId()].length;
    }
    const config = await managers.apiManager.getConfig();
    const MAX_LENGTH = config.message_length_max;
    const diceEmojis = media && !richMessage ? (await managers.apiManager.getAppConfig()).emojies_send_dice : undefined;
    const textOverflow = !richMessage && value.length > MAX_LENGTH;
    const textMessageCount = richMessage ? 1 : trimmedValue ? splitStringByLength(value, MAX_LENGTH).length : 0;
    messageCount += textMessageCount;

    // Queued sends still need an accurate result so their composer is cleared,
    // while retaining the scheduled view's existing payment/slow-mode policy.
    const immediateChecks = chatType !== ChatType.Scheduled && !ephemeral;
    if(immediateChecks) for(const peerId of new Set(targetPeerIds)) {
      if(await this.showSlowModeTooltipIfNeeded({
        ...slowModeParams,
        peerId,
        // * several topics of one group can be chosen
        sendingFew: messageCount * targetPeerIds.filter((targetPeerId) => targetPeerId === peerId).length > 1,
        textOverflow,
        scheduled: !!scheduleDate,
        withTitle: targets.length > 1
      })) return false;
    }

    let payment: Awaited<ReturnType<PaidMessagesInterceptor['prepareStarsForPayment'] | typeof PaidMessagesInterceptor['prepareStarsForPeers']>>;
    if(messageCount && immediateChecks) {
      payment = paidMessageInterceptor ?
        await paidMessageInterceptor.prepareStarsForPayment(messageCount) :
        await PaidMessagesInterceptor.prepareStarsForPeers(targetPeerIds, managers, messageCount);
    }

    if(payment === PAYMENT_REJECTED) return false;
    targets.forEach((target, idx) => {
      target.confirmedPaymentResult = payment instanceof Map ? payment.get(targetPeerIds[idx]) : payment;
    });

    const forwardedAlone = new Map<string, Message.message>();
    const lookups: Promise<void>[] = [];
    if(forwarding) {
      for(const fromPeerId in forwarding) {
        const mids = forwarding[fromPeerId.toPeerId()];
        if(mids.length !== 1) continue;
        lookups.push(Promise.resolve(
          managers.appMessagesManager.getMessageByPeer(fromPeerId.toPeerId(), mids[0])
        ).then((message) => {
          forwardedAlone.set(fromPeerId, message as Message.message);
        }));
      }
    }
    await Promise.all(lookups);

    const sendsText = !!(richMessage || trimmedValue || suggestedPost?.hasMedia);
    if((sendsText || messageCount) && onSending?.(sendsText ? textMessageCount || 1 : 0) === false) {
      paidMessageInterceptor?.takeBackPayment(targets[0].confirmedPaymentResult, messageCount);
      return false;
    }

    for(const sendingParams of targets) {
      if(sendsText) {
        // * with media after it, the text is sent part by part from here, and a part that is a dice emoji as
        // * the dice: sendText queues the parts after the first, and a dice, a step later, and the media sent
        // * alongside came between them
        const parts = media && !richMessage ? splitStringByLength(value, MAX_LENGTH) : [value];
        let offset = 0;
        parts.forEach((part, index) => {
          const start = offset;
          offset += part.length;
          const dice = diceEmojis?.includes(part.trim()) && part.trim();
          if(dice) {
            managers.appMessagesManager.sendOther({...sendingParams, inputMedia: {_: 'inputMediaDice', emoticon: dice}});
            return;
          }

          managers.appMessagesManager.sendText({
            ...sendTextParams,
            ...sendingParams,
            text: part,
            entities: parts.length > 1 ? sliceMessageEntities(entities, start, part.length) : entities,
            richMessage,
            noWebPage: richMessage ? true : sendTextParams.noWebPage,
            webPage: richMessage || index ? undefined : sendTextParams.webPage,
            webPageOptions: richMessage ? undefined : sendTextParams.webPageOptions,
            invertMedia: richMessage ? undefined : sendTextParams.invertMedia
          });
        });
      }

      if(media) {
        managers.appMessagesManager.sendOther({...sendingParams, inputMedia: media});
      }

      if(forwarding) {
        for(const fromPeerId in forwarding) {
          const mids = forwarding[fromPeerId.toPeerId()];
          const msg = forwardedAlone.get(fromPeerId);
          if(msg) {
            if(msg.pFlags?.fakeForSavedMusic) {
              const doc = (msg.media as MessageMedia.messageMediaDocument).document as MyDocument;
              managers.appMessagesManager.sendOther({
                ...sendingParams,
                inputMedia: {_: 'inputMediaDocument', id: getDocumentInput(doc), pFlags: {}}
              });
              continue;
            }
          }

          managers.appMessagesManager.forwardMessages({
            ...forwardParams,
            ...sendingParams,
            fromPeerId: fromPeerId.toPeerId(),
            mids
          }).catch(noop); // * said on `message_error` (showSendError)
        }
      }
    }

    return {value, messageCount};
  }

  /**
   * As Android has it: the field is read as it is pressed and let go of whole as the message goes, once the checks
   * before the send (slow mode, payment) are through; one the checks stop stays where it was. A press while a
   * message is checked, before it leaves the field, does nothing; nor one while Enhance makes the draft anew.
   */
  public async sendMessage(force = false, ephemeralCommandReceiverId?: UserId) {
    // * the dictation's guard, whatever presses send (the send shortcut as the button): nothing heard yet, its last
    // * words coming in, or Enhance waiting for the server — the draft stays. The one-shot options of the press it
    // * declines (Send Without Sound, a schedule) go with it: the next ordinary send never takes them. So does a press
    // * in a chat being left: its text is its draft already (`onPeerChanging`)
    if(this.isSendHeldByOpening() || this.isSendHeldByDictation()) {
      this.resetSendingFlags();
      return;
    }

    // * what is dictated stops changing before the field is read: it goes as it is shown. Its Enhance stays until the
    // * message goes (`onMessageSent`): one the checks stop keeps the draft, and Enhance with it
    this.dictation?.settleForSend();
    if(this.editMsgId) {
      const saving = this.savingEdit = this.saveEditedMessage();
      try {
        return await saving;
      } finally {
        if(this.savingEdit === saving) this.savingEdit = undefined;
      }
    }

    const flags = this.takeSendingFlags();
    if(this.sendingMessage) {
      return;
    }

    const sending = this.sendingMessage = this.sendFieldMessage(force, ephemeralCommandReceiverId, flags);
    try {
      await sending;
    } finally {
      if(this.sendingMessage === sending) this.sendingMessage = undefined;
    }
  }

  /**
   * Send Without Sound and Schedule Message set their flag right before they send, at once: the flags belong to
   * that press alone, and never stay on the field for the next message
   */
  private takeSendingFlags(): SendingFlags {
    const {scheduleDate, scheduleRepeatPeriod, sendSilent, sendWithoutAiStyle} = this;
    this.resetSendingFlags();
    return {scheduleDate, scheduleRepeatPeriod, sendSilent, sendWithoutAiStyle};
  }

  /** The whole chat's, its topics' and direct-message conversations' too: the server keeps one for a chat, as tdesktop uses it */
  public getAiSendStyle(): AiSendStyle | undefined {
    // * unwrapped: its tone goes to the worker, and a store's proxy cannot be cloned there
    const chatStyle = this.chat.peerId && unwrap(appState.aiChatStyles?.[this.chat.peerId]);
    return chatStyle ? getAiSendStyleOfChatStyle(chatStyle) : undefined;
  }

  public async saveAiSendStyle(style: AiSendStyle | undefined) {
    const result = await this.managers.aiTonesManager.setChatStyle(this.chat.peerId, style);
    if(!result.ok) {
      toastNew({langPackKey: result.isToneMissing ? 'AiEditor.AlwaysUse.ToneInvalid' : 'Error.AnError'});
    }

    return result.ok;
  }

  public sendAsWritten(flags?: SendingFlags) {
    if(flags) {
      this.scheduleDate = flags.scheduleDate;
      this.scheduleRepeatPeriod = flags.scheduleRepeatPeriod;
      this.sendSilent = flags.sendSilent;
    }

    this.sendWithoutAiStyle = true;
    return this.sendMessage(!!flags?.scheduleDate);
  }

  private async applyAiSendStyle(style: AiSendStyle, isCurrent: () => boolean, flags: SendingFlags) {
    const editor = this.messageInputEditor;
    const styled = this.aiStyledContent;
    if(!editor || (styled && isSameAiSendStyle(styled.style, style) && styled.isCurrent(editor))) return true;

    const {text, richMessage} = getAiEditorRequest(this.messageInput, editor);
    // Check what the user wrote for words to rewrite. Media placeholders in the request would count as words.
    if(!hasTextToRewrite(richMessage ? flattenRichMessageContent(richMessage.output).text : text.text)) return true;

    if(showMediaUploadingError(editor)) {
      return false;
    }

    const {chat, messageInput} = this;
    const {peerId, threadId} = chat;
    const middleware = this.getMiddleware();
    const isSameField = () => middleware() && chat.peerId === peerId && chat.threadId === threadId;
    const isSameChat = () => isSameField() && !this.editMsgId;
    const sayWhyNotSent = (langPackKey: LangPackKey, args: (sendAsWritten: HTMLAnchorElement) => FormatterArguments) => {
      const isFailedMessage = captureInputContent(messageInput, this.messageInputEditor);
      const sendAsWritten = anchorCallback(() => {
        if(isSameChat() && isFailedMessage(this.messageInputEditor)) this.sendAsWritten(flags);
      });
      toastNew({langPackKey, langPackArguments: args(sendAsWritten), duration: 5000});
    };
    const wasEditable = messageInput.isContentEditable;
    const stopped = deferredPromise<void>();
    const effect = new AiRewriteEffect({
      field: this.rowsWrapper,
      root: this.inputMessageContainer,
      textBox: this.messageInputField.heightWrapper,
      input: messageInput
    });
    const flight = new AiSendFlight(this.btnSend);
    let locked = true, heightHeld = false;
    // Restore editability before a cancellation caller takes over the field, since editing captures whether the field can be typed in.
    const unlock = () => {
      if(!locked) return;
      locked = false;
      teardown.destroy();
      appNavigationController.removeItem(navigationItem);
      this.stopAiSendStyle = undefined;
      effect.stop();
      flight.cancel();
      this.toggleApplyingAiSendStyle(false);
      if(isSameField()) this.setMessageInputEditable(wasEditable);
      if(heightHeld) this.messageInputField?.holdHeight(false);
    };
    const stop = () => {
      unlock();
      stopped.resolve();
    };
    const navigationItem: NavigationItem = {type: 'ai-send-style', onPop: stop, noHistory: true};
    // * the composer torn down meanwhile (its chat closed, or gone): nothing else stops it then, and the light, the
    // * plane and Escape's entry would wait for the request with it
    const teardown = middleware.create();
    teardown.get().onClean(() => {
      if(locked) stop();
    });
    this.stopAiSendStyle = stop;
    this.editableBeforeAiSendStyle = wasEditable;
    this.setMessageInputEditable(false);
    this.toggleApplyingAiSendStyle(true);
    effect.start();
    flight.start();
    appNavigationController.pushItem(navigationItem);
    let result: ComposeMessageWithAiResult | undefined;
    try {
      result = await Promise.race([
        this.managers.aiTonesManager.composeMessageWithAi({...style, text, richMessage: richMessage?.input}),
        stopped.then((): ComposeMessageWithAiResult | undefined => undefined)
      ]);
    } catch{}

    if(stopped.isFulfilled || !isSameChat()) {
      unlock();
      return false;
    }

    if(!isCurrent()) {
      unlock();
      toastNew({langPackKey: 'AiEditor.MessageChanged'});
      return false;
    }

    if(!result || !result.ok) {
      unlock();
      const currentStyle = this.getAiSendStyle();
      if(result?.isToneMissing && currentStyle && isSameAiSendStyle(currentStyle, style)) {
        // * a style that is gone stays off: the next message goes as written. Unless another request was kept
        // * meanwhile: that one stays, and this send just failed
        this.managers.aiTonesManager.setChatStyle(peerId, undefined);
        sayWhyNotSent('AiEditor.ApplyOnSend.StyleMissing', (link) => [formatAiSendStyleLabel(style), link]);
      } else if(result?.isPremiumFlood) {
        sayWhyNotSent('AiEditor.ApplyOnSend.PremiumFlood', (link) => [
          link,
          anchorCallback(() => hotReloadGuard.showPremiumPopup({feature: 'ai_compose'}))
        ]);
      } else {
        sayWhyNotSent('AiEditor.ApplyOnSend.Error', (link) => [link]);
      }

      return false;
    }

    const {resultRichMessage, resultText} = result.data;
    const applied = await effect.reveal(() => {
      heightHeld = true;
      this.messageInputField?.holdHeight(true);
      const applied = editor.replaceAllAsHistoryStep(resultText, resultRichMessage);
      if(applied) this.aiStyledContent = {style, isCurrent: captureInputContent(messageInput, editor)};
      return applied;
    });
    // * and the field still holds it: nothing took it back while it came in (the expanded field's toolbar has an undo
    // * of its own), or what went would not be what was shown
    const goes = applied && !stopped.isFulfilled && isSameChat() && !!this.aiStyledContent?.isCurrent(editor);
    if(goes) flight.depart();
    unlock();
    if(!applied) {
      sayWhyNotSent('AiEditor.ApplyOnSend.Error', (link) => [link]);
      return false;
    }

    return goes;
  }

  private toggleApplyingAiSendStyle(applying: boolean) {
    this.btnSend.classList.toggle('is-applying-ai-send-style', applying);
    // * an ARIA state, not a boolean attribute: it has to say "true"
    if(applying) this.messageInput.setAttribute('aria-busy', 'true');
    else this.messageInput.removeAttribute('aria-busy');
    this.aiSendSparkles.forEach(({sparkles}) => sparkles.setActive(applying));
    this.updateSendBtnLabel();
  }

  private updateAiSendSparkles() {
    const kept = !this.recording && this.btnSend.classList.contains('has-ai-send-style');
    this.aiSendSparkles?.forEach(({icon, sparkles}) => sparkles.setShown(kept && this.sendBtnIcon === icon));
  }

  private async sendFieldMessage(force: boolean, ephemeralCommandReceiverId: UserId | undefined, flags: SendingFlags) {
    const {chat} = this;
    if(!ephemeralCommandReceiverId && !this.verifyEphemeralCommand()) {
      return;
    }

    if(chat.type === ChatType.Scheduled && !force) {
      this.scheduleSending(() => {
        this.sendWithoutAiStyle = flags.sendWithoutAiStyle;
        this.sendMessage(true);
      }, undefined, undefined, undefined, {initSilent: flags.sendSilent});
      return;
    }

    const middleware = this.getMiddleware();
    const contentIsCurrent = captureInputContent(this.messageInputField.input, this.messageInputEditor);
    const inputGeneration = this.inputValueGeneration;
    const isCurrent = () => middleware() && !this.editMsgId &&
      this.inputValueGeneration === inputGeneration && contentIsCurrent(this.messageInputEditor);
    if(!(await this.checkWelcomeMessagesLimit()) || !isCurrent()) {
      return;
    }

    if(
      (!this.isInputEmpty() || this.forwarding) &&
      (!(await this.isSendingConfirmed()) || !isCurrent())
    ) {
      return;
    }

    const aiSendStyle = !flags.sendWithoutAiStyle && !ephemeralCommandReceiverId && !this.isEphemeralComposerMode() &&
      !this.isInputEmpty() && this.getAiSendStyle();
    if(aiSendStyle && !(await this.applyAiSendStyle(aiSendStyle, isCurrent, flags))) {
      return;
    }

    const sendingParams: MessageSendingParams = {
      ...chat.getMessageSendingParams(),
      scheduleDate: flags.scheduleDate,
      scheduleRepeatPeriod: flags.scheduleRepeatPeriod,
      silent: flags.sendSilent,
      ...(ephemeralCommandReceiverId ? {
        ephemeral: true,
        ephemeralReceiverId: ephemeralCommandReceiverId
      } : {})
    };
    const {forwarding} = this;
    const ephemeral = !!sendingParams.ephemeral;
    const clearDraft = !this.keepsChatDraft;
    const {totalEntities} = this.getValueAndEntities(this.messageInput);
    const isSameTarget = this.captureSendTarget();
    let left = false;
    let dictationTurn: number | undefined;
    const result = await ChatInput.sendMessageWithForward({
      inputField: this.messageInputField,
      collapseInputField: () => this.setMessageInputExpanded(false, true),
      sendingParams,
      chatType: chat.type,
      forwarding,
      forwardParams: forwarding && this.getForwardParams(),
      sendTextParams: {
        noWebPage: this.noWebPage,
        webPage: this.getWebPagePromise ? undefined : this.willSendWebPage || undefined,
        webPageOptions: this.webPageOptions,
        invertMedia: this.willSendWebPage ? this.invertMedia : undefined,
        clearDraft
      },
      slowModeParams: this.getDefaultParamsForSlowModeTooltip(),
      paidMessageInterceptor: this.paidMessageInterceptor,
      ephemeral,
      onSending: (textMessages) => {
        if(!middleware() || this.editMsgId || !isSameTarget()) {
          return;
        }

        if(textMessages === 1 && !forwarding && !flags.scheduleDate && !ephemeral && !sendingParams.suggestedPost) {
          chat.bubbles?.sendFlights?.captureText({
            field: this.rowsWrapper,
            input: this.messageInput,
            reply: this.helperType === 'reply' ? this.replyElements?.container : undefined
          });
        }

        left = true;
        dictationTurn = this.getDictationTurn();
        this.sendingMessage = undefined;
        if(clearDraft && !ephemeral) this.expectOwnDraftClears(textMessages);

        this.forgetWebPage();
        this.clearInput(false);
        if(!this.suggestedPost) {
          this.clearHelper();
        }
        this.setMessageInputExpanded(false, true);
        this.updateSendBtn();
      }
    });

    if(!result || !result.messageCount || !left || !middleware()) {
      return;
    }

    if(!ephemeral && !PEER_EXCEPTIONS.has(chat.type)) {
      this.managers.appMessagesManager.readAllHistory({...getChatTarget(chat), force: true});
    }

    this.suppressDraftSyncForUnsupportedRichMessage = false;
    this.pushRecentEmoji(totalEntities);
    if(sendingParams.suggestedPost && this.suggestedPost === sendingParams.suggestedPost) {
      this.clearHelper();
    }

    this.updateSendBtn();
    this.onMessageSent2?.(this.isDictationNewerThan(dictationTurn));
  }

  /**
   * A send from the composer asks the server to clear the draft (`clearDraft`) `clears` times - the field's text, a
   * sticker, a GIF or an inline result: the clears come back after the field moved on to the next message, a dictation's
   * started since among them, and are this send's, not that message's to take (`takeOwnDraftUpdate`)
   */
  public expectOwnDraftClears(clears: number) {
    if(!clears || hasNoDraft(this.chat)) return;
    this.ownSends.push({clears, until: Date.now() + OWN_DRAFT_CLEAR_TIMEOUT, saveRevision: this.draftSaveRevision});
  }

  private forgetOwnSend(ownSend: OwnSend) {
    indexOfAndSplice(this.ownSends, ownSend);
  }

  private takeOwnDraftUpdate(
    peerId: PeerId,
    threadId: number | undefined,
    monoforumThreadId: PeerId | undefined,
    hasDraft: boolean,
    force?: boolean
  ) {
    const {chat} = this;
    const now = Date.now();
    this.ownSends = this.ownSends.filter(({until}) => until > now);
    if(
      !this.ownSends.length ||
      chat.peerId !== peerId ||
      chat.threadId !== threadId ||
      (chat.monoforumThreadId !== monoforumThreadId && !(chat.isMonoforum && !chat.monoforumThreadId))
    ) {
      return false;
    }

    if(hasDraft) {
      return !force;
    }

    if(!force) {
      return true;
    }

    const ownSend = this.ownSends.find(({clears}) => clears);
    if(!ownSend) {
      return false;
    }

    if(!--ownSend.clears) {
      this.forgetOwnSend(ownSend);
    }

    if(ownSend.saveRevision === this.draftSaveRevision && !this.getCurrentInputAsDraft()) {
      this.appliedInputDraft = {value: undefined};
    }
    return true;
  }

  private async saveEditedMessage() {
    const {editMsgId, chat} = this;
    if(!editMsgId) return;
    const {peerId} = chat;
    const middleware = this.getMiddleware();
    const contentIsCurrent = captureInputContent(this.messageInputField.input, this.messageInputEditor);
    const inputGeneration = this.inputValueGeneration;
    const isCurrent = () => middleware() && this.editMsgId === editMsgId &&
      this.inputValueGeneration === inputGeneration && contentIsCurrent(this.messageInputEditor);
    if(!(await this.checkWelcomeMessagesLimit()) || !isCurrent()) {
      return;
    }

    const {noWebPage} = this;
    const {value, entities} = getRichValueWithCaret(this.messageInputField.input, true, false);
    const message = this.editMessage;
    if(!message) return;
    const canUseRichMessage = canEditIntoRichMessage(message);
    const editorHasContent = !this.messageInputEditor.isEmpty();
    if(showMediaUploadingError(this.messageInputEditor)) {
      return;
    }
    if(editorHasContent) await this.messageInputEditor.resolveAutoCodeLanguages();
    if(!isCurrent()) return;
    const legacyValue = editorHasContent ?
      this.messageInputEditor.getLegacyValueIfLossless() :
      undefined;
    let editValue = value;
    let editEntities = entities;
    if(legacyValue) {
      editValue = legacyValue.value;
      editEntities = legacyValue.entities;
    } else if(editorHasContent && !canUseRichMessage) {
      toastNew({langPackKey: 'RichMessage.Error.MediaUnsupported'});
      return;
    }
    const richMessage = editorHasContent && canUseRichMessage && !legacyValue ?
      this.messageInputEditor.getRichMessage() :
      undefined;
    if(richMessage) {
      try {
        const validation = await this.managers.appMessagesManager.validateRichMessage(richMessage.input);
        if(showRichMessageValidationError(validation)) return;
      } catch{
        toastNew({langPackKey: 'RichMessage.Error.ResourcesUnavailable'});
        return;
      }
    }
    if(!isCurrent()) return;
    if(!richMessage && (editValue.trim() || message.media)) {
      // * as tdesktop: a text over the limit (a caption's, under media) is not sent but cut by the user, who is told by
      // * how much - the server would only refuse it. What is counted is the text as it goes (editMessage parses its
      // * markdown and trims it), by characters rather than UTF-16 units: an edit the server takes is never held back
      const maxLength = !canUseRichMessage ?
        await this.managers.apiManager.getLimit('caption') :
        (await this.managers.apiManager.getConfig()).message_length_max;
      if(!isCurrent()) return;
      const [sentText] = parseMarkdown(editValue, editEntities?.map((entity) => ({...entity})));
      const excess = [...sentText].length - maxLength;
      if(excess > 0) {
        toastNew({langPackKey: 'EditLimitReached', langPackArguments: [excess]});
        return;
      }
    }

    if(richMessage || editValue.trim() || message.media) {
      try {
        await this.managers.appMessagesManager.editMessage(
          message,
          editValue,
          {
            entities: editEntities,
            richMessage,
            noWebPage: richMessage ? true : noWebPage,
            webPage: richMessage || this.getWebPagePromise ? undefined : this.willSendWebPage || undefined,
            webPageOptions: richMessage ? undefined : this.webPageOptions,
            invertMedia: richMessage ? undefined :
              this.willSendWebPage ? this.invertMedia : this.editMessage?.pFlags?.invert_media
          }
        );
      } catch{
        if(isCurrent()) toastNew({langPackKey: 'Error.AnError'});
        return;
      }

      if(isCurrent()) this.onMessageSent();
    } else {
      showDeleteMessagesPopup(peerId, [editMsgId], chat.type);
      return;
    }
  }

  public async sendMessageWithDocument({
    document,
    force = false,
    clearDraft = false,
    silent = false,
    target,
    ignoreNoPremium,
    dictationTurn
  }: {
    document: MyDocument | DocId,
    force?: boolean,
    clearDraft?: boolean,
    silent?: boolean,
    target?: HTMLElement,
    ignoreNoPremium?: boolean,
    dictationTurn?: number
  }) {
    if(!this.handOffForQuickSend(dictationTurn)) return false;
    // * read after the hand-off, which ends the running dictation and so moves the turn on: the send's own stop is not
    // * a dictation started since
    dictationTurn ??= this.getDictationTurn();
    if(!this.verifyEphemeralCommand() || !(await this.checkWelcomeMessagesLimit())) {
      return false;
    }

    const isSameTarget = this.captureSendTarget();
    const pinnedEphemeralSendingParams = this.getEphemeralSendingSnapshot();
    document = await this.managers.appDocsManager.getDoc(document);
    if(!document || !isSameTarget()) {
      // * a time chosen for this one is not the next message's
      this.resetSendingFlags();
      return false;
    }

    const sendingParams = {
      ...this.chat.getMessageSendingParams(),
      ...pinnedEphemeralSendingParams
    };
    // * the time and the silence are this send's alone, one that is refused below too
    this.resetSendingFlags();
    const isEphemeral = !!sendingParams.ephemeral;
    const flag = document.type === 'sticker' ? 'send_stickers' : (document.type === 'gif' ? 'send_gifs' : 'send_media');
    if(!isEphemeral && this.chat.peerId.isAnyChat() && !(await this.chat.canSend(flag))) {
      toastNew({langPackKey: POSTING_NOT_ALLOWED_MAP[flag]!});
      return false;
    }

    if(this.chat.type === ChatType.Scheduled && !force) {
      if(isEphemeral) {
        toastNew({langPackKey: 'Ephemeral.CantSchedule'});
        return false;
      }

      // * opened after the checks' awaits: a dictation started meanwhile is not stopped by it, nor by the retry
      this.scheduleSending(
        () => this.sendMessageWithDocument({document, force: true, clearDraft, target, dictationTurn}),
        undefined,
        undefined,
        dictationTurn,
        {initSilent: silent}
      );
      return false;
    }

    if(document.sticker && getStickerEffectThumb(document) && !rootScope.premium && !ignoreNoPremium) {
      hotReloadGuard.showPremiumPopup({feature: 'premium_stickers'});
      return false;
    }

    if(!isEphemeral && await this.showSlowModeTooltipIfNeeded({
      peerId: this.chat.peerId,
      managers: this.managers,
      element: target,
      container: this.btnSendContainer.parentElement,
      scheduled: !!sendingParams.scheduleDate
    })) {
      return false;
    }

    if(!(await this.isSendingConfirmed())) {
      return false;
    }

    if(!isEphemeral) {
      const preparedPaymentResult = await this.paidMessageInterceptor.prepareStarsForPayment(1);
      if(preparedPaymentResult === PAYMENT_REJECTED) return;

      sendingParams.confirmedPaymentResult = preparedPaymentResult;
    }

    if(target && !isEphemeral && !sendingParams.scheduleDate) {
      this.chat.bubbles?.sendFlights?.captureDocument({target, document});
    }

    // * a dictation started since the send began owns the draft now: neither the server's draft nor the field is cleared
    // * under its words (the same turn as `finishForSend` checks)
    const left = !isSameTarget();
    if(clearDraft && (left || this.isDictationNewerThan(dictationTurn))) clearDraft = false;
    const clearsDraft = clearDraft && !isEphemeral;
    if(clearsDraft) this.expectOwnDraftClears(1);
    sendingParams.silent = silent || sendingParams.silent;
    if(target?.dataset.localStickerCategory) sendingParams.updateStickersetOrder = false;
    this.managers.appMessagesManager.sendFile({
      ...sendingParams,
      file: document,
      isMedia: true,
      clearDraft: clearDraft && !this.keepsChatDraft
    });
    if(!left) {
      const keepHelper = !!this.forwarding || (!clearDraft && !!this.willSendWebPage && (!this.helperType || this.helperType === 'reply'));
      if(keepHelper && !this.isDictationNewerThan(dictationTurn)) {
        if(this.replyToMsgId && this.replyToMsgId === sendingParams.replyToMsgId) this.dropReply();
        if(this.forwarding) void this.finishForwarding(sendingParams);
      }

      // The field must not take back a draft the worker has yet to clear.
      this.onMessageSent(clearDraft, !keepHelper && (clearDraft || !this.editMsgId), isEphemeral, dictationTurn, !clearsDraft);
    }

    if(document.type === 'sticker') {
      this.managers.appStickersManager.saveRecentSticker(document.id);
    } else if(document.type === 'gif') {
      this.managers.appGifsManager.addRecentGif(document.id);
    }

    return true;
  }

  // Desktop finishes a forward after submitting a sticker, but waits for the music request to settle.
  public async finishForwarding(sendingParams: MessageSendingParams, after?: Promise<unknown>) {
    const {forwarding} = this;
    if(!forwarding || sendingParams.ephemeral || sendingParams.replyToStoryId) return;

    const middleware = this.getMiddleware();
    const isSameTarget = this.captureSendTarget();
    const current = () => middleware() && isSameTarget() && this.forwarding === forwarding && this.helperType === 'forward' && !this.sendingMessage;
    if(after) await after.catch(noop);
    if(!current()) return;

    await ChatInput.sendMessageWithForward({
      sendingParams: {...sendingParams},
      chatType: this.chat.type,
      forwarding,
      forwardParams: this.getForwardParams(),
      slowModeParams: this.getDefaultParamsForSlowModeTooltip(),
      paidMessageInterceptor: this.paidMessageInterceptor,
      onSending: () => {
        if(!current()) return false;
        this.clearHelper(undefined, !!this.willSendWebPage);
        this.updateSendBtn();
      }
    });
  }

  private getForwardParams() {
    return {
      ...this.getForwardDrops(),
      videoTimestamp: this.forwardingVideoTimestamp,
      withMyScore: this.forwardingWithMyScore || undefined
    } as const;
  }

  private canToggleHideAuthor() {
    const {forwardElements} = this;
    if(!forwardElements) return false;
    const hideCaptionCheckboxField = forwardElements.hideCaption.checkboxField!;
    return !hideCaptionCheckboxField.checked ||
      findUpTag(hideCaptionCheckboxField.label, 'FORM').classList.contains('hide');
  }

  private isDroppingCaptions() {
    return !this.canToggleHideAuthor();
  }

  private getForwardDrops(): ForwardDrops {
    return {
      dropAuthor: !this.forwardingKeepsAuthor && !!this.forwardElements?.hideSender.checkboxField!.checked,
      dropCaptions: !this.forwardingKeepsAuthor && this.isDroppingCaptions()
    };
  }

  public initMessageEditing(mid: number, discardEdit?: boolean, editDraft?: MyDraftMessage) {
    const message = this.chat.getMessage(mid) as Message.message;
    if(!message) return;
    if(!discardEdit && this.asksToDiscardEdit(() => this.initMessageEditing(mid, true))) return;
    this.stopAiSendStyle?.();
    this.chat.themeChooser?.close();
    const peerId = this.chat.peerId;
    const threadId = this.chat.threadId;
    let input: LocalTextWithEntities | undefined = editDraft ?
      draftTextWithEntities(editDraft) :
      {text: message.message, entities: message.totalEntities || []};
    let richMessage = message.rich_message;
    const f = async() => {
      const middleware = this.getMiddleware();
      const generation = ++this.messageEditingGeneration;
      const inputGeneration = this.inputValueGeneration;
      const contentIsCurrent = captureInputContent(this.messageInput, this.messageInputEditor);
      const isCurrent = () => middleware() && generation === this.messageEditingGeneration &&
        this.chat.peerId === peerId && this.chat.threadId === threadId &&
        inputGeneration === this.inputValueGeneration && contentIsCurrent(this.messageInputEditor);
      if(!isCurrent()) return;
      try {
        if(richMessage?.pFlags.part) {
          const fullRichMessage = await this.managers.appMessagesManager.getRichMessage(message.peerId ?? peerId, message.mid ?? mid);
          if(!isCurrent()) return;
          if(!fullRichMessage) throw new Error('RICH_MESSAGE_EMPTY');
          richMessage = fullRichMessage;
        }
        if(richMessage && !canSafelyEditRichMessage(richMessage)) {
          toastNew({langPackKey: 'RichMessage.Error.UnsupportedContent'});
          return;
        }
        const previewMessage = richMessage ? {...message, rich_message: richMessage} : message;
        const replyFragment = await wrapMessageForReply({message: previewMessage, usingMids: [message.mid ?? mid]});
        if(!isCurrent()) return;
        const needsInputUnlock = !this.messageInput.isContentEditable || !!this.restoreInputLock;
        const placeholderParams = needsInputUnlock ? await this.getPlaceholderParams(true) : undefined;
        if(!isCurrent()) return;

        // Prepare all asynchronous data before unlocking or replacing the input.
        // A newer edit, cancellation, chat change or teardown invalidates this run.
        if(richMessage) message.rich_message = richMessage;
        // * the save that waits for a pause in the typing would come during the edit, and save nothing
        if(this.isFieldDraft()) {
          // * an edit that comes back finds the field empty: the chat's draft has not been put there
          if(!editDraft) this.saveDraft();
        } else if(!this.editMsgId) this.fieldBeforeEdit = this.getCurrentInputAsDraft();
        this.setTopInfo({
          type: 'edit',
          callerFunc: f,
          title: i18n('AccDescrEditing'),
          subtitle: replyFragment,
          input,
          editDraft,
          richMessage: editDraft ? editDraft.rich_message : richMessage,
          message
        });
        let restoreInputLock: (() => void) | undefined;
        if(placeholderParams && !this.messageInput.isContentEditable) {
          const wasEditable = this.messageInput.isContentEditable;
          this.setMessageInputEditable(true);
          const prevPlaceholder = this.updateMessageInputPlaceholder(placeholderParams);
          restoreInputLock = () => {
            this.setMessageInputEditable(wasEditable);
            if(prevPlaceholder?.oldKey) {
              this.updateMessageInputPlaceholder({key: prevPlaceholder.oldKey, args: prevPlaceholder.oldArgs});
            }
          };
        }
        this.dictation?.cancel();
        this.editMsgId = mid;
        this.editMessage = message;
        editDraft = undefined;
        this.updateKeyboardPlaceholder();
        input = undefined;
        richMessage = undefined;
        if(this.isFieldReplaced) void this.center(true).then(() => {
          // * the field could not take the focus while a button stood in its place
          if(this.editMsgId === mid) placeCaretAtEnd(this.messageInput);
        });
        this.restoreInputLock = restoreInputLock;
      } catch{
        if(isCurrent()) toastNew({langPackKey: 'Error.AnError'});
      }
    };
    return f();
  }

  public async initMessageMediaEditing(mid: number, discardEdit?: boolean) {
    if(!this.chat.getMessage(mid)) {
      return;
    }

    if(!discardEdit && this.asksToDiscardEdit(() => this.initMessageMediaEditing(mid, true))) {
      return;
    }

    await this.initMessageEditing(mid, true);

    if(this.editMsgId !== mid) {
      return;
    }

    await this.editMediaWithEditor({
      onAbort: () => {
        if(this.editMsgId === mid) {
          this.onHelperCancel(undefined, true);
        }
      }
    });
  }

  public initSuggestPostChange(mid: number) {
    const message = this.chat.getMessage(mid) as Message.message;
    if(!message) return;

    const monoforumThreadId = message.saved_peer_id && getPeerId(message.saved_peer_id);
    if(!monoforumThreadId) return;

    const input: LocalTextWithEntities = {text: message.message, entities: message.totalEntities || []};

    const price = message.suggested_post?.price;
    const payload: SuggestedPostPayload = {
      stars: price?._ === 'starsAmount' ? +price.amount : undefined,
      tonPrice: price?._ === 'starsTonAmount' ? price : undefined,
      timestamp: message.suggested_post?.schedule_date && message.suggested_post.schedule_date > getServerTime() ?
        message.suggested_post.schedule_date :
        undefined,
      changeMid: message.mid,
      hasMedia: !!(message.media && makeMessageMediaInputForSuggestedPost(message.media)),
      // * a subscriber's thread is the chat itself, and so is its draft
      monoforumThreadId: this.chat.canManageDirectMessages ? monoforumThreadId : undefined
    };

    this.setTopInfo({
      type: 'suggested',
      callerFunc: () => {},
      title: i18n('SuggestedPosts.SuggestChanges'),
      subtitle: this.createSuggestedPostSubtitle(payload),
      input,
      message
    });

    this.suggestedPost = payload;

    const isSuggestingUneditablePostChange = !!(message.media?._ === 'messageMediaDocument' && message.media.document?._ === 'document' && message.media.document.sticker);
    this.inputState.set({isSuggestingUneditablePostChange});
    if(isSuggestingUneditablePostChange) {
      this.openSuggestPostPopup(payload);
    }
  }

  public initMessagesForward(
    fromPeerIdsMids: {[fromPeerId: PeerId]: number[]},
    videoTimestamp?: number,
    withMyScore?: boolean,
    drops?: ForwardDrops
  ) {
    this.chat.themeChooser?.close();
    let areDropsSet = false;
    const f = async() => {
      const forwardingBefore = this.forwarding;
      const messages = await getMessagesByPeers(this.managers, fromPeerIdsMids);
      const fromPeerIds = Object.keys(messages).map((fromPeerId) => fromPeerId.toPeerId());
      if(!fromPeerIds.length) {
        return;
      }

      const smth: Set<string> = new Set();
      const existing: typeof fromPeerIdsMids = {};
      let length = 0, messagesWithCaptionsLength = 0;
      let keepsAuthor = false;

      fromPeerIds.forEach((fromPeerId) => {
        existing[fromPeerId] = messages[fromPeerId].map((message) => message.mid!);
        messages[fromPeerId].forEach((message) => {
          const fwdFromName = message.fwd_from && getFwdFromName(message.fwd_from);
          if(fwdFromName && !message.fromId && !message.fwdFromId) {
            smth.add('N' + fwdFromName);
          } else {
            smth.add('P' + message.fromId);
          }

          keepsAuthor ||= forwardKeepsAuthor(message, rootScope.premium);

          if(
            message.media &&
            !(['messageMediaWebPage'] as MessageMedia['_'][]).includes(message.media._) &&
            message.message
          ) {
            ++messagesWithCaptionsLength;
          }
        });

        length += messages[fromPeerId].length;
      });

      const onlyFirstName = smth.size > 2;
      const peerTitles = [...smth].map((smth) => {
        const type = smth[0];
        smth = smth.slice(1);
        if(type === 'P') {
          const peerId = smth.toPeerId();
          return peerId === rootScope.myId ? i18n('Chat.Accessory.Forward.You') : new PeerTitle({peerId, dialog: false, onlyFirstName}).element;
        } else {
          return onlyFirstName ? smth.split(' ')[0] : smth;
        }
      });

      const {forwardElements} = this;
      // * here, not when the chat opens: a cached chat's opening ends after this and would show the hidden names again.
      // * Once: this runs again as a link's preview goes, by when the options are the user's
      if(!areDropsSet) {
        areDropsSet = true;
        this.forwardWasDroppingAuthor = !!drops?.dropAuthor;
        (drops?.dropAuthor ? forwardElements.hideSender : forwardElements.showSender).checkboxField!.setValueSilently(true);
        (drops?.dropCaptions ? forwardElements.hideCaption : forwardElements.showCaption).checkboxField!.setValueSilently(true);
      }

      this.forwardingKeepsAuthor = keepsAuthor;
      const authorForm = findUpTag(forwardElements.showSender.checkboxField!.label, 'FORM');
      const captionForm = findUpTag(forwardElements.showCaption.checkboxField!.label, 'FORM');
      authorForm.classList.toggle('hide', keepsAuthor);
      captionForm.classList.toggle('hide', keepsAuthor || !messagesWithCaptionsLength);
      const hideCaption = forwardElements.hideCaption.checkboxField!.checked;
      if(keepsAuthor) {
        forwardElements.showSender.checkboxField!.setValueSilently(true);
        forwardElements.showCaption.checkboxField!.setValueSilently(true);
      } else if(messagesWithCaptionsLength && hideCaption) {
        forwardElements.hideSender.checkboxField!.setValueSilently(true);
      } else if(this.forwardWasDroppingAuthor !== undefined) {
        (this.forwardWasDroppingAuthor ? forwardElements.hideSender : forwardElements.showSender).checkboxField!.setValueSilently(true);
      }

      const senderTitles = peerTitles.length < 3 ?
        join(peerTitles, false) :
        [peerTitles[0], ' ', i18n('AndOther', [peerTitles.length - 1])];

      let firstMessage: Message.message | undefined, usingFullGrouped = false;
      if(fromPeerIds.length === 1) {
        const fromPeerId = fromPeerIds[0];
        const mids = existing[fromPeerId];
        firstMessage = messages[fromPeerId][0];

        usingFullGrouped = !!firstMessage.grouped_id;
        if(usingFullGrouped) {
          const groupedMids = await this.managers.appMessagesManager.getMidsByMessage(firstMessage);
          if(groupedMids.length !== length || groupedMids.find((mid) => mid === undefined || !mids.includes(mid))) {
            usingFullGrouped = false;
          }
        }
      }

      let preview: ChildNode[] | undefined, mediaOnly: ChildNode[] | undefined;
      if((usingFullGrouped || length === 1) && firstMessage) {
        const mids = existing[fromPeerIds[0]];
        const reply = await wrapMessageForReply({message: firstMessage, usingMids: mids, managers: this.managers});
        preview = Array.from(reply.childNodes);
        if(length === 1 && messagesWithCaptionsLength && !keepsAuthor) {
          // A grouped preview would take its caption back from the album even with empty text.
          const media = await wrapMessageForReply({
            message: {...firstMessage, grouped_id: undefined},
            text: '',
            managers: this.managers
          });
          mediaOnly = Array.from(media.childNodes);
        }
      }

      // sent, cancelled or changed by another deletion meanwhile
      if(this.forwarding !== forwardingBefore) {
        return;
      }

      const title = new I18n.IntlElement();
      const subtitle = document.createElement('span');
      const updatePreview = () => {
        const {dropAuthor, dropCaptions} = this.getForwardDrops();
        title.update({key: dropAuthor ? 'Chat.Accessory.Hidden' : 'Chat.Accessory.Forward', args: [length]});
        if(dropAuthor && length > 1) {
          subtitle.replaceChildren(i18n('ForwardedMessageCount', [length]));
        } else if(preview) {
          const prefix = dropAuthor ? [] : [...senderTitles, ': '];
          const message = dropCaptions && mediaOnly ? mediaOnly : preview;
          subtitle.replaceChildren(...prefix, ...message);
        } else {
          subtitle.replaceChildren(i18n('Chat.Accessory.Forward.From'), ': ', ...senderTitles);
        }
      };
      updatePreview();

      const newReply = this.setTopInfo({
        type: 'forward',
        callerFunc: f,
        title: title.element,
        subtitle
      });
      this.updateForwardPreview = updatePreview;

      forwardElements.modifyArgs.forEach((b, idx) => {
        const text = b.textElement!;
        const intl: I18n.IntlElement = I18n.weakMap.get(text) as any;
        intl.args = [idx < 2 ? peerTitles.length : messagesWithCaptionsLength];
        intl.update();
      });

      this.setCurrentHover(this.forwardHover, newReply);
      this.forwarding = existing;
      this.forwardingVideoTimestamp = videoTimestamp;
      this.forwardingWithMyScore = withMyScore;
    };

    f();
  }

  public getChatInputReplyToFromMessage(message: MyMessage, quote?: MessageSendingParams['replyToQuote']) {
    const result: ChatInputReplyTo = {
      replyToMsgId: message?.mid
    };

    if(quote) result.replyToQuote = quote;
    // * the basic group's messages above its supergroup's: their ids are another chat's
    if(message?.peerId !== undefined && message.peerId !== this.chat.peerId) result.replyToPeerId = message.peerId;
    if(
      message?._ === 'message' &&
      message?.saved_peer_id &&
      this.chat.isMonoforum &&
      this.chat.canManageDirectMessages
    ) {
      result.replyToMonoforumPeerId = getPeerId(message.saved_peer_id);
    }

    return result;
  }

  public async initMessageReply(replyTo: ChatInputReplyTo, automatic?: boolean) {
    if(!automatic) this.chat.themeChooser?.close();
    if(deepEqual(this.getReplyTo(), replyTo)) {
      return;
    }

    const {replyToMsgId, replyToQuote, replyToPollOption} = replyTo;
    if(!replyToMsgId) {
      return;
    }

    const replyToPeerId = replyTo.replyToPeerId ?? this.chat.peerId;
    let message = await (
      replyToPeerId ?
        this.managers.appMessagesManager.getMessageByPeer(replyToPeerId, replyToMsgId) :
        this.chat.getMessage(replyToMsgId)
    );
    if(isEphemeralMessage(message) && message.pFlags.out) {
      return;
    }

    if(!automatic && this.editMsgId) {
      this.replyAfterEdit = replyTo;
      return;
    }

    this.replyIsEphemeral = isEphemeralMessage(message);

    this.setSavedReplyToPollOption(replyToMsgId, replyToPollOption, message);

    let title: HTMLElement;
    const f = (edited?: MyMessage) => {
      if(edited) {
        const hadMessage = !!message;
        // Closing a link preview calls f() again with the message kept here.
        message = edited;
        if(this.willSendWebPage) return;
        if(hadMessage) {
          const preview = this.replyElements.preview;
          // A thumbnail can still be loading from the previous fill.
          return preview.fillPromise = preview.fillPromise.then(() => {
            if(message !== edited || this.helperFunc !== f || this.replyElements.preview !== preview) return;
            return preview.fill({title, message, animationGroup: this.chat.animationGroup, textColor: 'secondary-text-color'});
          });
        }
      }

      if(!message) {
        title = i18n('Loading');

        this.managers.appMessagesManager.reloadMessage(replyToPeerId, replyToMsgId).then((_message) => {
          if(message || !deepEqual(this.getReplyTo(), replyTo)) {
            return;
          }

          message = _message;

          if(!message) {
            this.dropReply();
          } else {
            if(isEphemeralMessage(message) && message.pFlags.out) {
              this.dropReply();
              return;
            }
            this.replyIsEphemeral = isEphemeralMessage(message);
            this.setSavedReplyToPollOption(replyToMsgId, replyToPollOption, message);

            f();
          }
        });
      } else if(replyToPollOption && this.savedReplyToPollOption) {
        title = i18n('Chat.Poll.ReplyToOption');
      } else {
        const peerId = message.fromId;
        const fwdFrom = (message as Message.message).fwd_from;
        title = new PeerTitle({
          peerId: message.fromId,
          dialog: false,
          fromName: !peerId && fwdFrom ? getFwdFromName(fwdFrom) : undefined
        }).element;

        title = i18n(replyToQuote ? 'ReplyToQuote' : 'ReplyTo', [title]);
      }

      let quote: LocalTextWithOptionalEntities | undefined;

      if(replyToPollOption && this.savedReplyToPollOption) {
        quote = this.savedReplyToPollOption.text;
      } else if(message) {
        quote = replyToQuote;
      }

      const newReply = this.setTopInfo({
        type: 'reply',
        callerFunc: f,
        title,
        message,
        setColorPeerId: message?.fromId,
        quote
      });
      if(this.replyIsEphemeral && newReply) {
        newReply.classList.add('is-ephemeral-reply');
        newReply.querySelector('.reply-title')?.prepend(
          Icon('eyecross', 'reply-title-ephemeral-icon')
        );
      }
      this.setReplyTo(replyTo);
      this.replyIsAutomatic = automatic;

      this.replyElements.replyInAnother.element!.classList.toggle('hide', !this.chat.bubbles.canForward(message as Message.message));
      this.replyElements.doNotReply.element!.classList.toggle('hide', !!replyToQuote);
      this.replyElements.doNotQuote.element!.classList.toggle('hide', !replyToQuote);
      // * none while a link's preview is shown over the reply: its own menu stays
      if(newReply) this.setCurrentHover(this.replyHover, newReply);
    };
    f();
  }

  private async setSavedReplyToPollOption(msgId?: number, option?: Uint8Array, message?: Message) {
    if(!msgId || !option || message?._ !== 'message' || message?.media?._ !== 'messageMediaPoll') {
      this.savedReplyToPollOption = undefined;
      return;
    }

    const pollOption = message.media.poll.answers.find(answer => answer._ === 'pollAnswer' && compareUint8Arrays(option, answer.option));

    if(!pollOption) {
      this.savedReplyToPollOption = undefined;
      return;
    }

    this.savedReplyToPollOption = {msgId, option, text: pollOption.text};
  }

  private setCurrentHover(dropdownHover?: DropdownHover, newReply?: HTMLElement) {
    if(this.currentHover) {
      this.currentHover.toggle(false);
    }

    this.hoverListenerSetter.removeAll();
    this.currentHover = dropdownHover;
    if(dropdownHover && newReply) {
      dropdownHover.attachButtonListener(newReply, this.listenerSetter);
    }
  }

  private createReplyLineHover(menu: HTMLElement) {
    const hover = new DropdownHover({element: menu});

    hover.addEventListener('open', () => {
      if(!menu.parentElement) {
        getOverlayRoot().append(menu);
      }
      this.positionReplyLineMenu(menu);
    });

    hover.addEventListener('closed', () => {
      menu.remove();
    });

    return hover;
  }

  private positionReplyLineMenu(menu: HTMLElement) {
    const trigger = this.replyElements.content?.querySelector('.reply') as HTMLElement || this.replyElements.iconBtn;
    if(!trigger) return;
    positionMenuTrigger(trigger, menu, 'top-right', {top: 8, bottom: 8, left: 8, right: 8});
  }

  private openReplyLineMenuTouch(menu: HTMLElement) {
    if(!menu.parentElement) {
      getOverlayRoot().append(menu);
    }
    this.positionReplyLineMenu(menu);
    contextMenuController.openBtnMenu(menu, () => {
      setTimeout(() => {
        if(!menu.classList.contains('active')) menu.remove();
      }, 300);
    });
  }

  public setReplyTo(replyTo?: ChatInputReplyTo) {
    const {replyToMsgId, replyToQuote, replyToPollOption, replyToPeerId, replyToStoryId, replyToMonoforumPeerId} = replyTo || {};
    this.replyToMsgId = replyToMsgId;
    this.replyToStoryId = replyToStoryId;
    this.replyToQuote = replyToQuote;
    this.replyToPollOption = replyToPollOption;
    this.replyToPeerId = replyToPeerId;
    this.replyToMonoforumPeerId = replyToMonoforumPeerId;
    if(!replyToMsgId) {
      this.replyIsEphemeral = false;
    }
    this.updateEphemeralComposer();
    this.updateKeyboardPlaceholder();
    this.center(true);
  }

  /**
   * The reply went with something else than the text, or its message is gone: the text stays, and with it the preview of
   * its link shown over the reply
   */
  public dropReply() {
    if(!this.willSendWebPage) {
      this.clearHelper();
      return;
    }

    this.setReplyTo();
    this.helperType = this.helperFunc = undefined;
    this.inputState.set({isReplying: false});
    this.saveDraftDebounced();
  }

  public clearHelper(type?: ChatInputHelperType, willHaveHelper?: boolean) {
    if(type !== 'edit' || !willHaveHelper) ++this.messageEditingGeneration;
    // * the same text gets other suggestions in an edit
    if(type === 'edit' || this.helperType === 'edit') this.previousQuery = undefined;
    // the field takes its plain schema back before it is cleared and the draft is restored: a
    // restore begun in the editor that is about to be replaced would be dropped as stale
    this.richMessageInput?.requireRich(false);
    let replyAfterEdit: ChatInputReplyTo | undefined;
    if(this.helperType === 'edit' && type !== 'edit') {
      const {fieldBeforeEdit} = this;
      // * another helper put in the edit's place takes the reply's too
      if(!type && !this.isFieldOfAnotherChat()) replyAfterEdit = this.replyAfterEdit;
      this.fieldBeforeEdit = this.replyAfterEdit = undefined;
      if(this.isFieldOfAnotherChat()) {
        // * the edit's chat is being left (`Chat.onChangePeer`) and is still on screen: the next one's draft waits for its
        // * own opening, and the field left empty is not saved over this one's draft if it is come back to
        this.clearInput(false, false);
        this.fieldRefill = this.captureFieldRefill();
      } else {
        if(!hasNoDraft(this.chat)) editDrafts.delete(getChatTargetKey(this.chat));
        this.clearInput();
        if(fieldBeforeEdit) void this.setDraft(replyAfterEdit ? {...fieldBeforeEdit, reply_to: undefined} : fieldBeforeEdit, false, true);
      }
    }

    // * the text stays under a reply or a forward, and so does the choice to send it without its link's preview
    const keepsRemovedPreview = this.noWebPage && this.helperType !== 'edit' && (type === 'reply' || type === 'forward');
    if((type || this.helperType === 'edit') && !keepsRemovedPreview) {
      this.forgetWebPage();
    }

    if(type !== 'reply') {
      // * the story answered is the viewer's to change, no helper: neither a sent reply nor a link taken out drops it
      this.setReplyTo(this.replyToStoryId ? {replyToStoryId: this.replyToStoryId} : undefined);
      this.forwarding = undefined;
      this.forwardingVideoTimestamp = undefined;
      this.forwardingWithMyScore = undefined;
      this.forwardingKeepsAuthor = false;
    }

    if(type !== 'suggested') {
      this.suggestedPost = undefined;
      this.btnSuggestPost.classList.toggle('hide', !this.canShowSuggestPostButton(false))
      this.inputState.set({isSuggestingUneditablePostChange: false});
    }

    this.inputState.set({
      isEditing: false,
      isReplacingMedia: false,
      isSuggesting: false
    });

    const wasEditing = !!this.editMsgId;
    this.editMsgId = this.editMessage = undefined;
    this.helperType = this.helperFunc = undefined;
    this.updateForwardPreview = undefined;
    this.updateKeyboardPlaceholder();
    if(wasEditing) void this.center(true);
    // A link preview still shown over the completed forward keeps its own menu.
    if(!willHaveHelper || !this.willSendWebPage) this.setCurrentHover();
    this.saveDraftDebounced();

    if(this.restoreInputLock) {
      this.restoreInputLock();
      this.restoreInputLock = undefined;
    }

    if(
      this.chat.container &&
      this.chat.container.classList.contains('is-helper-active') &&
      !willHaveHelper
    ) {
      appNavigationController.removeByType('input-helper');
      if(Modes.a11y && this.replyElements.cancelBtn.matches(':focus') && this.chat.peerId && !this.isSendHeldByOpening()) {
        this.focusMessageInput();
      }
      this.chat.container.classList.remove('is-helper-active');
      this.helperVisible = false;
      this.notifyChatInputHeight();
      this.t();
    }

    if(!type) this.inputState.set({isReplying: false});
    // * its message is asked for before the chat's draft is: the draft finds the reply chosen and leaves out its own (`setDraft`)
    if(replyAfterEdit) void this.initMessageReply(replyAfterEdit);
  }

  private t() {
    const className = 'is-toggling-helper';
    SetTransition({
      element: this.chat.container,
      className,
      forwards: true,
      duration: 150,
      onTransitionEnd: () => {
        this.chat.container.classList.remove(className);
      }
    });
  }

  /**
   * `text` after what the field holds — a draft that came from another device while a recording hid the field — with a
   * space between, as Android puts a voice message's transcript into its field (`ChatActivityEnterView.voiceLiveApply`):
   * what is there is never replaced. An empty field just takes it; one that holds only a block without text (a photo,
   * a map, a divider) is not empty, and the text goes on the line after it.
   */
  public appendInputValue(text: string, focus = true) {
    const editor = this.messageInputEditor;
    if(!editor || editor.isEmpty()) return this.setInputValue(text, true, focus);
    editor.focusAtEnd(false, true);
    // * at the very range put there: `replaceSelection` would place the caret of a field never focused anew, into the
    // * table's last cell
    const {from, to} = editor.captureSelection();
    const before = editor.getDocumentText(0, from);
    const inserted = (before && !/\s$/.test(before) ? ' ' : '') + text;
    editor.asUserInput(() => editor.replaceDocumentRange(from, to, inserted, [], {focus: false}));
    if(focus) this.focusMessageInput();
    return true;
  }

  public setInputValue(
    value: Parameters<InputFieldAnimated['setValueSilently']>[0],
    clear = true,
    focus = true,
    draftMessage?: DraftMessage.draftMessage,
    richMessage?: RichMessage
  ) {
    value ||= '';
    this.appliedInputDraft = undefined;

    let richMessageSet = false;
    if(richMessage && this.messageInputEditor) {
      if(!canSafelyEditRichMessage(richMessage)) {
        toastNew({langPackKey: 'RichMessage.Error.UnsupportedContent'});
        return false;
      }
      this.richMessageInput?.prepareForRichMessage();
      richMessageSet = this.messageInputEditor.setRichMessage(richMessage);
      if(!richMessageSet) {
        toastNew({langPackKey: 'RichMessage.Error.UnsupportedContent'});
        return false;
      }
      this.messageInputField.syncFromInput();
    }

    if(!richMessageSet) {
      if(clear) this.clearInput(false, false, value);
      else this.messageInputField.setValueSilently(value);
    }

    if(draftMessage) this.appliedInputDraft = {value: this.getCurrentInputAsDraft()};
    const contentIsCurrent = captureInputContent(this.messageInput, this.messageInputEditor);
    const middleware = this.getMiddleware();
    const generation = ++this.inputValueGeneration;
    fastRaf(() => {
      if(!middleware() || generation !== this.inputValueGeneration || !contentIsCurrent(this.messageInputEditor)) return;
      focus && placeCaretAtEnd(this.messageInput);
      this.processingDraftMessage = draftMessage;
      if(draftMessage) this.setEffect(draftMessage.effect);
      this.onMessageInput();
      this.processingDraftMessage = undefined;
      // Place the caret for the emoji panel after autocomplete runs, or opening a draft can start an inline bot query.
      if(!clear && draftMessage?.message && !richMessageSet && generation !== this.givenBackGeneration) {
        this.messageInputEditor?.focusAtEnd(false);
      }
      if(draftMessage) this.appliedInputDraft = {value: this.getCurrentInputAsDraft()};
      this.messageInput.scrollTop = this.messageInput.scrollHeight;
    });
    return true;
  }

  public setTopInfo({
    type,
    callerFunc,
    title,
    subtitle,
    setColorPeerId,
    input,
    editDraft,
    richMessage,
    message,
    quote
  }: {
    type: ChatInputHelperType,
    callerFunc: NonNullable<ChatInput['helperFunc']>,
    input?: Parameters<InputFieldAnimated['setValueSilently']>[0],
    editDraft?: MyDraftMessage,
    richMessage?: RichMessage,
    message?: any
  } & Pick<Parameters<typeof wrapReply>[0], 'title' | 'subtitle' | 'setColorPeerId' | 'quote'>) {
    // * the preview over an edit goes with the edit, which a reply replaces
    if(this.willSendWebPage && type === 'reply' && this.helperType !== 'edit') {
      // * the reply comes back once the preview is closed: this one, not the one before it
      if(!this.helperType || this.helperType === 'reply') {
        this.helperType = type;
        this.helperFunc = callerFunc;
      }

      return;
    }

    if(type !== 'webpage') {
      this.clearHelper(type, true);
      this.helperType = type;
      this.helperFunc = callerFunc;
    }

    const isEditing = type === 'edit';
    this.inputState.set({
      isEditing,
      isReplacingMedia: shouldUseReplaceMediaIcon(isEditing, message),
      isSuggesting: type === 'suggested'
    });

    this.btnSuggestPost?.classList.toggle('hide', !this.canShowSuggestPostButton(true));

    const replyParent = this.replyElements.content;
    const lastChild = replyParent.lastElementChild;
    const oldReply = lastChild?.previousElementSibling;
    const haveReply = !!oldReply?.classList.contains('reply');

    this.replyElements.iconBtn.replaceWith(this.replyElements.iconBtn = this.createButtonIcon((type === 'webpage' ? 'link' : type) + ' reply-icon', {
      noRipple: true
    }));
    this.replyElements.iconBtn.tabIndex = -1;
    this.replyElements.iconBtn.setAttribute('aria-hidden', 'true');
    const {container} = this.replyElements.preview = wrapReply({
      title,
      subtitle,
      setColorPeerId,
      animationGroup: this.chat.animationGroup,
      message,
      textColor: 'secondary-text-color',
      quote
    });

    setPeerColorToElement({peerId: setColorPeerId ?? NULL_PEER_ID, element: replyParent});

    if(haveReply && oldReply) {
      oldReply.replaceWith(container);
    } else {
      lastChild?.before(container);
    }

    if(!this.chat.container.classList.contains('is-helper-active')) {
      this.chat.container.classList.add('is-helper-active');
      this.helperVisible = true;
      this.notifyChatInputHeight();
      this.t();
    }

    if(!IS_MOBILE) {
      appNavigationController.pushItem(this.inputHelperNavigationItem = {
        type: 'input-helper',
        onPop: () => {
          this.onHelperCancelByUser();
        },
        context: this.chat
      });
    }

    if(input !== undefined || richMessage) {
      if(isEditing) this.richMessageInput?.requireRich(!!richMessage);
      // Caption edits get their media from the original message, which suppresses link previews.
      const previewDraft = !message?.media || message.media._ === 'messageMediaWebPage' ? editDraft : undefined;
      this.setInputValue(input || '', true, !editDraft, previewDraft, richMessage);
    }

    setTimeout(() => {
      this.updateSendBtn();
    }, 0);

    this.inputState.set({isReplying: true});

    return container;
  }

  private canShowSuggestPostButton(hasSuggestedHeader?: boolean) {
    const canSuggest = this.chat.isMonoforum && (!!this.chat.monoforumThreadId || !this.chat.canManageDirectMessages);

    return canSuggest && !hasSuggestedHeader;
  }

  private openAutoDeletePopup() {
    this.stopDictationForHandOff();
    return this.chat.openAutoDeleteMessagesCustomTimePopup();
  }

  public async openSuggestPostPopup(initial?: SuggestedPostPayload) {
    this.stopDictationForHandOff();
    const middleware = this.chat.middlewareHelper.get();
    const {default: showSuggestPostPopup} = await import('./suggestPostPopup');
    if(!middleware()) return;
    showSuggestPostPopup({HotReloadGuard: SolidJSHotReloadGuardProvider, suggestChange: !!initial?.changeMid, initialStars: initial?.stars, initialTonPrice: initial?.tonPrice, initialTimestamp: initial?.timestamp, onFinish: (payload) => {
      if(!middleware()) return;
      const balance = +useStars()() || 0;
      if(!this.chat.canManageDirectMessages && payload.stars && payload.stars > balance) {
        hotReloadGuard.showStarsPopup({spendPurposePeerId: this.chat.peerId});
        return;
      }

      const message = initial?.changeMid ? this.chat.getMessage(initial.changeMid) as Message.message : undefined;

      this.setTopInfo({
        type: 'suggested',
        callerFunc: () => { },
        title: i18n('SuggestedPosts.SuggestAPost'),
        subtitle: this.createSuggestedPostSubtitle(payload),
        message
      });

      this.suggestedPost = {
        ...initial,
        ...payload
      };

      if(this.inputState.store.isSuggestingUneditablePostChange) {
        this.sendMessage();
      }
    }});
  }

  private createSuggestedPostSubtitle(payload: SuggestedPostPayload) {
    const price = payload.stars ? formatStarsAmount(payload.stars) : payload.tonPrice;
    if(!price && !payload.timestamp) {
      return payload.changeMid ?
        i18n('SuggestedPosts.SuggestedAPostTopInfoSubtitle.NoConditionsChange') :
        i18n('SuggestedPosts.SuggestedAPostTopInfoSubtitle.NoConditions')
    }

    const element = document.createElement('div');
    element.classList.add('suggested-post-subtitle');

    if(price) {
      const span = document.createElement('span');
      span.append(wrapStarsAmount(price));
      element.append(span);
    }

    if(payload.timestamp) {
      const span = document.createElement('span');
      span.append(wrapEmojiText('📅'), ' ', formatFullSentTime(payload.timestamp));
      element.append(span);
    }

    return element;
  }

  private async tryGetEditMediaElementFromChat() {
    const editMessage = this.editMessage;
    if(!editMessage) return;

    const groupedId = editMessage.grouped_id;
    const groupedMessages = groupedId ? await this.managers.appMessagesManager.getMessagesByGroupedId(groupedId) : undefined;

    const mainMessage = groupedId ? (groupedMessages && getMainGroupedMessage(groupedMessages)) : editMessage;
    const mainMessageMid = mainMessage?.mid;

    if(!mainMessage) return;
    const bubble = this.chat.bubbles.getBubble(mainMessage.peerId ?? this.chat.peerId, mainMessageMid);
    if(!bubble) return;

    let mediaElement: Element | null | undefined;
    const mediaSelectors = ['.media-video', '.media-container-aspecter .media-photo', '.media-photo']; // Prioritize video over photo, as there might be both (probably the photo is the thumbnail)
    const getMedia = (element: Element) => mediaSelectors.map(selector => element.querySelector(selector)).filter(Boolean)[0];
    if(groupedId) {
      const groupedItem = bubble.querySelector(`.grouped-item[data-mid="${editMessage.mid}"]`);
      mediaElement = groupedItem && getMedia(groupedItem);
    } else {
      mediaElement = getMedia(bubble);
    }

    if(!(mediaElement instanceof HTMLImageElement || mediaElement instanceof HTMLVideoElement)) return;

    const bcr = mediaElement.getBoundingClientRect();
    if(!bcr.width || !bcr.height) return;

    const bubblesBcr = this.chat.bubbles.container.getBoundingClientRect();

    if(bcr.top < bubblesBcr.top || bcr.bottom > bubblesBcr.bottom) return;

    return mediaElement;
  }

  public async editMediaWithEditor({onAbort}: {onAbort?: () => void} = {}): Promise<void> {
    if(!this.editMessage) {
      onAbort?.();
      return;
    }

    const {editMsgId} = this;
    const media = this.editMessage.media;

    const mediaElement = await this.tryGetEditMediaElementFromChat();

    const payload = getOpenMediaPayload(media);
    if(!payload) {
      onAbort?.();
      return;
    }

    const middlewareHelper = this.getMiddleware().create();
    const middleware = middlewareHelper.get();
    const objectURLs = new ObjectURLScope();

    let downloadPromise: DownloadBlob;
    let watched: {
      result: {
        mediaBlob: Blob,
        mediaUrl: string,
        createdMediaElement?: HTMLVideoElement | HTMLImageElement
      },
      waitBeforeCleanup: () => Promise<void>
    };
    try {
      watched = await this.watchDownloadProgress({
        getDownloadPromise: () => (downloadPromise = appDownloadManager.downloadMedia(payload.downloadOptions)),
        getResult: async() => {
          const mediaBlob = await downloadPromise;
          const mediaUrl = objectURLs.create(mediaBlob);
          let createdMediaElement: HTMLVideoElement | HTMLImageElement | undefined;
          try {
            createdMediaElement = !mediaElement ? await payload.createCanvasSource(mediaUrl, middleware) : undefined;
          } catch{}

          return {mediaBlob, mediaUrl, createdMediaElement};
        },
        middleware,
        cancel: () => middlewareHelper.destroy()
      });
    } catch(error) {
      objectURLs.dispose();
      onAbort?.();
      throw error;
    }

    const {result, waitBeforeCleanup} = watched;
    if(!result || !middleware()) {
      objectURLs.dispose();
      onAbort?.();
      return;
    }

    const {mediaBlob, mediaUrl, createdMediaElement} = result;
    const usedMediaElement = mediaElement || createdMediaElement;

    if(!usedMediaElement) {
      objectURLs.dispose();
      onAbort?.();
      return;
    }

    let mediaEditor: typeof import('@components/mediaEditor');
    try {
      mediaEditor = await import('@components/mediaEditor');
    } catch(error) {
      objectURLs.dispose();
      onAbort?.();
      throw error;
    }

    if(!middleware()) {
      objectURLs.dispose();
      onAbort?.();
      return;
    }

    const openEditor = mediaElement ?
      mediaEditor.openMediaEditorFromMedia :
      mediaEditor.openMediaEditorFromMediaNoAnimation;

    waitBeforeCleanup().then(() => {
      middlewareHelper.destroy();
    });

    let finished = false;
    openEditor({
      managers: this.managers,
      mediaSrc: mediaUrl,
      mediaType: payload.mediaType,
      getMediaBlob: () => Promise.resolve(mediaBlob),
      rect: usedMediaElement.getBoundingClientRect(),
      animatedCanvasSize: getSourceSize(usedMediaElement),
      source: usedMediaElement,
      onClose: () => {
        objectURLs.dispose();
        if(!finished) onAbort?.();
      },
      onEditFinish: async(result) => {
        finished = true;
        // deleted while it was being edited: the popup would send it as a new message
        if(this.editMsgId !== editMsgId) {
          result.animatedPreview?.remove();
          result.cancel?.();
          toastNew({langPackKey: 'MessageNotFound'});
          return;
        }

        showNewMediaPopup(this.chat, [
          {
            file: new File([mediaBlob], payload.fileName, {type: mediaBlob.type}),
            editResult: result
          }
        ], 'media');
      },
      canImageResultInGIF: !this.isEditingMediaFromAlbum()
    });
  }

  private async watchDownloadProgress<T>({getDownloadPromise, getResult, middleware, cancel}: WatchDownloadProgressArgs<T>) {
    const minProgress = 0.1;

    let result: T, wasLoading = false, timeout: number | undefined, waitBeforeCleanup: () => Promise<void> = async() => {};

    try {
      const downloadPromise = getDownloadPromise();

      middleware.onDestroy(() => {
        downloadPromise.cancel?.();

        if(!wasLoading) return;
        this.attachMenu.feedProps({
          isLoading: false,
          loadingProgress: undefined,
          onCancel: undefined
        });
      });

      downloadPromise.addNotifyListener((details: {done: number, total: number}) => {
        if(!middleware()) return;

        this.attachMenu.feedProps({
          loadingProgress: Math.max(minProgress, details.done / details.total) || minProgress
        });
      });

      timeout = self.setTimeout(() => {
        wasLoading = true;
        this.attachMenu.feedProps({
          isLoading: true,
          loadingProgress: minProgress,
          onCancel: () => {
            cancel();
          }
        });
      }, 120);

      result = await getResult();
    } finally {
      self.clearTimeout(timeout);

      if(wasLoading) {
        this.attachMenu.feedProps({
          loadingProgress: 1
        });

        await pause(150); // wait for the loading animation to animate to full

        waitBeforeCleanup = () => pause(400);
      }
    }

    return {result, waitBeforeCleanup};
  }

  private isEditingMediaFromAlbum() {
    return !!this.editMessage?.grouped_id;
  }
}

// a method edited here takes effect on the open chats' inputs, without a reload (see @helpers/hotRegistry)
if(import.meta.hot) {
  import.meta.hot.accept();
  hotHostsBy(import.meta.hot, '.chat.active', ChatInput, {own: true});
}
