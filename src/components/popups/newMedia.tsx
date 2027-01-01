import setAriaDisabled from '@helpers/dom/setAriaDisabled';
import {Portal, render} from 'solid-js/web';
import {bindActiveWindowListener, doubleNodeFrame, getOverlayRoot, nodeWindowTimeout, onBeforeAppWindowChange} from '@helpers/appWindow';
import {createStore} from 'solid-js/store';

import type Chat from '@components/chat/chat';
import type {
  MessageSendingParams,
  SendFileDetails,
  UploadedRichMessageMedia
} from '@appManagers/appMessagesManager';
import type {ChatRights} from '@appManagers/appChatsManager';
import PopupElement, {createPopup, PopupContextValue, usePopupContext} from './indexTsx';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {toastNew} from '@components/toast';
import toastError from '@components/toastError';
import setInnerHTML from '@helpers/dom/setInnerHTML';
import SendContextMenu, {mountSendMenu} from '@components/chat/sendContextMenu';
import {createPosterFromMedia, createPosterFromVideo} from '@helpers/createPoster';
import {MyDocument} from '@appManagers/appDocsManager';
import I18n, {i18n, LangPackKey} from '@lib/langPack';
import calcImageInBox from '@helpers/calcImageInBox';
import placeCaretAtEnd from '@helpers/dom/placeCaretAtEnd';
import IS_TOUCH_SUPPORTED from '@environment/touchSupport';
import {isModifierKey, shouldPreserveKeyboardFocus} from '@helpers/dom/isKeyboardControl';
import Tabs from '@components/tabs';
import createListGlide from '@helpers/dom/createListGlide';
import moveArrayItem from '@helpers/array/moveArrayItem';
import getVerticalVisibilityAdjustment from '@helpers/dom/getVerticalVisibilityAdjustment';
import createAppWindowIntersectionObserver, {AppWindowIntersectionObserver} from '@helpers/dom/createAppWindowIntersectionObserver';
import Modes from '@config/modes';
import {attachClickEvent} from '@helpers/dom/clickEvent';
import MEDIA_MIME_TYPES_SUPPORTED from '@environment/mediaMimeTypesSupport';
import getGifDuration from '@helpers/getGifDuration';
import gifToVideo, {canConvertGifToVideo, canConvertGifToVideoSync} from '@helpers/gifToVideo';
import movToVideo, {getMaxUploadSize, isConvertibleMov, MovVideoInfo} from '@helpers/movToVideo';
import getFileMimeType, {normalizeFileMimeType} from '@helpers/files/getFileMimeType';
import getKnownDuration from '@helpers/getKnownDuration';
import deferredPromise from '@helpers/cancellablePromise';
import {ObjectURLScope} from '@helpers/objectUrl';
import noop from '@helpers/noop';
import toHHMMSS from '@helpers/string/toHHMMSS';
import createVideo from '@helpers/dom/createVideo';
import prepareAlbum, {resetAlbumItemCorners} from '@components/prepareAlbum';
import {makeMediaSize} from '@helpers/mediaSize';
import {ThumbCache} from '@lib/storages/thumbs';
import onMediaLoad from '@helpers/onMediaLoad';
import readAudioTags from '@helpers/files/readAudioTags';
import {MESSAGES_ALBUM_MAX_SIZE, SEND_WHEN_ONLINE_TIMESTAMP, SERVER_IMAGE_MIME_TYPES, STARS_CURRENCY, THUMB_TYPE_FULL} from '@appManagers/constants';
import wrapDocument from '@components/wrappers/document';
import wrapVideo from '@components/wrappers/video';
import wrapMediaSpoiler, {
  concealMediaSpoilerWithAnimation,
  destroyMediaSpoiler,
  isMediaSpoilerRevealed,
  toggleMediaSpoiler
} from '@components/wrappers/mediaSpoiler';
import {MiddlewareHelper} from '@helpers/middleware';
import animationIntersector, {AnimationItemGroup} from '@components/animationIntersector';
import scaleMediaElement from '@helpers/canvas/scaleMediaElement';
import photoUploadPreparation, {encodePreparedPhoto, isValidPhotoDimensions, PHOTO_COMPRESSED_QUALITY, PHOTO_HEAVY_BYTES} from '@helpers/canvas/photoUploadPreparation';
import {isAnimatedWebp} from '@lib/webp/container';
import {fastRafPromise} from '@helpers/schedulers';
import defineNotNumerableProperties from '@helpers/object/defineNotNumerableProperties';
import {DocumentAttribute, DraftMessage, MessageEntity, Photo, PhotoSize} from '@layer';
import {getPreviewBytesFromURL} from '@helpers/bytes/getPreviewURLFromBytes';
import {renderImageFromUrlPromise} from '@helpers/dom/renderImageFromUrl';
import {hasLoadedURL} from '@helpers/dom/loadedUrlCache';
import ButtonMenuToggle from '@components/buttonMenuToggle';
import Button from '@components/buttonTsx';
import ButtonElement from '@components/button';
import InputFieldAnimated from '@components/inputFieldAnimated';
import InputFieldMessage from '@components/inputFieldMessage';
import IMAGE_MIME_TYPES_SUPPORTED from '@environment/imageMimeTypesSupport';
import VIDEO_MIME_TYPES_SUPPORTED from '@environment/videoMimeTypesSupport';
import {IS_MOV_SUPPORTED} from '@environment/videoSupport';
import rootScope from '@lib/rootScope';
import shake from '@helpers/dom/shake';
import AUDIO_MIME_TYPES_SUPPORTED from '@environment/audioMimeTypeSupport';
import liteMode from '@helpers/liteMode';
import handleVideoLeak from '@helpers/dom/handleVideoLeak';
import draftTextWithEntities from '@lib/richTextProcessor/draftTextWithEntities';
import type {LocalTextWithEntities} from '@types';
import getRichValueWithCaret from '@helpers/dom/getRichValueWithCaret';
import {ChatType} from '@components/chat/chatType';
import {type ChatTarget, getChatTarget, isSameChatTarget} from '@components/chat/chatTarget';
import followTopicCreation from '@components/chat/followTopicCreation';
import type {AppManagers} from '@lib/managers';
import pause from '@helpers/schedulers/pause';
import tsNow from '@helpers/tsNow';
import {getManagersSession, isSessionLeaving} from '@lib/accounts/getCurrentAccount';
import {Accessor, createMemo, createRoot, createSignal, createUniqueId, onCleanup, onMount, Setter, Signal} from 'solid-js';
import SelectedEffect from '@components/chat/selectedEffect';
import {unwrapSolidElement} from '@helpers/solid/wrapSolidComponent';
import showMakePaidPopup from '@components/popups/makePaid';
import paymentsWrapCurrencyAmount from '@helpers/paymentsWrapCurrencyAmount';
import Icon from '@components/icon';
import {MediaEditorFinalResult, MediaEditorFinalResultPayload} from '@components/mediaEditor/finalRender/createFinalResult';
import RenderProgressCircle from '@components/mediaEditor/renderProgressCircle';
import {delay} from '@components/mediaEditor/utils';
import {IS_MOBILE} from '@environment/userAgent';
import {PAYMENT_REJECTED} from '@components/chat/paidMessagesInterceptor';
import ListenerSetter from '@helpers/listenerSetter';
import canVideoBeAnimated from '@appManagers/utils/docs/canVideoBeAnimated';
import isEphemeralMessageId from '@appManagers/utils/messageId/isEphemeralMessageId';
import MarkupTooltip from '@components/chat/markupTooltip';
import {MAX_EDITABLE_VIDEO_SIZE, supportsVideoEncoding} from '@components/mediaEditor/support';
import {animateValue} from '@helpers/animateValue';
import {lerp} from '@helpers/lerp';
import {attachContextMenuListener} from '@helpers/dom/attachContextMenuListener';
import {getFocusableElements} from '@helpers/dom/focusTrap';
import positionElementByIndex from '@helpers/dom/positionElementByIndex';
import cancelEvent from '@helpers/dom/cancelEvent';
import ButtonMenu, {ButtonMenuItemOptionsVerifiable} from '@components/buttonMenu';
import contextMenuController from '@helpers/contextMenuController';
import createContextMenu from '@helpers/dom/createContextMenu';
import {fitFloatingMenuToWindow, FloatingMenuDirection, positionFloatingMenu} from '@helpers/positionMenu';
import {makeDateFromTimestamp} from '@helpers/date/makeDateFromTimestamp';
import Section from '@components/section';
import {canAddMultipleRichMessageMedia, isVisualRichMessageMimeType} from '@helpers/files/richMessageMediaInsertPolicy';
import classNames from '@helpers/string/classNames';
import {wrapAsyncClickHandler} from '@helpers/wrapAsyncClickHandler';
import {ScrollableContextValue} from '@components/scrollable2';
import Sortable, {PRESSABLE_DRAG_THRESHOLD} from '@helpers/dom/sortable';
import getSortableRun from '@helpers/dom/sortableRun';
import reorderByKey from '@helpers/dom/reorderByKey';
import reorderIndexes from '@helpers/array/reorderIndexes';
import putInOrder from '@helpers/array/putInOrder';
import filterUnique from '@helpers/array/filterUnique';
import {STANDARD_TRANSITION_EASING, STANDARD_TRANSITION_IN_TIME} from '@helpers/standardTransition';
import createVisibleWindowInterval from '@helpers/visibleWindowInterval';

type SendFileParams = Omit<SendFileDetails, 'file'> & {
  file: File | MyDocument,
  scaledBlob?: Blob,
  itemDiv: HTMLElement,
  mediaSpoiler?: HTMLElement,
  middlewareHelper: MiddlewareHelper,
  objectURLs: ObjectURLScope,
  editResult?: MediaEditorFinalResult
};

type ChosenAtSend = {
  spoiler: boolean,
  editResult?: MediaEditorFinalResult
};

type ConstructorInputFile = {
  file: File;
  editResult: MediaEditorFinalResult;
};

export type RichMessageMediaInsertPayload = {
  caption: string,
  entities: MessageEntity[],
  grouped: boolean,
  media: Array<UploadedRichMessageMedia & {previewUrl?: string}>
};

export type RichMessageMediaInsertOptions = {
  allowMultiple?: boolean,
  visualOnly?: boolean,
  onInsert: (payload: RichMessageMediaInsertPayload) => MaybePromise<void>
};

type WillAttachType = 'media' | 'document';

type WillAttach = {
  type: WillAttachType,
  group: boolean,
  sendFileDetails: SendFileParams[],
  isMedia?: true,
  invertMedia?: boolean,
  stars?: number
};

export type NewMediaPopupHandle = {
  addFiles: (files: File[]) => void,
  setStarsAmount: (starsAmount: number) => void,
  appendDrops: (element: HTMLElement) => void,
  hide: () => void
};

let currentPopup: NewMediaPopupHandle | undefined;
const MAX_WIDTH = 400 - 16;
const ALBUM_SPACING = 2;
const KEEP_UPLOAD_READY_INTERVAL = 5000;

const MEDIA_ITEM_SELECTOR = '.popup-item-media';
const ITEM_MOVE_TIMING: KeyframeAnimationOptions = {duration: STANDARD_TRANSITION_IN_TIME, easing: STANDARD_TRANSITION_EASING};
const CORNERS = ['borderTopLeftRadius', 'borderTopRightRadius', 'borderBottomRightRadius', 'borderBottomLeftRadius'] as const;

type MediaTitleKind = 'gif' | 'photo' | 'video' | 'file';

const SEND_TITLE_KEYS: {[kind in MediaTitleKind]: LangPackKey} = {
  gif: 'PreviewSender.SendGif',
  photo: 'PreviewSender.SendPhoto',
  video: 'PreviewSender.SendVideo',
  file: 'PreviewSender.SendFile'
};

const REPLACE_TITLE_KEYS: {[kind in MediaTitleKind]: LangPackKey} = {
  gif: 'ReplaceGIF',
  photo: 'ReplacePhoto',
  video: 'ReplaceVideo',
  file: 'ReplaceFile'
};

export function getCurrentNewMediaPopup() {
  return currentPopup;
}

export async function canSendNewMedia({peerId, onlyVisible, threadId}: {peerId?: PeerId, onlyVisible?: boolean, threadId?: number}) {
  const actions: ChatRights[] = [
    'send_photos',
    'send_videos',
    'send_docs',
    'send_audios',
    'send_gifs'
  ];

  const actionsPromises = actions.map((action) => {
    return peerId?.isAnyChat() && !onlyVisible ?
      rootScope.managers.appChatsManager.hasRights(peerId.toChatId(), action, undefined, threadId ? true : undefined) :
      true;
  });

  const out: {[action in ChatRights]?: boolean} = {};

  const results = await Promise.all(actionsPromises);
  actions.forEach((action, idx) => {
    out[action] = results[idx];
  })

  return out;
}

// The server rejects empty upload parts, so a zero-byte attachment cannot be sent. A file over the account's limit
// fails only once its message is in the chat, which takes the message and its caption away without a word.
function dropUnsendableFiles(files: File[], onTooLarge = (warn: () => void) => warn()) {
  const maxSize = getMaxUploadSize();
  const empty = files.find(({size}) => !size);
  const tooLarge = files.filter(({size}) => size > maxSize);

  if(tooLarge.length) {
    const premiumMaxSize = getMaxUploadSize(true);
    onTooLarge(() => {
      void hotReloadGuard.showLimitPopup('uploadFileParts', undefined, tooLarge.every(({size}) => size > premiumMaxSize));
    });
  }

  if(empty) {
    const name = document.createElement('span');
    setInnerHTML(name, empty.name);
    toastNew({langPackKey: 'Attach.FileEmpty', langPackArguments: [name]});
  }

  return empty || tooLarge.length ? files.filter(({size}) => size && size <= maxSize) : files;
}

function handDraftBack(
  chat: Chat | undefined,
  openedTarget: ChatTarget,
  draft: DraftMessage.draftMessage,
  isDraft: boolean,
  managers: Pick<AppManagers, 'appDraftsManager'>
) {
  if(chat) {
    // * a newer draft, written in another tab meanwhile, has taken the field
    if(chat.input.isInputEmpty()) chat.input.setDraft(draft, false, true);
  } else if(isDraft) {
    void managers.appDraftsManager.syncDraft({...openedTarget, localDraft: draft, onlyOverEmpty: true});
  }
}

export default function showNewMediaPopup(
  chat: Chat,
  inputFiles: (ConstructorInputFile | File)[],
  willAttachType: WillAttachType,
  ignoreInputValue?: boolean,
  gifDocument?: MyDocument,
  ephemeralSnapshot?: MessageSendingParams,
  richMessageInsert?: RichMessageMediaInsertOptions
) {
  let context: PopupContextValue;
  // Chat.setPeer changes the chat's ids in place, so capture the target before the popup starts setting up.
  const openedTarget = getChatTarget(chat);
  const openedType = chat.type;
  followTopicCreation(openedTarget);

  const [show, setShow] = createSignal(false);
  const [titleContent, setTitleContent] = createSignal<HTMLElement>();
  const [menuEl, setMenuEl] = createSignal<HTMLElement>();
  const [captionScrolled, setCaptionScrolled] = createSignal(false);
  const [isEphemeralComposer, setIsEphemeralComposer] = createSignal(false);

  let containerEl!: HTMLDivElement;
  let bodyEl!: HTMLDivElement;
  let scrollableEl!: HTMLDivElement;
  let scrollableCtx: ScrollableContextValue;
  let rendered = false;

  const listenerSetter = new ListenerSetter();
  const actionsMenuListenerSetter = new ListenerSetter();
  const closeCallbacks: (() => void)[] = [];

  const opensForEditing = isEditing();

  const btnConfirm = document.createElement('button');
  btnConfirm.classList.add('btn-primary', 'btn-color-primary');

  const mediaContainer = document.createElement('div');
  mediaContainer.classList.add('popup-photo');

  const animationGroup: AnimationItemGroup = 'NEW-MEDIA';

  const willAttach: WillAttach = {
    type: willAttachType,
    sendFileDetails: [],
    group: true
  };
  let wasDraft: DraftMessage.draftMessage | undefined;
  let messageInputField: InputFieldAnimated;
  let captionLengthMax: number;
  let currentFileSection: HTMLElement | undefined;
  let effectAccessor: Accessor<DocId | undefined> | undefined;
  let setEffectAccessor: Setter<DocId | undefined> | undefined;

  let activeActionsMenuItemDiv: HTMLElement | undefined;
  let activeActionsMenu: HTMLElement | undefined;
  let canShowActions = false;
  let isMediaEditorOpen = false;
  let layoutMiddlewareHelper: MiddlewareHelper;
  let mediaSortable: Sortable;
  let filesSortables: Sortable[] = [];
  let fileSectionLists: HTMLElement[] = [];
  const fileGlides = new WeakMap<HTMLElement, ReturnType<typeof createListGlide>>();
  let sendsUnderWay = 0;
  let lastRender = 0, laidOutRender = 0;
  const replacedByEarlierRenders: (() => void)[] = [];
  const itemMoves = new Set<Animation>();
  const spoilerRequests = new WeakMap<SendFileParams, number>();
  // Keep the file mapping for superseded items too. A drop can arrive after a render has replaced its item.
  const itemFiles = new WeakMap<HTMLElement, File>();
  const sortingLists = new Set<HTMLElement>();
  // * the size each item's spoiler is drawn for (getItemLayoutSize), and the redraw it is under for another: by its
  // * identity, as one size can be asked for again while an older redraw for it still runs
  const spoilerSizes = new WeakMap<SendFileParams, string>();
  const spoilerRedraws = new WeakMap<SendFileParams, {size: string}>();
  // * the files put under a spoiler: by the file, as an item made anew (a render that overlaps another) has no spoiler
  // * of its own yet to tell it by
  const spoileredFiles = new WeakSet<SendFileParams['file']>();
  let touchedItem: HTMLElement | null | undefined;
  let staleSpoilersObserver: AppWindowIntersectionObserver;
  let revealedItem: HTMLElement | undefined;
  let refocusedFile: SendFileParams['file'] | undefined;
  let moveStatus: HTMLElement;
  const renderKeys = new WeakMap<SendFileParams, ReturnType<typeof getRenderKey>>();
  const placeholders = new WeakSet<SendFileParams>();

  const cachedMediaEditorFiles = new WeakMap<Blob, File>;
  const pendingEditResults = new WeakMap<File, MediaEditorFinalResult>;
  const convertedFiles = new WeakMap<File, {file: File, width: number, height: number, duration: number}>;
  const failedConversions = new WeakSet<File>;
  const notPhotoFiles = new WeakSet<File | MyDocument>;
  // * images being told by their headers, an animation from a still picture, and GIFs until their conversion to a video
  // * is under way: what they go as is not known yet. A few bytes read each, so Send is not locked for them - a lock
  // * would blink on every image added - it sends nothing
  const pendingAnimationChecks = new Set<Promise<boolean>>;
  const fileConversions = new Map<File, {promise: Promise<void>, progress: Signal<number>, info: Promise<MovVideoInfo | undefined>}>;
  // * heavy work (conversions) waits for this so it doesn't jank the open animation
  const openAnimationDeferred = deferredPromise<void>();

  const sendingParams = ephemeralSnapshot || chat.getMessageSendingParams();
  const hasEphemeralReply = sendingParams.replyTo?._ === 'inputReplyToEphemeralMessage' ||
    (!!sendingParams.replyToMsgId && isEphemeralMessageId(sendingParams.replyToMsgId));
  let pinnedEphemeralSendingParams: MessageSendingParams;
  if(sendingParams.ephemeral && hasEphemeralReply) {
    pinnedEphemeralSendingParams = {
      ephemeral: true,
      ephemeralReceiverId: sendingParams.ephemeralReceiverId,
      peerId: sendingParams.peerId,
      threadId: sendingParams.threadId,
      replyToMsgId: sendingParams.replyToMsgId,
      replyTo: sendingParams.replyTo
    };
  }

  let ephemeralComposer = !!sendingParams.ephemeral;
  if(ephemeralComposer && inputFiles.length > 1) {
    inputFiles = inputFiles.slice(0, 1);
    toastNew({langPackKey: 'Ephemeral.SingleAttachment'});
  }

  let warnOfTooLarge: (() => void) | undefined;
  const files: File[] = filterUnique(dropUnsendableFiles(inputFiles.map((inputFile) => {
    // The {file, editResult} wrapper is the only variant carrying a `file` field; everything else
    // is a plain File. Cross-realm-safe (a Document PiP window's File isn't `instanceof` the main File).
    if(!('file' in inputFile)) {
      return normalizeFileMimeType(inputFile);
    }
    const file = normalizeFileMimeType(inputFile.file);
    pendingEditResults.set(file, inputFile.editResult);
    return file;
  }), (warn) => warnOfTooLarge = warn));

  if(inputFiles.length && !files.length) {
    warnOfTooLarge?.();
    return;
  }

  // no dictation runs into the field behind the popup until the popup is sure to open
  const releaseDictation = chat.input?.holdDictationForHandOff();

  canConvertGifToVideo(); // warm up the memo for the sync reads

  function createStarsState() {
    const [store, set] = createStore({
      hasMessage: false,
      isSplit: false,
      attachedFiles: files.length,
      starsAmount: chat.starsAmount || 0
    });

    const shouldCountMessage = () => +store.hasMessage * +store.isSplit;
    const totalMessages = createMemo(() => +shouldCountMessage() + store.attachedFiles);
    const totalStars = createMemo(() => store.starsAmount * totalMessages());

    return {store, set, totalMessages, totalStars};
  }

  let starsState: ReturnType<typeof createStarsState>;

  async function construct() {
    // * the files would go to the chat shown in its place; tdesktop closes the box too (`MainWidget::showHistory`)
    const isChatThere = () => !!chat.input && chat.type === openedType && isSameChatTarget(chat, openedTarget);
    const closeWithChat = () => {
      const chatChange = chat.middlewareHelper.get().create();
      context.middlewareHelper.onDestroy(() => chatChange.destroy());
      chatChange.onDestroy(async() => {
        // * a topic that has just got its id is the same one: `openedTarget` takes the id after the chat does
        await Promise.resolve();
        if(context.destroyed) return;
        if(isChatThere()) closeWithChat();
        else context.destroy();
      });
    };
    closeWithChat();
    if(!isChatThere()) {
      context.destroy();
      return;
    }

    const captionMaxLength = await context.managers.apiManager.getLimit('caption');
    captionLengthMax = captionMaxLength;

    const canSend = await canSendNewMedia({
      ...chat.getMessageSendingParams(),
      onlyVisible: true
    });
    if(context.destroyed) return;

    const canSendPhotos = !!canSend.send_photos;
    const canSendVideos = !!canSend.send_videos;
    const canSendDocs = !!canSend.send_docs;

    attachClickEvent(btnConfirm, () => send(), {listenerSetter, pressOnClick: true});

    const btnMenu = ButtonMenuToggle({
      listenerSetter,
      direction: 'bottom-left',
      canOpen: () => !send.isPending(),
      buttons: [{
        icon: 'plusround',
        text: 'Add',
        onClick: () => {
          chat.input.onAttachClick(
            false,
            !!richMessageInsert,
            !!richMessageInsert,
            undefined,
            !!richMessageInsert && !richMessageInsert.visualOnly
          );
        },
        verify: () => canHaveMultipleFiles()
      }, {
        icon: 'image',
        text: 'Popup.Attach.AsMedia',
        onClick: () => changeType('media'),
        verify: () => {
          if(!hasAnyMedia() || willAttach.type !== 'document' || isEditingMediaFromAlbum()) {
            return false;
          }

          if(!canSendPhotos && !canSendVideos) {
            return false;
          }

          if(!canSendPhotos || !canSendVideos) {
            const mimeTypes = canSendPhotos ? IMAGE_MIME_TYPES_SUPPORTED : VIDEO_MIME_TYPES_SUPPORTED;
            const {files} = partition(mimeTypes);
            if(files.length) {
              return false;
            }
          }

          return true;
        }
      }, {
        icon: 'document',
        text: 'SendAsFile',
        onClick: () => changeType('document'),
        verify: () => !richMessageInsert && files.length === 1 && willAttach.type !== 'document' && canSendDocs && !isEditingMediaFromAlbum()
      }, {
        icon: 'document',
        text: 'SendAsFiles',
        onClick: () => changeType('document'),
        verify: () => !richMessageInsert && files.length > 1 && willAttach.type !== 'document' && canSendDocs && !isEditingMediaFromAlbum()
      }, {
        icon: 'groupmedia',
        text: 'Popup.Attach.GroupMedia',
        onClick: () => changeGroup(true),
        verify: () => !willAttach.group && canGroupSomething() && canCheckIfHasGif() && !hasGif() && canHaveMultipleFiles()
      }, {
        icon: 'groupmediaoff',
        text: 'Popup.Attach.UngroupMedia',
        onClick: () => changeGroup(false),
        verify: () => willAttach.group && canGroupSomething() && canCheckIfHasGif() && !hasGif() && canHaveMultipleFiles()
      }, {
        icon: 'mediaspoiler',
        text: 'EnablePhotoSpoiler',
        onClick: () => changeSpoilers(true),
        verify: () => canToggleSpoilers(true, true)
      }, {
        icon: 'mediaspoiler',
        text: 'Popup.Attach.EnableSpoilers',
        onClick: () => changeSpoilers(true),
        verify: () => canToggleSpoilers(true, false)
      }, {
        icon: 'mediaspoileroff',
        text: 'DisablePhotoSpoiler',
        onClick: () => changeSpoilers(false),
        verify: () => canToggleSpoilers(false, true)
      }, {
        icon: 'mediaspoileroff',
        text: 'Popup.Attach.RemoveSpoilers',
        onClick: () => changeSpoilers(false),
        verify: () => canToggleSpoilers(false, false)
      }, {
        icon: 'captionup',
        text: 'CaptionAbove',
        onClick: () => moveCaption(true),
        verify: () => canMoveCaption() && !willAttach.invertMedia
      }, {
        icon: 'captiondown',
        text: 'CaptionBelow',
        onClick: () => moveCaption(false),
        verify: () => canMoveCaption() && !!willAttach.invertMedia
      }, {
        icon: 'cash_circle',
        text: 'PaidMedia.Menu.Edit',
        onClick: () => {
          showMakePaidPopup((value) => {
            setPaidMedia(value);
          }, willAttach.stars);
        },
        verify: () => !!willAttach.stars && canSendPaidMedia()
      }, {
        icon: 'cash_circle',
        text: 'PaidMedia.Menu',
        onClick: () => {
          showMakePaidPopup((value) => {
            setPaidMedia(value);
          });
        },
        verify: () => !willAttach.stars && canSendPaidMedia()
      }]
    });

    setMenuEl(btnMenu);

    let draft: LocalTextWithEntities | undefined;
    if(!ignoreInputValue) {
      const currentDraft = chat.input.getCurrentInputAsDraft();
      if(currentDraft?.rich_message) {
        // A media caption cannot carry rich_message. Keep the document in the composer.
        toastNew({langPackKey: 'RichMessage.Error.MediaUnsupported'});
      } else if(currentDraft) {
        wasDraft = currentDraft;
        draft = draftTextWithEntities(wasDraft);
        // * the field takes the draft silently, so onInput below never reports it
        starsState.set({hasMessage: !!draft.text.trim()});

        chat.input.messageInputField.value = '';
        // * not after a pause, as typing is: a draft another tab writes meanwhile would be erased
        chat.input.saveDraft();
      }
    }

    const isDraft = chat.input.isFieldDraft();
    let isGivenBack = false;
    const giveBack = () => {
      if(isGivenBack) return;
      isGivenBack = true;

      const isThere = isChatThere();
      const isGoneWithChat = !isThere || isSessionLeaving(getManagersSession(context.managers));
      // * nobody cancelled the window, it goes with its chat, or with the account (a lock, a switch)
      if(isGoneWithChat && isDraft) keepCaption();

      if(wasDraft) handDraftBack(isThere ? chat : undefined, openedTarget, wasDraft, isDraft, context.managers);
      wasDraft = undefined;
    };
    closeCallbacks.push(giveBack);
    // a hot update opens the popup again with no close before it: the draft is there to be taken again
    if(import.meta.hot) context.middlewareHelper.onDestroy(giveBack);

    createRoot((dispose) => {
      context.middlewareHelper.onDestroy(dispose);

      const children = InputFieldMessage({
        maxLength: captionLengthMax,
        animationGroup,
        listenerSetter,
        onScroll,
        onInput: (hasValue) => {
          // * it is told of late: the window may have gone by then, with its chat
          if(context.destroyed) return;
          starsState.set({hasMessage: hasValue});
          updateEphemeralComposer();
        },
        stars: starsState.totalStars,
        draft,
        ref: (inputField) => {
          messageInputField = inputField;
        },
        btnConfirm,
        sendOnShortcut: true,
        ai: chat.input.getAiEditorContext()
      });

      Portal({
        mount: containerEl,
        children
      });
    });
    updateEphemeralComposer();

    listenerSetter.add(scrollableEl)('scroll', onScroll);
    listenerSetter.add(scrollableEl)('scroll', followActiveActionsMenu);
    // * the items' moves to their places run on the timeline of the window they are in: one leaving it (a Document PiP
    // * window closed) ends them there, at their places, or they would hold the next reorder back. So do the files' rows
    context.middlewareHelper.get().onDestroy(onBeforeAppWindowChange(() => {
      itemMoves.forEach((animation) => animation.finish());
      fileSectionLists.forEach((section) => fileGlides.get(section)?.finish());
    }));

    if(Modes.a11y) {
      const forgetRefocus = () => {
        refocusedFile = undefined;
      };
      const middleware = context.middlewareHelper.get();
      middleware.onDestroy(bindActiveWindowListener((win) => win.document, 'keydown', (e) => {
        if(!isModifierKey(e)) {
          forgetRefocus();
        }
      }, {capture: true}));
      middleware.onDestroy(bindActiveWindowListener((win) => win.document, 'pointerdown', forgetRefocus, {capture: true}));

      moveStatus = document.createElement('div');
      moveStatus.classList.add('sr-only');
      moveStatus.setAttribute('role', 'status');
      bodyEl.append(moveStatus);
    }

    mediaSortable = createItemsSortable({
      list: mediaContainer,
      middleware: context.middlewareHelper.get(),
      axis: 'cells',
      itemSelector: MEDIA_ITEM_SELECTOR,
      onPickUp: () => hideActiveActionsMenu(),
      onSort: (_prevIdx, _newIdx, {items, from, to, element, rect}) => {
        moveItem(items, from, to, {dropped: rect ? {element, rect} : undefined});
      }
    });
    listenerSetter.add(mediaContainer)('keydown', onReorderKeyDown);
    // * nor a drag of the browser's own, of an image in an item: Firefox takes the gesture from the sorting for it; nor
    // * the browser's menu of a picture held (Android), which takes the long press that picks an item up. A menu the
    // * keyboard asks for is not the browser's (attachContextMenuListener)
    // * Both only where a drag can take the item up: one with nowhere to go keeps what the browser does with it
    const isSortableMedia = (target: HTMLElement) => {
      const item = target.closest<HTMLElement>('.popup-item');
      return target.matches('img, video, canvas') && item && hasOrder() && getItemRun(item).length > 1;
    };
    listenerSetter.add(mediaContainer)('dragstart', (e) => {
      if(isSortableMedia(e.target as HTMLElement)) {
        cancelEvent(e);
      }
    });
    // * a touch on a spoiler's cover loses its end with the cover, taken out of the document as the touch is held
    // * (revealed, taken off, drawn anew): that end goes to what it touched, so the drag, under way or to be, ends then
    let coverObserver: MutationObserver;
    listenerSetter.add(mediaContainer)('touchstart', (e) => {
      touchedItem = (e.target as Element).closest?.<HTMLElement>('.popup-item');
      coverObserver?.disconnect();
      const cover = (e.target as Element).closest?.('.media-spoiler-container');
      if(cover?.parentElement) {
        coverObserver = new MutationObserver(() => {
          if(!cover.isConnected) {
            coverObserver.disconnect();
            mediaSortable?.cancel();
          }
        });
        coverObserver.observe(cover.parentElement, {childList: true});
      }
    }, {passive: true});
    const onTouchEnd = (e: TouchEvent) => {
      if(e.touches.length) {
        return;
      }

      coverObserver?.disconnect();
      touchedItem = undefined;
    };
    const touchesMiddleware = context.middlewareHelper.get();
    touchesMiddleware.onDestroy(bindActiveWindowListener((win) => win.document, 'touchend', onTouchEnd, {capture: true, passive: true}));
    touchesMiddleware.onDestroy(bindActiveWindowListener((win) => win.document, 'touchcancel', onTouchEnd, {capture: true, passive: true}));
    touchesMiddleware.onDestroy(() => coverObserver?.disconnect());
    listenerSetter.add(mediaContainer)('contextmenu', (e) => {
      // * told by the event, else by a touch still down on the item (some browsers give a touch's menu no pointer type,
      // * and a touch screen's mouse a right click too: one after the touch has lifted, or elsewhere, is the mouse's)
      const pointerType = (e as PointerEvent).pointerType;
      const isTouch = pointerType ? pointerType === 'touch' : !!touchedItem?.contains(e.target as Node);
      if(e.isTrusted && isTouch && isSortableMedia(e.target as HTMLElement)) {
        e.preventDefault();
      }
    });

    if(chat.input.editMessage) {
      willAttach.invertMedia = chat.input.editMessage.pFlags?.invert_media;

      const {media} = chat.input.editMessage;
      if((media?._ === 'messageMediaPhoto' || media?._ === 'messageMediaDocument') && media.pFlags.spoiler) {
        spoileredFiles.add(gifDocument || files[0]);
      }
    }

    attachFiles();

    const release = () => {
      hideActiveActionsMenu();

      if(currentPopup === handle) {
        currentPopup = undefined;
      }
    };
    closeCallbacks.push(() => {
      files.length = 0;
      willAttach.sendFileDetails.length = 0;
      release();
    });
    if(import.meta.hot) context.middlewareHelper.onDestroy(release);

    if(chat.type === ChatType.Scheduled && isEditing()) {
      attachContextMenuListener({
        element: btnConfirm,
        callback: async(e) => {
          cancelEvent(e);
          if(send.isPending()) return;

          const middleware = context.middlewareHelper.get();
          const element = await ButtonMenu({
            buttons: [{
              text: 'MessageScheduleEditTime',
              icon: 'schedule',
              onClick: () => {
                const editMessage = chat.input.editMessage;
                scheduleSend(
                  () => send(true),
                  editMessage?.date ? makeDateFromTimestamp(editMessage.date) : undefined,
                  editMessage?.schedule_repeat_period,
                  undefined,
                  {canSendSilently: false}
                );
              }
            }],
            listenerSetter: listenerSetter
          });
          if(!middleware()) return;
          element.classList.add('menu-send', 'top-left');

          mountSendMenu(element, btnConfirm, 'top-left', middleware);

          await fastRafPromise();
          if(!middleware() || send.isPending()) {
            element.remove();
            return;
          }

          contextMenuController.openBtnMenu(element, () => {
            setTimeout(() => {
              element.remove();
            }, 400);
          }, btnConfirm);
        },
        listenerSetter: listenerSetter
      });
    }

    if(chat.type !== ChatType.Scheduled && !isEditing()) {
      createRoot((dispose) => {
        context.middlewareHelper.onDestroy(dispose);
        const [effect, setEffect] = createSignal<DocId | undefined>(wasDraft?.effect);
        effectAccessor = effect;
        setEffectAccessor = setEffect;
        btnConfirm.append(unwrapSolidElement(SelectedEffect({effect: () => effect() ?? ''})) as HTMLElement);
      });

      const sendMenu = new SendContextMenu({
        onSilentClick: () => {
          chat.input.sendSilent = true;
          send();
        },
        onScheduleClick: () => {
          scheduleSend(() => {
            send();
          });
        },
        onSendWhenOnlineClick: () => {
          chat.input.setScheduleTimestamp(SEND_WHEN_ONLINE_TIMESTAMP, () => {
            send();
          });
        },
        openSide: 'top-left',
        onContextElement: btnConfirm,
        middleware: context.middlewareHelper.get(),
        canSendWhenOnline: chat.input.canSendWhenOnline,
        onOpen: () => !ephemeralComposer && !send.isPending(),
        withEffects: () => chat.peerId.isUser() && chat.peerId !== rootScope.myId,
        effectsWithinMenu: () => true,
        effect: () => effectAccessor?.(),
        onEffect: (effect) => setEffectAccessor?.(effect)
      });

      sendMenu?.setPeerParams({peerId: chat.peerId, isPaid: !!chat.starsAmount});
    }

    currentPopup = handle;
  }

  function canConvertGif(file: File) {
    return canConvertGifToVideoSync() &&
      file.size <= MAX_EDITABLE_VIDEO_SIZE &&
      !failedConversions.has(file);
  }

  function canConvertMov(file: File | MyDocument): file is File {
    // Use lastModified to recognize a File across windows. A Document PiP File can fail instanceof File.
    return 'lastModified' in file &&
      isConvertibleMov(file) &&
      !failedConversions.has(file);
  }

  function isMediaFile(file: File | MyDocument) {
    return !notPhotoFiles.has(file) && (MEDIA_MIME_TYPES_SUPPORTED.has(getFileMimeType(file)) || canConvertMov(file));
  }

  function isVisualRichMessageFile(file: File | MyDocument) {
    const mimeType = getFileMimeType(file);
    if(!isVisualRichMessageMimeType(mimeType)) return false;
    return mimeType !== 'video/quicktime' || IS_MOV_SUPPORTED || canConvertMov(file);
  }

  // * the server only allows photos and plain videos in paid media, so GIF files
  // * are sent converted to silent videos — an unconvertible GIF can't be paid.
  // * Same for .mov files in browsers that can't play them natively: unconverted
  // * they go out as documents
  function hasUnpayableMedia(list: (File | MyDocument)[] = files) {
    return !!gifDocument || list.some((file) => {
      if(!isMediaFile(file)) {
        return true;
      }

      return getFileMimeType(file) === 'image/gif' &&
        !convertedFiles.has(file as File) &&
        !canConvertGif(file as File);
    });
  }

  function getEphemeralCommandResolution(caption?: string) {
    if(caption === undefined) {
      if(!messageInputField) {
        return {state: 'none'} as const;
      }

      caption = getRichValueWithCaret(messageInputField.input, true, false).value;
    }

    return chat.input.getEphemeralCommandResolution(caption || '');
  }

  function isEphemeralComposerMode(caption?: string) {
    return !!pinnedEphemeralSendingParams ||
      getEphemeralCommandResolution(caption).state !== 'none';
  }

  function canBePaid(type: WillAttachType, list: (File | MyDocument)[]) {
    return type === 'media' && list.length <= MESSAGES_ALBUM_MAX_SIZE && !hasUnpayableMedia(list);
  }

  async function canSendPaidMedia() {
    if(ephemeralComposer || richMessageInsert || isEditing() || !canBePaid(willAttach.type, files)) return false;
    return await context.managers.appPeersManager.isBroadcast(chat.peerId) &&
      !!(await context.managers.appProfileManager.getChannelFull(chat.peerId.toChatId())).pFlags.paid_media_allowed;
  }

  function willSendPaidMedia(batch = willAttach) {
    return batch.stars && canBePaid(batch.type, batch.sendFileDetails.map(({file}) => file));
  }

  function setPaidMedia(stars?: number) {
    willAttach.stars = stars;
    changeSpoilers(!!stars);
    setUnlockPlaceholders();
  }

  function takePriceOff() {
    setPaidMedia(undefined);
    toastNew({langPackKey: 'PaidMedia.PriceRemoved', langPackArguments: [MESSAGES_ALBUM_MAX_SIZE]});
  }

  function takeOffInvalidPrice() {
    if(willAttach.stars && !canBePaid(willAttach.type, files)) takePriceOff();
  }

  function setUnlockPlaceholders() {
    const {stars} = willAttach;
    const className = 'extended-media-buy';
    mediaContainer.querySelectorAll(`.${className}`).forEach((element) => element.remove());
    if(!stars || !willSendPaidMedia()) {
      return;
    }

    mediaContainer.querySelectorAll('.popup-item-album, .popup-item-media:not(.grouped-item)').forEach((element) => {
      const priceEl = document.createElement('span');
      priceEl.classList.add(className);
      priceEl.append(i18n('PaidMedia.Unlock', [paymentsWrapCurrencyAmount(stars, STARS_CURRENCY)]));
      element.append(priceEl);
    });
  }

  const onScroll = () => {
    const {input} = messageInputField;
    scrollableCtx.onSizeChange();
    setCaptionScrolled(input.scrollTop > 0 && input.scrollHeight > 130);
  };

  const followActiveActionsMenu = (): void => {
    const actions = activeActionsMenu;
    if(!actions || !activeActionsMenuItemDiv) return;

    const bcr = activeActionsMenuItemDiv.getBoundingClientRect();
    if(!canShowActionsForBcr(bcr)) return void hideActiveActionsMenu();

    actions.style.left = bcr.left + bcr.width / 2 + 'px';
    actions.style.top = bcr.bottom + 'px';
  };

  function getItemLayoutSize(item: SendFileParams) {
    // Read the layout size without the transform. A reorder can still be animating from the previous size.
    const {width: widthStr, height: heightStr} = item.itemDiv.style;

    let width: number, height: number;
    if(item.itemDiv.classList.contains('album-item')) {
      const parent = item.itemDiv.parentElement;
      const containerWidth = parent ? parseInt(parent.style.width) : 0;
      const containerHeight = parent ? parseInt(parent.style.height) : 0;

      width = +widthStr.slice(0, -1) / 100 * containerWidth;
      height = +heightStr.slice(0, -1) / 100 * containerHeight;
    } else {
      width = parseInt(widthStr);
      height = parseInt(heightStr);
    }

    return {width, height, key: `${Math.round(width)}x${Math.round(height)}`};
  }

  async function createMediaSpoiler(item: SendFileParams) {
    const middleware = item.middlewareHelper.get();
    const request = askForSpoiler(item);
    const {width, height, key: size} = getItemLayoutSize(item);

    const thumbnail = makeMediaSize(width, height).aspectFitted(makeMediaSize(40, 40));
    // An album cell can aspect-fit to zero pixels on one axis. The thumbnail canvas needs at least one pixel on both.
    const {url} = await scaleMediaElement({
      media: item.itemDiv.firstElementChild as HTMLImageElement,
      size: makeMediaSize(Math.max(1, thumbnail.width), Math.max(1, thumbnail.height)),
      toDataURL: true,
      quality: 0.2
    });

    const strippedBytes = getPreviewBytesFromURL(url);
    // Publish the preview bytes before the cover finishes so Send can include them while the spoiler is still being drawn.
    if(middleware() && spoilerRequests.get(item) === request) {
      item.strippedBytes = strippedBytes;
    }
    const photoSize: PhotoSize.photoStrippedSize = {
      _: 'photoStrippedSize',
      bytes: strippedBytes,
      type: 'i'
    };

    const photo: Photo.photo = {
      _: 'photo',
      sizes: [
        photoSize
      ],
      id: 0,
      access_hash: 0,
      date: 0,
      dc_id: 0,
      file_reference: [],
      pFlags: {}
    };

    const mediaSpoiler = await wrapMediaSpoiler({
      middleware,
      width,
      height,
      animationGroup,
      media: photo
    });

    if(!mediaSpoiler || !middleware() || spoilerRequests.get(item) !== request) {
      if(mediaSpoiler) destroyMediaSpoiler(mediaSpoiler);
      return;
    }

    return {mediaSpoiler, strippedBytes, size};
  }

  function askForSpoiler(item: SendFileParams) {
    const request = (spoilerRequests.get(item) || 0) + 1;
    spoilerRequests.set(item, request);
    return request;
  }

  function setMediaSpoiler(item: SendFileParams, created: NonNullable<Awaited<ReturnType<typeof createMediaSpoiler>>>) {
    item.strippedBytes = created.strippedBytes;
    item.mediaSpoiler = created.mediaSpoiler;
    spoilerSizes.set(item, created.size);
    item.itemDiv.append(created.mediaSpoiler);
  }

  async function applyMediaSpoiler(item: SendFileParams, noAnimation?: boolean) {
    item.spoiler = true;
    spoileredFiles.add(item.file);
    const spoilerToggle = item.itemDiv.querySelector<HTMLElement>('.spoiler-toggle');
    if(spoilerToggle) spoilerToggle.dataset.disabled = 'true';

    const middleware = item.middlewareHelper.get();
    const created = await createMediaSpoiler(item);
    if(!created) {
      return;
    }

    const {mediaSpoiler} = created;
    const isOn = () => middleware() && item.mediaSpoiler === mediaSpoiler;
    const animation = !noAnimation ?
      concealMediaSpoilerWithAnimation({
        mediaSpoiler,
        canAnimate: isOn
      }) :
      undefined;
    setMediaSpoiler(item, created);
    fitMediaSpoiler(item);

    if(animation) {
      await animation;
      if(!isOn()) return;
    }

    if(spoilerToggle) {
      spoilerToggle.dataset.toggled = 'true';
      delete spoilerToggle.dataset.disabled;
    }
  }

  function fitMediaSpoiler(item: SendFileParams) {
    // A revealed spoiler still goes with the attachment. Resizing its preview must keep the cover off.
    if(!item.mediaSpoiler || isMediaSpoilerRevealed(item.mediaSpoiler)) {
      return;
    }

    const {width, height, key: size} = getItemLayoutSize(item);
    if(!(width >= 1 && height >= 1)) {
      return;
    }

    if(spoilerSizes.get(item) !== size && spoilerRedraws.get(item)?.size !== size) {
      refreshMediaSpoiler(item);
    }
  }

  function fitSeenMediaSpoilers() {
    willAttach.sendFileDetails.forEach((params) => {
      if(!params.mediaSpoiler || spoilerSizes.get(params) === getItemLayoutSize(params).key) {
        return;
      }

      staleSpoilersObserver ??= createAppWindowIntersectionObserver((entries) => entries.forEach((entry) => {
        if(!entry.isIntersecting) {
          return;
        }

        staleSpoilersObserver.unobserve(entry.target);
        const params = willAttach.sendFileDetails.find(({itemDiv}) => itemDiv === entry.target);
        if(params) fitMediaSpoiler(params);
      }), {root: scrollableEl});
      staleSpoilersObserver.observe(params.itemDiv);
    });
  }

  async function refreshMediaSpoiler(item: SendFileParams) {
    const replaced = item.mediaSpoiler;
    if(!replaced) {
      return;
    }
    const redraw = {size: getItemLayoutSize(item).key};
    spoilerRedraws.set(item, redraw);
    let created: Awaited<ReturnType<typeof createMediaSpoiler>>;
    try {
      created = await createMediaSpoiler(item);
    } finally {
      if(spoilerRedraws.get(item) === redraw) {
        spoilerRedraws.delete(item);
      }
    }

    if(!created) {
      return;
    }

    if(item.mediaSpoiler !== replaced || isMediaSpoilerRevealed(replaced) || created.size !== getItemLayoutSize(item).key) {
      destroyMediaSpoiler(created.mediaSpoiler);
      return;
    }

    const focused = replaced.contains(replaced.ownerDocument.activeElement);
    setMediaSpoiler(item, created);
    destroyMediaSpoiler(replaced);
    if(focused) {
      created.mediaSpoiler.focus({preventScroll: true});
      if(revealedItem && replaced.contains(revealedItem)) {
        revealedItem = created.mediaSpoiler;
      }
    }
  }

  function dropSpoilerChoice(item: SendFileParams) {
    item.spoiler = false;
    spoileredFiles.delete(item.file);
    askForSpoiler(item);
  }

  function removeMediaSpoiler(item: SendFileParams) {
    dropSpoilerChoice(item);
    const spoilerToggle = item.itemDiv.querySelector<HTMLElement>('.spoiler-toggle');
    if(spoilerToggle) spoilerToggle.dataset.disabled = 'true';

    if(item.mediaSpoiler) {
      toggleMediaSpoiler({
        mediaSpoiler: item.mediaSpoiler,
        reveal: true,
        destroyAfter: true
      });
    }

    if(spoilerToggle) {
      delete spoilerToggle.dataset.toggled;
      delete spoilerToggle.dataset.disabled;
    }

    item.mediaSpoiler = undefined;
  }

  function appendDrops(element: HTMLElement) {
    bodyEl.append(element);
  }

  function partition(mimeTypes = MEDIA_MIME_TYPES_SUPPORTED) {
    const media: SendFileParams[] = [], files: SendFileParams[] = [], audio: SendFileParams[] = [];
    willAttach.sendFileDetails.forEach((d) => {
      if(notPhotoFiles.has(d.file)) {
        files.push(d);
      } else if(mimeTypes.has(getFileMimeType(d.file)) || (mimeTypes.has('video/mp4') && canConvertMov(d.file))) {
        media.push(d);
      } else if(AUDIO_MIME_TYPES_SUPPORTED.has(getFileMimeType(d.file) as any)) {
        audio.push(d);
      } else {
        files.push(d);
      }
    });

    return {
      media,
      files,
      audio
    };
  }

  function mediaCount() {
    return partition().media.length;
  }

  function hasAnyMedia() {
    return mediaCount() > 0;
  }

  function messagesCount(batch = willAttach) {
    let count = 0;
    iterate(() => {
      ++count;
    }, batch);

    return count;
  }

  function canGroupSomething() {
    let can = false;
    iterate((sendFileDetails) => can ||= sendFileDetails.length > 1, {...willAttach, group: true});
    return can;
  }

  function canToggleSpoilers(toggle: boolean, single: boolean) {
    if(willSendPaidMedia()) return false;

    let good = willAttach.type === 'media' && hasAnyMedia();
    if(single && good) {
      good = !!gifDocument || files.length === 1;
    }

    if(good) {
      const media = willAttach.sendFileDetails
      .filter((d) => isMediaFile(d.file))
      const mediaWithSpoilers = media.filter((d) => d.mediaSpoiler);

      good = single ? true : media.length > 1;

      if(good) {
        good = toggle ? media.length !== mediaWithSpoilers.length : media.length === mediaWithSpoilers.length;
      }
    }

    return good;
  }

  function changeType(type: WillAttachType) {
    if(type === 'document') {
      moveCaption(false);
    }

    willAttach.type = type;
    takeOffInvalidPrice();

    attachFiles();
  }

  function changeGroup(group: boolean) {
    willAttach.group = group;
    attachFiles();
  }

  function changeSpoilers(toggle: boolean) {
    partition().media.forEach((item) => {
      if(toggle && !item.mediaSpoiler) {
        applyMediaSpoiler(item);
      } else if(!toggle && item.mediaSpoiler) {
        removeMediaSpoiler(item);
      } else if(!toggle) {
        dropSpoilerChoice(item);
      }
    });
  }

  function canMoveCaption() {
    return !messageInputField.isEmpty() && willAttach.type === 'media';
  }

  function moveCaption(above: boolean) {
    willAttach.invertMedia = above || undefined;
  }

  const onKeyDown = (e: KeyboardEvent) => {
    if(Modes.a11y && shouldPreserveKeyboardFocus(e)) return;
    const target = e.target as HTMLElement;
    const {input} = messageInputField;
    if(target !== input) {
      if(target.tagName === 'INPUT' || target.isContentEditable || isMediaEditorOpen) {
        return;
      }

      input.focus();
      placeCaretAtEnd(input);
    }
  };

  function prepareEditedFileForSending(params: SendFileParams, editResult?: MediaEditorFinalResult): File | undefined {
    if(!editResult) return undefined;
    const result = editResult.getResult();
    if(!result || result instanceof Promise) return undefined;

    return wrapMediaEditorBlobInFile(params.file as File, result.blob, editResult.isVideo);
  }

  function getOutgoingFile(params: SendFileParams, type: WillAttachType, editResult = params.editResult) {
    return prepareEditedFileForSending(params, editResult) ||
      (shouldCompress(params.file, type) ? convertedFiles.get(params.file as File)?.file : undefined) ||
      params.scaledBlob ||
      params.file;
  }

  // * the server takes a WebP file into no album (MEDIA_EMPTY for the whole of it): it goes alone, as on Android
  function goesAlone(params: SendFileParams, type = willAttach.type) {
    return !shouldCompress(params.file, type) && getFileMimeType(getOutgoingFile(params, type)) === 'image/webp';
  }

  function prepareFileForSending(params: SendFileParams, type: WillAttachType, chosen?: ChosenAtSend) {
    const spoiler = chosen ? chosen.spoiler : !!params.spoiler;
    const editResult = chosen ? chosen.editResult : params.editResult;
    return {
      ...params,
      file: getOutgoingFile(params, type, editResult),
      width: editResult?.width || params.width,
      height: editResult?.height || params.height,
      spoiler,
      editResult: undefined
    };
  }

  async function insertRichMessageMedia(
    caption: string,
    entities: MessageEntity[],
    batch: WillAttach,
    chosen: Map<SendFileParams, ChosenAtSend>
  ) {
    if(!richMessageInsert) return;
    if(
      richMessageInsert.visualOnly &&
      batch.sendFileDetails.some(({file}) => (
        !isVisualRichMessageFile(file)
      ))
    ) {
      toastNew({langPackKey: 'RichMessage.Error.UnsupportedContent'});
      return;
    }
    const sendFileDetails: SendFileDetails[] = batch.sendFileDetails.map((params) => {
      return prepareFileForSending(params, batch.type, chosen.get(params));
    });
    const button = btnConfirm as HTMLButtonElement;
    button.disabled = true;
    try {
      const media = await Promise.all(sendFileDetails.map(async(sendFileDetails) => (
        context.managers.appMessagesManager.uploadRichMessageMedia({
          peerId: chat.peerId,
          sendFileDetails
        })
      )));
      await richMessageInsert.onInsert({
        caption,
        entities,
        grouped: !!batch.group && media.length > 1,
        media
      });
      wasDraft = undefined;
      handle.hide();
    } catch(err) {
      console.error('rich message media upload error', err);
      toastNew({langPackKey: 'Error.AnError'});
      button.disabled = false;
    }
  }

  // * the send menu stamps the one-shot flags (schedule date / silent) onto the
  // * ChatInput and only then delegates here, and this path never goes through
  // * onMessageSent — so drop them once the attempt is over, sent or rejected,
  // * otherwise the next message inherits them
  // * one at a time: pressed again while one is on its way, Send would send its files once more. On its way from the
  // * press, so that nothing of the popup changes from then on, until the files it found have gone or it has stopped
  const send = wrapAsyncClickHandler(async(force = false) => {
    cancelDrags();
    try {
      // * the press done with first, as it always was: on the timers of the window the popup is in (the tab's are held
      // * back while it is hidden under the client's Document PiP window)
      await new Promise<void>((resolve) => nodeWindowTimeout(() => btnConfirm, resolve));
      await performSend(force);
    } finally {
      chat.input?.resetSendingFlags();
      if(!context.destroyed) {
        applyEphemeralComposer();
      }
    }
  });

  async function performSend(force = false) {
    // sent already: it can be pressed until it has faded away
    if(context.destroyed) {
      return;
    }

    // the message whose media was to be replaced has been deleted: sent now, the new one would be posted as a message of its own
    if(opensForEditing && !isEditing()) {
      toastNew({langPackKey: 'MessageNotFound'});
      return;
    }

    // * the file to send doesn't exist yet, or what it goes as is not known yet: sent now, an animation would go as a
    // * photo, and the price it takes off once known would be gone after the priced photos had gone
    if(fileConversions.size || pendingAnimationChecks.size) {
      return;
    }

    if(isEditingMediaFromAlbum() && willAttach.type === 'media' && !files.every(isMediaFile)) {
      toastNew({langPackKey: 'EditMedia.NotForAlbum'});
      return;
    }

    const {value: caption, entities} = getRichValueWithCaret(messageInputField.input, true, false);
    if(caption.length > captionLengthMax) {
      toastNew({langPackKey: 'Error.PreviewSender.CaptionTooLong'});
      return;
    }

    const {input} = chat;
    const ephemeralCommandResolution = richMessageInsert ?
      {state: 'none'} as const : getEphemeralCommandResolution(caption);
    if(!richMessageInsert && !pinnedEphemeralSendingParams && !input.verifyEphemeralCommand(caption)) {
      return;
    }

    const ephemeralReceiverId = pinnedEphemeralSendingParams?.ephemeralReceiverId ||
      (
        ephemeralCommandResolution.state === 'resolved' ?
          ephemeralCommandResolution.receiverId :
          undefined
      );
    const isEphemeral = !!pinnedEphemeralSendingParams ||
      ephemeralCommandResolution.state !== 'none';
    if(isEphemeral && !isEditing() && (chat.type === ChatType.Scheduled || input.scheduleDate)) {
      toastNew({langPackKey: 'Ephemeral.CantSchedule'});
      return;
    }

    if(isEphemeral && willAttach.sendFileDetails.length > 1) {
      files.splice(1);
      willAttach.sendFileDetails.splice(1);
      toastNew({langPackKey: 'Ephemeral.SingleAttachment'});
    }

    const batch: WillAttach = {...willAttach, sendFileDetails: willAttach.sendFileDetails.slice()};
    // Freeze the user's choices at Send while keeping the original params so pending preview work can fill in its bytes.
    const chosen = new Map(batch.sendFileDetails.map((params): [SendFileParams, ChosenAtSend] => {
      // * the old media's spoiler is on the new one from the start, its cover only once it is drawn
      const spoiler = !!params.spoiler || isEditing() && shouldCompress(params.file) && spoileredFiles.has(params.file);
      return [params, {spoiler, editResult: params.editResult}];
    }));

    if(!isEditing() && !(await input.isSendingConfirmed()) || context.destroyed) {
      return;
    }

    const isSlowModeActive = () => input.showSlowModeTooltipIfNeeded({
      sendingFew: messagesCount(batch) > 1,
      container: btnConfirm.parentElement ?? undefined,
      element: btnConfirm
    });

    if(!richMessageInsert && !isEditing() && !isEphemeral && await isSlowModeActive()) {
      return;
    }

    const canSend = await canSendNewMedia({
      ...chat.getMessageSendingParams(),
      onlyVisible: isEphemeral
    });
    if(context.destroyed) {
      return;
    }

    batch.isMedia = batch.type === 'media' || undefined;
    const {sendFileDetails, isMedia} = batch;

    let foundBad = false;
    iterate((sendFileParams) => {
      if(foundBad) {
        return;
      }

      const isBad: (LangPackKey | undefined)[] = sendFileParams.map((params) => {
        const isVideoFile = () => VIDEO_MIME_TYPES_SUPPORTED.has(getFileMimeType(params.file) as any) || canConvertMov(params.file);
        const a: [Set<string> | (() => boolean), LangPackKey, ChatRights][] = [
          [AUDIO_MIME_TYPES_SUPPORTED, 'GlobalAttachAudioRestricted', 'send_audios'],
          [() => !isMediaFile(params.file), 'GlobalAttachDocumentsRestricted', 'send_docs']
        ];

        if(isMedia && !notPhotoFiles.has(params.file)) {
          a.unshift(
            [IMAGE_MIME_TYPES_SUPPORTED, 'GlobalAttachPhotoRestricted', 'send_photos'],
            [() => isVideoFile() && !!params.isAnimated, 'GlobalAttachGifRestricted', 'send_gifs'],
            [isVideoFile, 'GlobalAttachVideoRestricted', 'send_videos']
          );
        }

        const found = a.find(([verify]) => {
          return typeof(verify) === 'function' ? verify() : verify.has(getFileMimeType(params.file));
        });

        if(found) {
          return canSend[found[2]] ? undefined : found[1];
        }

        return (!isMedia && !canSend.send_docs && 'GlobalAttachDocumentsRestricted') || undefined;
      });

      const key = isBad.find((i): i is LangPackKey => typeof(i) === 'string');
      if(key) {
        toastNew({
          langPackKey: key
        });

        if(liteMode.isAvailable('animations')) {
          shake(bodyEl);
        }
      }

      foundBad ||= !!key;
    }, batch);

    if(foundBad) {
      return;
    }

    // * a price set over files that were changed under its popup: they never go out free unasked
    if(batch.stars && !willSendPaidMedia(batch)) {
      takePriceOff();
      return;
    }

    // * Premium, and its limit with it, can run out while the popup is open
    if(dropUnsendableFiles(files).length !== files.length) {
      return;
    }

    if(richMessageInsert) {
      await insertRichMessageMedia(caption, entities, batch, chosen);
      return;
    }

    if(chat.type === ChatType.Scheduled && !isEditing() && !force) {
      await scheduleSend(() => {
        send(true);
      }, chat.input.editMessage?.date ? makeDateFromTimestamp(chat.input.editMessage.date) : undefined);

      return;
    }

    const sendingParams = chat.getMessageSendingParams();
    if(isEphemeral) {
      Object.assign(sendingParams, pinnedEphemeralSendingParams);
      sendingParams.ephemeral = true;
      sendingParams.ephemeralReceiverId = ephemeralReceiverId;
    } else {
      sendingParams.ephemeral = undefined;
      sendingParams.ephemeralReceiverId = undefined;
    }

    const groupsCount = messagesCount(batch);
    const messageCount = sendFileDetails.length + +(!!caption.trim() && groupsCount > 1);
    const preparedPaymentResult = !isEphemeral && !input.editMsgId ?
      await input.paidMessageInterceptor.prepareStarsForPayment(messageCount) :
      undefined;
    if(preparedPaymentResult === PAYMENT_REJECTED) return;
    const groupSizes: number[] = [];
    iterate((group) => groupSizes.push(group.length), batch);
    // * a video that turned out to be a file meanwhile leaves the album: its caption would go as one message more than paid for
    if(context.destroyed || groupSizes.length !== groupsCount) {
      input.paidMessageInterceptor.takeBackPayment(preparedPaymentResult, messageCount);
      return;
    }
    sendingParams.confirmedPaymentResult = preparedPaymentResult;

    let pendingCaption: string | undefined = caption;
    let pendingEntities: MessageEntity[] | undefined = entities;
    let effect: DocId | undefined = effectAccessor?.();
    if(pendingCaption && groupsCount > 1) {
      context.managers.appMessagesManager.sendText({
        ...sendingParams,
        text: pendingCaption,
        entities: pendingEntities,
        effect
      });

      pendingCaption = pendingEntities = effect = undefined;
    }

    const isPaidMedia = willSendPaidMedia(batch);
    const details: SendFileDetails[] = sendFileDetails.map((params) => ({
      ...prepareFileForSending(params, batch.type, chosen.get(params)),
      ...(isPaidMedia ? {spoiler: undefined} : {}),
      ...(notPhotoFiles.has(params.file) ? {isMedia: false} : {})
    }));

    if(!chat.input.editMessage) {
      context.managers.appMessagesManager.sendGrouped({
        ...sendingParams,
        caption: pendingCaption,
        entities: pendingEntities,
        effect,
        isMedia,
        invertMedia: batch.invertMedia,
        stars: isPaidMedia ? batch.stars : undefined,
        sendFileDetails: details,
        groupSizes
      });
    } else {
      context.managers.appMessagesManager.editMessageMedia({
        message: chat.input.editMessage,
        text: pendingCaption ?? '',
        options: {
          entities: pendingEntities,
          invertMedia: batch.invertMedia,
          scheduleDate: sendingParams.scheduleDate,
          scheduleRepeatPeriod: sendingParams.scheduleRepeatPeriod,
          isMedia: notPhotoFiles.has(sendFileDetails[0].file) ? undefined : isMedia
        },
        sendFileDetails: details[0]
      }).catch((err: ApiError) => {
        if(err?.type !== 'UPLOAD_CANCELED') toastError(err, 'edit message media error', context.managers);
      });

      chat.input.onMessageSent();
    }

    if(isEphemeral && !isEditing()) {
      input.onMessageSent(true, true, true);
    } else if(sendingParams.replyToMsgId || sendingParams.suggestedPost) {
      input.onHelperCancel();
    }
    wasDraft = undefined;

    context.hide();
  }

  async function scaleImageForTelegram(
    image: HTMLImageElement,
    mimeType: MTMimeType,
    fileSize: number,
    objectURLs: ObjectURLScope,
    convertIncompatible?: boolean,
    // * what is sent, not a preview of a file that goes out as it is: put on white, JPEG has no alpha
    opaque?: boolean
  ) {
    const preparation = photoUploadPreparation(image.naturalWidth, image.naturalHeight, mimeType, fileSize, convertIncompatible);
    let url = image.src, scaledBlob: Blob | undefined;
    if(preparation) {
      const {blob} = await encodePreparedPhoto(image, preparation, opaque);

      scaledBlob = blob;
      objectURLs.release(url);
      url = objectURLs.create(blob);
      await renderImageFromUrlPromise(image, url);
    }

    return scaledBlob && {url, blob: scaledBlob};
  }

  function updateConfirmLock() {
    const pendingEdit = willAttach.sendFileDetails.some((params) => params.editResult?.getResult() instanceof Promise);
    btnConfirm.disabled = isMediaEditorOpen ||
      pendingEdit ||
      fileConversions.size > 0;
  }

  function mountItemProgress(itemDiv: HTMLElement, creationProgress: Signal<number>, promise: Promise<any>) {
    const div = document.createElement('div');
    const dispose = render(() => RenderProgressCircle({creationProgress}), div);
    itemDiv.append(div);

    promise.finally(() => {
      div.remove();
      dispose();
    }).catch(noop);
  }

  function getMediaConversion(file: File) {
    let conversion = fileConversions.get(file);
    if(!conversion) {
      const progress = createSignal(0);
      const infoDeferred = deferredPromise<MovVideoInfo | undefined>();
      const convertedPromise = getFileMimeType(file) === 'image/gif' ?
        openAnimationDeferred.then(() => gifToVideo(file, progress[1])) :
        movToVideo(file, progress[1], (info) => infoDeferred.resolve(info), openAnimationDeferred);
      const promise = convertedPromise.then((converted) => {
        convertedFiles.set(file, {
          file: wrapMediaEditorBlobInFile(file, converted.blob, true),
          width: converted.width,
          height: converted.height,
          duration: Math.ceil(converted.duration)
        });
      }, (err) => {
        console.error('media conversion error', err);
        failedConversions.add(file);

        if(!context.destroyed) {
          if(willAttach.stars && hasUnpayableMedia()) {
            takePriceOff();
          } else {
            toastNew({langPackKey: 'Error.AnError'});
          }
        }
      }).finally(() => {
        fileConversions.delete(file);
        infoDeferred.resolve(undefined);

        if(!context.destroyed) {
          updateConfirmLock();
          pause(0).then(() => attachFiles());
        }
      });

      fileConversions.set(file, conversion = {promise, progress, info: infoDeferred});
      updateConfirmLock();
    }

    return conversion;
  }

  async function convertGifMedia(params: SendFileParams) {
    const {itemDiv} = params;
    const file = params.file as File;
    placeholders.add(params);
    // Mark GIFs animated before conversion so the preview never groups them into an album they would leave once converted.
    params.isAnimated = true;

    const img = new Image();

    img.alt = '';
    itemDiv.append(img);
    const url = params.objectURL = params.objectURLs.create(file);
    await renderImageFromUrlPromise(img, url);
    params.width = img.naturalWidth;
    params.height = img.naturalHeight;

    const conversion = getMediaConversion(file);
    mountItemProgress(itemDiv, conversion.progress, conversion.promise);
    appendPlaceholderMovesButton(params);
  }

  async function convertMovMedia(params: SendFileParams) {
    const {itemDiv} = params;
    const file = params.file as File;
    placeholders.add(params);

    const conversion = getMediaConversion(file);

    const video = createVideo({middleware: params.middlewareHelper.get()});
    video.src = params.objectURL = params.objectURLs.create(file);
    video.autoplay = true;
    video.controls = false;
    video.muted = true;
    video.addEventListener('timeupdate', () => {
      video.pause();
    }, {once: true});
    itemDiv.append(video);

    const info = await conversion.info;
    params.width = info?.width || 320;
    params.height = info?.height || 240;
    if(info && !info.hasAudio && 'webkitAudioDecodedByteCount' in HTMLMediaElement.prototype) {
      params.isAnimated = canVideoBeAnimated({
        noSound: true,
        size: file.size,
        isEditingMediaFromAlbum: isEditingMediaFromAlbum()
      });
    }

    mountItemProgress(itemDiv, conversion.progress, conversion.promise);
    appendPlaceholderMovesButton(params);
  }

  async function attachMedia(params: SendFileParams): Promise<void> {
    const {itemDiv} = params;
    itemDiv.classList.add('popup-item-media');

    let file = params.file as File;

    // * GIFs are converted to silent videos right away, so they can be edited and
    // * priced (the server rejects animated documents in paid media). params.file
    // * KEEPS the original — files lookups rely on its identity; the converted
    // * file is rendered here and substituted at send time
    if(getFileMimeType(file) === 'image/gif' && file.size <= MAX_EDITABLE_VIDEO_SIZE && !failedConversions.has(file)) {
      const converted = convertedFiles.get(file);
      if(converted) {
        file = converted.file;
        params.width = converted.width;
        params.height = converted.height;
        params.duration = converted.duration;
        params.isAnimated = true;
      } else {
        const starting = canConvertGifToVideo().then(async(canConvert) => {
          if(canConvert) await convertGifMedia(params);
          return canConvert;
        });
        pendingAnimationChecks.add(starting);
        if(await starting.finally(() => pendingAnimationChecks.delete(starting))) {
          return;
        }
      }
    } else if(canConvertMov(file)) {
      const converted = convertedFiles.get(file);
      if(converted) {
        file = converted.file;
        params.width = converted.width;
        params.height = converted.height;
        params.duration = converted.duration;
      } else {
        return convertMovMedia(params);
      }
    }

    const isVideo = getFileMimeType(file).startsWith('video/');

    const editResult = params.editResult;

    let promise: Promise<void> | undefined;

    function addVideoTime() {
      if(params.isAnimated || !params.duration) return;
      const videoTime = document.createElement('span');
      videoTime.classList.add('video-time');
      videoTime.textContent = toHHMMSS(params.duration, false);
      itemDiv.append(videoTime);
    }

    function addGifLabel() {
      if(!params.isAnimated) return;
      const gifLabel = i18n('AttachGif');
      gifLabel.classList.add('video-time');
      itemDiv.append(gifLabel);
    }

    if(editResult) {
      const currentEditResult = editResult;
      const result = currentEditResult.getResult();

      if(!(result instanceof Promise)) {
        if(currentEditResult.isVideo) {
          await putEditedImage(currentEditResult.preview);
          await putEditedVideo(result);
          addGifLabel();
          addVideoTime();
        } else {
          await putEditedImage(result.blob, true);
          if(!isValidPhotoDimensions(currentEditResult.width, currentEditResult.height)) {
            return attachNotPhoto(params);
          }
        }
      } else {
        placeholders.add(params);
        await putEditedImage(currentEditResult.preview);

        if(currentEditResult.creationProgress) {
          mountItemProgress(itemDiv, currentEditResult.creationProgress, result);
        }
        updateConfirmLock();

        result.then(() => {
          if(!context.destroyed) {
            pause(0).then(() => !context.destroyed && attachFiles());
          }
        }).catch(async(err) => {
          // * a render cancelled by the user is rejected with a mark, not with an error
          if(err instanceof Error && !context.destroyed) toastNew({langPackKey: 'MediaEditor.EditFailed'});
          params.editResult = undefined;
          if(!context.destroyed) {
            pause(0).then(() => !context.destroyed && attachFiles());
          }

          hideActiveActionsMenu();
        }).finally(() => {
          updateConfirmLock();
          hideActiveActionsMenu();
        });
      }

      async function putEditedImage(blob?: Blob, saveObjectURL = false) {
        if(blob) {
          const url = params.objectURLs.create(blob);
          if(saveObjectURL) params.objectURL = url;

          const img = new Image();

          img.alt = '';
          await renderImageFromUrlPromise(img, url);

          img.className = 'popup-item-media-extend-full';

          itemDiv.append(img);
        }

        params.width = currentEditResult.width;
        params.height = currentEditResult.height;
      }

      async function putEditedVideo(result: MediaEditorFinalResultPayload) {
        const video = createVideo({middleware: params.middlewareHelper.get()});
        const url = params.objectURLs.create(result.blob);
        video.src = params.objectURL = url;
        video.autoplay = true;
        video.controls = false;
        video.muted = true;
        video.loop = true;

        video.className = 'popup-item-media-extend-full';

        itemDiv.append(video);

        await onMediaLoad(video as HTMLMediaElement)

        params.width = currentEditResult.width;
        params.height = currentEditResult.height;
        params.duration = getKnownDuration(video.duration);
        params.isAnimated = canVideoBeAnimated({
          noSound: !result.hasSound,
          size: result.blob.size,
          isEditingMediaFromAlbum: isEditingMediaFromAlbum()
        });

        const thumb = result.thumb || await createPosterFromVideo(video);

        params.thumb = {
          url: params.objectURLs.create(thumb.blob),
          isCover: !params.isAnimated && !!result.thumb,
          ...thumb
        };
      }
    } else if(isVideo) {
      const middleware = params.middlewareHelper.get();
      const video = createVideo({middleware});
      video.src = params.objectURL = params.objectURLs.create(file);
      video.autoplay = true;
      video.controls = false;
      video.muted = true;

      video.addEventListener('timeupdate', () => {
        video.pause();
      }, {once: true});

      itemDiv.append(video);

      let error: unknown;
      try {
        const promise = onMediaLoad(video as HTMLMediaElement);
        await handleVideoLeak(video, promise);
      } catch(err) {
        error = err;
      }

      // * no picture (a codec the browser lacks, sound alone), so neither a size nor a frame to send it with: it goes as
      // * a file. An item laid out anew meanwhile has lost its source, which says nothing of the file
      if(middleware() && (error || !video.videoWidth || !video.videoHeight)) {
        return attachNotPhoto(params);
      }

      if(error) {
        throw error;
      }

      params.width = video.videoWidth;
      params.height = video.videoHeight;
      params.duration = Math.floor(getKnownDuration(video.duration));

      const audioDecodedByteCount = (video as any).webkitAudioDecodedByteCount;
      if(audioDecodedByteCount !== undefined && !params.isAnimated) {
        const noSound = !audioDecodedByteCount;
        params.isAnimated = canVideoBeAnimated({
          noSound,
          size: file.size,
          isEditingMediaFromAlbum: isEditingMediaFromAlbum()
        });
      }

      const thumb = await createPosterFromVideo(video);
      params.thumb = {
        url: params.objectURLs.create(thumb.blob),
        ...thumb
      };

      addGifLabel();
      addVideoTime();
    } else {
      // Animated images go as files to preserve playback. An album photo replacement takes the first frame to stay a photo.
      if(!isEditingMediaFromAlbum()) {
        const animationCheck = isAnimatedWebp(file);
        pendingAnimationChecks.add(animationCheck);
        const isAnimated = await animationCheck;
        pendingAnimationChecks.delete(animationCheck);
        if(isAnimated) {
          return attachNotPhoto(params);
        }
      }

      const img = new Image();
      img.alt = '';
      itemDiv.append(img);

      const url = params.objectURL = params.objectURLs.create(file);
      await renderImageFromUrlPromise(img, url);

      const mimeType = getFileMimeType(params.file) as MTMimeType;
      if(mimeType !== 'image/gif' && !isValidPhotoDimensions(img.naturalWidth, img.naturalHeight)) {
        return attachNotPhoto(params);
      }

      const scaled = await scaleImageForTelegram(img, mimeType, file.size, params.objectURLs, true, true);
      if(scaled) {
        params.objectURL = scaled.url;
        params.scaledBlob = scaled.blob;
      }

      params.width = img.naturalWidth;
      params.height = img.naturalHeight;

      if(getFileMimeType(file) === 'image/gif') {
        params.isAnimated = true;

        promise = Promise.all([
          getGifDuration(img).then((duration) => {
            params.duration = Math.ceil(duration);
          }),

          createPosterFromMedia(img).then((thumb) => {
            params.thumb = {
              url: params.objectURLs.create(thumb.blob),
              ...thumb
            };
          })
        ]).then(() => {});
      }
    }
    {
      const createActions = async(forMenu = false) => {
        if(
          activeActionsMenuItemDiv === itemDiv ||
          context.destroyed ||
          send.isPending() ||
          (!canShowActions && (!forMenu || !willAttach.sendFileDetails.includes(params))) ||
          (!forMenu && (itemMoves.size || mediaContainer.classList.contains('is-reordering')))
        ) return;
        const bcr = itemDiv.getBoundingClientRect();
        if(!forMenu && !canShowActionsForBcr(bcr)) return;

        hideActiveActionsMenu();

        activeActionsMenuItemDiv = itemDiv;

        const actions = document.createElement('div');
        activeActionsMenu = actions;
        actions.classList.add('popup-item-media-action-menu');
        const itemCls = 'popup-item-media-action';

        const canEditVideo = await supportsVideoEncoding() && file.size <= MAX_EDITABLE_VIDEO_SIZE;
        if(activeActionsMenu !== actions || context.destroyed) return;

        let equalizeIcon: HTMLElement | undefined;
        if(!willAttach.stars && getFileMimeType(file) !== 'image/gif' && (!isVideo || canEditVideo)) {
          import('../mediaEditor');

          equalizeIcon = Modes.a11y ?
            ButtonElement(itemCls, {icon: 'equalizer', ariaLabel: 'Edit', noRipple: true}) :
            Icon('equalizer', itemCls);
          equalizeIcon.addEventListener('click', async() => {
            hideActiveActionsMenu();
            MarkupTooltip.getInstance().hide();

            const source = itemDiv.querySelector('video') || itemDiv.querySelector('img');
            if(!source) return;
            btnConfirm.disabled = true;

            const {openMediaEditorFromMedia} = await import('../mediaEditor');
            if(context.destroyed) return;

            isMediaEditorOpen = true;
            const mediaSrc = params.objectURLs.create(file);

            openMediaEditorFromMedia({
              source,
              rect: itemDiv.getBoundingClientRect(),
              animatedCanvasSize: [params.width ?? 0, params.height ?? 0],
              mediaType: isVideo ? 'video' : 'image',
              mediaSrc,
              getMediaBlob: async() => file,
              managers: context.managers,
              imageType: 'image/jpeg',
              imageQuality: file.size > PHOTO_HEAVY_BYTES ? PHOTO_COMPRESSED_QUALITY : undefined,
              onEditFinish: (result) => {
                params.editResult = result;
                attachFiles();
              },
              editingMediaState: params.editResult?.editingMediaState,
              onClose: (hasGif) => {
                params.objectURLs.release(mediaSrc);
                isMediaEditorOpen = false;
                if(!hasGif) updateConfirmLock();
              },
              canImageResultInGIF: !isEditingMediaFromAlbum() && canEditVideo
            });
          });
        }

        let spoilerToggle: HTMLElement | undefined;
        if(!willAttach.stars) {
          const toggle = Modes.a11y ?
            ButtonElement(`${itemCls} spoiler-toggle`, {ariaLabel: 'EnablePhotoSpoiler', noRipple: true}) :
            document.createElement('span');
          if(!Modes.a11y) toggle.classList.add(itemCls, 'spoiler-toggle');
          toggle.setAttribute('aria-pressed', String(!!params.mediaSpoiler));
          if(params.mediaSpoiler) toggle.dataset.toggled = 'true';
          toggle.append(Icon('mediaspoiler', 'spoiler-on'), Icon('mediaspoileroff', 'spoiler-off'));
          toggle.addEventListener('click', () => {
            if(toggle.dataset.disabled) return;
            toggle.dataset.toggled = toggle.dataset.toggled === 'true' ? 'false' : 'true';
            toggle.setAttribute('aria-pressed', toggle.dataset.toggled);
            !params.mediaSpoiler ? applyMediaSpoiler(params) : removeMediaSpoiler(params);
          });
          spoilerToggle = toggle;
        }

        const deleteIcon = Modes.a11y ?
          ButtonElement(itemCls, {icon: 'delete', ariaLabel: 'Delete', noRipple: true}) :
          Icon('delete', itemCls);
        deleteIcon.addEventListener('click', () => removeFile(params));

        const resultPromise = params?.editResult?.getResult();
        let cancelBtn: HTMLElement | undefined;
        if(resultPromise instanceof Promise) {
          actions.classList.add('popup-item-media-action-menu-cancel');
          if(Modes.a11y) {
            cancelBtn = ButtonElement('popup-item-media-action-menu-cancel-btn', {text: 'Cancel', noRipple: true});
          } else {
            cancelBtn = document.createElement('div');
            cancelBtn.append(i18n('Cancel'));
            cancelBtn.classList.add('popup-item-media-action-menu-cancel-btn');
          }
          cancelBtn.addEventListener('click', () => {
            params.editResult?.cancel?.();
          });
        }

        actions.append(...[cancelBtn, equalizeIcon, spoilerToggle, deleteIcon].filter((el): el is HTMLElement => !!el));

        actions.style.left = bcr.left + bcr.width / 2 + 'px';
        actions.style.top = bcr.bottom + 'px';

        getOverlayRoot().append(actions);
        await afterTwoFrames();
        if(activeActionsMenu !== actions) return;
        actions.style.opacity = '1';

        const listener = (e: MouseEvent) => {
          if(actions.inert) return;
          if(
            (e.target as HTMLElement)?.closest?.('.popup-item-media-action-menu') ||
            e.target === itemDiv ||
            itemDiv.contains(e.target as Node)
          ) return;
          hideActiveActionsMenu();
        }
        actionsMenuListenerSetter.add(itemDiv.ownerDocument)('pointermove', listener);
        actionsMenuListenerSetter.add(itemDiv.ownerDocument)('keydown', () => {
          if(actions.inert) return;
          hideActiveActionsMenu();
        }, {capture: true});
        if(IS_MOBILE) {
          actionsMenuListenerSetter.add(itemDiv.ownerDocument)('pointerdown', listener);
        }
      }

      let actionsPromise: Promise<void> | undefined;
      const showActions = (forMenu?: boolean) => {
        return actionsPromise ??= createActions(forMenu).finally(() => actionsPromise = undefined);
      };

      if(Modes.a11y) {
        const menuButtons: (ButtonMenuItemOptionsVerifiable & {checked?: boolean})[] = [];
        const moreButton = createItemMenuButton(params, 'popup-item-media-more', 'AccDescr.MediaActions', 'top-end', {
          getButtons: async() => {
            await showActions(true);
            const actions = activeActionsMenu;
            if(!actions || activeActionsMenuItemDiv !== itemDiv) return null;
            actions.inert = true;
            actions.style.opacity = '0';
            menuButtons.splice(0, menuButtons.length, ...(Array.from(actions.children) as HTMLButtonElement[]).map((element) => ({
              regularText: element.getAttribute('aria-label') || element.textContent,
              checked: element.hasAttribute('aria-pressed') ? element.getAttribute('aria-pressed') === 'true' : undefined,
              onClick: () => element.click()
            })));
            return menuButtons;
          },
          onOpenAfter: () => {
            menuButtons.forEach(({element, checked}) => {
              if(checked === undefined || !element) return;
              element.setAttribute('role', 'menuitemcheckbox');
              element.setAttribute('aria-checked', String(checked));
            });
          },
          onClose: () => { hideActiveActionsMenu(); }
        });
        moreButton.disabled = !canShowActions;
        itemDiv.append(moreButton);
      }

      // * a finger's tap ends in a click on whatever is under it by then: shown any earlier, the menu itself takes that
      // * click, and a picture is removed or hidden with a spoiler by a button nobody has seen
      const onPointer = (e: PointerEvent) => {
        if(e.pointerType !== 'touch') showActions();
      };
      itemDiv.addEventListener('pointermove', onPointer);
      itemDiv.addEventListener('pointerup', onPointer);
      itemDiv.addEventListener('click', () => showActions());
    }

    return promise;
  }

  /** What is given back to the chat's field is the caption as it is by now */
  function keepCaption() {
    if(richMessageInsert || !messageInputField || messageInputField.isEmpty()) return;
    const {value, entities} = getRichValueWithCaret(messageInputField.input, true, false);
    // * a link's preview is of the text it was made for
    const media = wasDraft?.message === value ? wasDraft.media : undefined;
    wasDraft = {_: 'draftMessage', pFlags: {}, date: tsNow(true), ...wasDraft, message: value, entities, media};
  }

  function removeFile(params: SendFileParams) {
    const idx = files.findIndex((file) => file === params.file);
    if(idx < 0 || send.isPending()) return;
    hideActiveActionsMenu();
    files.splice(idx, 1);
    if(files.length) {
      attachFiles();
      return;
    }

    // * with its last file taken out the window gives the text back, as in tdesktop
    keepCaption();
    context.destroy();
  }

  async function hideActiveActionsMenu() {
    actionsMenuListenerSetter.removeAll();

    const el = activeActionsMenu;
    activeActionsMenu = activeActionsMenuItemDiv = undefined;

    if(!el) return;
    el.style.opacity = '0';
    el.style.pointerEvents = 'none';
    el.inert = true;
    await delay(200);
    el?.remove();
  }

  function wrapMediaEditorBlobInFile(originalFile: File, editedBlob: Blob, isVideo: boolean) {
    const cached = cachedMediaEditorFiles.get(editedBlob);
    if(cached) return cached;

    let name = originalFile.name;

    const imageTypeToExtMap: Record<string, string> = {
      'image/jpeg': 'jpg',
      'image/jpg': 'jpg',
      'image/png': 'png',
      'image/webp': 'webp'
    };

    if(isVideo) name = name.replace(/\.[^.]+$/, '.mp4');
    else if(editedBlob.type in imageTypeToExtMap) {
      const ext = '.' + imageTypeToExtMap[editedBlob.type];
      name = name.replace(/\.[^.]+$/, ext);
      if(!name.endsWith(ext)) name = name.replace(/\.+$/, '') + ext;
    }

    const result = new File([editedBlob], name, {type: editedBlob.type});
    cachedMediaEditorFiles.set(editedBlob, result);

    return result;
  }

  function attachNotPhoto(params: SendFileParams): Promise<void> {
    notPhotoFiles.add(params.file);
    // * the priced media must not go out free: the price comes off at once, as for an unpayable file added - not when
    // * the items are laid out, with a Send in between
    if(willAttach.stars) {
      takePriceOff();
    }

    params.itemDiv.replaceChildren();
    params.itemDiv.classList.remove('popup-item-media');
    return attachDocument(params);
  }

  async function attachDocument(params: SendFileParams): ReturnType<typeof attachMedia> {
    const {itemDiv} = params;
    itemDiv.classList.add('popup-item-document');

    const editResult = await params.editResult?.getResult();
    const file = editResult ?
      wrapMediaEditorBlobInFile(params.file as File, editResult.blob, !!params.editResult?.isVideo) :
      params.file as File;

    const isPhoto = getFileMimeType(file).startsWith('image/');
    const isAudio = AUDIO_MIME_TYPES_SUPPORTED.has(getFileMimeType(file) as any);
    if(isPhoto || isAudio || file.size < 20e6) {
      params.objectURL ||= params.objectURLs.create(file);
    }

    const attributes: DocumentAttribute[] = [];

    let img: HTMLImageElement | undefined, coverUrl: string | undefined, isDrawn = false;
    if(isPhoto && params.objectURL) {
      img = new Image();
      img.alt = '';
      await renderImageFromUrlPromise(img, params.objectURL);
      // * the browser may not know the format (HEIC, TIFF): such a picture gets the icon of a file, not an empty thumbnail
      isDrawn = hasLoadedURL(params.objectURL);
      const scaled = await scaleImageForTelegram(img, file.type as MTMimeType, file.size, params.objectURLs);
      if(scaled) {
        params.objectURL = scaled.url;
      }
    }

    if(isAudio && params.objectURL) {
      const tagsPromise = readAudioTags(file);
      let duration: number | undefined;
      try {
        const audio = new Audio();
        audio.src = params.objectURL;
        audio.muted = true;
        audio.autoplay = true;
        await onMediaLoad(audio);
        duration = params.duration = audio.duration;
      } catch(err) {
        console.error('audio loading error', err);
      }

      const {title, performer, cover} = await tagsPromise;
      params.audioTitle = title;
      params.audioPerformer = performer;
      if(cover) {
        params.thumb = cover;
        coverUrl = params.objectURLs.create(cover.blob);
      }

      if(duration !== undefined || title || performer) {
        attributes.push({
          _: 'documentAttributeAudio',
          duration: duration ?? 0,
          title,
          performer,
          pFlags: {}
        });
      }
    }

    const doc: MyDocument = {
      _: 'document',
      file,
      file_name: file.name || '',
      size: file.size,
      type: isAudio ? 'audio' : (isDrawn ? 'photo' : undefined),
      access_hash: 0,
      attributes,
      date: 0,
      dc_id: 0,
      file_reference: [],
      id: 0,
      pFlags: {},
      duration: params.duration
    };

    let cacheContext: ThumbCache | undefined;
    if(params.objectURL) {
      cacheContext = {
        url: params.objectURL,
        downloaded: file.size,
        type: THUMB_TYPE_FULL
      };
    }

    const docDiv = await wrapDocument({
      message: {
        _: 'message',
        pFlags: {
          is_outgoing: true
        },
        mid: 0,
        peerId: 0,
        media: {
          _: 'messageMediaDocument',
          document: doc
        }
      } as any,
      middleware: params.middlewareHelper.get(),
      clickable: true,
      cacheContext,
      cover: coverUrl,
      fontWeight: isAudio ? 400 : undefined // a track's name is bold in the messages only
    });

    if(img) {
      params.width = img.naturalWidth;
      params.height = img.naturalHeight;
    }

    itemDiv.append(docDiv);

    createRoot((dispose) => {
      params.middlewareHelper.get().onDestroy(dispose);
      Button.Icon({
        icon: 'delete',
        class: 'popup-item-document-delete',
        noRipple: true,
        onClick: (e) => {
          e.stopPropagation();
          removeFile(params);
        },
        ref: (ref) => itemDiv.append(ref)
      });
    });

    if(Modes.a11y) {
      const moreButton = createItemMenuButton(params, 'popup-item-document-more', 'Popup.Attach.FileActions', 'bottom-end');
      const deleteButton = itemDiv.querySelector('.popup-item-document-delete');
      if(deleteButton) deleteButton.before(moreButton);
      else itemDiv.append(moreButton);
    }
  }

  function getRenderKey({file, editResult}: SendFileParams) {
    return {
      editResult,
      state: [
        shouldCompress(file),
        notPhotoFiles.has(file),
        convertedFiles.has(file as File),
        failedConversions.has(file as File),
        fileConversions.has(file as File),
        editResult?.getResult() instanceof Promise
      ].join()
    };
  }

  function isDrawnAsIs(params: SendFileParams) {
    const drawn = renderKeys.get(params);
    if(!drawn || pendingEditResults.has(params.file as File)) {
      return false;
    }

    // * one drawn as a stand-in for a conversion or an edit under way is that only while it is: the key, read once it
    // * was drawn, can be of a conversion that failed meanwhile
    if(placeholders.has(params) && !fileConversions.has(params.file as File) && !(params.editResult?.getResult() instanceof Promise)) {
      return false;
    }

    const now = getRenderKey(params);
    return drawn.editResult === now.editResult && drawn.state === now.state;
  }

  const attachFile = (file: File | MyDocument, oldParams?: Partial<SendFileParams>) => {
    const shouldCompressFile = shouldCompress(file);

    const itemDiv = document.createElement('div');
    itemDiv.classList.add('popup-item');
    itemFiles.set(itemDiv, file as File);

    const params: SendFileParams = {
      file,
      ...(oldParams || {})
    } as any;

    // do not pass these properties to worker
    defineNotNumerableProperties(params, ['scaledBlob', 'middlewareHelper', 'objectURLs', 'itemDiv', 'mediaSpoiler']);

    params.middlewareHelper = context.middlewareHelper.get().create();
    params.objectURLs = new ObjectURLScope();
    params.itemDiv = itemDiv;

    const middleware = params.middlewareHelper.get();
    middleware.onDestroy(() => params.objectURLs.dispose());

    const promise = gifDocument ?
      attachGifDocument(params) :
      (shouldCompressFile ? attachMedia(params) : attachDocument(params));
    willAttach.sendFileDetails.push(params);
    return promise.then(() => {
      renderKeys.set(params, getRenderKey(params));
    }, (err) => {
      itemDiv.style.backgroundColor = '#000';
      console.error('error rendering file', err);
    }).finally(() => {
      if(!middleware()) {
        params.objectURLs.dispose();
      }
    });
  };

  async function attachGifDocument(params: SendFileParams) {
    const itemDiv = params.itemDiv;
    itemDiv.classList.add('popup-item-media');

    const doc = params.file as MyDocument;
    params.width = doc.w;
    params.height = doc.h;
    params.duration = doc.duration;
    params.isAnimated = true;

    const size = calcImageInBox(doc.w ?? 0, doc.h ?? 0, MAX_WIDTH, 320);
    itemDiv.style.width = size.width + 'px';
    itemDiv.style.height = size.height + 'px';

    const loadPromises: Promise<any>[] = [];
    await wrapVideo({
      doc,
      container: itemDiv as HTMLDivElement,
      boxWidth: size.width,
      boxHeight: size.height,
      lazyLoadQueue: undefined,
      noInfo: true,
      group: animationGroup,
      middleware: params.middlewareHelper.get(),
      withoutPreloader: true,
      loadPromises
    });

    await Promise.all(loadPromises);

    const gifLabel = i18n('AttachGif');
    gifLabel.classList.add('video-time');
    itemDiv.append(gifLabel);

    return params;
  }

  function shouldCompress(file: File | MyDocument, type = willAttach.type) {
    return type === 'media' && isMediaFile(file);
  }

  function onRender() {
    if(rendered) {
      return;
    }

    rendered = true;

    listenerSetter.add(getOverlayRoot())('keydown', onKeyDown);
    animationIntersector.setOnlyOnePlayableGroup(animationGroup);
    closeCallbacks.push(() => {
      animationIntersector.setOnlyOnePlayableGroup();
    });
    setShow(true);

    const resolveOpenAnimation = () => openAnimationDeferred.resolve();
    if(!liteMode.isAvailable('animations')) {
      resolveOpenAnimation();
    }

    if(context.element) {
      listenerSetter.add(context.element)('transitionend', resolveOpenAnimation, {once: true});
    }
    pause(400).then(resolveOpenAnimation);
  }

  function appendMediaToContainer(params: SendFileParams) {
    if(shouldCompress(params.file)) {
      currentFileSection = undefined;

      const size = calcImageInBox(params.width ?? 0, params.height ?? 0, MAX_WIDTH, 320);
      params.itemDiv.style.width = size.width + 'px';
      params.itemDiv.style.height = size.height + 'px';
      params.itemDiv.style.aspectRatio = `${size.width} / ${size.height}`;

      mediaContainer.append(params.itemDiv);
      return;
    }

    if(!currentFileSection) {
      const items = document.createElement('div');
      const middleware = layoutMiddlewareHelper.get();
      let sectionEl!: HTMLDivElement;
      createRoot((dispose) => {
        Section({
          class: 'popup-send-photo-documents',
          ref: (ref: HTMLDivElement) => {
            sectionEl = ref;
          },
          children: [items]
        });

        middleware.onDestroy(dispose);
      });
      mediaContainer.append(sectionEl);
      currentFileSection = items;

      fileSectionLists.push(items);
    }

    currentFileSection.append(params.itemDiv);
  }

  function createFilesSortable(items: HTMLElement) {
    return createItemsSortable({
      list: items,
      middleware: layoutMiddlewareHelper.get(),
      onDrop: ({items, from, to}) => reorderFiles(items, from, to),
      onSort: (idx, newIdx, {element}) => {
        if(items.isConnected && element.parentElement === items) {
          moveFileRow(element, items, newIdx, idx);
        } else if(!isRendering()) {
          relayoutItems({animate: false});
        }
      }
    });
  }

  function hasGif(batch = willAttach) {
    return batch.sendFileDetails.some((params) => params.isAnimated);
  }

  function canCheckIfHasGif() {
    const {sendFileDetails} = willAttach;

    return sendFileDetails.every((params) => !(params?.editResult?.getResult() instanceof Promise));
  }

  function iterate(cb: (sendFileDetails: SendFileParams[]) => void, batch = willAttach) {
    const {sendFileDetails, type} = batch;

    if(!batch.group || (hasGif(batch) && !willSendPaidMedia(batch))) {
      sendFileDetails.forEach((p) => cb([p]));
      return;
    }

    const length = sendFileDetails.length;
    for(let i = 0; i < length;) {
      const firstFile = sendFileDetails[i].file;
      let k = 0, isAudio: boolean | undefined;
      for(; k < 10 && i < length; ++i, ++k) {
        const file = sendFileDetails[i].file;
        const _isAudio = AUDIO_MIME_TYPES_SUPPORTED.has(getFileMimeType(file) as any);
        isAudio ??= _isAudio;
        if(
          _isAudio !== isAudio ||
          shouldCompress(firstFile, type) !== shouldCompress(file, type) ||
          (k && (goesAlone(sendFileDetails[i - k], type) || goesAlone(sendFileDetails[i], type)))
        ) {
          break;
        }
      }

      cb(sendFileDetails.slice(i - k, i));
    }
  }

  function isSuggestingPost() {
    return !!chat?.input?.suggestedPost;
  }

  function isEditing() {
    return !!chat?.input?.editMessage;
  }

  function isEditingMediaFromAlbum() {
    return !!chat?.input?.editMessage?.grouped_id;
  }

  function canHaveMultipleFiles() {
    return !ephemeralComposer &&
      canAddMultipleRichMessageMedia(richMessageInsert?.allowMultiple) &&
      !isEditing() &&
      !isSuggestingPost() &&
      !gifDocument;
  }

  function canShowActionsForBcr(bcr: DOMRect) {
    const scrollableBcr = scrollableEl.getBoundingClientRect();
    const approximateCenterY = bcr.bottom - 20;

    return approximateCenterY >= scrollableBcr.top && approximateCenterY <= scrollableBcr.bottom;
  }

  function afterTwoFrames() {
    return doubleNodeFrame(() => mediaContainer);
  }

  function afterRender() {
    // * by the timer of the window the popup is in: the tab under a Document PiP one can have its timers held back
    nodeWindowTimeout(() => mediaContainer, () => {
      canShowActions = true;
      willAttach.sendFileDetails.forEach(({itemDiv}) => {
        const button = itemDiv.querySelector<HTMLButtonElement>('.popup-item-media-more');
        if(button) button.disabled = false;
      });

      const file = refocusedFile;
      refocusedFile = undefined;
      const params = file && !context.destroyed ? willAttach.sendFileDetails.find((params) => params.file === file) : undefined;
      const button = params && getItemFocusTarget(params.itemDiv);
      const {activeElement, body} = mediaContainer.ownerDocument;
      // The popup can give focus to its first control after losing an item. That fallback still allows restoring focus to the replacement.
      if(button && (!activeElement || activeElement === body || (context.element && activeElement === getFocusableElements(context.element)[0]))) {
        button.focus({preventScroll: true});
        revealInScroll(button);
      }
    }, 200);

    willAttach.sendFileDetails.forEach((params) => {
      const editResult = params.editResult;
      if(editResult?.animatedPreview) {
        const img = editResult.animatedPreview;
        const bcr = img.getBoundingClientRect();
        const left = bcr.left + bcr.width / 2, top = bcr.top + bcr.height / 2, width = bcr.width, height = bcr.height;
        const targetBcr = params.itemDiv.getBoundingClientRect();
        const leftDiff = (targetBcr.left + targetBcr.width / 2) - left;
        const topDiff = (targetBcr.top + targetBcr.height / 2) - top;
        animateValue(
          0, 1, 200,
          (progress) => {
            img.style.transform = `translate(calc(${
              progress * leftDiff
            }px - 50%), calc(${
              progress * topDiff
            }px - 50%))`;
            img.style.width = lerp(width, targetBcr.width, progress) + 'px';
            img.style.height = lerp(height, targetBcr.height, progress) + 'px';
          },
          {
            onEnd: () => {
              img.remove();
              editResult.animatedPreview = undefined;
            }
          }
        )
      }
    });
  }

  function updateEphemeralComposer() {
    // * a bot's command typed while a send is on its way would take off files the send takes: it applies once the send
    // * is over, if the popup is still there
    if(send.isPending()) {
      return;
    }

    applyEphemeralComposer();
  }

  function applyEphemeralComposer() {
    const nextEphemeralComposer = isEphemeralComposerMode();
    const changed = nextEphemeralComposer !== ephemeralComposer;
    ephemeralComposer = nextEphemeralComposer;
    setIsEphemeralComposer(nextEphemeralComposer);
    if(!changed || !nextEphemeralComposer) {
      return;
    }

    if(files.length > 1) {
      files.splice(1);
      toastNew({langPackKey: 'Ephemeral.SingleAttachment'});
      if(willAttach.sendFileDetails.length) {
        attachFiles();
      }
    }

    if(willAttach.stars) {
      setPaidMedia(undefined);
    }
  }

  function addFiles(newFiles: File[]) {
    if(context.destroyed || send.isPending()) {
      return;
    }

    newFiles = filterUnique(dropUnsendableFiles(newFiles.map(normalizeFileMimeType)));
    if(richMessageInsert?.visualOnly) newFiles = newFiles.filter(isVisualRichMessageFile);

    if(!canHaveMultipleFiles() && files.length) {
      if(isEditingMediaFromAlbum() && willAttach.type === 'media') {
        const found = newFiles.length;
        newFiles = newFiles.filter(isMediaFile);
        if(found && !newFiles.length) toastNew({langPackKey: 'EditMedia.NotForAlbum'});
      }

      if(newFiles.length) {
        if(spoileredFiles.has(files[0])) spoileredFiles.add(newFiles[0]);
        files.splice(0, Infinity, newFiles[0]);
        attachFiles();
      }
      return;
    }

    if(!canHaveMultipleFiles()) newFiles.splice(1);

    const toPush = newFiles.filter((file) => {
      const found = files.find((_file) => {
        return _file.lastModified === file.lastModified && _file.name === file.name && _file.size === file.size;
      });

      return !found;
    });

    if(toPush.length) {
      files.push(...toPush);

      takeOffInvalidPrice();

      attachFiles();
    }
  }

  function setStarsAmount(starsAmount: number) {
    starsState.set({starsAmount});
  }

  function getTitleSubject(): [MediaTitleKind, number] {
    if(gifDocument) {
      return ['gif', 1];
    }

    if(willAttach.type === 'document') {
      return ['file', files.length];
    }

    let foundPhotos = 0, foundVideos = 0, foundFiles = 0;
    files.forEach((file) => {
      const mimeType = getFileMimeType(file);
      if(notPhotoFiles.has(file)) ++foundFiles;
      else if(mimeType === 'image/gif') ++foundVideos;
      else if(mimeType.startsWith('image/')) ++foundPhotos;
      else if(mimeType.startsWith('video/')) ++foundVideos;
      else ++foundFiles;
    });

    if([foundPhotos, foundVideos, foundFiles].filter((n) => n > 0).length > 1) {
      return ['file', files.length];
    }

    if(foundPhotos) return ['photo', foundPhotos];
    if(foundVideos) return ['video', foundVideos];
    return ['file', foundFiles];
  }

  function setTitle() {
    const [kind, count] = getTitleSubject();

    if(isEditing()) {
      setTitleContent(i18n(REPLACE_TITLE_KEYS[kind]));
      return;
    }

    setTitleContent(i18n(SEND_TITLE_KEYS[kind], [count]));
  }

  function layoutItems() {
    mediaSortable?.cancel();

    layoutMiddlewareHelper?.destroy();
    layoutMiddlewareHelper = context.middlewareHelper.get().create();
    filesSortables = [];
    fileSectionLists.forEach((section) => fileGlides.get(section)?.finish());
    fileSectionLists = [];
    itemMoves.forEach((animation) => animation.cancel());
    itemMoves.clear();
    mediaContainer.classList.remove('is-moving-items');

    sortSendFileDetails();
    const filesRuns: HTMLElement[][] = [];
    let filesRun: HTMLElement[] | undefined;
    willAttach.sendFileDetails.forEach(({itemDiv, file}) => {
      // * Its size is the new layout's to give, as to an item put in for the first time: a cell the album's layout
      // * gives no valid width (the browser drops a negative one) is not left at the width of its old place
      itemDiv.classList.remove('album-item', 'grouped-item', 'popup-item-stacked', 'is-dragging');
      itemDiv.style.top = itemDiv.style.insetInlineStart = itemDiv.style.transform = '';
      itemDiv.style.width = itemDiv.style.height = itemDiv.style.aspectRatio = '';
      resetAlbumItemCorners(itemDiv);

      if(shouldCompress(file)) {
        filesRun = undefined;
      } else {
        if(!filesRun) filesRuns.push(filesRun = []);
        filesRun.push(itemDiv);
      }
    });

    filesRuns.forEach((run) => run.forEach((itemDiv) => {
      const moreButton = itemDiv.querySelector<HTMLElement>('.popup-item-document-more');
      if(moreButton) {
        moreButton.hidden = !hasOrder() || run.length < 2;
        itemDiv.classList.toggle('has-more-button', !moreButton.hidden);
      }
    }));

    mediaContainer.replaceChildren();
    const mediaItems = willAttach.sendFileDetails.filter(({file}) => shouldCompress(file)).length;
    const isMediaSortable = hasOrder() && mediaItems > 1;
    mediaContainer.classList.toggle('is-sortable', isMediaSortable);
    if(Modes.a11y) willAttach.sendFileDetails.forEach(({itemDiv}) => {
      const movesButton = itemDiv.querySelector<HTMLElement>('.popup-item-media-moves');
      if(movesButton) movesButton.hidden = !isMediaSortable;
    });
    currentFileSection = undefined;
    const filesLength = gifDocument ? 1 : files.length;
    starsState.set({attachedFiles: filesLength, isSplit: messagesCount() > 1});

    if(!filesLength) {
      return;
    }

    setTitle();

    iterate((sendFileDetails) => {
      if(shouldCompress(sendFileDetails[0].file) && sendFileDetails.length > 1) {
        currentFileSection = undefined;
        const albumContainer = document.createElement('div');
        albumContainer.classList.add('popup-item-album', 'popup-item');
        albumContainer.append(...sendFileDetails.map((s) => s.itemDiv));

        albumContainer.style.setProperty('--album-spacing', ALBUM_SPACING + 'px');
        const {width, height} = prepareAlbum({
          container: albumContainer,
          items: sendFileDetails.map((o) => ({w: o.width ?? 0, h: o.height ?? 0})),
          maxWidth: MAX_WIDTH,
          minWidth: 100,
          spacing: ALBUM_SPACING
        });

        albumContainer.style.aspectRatio = `${width} / ${height}`;
        mediaContainer.append(albumContainer);
      } else {
        sendFileDetails.forEach((params) => {
          appendMediaToContainer(params);
        });
      }
    });

    const topLevelItems = mediaContainer.children;
    for(let i = 1; i < topLevelItems.length; ++i) {
      const prev = topLevelItems[i - 1];
      const curr = topLevelItems[i];
      if(prev.classList.contains('popup-item') && curr.classList.contains('popup-item')) {
        curr.classList.add('popup-item-stacked');
      }
    }

    setUnlockPlaceholders();
    describeItemPositions();
    filesSortables = fileSectionLists.filter((items) => items.childElementCount > 1).map(createFilesSortable);
    setMovesUnavailable(isRendering());
  }

  function isRendering() {
    return laidOutRender !== lastRender;
  }

  function hasOrder() {
    return canHaveMultipleFiles() && files.length > 1;
  }

  function cancelDrags() {
    return Promise.all([mediaSortable, ...filesSortables].map((sortable) => sortable?.cancel()));
  }

  async function scheduleSend(...[onPick, ...args]: Parameters<typeof chat.input.scheduleSending>) {
    const {stars} = willAttach;
    // Hold the order before the scheduler checks whether Send When Online is available. The picker may open after that lookup.
    ++sendsUnderWay;
    cancelDrags();
    try {
      await chat.input.scheduleSending(() => {
        // * the price came off while the date was picked (a video turned out to be a file): nothing goes free unasked
        if(willAttach.stars === stars) onPick?.();
        else chat.input.resetSendingFlags();
      }, ...args);
    } finally {
      --sendsUnderWay;
    }
  }

  function canReorder() {
    return hasOrder() &&
      !isRendering() &&
      !send.isPending() &&
      !sendsUnderWay &&
      !isMediaEditorOpen &&
      !context.destroyed;
  }

  function canDragItems() {
    return openAnimationDeferred.isFulfilled &&
      !itemMoves.size &&
      !fileSectionLists.some((section) => fileGlides.get(section)?.isGliding()) &&
      !isSorting() &&
      canReorder();
  }

  function isSorting() {
    for(const list of sortingLists) {
      if(!list.classList.contains('is-reordering')) {
        sortingLists.delete(list);
      }
    }

    return sortingLists.size > 0;
  }

  function createItemsSortable(options: Pick<ConstructorParameters<typeof Sortable>[0],
    'list' | 'middleware' | 'axis' | 'itemSelector' | 'onPickUp' | 'onDrop' | 'onSort'>) {
    return new Sortable({
      scrollable: {container: scrollableEl},
      threshold: PRESSABLE_DRAG_THRESHOLD,
      moveInDom: false,
      enabled: canDragItems,
      staticRun: true,
      edgeScrollOnMove: true,
      ignoreSelector: '.audio-waveform, .progress-line',
      ...options,
      onPickUp: (element) => {
        isSorting();
        sortingLists.add(options.list);
        options.onPickUp?.(element);
      },
      onEnd: () => {
        sortingLists.delete(options.list);
      }
    });
  }

  function moveItem(items: HTMLElement[], from: number, to: number, options: Parameters<typeof relayoutItems>[0] = {}) {
    const element = items[from];
    if(!reorderFiles(items, from, to) || isRendering()) {
      return;
    }

    const section = element.parentElement;
    if(!element.matches(MEDIA_ITEM_SELECTOR) && section && items.every((item) => item.parentElement === section)) {
      let glide = fileGlides.get(section);
      if(!glide) fileGlides.set(section, glide = createListGlide(section, {getViewport: () => scrollableEl}));
      glide.mutate(() => moveFileRow(element, section, to, from));
      if(options.reveal) revealInScroll(options.reveal);
      return;
    }

    relayoutItems(options);
  }

  function moveFileRow(element: HTMLElement, section: HTMLElement, to: number, from: number) {
    const {activeElement} = element.ownerDocument;
    const focused = Modes.a11y && element.contains(activeElement) ? activeElement as HTMLElement : undefined;
    positionElementByIndex(element, section, to, from);
    describeItemPositions();
    focused?.focus({preventScroll: true});
  }

  function reorderFiles(items: HTMLElement[], from: number, to: number) {
    const runFiles: File[] = [];
    for(const itemDiv of items) {
      const file = itemFiles.get(itemDiv);
      if(!file) {
        return false;
      }

      runFiles.push(file);
    }

    const indexes = from !== to && reorderIndexes(files.map((file, index) => ({id: file, index})), runFiles);
    if(!indexes) {
      return false;
    }

    moveArrayItem(runFiles, from, to);
    indexes.forEach((fileIndex, idx) => {
      files[fileIndex] = runFiles[idx];
    });

    sortSendFileDetails();
    return true;
  }

  function sortSendFileDetails() {
    const {sendFileDetails} = willAttach;
    sendFileDetails.splice(0, sendFileDetails.length, ...putInOrder(sendFileDetails, files, (params) => params.file as File));
  }

  function relayoutItems({dropped, animate = true, reveal}: {
    dropped?: {element: HTMLElement, rect: DOMRect},
    animate?: boolean,
    reveal?: HTMLElement
  }) {
    if(context.destroyed) {
      return;
    }

    hideActiveActionsMenu();
    animate &&= liteMode.isAvailable('motion');

    const before = new Map<HTMLElement, {rect: DOMRect, corners: number[][]}>();
    if(animate) willAttach.sendFileDetails.forEach(({itemDiv}) => {
      before.set(itemDiv, {
        rect: itemDiv === dropped?.element ? dropped.rect : itemDiv.getBoundingClientRect(),
        corners: getCornerRadii(itemDiv)
      });
    });
    const heightBefore = animate ? mediaContainer.getBoundingClientRect().height : 0;

    const focused = layoutItemsKeepingFocus();

    // * the albums' new layout can be of another height: the media go to it with the items rather than at once, or
    // * the popup, which stands in the middle of the window, would jump by half of the difference. Its first step
    // * holds at once, so the places the items are measured at below are in the popup as it stands
    const heightAfter = animate ? mediaContainer.getBoundingClientRect().height : heightBefore;
    if(Math.abs(heightAfter - heightBefore) >= 1) {
      addItemMove(mediaContainer.animate([
        {height: heightBefore + 'px'},
        {height: heightAfter + 'px'}
      ], ITEM_MOVE_TIMING));
    }

    revealedItem = reveal && focused && reveal.contains(focused) ? focused : reveal;
    if(revealedItem) {
      revealInScroll(revealedItem);
    }

    onScroll();

    if(!animate) {
      fitSeenMediaSpoilers();
      mediaContainer.classList.remove('is-moving-items');
      revealedItem = undefined;
      return;
    }

    const moves: {itemDiv: HTMLElement, from: DOMRect, to: DOMRect, fromCorners: number[][], toCorners: number[][]}[] = [];
    const viewport = scrollableEl.getBoundingClientRect();
    willAttach.sendFileDetails.forEach((params) => {
      const {itemDiv} = params;
      const was = before.get(itemDiv);
      const to = itemDiv.getBoundingClientRect();
      if(to.bottom > viewport.top && to.top < viewport.bottom) {
        fitMediaSpoiler(params);
      }

      if(!was || !to.width || !to.height) {
        return;
      }

      const from = was.rect;

      const moved = Math.abs(from.width - to.width) >= 1 || Math.abs(from.height - to.height) >= 1 ||
        Math.abs(from.left - to.left) >= 1 || Math.abs(from.top - to.top) >= 1;
      const seen = Math.max(from.bottom, to.bottom) > viewport.top && Math.min(from.top, to.top) < viewport.bottom;
      if(moved && seen) {
        moves.push({itemDiv, from, to, fromCorners: was.corners, toCorners: getCornerRadii(itemDiv)});
      }
    });

    const cornersAt = (corners: number[][], scaleX: number, scaleY: number) => Object.fromEntries(CORNERS.map((corner, idx) => {
      return [corner, `${corners[idx][0] / scaleX}px ${corners[idx][1] / scaleY}px`];
    }));

    moves.forEach(({itemDiv, from, to, fromCorners, toCorners}) => {
      const isDropped = itemDiv === dropped?.element;
      if(isDropped) {
        itemDiv.classList.add('is-dropping');
      }

      const scaleX = from.width / to.width, scaleY = from.height / to.height;
      const transform = `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${scaleX}, ${scaleY})`;
      addItemMove(itemDiv.animate([
        {transformOrigin: '0 0', transform},
        {transformOrigin: '0 0', transform: 'none'}
      ], ITEM_MOVE_TIMING), isDropped ? () => itemDiv.classList.remove('is-dropping') : undefined);
      // * the corners in an effect of their own, which is drawn on every frame: only an item with rounded ones has it,
      // * and the move of the others is the compositor's alone
      if([...fromCorners, ...toCorners].some(([x, y]) => x || y)) {
        addItemMove(itemDiv.animate([cornersAt(fromCorners, scaleX, scaleY), cornersAt(toCorners, 1, 1)], ITEM_MOVE_TIMING));
      }
    });

    if(!itemMoves.size) {
      revealedItem = undefined;
    }
  }

  function getCornerRadii(element: HTMLElement) {
    const style = getComputedStyle(element);
    const {a: scaleX, d: scaleY} = style.transform === 'none' ? {a: 1, d: 1} : new DOMMatrixReadOnly(style.transform);
    return CORNERS.map((corner) => {
      const [x, y = x] = style[corner].split(' ').map((value) => parseFloat(value) || 0);
      return [x * scaleX, y * scaleY];
    });
  }

  function addItemMove(animation: Animation, onEnd?: () => void) {
    itemMoves.add(animation);
    mediaContainer.classList.add('is-moving-items');
    animation.finished.catch(noop).then(() => {
      const tracked = itemMoves.delete(animation);
      onEnd?.();
      if(tracked && !itemMoves.size && !context.destroyed) {
        fitSeenMediaSpoilers();
        const revealed = revealedItem;
        revealedItem = undefined;
        if(revealed?.isConnected && revealed.contains(revealed.ownerDocument.activeElement)) {
          revealInScroll(revealed);
        }

        mediaContainer.classList.remove('is-moving-items');
        onScroll();
      }
    });
  }

  function onReorderKeyDown(e: KeyboardEvent) {
    // * not under a drag: its drop would put back the order it began with
    if(!canReorder() || isSorting()) {
      return;
    }

    reorderByKey(e, {
      previous: ['ArrowUp'],
      next: ['ArrowDown'],
      getRun: (target) => {
        const item = target.closest<HTMLElement>(`${MEDIA_ITEM_SELECTOR}, .popup-item-document`);
        return item && mediaContainer.contains(item) ? {item, items: getItemRun(item)} : undefined;
      },
      move: (items, from, to) => {
        const item = items[from];
        moveItem(items, from, to, {reveal: item});
        announceMove(item);
      }
    });
  }

  function announceMove(item: HTMLElement) {
    const items = getItemRun(item);
    if(moveStatus && item.isConnected) {
      moveStatus.textContent = I18n.format('Popup.Attach.Moved', true, [items.indexOf(item) + 1, items.length]);
    }
  }

  function describeItemPositions() {
    if(!Modes.a11y) {
      return;
    }

    const describe = (items: HTMLElement[]) => items.forEach((itemDiv, idx) => {
      const trigger = itemDiv.querySelector<HTMLElement>('.popup-item-media-more, .popup-item-document-more');
      if(!trigger) {
        return;
      }

      let description = itemDiv.querySelector<HTMLElement>(':scope > .popup-item-position');
      if(!description) {
        description = document.createElement('span');
        description.classList.add('sr-only', 'popup-item-position');
        // Hide the position text from screen-reader browsing. The actions button still reads it through aria-describedby.
        description.setAttribute('aria-hidden', 'true');
        description.id = createUniqueId();
        itemDiv.append(description);
        trigger.setAttribute('aria-describedby', description.id);
      }

      const name = document.createElement('span');
      name.dir = 'auto';
      name.textContent = itemFiles.get(itemDiv)?.name || '';
      description.replaceChildren(i18n('Popup.Attach.ItemPosition', [name, idx + 1, items.length]));
    });

    describe(Array.from(mediaContainer.querySelectorAll<HTMLElement>(MEDIA_ITEM_SELECTOR)));
    new Set(Array.from(mediaContainer.querySelectorAll<HTMLElement>('.popup-item-document'), (item) => item.parentElement))
    .forEach((list) => list && describe(Array.from(list.children) as HTMLElement[]));
  }

  function positionItemMenu(button: HTMLElement, menu: HTMLElement, direction: FloatingMenuDirection) {
    itemMoves.forEach((animation) => animation.finish());
    cancelDrags();
    revealInScroll(button);
    let rect = button.getBoundingClientRect();
    const popupItem = button.closest('.popup-item');
    const transform = popupItem ? getComputedStyle(popupItem).transform : undefined;
    if(transform && transform !== 'none') {
      const matrix = new DOMMatrixReadOnly(transform);
      rect = new DOMRect(rect.x - matrix.m41, rect.y - matrix.m42, rect.width, rect.height);
    }

    fitFloatingMenuToWindow(menu);
    positionFloatingMenu(rect, menu, direction, [0, 4]);
  }

  function layoutItemsKeepingFocus() {
    const {activeElement} = mediaContainer.ownerDocument;
    let focused = Modes.a11y && mediaContainer.contains(activeElement) ? activeElement as HTMLElement : undefined;
    layoutItems();
    if(focused?.isConnected) {
      if(focused.hidden) {
        const item = focused.closest<HTMLElement>('.popup-item');
        focused = (item && getItemFocusTarget(item)) || messageInputField?.input || focused;
      }

      focused.focus({preventScroll: true});
    }

    return focused;
  }

  function getItemFocusTarget(itemDiv: HTMLElement) {
    return Array.from(itemDiv.querySelectorAll<HTMLElement>(
      '.popup-item-media-more, .popup-item-document-more, .popup-item-document-delete'
    )).find((element) => !element.hidden);
  }

  function setMovesUnavailable(unavailable: boolean) {
    if(Modes.a11y) mediaContainer.querySelectorAll('.popup-item-document-more, .popup-item-media-moves').forEach((button) => setAriaDisabled(button, unavailable));
  }

  function createItemMenuButton(
    params: SendFileParams,
    className: string,
    ariaLabel: LangPackKey,
    direction: FloatingMenuDirection,
    options: Pick<Parameters<typeof createContextMenu>[0], 'onOpenAfter' | 'onClose'> & {
      getButtons?: () => Promise<ButtonMenuItemOptionsVerifiable[] | null>
    } = {}
  ) {
    const button = ButtonElement(`btn-icon ${className}`, {icon: 'more', ariaLabel, noRipple: true});
    createContextMenu({
      listenTo: button,
      listenForClick: true,
      middleware: params.middlewareHelper.get(),
      buttons: [],
      position: (_, menu) => positionItemMenu(button, menu, direction),
      filterButtons: async() => {
        await cancelDrags();
        const buttons = options.getButtons ? await options.getButtons() : [];
        return buttons ? [...buttons, ...getMoveButtons(params.itemDiv, button)] : [];
      },
      onOpenAfter: options.onOpenAfter,
      onClose: options.onClose
    });
    return button;
  }

  function appendPlaceholderMovesButton(params: SendFileParams) {
    if(Modes.a11y) {
      params.itemDiv.append(createItemMenuButton(params, 'popup-item-media-more popup-item-media-moves', 'AccDescr.MediaActions', 'top-end'));
    }
  }

  // * an element brought into the media's view the least way, by their scroll alone: scrollIntoView would scroll the
  // * media's own clipping box too, which a height still on its way can leave scrolled
  function revealInScroll(element: HTMLElement) {
    scrollableEl.scrollTop += getVerticalVisibilityAdjustment(element.getBoundingClientRect(), scrollableEl.getBoundingClientRect());
  }

  function getItemRun(item: HTMLElement) {
    return item.matches(MEDIA_ITEM_SELECTOR) ?
      Array.from(mediaContainer.querySelectorAll<HTMLElement>(MEDIA_ITEM_SELECTOR)) :
      getSortableRun(item);
  }

  function getMoveButtons(item: HTMLElement, trigger: HTMLElement): ButtonMenuItemOptionsVerifiable[] {
    if(!canReorder() || isSorting()) {
      return [];
    }

    const items = getItemRun(item);
    const from = items.indexOf(item);
    const button = (text: LangPackKey, step: number): ButtonMenuItemOptionsVerifiable => ({
      text,
      onClick: () => {
        const items = getItemRun(item);
        const from = items.indexOf(item);
        const to = from + step;
        if(from !== -1 && to >= 0 && to < items.length && canReorder() && !isSorting()) {
          moveItem(items, from, to, {reveal: trigger});
          announceMove(item);
        }
      }
    });

    const buttons: ButtonMenuItemOptionsVerifiable[] = [];
    if(from > 0) buttons.push(button('Popup.Attach.MoveEarlier', -1));
    if(from !== -1 && from < items.length - 1) buttons.push(button('Popup.Attach.MoveLater', 1));
    return buttons;
  }

  function attachFiles() {
    if(context.destroyed) {
      return;
    }

    // addFiles() already trims later additions; the files the popup OPENED with
    // bypass it, and a drop of several while editing would otherwise render a
    // grid whose title counts one and whose send edits the message once per file
    if(!canHaveMultipleFiles() && files.length > 1) {
      files.splice(1);
    }

    const oldSendFileDetails = willAttach.sendFileDetails.splice(0, willAttach.sendFileDetails.length);

    const getPendingEditResult = (file: File) => {
      const pendingEditResult = pendingEditResults.get(file);
      pendingEditResults.delete(file);
      return pendingEditResult;
    };

    const kept = new Set<SendFileParams>();
    const promises = gifDocument ? [attachFile(gifDocument)] : files.map((file) => {
      const oldParams = oldSendFileDetails.find((o) => o.file === file);
      if(oldParams && isDrawnAsIs(oldParams)) {
        willAttach.sendFileDetails.push(oldParams);
        kept.add(oldParams);
        return;
      }

      const editResult = oldParams?.editResult || getPendingEditResult(file);

      return attachFile(
        file,
        editResult ? {
          editResult
        } : undefined
      );
    });

    canShowActions = false;
    const priced = !!willAttach.stars;

    const render = ++lastRender;
    setMovesUnavailable(true);
    cancelDrags();
    Promise.all(promises).then(() => {
      if(context.destroyed) {
        return false;
      }

      // * destroy the old items only AFTER they've left the DOM — destroying at
      // * the start of the re-render blanks the still-visible media out for the
      // * whole rebuild (createVideo clears src on middleware destroy)
      const destroyReplaced = () => oldSendFileDetails.forEach((params) => {
        if(!kept.has(params)) {
          params.middlewareHelper.destroy();
          staleSpoilersObserver?.unobserve(params.itemDiv);
        }
      });

      // * only the last render begun lays the items out, once all of its own are made: an earlier one would put a later
      // * one's unfinished items in place (a focused stand-in taken away before its new button is there), and one done
      // * after the last was laid out has nothing to lay out. What it took the place of goes as the last one is laid out:
      // * till then it is what is shown
      if(render !== lastRender) {
        if(laidOutRender > render) destroyReplaced();
        else replacedByEarlierRenders.push(destroyReplaced);
        return false;
      }

      laidOutRender = render;

      const dropPrice = priced && !willAttach.stars && hasUnpayableMedia();

      // * a menu of an item's closes before the item goes from under it, or it would stay where the item was: the focus
      // * goes back to its button, kept with the item or handed on with its file. So does a hover's toolbar, as for a
      // * reorder: its item can be moved, or made anew
      if(mediaContainer.querySelector('.menu-open')) {
        contextMenuController.close();
      }

      hideActiveActionsMenu();

      const focused = layoutItemsKeepingFocus();
      if(focused?.isConnected) {
        if(mediaContainer.contains(focused)) revealInScroll(focused);
      } else if(focused) {
        const itemDiv = focused.closest<HTMLElement>('.popup-item');
        refocusedFile = itemDiv ? itemFiles.get(itemDiv) : undefined;
      }

      destroyReplaced();
      replacedByEarlierRenders.splice(0).forEach((destroy) => destroy());

      willAttach.sendFileDetails.forEach((params) => {
        if(!shouldCompress(params.file)) {
          return;
        }

        const spoiler = (spoileredFiles.has(params.file) && !dropPrice) || willSendPaidMedia();
        if(spoiler && !params.mediaSpoiler) {
          applyMediaSpoiler(params, true);
        } else if(!spoiler && params.mediaSpoiler) {
          removeMediaSpoiler(params);
        } else if(!spoiler) {
          dropSpoilerChoice(params);
        }
      });

      fitSeenMediaSpoilers();
      return true;
    }).then((laidOut) => {
      if(!laidOut || context.destroyed) {
        return;
      }

      onRender();
      onScroll();
      afterTwoFrames().then(afterRender);
    }).catch((err) => {
      abandonUnopened();
      throw err;
    });
  }

  /** A popup that cannot set itself up would stay unseen, holding the composer's draft and dictation: it is closed and the draft goes back. */
  function abandonUnopened() {
    if(!rendered && !context.destroyed) {
      context.destroy();
    }
  }

  const handle: NewMediaPopupHandle = {
    addFiles,
    setStarsAmount,
    appendDrops,
    // * at once: through `show` it would take two frames, and a hidden tab has none
    hide: () => context.hide()
  };

  function Inner() {
    context = usePopupContext();
    starsState = createStarsState();

    onCleanup(() => {
      releaseDictation?.();
      listenerSetter.removeAll();
      actionsMenuListenerSetter.removeAll();
      staleSpoilersObserver?.disconnect();
    });

    // * a GIF of the server's own has nothing to upload
    if(!gifDocument) {
      const keepUploadReady = () => void context.managers.apiManager.keepUploadReady();
      const interval = createVisibleWindowInterval(keepUploadReady, KEEP_UPLOAD_READY_INTERVAL, (win) => win && keepUploadReady());
      keepUploadReady();
      interval.start();
      onCleanup(interval.stop);
    }

    onMount(() => {
      construct().catch((err) => {
        abandonUnopened();
        throw err;
      });
    });

    return (
      <>
        <PopupElement.Header>
          <PopupElement.CloseButton />
          <PopupElement.Title>{titleContent()}</PopupElement.Title>
          {menuEl()}
        </PopupElement.Header>
        <PopupElement.Body ref={(element) => bodyEl = element}>
          <PopupElement.Scrollable
            ref={(element) => scrollableEl = element}
            contextRef={(ctx) => scrollableCtx = ctx}
            trackEnds
            withBorders="manual"
            class="scrollable-y-bordered"
            classList={{
              'scrolled-start': scrollableCtx?.isScrolledToStart,
              'scrolled-end': scrollableCtx?.isScrolledToEnd && !captionScrolled()
            }}
          >
            {/* what scrolls on past an edge goes under the background fading out, as under the forward picker's search */}
            <Tabs.MenuGradient color="background" smaller className="popup-new-media-fade-top" />
            {mediaContainer}
            <Tabs.MenuGradient color="background" smaller className="popup-new-media-fade-bottom" />
          </PopupElement.Scrollable>
        </PopupElement.Body>
      </>
    );
  }

  createPopup(() => (
    <PopupElement
      class={classNames('popup-send-photo', 'popup-new-media', isEphemeralComposer() && 'is-ephemeral-composer')}
      closable
      confirmShortcutIsSendShortcut
      animationGroup={animationGroup}
      btnConfirmOnEnter={() => btnConfirm}
      // The caption, as in tdesktop's send box: typing lands there anyway, and Enter sends from it —
      // from the close button, the first control, it closed the popup instead. Not on touch, where
      // focusing a field raises the keyboard over the media.
      initialFocus={() => IS_TOUCH_SUPPORTED ? undefined : messageInputField?.input}
      show={show()}
      // * over this window: Escape takes away the one shown last
      onShow={() => warnOfTooLarge?.()}
      containerProps={{ref: (element) => containerEl = element}}
      onClose={() => {
        closeCallbacks.splice(0).forEach((callback) => callback());
        hideActiveActionsMenu();
      }}
    >
      <Inner />
    </PopupElement>
  ));

  return handle;
}

(window as any).showNewMediaPopup = showNewMediaPopup;
