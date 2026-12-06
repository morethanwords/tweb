import RichMessageInput, {RichMessageInputController} from '@components/richMessageInput';
import type {RichMediaUploadServices} from '@components/richMessageInput/media';
import createAiEditorContext from '@components/chat/inputState/createAiEditorContext';
import {
  AiSendStyle,
  formatAiSendStyleLabel,
  getAiSendStyleKey,
  hasTextToRewrite,
  isSameAiSendStyle,
  keepAiSendStyle,
  readKeptAiSendStyle
} from '@components/chat/aiSendStyles';
import getAiEditorRequest from '@components/richMessageInput/aiRequest';
import type {ComposeMessageWithAiResult} from '@appManagers/aiTonesManager';
import AiSendSparkles from '@components/chat/aiSendSparkles';
import AiRewriteEffect from '@components/chat/aiRewriteEffect';
import AiSendFlight from '@components/chat/aiSendFlight';
import liteMode from '@helpers/liteMode';
import {appState, setAppState} from '@stores/appState';
import anchorCallback from '@helpers/dom/anchorCallback';
import type {MyDocument} from '@appManagers/appDocsManager';
import getDocumentInput from '@appManagers/utils/docs/getDocumentInput';
import sliceMessageEntities from '@helpers/sliceMessageEntities';
import type {MyDraftMessage} from '@appManagers/appDraftsManager';
import type {AppMessagesManager, MessageSendingParams, MyMessage, SuggestedPostPayload} from '@appManagers/appMessagesManager';
import type Chat from '@components/chat/chat';
import type {AppImManager} from '@lib/appImManager';
import IS_TOUCH_SUPPORTED from '@environment/touchSupport';
import Modes from '@config/modes';
import ChatRecording from '@components/chat/recording/chatRecording';
import {ButtonMenuItemOptions, ButtonMenuItemOptionsVerifiable, ButtonMenuSync} from '@components/buttonMenu';
import emoticonsDropdown, {EmoticonsDropdown} from '@components/emoticonsDropdown';
import showNewMediaPopup, {getCurrentNewMediaPopup} from '@components/popups/newMedia';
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
  InputMedia
} from '@layer';
import StickersHelper from '@components/chat/stickersHelper';
import ChatInputPlate, {CHAT_INPUT_PLATE_SINGLE_CLASS} from '@components/chat/controlPlate';
import showSendGiftPopup from '@components/popups/sendGift';
import ButtonIcon from '@components/buttonIcon';
import ButtonMenuToggle from '@components/buttonMenuToggle';
import ListenerSetter from '@helpers/listenerSetter';
import Button, {replaceButtonIcon} from '@components/button';
import showScheduleSendingPopup, {refuseScheduleTimeInPast} from '@components/popups/scheduleSendingPopup';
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
import mergeEntities from '@lib/richTextProcessor/mergeEntities';
import parseEntities from '@lib/richTextProcessor/parseEntities';
import parseMarkdown from '@lib/richTextProcessor/parseMarkdown';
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
import overlayCounter from '@helpers/overlayCounter';
import wrapPeerTitle from '@components/wrappers/peerTitle';
import wrapReply from '@components/wrappers/reply';
import {getEmojiFromElement} from '@components/emoticonsDropdown/tabs/emoji';
import RichInputHandler from '@helpers/dom/richInputHandler';
import draftsAreEqual from '@appManagers/utils/drafts/draftsAreEqual';
import wrapEmojiText from '@lib/richTextProcessor/wrapEmojiText';
import {ObjectURLScope} from '@helpers/objectUrlScope';
import attachMenuBotMatchesPeer from '@appManagers/utils/attachMenuBots/attachMenuBotMatchesPeer';
import getAttachMenuBotIcon from '@appManagers/utils/attachMenuBots/getAttachMenuBotIcon';
import type {RichMessageValidationResult} from '@appManagers/utils/richMessage/validateRichMessage';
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
import {FontFull} from '@config/font';
import {ChatType} from './chatType';
import deferredPromise, {CancellablePromise} from '@helpers/cancellablePromise';
import idleController from '@helpers/idleController';
import getFileMimeType from '@helpers/files/getFileMimeType';
import Icon from '@components/icon';
import {setBadgeCount} from '@helpers/setBadgeContent';
import createBadge from '@helpers/createBadge';
import deepEqual from '@helpers/object/deepEqual';
import MarkupTooltip from '@components/chat/markupTooltip';
import {showReplyPickerPopup} from '@components/popups/pickUser';
import getPeerId from '@appManagers/utils/peers/getPeerId';
import {isSavedDialog} from '@appManagers/utils/dialogs/isDialog';
import getFwdFromName from '@appManagers/utils/messages/getFwdFromName';
import forwardKeepsAuthor from '@appManagers/utils/messages/forwardKeepsAuthor';
import apiManagerProxy from '@lib/apiManagerProxy';
import showTooltip from '@components/tooltip';
import createContextMenu from '@helpers/dom/createContextMenu';
import {Accessor, createComponent, createEffect, createRoot, createSignal, on, Setter} from 'solid-js';
import {unwrapSolidElement, wrapSolidComponent} from '@helpers/solid/wrapSolidComponent';
import SelectedEffect from '@components/chat/selectedEffect';
import windowSize from '@helpers/windowSize';
import {numberThousandSplitterForStars} from '@helpers/number/numberThousandSplitter';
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
import {createAutoDeleteIcon} from '@components/autoDeleteIcon';
import compareUint8Arrays from '@helpers/bytes/compareUint8Arrays';
import {LocalTextWithEntities, LocalTextWithOptionalEntities} from '@types';
import createChatInputState, {ChatInputState} from './inputState';
import {ChatInputEditor, ChatInputEditorInputEvent, ChatInputRichMessage} from './inputEditor';
import {getChatInputEditor} from './inputEditor/registry';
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
import resolveEphemeralCommand, {
  EphemeralCommandCandidate,
  EphemeralCommandResolution
} from '@appManagers/utils/bots/resolveEphemeralCommand';
import generatePremiumIcon from '@components/generatePremiumIcon';
import deriveEditorDraftContent from '@components/chat/inputEditor/draftContent';
import captureInputContent from '@components/chat/inputEditor/captureInputContent';
import {getFieldDocumentRevision} from '@components/chat/inputEditor/reload';
import {ChatTarget, getChatTarget, isSameChatTarget} from '@components/chat/chatTarget';
import getRichMessagePostingChoice from '@components/chat/inputEditor/richMessagePostingChoice';
import {APP_TABS} from '@lib/appColumns';
import verifyMenuItem from '@helpers/verifyMenuItem';
import {isWalletAvailable, isWalletReleased} from '@lib/wallet/release';
import toastError from '@components/toastError';
import matchInlineBotQuery from '@components/chat/matchInlineBotQuery';
import {getServerTime} from '@stores/serverTime';

const HOT_CHAT_INPUTS = import.meta.hot ? [] as ChatInput[] : null;
let botCommandsListId = 0;

// * a medium in the field still uploading: what would go without it is refused, saying why
function showMediaUploadingError(editor: ChatInputEditor) {
  if(!editor?.hasPendingRichMediaUploads()) return false;
  toastNew({langPackKey: 'RichMessage.Error.MediaUploading'});
  return true;
}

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
// * the composer's height with one line in it, beyond which the chat makes room
export const CHAT_INPUT_BASE_HEIGHT = 48;

type ChatInputHelperType = 'edit' | 'webpage' | 'forward' | 'reply' | 'suggested';

type ChatSendBtnIcon = 'send' | 'record' | 'record-video' | 'edit' | 'schedule' | 'forward' | 'stop';
/** what one send goes with, besides the field: Send Without Sound, Schedule Message */
type SendingFlags = Pick<ChatInput, 'scheduleDate' | 'scheduleRepeatPeriod' | 'sendSilent' | 'sendWithoutAiStyle'>;
/** a message that left the field as it went, until the draft clears its send asks for are back (`takeOwnDraftUpdate`) */
// * `saveRevision`: the field's saves as the send left it - a save after it is of the next message, not of the clear
type OwnSend = {clears: number, until: number, saveRevision: number};
/** how long an own send's draft clears are waited for */
const OWN_DRAFT_CLEAR_TIMEOUT = 30e3;
type ChatInputAttachMenuButton = ButtonMenuItemOptionsVerifiable & {
  richMessageAction?: RichMessageAttachMenuAction
};

export type ChatInputReplyTo = Pick<MessageSendingParams, 'replyToMsgId' | 'replyToQuote' | 'replyToPollOption' | 'replyToStoryId' | 'replyToPeerId' | 'replyToMonoforumPeerId'>;

const CLASS_NAME = 'chat-input';
const PEER_EXCEPTIONS = new Set<ChatType>([ChatType.Scheduled, ChatType.Stories, ChatType.Saved, ChatType.Welcome]);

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

  private captureMessageInputContext() {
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
            if(denied) toastNew({langPackKey: POSTING_NOT_ALLOWED_MAP[denied]});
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
      captureContext: () => this.captureMessageInputContext(),
      media: this.createMediaServices(),
      ai: this.getAiEditorContext(),
      isAiHidden: () => this.inputState.store.messageCount !== 1,
      canInsertMap: async() => {
        if(!await this.managers.appMessagesManager.isRichMessageMapAvailable()) return false;
        if(rootScope.premium) return true;
        hotReloadGuard.showPremiumPopup();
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
          // * once the field has shrunk back, if it does (`canShowReplyKeyboard`, `onResizeEnd`)
          this.replyKeyboard?.resume();
          return;
        }

        this.emoticonsDropdown?.toggle(false);
        this.replyKeyboard?.suspend();
        this.autocompleteHelperController?.hideOtherHelpers();
      },
      onResizeEnd: () => this.replyKeyboard?.resume(),
      onReadOnlyClick: () => toastNew({langPackKey: this.chat.isTemporaryThread ? 'WaitForTopicCreation' : POSTING_NOT_ALLOWED_MAP.send_plain}),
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
  // private static AUTO_COMPLETE_REG_EXP = /(\s|^)((?::|.)(?!.*[:@]).*|(?:[@\/]\S*))$/;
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
  public btnSendContainer: HTMLDivElement;
  /** layer 229: a bot is streaming text into this chat/topic and lets us stop it */
  private streamStoppable = false;
  private sendBtnIcon: ChatSendBtnIcon;

  private replyKeyboard: ReplyKeyboard;

  public attachMenu: InstanceType<typeof AttachMenuButton>;
  private attachMenuButtons: ChatInputAttachMenuButton[];

  public btnSuggestPost: HTMLElement;

  private btnAutoDeletePeriod: HTMLElement;
  private btnSendGift: HTMLButtonElement;

  private sendMenu: SendMenu;

  private replyElements: {
    container: HTMLElement,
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
    modifyArgs?: ButtonMenuItemOptions[]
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
  private currentHover: DropdownHover;
  private forwardWasDroppingAuthor: boolean;

  private getWebPagePromise: Promise<void>;
  public willSendWebPage: WebPage = null;
  public webPageOptions: Parameters<AppMessagesManager['sendText']>[0]['webPageOptions'] = {};
  /** @internal — used by ChatRecording */
  public forwarding: {[fromPeerId: PeerId]: number[]};
  /** the second the forwarded video starts at ("Share at 0:42") */
  public forwardingVideoTimestamp: number;
  /** a game's score goes with the forwarded game ("share score") */
  public forwardingWithMyScore: boolean;
  private forwardingKeepsAuthor = false;
  public replyToMsgId: MessageSendingParams['replyToMsgId'];
  public replyToStoryId: MessageSendingParams['replyToStoryId'];
  public replyToQuote: MessageSendingParams['replyToQuote'];
  public replyToPollOption: MessageSendingParams['replyToPollOption'];
  public replyToPeerId: MessageSendingParams['replyToPeerId'];
  public replyToMonoforumPeerId: MessageSendingParams['replyToMonoforumPeerId'];
  public editMsgId: number;
  public editMessage: Message.message;
  private messageEditingGeneration = 0;
  private inputValueGeneration = 0;
  /** a message whose checks run before it leaves the field: a press meanwhile does nothing */
  private sendingMessage: Promise<void>;
  /** messages that left the field whose draft clears have not come back yet */
  private ownSends: OwnSend[] = [];
  /**
   * The field's draft as the server has it, as far as the field knows: set as a draft from there fills the field and
   * as a save of the field's own goes through, dropped as one goes out. A draft from elsewhere takes only a field that
   * still holds it (`canTakeDraftFromElsewhere`)
   */
  private appliedInputDraft?: {value?: DraftMessage.draftMessage};
  /** counts the field's saves: one gone out while a draft from elsewhere waited is newer than that draft */
  private draftSaveRevision = 0;
  /**
   * The chat whose content the field holds: given it as the field is cleared to take that chat's draft back
   * (`clearInput`, which the chat's opening does), and the only one the field's draft is saved for (`getFieldOwner`).
   * `Chat.setPeer` changes the chat's ids before the next chat's opening clears the field, so a save in between (the
   * chat left again at once, a save that waited) would write the field under the next chat's ids. tdesktop's field is
   * the draft source of its own history alone (`HistoryWidget::registerDraftSource`)
   */
  private fieldOwner: ChatTarget;
  /**
   * The field as `clearInput` left it to take the chat's draft back, until that restore is through: while it is so, it
   * holds nothing of the draft yet, and saved then it would erase it. What is written in it meanwhile is saved as ever
   */
  private fieldRefill: ReturnType<ChatInput['captureFieldRefill']>;
  private noWebPage: true;
  public scheduleDate: number;
  public scheduleRepeatPeriod: number;
  public sendSilent: true;
  /** the press sends the field as it is, past the AI editor's request saved for the chat */
  public sendWithoutAiStyle: true;
  /** the chat whose AI editor request the send button's sparkles show (getAiSendStyleKey) */
  private setAiSendStyleKey: Setter<string>;
  private aiSendSparkles: {icon: ChatSendBtnIcon, sparkles: AiSendSparkles}[];
  /** stops the AI editor's request being made on the field before it goes, while it is */
  private stopAiSendStyle: () => void;
  /** whether the field could be typed in before that request locked it */
  private editableBeforeAiSendStyle: boolean;
  /**
   * the AI editor's answer the field holds, of which request: while the field is as it left it and that request is
   * still the chat's, it goes as it is, not rewritten again
   */
  private aiStyledContent: {style: AiSendStyle, isCurrent: (editor?: ChatInputEditor) => boolean};
  public startParam: string;
  public invertMedia: boolean;
  public effect: Accessor<DocId>;

  public setEffect: Setter<DocId>;

  // All voice + round-video recording state and behaviour lives in this
  // collaborator (extracted from ChatInput). The `recording` getter below
  // forwards to it.
  private recordingController: ChatRecording;
  // * a tap on the field is taking focus away on its way to give it back (`attachMessageInputListeners`)
  private blurringByTap = false;
  // * the saved draft on its way back into the field, as the chat opens (`updateMessageInput`)
  private draftRestoring: Promise<unknown>;

  // private scrollTop = 0;
  // private scrollOffsetTop = 0;
  // private scrollDiff = 0;

  public helperType: Exclude<ChatInputHelperType, 'webpage'>;
  private helperFunc: () => void | Promise<void>;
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
  // * the inline query asked for last: only its end, whichever way it ends, stops the composer's spinner
  private inlineQueryGeneration = 0;
  /** @internal — used by ChatRecording */
  public listenerSetter: ListenerSetter;
  private middlewareHelper: MiddlewareHelper;
  private hoverListenerSetter: ListenerSetter;

  private pinnedControlBtn: HTMLButtonElement;
  private openChatBtn: HTMLButtonElement;

  private goDownBtn: HTMLButtonElement;
  private goDownUnreadBadge: HTMLElement;
  /** the chat the counts of the go-down buttons were last put in for (`setUnreadCount`) */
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

  private previousQuery: string;

  private botStartBtn: HTMLButtonElement;
  private unblockBtn: HTMLButtonElement;
  private onlyPremiumBtn: HTMLButtonElement;
  private onlyPremiumBtnText: I18n.IntlElement;
  private frozenBtn: HTMLButtonElement;
  private welcomeLimitPlate: HTMLElement;
  private welcomeLimitText: I18n.IntlElement;
  /** The chat's welcome messages limit while it is reached, which takes the composer away. */
  private welcomeLimitReached: number;
  private joinBtn: HTMLButtonElement;
  private channelMuteBtn: HTMLButtonElement;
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

  private fakeWrapperTo: HTMLElement;
  private toggleControlButtonDisability: () => void;

  private botCommandsToggle: HTMLElement;
  private botCommands: ChatBotCommands;
  private botCommandsIcon: HTMLElement;
  private botCommandsView: HTMLElement;
  private botMenuButton: BotMenuButton.botMenuButton;
  private hasBotCommands: boolean;

  // private activeContainer: HTMLElement;

  private sendAs: ChatSendAs;
  /** the ones `sendAs` took the place of, gone when the next layout is put up */
  private replacedSendAs: ChatSendAs[];
  public sendAsPeerId: PeerId;

  private replyInTopicOverlay: HTMLDivElement;
  private restoreInputLock: () => void;

  private freezedFocused: boolean;
  /** True while `finishPeerChange` runs — suppresses animated plate centering. */
  private peerChanging: boolean;
  // * the chat the composer was last laid out for (`finishPeerChange`): while another opens, it still shows this one
  private laidOutPeerId: PeerId;
  // * the composer's layouts under way (finishPeerChange) share one middleware until the open chat's profile changes,
  // * which cleans it: each layout begun before the change - one still on its way too - draws it anew once it is done
  private profileLayouts = getMiddleware();
  private profileChangedPeerId: PeerId;
  public onFocusChange: (isFocused: boolean) => void;
  public onMenuToggle: (isOpen: boolean) => void;
  public onUpdateSendBtn: (icon: ChatSendBtnIcon) => void;
  public onMessageSent2: () => void;
  public forwardStoryCallback: (e: MouseEvent) => void;
  /** asked before anything this field sends goes, after it is recorded or picked; nothing goes on `false` */
  public confirmSending: () => Promise<boolean>;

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

  public onFileSelection: (promise: Promise<File[]>) => void;

  private hasOffset: {type: 'commands' | 'as', forwards: boolean};
  private canForwardStory: boolean;
  private processingDraftMessage: DraftMessage.draftMessage;

  private fileSelectionPromise: CancellablePromise<File[]>;
  private fileSelectionIsCurrent: () => boolean;
  private fileSelectionEphemeralSnapshot: MessageSendingParams;
  private richMediaInsertSelection: ReturnType<ChatInputEditor['captureSelection']>;
  private richMediaItemAction: RichMediaItemInsertAction;

  public paidMessageInterceptor: PaidMessagesInterceptor;

  public inputState: ChatInputState;

  public suggestedPost: SuggestedPostPayload;
  private inputHelperNavigationItem: NavigationItem;
  private placeholderParamsMiddlewareHelper: MiddlewareHelper;
  // * what the field says while empty (`getPlaceholderParams`), and a bot keyboard's words said instead
  private placeholderParams: Parameters<ChatInput['updateMessageInputPlaceholder']>[0];
  private keyboardPlaceholder: string;
  private keyboardPlaceholderElement: HTMLElement;

  private savedReplyToPollOption?: {
    msgId: number;
    option: Uint8Array;
    text: TextWithEntities;
  };
  private replyIsEphemeral = false;
  private ephemeralComposer = false;
  /**
   * The composer of a chat's welcome messages (layer 229). What it sends is an ephemeral message
   * the server keeps: one attachment, no schedule, no voice notes, no polls — desktop and Android
   * narrow it the same way.
   */
  private get isWelcomeComposer() {
    return this.chat?.type === ChatType.Welcome;
  }
  private ephemeralCommandReceiverId: UserId;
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

  // Public because selection.ts and appImManager.ts read `chat.input.recording`.
  public get recording() {
    return this.recordingController?.active ?? false;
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
    this.rowsWrapper.classList.add(...[
      'rows-wrapper',
      `${CLASS_NAME}-wrapper`,
      `${className2}-wrapper`,
      this.chat.type !== ChatType.Stories && 'chat-rows-wrapper'
    ].filter(Boolean));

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

    // * constructor end

    /* let setScrollTopTimeout: number;
    // @ts-ignore
    let height = window.visualViewport.height; */
    // @ts-ignore
    // this.listenerSetter.add(window.visualViewport)('resize', () => {
    //   const scrollable = this.chat.bubbles.scrollable;
    //   const wasScrolledDown = scrollable.isScrolledDown;

    //   /* if(wasScrolledDown) {
    //     this.saveScroll();
    //   } */

    //   // @ts-ignore
    //   let newHeight = window.visualViewport.height;
    //   const diff = height - newHeight;
    //   const scrollTop = scrollable.scrollTop;
    //   const needScrollTop = wasScrolledDown ? scrollable.scrollHeight : scrollTop + diff; // * wasScrolledDown это проверка для десктоп хрома, когда пропадает панель загрузок снизу

    //   console.log('resize before', scrollable.scrollTop, scrollable.container.clientHeight, scrollable.scrollHeight, wasScrolledDown, scrollable.lastScrollTop, diff, needScrollTop);

    //   scrollable.scrollTop = needScrollTop;

    //   if(setScrollTopTimeout) clearTimeout(setScrollTopTimeout);
    //   setScrollTopTimeout = window.setTimeout(() => {
    //     const diff = height - newHeight;
    //     const isScrolledDown = scrollable.scrollHeight - Math.round(scrollable.scrollTop + scrollable.container.offsetHeight + diff) <= 1;
    //     height = newHeight;

    //     scrollable.scrollTop = needScrollTop;

    //     console.log('resize after', scrollable.scrollTop, scrollable.container.clientHeight, scrollable.scrollHeight, scrollable.isScrolledDown, scrollable.lastScrollTop, isScrolledDown);

    //     /* if(isScrolledDown) {
    //       scrollable.scrollTop = scrollable.scrollHeight;
    //     } */

    //     //scrollable.scrollTop += diff;
    //     setScrollTopTimeout = 0;
    //   }, 0);
    // });

    // ! Can't use it with resizeObserver
    /* this.listenerSetter.add(window.visualViewport)('resize', () => {
      const scrollable = this.chat.bubbles.scrollable;
      const wasScrolledDown = scrollable.isScrolledDown;

      // @ts-ignore
      let newHeight = window.visualViewport.height;
      const diff = height - newHeight;
      const needScrollTop = wasScrolledDown ? scrollable.scrollHeight : scrollable.scrollTop + diff; // * wasScrolledDown это проверка для десктоп хрома, когда пропадает панель загрузок снизу

      //console.log('resize before', scrollable.scrollTop, scrollable.container.clientHeight, scrollable.scrollHeight, wasScrolledDown, scrollable.lastScrollTop, diff, needScrollTop);

      scrollable.scrollTop = needScrollTop;
      height = newHeight;

      if(setScrollTopTimeout) clearTimeout(setScrollTopTimeout);
      setScrollTopTimeout = window.setTimeout(() => { // * try again for scrolled down Android Chrome
        scrollable.scrollTop = needScrollTop;

        //console.log('resize after', scrollable.scrollTop, scrollable.container.clientHeight, scrollable.scrollHeight, scrollable.isScrolledDown, scrollable.lastScrollTop, isScrolledDown);
        setScrollTopTimeout = 0;
      }, 0);
    }); */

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
      this.getMiddleware()?.onDestroy(() => {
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
        this.replyHover.toggle(false);
      }
    }, this.replyElements.replyInAnother = {
      icon: 'replace_circles',
      text: 'ReplyToAnotherChat',
      onClick: () => this.changeReplyRecipient()
    }, this.replyElements.doNotReply = {
      icon: 'delete',
      text: 'DoNotReply',
      onClick: this.onHelperCancelByUser,
      danger: true/* ,
      separator: true */
    }, this.replyElements.doNotQuote = {
      icon: 'delete',
      text: 'DoNotQuote',
      onClick: this.onHelperCancelByUser,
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

          const replyTitle = this.replyElements.content.querySelector('.reply-title');
          if(replyTitle) {
            const el = replyTitle.firstElementChild as HTMLElement;
            const i = I18n.weakMap.get(el) as I18n.IntlElement;
            const langPackKey: LangPackKey = forwardElements.showSender.checkboxField.checked ? 'Chat.Accessory.Forward' : 'Chat.Accessory.Hidden';
            i.key = langPackKey;
            i.update();
          }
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

          b.checkboxField.checked = true;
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

    attachClickEvent(btn, (e) => {
      cancelEvent(e);
      const middleware = this.getMiddleware();
      const peerId = this.chat.peerId;
      this.managers.appMessagesManager.goToNextMention({peerId, threadId: this.chat.threadId, isReaction, isPollVote}).then(async(mid) => {
        if(!middleware() || !mid) {
          return;
        }

        // Wait for the message to actually be focused — rendered AND scrolled
        // into view — then re-arm the intersection observer so it reads the
        // mention/reaction only if the bubble is genuinely on screen. Without
        // this, a target that was already visible never triggers a fresh
        // intersection callback and stays unread (the badge would never clear).
        // Poll votes have their own read flow inside goToNextMention, so they're
        // excluded. setMessageId resolves before render/scroll finish — that's
        // the inner `promise` field, which we await (swallowing middleware
        // cancellation) so the bubble exists and is positioned before re-arming.
        const result = await this.chat.setMessageId({lastMsgId: mid});
        await result?.promise?.catch(() => {});
        if(!middleware()) {
          return;
        }

        if(!isPollVote) {
          this.chat.bubbles.reobserveUnreadContent(peerId, mid);
        }
      });
    }, {listenerSetter: this.listenerSetter});

    createContextMenu({
      buttons: [{
        icon: 'readchats',
        text: isPollVote ? 'ReadAllPollVotes' : (isReaction ? 'ReadAllReactions' : 'ReadAllMentions'),
        onClick: () => {
          this.managers.appMessagesManager.readMentions(this.chat.peerId, this.chat.threadId, isReaction, isPollVote);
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

  private constructScheduledButton() {
    this.btnScheduled = this.createButtonIcon('schedule btn-scheduled float hide', {noRipple: true, ariaLabel: 'ScheduledMessages'});

    attachClickEvent(this.btnScheduled, (e) => {
      this.appImManager.openScheduled(this.chat.peerId);
    }, {listenerSetter: this.listenerSetter});

    this.listenerSetter.add(rootScope)('scheduled_new', ({peerId}) => {
      if(this.chat.peerId !== peerId) {
        return;
      }

      this.btnScheduled.classList.remove('hide');
    });

    this.listenerSetter.add(rootScope)('scheduled_delete', ({peerId}) => {
      if(this.chat.peerId !== peerId) {
        return;
      }

      this.managers.appMessagesManager.getScheduledMessages(this.chat.peerId).then((value) => {
        this.btnScheduled.classList.toggle('hide', !value.length);
      });
    });
  }

  private constructReplyMarkup() {
    this.btnToggleReplyMarkup = this.createButtonIcon('botcom toggle-reply-markup float hide', {noRipple: true, ariaLabel: 'General.Keyboard'});
    this.replyKeyboard = new ReplyKeyboard({
      // * under the field, which it lifts
      appendTo: this.chatInput,
      listenerSetter: this.listenerSetter,
      managers: this.managers,
      btnHover: this.btnToggleReplyMarkup,
      chatInput: this,
      middleware: this.middlewareHelper.get()
    });
    this.listenerSetter.add(this.replyKeyboard)('open', () => {
      this.btnToggleReplyMarkup.classList.add('active');
      // * in the place of the emoji panel under the field: the keyboard comes from where the panel has the field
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
        // * and the field stands on the keyboard now, not on the panel on its way down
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
    // * a language applied over the bot's words puts the field's own back: the bot's go there again
    this.listenerSetter.add(rootScope)('language_apply', () => {
      if(this.keyboardPlaceholder) this.updateKeyboardPlaceholder();
    });
  }

  // * the keyboard's button goes with an empty field, like the other side buttons - but not while the
  // * keyboard is open, or nothing would close it; and a keyboard that is not to be closed has none
  public updateReplyMarkupToggle(isInputEmpty = this.isInputEmpty()) {
    this.btnToggleReplyMarkup?.classList.toggle(
      'show',
      (isInputEmpty || this.replyKeyboard.isActive()) &&
        !this.replyKeyboard.isPermanent() &&
        this.chat.type !== ChatType.Scheduled &&
        !this.isWelcomeComposer
    );
  }

  /**
   * Whether the bot's keyboard may stand under the field: the field is there - a view with one (not Recent Actions or
   * a static preview), not given way to a control, expanded or on its way back from it (held at a height of its own,
   * which the keyboard is not in), hidden or locked by a recording - and not among scheduled messages, which have the
   * chat's keyboard but no button for it: a press of it would send at once
   */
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

  /** And whether it may open by itself (`ReplyKeyboard.autoShow`): not over what the user writes, edits, or has saved */
  public canShowReplyKeyboardItself() {
    return this.canShowReplyKeyboard() && !this.draftRestoring && this.isInputEmpty() && !this.editMsgId;
  }

  /** The field takes focus with its caret at the end, a touch device's too (a keyboard user's focus, given back) */
  public focusMessageInput() {
    const editor = getChatInputEditor(this.messageInput);
    if(editor) editor.focusAtEnd(true);
    else this.messageInput.focus();
  }

  /** A recording takes the field's place (`ChatRecording`): the bot's keyboard goes while it lasts, and comes back */
  public onRecordingChange(recording: boolean) {
    if(recording) this.replyKeyboard?.suspend();
    else this.replyKeyboard?.resume();
  }

  /**
   * The theme picker takes the place of the field and of the bot's keyboard under it (`openChatThemeChooser`), as in
   * tdesktop: the keyboard goes at once while it is up - true if it was open - and comes back once it is closed
   */
  public onThemeChooserChange(open: boolean) {
    if(!open) {
      this.replyKeyboard?.resume();
      return false;
    }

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
    this.botCommandsToggle.setAttribute('aria-label', I18n.format('Chat.BotCommands', true));
    if(Modes.a11y) this.botCommandsToggle.tabIndex = -1;
    this.botCommandsToggle.append(Icon('webview', 'new-message-bot-commands-view-icon'));

    const scaler = document.createElement('div');
    scaler.classList.add('new-message-bot-commands-icon-scale');

    const icon = this.botCommandsIcon = document.createElement('div');
    icon.classList.add('animated-menu-icon', 'animated-menu-close-icon');
    scaler.append(icon);

    this.botCommandsView = document.createElement('div');
    this.botCommandsView.classList.add('new-message-bot-commands-view');
    // * the bot's own words: cut at their own end, whatever the interface's direction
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
      const middleware = this.getMiddleware(() => !this.botMenuButton);
      const isShown = icon.classList.contains('state-back');
      if(isShown) {
        this.botCommands.toggle(true);
        // icon.classList.remove('state-back');
      } else {
        this.botCommands.setUserId(botId, middleware);
        // icon.classList.add('state-back');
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
    // All recording state + behaviour lives in ChatRecording now; constructing
    // it wires the recorders, mounts the voice + video panels, and installs the
    // record-mode switch menu (the same work this method used to do inline).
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

    // const getSendMediaRights = () => Promise.all([this.chat.canSend('send_photos'), this.chat.canSend('send_videos')]).then(([photos, videos]) => ({photos, videos}));

    const inputThis = this;
    let attachMenuEditorSelection: ReturnType<ChatInputEditor['captureSelection']>;
    const createAttachPremiumLabel = (key: LangPackKey, richMessage?: boolean) => {
      const label = i18n(key);
      // what only the expanded editor offers takes the editor's own star, which follows
      // rich_message_posting like its toolbar; the rest show it without Premium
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
      // verify: () => getSendMediaRights().then(({photos, videos}) => photos && videos)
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
    }, /* {
      icon: 'image',
      text: 'AttachPhoto',
      onClick: () => onAttachMediaClick(true, false),
      verify: () => getSendMediaRights().then(({photos, videos}) => photos && !videos)
    }, {
      icon: 'image',
      text: 'AttachVideo',
      onClick: () => onAttachMediaClick(false, true),
      verify: () => getSendMediaRights().then(({photos, videos}) => !photos && videos)
    }, */ {
      icon: 'document',
      richMessageAction: 'document',
      text: 'Chat.Input.Attach.Document',
      onClick: () => this.onAttachClick(true),
      verify: () => canUploadAsWhenEditing({asWhat: 'document', message: this.editMessage})
      // verify: () => this.chat.canSend('send_docs')
    }, {
      icon: 'note',
      text: 'SharedMusicTab2',
      onClick: async() => {
        const {default: showMusicSearchPopup} = await import('@components/popups/musicSearch');
        showMusicSearchPopup({chat: this.chat});
      },
      verify: async() => {
        if(this.editMsgId || this.isWelcomeComposer) return false;
        // Either half of the picker is reason enough to offer it: the inline-bot search (which the
        // server gates behind an app-config username) or the user's own profile playlist.
        // getAppConfig comes off the proxy's warm cache, and the ids list is cached in the worker.
        const [{music_search_username}, myMusicIds] = await Promise.all([
          apiManagerProxy.getAppConfig(),
          this.managers.appSavedMusicManager.getMyIds()
        ]);

        return !!music_search_username || !!myMusicIds.length;
      }
    }, {
      icon: 'location',
      richMessageAction: 'location',
      textElement: createAttachPremiumLabel('AttachLocation'),
      onClick: () => void this.richMessageInput.showMap(attachMenuEditorSelection),
      // a map is a rich message's block: none in a plain field
      verify: () => (
        !this.editMsgId &&
        !!this.messageInputEditor &&
        !!this.richMessageInput?.canWriteRich &&
        this.managers.appMessagesManager.isRichMessageMapAvailable()
      )
    }, {
      // opens the expanded editor even when it is empty, where the expand button is not shown yet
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
      onClick: () => this.chat.appImManager.giftPremium(this.chat.peerId),
      verify: () => {
        if(this.editMsgId || this.isWelcomeComposer) return;
        return this.chat && Promise.all([
          this.chat.canGiftPremium(),
          this.managers.apiManager.getAppConfig()
        ]).then(([canGift, {premium_gift_attach_menu_icon}]) => canGift && premium_gift_attach_menu_icon);
      }
    }, {
      // * Grams to the person this chat is with, like the desktop client's attach menu
      icon: 'wallet',
      richMessageAction: 'sendMoney',
      text: 'WalletAttachMoney',
      onClick: () => {
        const userId = this.chat.peerId.toUserId();
        import('@components/wallet').then(({default: showWalletPopup}) => showWalletPopup({send: {userId}, fromChat: true}));
      },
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
        if(this.editMsgId || this.ephemeralComposer || this.isWelcomeComposer) return;
        return (!this.chat.isMonoforum && this.chat.peerId.isAnyChat()) || this.chat.isBot || this.chat.peerId === rootScope.myId;
      }
    }, {
      icon: 'checkround',
      richMessageAction: 'standaloneChecklist',
      text: 'Checklist',
      onClick: async() => {
        if(this.ephemeralComposer) {
          return;
        }

        if(this.chat.peerId.isAnyChat()) {
          const action: ChatRights = 'send_polls';
          if(!(await this.chat.canSend(action))) {
            toastNew({langPackKey: POSTING_NOT_ALLOWED_MAP[action]});
            return;
          }
        }

        if(!rootScope.premium) {
          hotReloadGuard.showPremiumPopup();
          return;
        }

        if(this.ephemeralComposer) {
          return;
        }

        showChecklistPopup({chat: this.chat});
      },
      verify: () => !this.editMsgId && !this.chat.isMonoforum && !this.ephemeralComposer && !this.isWelcomeComposer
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
        ) ? [] : await this.managers.appAttachMenuBotsManager.getAttachMenuBots();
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
    attachClickEvent(this.btnAutoDeletePeriod, wrapAsyncClickHandler(async() => {
      await this.chat.openAutoDeleteMessagesCustomTimePopup();
    }));

    this.fileInput = document.createElement('input');
    this.fileInput.type = 'file';
    this.fileInput.multiple = true;
    this.fileInput.style.display = 'none';

    this.richMessageInput.mountAccessories([this.botCommandsToggle, this.attachMenu].filter(Boolean), [
      this.btnScheduled,
      this.btnToggleReplyMarkup,
      this.btnSuggestPost,
      this.btnAutoDeletePeriod,
      this.btnSendGift,
      this.btnReaction,
      this.btnToggleEmoticons,
      this.fileInput
    ].filter(Boolean));

    if(this.replyElements?.container) this.rowsWrapper.append(this.replyElements.container);
    this.autocompleteHelperController = new AutocompleteHelperController();
    this.stickersHelper = new StickersHelper(this.rowsWrapper, this.autocompleteHelperController, this.chat, this.managers);
    this.emojiHelper = new EmojiHelper(this.rowsWrapper, this.autocompleteHelperController, this, this.managers);
    // * stickers + custom-emoji-by-emoji suggestions can be visible at the same time;
    // * emoji helper positions itself above the stickers panel and hides on stickers scroll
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
    // * the plane is the Telegram logo, which is not mirrored anywhere else: as a send button it
    // * flies along the line (`.icon-mirror`), not the clock or the check that take its place
    const icons: [Icon, string, string?][] = [
      ['logo', 'send', 'icon-mirror'],
      ['schedule', 'schedule'],
      ['check', 'edit'],
      ['microphone_filled', 'record'],
      ['recordround_filled', 'record-video'],
      ['forward', 'forward'],
      ['stop', 'stop']
    ];
    this.btnSend.append(...icons.map(([name, type, mirror]) => Icon(name, 'animated-button-icon-icon', 'btn-send-icon-' + type, ...(mirror ? [mirror] : []))));
    // * the sparkles of a request the AI editor makes on what is sent, round the plane or the clock
    this.aiSendSparkles = (['send', 'schedule'] as const).map((icon) => ({
      icon,
      sparkles: new AiSendSparkles(this.btnSend.querySelector<HTMLElement>('.btn-send-icon-' + icon), icon === 'schedule')
    }));

    this.addStarsBadge();

    this.btnSendContainer.append(this.btnSend);

    createRoot((dispose) => {
      this.chat.destroyMiddlewareHelper.onDestroy(dispose);
      const [effect, setEffect] = createSignal<DocId>();
      this.effect = effect;
      this.setEffect = setEffect;
      this.btnSendContainer.append(unwrapSolidElement(SelectedEffect({effect: this.effect})) as HTMLElement);

      // * the sparkles follow the setting, saved in this tab or in another one
      const [aiSendStyleKey, setAiSendStyleKey] = createSignal<string>();
      this.setAiSendStyleKey = setAiSendStyleKey;
      createEffect(() => {
        const key = aiSendStyleKey();
        this.btnSend.classList.toggle('has-ai-send-style', !!(key && readKeptAiSendStyle(appState.aiSendStyles?.[key])));
        if(this.sendBtnIcon) {
          this.updateSendBtnLabel();
          this.updateAiSendSparkles();
        }
      });
      // * and the animation level, switched while they are there
      createEffect(on(() => liteMode.getAnimationLevel(), () => {
        this.aiSendSparkles?.forEach(({sparkles}) => sparkles.updateLevel());
      }, {defer: true}));
    });

    this.sendMenu = new SendMenu({
      onSilentClick: () => {
        this.sendSilent = true;
        if(this.recording) this.recordingController.finishRecordingFromMenu();
        else this.sendMessage();
      },
      aiSendStyleLabel: () => {
        const style = !this.recording && this.getAiSendStyle();
        return style ? formatAiSendStyleLabel(style) : undefined;
      },
      onSendWithoutAiStyleClick: () => this.sendAsWritten(),
      onRemoveAiStyleClick: () => {
        this.setAiSendStyle(undefined);
        toastNew({langPackKey: 'AiEditor.ApplyOnSend.Removed'});
      },
      onScheduleClick: () => {
        if(this.recording) this.scheduleSending(() => this.recordingController.finishRecordingFromMenu());
        else this.scheduleSending(undefined);
      },
      onSendWhenOnlineClick: () => {
        if(this.recording) this.setScheduleTimestamp(SEND_WHEN_ONLINE_TIMESTAMP, () => this.recordingController.finishRecordingFromMenu());
        else this.setScheduleTimestamp(SEND_WHEN_ONLINE_TIMESTAMP, this.sendMessage.bind(this, true));
      },
      middleware: this.chat.destroyMiddlewareHelper.get(),
      openSide: 'top-left',
      onContextElement: this.btnSend,
      onOpen: () => {
        const good = !this.ephemeralComposer &&
          this.chat.type !== ChatType.Scheduled &&
          !this.isWelcomeComposer &&
          // the button is a Stop right now, and stopping has no send options
          this.sendBtnIcon !== 'stop' &&
          // nor while the AI editor rewrites what is about to go: a press stops that
          !this.stopAiSendStyle &&
          (this.recording || !this.isInputEmpty() || !!(this.forwarding && Object.keys(this.forwarding).length)) &&
          !this.editMsgId;
        if(good) {
          this.emoticonsDropdown?.toggle(false);
        }

        return good;
      },
      // While recording, the send button is the only visible original control —
      // the trash / pause-toggle / play buttons of the recording panel are also
      // live. Without this guard, a left-click on any of them while the
      // schedule/silent menu is open would close the menu AND trigger that
      // button's action (cancel recording, pause, etc.). Capturing clicks at
      // the document level keeps the behaviour consistent: any click anywhere
      // outside the menu just dismisses the menu, no action fires.
      onToggle: (open) => this.recordingController.setVoiceRecordingMenuGuard(open),
      canSendWhenOnline: this.canSendWhenOnline,
      withEffects: () => this.chat.peerId.isUser() && this.chat.peerId !== rootScope.myId,
      effectsWithinMenu: () => mediaSizes.isLessThanFloatingLeftSidebar,
      effect: this.effect,
      // * the effect is the draft's as much as its text: chosen, it is saved the same way
      onEffect: (effect) => {
        this.setEffect(effect);
        this.saveDraftDebounced();
      }
    });

    // Move the morphing send/record button into the input row as the last button.
    // btnCancelRecord is built above but intentionally not appended to the DOM.
    this.newMessageWrapper.append(this.btnSendContainer);

    // The voice + round-video recording panels are constructed and mounted by
    // ChatRecording (built in constructRecorder below): the voice panel is
    // inserted into newMessageWrapper before btnSendContainer, the round-video
    // preview overlay onto <body>.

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

    /* this.attachMenu.addEventListener('mousedown', (e) => {
      const hidden = this.attachMenu.querySelectorAll('.hide');
      if(hidden.length === this.attachMenuButtons.length) {
        toast(POSTING_MEDIA_NOT_ALLOWED);
        cancelEvent(e);
        return false;
      }
    }, {passive: false, capture: true}); */

    this.listenerSetter.add(rootScope)('streamed_message_stoppable', ({peerId, threadId, stoppable}) => {
      this.setStreamStoppable(stoppable, peerId, threadId);
    });

    this.listenerSetter.add(rootScope)('settings_updated', () => {
      if(this.stickersHelper || this.emojiHelper) {
        // this.previousQuery = undefined;
        this.previousQuery = '';
        this.checkAutocomplete();
        /* if(!rootScope.settings.stickers.suggest) {
          this.stickersHelper.checkEmoticon('');
        } else {
          this.onMessageInput();
        } */
      }

      this.messageInputField?.measureHeight();
    });

    if(this.chat) {
      this.setChatListeners();
    }

    // Builds the ChatRecording controller, which wires the recorders, mounts the
    // voice + round-video panels, and installs the record-mode switch menu.
    this.constructRecorder();

    this.updateSendBtn();

    this.listenerSetter.add(this.fileInput)('change', (e) => {
      const fileList = (e.target as HTMLInputElement & EventTarget).files;
      this.handleSelectedFiles(Array.from(fileList));
    }, false);
    this.listenerSetter.add(this.fileInput)('cancel', () => this.handleSelectedFiles([]));

    attachClickEvent(this.btnSend, this.onBtnSendClick, {listenerSetter: this.listenerSetter, touchMouseDown: true});

    this.saveDraftDebounced = debounce(() => this.saveDraft(), 2500, false, true);

    const makeControlButton = (langKey: LangPackKey | HTMLElement, filled?: boolean) => {
      const button = Button(`btn-primary ${filled ? 'btn-color-primary' : 'btn-transparent'} text-bold chat-input-control-button chat-input-plate-button`);
      button.append(langKey instanceof HTMLElement ? langKey : i18n(langKey));
      return button;
    };

    this.botStartBtn = makeControlButton('BotStart');
    this.unblockBtn = makeControlButton('Unblock');
    this.joinBtn = this.chat.topbar && makeControlButton('ChannelJoin', true);
    this.channelMuteBtn = makeControlButton('ChatList.Context.Mute');
    this.channelMuteBtn.classList.add('hide');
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
    // a statement, not an action: there is nothing to do about the limit here but delete or edit
    // what is already there, so it is no (disabled) button, and it says so when the composer goes
    this.welcomeLimitText = new I18n.IntlElement({key: 'WelcomeMessages.LimitReached', args: [0]});
    this.welcomeLimitPlate = document.createElement('div');
    this.welcomeLimitPlate.classList.add('chat-input-plate-button', 'chat-input-welcome-limit');
    this.welcomeLimitPlate.setAttribute('role', 'status');
    this.welcomeLimitPlate.append(this.welcomeLimitText.element);

    attachClickEvent(this.botStartBtn, this.startBot, {listenerSetter: this.listenerSetter});
    attachClickEvent(this.unblockBtn, this.unblockUser, {listenerSetter: this.listenerSetter});
    attachClickEvent(this.onlyPremiumBtn, () => {
      hotReloadGuard.showPremiumPopup();
    }, {listenerSetter: this.listenerSetter});
    attachClickEvent(this.frozenBtn, () => {
      showFrozenPopup();
    }, {listenerSetter: this.listenerSetter});
    this.joinBtn && attachClickEvent(this.joinBtn, this.chat.topbar.onJoinClick.bind(this.chat.topbar, this.joinBtn), {listenerSetter: this.listenerSetter});
    attachClickEvent(this.channelMuteBtn, () => {
      this.managers.appMessagesManager.togglePeerMute({peerId: this.chat.peerId});
    }, {listenerSetter: this.listenerSetter});

    // * pinned part start
    this.pinnedControlBtn = Button('btn-primary btn-transparent text-bold chat-input-control-button chat-input-plate-button', {icon: 'unpin'});

    this.listenerSetter.add(this.pinnedControlBtn)('click', () => {
      const peerId = this.chat.peerId;

      showPinMessagePopup(peerId, 0, true, () => {
        this.chat.appImManager.setPeer({isDeleting: true}); // * close tab

        // ! костыль, это скроет закреплённые сообщения сразу, вместо того, чтобы ждать пока анимация перехода закончится
        const originalChat = this.chat.appImManager.chat;
        if(originalChat.topbar.pinnedMessage) {
          originalChat.topbar.pinnedMessage.setHidden(true);
        }
      }, this.chat.threadId);
    });
    // * pinned part end

    this.openChatBtn = makeControlButton('OpenChat');
    attachClickEvent(this.openChatBtn, () => {
      this.chat.appImManager.setInnerPeer({
        peerId: this.chat.threadId
      });
    }, {listenerSetter: this.listenerSetter});

    // Channel "can't write" plate side buttons: write-in-direct (shown only
    // when the channel has a linked direct-messages chat) and gift.
    this.directControlBtn = this.createButtonIcon('comments hide', {ariaLabel: 'OpenChat'});
    attachClickEvent(this.directControlBtn, () => {
      const channel = this.chat.peer as MTChat.channel;
      const monoforumId = channel?.linked_monoforum_id;
      if(monoforumId) {
        this.chat.appImManager.setInnerPeer({peerId: monoforumId.toPeerId(true)});
      }
    }, {listenerSetter: this.listenerSetter});

    this.giftControlBtn = this.createButtonIcon('gift hide', {ariaLabel: 'Chat.Menu.SendGift'});
    attachClickEvent(this.giftControlBtn, () => {
      showSendGiftPopup({peerId: this.chat.peerId});
    }, {listenerSetter: this.listenerSetter});

    // The control container is now a single uniform-width plate:
    // Button.Icon + Button + Button.Icon (see controlPlate.tsx). All the
    // single-button states share the centre slot — only one is ever visible.
    // Both side buttons start hidden, so the centre one spans the plate.
    const controlPlate = this.controlPlate = ChatInputPlate({
      class: CHAT_INPUT_PLATE_SINGLE_CLASS,
      left: this.directControlBtn,
      right: this.giftControlBtn,
      center: [
        this.botStartBtn,
        this.unblockBtn,
        this.joinBtn,
        this.channelMuteBtn,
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
    this.listenerSetter.add(rootScope)('global_privacy_update', () => {
      this.updateGiftButtonVisibility();
    });

    this.listenerSetter.add(rootScope)('welcome_message_new', (message) => {
      if(this.isWelcomeComposer && message.peerId === this.chat.peerId) void this.updateWelcomeMessagesLimit();
    });

    this.listenerSetter.add(rootScope)('welcome_messages_delete', ({peerId, mids}) => {
      if(!this.isWelcomeComposer || peerId !== this.chat.peerId) return;
      // the template being edited is gone (another admin, or Delete All): there is nothing to save
      if(mids.includes(this.editMsgId)) this.onMessageSent();
      void this.updateWelcomeMessagesLimit();
    });

    this.listenerSetter.add(rootScope)('peer_full_update', (peerId) => {
      if(peerId === this.chat?.peerId) {
        this.updateGiftButtonVisibility();
        this.updateEphemeralComposer();
        // * every layout under way read the profile before it changed (laidOut)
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

      // We don't have draft functionality when in the global monoforum chat, but we still need to clear the input right after sending the message
      if(!draft && force && this.chat.peerId === peerId && this.chat.isMonoforum) {
        this.setDraft(draft, true, force);
        return;
      }

      if(!isSameChatTarget(this.chat, {peerId, threadId, monoforumThreadId}) || PEER_EXCEPTIONS.has(this.chat.type)) return;
      // a forced clear is our OWN send completing (clearDraft: true): what was still to be saved went with it, and
      // it clears the field whatever it holds - otherwise the input never clears after sending while typing. Any
      // other draft takes the field only while it holds what the server has (`canTakeDraftFromElsewhere`)
      if(!draft && force) this.saveDraftDebounced.clearTimeout();
      this.setDraft(draft, true, force);
    });

    this.listenerSetter.add(this.appImManager)('peer_changing', (chat) => {
      if(this.chat === chat && (this.chat.type === ChatType.Chat || this.chat.type === ChatType.Discussion)) {
        this.saveDraft();
      }
    });

    this.listenerSetter.add(this.appImManager)('chat_changing', ({from, to}) => {
      if(this.chat === from) {
        this.autocompleteHelperController.toggleListNavigation(false);
      } else if(this.chat === to) {
        this.autocompleteHelperController.toggleListNavigation(true);
      }
    });

    this.listenerSetter.add(rootScope)('scheduled_delete', ({peerId, mids}) => {
      if(this.chat.type === ChatType.Scheduled && this.chat.peerId === peerId && mids.includes(this.editMsgId)) {
        this.onMessageSent();
      }
    });

    this.listenerSetter.add(rootScope)('history_delete', ({peerId, msgs}) => {
      if(this.chat.peerId === peerId && !PEER_EXCEPTIONS.has(this.chat.type)) {
        if(msgs.has(this.editMsgId)) {
          this.onMessageSent();
        }

        if(this.replyToMsgId && msgs.has(this.replyToMsgId)) {
          this.clearHelper();
        }

        /* if(this.chat.isStartButtonNeeded()) {
          this.setStartParam(BOT_START_PARAM);
        } */
      }
    });

    this.listenerSetter.add(rootScope)('ephemeral_history_delete', ({peerId, msgs}) => {
      if(this.chat.peerId === peerId && this.replyToMsgId && msgs.has(this.replyToMsgId)) {
        this.clearHelper();
      }
    });

    this.listenerSetter.add(rootScope)('dialogs_multiupdate', (dialogs) => {
      if(dialogs.has(this.chat.peerId) && (this.chat.type === ChatType.Chat || this.chat.type === ChatType.Discussion)) {
        if(this.startParam === BOT_START_PARAM) {
          this.setStartParam();
        } else { // updateNewMessage comes earlier than dialog appers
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

    // Keep the channel "can't write" plate's Mute/Unmute label in sync.
    this.listenerSetter.add(rootScope)('dialog_notify_settings', (dialog) => {
      if(this.chat.peerId === dialog.peerId) {
        this.updateChannelMuteButton();
      }
    });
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

  /**
   * The welcome messages limit when the chat has reached it. `load` asks the server for the list
   * (shared with the bubbles' own request) instead of counting what is already known.
   */
  private async getReachedWelcomeMessagesLimit(load?: boolean) {
    const {peerId} = this.chat;
    const [count, limit] = await Promise.all([
      this.managers.appMessagesManager.getWelcomeMessagesCount(peerId, load),
      this.managers.appMessagesManager.getWelcomeMessagesLimit()
    ]);
    return count >= limit ? limit : undefined;
  }

  /** Desktop's `checkLimit`: a chat keeps a few welcome messages at most, so a new one may not fit. */
  private async checkWelcomeMessagesLimit() {
    if(!this.isWelcomeComposer || this.editMsgId) return true;
    const limit = await this.getReachedWelcomeMessagesLimit();
    if(limit === undefined) return true;
    toastNew({langPackKey: 'WelcomeMessages.LimitReached', langPackArguments: [limit]});
    return false;
  }

  /** Desktop's write restriction: at the limit the composer turns into a plate saying so. */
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
    // the expanded editor takes what is picked where the caret is: files as file blocks too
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
      await this.showSlowModeTooltipIfNeeded({
      element: this.attachMenu,
      container: this.btnSendContainer.parentElement
      })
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
    this.fileInput.click();
    this.onFileSelection?.(this.fileSelectionPromise);
  }

  public _center(neededFakeContainer: HTMLElement, animate?: boolean) {
    if(!neededFakeContainer && !this.inputContainer.classList.contains('is-centering')) {
      return;
    }

    if(neededFakeContainer === this.fakeWrapperTo) {
      return;
    }

    /* if(neededFakeContainer === this.botStartContainer && this.fakeWrapperTo === this.fakeSelectionWrapper) {
      this.inputContainer.classList.remove('is-centering');
      void this.rowsWrapper.offsetLeft; // reflow
      // this.inputContainer.classList.add('is-centering');
      // void this.rowsWrapper.offsetLeft; // reflow
    } */

    const fakeSelectionWrapper = neededFakeContainer || this.fakeWrapperTo;
    const forwards = !!neededFakeContainer;
    const oldFakeWrapperTo = this.fakeWrapperTo;
    let transform = '', borderRadius = '', needTranslateX: number;
    // if(forwards) {]
    const fakeSelectionRect = fakeSelectionWrapper.getBoundingClientRect();
    const fakeRowsRect = this.fakeRowsWrapper.getBoundingClientRect();
    const widthFrom = fakeRowsRect.width;
    const widthTo = fakeSelectionRect.width;

    if(widthFrom !== widthTo) {
      const scale = (widthTo/*  - 8 */) / widthFrom;
      const initTranslateX = (widthFrom - widthTo) / 2;
      needTranslateX = fakeSelectionRect.left - fakeRowsRect.left - initTranslateX;

      if(forwards) {
        transform = `translateX(${needTranslateX}px) scaleX(${scale})`;
        // transform = `translateX(0px) scaleX(${scale})`;

        if(scale < 1) {
          const br = 16;
          borderRadius = '' + (br + br * (1 - scale)) + 'px';
        }
      }
      // scale = widthTo / widthFrom;
    }
    // }

    this.fakeWrapperTo = neededFakeContainer;

    // * the field gives way to a control (selection, Start, Unblock...): the keyboard goes with it, and comes back with it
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

  public async center(animate = false) {
    // While a peer change is in progress the plate must switch instantly —
    // otherwise an animated centering (e.g. from `dialogs_multiupdate`) races
    // `finishPeerChange` and the control plate flickers on chat switch.
    // Captured before the await so it reflects the moment `center` was called.
    const animated = animate && !this.peerChanging;
    return this._center(await this.getNeededFakeContainer(), animated);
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
        this.startParam === startParam &&
        this.toggleControlButtonDisability === toggle;
    });

    this.managers.appMessagesManager.startBot(peerId.toUserId(), undefined, startParam).then(() => {
      if(this.releaseControlButton(toggle, middleware)) {
        this.setStartParam();
      }
    }, (err: ApiError) => {
      // * a start parameter the bot does not take, a block that could not be lifted
      this.releaseControlButton(toggle, middleware);
      toastError(err, 'start bot error');
    });
  };

  /**
   * A control button (Unblock, Start) comes back once its request answers, a refusal included: it is there to be pressed
   * again. Not when the chat, or what the button was for, changed meanwhile
   */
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

    if(membershipAction === 'request') {
      return 'request';
    }

    // Forum topics need a Join action even when ordinary comment threads allow non-members to send.
    if((chat as MTChat.channel).pFlags.join_to_send || !threadId || this.chat.isForumTopic) {
      return 'join';
    }
  }

  /**
   * A broadcast channel the user can't post in — whether a plain subscriber or
   * not subscribed at all. Drives the "can't write" plate (join / mute + gift).
   */
  public async isChannelControlNeeded() {
    if(!this.joinBtn || this.chat.type !== ChatType.Chat || this.chat.peerId.isUser() || this.chat.isMonoforum) {
      return false;
    }

    if(!(this.chat.peer as MTChat.channel)?.pFlags?.broadcast) {
      return false;
    }

    return !(await this.chat.canSend('send_messages'));
  }

  // Nobody can write to the Replies chat — official clients replace the
  // composer with the same Mute/Unmute plate as for channels.
  private isRepliesChat(peerId = this.chat.peerId) {
    return peerId === REPLIES_PEER_ID && this.chat.type === ChatType.Chat;
  }

  // Keeps the channel "can't write" plate's centre button labelled Mute/Unmute.
  private updateChannelMuteButton() {
    if(!this.channelMuteBtn) {
      return;
    }

    const peerId = this.chat.peerId;
    this.managers.appNotificationsManager.isPeerLocalMuted({peerId, respectType: false}).then((muted) => {
      if(this.chat.peerId !== peerId) {
        return;
      }

      this.channelMuteBtn.replaceChildren(i18n(muted ? 'ChatList.Context.Unmute' : 'ChatList.Context.Mute'));
    });
  }

  public async getNeededFakeContainer(startParam = this.startParam) {
    if(this.chat.selection?.isSelecting) {
      return this.fakeSelectionWrapper;
    } else if(
      // startParam !== undefined || // * startParam isn't always should force control container, so it's commented
      // !(await this.chat.canSend()) || // ! WARNING, TEMPORARILY COMMENTED
      this.chat.type === ChatType.Pinned ||
      (this.chat.type === ChatType.Saved && this.chat.threadId !== this.chat.peerId) ||
      await this.chat.isStartButtonNeeded() ||
      this.isReplyInTopicOverlayNeeded() ||
      (this.chat.peerId.isUser() && (this.chat.isUserBlocked || this.chat.isPremiumRequired)) ||
      this.getJoinButtonType() ||
      await this.isChannelControlNeeded() ||
      this.isRepliesChat() ||
      (this.isWelcomeComposer && this.welcomeLimitReached && !this.editMsgId) ||
      (this.frozenBtn && this.chat.appConfig.freeze_since_date && !(await this.chat.canSend()))
    ) {
      return this.controlContainer;
    }
  }

  // public getActiveContainer() {
  //   if(this.chat.selection.isSelecting) {
  //     return this.chat
  //   }
  //   return this.startParam !== undefined ? this.botStartContainer : this.rowsWrapper;
  // }

  // public setActiveContainer() {
  //   const container = this.activeContainer;
  //   const newContainer = this.getActiveContainer();
  //   if(newContainer === container) {
  //     return;
  //   }

  // }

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
    // * the panel is every chat's: this field's only when it opens over it
    if(this.emoticonsDropdown.chatInput === this && this.emoticonsDropdown.getElement().classList.contains('is-under')) {
      this.onEmoticonsUnder();
    }
  };

  /**
   * The emoji panel open under this field - opened there, or moved there by the window's size: the bot's keyboard, which
   * stands there too, is out of it at once, or the field would stand on both meanwhile
   */
  public onEmoticonsUnder() {
    // * in the bot keyboard's place, which goes at once: the panel comes from where the keyboard has the field
    const room = this.chat.handOverChatInputRoom('emoticons');
    this.emoticonsHandedRoom = room !== this.emoticonsUnderHeight;
    this.emoticonsUnderHeight = room;
    this.replyKeyboard?.suspend(false);
  }

  private emoticonsUnderHeight = 0;
  private emoticonsSlide?: Animation;
  private emoticonsClosing = false;
  // * the room it has is the bot keyboard's, left to it (`onEmoticonsUnder`): it goes on from there
  private emoticonsHandedRoom = false;

  /**
   * The emoji panel under this field (a phone's): the room it takes under the field, as the bot keyboard's
   * (`Chat.setChatInputKeyboardHeight`) - the corner buttons on the field go up with it already. It comes up or goes down
   * with the field on it; a change of its size as it stands is at once
   */
  private updateEmoticonsUnder = () => {
    if(this.emoticonsClosing) return;
    const panel = this.emoticonsDropdown.getElement();
    const under = panel.parentElement === this.chatInput && panel.classList.contains('is-under') && panel.offsetHeight > 0;
    const style = under && getComputedStyle(panel);
    const height = under ? panel.offsetHeight + parseFloat(style.marginTop) -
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
    // * a bot keyboard that came while the user had it open: once it is closed, which it is after the event
    if(this.emoticonsDropdown.chatInput === this && !this.emoticonsClosing) queueMicrotask(() => this.replyKeyboard?.resume());
  };

  // * the emoji panel the user has open over or under this field: the panel is every chat's
  public isEmoticonsOpen() {
    return !!this.emoticonsDropdown?.isActive() && this.emoticonsDropdown.chatInput === this;
  }

  public getReadyToSend(callback: () => void) {
    return this.chat.type === ChatType.Scheduled ? (this.scheduleSending(callback), true) : (callback(), false);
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

  public setScheduleTimestamp(timestamp: number, callback: () => void, repeatPeriod?: number) {
    const middleware = this.getMiddleware();
    // * a time already gone is not "now": nothing is sent, the message waits for a time that is to come
    if(refuseScheduleTimeInPast(timestamp)) {
      return;
    }

    this.scheduleDate = timestamp;
    this.scheduleRepeatPeriod = repeatPeriod;
    callback();

    if(this.chat.type !== ChatType.Scheduled && this.chat.type !== ChatType.Stories && timestamp) {
      setTimeout(() => { // ! need timeout here because .forwardMessages will be called after timeout
        if(!middleware()) {
          return;
        }

        PopupElementTsx.getPopups(STICKERS_POPUP_KIND).forEach((popup) => popup.hide());
        this.appImManager.openScheduled(this.chat.peerId);
      }, 0);
    }
  }

  public getMiddleware(...args: Parameters<Chat['bubbles']['getMiddleware']>) {
    return this.chat.bubbles.getMiddleware(...args);
  }

  public scheduleSending = async(
    callback: () => void = this.sendMessage.bind(this, true),
    initDate?: Date,
    initRepeatPeriod?: number
  ) => {
    if(this.ephemeralComposer) {
      toastNew({langPackKey: 'Ephemeral.CantSchedule'});
      return;
    }

    const middleware = this.getMiddleware();
    const canSendWhenOnline = await this.canSendWhenOnline();
    if(!middleware()) {
      return;
    }

    showScheduleSendingPopup({
      initDate,
      onPick: (timestamp, repeatPeriod) => {
        if(!middleware()) {
          return;
        }

        this.setScheduleTimestamp(timestamp, callback, repeatPeriod);
      },
      canSendWhenOnline,
      initRepeatPeriod
    });
  };

  public async setUnreadCount() {
    if(!this.goDownUnreadBadge) {
      return;
    }

    // * the counts of another chat put in are not a change of these, and do not roll - whichever
    // * call puts them in first, the peer's first update or the end of the peer change
    const chatKey = [this.chat.peerId, this.chat.threadId, this.chat.monoforumThreadId].join();

    const dialog = this.chat.monoforumThreadId ?
      await this.managers.monoforumDialogsStorage.getDialogByParent(this.chat.peerId, this.chat.monoforumThreadId) :
      await this.managers.dialogsStorage.getAnyDialog(
        this.chat.peerId,
        this.chat.type === ChatType.Discussion ? undefined : this.chat.threadId
      );

    if(isSavedDialog(dialog)) {
      return;
    }

    assumeType<Partial<Pick<Dialog.dialog,
      | 'unread_count'
      | 'unread_mentions_count'
      | 'unread_reactions_count'
      | 'unread_poll_votes_count'
    >>>(dialog);

    const animate = this.unreadCountChatKey === chatKey;
    this.unreadCountChatKey = chatKey;
    const count = dialog?.unread_count;
    setBadgeCount(this.goDownUnreadBadge, count, undefined, animate);
    const isPeerLocalMuted = await this.managers.appNotificationsManager.isPeerLocalMuted({
      peerId: this.chat.peerId,
      respectType: true,
      threadId: this.chat.threadId
    });
    this.goDownUnreadBadge.classList.toggle('badge-gray', isPeerLocalMuted);

    if(this.goMentionUnreadBadge && this.chat.type === ChatType.Chat) {
      const hasMentions = !!(dialog?.unread_mentions_count && dialog.unread_count);
      setBadgeCount(this.goMentionUnreadBadge, hasMentions ? dialog.unread_mentions_count : 0, undefined, animate);
      this.goMentionBtn.classList.toggle('is-visible', hasMentions);
    }

    if(this.goReactionUnreadBadge && this.chat.type === ChatType.Chat) {
      const hasReactions = !!dialog?.unread_reactions_count;
      setBadgeCount(this.goReactionUnreadBadge, hasReactions ? dialog.unread_reactions_count : 0, undefined, animate);
      this.goReactionBtn.classList.toggle('is-visible', hasReactions);
    }

    if(this.goPollVoteUnreadBadge && this.chat.type === ChatType.Chat) {
      const hasPollVotes = !!dialog?.unread_poll_votes_count;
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
    const trimmed = trimRichText(
      legacyValue?.value ?? value,
      legacyValue?.entities ?? entities
    );

    let draft: DraftMessage.draftMessage;
    if((richMessage || value.length || ignoreEmptyValue) || this.replyToMsgId || this.willSendWebPage) {
      const webPage = this.willSendWebPage as WebPage.webPage;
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
        reply_to: !isBotforumAllChats && replyTo ? {
          _: 'inputReplyToMessage',
          reply_to_msg_id: replyTo.replyToMsgId,
          top_msg_id: this.chat.threadId,
          reply_to_peer_id: replyTo.replyToPeerId,
          monoforum_peer_id: replyTo.replyToMonoforumPeerId,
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

  /**
   * The field as `clearInput` leaves it for the chat's draft to come back: untouched while nothing is written in it. An
   * editor of another schema put in its place (`requireRich`, the composer collapsing after an edit) writes nothing:
   * the field's document is counted across its editors (`getFieldDocumentRevision`)
   */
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
   * The chat a save of the field's draft goes to: the field's owner, while it is the chat open here and the field holds
   * its content - not while the field, cleared to take its draft back, holds nothing of it yet
   */
  private getFieldOwner(): ChatTarget {
    const owner = this.fieldOwner;
    if(!owner || !isSameChatTarget(this.chat, owner)) return;
    if(this.fieldRefill?.()) return;
    return owner;
  }

  public saveDraft() {
    const owner = this.getFieldOwner();
    const isMonoforumParent = this.chat.isMonoforum && !this.chat.monoforumThreadId;
    if(
      !owner ||
      !this.chat.peerId ||
      this.editMsgId ||
      this.suppressDraftSyncForUnsupportedRichMessage ||
      PEER_EXCEPTIONS.has(this.chat.type) ||
      isMonoforumParent
    ) {
      return;
    }

    const {draft, richMessage} = this.getCurrentInputDraft();
    // Hydration and leaving a chat must not publish the received draft back to
    // the server. The UI representation may differ from the server's flags.
    if(this.appliedInputDraft && draftsAreEqual(draft, this.appliedInputDraft.value)) return;
    // * until it is through, the field is ahead of the server
    this.appliedInputDraft = undefined;
    const revision = ++this.draftSaveRevision;
    const generation = this.inputValueGeneration;
    const middleware = this.getMiddleware();
    Promise.resolve(this.managers.appDraftsManager.syncDraft({
      ...owner,
      localDraft: draft,
      inputRichMessage: richMessage?.input
    })).then((saved) => {
      // * the field's last save is the server's draft now, and the field holds what the server has while it holds
      // * what that save carried
      if(saved && middleware() && revision === this.draftSaveRevision && generation === this.inputValueGeneration) {
        this.appliedInputDraft = {value: draft};
      }
    }, noop);
  }

  public mentionUser(peerId: PeerId, isHelper?: boolean) {
    Promise.resolve(this.managers.appPeersManager.getPeer(peerId)).then((peer) => {
      let str = '', entity: MessageEntity;
      const usernames = getPeerActiveUsernames(peer);
      if(usernames[0]) {
        str = '@' + usernames[0];
        // * remember guest bots picked from the mention list so the composer treats the inserted
        // * @guestbot as a plain guest-chat message right away, with no inline-preloader flicker
        if((peer as User.user).pFlags?.bot_guestchat) {
          this.knownGuestBots.add(usernames[0].toLowerCase());
        }
      } else {
        if(peerId.isUser()) {
          str = (peer as User.user).first_name || (peer as User.user).last_name;
        } else {
          str = (peer as MTChat.channel).title;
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
    // this.chat.log.error('Input destroying');

    this.richMessageInput?.destroy();
    this.autocompleteHelperController.destroy();
    this.placeholderParamsMiddlewareHelper.destroy();
    appNavigationController.removeItem(this.inputHelperNavigationItem);
    this.listenerSetter.removeAll();
    this.middlewareHelper.destroy();
    // Tears down the round-video waveform/playback, releases the camera, drops
    // any in-flight recording navigation item, and removes the body-mounted
    // round-preview element.
    this.recordingController?.destroy();
    this.setCurrentHover();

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

  public cleanup(helperToo = true) {
    this.setMessageInputExpanded(false);
    // what is under way in the chat left goes on there, and holds up nothing in the next one
    this.sendingMessage = undefined;
    this.ownSends = [];

    if(this.chat && !this.chat.peerId) {
      this.chatInput.classList.add('hide');
      this.goDownBtn.classList.add('hide');
      // * with the field it stood under, and what closed it with it
      this.replyKeyboard?.toggle(false, false, false);
    }

    cancelSelection();

    this.lastTimeType = 0;
    this.startParam = undefined;

    if(this.toggleControlButtonDisability) {
      this.toggleControlButtonDisability();
      this.toggleControlButtonDisability = undefined;
    }

    if(this.messageInput) {
      this.clearInput();
      helperToo && this.clearHelper();
    }
  }

  /**
   * Whether a draft from elsewhere (the server's, another session's or tab's) may take the field: only while the field
   * holds what the server has (`appliedInputDraft`) - nothing of its own unsaved or on its way there - and no save of
   * its own has gone out since the draft came (`saveRevision`, taken then), as tdesktop takes a cloud draft only
   * over a local one no newer. Kept, the field's older text would be saved over the newer draft on the way out. A
   * message being edited is no draft at all, and messages picked to forward or a post being suggested (its price and
   * schedule) are no part of one: the draft's text coming would take them along
   */
  private canTakeDraftFromElsewhere(saveRevision: number, currentDraft = this.getCurrentInputAsDraft()) {
    const applied = this.appliedInputDraft;
    return saveRevision === this.draftSaveRevision &&
      !!applied && draftsAreEqual(currentDraft, applied.value) &&
      !this.editMsgId && !this.forwarding && !this.suggestedPost;
  }

  public async setDraft(draft?: MyDraftMessage, fromUpdate = true, force = false) {
    if(PEER_EXCEPTIONS.has(this.chat.type)) return false;
    // * the field takes a chat's draft once the chat's opening has given it the field (`clearInput`): till then it holds
    // * the last chat's, and a draft put into it - one from elsewhere, a layout's restore - would be saved for neither.
    // * The opening takes the drafts' latest
    if(this.fieldOwner && !isSameChatTarget(this.fieldOwner, this.chat)) return false;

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

    if(!draft) {
      const isMonoforumParent = this.chat.isMonoforum && !this.chat.monoforumThreadId;

      draft = !isMonoforumParent ?
        await this.managers.appDraftsManager.getDraft(this.chat.peerId, this.chat.threadId || this.chat.monoforumThreadId) :
        undefined;

      if(!isCurrent()) return false;

      if(!draft) {
        this.suppressDraftSyncForUnsupportedRichMessage = false;
        if(force) { // this situation can only happen when sending message with clearDraft
          /* const height = this.chatInput.getBoundingClientRect().height;
          const willChangeHeight = 78 - height;
          this.willChangeHeight = willChangeHeight; */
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
          // * restored with nothing there: the field holds what the server has while it holds nothing
          if(!this.getCurrentInputAsDraft()) this.appliedInputDraft = {value: undefined};
        } else {
          // A composer that holds no draft has nothing to clear, and
          // resetting the field would drop its undo history.
          const currentDraft = this.getCurrentInputAsDraft();
          if(currentDraft && inStepOnArrival && this.canTakeDraftFromElsewhere(saveRevision, currentDraft)) {
            // This is an authoritative clear, not a local edit or a request to
            // restore the draft again while another remote update is arriving.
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
    // * a restore leaves what the user wrote meanwhile; a draft from elsewhere takes the field only while it is in step
    // * with the server, which a save of the field's own coming back never finds: the field is ahead of it till it is through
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

    // * a draft the field does not show leaves it holding nothing of its own: in step for the next one from
    // * elsewhere, while the one not shown stays the server's (`suppressDraftSyncForUnsupportedRichMessage`)
    const keepInStep = () => {
      if(!force) this.appliedInputDraft = {value: this.getCurrentInputAsDraft()};
    };

    // as Android has it: where rich text may not be written, a rich draft is not shown, and it stays
    // on the server until something of the field's own replaces it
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
    const replySet = draftReplyToMsgId && this.initMessageReply({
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

    // the field holds the received draft now: a save the resets before it asked for (`clearHelper`) has nothing
    // of the user's to keep
    this.saveDraftDebounced.clearTimeout();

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

    // * only a channel or a supergroup can be written to as someone else (ChatSendAs.updateManual)
    if(
      this.chat?.isChannel &&
      !this.chat.isMonoforum &&
      (this.chat.type === ChatType.Chat || this.chat.type === ChatType.Discussion)
    ) {
      let firstChange = true;
      // * a replaced one stays on screen with its chat until the next one is put up, and still hears of that chat
      // * (`peer_full_update`): neither who the composer sends as nor the composer's layout is its to set anymore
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

          // do not change placeholder earlier than finishPeerChange does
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

    const profileUnchanged = this.layingOut();
    this.welcomeLimitReached = undefined;

    const {
      forwardElements,
      btnScheduled,
      replyKeyboard,
      sendMenu,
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
      ackedGlobalPrivacy,
      isAnonymousSending
    ] = await Promise.all([
      this.managers.appPeersManager.isBroadcast(peerId),
      this.managers.appPeersManager.isBroadcastGroup(peerId),
      this.managers.appPeersManager.canPinMessage(peerId),
      this.managers.appPeersManager.isBot(peerId),
      this.chat?.canSend('send_messages') || true,
      this.chat?.canSend('send_plain') || true,
      this.getNeededFakeContainer(startParam),
      modifyAckedPromise(this.managers.acknowledged.appProfileManager.getProfileByPeerId(peerId)),
      btnScheduled && !this.chat.threadId ? modifyAckedPromise(this.managers.acknowledged.appMessagesManager.getScheduledMessages(peerId)) : undefined,
      sendAs ? (sendAs.setPeerId(peerId), sendAs.updateManual(true)) : undefined,
      wrapPeerTitle({peerId, onlyFirstName: true}),
      this.chat.isPremiumRequiredToContact(),
      apiManagerProxy.getAppConfig(),
      modifyAckedPromise(this.chat.getAutoDeletePeriod()),
      this.chat.canManageAutoDelete(),
      this.managers.appNotificationsManager.isPeerLocalMuted({peerId, respectType: false}),
      this.btnSendGift ?
        modifyAckedPromise(this.managers.acknowledged.appPrivacyManager.getGlobalPrivacySettings()) :
        undefined,
      this.managers.appMessagesManager.isAnonymousSending(peerId)
    ]);

    // * the placeholder needs the same flags: not asked for again, one after another
    const placeholderParams = this.messageInput ? await this.getPlaceholderParams(canSendPlain, {
      isBroadcast,
      isBroadcastGroup,
      isAnonymousSending
    }) : undefined;

    return () => {
      // * the chat went to another peer before this layout was put up (one laid anew in place): the new peer's layout
      // * puts up the rest, and the Send As control made for it then replaces the one made here
      if(!middleware()) {
        this.destroyReplacedSendAs();
        return;
      }

      const {isMonoforum, canManageDirectMessages, monoforumThreadId} = this.chat;
      // console.warn('[input] finishpeerchange start');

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
      }/*  else if(this.chat.type === 'chat') {
      } */

      if(forwardElements) {
        this.forwardWasDroppingAuthor = false;
        forwardElements.showCaption.checkboxField.setValueSilently(true);
        forwardElements.showSender.checkboxField.setValueSilently(true);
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
      setSendAsCallback?.();
      replyKeyboard?.setPeer(peerId);
      sendMenu?.setPeerParams({peerId, isPaid: !!this.chat.starsAmount});
      this.stopAiSendStyle?.();
      this.aiStyledContent = undefined;
      this.setAiSendStyleKey(this.getChatAiSendStyleKey());

      let haveSomethingInControl = false;
      if(this.chat && this.frozenBtn) {
        const good = !haveSomethingInControl && appConfig.freeze_since_date && !canSend;
        haveSomethingInControl ||= good;
        this.frozenBtn.classList.toggle('hide', !good);
      }

      if(this.chat && this.joinBtn) {
        const type = this.getJoinButtonType();
        const channel = this.chat.peer as MTChat.channel;

        // A broadcast channel OR gigagroup the user can't post in: not subscribed
        // -> Subscribe/Join (primary filled), subscribed -> Mute (transparent).
        // Regular megagroups keep using getJoinButtonType(). The Replies chat
        // always gets Mute.
        const cantPost = (isBroadcast || isBroadcastGroup) && !canSend &&
          this.chat.type === ChatType.Chat && !peerId.isUser() && !this.chat.isMonoforum;
        const showJoin = !!type || (cantPost && !!channel?.pFlags?.left);
        const showMute = (cantPost && !channel?.pFlags?.left) || this.isRepliesChat(peerId);
        const good = !haveSomethingInControl && (showJoin || showMute);
        haveSomethingInControl ||= good;

        this.joinBtn.classList.toggle('hide', !(good && showJoin));
        if(good && showJoin) {
          // "Subscribe" for a broadcast channel; "Join" for a group you must
          // join before you can post (regular group OR gigagroup).
          const joinKey: LangPackKey = type === 'request' ?
            'ChannelJoinRequest' :
            isBroadcast ? 'Chat.Subscribe' : 'ChannelJoin';
          this.joinBtn.replaceChildren(i18n(joinKey));
        }

        this.channelMuteBtn.classList.toggle('hide', !(good && showMute));
        if(good && showMute) {
          // Synchronous initial label (no flash); live toggles are handled by
          // the dialog_notify_settings listener -> updateChannelMuteButton().
          this.channelMuteBtn.replaceChildren(i18n(peerMuted ? 'ChatList.Context.Unmute' : 'ChatList.Context.Mute'));
        }

        // Channel "can't write" plate: write-in-direct (only when the channel
        // has a linked direct-messages chat) on the left, gift on the right.
        // Both are channel-only — a gigagroup or megagroup join just shows the
        // centre button.
        const hasDirect = !!(good && channel?.linked_monoforum_id);
        const hasGift = good && isBroadcast;
        this.directControlBtn.classList.toggle('hide', !hasDirect);
        this.giftControlBtn.classList.toggle('hide', !hasGift);
        this.controlPlate.classList.toggle(CHAT_INPUT_PLATE_SINGLE_CLASS, !hasDirect && !hasGift);
      }

      if(this.chat && this.welcomeLimitPlate) {
        // the plate's only occupant in this section, shown once the limit turns out to be reached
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
        const good = !haveSomethingInControl && this.chat.type === ChatType.Saved;
        haveSomethingInControl ||= good;
        if(good) {
          const savedPeerId = this.chat.threadId;
          const peer = apiManagerProxy.getPeer(savedPeerId);
          const key: LangPackKey = (peer as MTChat.channel).pFlags.broadcast ? 'OpenChannel2' : (savedPeerId.isUser() ? ((peer as User.user).pFlags.bot ? 'BotWebViewOpenBot' : 'OpenChat') : 'OpenGroup2');
          const span = i18n(key);
          this.openChatBtn.querySelector('.i18n').replaceWith(span);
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
          args: [peerTitleShort, this.onlyPremiumBtnText.args[1]]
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

      if(this.btnSendGift) {
        // Default to hidden so the previous chat's state never leaks.
        // Cached acked.result → callbackify fires synchronously inside
        // this render closure (same tick as the hide above → no visible
        // flicker, button settles into the correct state immediately).
        // Cold first-load → async toggle once both fetches resolve.
        this.btnSendGift.classList.add('hide');
        if(this.giftButtonBasePeerEligible(peerId) && !isBot) {
          callbackify(ackedPeerFull.result, (peerFull) => {
            if(!middleware()) return;
            callbackify(ackedGlobalPrivacy.result, (globalPrivacy) => {
              if(!middleware()) return;
              this.btnSendGift.classList.toggle('hide', !this.shouldShowGiftButton(peerFull as UserFull.userFull, globalPrivacy));
            });
          });
        }
      }

      haveSomethingInControl ||= this.chat.isBotforum && this.chat.canManageBotforumTopics;

      this.botStartBtn.classList.toggle('hide', haveSomethingInControl);

      // * the saved draft, back in the field
      let draftRestored: Promise<unknown>;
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

      // * testing
      // this.startParam = this.appPeersManager.isBot(peerId) ? '123' : undefined;

      this.startParam = startParam;

      const applyLayout = () => {
        this.messageInputField?.measureHeight(undefined, true);
        this._center(neededFakeContainer, false);
        // * the chat opens with its bot's keyboard, as on iOS and Android: at once, as the rest of it - once a draft
        // * it has is in the field, over which it does not
        if(replyKeyboard) Promise.resolve(draftRestored).then(() => middleware() && replyKeyboard.autoShow(false), noop);
      };
      if(options.deferInputLayout) options.deferInputLayout(applyLayout);
      else applyLayout();

      this.setStarsAmount(this.chat?.starsAmount); // should reset when undefined

      this.inputState.set({
        isMonoforumAllChats: isMonoforum && canManageDirectMessages && !monoforumThreadId,
        isReplying: !!this.helperType
      });

      this.laidOut(peerId, profileUnchanged);
      this.refreshStreamStoppable();
      // after the chat is shown, never on its way: the count comes with the list
      if(this.isWelcomeComposer) void this.updateWelcomeMessagesLimit(true);
      // console.warn('[input] finishpeerchange ends');
    };
  }

  private updateOffset(
    type: ChatInput['hasOffset']['type'],
    forwards: boolean,
    skipAnimation?: boolean,
    useRafs?: number,
    applySameType?: boolean // ! WARNING
  ) {
    const prevOffset = this.hasOffset;
    const newOffset: ChatInput['hasOffset'] = {type, forwards};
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
      !!disallowed.disallow_premium_gifts &&
      !!disallowed.disallow_stargifts_from_channels;
    if(allDisallowed) return false;
    const ownDisplay = !!globalPrivacy?.pFlags.display_gifts_button;
    const peerDisplay = !!userFull.pFlags.display_gifts_button;
    return ownDisplay || peerDisplay;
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

  /** The composer starts laying out for a chat: whether the chat's profile is still the one the layout reads */
  private layingOut() {
    this.peerChanging = true;
    return this.profileLayouts.get();
  }

  /**
   * The composer is laid out for the chat: a bot's profile that changed under it after this layout had begun is drawn
   * now - also when another layout of the chat, begun meanwhile, is done before it and has drawn it already
   */
  private laidOut(peerId: PeerId, profileUnchanged: Middleware) {
    this.peerChanging = false;
    this.laidOutPeerId = peerId;
    if(!profileUnchanged() && this.profileChangedPeerId === peerId) {
      void this.refreshBotCommands(peerId);
    }
  }

  /**
   * The bot's commands or menu button changed while its chat is open (updateBotCommands, updateBotMenuButton). Not before
   * the composer is laid out for it: until then it shows the chat being left, and the layout draws them from the profile
   * it read - one that changed after that read is drawn once the layout is done (laidOut)
   */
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
    // * in the language shown now, whatever else is drawn
    this.botCommandsToggle.setAttribute('aria-label', botMenuButton?.text || I18n.format('Chat.BotCommands', true));
    // * what the composer shows already (the layout's own read of the profile heard again, or another part of it changed):
    // * nothing is drawn again
    if(hasBotCommands === this.hasBotCommands && deepEqual(botMenuButton, this.botMenuButton)) {
      return;
    }

    this.hasBotCommands = hasBotCommands;
    this.botMenuButton = botMenuButton;
    // * the open list closes when a menu button takes its place, or when the bot has no commands left for it to show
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
    const show = isNeeded && (isInputEmpty || !!botMenuButton);
    // * one going while it holds a keyboard user's focus (the bot took its last command or its menu button away) gives
    // * the focus to the field, not to the page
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
      const width = Math.ceil(getTextWidth(botMenuButton.text, FontFull));
      this.newMessageWrapper.style.setProperty('--commands-size', `calc(min(${width}px, 50vw - 60px) + ${24 + 20 + 6}px)`);
    } else {
      // this.newMessageWrapper.style.setProperty('--commands-size', `38px`);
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
    isAnonymousSending: boolean
  }): Promise<Parameters<ChatInput['updateMessageInputPlaceholder']>[0]> {
    this.placeholderParamsMiddlewareHelper.clean();
    canSend ??= await this.chat.canSend('send_plain');
    const {peerId, threadId, isForum, type} = this.chat;
    let key: LangPackKey, args: FormatterArguments, inputStarsCountEl: HTMLElement;
    // * where the field only asks for a message, a bot's keyboard may ask in its words (`updateKeyboardPlaceholder`) - not
    // * over what it cannot take, what it is for instead (a template, a thread to choose) or what a message costs, which
    // * is said before it is sent (Android)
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
      key = 'ChannelBroadcast';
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
      // * a reply that costs Stars shows its price below instead, over the stealth mode countdown too:
      // * as Android has it, what a message costs is said before it is sent
      const stealthModeActiveUntilDate = this.chat.stealthMode?.active_until_date || 0;
      // * the date is the server's: what is left of it is told by the server's clock, as it is at each tick
      const getStealthModeLeft = () => stealthModeActiveUntilDate - getServerTime();
      if(getStealthModeLeft() > 0) {
        const {element, dispose} = slowModeTimer(getStealthModeLeft);
        key = 'Stories.StealthMode.Placeholder';
        args = [element];
        this.placeholderParamsMiddlewareHelper.get().onClean(dispose);
      } else {
        // * a group's story is answered in the group, for everyone there to read
        key = peerId.isUser() ? 'Story.ReplyPlaceholder' : 'Story.CommentPlaceholder';
      }
    } else if(isForum && type === ChatType.Chat && !threadId) {
      const topic = await this.managers.dialogsStorage.getForumTopic(peerId, GENERAL_TOPIC_ID);
      if(topic) {
        key = 'TypeMessageIn';
        args = [wrapEmojiText(topic.title)];
      } else {
        key = 'Message';
      }

      yieldsToKeyboard = true;
    } else if(this.chat.starsAmount) {
      key = 'PaidMessages.MessageForStars';
      const starsElement = document.createElement('span');
      const span = inputStarsCountEl = document.createElement('span');
      starsElement.append(Icon('star', 'input-message-placeholder-stars'), span);

      args = [starsElement];
    } else {
      key = 'Message';
      yieldsToKeyboard = true;
    }

    return {key, args, inputStarsCountEl, yieldsToKeyboard};
  }

  public updateMessageInputPlaceholder(params: {
    key: LangPackKey,
    args?: FormatterArguments,
    inputStarsCountEl?: HTMLElement,
    yieldsToKeyboard?: boolean
  }) {
    // console.warn('[input] update placeholder');
    // const i = I18n.weakMap.get(this.messageInput) as I18n.IntlElement;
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

  /**
   * The field's placeholder: its own words, or a bot's keyboard's while they apply (`ReplyKeyboard.getPlaceholder`),
   * as desktop and Android have them - not while a message is edited, nor where the field says more than that it asks
   * for a message (`yieldsToKeyboard`). The field's own wait under the bot's as the placeholder's, put back once they go
   */
  public updateKeyboardPlaceholder() {
    const element = this.messageInputField?.placeholder;
    const i = element && I18n.weakMap.get(element) as I18n.IntlElement;
    const params = this.placeholderParams;
    if(!i || !params) {
      return;
    }

    const {key, args = [], inputStarsCountEl, yieldsToKeyboard} = params;
    const text = yieldsToKeyboard && !this.editMsgId ?
      this.replyKeyboard?.getPlaceholder(this.replyToMsgId, this.replyToPeerId) :
      undefined;
    if(text) {
      i.key = key;
      i.args = args;
      const span = this.keyboardPlaceholderElement ??= document.createElement('span');
      // * the bot's words, in their own direction
      span.dir = 'auto';
      if(text !== this.keyboardPlaceholder) span.replaceChildren(wrapEmojiText(text));
      if(span.parentElement !== element) element.replaceChildren(span);
    } else if(this.keyboardPlaceholder) {
      i.update({key, args});
    } else if(!i.compareAndUpdateBool({key, args})) {
      return;
    }

    this.keyboardPlaceholder = text;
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
  }

  public updateMessageInput(
    canSend: boolean,
    canSendPlain: boolean,
    placeholderParams: Parameters<ChatInput['updateMessageInputPlaceholder']>[0],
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
      void chatInput.offsetLeft; // reflow
      chatInput.classList.remove('no-transition');
    }

    const isEditingAndLocked = canSend && !canSendPlain && this.restoreInputLock;
    let draftRestored: Promise<unknown>;

    !isEditingAndLocked && this.updateMessageInputPlaceholder(placeholderParams);

    if(isEditingAndLocked) {
      this.restoreInputLock = () => {
        this.updateMessageInputPlaceholder(placeholderParams);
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
        this.managers.appDraftsManager.setDraft(this.chat.peerId, undefined, text, entities);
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

  private notifyChatInputHeight() {
    const baseHeight = CHAT_INPUT_BASE_HEIGHT;
    const helperPx = this.helperVisible ? 48 : 0;
    const collapsedHeight = Math.max(baseHeight, this.messageInputNaturalHeight + 8) + helperPx;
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
          // this.messageInput.focus();
          return;
        }

        if(!this.chat.isStandalone) {
          // * the blur it makes on the way is not the device's keyboard going (`focusout` below): the tap brings it
          this.blurringByTap = true;
          try {
            this.appImManager.selectTab(APP_TABS.CHAT); // * set chat tab for album orientation
          } finally {
            this.blurringByTap = false;
          }
        }
        // this.saveScroll();
      }, {listenerSetter: this.listenerSetter});

      // * the device's keyboard put away with the field still focused (Android's back, which blurs nothing - the window
      // * keeps its size, the visual viewport alone grows): the bot's comes back in its place, as on a blur (`focusout`
      // * below). Told from a zoom and a turn of the screen by the same scale and window
      const viewport = window.visualViewport;
      if(viewport) {
        // * grown from its lowest since, over as many resizes as the keyboard takes to go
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

      /* this.listenerSetter.add(window)('resize', () => {
        this.restoreScroll();
      }); */

      /* if(isSafari) {
        this.listenerSetter.add(this.messageInput)('mousedown', () => {
          window.requestAnimationFrame(() => {
            window.requestAnimationFrame(() => {
              emoticonsDropdown.toggle(false);
            });
          });
        });
      } */
    }

    /* this.listenerSetter.add(this.messageInput)('beforeinput', (e: Event) => {
      // * validate due to manual formatting through browser's context menu
      const inputType = (e as InputEvent).inputType;
      //console.log('message beforeinput event', e);

      if(inputType.indexOf('format') === 0) {
        //console.log('message beforeinput format', e, inputType, this.messageInput.innerHTML);
        const markdownType = inputType.split('format')[1].toLowerCase() as MarkdownType;
        if(this.applyMarkdown(markdownType)) {
          cancelEvent(e); // * cancel legacy markdown event
        }
      }
    }); */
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
      // this.updateSendBtn();

      if((this.chat.type === ChatType.Chat || this.chat.type === ChatType.Discussion) &&
        this.chat.bubbles.scrollable.loadedAll.bottom) {
        this.managers.appMessagesManager.readAllHistory(this.chat.peerId, this.chat.threadId);
      }

      this.onFocusChange?.(true);
    });

    this.listenerSetter.add(this.messageInput)('focusout', () => {
      // this.updateSendBtn();

      this.onFocusChange?.(false);
      // * the device's keyboard gone, the bot's comes back in its place if it would open by itself - a persistent
      // * one always does (iOS, Android)
      if(IS_TOUCH_SUPPORTED && !this.blurringByTap) this.replyKeyboard?.autoShow();
    });
  }

  public canSendPlain() {
    // * the AI editor's request locks the field for a while, which the chat's rights have nothing to do with
    const editable = this.stopAiSendStyle ? this.editableBeforeAiSendStyle : this.messageInput.isContentEditable;
    return editable && !this.chatInput.classList.contains('is-hidden');
  }

  public async isSendingConfirmed() {
    return !this.confirmSending || await this.confirmSending();
  }

  // * for a send that goes at once: it waits only for what there is to ask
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

  /**
   * The attach menu's Poll, and a bot keyboard asking for one (layer 229's `buttonTypeRequestPoll`),
   * whose `quiz` fixes which kind of poll it will be.
   */
  public async openPollCreation(options: {quiz?: boolean} = {}) {
    if(this.ephemeralComposer) {
      return;
    }

    const pollsAction: ChatRights = 'send_polls';

    if(!(await this.chat.canSend(pollsAction))) {
      toastNew({langPackKey: POSTING_NOT_ALLOWED_MAP[pollsAction]});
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

    if(this.ephemeralComposer) {
      return;
    }

    openCreatePollPopup({
      isBroadcast: this.chat.isBroadcast,
      supportedMediaTypes: supportedMediaTypes,
      quiz: options.quiz,
      onSubmit: async(payload) => {
        if(this.ephemeralComposer) {
          return;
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
          if(!(await this.chat.canSend(right))) {
            toastNew({langPackKey: POSTING_NOT_ALLOWED_MAP[right]});
            return;
          }
        }

        if(this.ephemeralComposer) {
          return;
        }

        const sendingParams = this.chat.getMessageSendingParams();

        const preparedPaymentResult = await this.chat.input.paidMessageInterceptor.prepareStarsForPayment(1);
        if(preparedPaymentResult === PAYMENT_REJECTED) return;

        sendingParams.confirmedPaymentResult = preparedPaymentResult;

        await this.managers.appPollsManager.sendPollMessage(sendingParams, payload);
      }
    }, SolidJSHotReloadGuardProvider);
  }

  public getEphemeralSendingParams(): Pick<MessageSendingParams, 'ephemeral' | 'ephemeralReceiverId'> {
    if(!this.ephemeralComposer) {
      return;
    }

    return {
      ephemeral: true,
      ephemeralReceiverId: this.ephemeralCommandReceiverId
    };
  }

  public getEphemeralSendingSnapshot(): MessageSendingParams {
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

    if(ephemeralComposer && this.lastTimeType) {
      this.lastTimeType = 0;
      this.managers.appMessagesManager.setTyping(
        this.chat.peerId,
        {_: 'sendMessageCancelAction'},
        undefined,
        this.chat.threadId
      );
    }

    if(ephemeralComposer && this.inlineHelper) {
      this.inlineHelper.toggle(true, true);
      this.checkInlineAutocomplete('', false);
    }
  }

  public onMessageInput = (e?: Event, suppressDraftSync = false) => {
    // * validate due to manual formatting through browser's context menu
    /* const inputType = (e as InputEvent).inputType;
    console.log('message input event', e);
    if(inputType === 'formatBold') {
      console.log('message input format', this.messageInput.innerHTML);
      cancelEvent(e);
    }

    if(!isSelectionSingle()) {
      alert('not single');
    } */

    if(!e) this.richMessageInput?.sync();

    // console.log('messageInput input', this.messageInput.innerText);
    // const value = this.messageInput.innerText;
    const {value: richValue, entities: markdownEntities1, caretPos} = getRichValueWithCaret(this.messageInputField.input);

    // const entities = parseEntities(value);
    const [value, markdownEntities] = parseMarkdown(richValue, markdownEntities1, true);
    const entities = mergeEntities(markdownEntities, parseEntities(value));
    this.updateEphemeralComposer(richValue);

    this.throttledSetMessageCountToBadgeState(richValue);


    this.processWebPage(richValue, entities);

    const isUserInput = !!(e?.isTrusted || (e as ChatInputEditorInputEvent)?.chatInputEditorUserInput);

    const isEmpty = !richValue.trim();
    if(isEmpty) {
      if(this.lastTimeType) {
        this.managers.appMessagesManager.setTyping(this.chat.peerId, {_: 'sendMessageCancelAction'}, undefined, this.chat.threadId);
      }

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
      const time = Date.now();
      if(!this.ephemeralComposer && !this.isWelcomeComposer && (time - this.lastTimeType) >= 6000 && isUserInput) {
        this.lastTimeType = time;
        this.managers.appMessagesManager.setTyping(this.chat.peerId, {_: 'sendMessageTypingAction'}, undefined, this.chat.threadId);
      }

      this.botCommands?.toggle(true);
    }

    if(this.botCommands) {
      this.updateBotCommandsToggle();
    }

    if(isUserInput) this.acceptUserEditOverUnsupportedRichMessageDraft();

    if(!this.editMsgId && !this.processingDraftMessage && !suppressDraftSync) {
      if((e as ChatInputEditorInputEvent)?.chatInputEditorStructuralChange) {
        this.saveDraftDebounced.clearTimeout();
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
    message: Message.message | DraftMessage.draftMessage = this.processingDraftMessage || this.editMessage
  ) {
    const editMedia = this.editMessage?.media;
    const canUseNativeRichMessage = !this.editMessage || !editMedia || editMedia._ === 'messageMediaWebPage';
    if(canUseNativeRichMessage && this.messageInputEditor?.getMode() === 'rich' && !this.messageInputEditor.isEmpty()) {
      const hadWebPage = !!(this.lastUrl || this.willSendWebPage || this.getWebPagePromise);
      this.lastUrl = '';
      this.getWebPagePromise = undefined;
      this.willSendWebPage = null;
      this.noWebPage = true;
      // Do not replace an edit/reply helper while suppressing its nested preview.
      if(hadWebPage && !this.helperType) this.clearHelper();
      return;
    }

    const messageMedia = message?.media;
    const invertMedia = message?.pFlags?.invert_media;
    const webPageUrl = messageMedia?._ === 'inputMediaWebPage' ?
      messageMedia.url :
      ((messageMedia as MessageMedia.messageMediaWebPage)?.webpage as WebPage.webPage)?.url;
    const urlEntities: Array<MessageEntity.messageEntityUrl | MessageEntity.messageEntityTextUrl> =
      (!messageMedia || webPageUrl) &&
      entities.filter((e) => e._ === 'messageEntityUrl' || e._ === 'messageEntityTextUrl') as any;
    if(!urlEntities?.length) {
      if(this.lastUrl) {
        this.lastUrl = '';
        delete this.noWebPage;
        this.willSendWebPage = null;

        if(this.helperType) {
          this.helperFunc();
        } else {
          this.clearHelper();
        }
      }

      return;
    }

    let foundUrl = webPageUrl;
    if(!foundUrl) for(const entity of urlEntities) {
      let url: string;
      if(entity._ === 'messageEntityTextUrl') {
        url = entity.url;
      } else {
        url = richValue.slice(entity.offset, entity.offset + entity.length);

        if(!(url.includes('http://') || url.includes('https://'))) {
          continue;
        }
      }

      foundUrl = url;
      break;
    }

    if(this.lastUrl === foundUrl) {
      return;
    }

    if(!foundUrl) {
      if(this.willSendWebPage) {
        this.onHelperCancel();
      }

      return;
    }

    this.lastUrl = foundUrl;
    const oldWebPage = webPageUrl;
    const promise = this.getWebPagePromise = Promise.all([
      this.managers.appWebPagesManager.getWebPage(foundUrl),
      this.chat.canSend('embed_links')
    ]).then(([webPage, canEmbedLinks]) => {
      if(this.getWebPagePromise !== promise || this.lastUrl !== foundUrl) return;
      this.getWebPagePromise = undefined;
      if(webPage?._  === 'webPage' && canEmbedLinks) {
        const newReply = this.setTopInfo({
          type: 'webpage',
          callerFunc: () => {},
          title: webPage.site_name || webPage.title || 'Webpage',
          subtitle: webPage.description || webPage.url || ''
        });

        this.setCurrentHover(this.webPageHover, newReply);
        delete this.noWebPage;
        this.willSendWebPage = webPage;

        if(this.webPageElements) {
          const positionElement = oldWebPage && invertMedia ? this.webPageElements.above : this.webPageElements.below;
          positionElement.checkboxField.checked = true;

          const sizeElement = oldWebPage && (messageMedia as MessageMedia.messageMediaWebPage).pFlags.force_small_media ? this.webPageElements.smaller : this.webPageElements.larger;
          sizeElement.checkboxField.checked = true;

          const sizeGroupContainer = sizeElement.element.parentElement;
          sizeGroupContainer.classList.toggle('hide', !webPage.pFlags.has_large_media);
        }

        this.webPageOptions = {
          optional: true,
          ...(oldWebPage ? {
            smallMedia: oldWebPage && (messageMedia as MessageMedia.messageMediaWebPage).pFlags.force_small_media || undefined,
            largeMedia: oldWebPage && (messageMedia as MessageMedia.messageMediaWebPage).pFlags.force_large_media || undefined
          } : {})
        };
      } else if(this.willSendWebPage) {
        this.onHelperCancel();
      }
    });
  }

  public insertAtCaret(insertText: string, insertEntity?: MessageEntity, isHelper = true, replaceText?: string) {
    if(!this.canSendPlain()) {
      toastNew({
        langPackKey: POSTING_NOT_ALLOWED_MAP['send_plain']
      });
      return;
    }

    RichInputHandler.getInstance().makeFocused(this.messageInput);

    const {value: fullValue, caretPos} = getRichValueWithCaret(this.messageInput);
    const pos = caretPos >= 0 ? caretPos : fullValue.length;
    const prefix = fullValue.substr(0, pos);

    const matches = isHelper ? prefix.match(ChatInput.AUTO_COMPLETE_REG_EXP) : null;

    const matchIndex = matches ? matches.index + (matches[0].length - matches[2].length) : prefix.length;

    if(isHelper && caretPos !== -1) {
      const replaceFrom = replaceText === undefined ? matchIndex : Math.max(0, pos - replaceText.length);
      this.messageInputEditor.replaceTextRange(
        replaceFrom,
        pos,
        insertText,
        insertEntity ? [insertEntity] : undefined
      );
    } else {
      this.messageInputEditor.replaceSelection(insertText, insertEntity ? [insertEntity] : undefined);
    }
  }

  public onEmojiSelected = (emoji: ReturnType<typeof getEmojiFromElement>, autocomplete: boolean, replaceText?: string) => {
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

  // * finds a regular emoji ending exactly at the caret. for a lone whole-input emoji this fires
  // * alongside the stickers helper (registered as siblings) so both panels can be visible.
  // * skips when the same range is also covered by a custom-emoji entity — that means the user
  // * has already picked a custom variant and re-suggesting would be redundant
  private getCustomEmojiSuggestionEmoticon(value: string, entities: MessageEntity[]) {
    const emojiEntity = entities.find((entity) =>
      entity._ === 'messageEntityEmoji' &&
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
    // return;

    const hadValue = value !== undefined;
    if(!hadValue) {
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

    value = value.slice(0, caretPos);

    if(this.previousQuery === value) {
      return;
    }

    this.previousQuery = value;

    const foundHelpers = new Set<AutocompleteHelper>();

    // * suggest custom emoji for a regular emoji typed right before the caret. this can coexist
    // * with the stickers helper when the input is a lone whole-input emoji (they're siblings)
    const customEmojiEmoticon = this.chat.appSettings.emoji.suggest && this.getCustomEmojiSuggestionEmoticon(value, entities);
    if(customEmojiEmoticon) {
      foundHelpers.add(this.emojiHelper);
      this.emojiHelper.checkEmoticon(customEmojiEmoticon);
    }

    const matches = value.match(ChatInput.AUTO_COMPLETE_REG_EXP);
    if(matches) {
      const entity = entities[0];

      let query = matches[2];
      const firstChar = query[0];

      if(
        this.stickersHelper &&
        this.chat.appSettings.stickers.suggest !== 'none' &&
        await this.chat.canSend('send_stickers') &&
        (entity?._ === 'messageEntityEmoji' || entity?._ === 'messageEntityCustomEmoji') &&
        entity.length === value.length &&
        !entity.offset
      ) {
        foundHelpers.add(this.stickersHelper);
        this.stickersHelper.checkEmoticon(value);
      } else if(!foundHelpers.size && firstChar === '@') { // mentions
        const topMsgId = this.chat.threadId ? getServerMessageId(this.chat.threadId) : undefined;
        // * only offer guest bots (bot_guestchat) when @ is at the very start of the message, like
        // * inline bots, and not in channels/monoforums where guest-chat sending isn't available
        const fromStart = !matches[1];
        const includeGuestBots = fromStart && this.canSendGuestChat();
        const result = this.mentionsHelper.checkQuery(
          query,
          this.chat.peerId.isUser() ? NULL_PEER_ID : this.chat.peerId,
          topMsgId,
          this.globalMentions,
          includeGuestBots
        );
        if(result) {
          foundHelpers.add(this.mentionsHelper);
        }
      } else if(!foundHelpers.size && !matches[1] && firstChar === '/') { // commands
        if(this.commandsHelper && await this.commandsHelper.checkQuery(query, this.chat.peerId)) {
          foundHelpers.add(this.commandsHelper);
        }
      } else if(!foundHelpers.size && this.chat.appSettings.emoji.suggest) { // emoji
        query = query.replace(/^\s*/, '');
        // * skip when the input ends with an emoji entity — regular emoji is handled by the
        // * emoticon-suggestion path above, custom emoji needs no suggestions at all
        const hasEmojiEntityAtEnd = entities.some((e) =>
          (e._ === 'messageEntityEmoji' || e._ === 'messageEntityCustomEmoji') &&
          (e.offset + e.length) === value.length
        );
        // * gate the SharedWorker emoji search: an explicit `:foo` query always searches, but a
        // * bare-word query (typing prose) is only searched once it can match the keyword index
        // * (minChars=2) — a 1-char bare token can never yield a result, so skip the round-trip.
        if(!hasEmojiEntityAtEnd && !value.match(/^\s*:(.+):\s*$/) && !value.match(/:[;!@#$%^&*()\-=|]/) && isPlausibleEmojiQuery(query, firstChar)) {
          foundHelpers.add(this.emojiHelper);
          this.emojiHelper.checkQuery(query, firstChar);
        }
      }
    }

    // a welcome message cannot be an inline bot's result (desktop turns inline bots off there)
    const noInline = this.ephemeralComposer || this.isWelcomeComposer;
    let canSendInline: boolean;
    if(!noInline && !foundHelpers.size) {
      canSendInline = await this.chat.canSend('send_inline');
    }

    const inlineResult = !noInline &&
      this.checkInlineAutocomplete(value, canSendInline, foundHelpers.values().next().value);
    if(inlineResult === this.inlineHelper) {
      foundHelpers.add(this.inlineHelper);
    }

    this.autocompleteHelperController.hideOtherHelpers(foundHelpers);
  }

  // * guest-chat messages (a message that begins with a guest bot's @username) can be sent
  // * everywhere except broadcast channels and monoforums
  private canSendGuestChat() {
    return !this.chat.isBroadcast && !this.chat.isMonoforum;
  }

  private checkInlineAutocomplete(value: string, canSendInline: boolean, foundHelper?: AutocompleteHelper): AutocompleteHelper {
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
      const inlineMatch = matchInlineBotQuery(value);
      // * a leading @guestbot is not an inline query — it's a plain, sendable guest-chat message,
      // * so keep the composer in normal send mode instead of opening the inline results panel
      if(inlineMatch && !(allowGuestChat && this.knownGuestBots.has(inlineMatch[1].toLowerCase()))) {
        const username = inlineMatch[1];
        const query = value.slice(inlineMatch[0].length);
        needPlaceholder = inlineMatch[0].length === value.length;

        foundHelper = this.inlineHelper;

        if(!this.btnPreloader) {
          this.btnPreloader = this.createButtonIcon('none btn-preloader float show disable-hover', {noRipple: true});
          this.btnPreloader.tabIndex = -1;
          this.btnPreloader.setAttribute('aria-hidden', 'true');
          putPreloader(this.btnPreloader, true);
          this.inputMessageContainer.parentElement.insertBefore(this.btnPreloader, this.inputMessageContainer.nextSibling);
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
            // * a guest bot was resolved for the first time — remember it so the next keystroke
            // * skips the inline path entirely, and drop back to normal send mode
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
    emoticonsDropdown: _emoticonsDropdown
  }: {
    peerId: PeerId,
    managers: AppManagers,
    element: HTMLElement,
    container?: HTMLElement,
    sendingFew?: boolean,
    textOverflow?: boolean,
    emoticonsDropdown?: EmoticonsDropdown
  }) {
    if(peerId.isUser()) {
      return false;
    }

    _emoticonsDropdown ??= emoticonsDropdown;
    const chatId = peerId.toChatId();
    const chat = await managers.appChatsManager.getChat(chatId) as MTChat.channel;

    // * the creator and the admins are not held by slow mode, as on the server and in tdesktop
    if(!chat.pFlags.slowmode_enabled || chat.pFlags.creator || chat.admin_rights) {
      return false;
    }

    let textElement: HTMLElement, onClose: () => void;
    if(textOverflow) {
      textElement = i18n('SlowmodeSendErrorTooLong');
    } else if(sendingFew) {
      textElement = i18n('SlowmodeSendError');
    } else if(await managers.appMessagesManager.hasOutgoingMessage(peerId)) {
      textElement = i18n('SlowmodeSendError');
    } else {
      const chatFull = await managers.appProfileManager.getChatFull(chatId) as ChatFull.channelFull;
      // * a booster sends without waiting, as tdesktop has it; the other slow mode limits still hold
      if(await managers.appChatsManager.isRestrictionLiftedByBoosts(chatId)) {
        return false;
      }

      const getLeftDuration = () => Math.max(0, (chatFull.slowmode_next_send_date || 0) - getServerTime());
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
      textElement,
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
      managers: this.managers
    };
  }

  public showSlowModeTooltipIfNeeded(options: Partial<Parameters<typeof ChatInput['showSlowModeTooltipIfNeeded']>[0]> = {}) {
    return ChatInput.showSlowModeTooltipIfNeeded({
      ...this.getDefaultParamsForSlowModeTooltip(),
      ...options
    });
  }

  private onBtnSendClick = async(e: Event) => {
    cancelEvent(e);

    // * the AI editor is rewriting what is about to go: the press stops it, and the message stays in the field
    if(this.stopAiSendStyle) {
      this.stopAiSendStyle();
      return;
    }

    // This click is the release of a long-press that already opened the
    // record-mode menu — swallow it so it doesn't also start a recording.
    if(this.recordingController.consumeLongPressSuppression()) {
      return;
    }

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
    } else {
      // Empty input + not recording: LMB starts recording in the active media
      // type. Switching voice ↔ video is done via the button's context menu
      // (right-click / long-press), not by clicking.
      this.recordingController.startActive();
    }
  };

  /**
   * The user's own cancel of the helper - its button, its menu, Escape - not the app's clearing it (after a send, a
   * message gone): a force reply's answer dropped so is not set again (`ReplyKeyboard.onReplyDropped`). A link's
   * preview over the reply is what such a cancel takes away, the reply staying
   */
  private onHelperCancelByUser = (e?: Event) => {
    if(this.helperType === 'reply' && !this.willSendWebPage) {
      this.replyKeyboard?.onReplyDropped(this.replyToMsgId, this.replyToPeerId);
    }

    return this.onHelperCancel(e);
  };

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
        await this.helperFunc();
        this.willSendWebPage = null; // * in case a new one has been fetched meanwhile
      }

      // * restore values
      this.lastUrl = lastUrl;
      this.noWebPage = true;

      if(needReturn) return;
    }

    if(this.helperType === 'edit' && !force) {
      const message = this.editMessage;
      const draft = this.getCurrentInputAsDraft(true);
      if(draft) {
        delete draft.pFlags.no_webpage;
      }

      const replyTo = message.reply_to?._ === 'messageReplyHeader' ? message.reply_to : undefined;
      const messageMedia = message?.media?._ === 'messageMediaWebPage' ? message.media : undefined;
      const hasLargeMedia = (messageMedia?.webpage as WebPage.webPage)?.pFlags?.has_large_media;
      const originalDraft: DraftMessage.draftMessage = {
        _: 'draftMessage',
        date: draft?.date,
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
        },
        reply_to: replyTo && {
          _: 'inputReplyToMessage',
          reply_to_msg_id: replyTo.reply_to_msg_id
        }
      };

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

      if(!draftsAreEqual(draft, originalDraft)) {
        showPeerPopup('discard-editing', {
          buttons: [{
            langKey: 'Alert.Confirm.Discard',
            callback: () => {
              this.onHelperCancel(undefined, true);
            }
          }],
          descriptionLangKey: 'Chat.Edit.Cancel.Text'
        });

        return;
      }
    } else if(this.helperType === 'reply') {
      this.saveDraftDebounced();
    }

    this.clearHelper();
    this.updateSendBtn();
  };

  private onHelperClick = (e?: Event) => {
    e && cancelEvent(e);

    if(e && !findUpClassName(e.target, 'reply')) return;
    let possibleBtnMenuContainer: HTMLElement;
    if(this.helperType === 'forward') {
      possibleBtnMenuContainer = this.forwardElements?.container;
    } else if(this.helperType === 'reply') {
      this.chat.setMessageId({lastMsgId: this.replyToMsgId, pollOption: this.replyToPollOption});
      possibleBtnMenuContainer = this.replyElements?.menuContainer;
    } else if(this.helperType === 'edit') {
      this.chat.setMessageId({lastMsgId: this.editMsgId});
    } else if(this.helperType === 'suggested') {
      this.openSuggestPostPopup(this.suggestedPost);
    } else if(!this.helperType) {
      possibleBtnMenuContainer = this.webPageElements?.container;
    }

    if(IS_TOUCH_SUPPORTED && possibleBtnMenuContainer && !possibleBtnMenuContainer.classList.contains('active')) {
      this.openReplyLineMenuTouch(possibleBtnMenuContainer);
    }
  };

  private changeForwardRecipient() {
    if(this.helperWaitingForward || !this.helperFunc) return;
    this.helperWaitingForward = true;

    const forwarding = copy(this.forwarding);
    const videoTimestamp = this.forwardingVideoTimestamp;
    const withMyScore = this.forwardingWithMyScore;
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
      withMyScore
    );
  }

  private async changeReplyRecipient() {
    if(this.helperWaitingReply) return;
    this.helperWaitingReply = true;

    const replyTo = this.getReplyTo();
    replyTo.replyToPeerId ??= this.chat.peerId;
    const helperFunc = this.helperFunc;
    this.clearHelper();
    this.updateSendBtn();

    try {
      await this.createReplyPicker(replyTo);
    } catch(err) {
      helperFunc();
    }

    this.helperWaitingReply = false;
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

  public getReplyTo(): ChatInputReplyTo {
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

    // a folded field that held a rich message is a plain one again without Premium, the next chat's too
    this.richMessageInput?.syncEditorSchema();

    this.setEffect();

    let set = false;
    if(canSetDraft) {
      // * the field is the open chat's now: its draft comes back into it, and what is written there is saved for it. A
      // * chat with no drafts (`setDraft` and `saveDraft` keep away from it) has it for nobody's: one of them (its
      // * scheduled messages) is of a chat's ids, and what is written there is no draft of that chat's
      const owner = this.fieldOwner = PEER_EXCEPTIONS.has(this.chat.type) ? undefined : getChatTarget(this.chat);
      const refill = this.fieldRefill = owner && this.captureFieldRefill();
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

  private setStreamStoppable(stoppable: boolean, peerId: PeerId, threadId: number) {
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
      // the previous chat's stream must not leave a Stop button behind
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
    // other clients — saving an edit and finishing a recording still win over it.
    else if(this.streamStoppable && !this.recording) icon = 'stop';
    else if(!this.recordingController?.hasVoiceRecorder() || this.recording || !isInputEmpty || this.forwarding || this.suggestedPost?.hasMedia || this.isWelcomeComposer) icon = this.chat.type === ChatType.Scheduled ? 'schedule' : 'send';
    else icon = this.recordingController.getActiveRecordingMediaType() === 'video' ? 'record-video' : 'record';

    this.sendBtnIcon = icon;
    ['send', 'record', 'record-video', 'edit', 'schedule', 'forward', 'stop'].forEach((i) => {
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

    this.updateReplyMarkupToggle(isInputEmpty);

    if(this.btnSendGift) {
      this.btnSendGift.classList.toggle('show', isInputEmpty && !this.isWelcomeComposer);
    }

    // External listeners (e.g. star badge animation) want the icon family, not
    // the audio/video sub-mode — collapse to 'record' so they don't need to
    // learn the new variant.
    this.onUpdateSendBtn?.(icon === 'record-video' ? 'record' : icon);
  }

  private updateSendBtnLabel() {
    const icon = this.sendBtnIcon;
    const sendBtnLabelKey: {[key in ChatSendBtnIcon]: LangPackKey} = {
      'send': 'Send',
      'record': 'UserRestrictionsSendVoices',
      'record-video': 'UserRestrictionsSendRound',
      'edit': 'Edit',
      'schedule': 'Chat.Send.ScheduledMessage',
      'forward': 'Forward',
      // the button stops a draft the server is still streaming in
      'stop': 'ChatAutomation.Stop'
    };

    let label = I18n.format(sendBtnLabelKey[icon], true);
    // * what the AI editor does to the message goes with the button's name, as its stars go with the plane
    const aiSendStyle = (icon === 'send' || icon === 'schedule') && this.getAiSendStyle();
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

    // TODO: review this `|| true` WTF?
    const params = await this.getPlaceholderParams(await this.chat?.canSend('send_plain') || true);
    this.updateMessageInputPlaceholder(params);
  }

  private throttledSetMessageCountToBadgeState = asyncThrottle(async(value: string) => {
    if(!value?.trim()) {
      this.inputState.set({messageCount: 0});
      return;
    }

    const config = await this.managers.apiManager.getConfig();
    const splitted = splitStringByLength(value, config.message_length_max);

    this.inputState.set({messageCount: splitted.length});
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

  public onMessageSent(clearInput = true, clearReply?: boolean, skipReadHistory = false) {
    if(!skipReadHistory && !PEER_EXCEPTIONS.has(this.chat.type)) {
      this.managers.appMessagesManager.readAllHistory(this.chat.peerId, this.chat.threadId, true);
    }

    this.resetSendingFlags();
    this.suppressDraftSyncForUnsupportedRichMessage = false;
    this.pushRecentEmoji(this.getValueAndEntities(this.messageInput).totalEntities);

    if(clearInput) {
      this.richMessageInput?.cancelMedia();
      this.forgetWebPage();
      this.clearInput();
    }

    if(clearReply || clearInput) {
      this.clearHelper();
    }

    this.setMessageInputExpanded(false, true);

    this.updateSendBtn();
    this.onMessageSent2?.();
  }

  private pushRecentEmoji(totalEntities: MessageEntity[]) {
    let nextOffset = 0;
    const emojiEntities: (MessageEntity.messageEntityEmoji | MessageEntity.messageEntityCustomEmoji)[] = totalEntities.filter((entity) => {
      if(entity._ === 'messageEntityEmoji' || entity._ === 'messageEntityCustomEmoji') {
        const endOffset = entity.offset + entity.length;
        return endOffset <= nextOffset ? false : (nextOffset = endOffset, true);
      }

      return false;
    }) as any;
    emojiEntities.forEach((entity) => {
      const emoji: AppEmoji = entity._ === 'messageEntityEmoji' ? {emoji: emojiFromCodePoints(entity.unicode)} : {docId: entity.document_id, emoji: ''};
      this.managers.appEmojiManager.pushRecentEmoji(emoji);
    });
  }

  /** the link preview chosen for what the field held */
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
    sendingParams: MessageSendingParams,
    inputField?: InputFieldAnimated,
    /** Folds the field's expanded editor, where a quote is always a rich one. */
    collapseInputField?: () => void,
    /** once the checks are through, right before anything goes: its text as `textMessages` messages */
    onSending?: (textMessages: number) => void,
    chatType?: ChatType,
    forwarding?: ChatInput['forwarding'],
    /** media of its own, one message sent after the text: a story shared with a comment */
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
    forwarding = ephemeral ? undefined : copy(forwarding);
    let {value, entities} = inputField ?
      getRichValueWithCaret(inputField.input, true, false) :
      text ?
        {value: text.text, entities: text.entities || []} :
        {value: '', entities: [] as MessageEntity[]};

    const editor = inputField && getChatInputEditor(inputField.input);
    const contentIsCurrent = inputField && captureInputContent(inputField.input, editor);
    const editorHasContent = editor && !editor.isEmpty();
    if(showMediaUploadingError(editor)) {
      return false;
    }
    if(editorHasContent) {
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
        // as Android has it: the formatting goes in the field, where the result can be read and
        // undone, and nothing is sent yet
        // in the folded field, since the expanded editor would make a quote rich again
        if(!sendTextParams.richMessage) {
          if(contentIsCurrent(getChatInputEditor(inputField.input))) {
            collapseInputField?.();
            getChatInputEditor(inputField.input).convertToPlainMessage();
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
    if(richMessage && sendingParams.suggestedPost?.hasMedia) {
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
      for(const fromPeerId in forwarding) messageCount += forwarding[fromPeerId].length;
    }
    const config = await managers.apiManager.getConfig();
    const MAX_LENGTH = config.message_length_max;
    // * what of the text goes as a dice rather than a message, for the text that media follows (below)
    const diceEmojis = media && !richMessage ? (await managers.apiManager.getAppConfig()).emojies_send_dice : undefined;
    const textOverflow = !richMessage && value.length > MAX_LENGTH;
    const textMessageCount = richMessage ? 1 : trimmedValue ? splitStringByLength(value, MAX_LENGTH).length : 0;
    messageCount += textMessageCount;

    // Queued sends still need an accurate result so their composer is cleared,
    // while retaining the scheduled view's existing payment/slow-mode policy.
    const immediateChecks = chatType !== ChatType.Scheduled && !ephemeral;
    if(immediateChecks && await this.showSlowModeTooltipIfNeeded({
      ...slowModeParams,
      sendingFew: messageCount > 1,
      textOverflow
    })) return false;

    let preparedPaymentResult: Awaited<ReturnType<PaidMessagesInterceptor['prepareStarsForPayment']>>;
    if(messageCount && immediateChecks) {
      const promise = paidMessageInterceptor ?
        paidMessageInterceptor.prepareStarsForPayment(messageCount) :
        PaidMessagesInterceptor.prepareStarsForPayment({peerId: sendingParams.peerId, messageCount});
      preparedPaymentResult = await promise;
    }

    if(preparedPaymentResult === PAYMENT_REJECTED) return false;
    sendingParams.confirmedPaymentResult = preparedPaymentResult;

    // looked up before anything goes, so that all of it goes at once, before what is sent next
    const forwardedAlone = new Map<string, Message.message>();
    const lookups: Promise<void>[] = [];
    for(const fromPeerId in forwarding) {
      const mids = forwarding[fromPeerId];
      if(mids.length !== 1) continue;
      lookups.push(Promise.resolve(
        managers.appMessagesManager.getMessageByPeer(fromPeerId.toPeerId(), mids[0])
      ).then((message) => {
        forwardedAlone.set(fromPeerId, message as Message.message);
      }));
    }
    await Promise.all(lookups);

    const sendsText = !!(richMessage || trimmedValue || sendingParams.suggestedPost?.hasMedia);
    if(sendsText || messageCount) {
      onSending?.(sendsText ? textMessageCount || 1 : 0);
    }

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

    for(const fromPeerId in forwarding) {
      const mids = forwarding[fromPeerId];
      const msg = forwardedAlone.get(fromPeerId);
      if(msg) {
        if(msg.pFlags?.fakeForSavedMusic) {
          const doc = (msg.media as MessageMedia.messageMediaDocument).document as MyDocument;
          managers.appMessagesManager.sendOther({
            ...sendingParams,
            inputMedia: {_: 'inputMediaDocument', id: getDocumentInput(doc), pFlags: {}}
          });
          managers.appMessagesManager.deleteMessageFromHistoryStorage(
            fromPeerId.toPeerId(),
            mids[0]
          );
          continue;
        }
      }

      managers.appMessagesManager.forwardMessages({
        ...forwardParams,
        ...sendingParams,
        fromPeerId: fromPeerId.toPeerId(),
        mids
      }).catch(async(err: ApiError) => {
        if(err.type === 'VOICE_MESSAGES_FORBIDDEN') {
          toastNew({
            langPackKey: 'Chat.SendVoice.PrivacyError',
            langPackArguments: [await wrapPeerTitle({peerId: sendingParams.peerId})]
          });
        }
      });
    }

    return {value, messageCount};
  }

  /**
   * As Android has it: the field is read as it is pressed and let go of whole as the message goes, once the checks
   * before the send (slow mode, payment) are through; one the checks stop stays where it was. A press while a
   * message is checked, before it leaves the field, does nothing.
   */
  public async sendMessage(force = false, ephemeralCommandReceiverId?: UserId) {
    if(this.editMsgId) {
      return this.saveEditedMessage();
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

  /**
   * where the field's chat keeps the AI editor's request: by its topic, or by the conversation of a channel's direct
   * messages, as its draft is kept
   */
  private getChatAiSendStyleKey() {
    const {peerId, threadId, monoforumThreadId} = this.chat;
    return getAiSendStyleKey(rootScope.myId, peerId, threadId || monoforumThreadId);
  }

  /** the AI editor's request saved to be made on every message the field sends in this chat, its topic or conversation */
  public getAiSendStyle(): AiSendStyle {
    return this.chat.peerId ? readKeptAiSendStyle(appState.aiSendStyles?.[this.getChatAiSendStyleKey()]) : undefined;
  }

  public setAiSendStyle(style: AiSendStyle | undefined) {
    setAppState('aiSendStyles', this.getChatAiSendStyleKey(), keepAiSendStyle(style));
  }

  /**
   * sends the field as it is, past the AI editor's request saved for the chat; `flags` are those of a send the request
   * stopped, which goes as it was meant to then: scheduled (the date already picked), without sound
   */
  public sendAsWritten(flags?: SendingFlags) {
    if(flags) {
      this.scheduleDate = flags.scheduleDate;
      this.scheduleRepeatPeriod = flags.scheduleRepeatPeriod;
      this.sendSilent = flags.sendSilent;
    }

    this.sendWithoutAiStyle = true;
    return this.sendMessage(!!flags?.scheduleDate);
  }

  /**
   * The request saved in the AI editor is made on the field before it goes: the field is locked while it is asked,
   * then holds the answer, which is what is sent. It is not asked of a bot command, of a message that has no words
   * (emoji, links, usernames), or of the answer to the same request when its send stopped before it went (slow mode, a
   * payment); nor while a medium in the field still uploads, which the send refuses all the same. A press of the send
   * button or Escape stops it, leaving the field as it was, and so do an edit of a message, the field going over to
   * another chat and the chat closing; a chat left open behind another goes on with it, as with any send. A failure
   * stops it too, saying why and offering to send the message as written. Resolves whether the message may go.
   */
  private async applyAiSendStyle(style: AiSendStyle, isCurrent: () => boolean, flags: SendingFlags) {
    const editor = this.messageInputEditor;
    const styled = this.aiStyledContent;
    if(!editor || (styled && isSameAiSendStyle(styled.style, style) && styled.isCurrent(editor))) return true;

    const {text, richMessage} = getAiEditorRequest(this.messageInput, editor);
    // * by the words written, not a medium's stand-in ("Photo") the request is given to say what it is
    if(!hasTextToRewrite(richMessage ? flattenRichMessageContent(richMessage.output).text : text.text)) return true;

    // * the same refusal the send makes, before the field is rewritten without the medium
    if(showMediaUploadingError(editor)) {
      return false;
    }

    const {chat, messageInput} = this;
    const {peerId, threadId} = chat;
    const middleware = this.getMiddleware();
    // * the field is still this chat's, and still holds the message (not an edit of another one)
    const isSameField = () => middleware() && chat.peerId === peerId && chat.threadId === threadId;
    const isSameChat = () => isSameField() && !this.editMsgId;
    // * why the message did not go, with a link that sends it as written: long enough to press it
    const sayWhyNotSent = (langPackKey: LangPackKey, args: (sendAsWritten: HTMLAnchorElement) => FormatterArguments) => {
      // * of the message that failed: pressed once another one is in the field (it went some other way), it sends nothing
      const isFailedMessage = captureInputContent(messageInput, this.messageInputEditor);
      const sendAsWritten = anchorCallback(() => {
        if(isSameChat() && isFailedMessage(this.messageInputEditor)) this.sendAsWritten(flags);
      });
      toastNew({langPackKey, langPackArguments: args(sendAsWritten), duration: 5000});
    };
    const wasEditable = messageInput.isContentEditable;
    const stopped = deferredPromise<void>();
    // * the field lights up while it is asked, and the answer comes into it word after word
    const effect = new AiRewriteEffect({
      field: this.rowsWrapper,
      root: this.inputMessageContainer,
      textBox: this.messageInputField.heightWrapper,
      input: messageInput
    });
    // * and the plane is in flight in the send button meanwhile, gone with the message or landing without it
    const flight = new AiSendFlight(this.btnSend);
    let locked = true, heightHeld = false;
    // * at once, before what stopped it looks at the field: an edit takes in whether it may be typed in
    const unlock = () => {
      if(!locked) return;
      locked = false;
      teardown.destroy();
      appNavigationController.removeItem(navigationItem);
      this.stopAiSendStyle = undefined;
      effect.stop();
      flight.cancel();
      this.toggleApplyingAiSendStyle(false);
      // * a chat opened meanwhile has set the field up for itself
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
    let result: ComposeMessageWithAiResult;
    try {
      result = await Promise.race([
        this.managers.aiTonesManager.composeMessageWithAi({...style, text, richMessage: richMessage?.input}),
        stopped.then((): ComposeMessageWithAiResult => undefined)
      ]);
    } catch{}

    // * stopped, by a press or by leaving
    if(stopped.isFulfilled || !isSameChat()) {
      unlock();
      return false;
    }

    if(!isCurrent()) {
      unlock();
      toastNew({langPackKey: 'AiEditor.MessageChanged'});
      return false;
    }

    if(result?.ok !== true) {
      unlock();
      if(result?.isToneMissing && isSameAiSendStyle(this.getAiSendStyle(), style)) {
        // * a style that is gone stays off: the next message goes as written. Unless another request was kept
        // * meanwhile (in another tab): that one stays, and this send just failed
        this.setAiSendStyle(undefined);
        sayWhyNotSent('AiEditor.ApplyOnSend.StyleMissing', (link) => [formatAiSendStyleLabel(style), link]);
      } else if(result?.isPremiumFlood) {
        sayWhyNotSent('AiEditor.ApplyOnSend.PremiumFlood', (link) => [
          link,
          anchorCallback(() => hotReloadGuard.showPremiumPopup())
        ]);
      } else {
        sayWhyNotSent('AiEditor.ApplyOnSend.Error', (link) => [link]);
      }

      return false;
    }

    const {resultRichMessage, resultText} = result.data;
    // * still locked while the new text settles in: it goes then, unless stopped meanwhile (it stays in the field)
    const applied = await effect.reveal(() => {
      // * the field neither shrinks before the message goes nor jumps as the new text comes in
      heightHeld = true;
      this.messageInputField?.holdHeight(true);
      // * a step of its own in the field's history: an undo after a stopped send brings the message as it was written
      editor.separateHistory();
      const applied = resultRichMessage ?
        editor.replaceAllRichMessage(resultRichMessage) :
        editor.replaceAllText(resultText.text, resultText.entities);
      editor.separateHistory();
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

  // * with the plane or the clock, while the chat has a request of the AI editor kept
  private updateAiSendSparkles() {
    const kept = this.btnSend.classList.contains('has-ai-send-style');
    this.aiSendSparkles?.forEach(({icon, sparkles}) => sparkles.setShown(kept && this.sendBtnIcon === icon));
  }

  private async sendFieldMessage(force: boolean, ephemeralCommandReceiverId: UserId, flags: SendingFlags) {
    const {chat} = this;
    if(!ephemeralCommandReceiverId && !this.verifyEphemeralCommand()) {
      return;
    }

    if(chat.type === ChatType.Scheduled && !force) {
      // the press goes on in the schedule picker: the send it makes goes without sound if this press did
      this.scheduleSending(() => {
        this.sendSilent = flags.sendSilent;
        this.sendWithoutAiStyle = flags.sendWithoutAiStyle;
        this.sendMessage(true);
      });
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

    // * asked only of what is there to send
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
    // the welcome composer keeps no draft, and the one it would clear is the group's own
    const clearDraft = !this.isWelcomeComposer;
    // what goes, as it is read right below
    const {totalEntities} = this.getValueAndEntities(this.messageInput);
    let left = false;
    const result = await ChatInput.sendMessageWithForward({
      inputField: this.messageInputField,
      collapseInputField: () => this.setMessageInputExpanded(false, true),
      sendingParams,
      chatType: chat.type,
      forwarding,
      forwardParams: forwarding ? {
        dropAuthor: !this.forwardingKeepsAuthor &&
          this.forwardElements &&
          this.forwardElements.hideSender.checkboxField.checked,
        dropCaptions: !this.forwardingKeepsAuthor && this.isDroppingCaptions(),
        videoTimestamp: this.forwardingVideoTimestamp,
        withMyScore: this.forwardingWithMyScore || undefined
      } : undefined,
      sendTextParams: {
        noWebPage: this.noWebPage,
        webPage: this.getWebPagePromise ? undefined : this.willSendWebPage,
        webPageOptions: this.webPageOptions,
        invertMedia: this.willSendWebPage ? this.invertMedia : undefined,
        clearDraft
      },
      slowModeParams: this.getDefaultParamsForSlowModeTooltip(),
      paidMessageInterceptor: this.paidMessageInterceptor,
      ephemeral,
      onSending: (textMessages) => {
        // the field goes whole, with what was typed or chosen while it was checked, as Android has it; one gone with
        // its chat, or holding an edit by now, is left alone
        if(!middleware() || this.editMsgId) {
          return;
        }

        // its text flies into its message, when it goes alone as one
        if(textMessages === 1 && !forwarding && !flags.scheduleDate && !ephemeral && !sendingParams.suggestedPost) {
          chat.bubbles?.sendFlights?.captureText({
            field: this.rowsWrapper,
            input: this.messageInput,
            reply: this.helperType === 'reply' ? this.replyElements?.container : undefined
          });
        }

        left = true;
        // the next press has a field of its own now, while the rest of this one goes
        this.sendingMessage = undefined;
        // the draft clears its text asks for come back after the field moved on to the next message
        if(textMessages && clearDraft && !ephemeral && !PEER_EXCEPTIONS.has(chat.type)) {
          this.ownSends.push({clears: textMessages, until: Date.now() + OWN_DRAFT_CLEAR_TIMEOUT, saveRevision: this.draftSaveRevision});
        }

        this.forgetWebPage();
        this.clearInput(false);
        // a suggested post's helper goes once it is sent, as before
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
      this.managers.appMessagesManager.readAllHistory(chat.peerId, chat.threadId, true);
    }

    this.suppressDraftSyncForUnsupportedRichMessage = false;
    this.pushRecentEmoji(totalEntities);
    if(sendingParams.suggestedPost && this.suggestedPost === sendingParams.suggestedPost) {
      this.clearHelper();
    }

    this.updateSendBtn();
    this.onMessageSent2?.();
  }

  private forgetOwnSend(ownSend: OwnSend) {
    indexOfAndSplice(this.ownSends, ownSend);
  }

  /**
   * A draft update of this chat while messages that left the field are on their way (a global monoforum chat
   * sends into its threads): the clear one of their sends asks for, or a draft that would fill the field —
   * saved before it went, or from another device meanwhile. Both are what was there before it went.
   */
  private takeOwnDraftUpdate(
    peerId: PeerId,
    threadId: number,
    monoforumThreadId: PeerId,
    hasDraft: boolean,
    force: boolean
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
      // one forced on the field (a link that fills it) still does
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

    // * the server's draft is cleared as the field was: holding nothing of its own yet, and having saved nothing since
    // * (the next message, begun and saved and then erased, has its erasing still to save), the field is in step with it
    if(ownSend.saveRevision === this.draftSaveRevision && !this.getCurrentInputAsDraft()) {
      this.appliedInputDraft = {value: undefined};
    }
    return true;
  }

  private async saveEditedMessage() {
    const {editMsgId, chat} = this;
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
    const canUseRichMessage = !message.media || message.media._ === 'messageMediaWebPage';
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
            webPage: richMessage || this.getWebPagePromise ? undefined : this.willSendWebPage,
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
    ignoreNoPremium
  }: {
    document: MyDocument | DocId,
    force?: boolean,
    clearDraft?: boolean,
    silent?: boolean,
    target?: HTMLElement,
    ignoreNoPremium?: boolean
  }) {
    if(!this.verifyEphemeralCommand() || !(await this.checkWelcomeMessagesLimit())) {
      return false;
    }

    const pinnedEphemeralSendingParams = this.getEphemeralSendingSnapshot();
    document = await this.managers.appDocsManager.getDoc(document);
    if(!document) {
      return false;
    }

    const sendingParams = {
      ...this.chat.getMessageSendingParams(),
      ...pinnedEphemeralSendingParams
    };
    const isEphemeral = !!sendingParams.ephemeral;
    const flag = document.type === 'sticker' ? 'send_stickers' : (document.type === 'gif' ? 'send_gifs' : 'send_media');
    if(!isEphemeral && this.chat.peerId.isAnyChat() && !(await this.chat.canSend(flag))) {
      toastNew({langPackKey: POSTING_NOT_ALLOWED_MAP[flag]});
      return false;
    }

    if(this.chat.type === ChatType.Scheduled && !force) {
      if(isEphemeral) {
        toastNew({langPackKey: 'Ephemeral.CantSchedule'});
        return false;
      }

      this.scheduleSending(() => this.sendMessageWithDocument({document, force: true, clearDraft, silent, target}));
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
      container: this.btnSendContainer.parentElement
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

    // the sticker or the GIF flies from where it was chosen into its message
    if(target && !isEphemeral && !sendingParams.scheduleDate) {
      this.chat.bubbles?.sendFlights?.captureDocument({target, document});
    }

    this.managers.appMessagesManager.sendFile({
      ...sendingParams,
      file: document,
      isMedia: true,
      clearDraft,
      silent
    });
    this.onMessageSent(clearDraft, true, isEphemeral);

    if(document.type === 'sticker') {
      this.managers.appStickersManager.saveRecentSticker(document.id);
    } else if(document.type === 'gif') {
      // every official client moves a gif that was just sent to the front of the saved ones
      this.managers.appGifsManager.addRecentGif(document.id);
    }

    return true;
  }

  private canToggleHideAuthor() {
    const {forwardElements} = this;
    if(!forwardElements) return false;
    const hideCaptionCheckboxField = forwardElements.hideCaption.checkboxField;
    return !hideCaptionCheckboxField.checked ||
      findUpTag(hideCaptionCheckboxField.label, 'FORM').classList.contains('hide');
  }

  private isDroppingCaptions() {
    return !this.canToggleHideAuthor();
  }

  /* public sendSomething(callback: () => void, force = false) {
    if(this.chat.type === 'scheduled' && !force) {
      this.scheduleSending(() => this.sendSomething(callback, true));
      return false;
    }

    callback();
    this.onMessageSent(false, true);

    return true;
  } */

  public initMessageEditing(mid: number) {
    const message = this.chat.getMessage(mid) as Message.message;
    if(!message) return;
    // * the edit takes the field: a rewrite of the message in it stops, and gives the field back first
    this.stopAiSendStyle?.();
    // * editing needs the composer the theme picker stands in for
    this.chat.themeChooser?.close();
    const peerId = this.chat.peerId;
    const threadId = this.chat.threadId;
    let input: LocalTextWithEntities = {text: message.message, entities: message.totalEntities};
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
          const fullRichMessage = await this.managers.appMessagesManager.getRichMessage(message.peerId, message.mid);
          if(!isCurrent()) return;
          if(!fullRichMessage) throw new Error('RICH_MESSAGE_EMPTY');
          richMessage = fullRichMessage;
        }
        if(richMessage && !canSafelyEditRichMessage(richMessage)) {
          toastNew({langPackKey: 'RichMessage.Error.UnsupportedContent'});
          return;
        }
        const previewMessage = richMessage ? {...message, rich_message: richMessage} : message;
        const replyFragment = await wrapMessageForReply({message: previewMessage, usingMids: [message.mid]});
        if(!isCurrent()) return;
        const needsInputUnlock = !this.messageInput.isContentEditable || !!this.restoreInputLock;
        const placeholderParams = needsInputUnlock ? await this.getPlaceholderParams(true) : undefined;
        if(!isCurrent()) return;

        // Prepare all asynchronous data before unlocking or replacing the input.
        // A newer edit, cancellation, chat change or teardown invalidates this run.
        if(richMessage) message.rich_message = richMessage;
        this.setTopInfo({
          type: 'edit',
          callerFunc: f,
          title: i18n('AccDescrEditing'),
          subtitle: replyFragment,
          input,
          richMessage,
          message
        });
        let restoreInputLock: () => void;
        if(placeholderParams && !this.messageInput.isContentEditable) {
          const wasEditable = this.messageInput.isContentEditable;
          this.setMessageInputEditable(true);
          const {oldKey, oldArgs} = this.updateMessageInputPlaceholder(placeholderParams);
          restoreInputLock = () => {
            this.setMessageInputEditable(wasEditable);
            this.updateMessageInputPlaceholder({key: oldKey, args: oldArgs});
          };
        }
        this.editMsgId = mid;
        this.editMessage = message;
        this.updateKeyboardPlaceholder();
        input = undefined;
        richMessage = undefined;
        // the limit plate steps aside for editing what is already there
        if(this.welcomeLimitReached) void this.center(true);
        this.restoreInputLock = restoreInputLock;
      } catch{
        if(isCurrent()) toastNew({langPackKey: 'Error.AnError'});
      }
    };
    return f();
  }

  /**
   * One-click "edit this photo/video" from outside the composer (bubble context
   * menu, media viewer): enter editing for the message and go straight to the
   * media editor, whose result lands in the send popup as a replacement.
   *
   * Backing out of the editor backs out of editing too, so a menu click that
   * ends in nothing leaves the composer as it was.
   */
  public async initMessageMediaEditing(mid: number) {
    if(!this.chat.getMessage(mid)) { // e.g. a message this chat's storage does not hold
      return;
    }

    await this.initMessageEditing(mid);

    if(this.editMsgId !== mid) { // raced with another helper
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

    const monoforumThreadId = getPeerId(message.saved_peer_id);
    if(!monoforumThreadId) return;

    const input: LocalTextWithEntities = {text: message.message, entities: message.totalEntities};

    const payload: SuggestedPostPayload = {
      stars: message.suggested_post?.price?._ === 'starsAmount' ? +message.suggested_post.price.amount : undefined,
      timestamp: message.suggested_post?.schedule_date && message.suggested_post.schedule_date > getServerTime() ?
        message.suggested_post.schedule_date :
        undefined,
      changeMid: message.mid,
      hasMedia: !!makeMessageMediaInputForSuggestedPost(message.media), // accept only supported media
      monoforumThreadId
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

  public initMessagesForward(fromPeerIdsMids: {[fromPeerId: PeerId]: number[]}, videoTimestamp?: number, withMyScore?: boolean) {
    // * forwarded into this very chat: the composer the theme picker stands in for is needed
    this.chat.themeChooser?.close();
    const f = async() => {
      // const peerTitles: string[]
      const fromPeerIds = Object.keys(fromPeerIdsMids).map((fromPeerId) => fromPeerId.toPeerId());
      const smth: Set<string> = new Set();
      let length = 0, messagesWithCaptionsLength = 0;
      let keepsAuthor = false;

      const p = fromPeerIds.map(async(fromPeerId) => {
        const mids = fromPeerIdsMids[fromPeerId];
        const promises = mids.map(async(mid) => {
          const message = (await this.managers.appMessagesManager.getMessageByPeer(fromPeerId, mid)) as Message.message;
          if(getFwdFromName(message.fwd_from) && !message.fromId && !message.fwdFromId) {
            smth.add('N' + getFwdFromName(message.fwd_from));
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

        await Promise.all(promises);

        length += mids.length;
      });

      await Promise.all(p);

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
      this.forwardingKeepsAuthor = keepsAuthor;
      const authorForm = findUpTag(forwardElements.showSender.checkboxField.label, 'FORM');
      const captionForm = findUpTag(forwardElements.showCaption.checkboxField.label, 'FORM');
      authorForm.classList.toggle('hide', keepsAuthor);
      captionForm.classList.toggle('hide', keepsAuthor || !messagesWithCaptionsLength);
      const hideCaption = forwardElements.hideCaption.checkboxField.checked;
      if(keepsAuthor) {
        forwardElements.showSender.checkboxField.setValueSilently(true);
        forwardElements.showCaption.checkboxField.setValueSilently(true);
      } else if(messagesWithCaptionsLength && hideCaption) {
        forwardElements.hideSender.checkboxField.setValueSilently(true);
      } else if(this.forwardWasDroppingAuthor !== undefined) {
        (this.forwardWasDroppingAuthor ? forwardElements.hideSender : forwardElements.showSender).checkboxField.setValueSilently(true);
      }

      const titleKey: LangPackKey = forwardElements.showSender.checkboxField.checked ? 'Chat.Accessory.Forward' : 'Chat.Accessory.Hidden';
      const title = i18n(titleKey, [length]);

      const senderTitles = document.createDocumentFragment();
      if(peerTitles.length < 3) {
        senderTitles.append(...join(peerTitles, false));
      } else {
        senderTitles.append(peerTitles[0], i18n('AndOther', [peerTitles.length - 1]));
      }

      let firstMessage: Message.message, usingFullGrouped: boolean;
      if(fromPeerIds.length === 1) {
        const fromPeerId = fromPeerIds[0];
        const mids = fromPeerIdsMids[fromPeerId];
        firstMessage = (await this.managers.appMessagesManager.getMessageByPeer(fromPeerId, mids[0])) as Message.message;

        usingFullGrouped = !!firstMessage.grouped_id;
        if(usingFullGrouped) {
          const groupedMids = await this.managers.appMessagesManager.getMidsByMessage(firstMessage);
          if(groupedMids.length !== length || groupedMids.find((mid) => !mids.includes(mid))) {
            usingFullGrouped = false;
          }
        }
      }

      const subtitleFragment = document.createDocumentFragment();
      const delimiter = ': ';
      if(usingFullGrouped || length === 1) {
        const mids = fromPeerIdsMids[fromPeerIds[0]];
        const replyFragment = await wrapMessageForReply({message: firstMessage, usingMids: mids});
        subtitleFragment.append(
          senderTitles,
          delimiter,
          replyFragment
        );
      } else {
        subtitleFragment.append(
          i18n('Chat.Accessory.Forward.From'),
          delimiter,
          senderTitles
        );
      }

      const newReply = this.setTopInfo({
        type: 'forward',
        callerFunc: f,
        title,
        subtitle: subtitleFragment
      });

      forwardElements.modifyArgs.forEach((b, idx) => {
        const text = b.textElement;
        const intl: I18n.IntlElement = I18n.weakMap.get(text) as any;
        intl.args = [idx < 2 ? fromPeerIds.length : messagesWithCaptionsLength];
        intl.update();
      });

      this.setCurrentHover(this.forwardHover, newReply);
      this.forwarding = fromPeerIdsMids;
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
    if(
      message?._ === 'message' &&
      message?.saved_peer_id &&
      this.chat.isMonoforum
    ) {
      result.replyToMonoforumPeerId = getPeerId(message.saved_peer_id);
    }

    return result;
  }

  public async initMessageReply(replyTo: ReturnType<ChatInput['getReplyTo']>, automatic?: boolean) {
    // * a reply the user starts needs the composer the theme picker stands in for; one the chat sets by itself (a
    // * draft, a force reply) waits behind it
    if(!automatic) this.chat.themeChooser?.close();
    if(deepEqual(this.getReplyTo(), replyTo)) {
      return;
    }

    let {replyToMsgId, replyToQuote, replyToPeerId, replyToPollOption} = replyTo;
    replyToPeerId ??= this.chat.peerId;
    let message = await (
      replyToPeerId ?
        this.managers.appMessagesManager.getMessageByPeer(replyToPeerId, replyToMsgId) :
        this.chat.getMessage(replyToMsgId)
    );
    if(isEphemeralMessage(message) && message.pFlags.out) {
      return;
    }
    this.replyIsEphemeral = isEphemeralMessage(message);

    this.setSavedReplyToPollOption(replyToMsgId, replyToPollOption, message);

    const f = () => {
      let title: HTMLElement, subtitle: string | HTMLElement;
      if(!message) { // load missing replying message
        title = i18n('Loading');

        this.managers.appMessagesManager.reloadMessage(replyToPeerId, replyToMsgId).then((_message) => {
          if(!deepEqual(this.getReplyTo(), replyTo)) {
            return;
          }

          message = _message;

          if(!message) {
            this.clearHelper('reply');
          } else {
            if(isEphemeralMessage(message) && message.pFlags.out) {
              this.clearHelper('reply');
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
        title = new PeerTitle({
          peerId: message.fromId,
          dialog: false,
          fromName: !peerId ? getFwdFromName((message as Message.message).fwd_from) : undefined
        }).element;

        title = i18n(replyToQuote ? 'ReplyToQuote' : 'ReplyTo', [title]);
      }

      let quote: LocalTextWithOptionalEntities;

      if(replyToPollOption && this.savedReplyToPollOption) {
        quote = this.savedReplyToPollOption.text;
      } else if(message) {
        quote = replyToQuote;
      }

      const newReply = this.setTopInfo({
        type: 'reply',
        callerFunc: f,
        title,
        subtitle,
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

      this.replyElements.replyInAnother.element.classList.toggle('hide', !this.chat.bubbles.canForward(message as Message.message));
      this.replyElements.doNotReply.element.classList.toggle('hide', !!replyToQuote);
      this.replyElements.doNotQuote.element.classList.toggle('hide', !replyToQuote);
      this.setCurrentHover(this.replyHover, newReply);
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
    dropdownHover?.attachButtonListener(newReply, this.listenerSetter);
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

  public setReplyTo(replyTo: ChatInputReplyTo) {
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

  public clearHelper(type?: ChatInputHelperType, willHaveHelper?: boolean) {
    if(type !== 'edit' || !willHaveHelper) ++this.messageEditingGeneration;
    // the field takes its plain schema back before it is cleared and the draft is restored: a
    // restore begun in the editor that is about to be replaced would be dropped as stale
    this.richMessageInput?.requireRich(false);
    if(this.helperType === 'edit' && type !== 'edit') {
      this.clearInput();
    }

    if(type) {
      this.lastUrl = '';
      delete this.noWebPage;
      this.willSendWebPage = null;
    }

    if(type !== 'reply') {
      this.setReplyTo(undefined);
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

    this.editMsgId = this.editMessage = undefined;
    this.helperType = this.helperFunc = undefined;
    this.updateKeyboardPlaceholder();
    if(this.welcomeLimitReached) void this.center(true);
    this.setCurrentHover();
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
      this.chat.container.classList.remove('is-helper-active');
      this.helperVisible = false;
      this.notifyChatInputHeight();
      this.t();
    }

    if(!type) this.inputState.set({isReplying: false});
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
    richMessage,
    message,
    quote
  }: {
    type: ChatInputHelperType,
    callerFunc: () => void,
    input?: Parameters<InputFieldAnimated['setValueSilently']>[0],
    richMessage?: RichMessage,
    message?: any
  } & Pick<Parameters<typeof wrapReply>[0], 'title' | 'subtitle' | 'setColorPeerId' | 'quote'>) {
    if(this.willSendWebPage && type === 'reply') {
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
    const oldReply = replyParent.lastElementChild.previousElementSibling;
    const haveReply = oldReply.classList.contains('reply');

    this.replyElements.iconBtn.replaceWith(this.replyElements.iconBtn = this.createButtonIcon((type === 'webpage' ? 'link' : type) + ' reply-icon', {
      noRipple: true
    }));
    this.replyElements.iconBtn.tabIndex = -1;
    this.replyElements.iconBtn.setAttribute('aria-hidden', 'true');
    const {container} = wrapReply({
      title,
      subtitle,
      setColorPeerId,
      animationGroup: this.chat.animationGroup,
      message,
      textColor: 'secondary-text-color',
      quote
    });

    setPeerColorToElement({peerId: setColorPeerId, element: replyParent});

    if(haveReply) {
      oldReply.replaceWith(container);
    } else {
      replyParent.lastElementChild.before(container);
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
      this.setInputValue(input || '', true, true, undefined, richMessage);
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

  public async openSuggestPostPopup(initial?: SuggestedPostPayload) {
    const {default: showSuggestPostPopup} = await import('./suggestPostPopup');
    showSuggestPostPopup({HotReloadGuard: SolidJSHotReloadGuardProvider, suggestChange: !!initial?.changeMid, initialStars: initial?.stars, initialTimestamp: initial?.timestamp, onFinish: (payload) => {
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
    if(!payload.stars && !payload.timestamp) {
      return payload.changeMid ?
        i18n('SuggestedPosts.SuggestedAPostTopInfoSubtitle.NoConditionsChange') :
        i18n('SuggestedPosts.SuggestedAPostTopInfoSubtitle.NoConditions')
    }

    const element = document.createElement('div');
    element.classList.add('suggested-post-subtitle');

    if(payload.stars) {
      const span = document.createElement('span');
      span.append(i18n('Stars', [numberThousandSplitterForStars(payload.stars)]));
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
    const groupedId = this.editMessage?.grouped_id;
    const groupedMessages = groupedId ? await this.managers.appMessagesManager.getMessagesByGroupedId(groupedId) : undefined;

    const mainMessage = groupedId ? getMainGroupedMessage(groupedMessages) : this.editMessage;
    const mainMessageMid = mainMessage?.mid;

    if(!mainMessage) return;
    const bubble = this.chat.bubbles.getBubble(mainMessage.peerId, mainMessageMid);
    if(!bubble) return;

    let mediaElement: Element;
    const mediaSelectors = ['.media-video', '.media-container-aspecter .media-photo', '.media-photo']; // Prioritize video over photo, as there might be both (probably the photo is the thumbnail)
    const getMedia = (element: Element) => mediaSelectors.map(selector => element.querySelector(selector)).filter(Boolean)[0];
    if(groupedId) {
      const groupedItem = bubble.querySelector(`.grouped-item[data-mid="${this.editMessage.mid}"]`);
      mediaElement = getMedia(groupedItem);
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

  /**
   * `onAbort` fires whenever the flow ends without producing an edited file —
   * the media could not be prepared, or the user closed the editor.
   */
  public async editMediaWithEditor({onAbort}: {onAbort?: () => void} = {}): Promise<void> {
    if(!this.editMessage) {
      onAbort?.();
      return;
    }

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
          let createdMediaElement: HTMLVideoElement | HTMLImageElement;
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

    if(!mediaElement && !createdMediaElement) {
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
    const usedMediaElement = mediaElement || createdMediaElement;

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

    let result: T, wasLoading = false, timeout: number, waitBeforeCleanup: () => Promise<void> = async() => {};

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

      // Late start in case the media is cached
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
if(import.meta.hot) import.meta.hot.accept();
