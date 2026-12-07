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
import PopupElement, {createPopup, PopupContext, PopupContextValue} from './indexTsx';
import {toastNew} from '@components/toast';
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
import movToVideo, {isConvertibleMov, MovVideoInfo} from '@helpers/movToVideo';
import getFileMimeType, {normalizeFileMimeType} from '@helpers/files/getFileMimeType';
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
import {SEND_WHEN_ONLINE_TIMESTAMP, SERVER_IMAGE_MIME_TYPES, STARS_CURRENCY, THUMB_TYPE_FULL} from '@appManagers/constants';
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
import pause from '@helpers/schedulers/pause';
import {Accessor, createMemo, createRoot, createSignal, createUniqueId, onCleanup, onMount, Setter, Signal, useContext} from 'solid-js';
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

type SendFileParams = SendFileDetails & {
  file?: File | MyDocument,
  scaledBlob?: Blob,
  itemDiv: HTMLElement,
  mediaSpoiler?: HTMLElement,
  middlewareHelper: MiddlewareHelper,
  objectURLs: ObjectURLScope,
  editResult?: MediaEditorFinalResult
};

// * what the sender chose for a file (a spoiler, an edit), as Send found it
type ChosenAtSend = {
  spoiler: boolean,
  editResult: MediaEditorFinalResult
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

type WillAttach = Partial<{
  type: WillAttachType,
  isMedia: true,
  group: boolean,
  sendFileDetails: SendFileParams[],
  invertMedia: boolean,
  stars: number
}>;

export type NewMediaPopupHandle = {
  addFiles: (files: File[]) => void,
  setStarsAmount: (starsAmount: number) => void,
  appendDrops: (element: HTMLElement) => void,
  hide: () => void
};

let currentPopup: NewMediaPopupHandle;
const MAX_WIDTH = 400 - 16;
// * the gap between an album's cells, which round their outer corners themselves, less by it (_mediaAttacher.scss)
const ALBUM_SPACING = 2;

// * the items shown as media: album cells and items of their own alike, one run of them however they are laid out
const MEDIA_ITEM_SELECTOR = '.popup-item-media';
// * how an item laid out anew goes from where it stood to its new place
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
    return peerId.isAnyChat() && !onlyVisible ?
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

/**
 * A file of no bytes is left out, with the first such one named, as tdesktop does: nothing of it can be uploaded
 * (the server takes no empty part)
 */
function dropEmptyFiles(files: File[]) {
  const empty = files.find((file) => !file.size);
  if(!empty) {
    return files;
  }

  // * a name of either direction, kept apart from the sentence around it
  const name = document.createElement('span');
  setInnerHTML(name, empty.name);
  toastNew({langPackKey: 'Attach.FileEmpty', langPackArguments: [name]});
  return files.filter((file) => file.size);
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

  const [show, setShow] = createSignal(false); // opens once the files have rendered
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

  // the caption's send button lives inside the message input, not in the header
  const btnConfirm = document.createElement('button');
  btnConfirm.classList.add('btn-primary', 'btn-color-primary');

  const mediaContainer = document.createElement('div');
  mediaContainer.classList.add('popup-photo');

  const animationGroup: AnimationItemGroup = 'NEW-MEDIA';

  let willAttach: WillAttach;
  let wasDraft: DraftMessage.draftMessage;
  let messageInputField: InputFieldAnimated;
  let captionLengthMax: number;
  let currentFileSection: HTMLElement;
  let effectAccessor: Accessor<DocId>;
  let setEffectAccessor: Setter<DocId>;

  let activeActionsMenuItemDiv: HTMLElement;
  let activeActionsMenu: HTMLElement;
  let canShowActions = false;
  let isMediaEditorOpen = false;
  // * what the items' current layout made beside them: the sections of files, and the sorting of each
  let layoutMiddlewareHelper: MiddlewareHelper;
  // * the media's sorting, over every layout of them, and the sortings of the files' sections of the current one
  let mediaSortable: Sortable;
  let filesSortables: Sortable[] = [];
  // * the files' sections a layout makes, whose sortings it makes once their rows are in
  let fileSectionLists: HTMLElement[] = [];
  // * the rows of a section gliding to the places a file moved from the keyboard or a menu gave them: none is taken up
  // * by a drag meanwhile
  const fileGlides = new WeakMap<HTMLElement, ReturnType<typeof createListGlide>>();
  // * the times to send at being picked over the popup (scheduleSend): the order is held meanwhile, as through a send
  let sendsUnderWay = 0;
  // * the renders begun, and the last laid out: the last one's items are the ones shown, whose spoilers it alone puts on
  // * or takes off, and their order is not to be changed till it is laid out (isRendering). One it took the place of
  // * holds nothing back, done or not (a video's whose load never ends as it is taken down)
  let lastRender = 0, laidOutRender = 0;
  // * what the renders done before the last one replaced, to go as the last one is laid out
  const replacedByEarlierRenders: (() => void)[] = [];
  // * the items' ways to the places a reorder put them in, still under way: none is taken up by a drag meanwhile
  const itemMoves = new Set<Animation>();
  // * the last spoiler asked for each item (createMediaSpoiler): one still being made when another is asked for, or
  // * when the spoiler is taken off, is dropped once made
  const spoilerRequests = new WeakMap<SendFileParams, number>();
  // * the file each item shows, whichever render made it: a drop on items a later render has replaced still counts
  const itemFiles = new WeakMap<HTMLElement, File>();
  // * the lists an item has been taken up in (isSorting)
  const sortingLists = new Set<HTMLElement>();
  // * the size each item's spoiler is drawn for (getItemLayoutSize), and the redraw it is under for another: by its
  // * identity, as one size can be asked for again while an older redraw for it still runs
  const spoilerSizes = new WeakMap<SendFileParams, string>();
  const spoilerRedraws = new WeakMap<SendFileParams, {size: string}>();
  // * the files put under a spoiler: by the file, as an item made anew (a render that overlaps another) has no spoiler
  // * of its own yet to tell it by
  const spoileredFiles = new WeakSet<SendFileParams['file']>();
  // * the item a touch on the media is down on, till its last finger lifts
  let touchedItem: HTMLElement;
  let staleSpoilersObserver: AppWindowIntersectionObserver;
  // * what a reorder is to keep in sight once its moves are over (relayoutItems)
  let revealedItem: HTMLElement;
  // * with the layer: the file whose item had the focus as a render made it anew (a conversion, an edit done), whose new
  // * actions button takes it once enabled (afterRender) - unless a key or a pointer has sent it somewhere since. Where
  // * the popup put it meanwhile, having lost it, is no reason not to
  let refocusedFile: SendFileParams['file'];
  // * with the layer: where a move from the keyboard or a menu put an item, said aloud (announceMove)
  let moveStatus: HTMLElement;
  // * what each item was drawn as (getRenderKey), and the ones drawn as stand-ins for a conversion or an edit
  const renderKeys = new WeakMap<SendFileParams, ReturnType<typeof getRenderKey>>();
  const placeholders = new WeakSet<SendFileParams>();

  const cachedMediaEditorFiles = new WeakMap<Blob, File>;
  const pendingEditResults = new WeakMap<File, MediaEditorFinalResult>;
  const convertedFiles = new WeakMap<File, {file: File, width: number, height: number, duration: number}>;
  const failedConversions = new WeakSet<File>;
  // * images whose sides the server takes for no photo's (isValidPhotoDimensions), and animations: files, whatever is
  // * chosen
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

  // * a file given twice is one attachment, as addFiles makes one of the same file added again: an item is a file's,
  // * and its place among the files is the file's (itemFiles, sortSendFileDetails)
  const files: File[] = filterUnique(dropEmptyFiles(inputFiles.map((inputFile) => {
    // The {file, editResult} wrapper is the only variant carrying a `file` field; everything else
    // is a plain File. Cross-realm-safe (a Document PiP window's File isn't `instanceof` the main File).
    if(!('file' in inputFile)) {
      return normalizeFileMimeType(inputFile);
    }
    const file = normalizeFileMimeType(inputFile.file);
    pendingEditResults.set(file, inputFile.editResult);
    return file;
  })));

  // * every file given was empty: there is nothing to send
  if(inputFiles.length && !files.length) {
    return;
  }

  canConvertGifToVideo(); // warm up the memo for the sync reads

  function createStarsState() {
    const [store, set] = createStore({
      hasMessage: false,
      isSplit: false,
      attachedFiles: files.length,
      starsAmount: chat.starsAmount || 0
    });

    // * the caption is a message of its own only when the files go out in several batches (see performSend)
    const shouldCountMessage = () => +store.hasMessage * +store.isSplit;
    const totalMessages = createMemo(() => +shouldCountMessage() + store.attachedFiles);
    const totalStars = createMemo(() => store.starsAmount * totalMessages());

    return {store, set, totalMessages, totalStars};
  }

  let starsState: ReturnType<typeof createStarsState>;

  async function construct() {
    willAttach = {
      type: willAttachType,
      sendFileDetails: [],
      group: true
    };

    const captionMaxLength = await context.managers.apiManager.getLimit('caption');
    captionLengthMax = captionMaxLength;

    const canSend = await canSendNewMedia({
      ...chat.getMessageSendingParams(),
      onlyVisible: true
    });

    const canSendPhotos = canSend.send_photos;
    const canSendVideos = canSend.send_videos;
    const canSendDocs = canSend.send_docs;

    attachClickEvent(btnConfirm, () => send(), {listenerSetter});

    const btnMenu = ButtonMenuToggle({
      listenerSetter,
      direction: 'bottom-left',
      // * nothing of the popup changes while a send is on its way: it sends what Send found, and closes once it has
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

    let draft: LocalTextWithEntities;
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
      }
    }

    createRoot((dispose) => {
      context.middlewareHelper.onDestroy(dispose);

      const children = InputFieldMessage({
        maxLength: captionLengthMax,
        animationGroup,
        listenerSetter,
        onScroll,
        onInput: (hasValue) => {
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
      // * in the window the popup is in, which it can be moved out of (Document PiP) and back
      const forgetRefocus = () => {
        refocusedFile = undefined;
      };
      const middleware = context.middlewareHelper.get();
      // * by a key that can take the user elsewhere: a modifier alone moves nothing, and the place is still theirs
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

    // * what is sent goes in the order it is shown in: a medium is dragged onto another's place, in its album or in
    // * another one, and everything is laid out anew. The files have their sections' sorting (appendMediaToContainer)
    mediaSortable = createItemsSortable({
      list: mediaContainer,
      middleware: context.middlewareHelper.get(),
      axis: 'cells',
      itemSelector: MEDIA_ITEM_SELECTOR,
      onPickUp: () => hideActiveActionsMenu(),
      onSort: (_prevIdx, _newIdx, {items, from, to, element, rect}) => {
        moveItem(items, from, to, {dropped: {element, rect}});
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
    // * in the window the popup is in, which it can be moved out of (Document PiP) and back
    const touchesMiddleware = context.middlewareHelper.get();
    touchesMiddleware.onDestroy(bindActiveWindowListener((win) => win.document, 'touchend', onTouchEnd, {capture: true, passive: true}));
    touchesMiddleware.onDestroy(bindActiveWindowListener((win) => win.document, 'touchcancel', onTouchEnd, {capture: true, passive: true}));
    touchesMiddleware.onDestroy(() => coverObserver?.disconnect());
    listenerSetter.add(mediaContainer)('contextmenu', (e) => {
      // * only a finger's long press, and only on an item that has somewhere to go: a right click keeps the browser's menu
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
    }

    attachFiles();

    closeCallbacks.push(() => {
      files.length = 0;
      willAttach.sendFileDetails.length = 0;
      hideActiveActionsMenu();

      if(currentPopup === handle) {
        currentPopup = undefined;
      }
    });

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
                  editMessage?.schedule_repeat_period
                );
              }
            }],
            listenerSetter: listenerSetter
          });
          if(!middleware()) return;
          element.classList.add('menu-send', 'top-left');

          mountSendMenu(element, btnConfirm, 'top-left', middleware);

          await fastRafPromise();
          // * nor once a send is on its way: the time it sets would go with that send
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
        chat.destroyMiddlewareHelper.onDestroy(dispose);
        const [effect, setEffect] = createSignal<DocId>(wasDraft?.effect);
        effectAccessor = effect;
        setEffectAccessor = setEffect;
        btnConfirm.append(unwrapSolidElement(SelectedEffect({effect: effectAccessor})) as HTMLElement);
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
        effect: effectAccessor,
        onEffect: setEffectAccessor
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
    // cross-realm-safe `instanceof File` (a Document PiP window's File isn't `instanceof` the main
    // File): a File is the only variant carrying `lastModified`; no MyDocument variant has it.
    return 'lastModified' in file &&
      isConvertibleMov(file) &&
      !failedConversions.has(file);
  }

  // * a convertible .mov counts as media right away — it becomes an mp4 video
  // * by send time, even in browsers that can't play video/quicktime natively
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
      if(notPhotoFiles.has(file)) {
        return true;
      }

      const mimeType = getFileMimeType(file);
      if(mimeType === 'image/gif') {
        return !convertedFiles.has(file as File) && !canConvertGif(file as File);
      }

      if(getFileMimeType(file) === 'video/quicktime' && !IS_MOV_SUPPORTED) {
        return !convertedFiles.has(file as File) && !canConvertMov(file);
      }

      return false;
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

  async function canSendPaidMedia() {
    if(ephemeralComposer || richMessageInsert || isEditing() || hasUnpayableMedia()) return false;
    return await context.managers.appPeersManager.isBroadcast(chat.peerId) &&
      !!(await context.managers.appProfileManager.getChannelFull(chat.peerId.toChatId())).pFlags.paid_media_allowed;
  }

  function willSendPaidMedia(batch = willAttach) {
    return batch.stars &&
      batch.type === 'media' &&
      !hasUnpayableMedia(batch.sendFileDetails.map(({file}) => file)) &&
      batch.sendFileDetails.length <= 10;
  }

  function setPaidMedia(stars: number) {
    willAttach.stars = stars;
    changeSpoilers(!!stars);
    setUnlockPlaceholders();
  }

  function setUnlockPlaceholders() {
    const {stars} = willAttach;
    const className = 'extended-media-buy';
    // * all of them, an item's own too: laid out anew (a reorder), one that stood alone can be an album's cell now
    mediaContainer.querySelectorAll(`.${className}`).forEach((element) => element.remove());
    if(!willSendPaidMedia()) {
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
    // a caption that scrolls on its own draws the divider itself
    setCaptionScrolled(input.scrollTop > 0 && input.scrollHeight > 130);
  };

  // the open actions menu is absolutely positioned against the item it belongs
  // to, so it has to follow the item (or give up) while the media list scrolls
  const followActiveActionsMenu = (): void => {
    const actions = activeActionsMenu;
    if(!actions || !activeActionsMenuItemDiv) return;

    const bcr = activeActionsMenuItemDiv.getBoundingClientRect();
    if(!canShowActionsForBcr(bcr)) return void hideActiveActionsMenu();

    actions.style.left = bcr.left + bcr.width / 2 + 'px';
    actions.style.top = bcr.bottom + 'px';
  };

  /**
   * The size an item is laid out at, read off the layout itself - in pixels, or as a share of its album - rather than
   * off the screen, where a move can be taking it from another; `key` tells one size from another
   */
  function getItemLayoutSize(item: SendFileParams) {
    const {width: widthStr, height: heightStr} = item.itemDiv.style;

    let width: number, height: number;
    if(item.itemDiv.classList.contains('album-item')) {
      const {width: containerWidthStr, height: containerHeightStr} = item.itemDiv.parentElement.style;
      const containerWidth = parseInt(containerWidthStr);
      const containerHeight = parseInt(containerHeightStr);

      width = +widthStr.slice(0, -1) / 100 * containerWidth;
      height = +heightStr.slice(0, -1) / 100 * containerHeight;
    } else {
      width = parseInt(widthStr);
      height = parseInt(heightStr);
    }

    return {width, height, key: `${Math.round(width)}x${Math.round(height)}`};
  }

  /**
   * A spoiler for an item, of the size it is laid out at now (`size`), and the preview it is drawn from, which is sent
   * with it
   */
  async function createMediaSpoiler(item: SendFileParams) {
    const middleware = item.middlewareHelper.get();
    const request = askForSpoiler(item);
    const {width, height, key: size} = getItemLayoutSize(item);

    // * a pixel at least across and down: a cell far thinner than tall (an album's) is none across fitted in the box
    const thumbnail = makeMediaSize(width, height).aspectFitted(makeMediaSize(40, 40));
    const {url} = await scaleMediaElement({
      media: item.itemDiv.firstElementChild as HTMLImageElement,
      size: makeMediaSize(Math.max(1, thumbnail.width), Math.max(1, thumbnail.height)),
      toDataURL: true,
      quality: 0.2
    });

    const strippedBytes = getPreviewBytesFromURL(url);
    // * for the spoiler asked for last, as soon as there are its bytes: a Send pressed while its cover is still being
    // * made sends the item under a spoiler, its blurred picture with it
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

    if(!middleware() || spoilerRequests.get(item) !== request) {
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

  // * the spoiler made is the item's own now, of the size it was drawn for
  function setMediaSpoiler(item: SendFileParams, created: Awaited<ReturnType<typeof createMediaSpoiler>>) {
    item.strippedBytes = created.strippedBytes;
    item.mediaSpoiler = created.mediaSpoiler;
    spoilerSizes.set(item, created.size);
    item.itemDiv.append(created.mediaSpoiler);
  }

  async function applyMediaSpoiler(item: SendFileParams, noAnimation?: boolean) {
    // * the choice, at once: a send pressed while its cover is still being drawn goes with it
    item.spoiler = true;
    spoileredFiles.add(item.file);
    const spoilerToggle: HTMLElement = item.itemDiv.querySelector('.spoiler-toggle');
    if(spoilerToggle) spoilerToggle.dataset.disabled = 'true';

    const middleware = item.middlewareHelper.get();
    const created = await createMediaSpoiler(item);
    if(!created) {
      return;
    }

    const {mediaSpoiler} = created;
    // * not over one taken off in the frames it waits (a price dropped as it was put on): it would cut its going short
    const isOn = () => middleware() && item.mediaSpoiler === mediaSpoiler;
    const animation = !noAnimation ?
      concealMediaSpoilerWithAnimation({
        mediaSpoiler,
        canAnimate: isOn
      }) :
      undefined;
    setMediaSpoiler(item, created);
    // * laid out anew while it was being made (a reorder)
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

  // * a spoiler is drawn for its item's size, by the layout rather than by what is seen of a move still under way: one
  // * drawn for another is drawn again
  function fitMediaSpoiler(item: SendFileParams) {
    // * not one revealed to look at under it, or being revealed (still sent with the media): it is not put back
    if(!item.mediaSpoiler || isMediaSpoilerRevealed(item.mediaSpoiler)) {
      return;
    }

    // * nor for a size there is nothing to draw at (an album's cell its layout gives no width of its own): it keeps the
    // * one it has
    const {width, height, key: size} = getItemLayoutSize(item);
    if(!(width >= 1 && height >= 1)) {
      return;
    }

    if(spoilerSizes.get(item) !== size && spoilerRedraws.get(item)?.size !== size) {
      refreshMediaSpoiler(item);
    }
  }

  // * the spoilers drawn for another size than their items' are drawn for theirs as the items come into the media's view:
  // * at once for the ones in it, the others when scrolled to. Told by the browser, without a measure of each on a scroll
  function fitSeenMediaSpoilers() {
    willAttach.sendFileDetails.forEach((params) => {
      if(!params.mediaSpoiler || spoilerSizes.get(params) === getItemLayoutSize(params).key) {
        return;
      }

      // * in the window the popup is in, which it can be moved out of (Document PiP) and back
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

  /**
   * An item's spoiler drawn anew for the size a new layout gave it, and put in place of the one it has once it is
   * there. The last one asked for wins; none comes over an item whose spoiler was taken off, or put on anew,
   * meanwhile, nor over one laid out at another size again since (a move there and back)
   */
  async function refreshMediaSpoiler(item: SendFileParams) {
    const replaced = item.mediaSpoiler;
    const redraw = {size: getItemLayoutSize(item).key};
    spoilerRedraws.set(item, redraw);
    let created: Awaited<ReturnType<typeof createMediaSpoiler>>;
    try {
      created = await createMediaSpoiler(item);
    } finally {
      // * done, or failed: a redraw for this size can be asked for again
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

    // * with the layer a spoiler is a button, which the keyboard can be on: it goes on to the new one
    const focused = replaced.contains(replaced.ownerDocument.activeElement);
    setMediaSpoiler(item, created);
    destroyMediaSpoiler(replaced);
    if(focused) {
      // * by the popup's scroll alone (revealInScroll), as what a reorder keeps in sight, which it is now
      created.mediaSpoiler.focus({preventScroll: true});
      if(revealedItem && replaced.contains(revealedItem)) {
        revealedItem = created.mediaSpoiler;
      }
    }
  }

  // * the spoiler of an item taken off: not sent with it, not put on by the next render, and one still being made does not
  // * come over it after
  function dropSpoilerChoice(item: SendFileParams) {
    item.spoiler = false;
    spoileredFiles.delete(item.file);
    askForSpoiler(item);
  }

  function removeMediaSpoiler(item: SendFileParams) {
    dropSpoilerChoice(item);
    const spoilerToggle: HTMLElement = item.itemDiv.querySelector('.spoiler-toggle');
    if(spoilerToggle) spoilerToggle.dataset.disabled = 'true';

    toggleMediaSpoiler({
      mediaSpoiler: item.mediaSpoiler,
      reveal: true,
      destroyAfter: true
    });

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
      // * a convertible .mov counts as its converted form — an mp4 video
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
    const {media, files, audio} = partition();
    return media.length > 1 || files.length > 1 || audio.length > 1;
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
        // * one still being made (a price's): nor is it sent with the item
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

  function prepareEditedFileForSending(params: SendFileParams, editResult: MediaEditorFinalResult): File | undefined {
    const result = editResult?.getResult();
    if(!result || result instanceof Promise) return undefined;

    return wrapMediaEditorBlobInFile(params.file as File, result.blob, editResult.isVideo);
  }

  // * a file's details as it goes: what the file is made into, and what the sender chose for it as Send found it
  function prepareFileForSending(params: SendFileParams, {spoiler, editResult}: ChosenAtSend) {
    return {
      ...params,
      file: prepareEditedFileForSending(params, editResult) ||
        convertedFiles.get(params.file as File)?.file ||
        params.scaledBlob ||
        params.file,
      width: editResult?.width || params.width,
      height: editResult?.height || params.height,
      spoiler,
      editResult: undefined as MediaEditorFinalResult
    };
  }

  async function insertRichMessageMedia(
    caption: string,
    entities: MessageEntity[],
    batch: WillAttach,
    chosen: Map<SendFileParams, ChosenAtSend>
  ) {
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
      return prepareFileForSending(params, chosen.get(params));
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
    // * the order is held at once, not a task later, when a drop could still change it
    cancelDrags();
    try {
      // * the press done with first, as it always was: on the timers of the window the popup is in (the tab's are held
      // * back while it is hidden under the client's Document PiP window)
      await new Promise<void>((resolve) => nodeWindowTimeout(() => btnConfirm, resolve));
      await performSend(force);
    } finally {
      chat.input.resetSendingFlags();
      // * the popup a send leaves open shows what its caption asked for meanwhile (a bot's command)
      if(!context.destroyed) {
        applyEphemeralComposer();
      }
    }
  });

  async function performSend(force = false) {
    // * the file to send doesn't exist yet, or what it goes as is not known yet: sent now, an animation would go as a
    // * photo, and the price it takes off once known would be gone after the priced photos had gone
    if(fileConversions.size || pendingAnimationChecks.size) {
      return;
    }

    let {value: caption, entities} = getRichValueWithCaret(messageInputField.input, true, false);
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

    // * the files as Send found them, and how they go: what may be sent, the count of messages paid for and what goes
    // * are told of them, whatever the popup holds once the waits below are over
    const batch: WillAttach = {...willAttach, sendFileDetails: willAttach.sendFileDetails.slice()};
    // * and what the sender chose for each: a file's details stay the popup's, which a picture still being drawn fills
    // * in, but a spoiler or an edit changed in them after Send does not go with it
    const chosen = new Map(batch.sendFileDetails.map((params): [SendFileParams, ChosenAtSend] => {
      return [params, {spoiler: !!params.spoiler, editResult: params.editResult}];
    }));

    // * what the field it came from asks before a reply goes (Stealth Mode over a story)
    if(!isEditing() && !(await input.isSendingConfirmed())) {
      return;
    }

    const isSlowModeActive = () => input.showSlowModeTooltipIfNeeded({
      sendingFew: messagesCount(batch) > 1,
      container: btnConfirm.parentElement,
      element: btnConfirm
    });

    if(!richMessageInsert && !isEditing() && !isEphemeral && await isSlowModeActive()) {
      return;
    }

    const canSend = await canSendNewMedia({
      ...chat.getMessageSendingParams(),
      onlyVisible: isEphemeral
    });
    // * closed meanwhile: what it held goes nowhere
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

      const isBad: (LangPackKey | boolean)[] = sendFileParams.map((params) => {
        const isVideoFile = () => VIDEO_MIME_TYPES_SUPPORTED.has(getFileMimeType(params.file) as any) || canConvertMov(params.file);
        const a: [Set<string> | (() => boolean), LangPackKey, ChatRights][] = [
          [AUDIO_MIME_TYPES_SUPPORTED, 'GlobalAttachAudioRestricted', 'send_audios'],
          [() => !isMediaFile(params.file), 'GlobalAttachDocumentsRestricted', 'send_docs']
        ];

        // * a file of its own among the media is a document to the rights too
        if(isMedia && !notPhotoFiles.has(params.file)) {
          a.unshift(
            [IMAGE_MIME_TYPES_SUPPORTED, 'GlobalAttachPhotoRestricted', 'send_photos'],
            [() => isVideoFile() && params.isAnimated, 'GlobalAttachGifRestricted', 'send_gifs'],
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

      const key = isBad.find((i) => typeof(i) === 'string') as LangPackKey;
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

    const {length} = sendFileDetails;
    const sendingParams = chat.getMessageSendingParams();
    if(isEphemeral) {
      Object.assign(sendingParams, pinnedEphemeralSendingParams);
      sendingParams.ephemeral = true;
      sendingParams.ephemeralReceiverId = ephemeralReceiverId;
    } else {
      sendingParams.ephemeral = undefined;
      sendingParams.ephemeralReceiverId = undefined;
    }

    // * counted from what the loop below is about to send, not from what the badge was last told:
    // * every file is a message, and so is the caption when the files go out in several batches
    const messageCount = length + +(!!caption.trim() && messagesCount(batch) > 1);
    const preparedPaymentResult = !isEphemeral && !input.editMsgId ?
      await input.paidMessageInterceptor.prepareStarsForPayment(messageCount) :
      undefined;
    if(preparedPaymentResult === PAYMENT_REJECTED) return;
    // * closed while it was prepared: nothing goes, nor stays held back for it
    if(context.destroyed) {
      input.paidMessageInterceptor.takeBackPayment(preparedPaymentResult, messageCount);
      return;
    }
    sendingParams.confirmedPaymentResult = preparedPaymentResult;

    let effect = effectAccessor?.();
    iterate((sendFileParams) => {
      if(caption && sendFileParams.length !== length) {
        context.managers.appMessagesManager.sendText({
          ...sendingParams,
          text: caption,
          entities,
          effect
          // clearDraft: true
        });

        caption = entities = effect = undefined;
      }

      const isPaidMedia = willSendPaidMedia(batch);

      const d: SendFileDetails[] = sendFileParams.map((params) => {
        return {
          ...prepareFileForSending(params, chosen.get(params)),
          ...(isPaidMedia ? {spoiler: undefined} : {}),
          // * a file of its own among the media
          ...(notPhotoFiles.has(params.file) ? {isMedia: false} : {})
        };
      });

      const w = {
        ...batch,
        sendFileDetails: d
      };

      if(!isPaidMedia) {
        delete w.stars;
      }

      if(!chat.input.editMessage) {
        context.managers.appMessagesManager.sendGrouped({
          ...sendingParams,
          caption,
          entities,
          effect,
          isMedia,
          // clearDraft: true,
          ...w
        });
      } else {
        context.managers.appMessagesManager.editMessageMedia({
          message: chat.input.editMessage,
          text: caption,
          options: {
            entities,
            invertMedia: batch.invertMedia,
            scheduleDate: sendingParams.scheduleDate,
            isMedia: notPhotoFiles.has(sendFileParams[0].file) ? undefined : isMedia
          },
          sendFileDetails: d[0]
        });

        chat.input.onMessageSent();
      }

      caption = entities = effect = undefined;
    }, batch);

    if(isEphemeral && !isEditing()) {
      input.onMessageSent(true, true, true);
    } else if(sendingParams.replyToMsgId || sendingParams.suggestedPost) {
      input.onHelperCancel();
    }
    // input.replyToMsgId = chat.threadId;
    // input.onMessageSent();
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
    let url = image.src, scaledBlob: Blob;
    if(preparation) {
      const {blob} = await encodePreparedPhoto(image, preparation, opaque);

      scaledBlob = blob;
      objectURLs.release(url);
      url = objectURLs.create(blob);
      await renderImageFromUrlPromise(image, url);
    }

    return scaledBlob && {url, blob: scaledBlob};
  }

  // * the confirm button is locked while anything is still producing the file
  // * to send — gif/mov conversions and media-editor renders share it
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
          toastNew({langPackKey: 'Error.AnError'});
          if(willAttach.stars && hasUnpayableMedia()) {
            setPaidMedia(undefined);
          }
        }
      }).finally(() => {
        fileConversions.delete(file);
        infoDeferred.resolve(undefined); // unblock a placeholder awaiting the info of a failed conversion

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
    // * a GIF goes out as one however its conversion ends (failed, it is sent as the GIF it is): laid out as one from the
    // * start, not in an album with the photos that it would leave the moment it is converted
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

    // * purely cosmetic — the browser may not be able to play the original
    // * .mov, in which case the placeholder stays blank under the progress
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
    // * one with no sound goes out as a GIF where the browser tells a video's sound (attachMedia, of the converted one),
    // * and a GIF is in no album: laid out as one from the start, not moved out of an album the moment it is converted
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
      // * .mov files get the same treatment: remuxed/transcoded to mp4 right away,
      // * so they go out as streamable videos every client can play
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

    let promise: Promise<void>;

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
      const result = editResult.getResult();

      if(!(result instanceof Promise)) {
        if(editResult.isVideo) {
          await putEditedImage(editResult.preview);
          await putEditedVideo(result);
          addGifLabel();
          addVideoTime();
        } else {
          await putEditedImage(result.blob, true);
          if(!isValidPhotoDimensions(params.width, params.height)) {
            return attachNotPhoto(params);
          }
        }
      } else {
        placeholders.add(params);
        await putEditedImage(editResult.preview);

        mountItemProgress(itemDiv, editResult.creationProgress, result);
        updateConfirmLock();

        result.then(() => {
          if(!context.destroyed) {
            pause(0).then(() => !context.destroyed && attachFiles());
          }
        }).catch(async() => {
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

      async function putEditedImage(blob: Blob, saveObjectURL = false) {
        const url = params.objectURLs.create(blob);
        if(saveObjectURL) params.objectURL = url;

        const img = new Image();

        img.alt = '';
        await renderImageFromUrlPromise(img, url);

        img.className = 'popup-item-media-extend-full';

        itemDiv.append(img);

        params.width = editResult.width;
        params.height = editResult.height;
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

        params.width = editResult.width;
        params.height = editResult.height;
        params.duration = video.duration;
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
      const video = createVideo({middleware: params.middlewareHelper.get()});
      video.src = params.objectURL = params.objectURLs.create(file);
      video.autoplay = true;
      video.controls = false;
      video.muted = true;

      video.addEventListener('timeupdate', () => {
        video.pause();
      }, {once: true});

      itemDiv.append(video);

      let error: Error;
      try {
        const promise = onMediaLoad(video as HTMLMediaElement);
        await handleVideoLeak(video, promise);
      } catch(err) {
        error = err as any;
      }

      params.width = video.videoWidth;
      params.height = video.videoHeight;
      params.duration = Math.floor(video.duration);

      if(error) {
        throw error;
      }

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
      // * a photo is one still picture: an animated one would go out as its first frame, so it goes as a file - but for
      // * one put in place of a picture of an album, which holds pictures only, where it stays one, of its first frame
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
        // * a hover's not over an item being dragged, or on its way to a new place; the menu asked for is all the same
        // * the menu asked for (its button enabled: the item is drawn) is not held back by a render of other items -
        // * of an item still shown as it is to be sent, not one the render is replacing (an edit of it would be lost).
        // * Nothing of an item's, menu or hover, while a send is on its way: what it changes would not go with that send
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

        // real buttons only with the a11y layer, the icons they were before without it
        let equalizeIcon: HTMLElement;
        if(!willAttach.stars && getFileMimeType(file) !== 'image/gif' && (!isVideo || canEditVideo)) {
          import('../mediaEditor'); // prefetch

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
            // * the popup can be gone by the time the editor loads (closed, the account switched)
            if(context.destroyed) return;

            isMediaEditorOpen = true;
            const mediaSrc = params.objectURLs.create(file);

            openMediaEditorFromMedia({
              source,
              rect: itemDiv.getBoundingClientRect(),
              animatedCanvasSize: [params.width, params.height],
              mediaType: isVideo ? 'video' : 'image',
              mediaSrc,
              getMediaBlob: async() => file,
              managers: context.managers,
              // Compressed-photo output: JPEG, and only drop quality for a heavy
              // source (same policy/threshold as the direct send) — a small edit
              // stays near-lossless. (Ignored for the video path.)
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

        let spoilerToggle: HTMLElement;
        if(!willAttach.stars) {
          if(Modes.a11y) {
            spoilerToggle = ButtonElement(`${itemCls} spoiler-toggle`, {ariaLabel: 'EnablePhotoSpoiler', noRipple: true});
          } else {
            spoilerToggle = document.createElement('span');
            spoilerToggle.classList.add(itemCls, 'spoiler-toggle');
          }
          spoilerToggle.setAttribute('aria-pressed', String(!!params.mediaSpoiler));
          if(params.mediaSpoiler) spoilerToggle.dataset.toggled = 'true';
          spoilerToggle.append(Icon('mediaspoiler', 'spoiler-on'), Icon('mediaspoileroff', 'spoiler-off'));
          spoilerToggle.addEventListener('click', () => {
            if(spoilerToggle.dataset.disabled) return; // Prevent double clicks
            spoilerToggle.dataset.toggled = spoilerToggle.dataset.toggled === 'true' ? 'false' : 'true'
            spoilerToggle.setAttribute('aria-pressed', spoilerToggle.dataset.toggled);
            !params.mediaSpoiler ? applyMediaSpoiler(params) : removeMediaSpoiler(params);
          });
        }

        const deleteIcon = Modes.a11y ?
          ButtonElement(itemCls, {icon: 'delete', ariaLabel: 'Delete', noRipple: true}) :
          Icon('delete', itemCls);
        deleteIcon.addEventListener('click', () => removeFile(params));

        const resultPromise = params?.editResult?.getResult();
        let cancelBtn: HTMLElement;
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
            params?.editResult.cancel?.();
          });
        }

        actions.append(...[cancelBtn, equalizeIcon, spoilerToggle, deleteIcon].filter(Boolean));

        actions.style.left = bcr.left + bcr.width / 2 + 'px';
        actions.style.top = bcr.bottom + 'px';

        getOverlayRoot().append(actions);
        await afterTwoFrames();
        // * not one hidden meanwhile (a render's layout, another item's hover): it goes, and is not shown again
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

      let actionsPromise: Promise<void>;
      const showActions = (forMenu?: boolean | PointerEvent) => {
        return actionsPromise ??= createActions(forMenu === true).finally(() => actionsPromise = undefined);
      };

      // The hover toolbar is also available through the shared menu, so keyboard
      // users get the same actions and focus handling as every other popup menu.
      if(Modes.a11y) {
        const menuButtons: (ButtonMenuItemOptionsVerifiable & {checked?: boolean})[] = [];
        const moreButton = createItemMenuButton(params, 'popup-item-media-more', 'AccDescr.MediaActions', 'top-end', {
          // * the hover toolbar's own actions, as the menu's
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
              if(checked === undefined) return;
              element.setAttribute('role', 'menuitemcheckbox');
              element.setAttribute('aria-checked', String(checked));
            });
          },
          onClose: () => { hideActiveActionsMenu(); }
        });
        moreButton.disabled = !canShowActions;
        itemDiv.append(moreButton);
      }

      itemDiv.addEventListener('pointermove', showActions);
      itemDiv.addEventListener('pointerup', showActions);
    }

    return promise;
  }

  function removeFile(params: SendFileParams) {
    const idx = files.findIndex((file) => file === params.file);
    if(idx < 0 || send.isPending()) return;
    hideActiveActionsMenu();
    files.splice(idx, 1);
    files.length ? attachFiles() : context.destroy();
  }

  async function hideActiveActionsMenu() {
    actionsMenuListenerSetter.removeAll();

    const el = activeActionsMenu;
    activeActionsMenu = activeActionsMenuItemDiv = undefined;

    if(!el) return;
    el.style.opacity = '0';
    el.style.pointerEvents = 'none';
    // * its buttons too, which take the pointer of their own: one fading over another item (moved under it) is not its
    el.inert = true;
    await delay(200);
    el?.remove();
  }

  function wrapMediaEditorBlobInFile(originalFile: File, editedBlob: Blob, isVideo: boolean) {
    if(cachedMediaEditorFiles.has(editedBlob)) return cachedMediaEditorFiles.get(editedBlob);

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

  // * an image that is no photo - the server takes none of its sides, or it is animated - is shown and sent as a file
  // * from now on, as if picked so
  function attachNotPhoto(params: SendFileParams): Promise<void> {
    notPhotoFiles.add(params.file);
    // * the priced media must not go out free: the price comes off at once, as for an unpayable file added - not when
    // * the items are laid out, with a Send in between
    if(willAttach.stars) {
      setPaidMedia(undefined);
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
      wrapMediaEditorBlobInFile(params.file as File, editResult.blob, params.editResult?.isVideo) :
      params.file as File;

    const isPhoto = getFileMimeType(file).startsWith('image/');
    const isAudio = AUDIO_MIME_TYPES_SUPPORTED.has(getFileMimeType(file) as any);
    if(isPhoto || isAudio || file.size < 20e6) {
      params.objectURL ||= params.objectURLs.create(file);
    }

    const attributes: DocumentAttribute[] = [];

    let img: HTMLImageElement, coverUrl: string;
    if(isPhoto && params.objectURL) {
      img = new Image();
      img.alt = '';
      await renderImageFromUrlPromise(img, params.objectURL);
      const scaled = await scaleImageForTelegram(img, file.type as MTMimeType, file.size, params.objectURLs);
      if(scaled) {
        params.objectURL = scaled.url;
      }
    }

    if(isAudio && params.objectURL) {
      const tagsPromise = readAudioTags(file);
      let duration: number;
      try {
        // * get audio duration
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
      type: isAudio ? 'audio' : (isPhoto ? 'photo' : undefined),
      access_hash: 0,
      attributes,
      date: 0,
      dc_id: 0,
      file_reference: [],
      id: 0,
      pFlags: {},
      duration: params.duration
    };

    let cacheContext: ThumbCache;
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
      cover: coverUrl
    });

    if(isPhoto) {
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

    // * with the layer, what a drag does is in a menu as well, as a medium's is (getMoveButtons); shown while there is
    // * an order to change (layoutItems)
    if(Modes.a11y) {
      const moreButton = createItemMenuButton(params, 'popup-item-document-more', 'Popup.Attach.FileActions', 'bottom-end');
      // * before the delete button, as it stands in the row: the focus goes from one to the other in the order seen
      const deleteButton = itemDiv.querySelector('.popup-item-document-delete');
      if(deleteButton) deleteButton.before(moreButton);
      else itemDiv.append(moreButton);
    }
  }

  /**
   * What an item is drawn as: the file's kind (a medium, a file), its conversion, its edit. One whose key has not
   * changed since it was drawn is laid out as it is rather than made again, which would show it blank for a moment
   */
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

    const size = calcImageInBox(doc.w, doc.h, MAX_WIDTH, 320);
    itemDiv.style.width = size.width + 'px';
    itemDiv.style.height = size.height + 'px';

    const loadPromises: Promise<any>[] = [];
    await wrapVideo({
      doc,
      container: itemDiv as HTMLDivElement,
      boxWidth: size.width,
      boxHeight: size.height,
      lazyLoadQueue: null,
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
    if(rendered) { // only the first render opens the popup
      return;
    }

    rendered = true;

    listenerSetter.add(getOverlayRoot())('keydown', onKeyDown);
    animationIntersector.setOnlyOnePlayableGroup(animationGroup);
    closeCallbacks.push(() => {
      animationIntersector.setOnlyOnePlayableGroup();

      if(!ignoreInputValue && wasDraft) {
        chat.input.setDraft(wasDraft, false, true);
      }
    });
    setShow(true);

    const resolveOpenAnimation = () => openAnimationDeferred.resolve();
    // * with no animations the popup is in its place at once (a drag can begin): there is no transition to end
    if(!liteMode.isAvailable('animations')) {
      resolveOpenAnimation();
    }

    listenerSetter.add(context.element)('transitionend', resolveOpenAnimation, {once: true});
    pause(400).then(resolveOpenAnimation); // reduced motion has no transition to end
  }

  function appendMediaToContainer(params: SendFileParams) {
    if(shouldCompress(params.file)) {
      currentFileSection = undefined;

      const size = calcImageInBox(params.width, params.height, MAX_WIDTH, 320);
      params.itemDiv.style.width = size.width + 'px';
      params.itemDiv.style.height = size.height + 'px';

      mediaContainer.append(params.itemDiv);
      return;
    }

    if(!currentFileSection) {
      const items = document.createElement('div');
      const middleware = layoutMiddlewareHelper.get();
      createRoot((dispose) => {
        Section({
          class: 'popup-send-photo-documents',
          ref: (ref: HTMLDivElement) => {
            currentFileSection = ref;
          },
          children: [items]
        });

        middleware.onDestroy(dispose);
      });
      mediaContainer.append(currentFileSection);
      currentFileSection = items;

      // * its rows are dragged among themselves once laid out, if there is more than one of them (layoutItems)
      fileSectionLists.push(items);
    }

    currentFileSection.append(params.itemDiv);
  }

  // * a file is dragged to another place among the files beside it, which make way for it
  function createFilesSortable(items: HTMLElement) {
    return createItemsSortable({
      list: items,
      middleware: layoutMiddlewareHelper.get(),
      // * what is sent takes the new order the moment the file is let go of
      onDrop: ({items, from, to}) => reorderFiles(items, from, to),
      // * and once the others have made way, the row goes to its place among them: nothing moves
      onSort: (idx, newIdx, {element}) => {
        // * in the section shown, not in one a render has taken down since (with the row taken on to its own); a render
        // * under way lays everything out once done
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

    // * paid GIFs go out as plain videos, so they don't break the single paid album
    if(!batch.group || (hasGif(batch) && !willSendPaidMedia(batch))) {
      sendFileDetails.forEach((p) => cb([p]));
      return;
    }

    const length = sendFileDetails.length;
    for(let i = 0; i < length;) {
      const firstFile = sendFileDetails[i].file;
      let k = 0, isAudio: boolean;
      for(; k < 10 && i < length; ++i, ++k) {
        const file = sendFileDetails[i].file;
        const _isAudio = AUDIO_MIME_TYPES_SUPPORTED.has(getFileMimeType(file) as any);
        isAudio ??= _isAudio;
        if(_isAudio !== isAudio || shouldCompress(firstFile, type) !== shouldCompress(file, type)) {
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

  // * two frames of the window the popup is in, which it can be moved out of (Document PiP) and back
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

      // * not into a popup on its way out, whose opener has the focus back
      const file = refocusedFile;
      refocusedFile = undefined;
      const params = file && !context.destroyed ? willAttach.sendFileDetails.find((params) => params.file === file) : undefined;
      const button = params && getItemFocusTarget(params.itemDiv);
      // * nor where the focus has been taken since (by assistive technology, with no key or press told): it is lost, or
      // * where the popup put it as it was lost, its first control
      const {activeElement, body} = mediaContainer.ownerDocument;
      if(button && (!activeElement || activeElement === body || activeElement === getFocusableElements(context.element)[0])) {
        // * by the popup's scroll alone, as what a reorder keeps in sight: the new layout can have put it out of view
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
    // * a read that ends after the popup has gone (a folder dropped) has nowhere to put its files; and none while a send
    // * is on its way: it goes without them, and closes the popup with them in it once it has
    if(context.destroyed || send.isPending()) {
      return;
    }

    newFiles = filterUnique(dropEmptyFiles(newFiles.map(normalizeFileMimeType)));
    if(richMessageInsert?.visualOnly) newFiles = newFiles.filter(isVisualRichMessageFile);

    if(!canHaveMultipleFiles() && files.length) {
      if(newFiles.length) {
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

      if(willAttach.stars) {
        if(hasUnpayableMedia()) {
          // * an unpayable GIF/mov was added — drop the price visibly instead of
          // * silently posting the priced media for free at send time
          setPaidMedia(undefined);
        } else if(files.length > 10) {
          changeSpoilers(false);
        }
      }

      attachFiles();
    }
  }

  function setStarsAmount(starsAmount: number) {
    starsState.set({starsAmount});
  }

  /** What the attachment is, and how many of it — the two things a title has to say. */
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
      else if(mimeType === 'image/gif') ++foundVideos; // gifs are sent converted to videos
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
      // nothing is being sent here — the one attachment takes the place of the
      // message's current media, so the title names that instead of a count
      setTitleContent(i18n(REPLACE_TITLE_KEYS[kind]));
      return;
    }

    setTitleContent(i18n(SEND_TITLE_KEYS[kind], [count]));
  }

  /**
   * Lays the items made out in the files' order, as they will be sent: into albums, alone, or among files. The
   * items come as they are, so a reorder lays out the same ones anew, without making them again
   */
  function layoutItems() {
    // * a medium still held was taken up in the layout that goes: it is let go nowhere, as a file held is (Sortable),
    // * rather than dropped on a place that layout had. One let go of lays the items out itself, and is past this. A
    // * hold still to take one up takes none: it would take up what is under the finger now, from where the finger was
    // * put down (the files' holds go with their sortings, below)
    mediaSortable?.cancel();

    layoutMiddlewareHelper?.destroy();
    layoutMiddlewareHelper = context.middlewareHelper.get().create();
    filesSortables = [];
    // * and the rows' glides in the sections that go: the rows are put in the new ones, where a drag takes them up
    fileSectionLists.forEach((section) => fileGlides.get(section)?.finish());
    fileSectionLists = [];
    // * the moves to the places of the layout that goes are over: the items are put in the new one's (a relayout
    // * measured where each was seen first, to go on from there)
    itemMoves.forEach((animation) => animation.cancel());
    itemMoves.clear();
    mediaContainer.classList.remove('is-moving-items');

    sortSendFileDetails();
    // * an item leaves the place it had in the last layout: an album's cell, or a size of its own. A file's actions
    // * menu is there while it has somewhere to go among the files beside it, which share its section (as it is
    // * laid out below): set before it goes in, as its name is cut to fit the room then
    const filesRuns: HTMLElement[][] = [];
    let filesRun: HTMLElement[];
    willAttach.sendFileDetails.forEach(({itemDiv, file}) => {
      // * and a drag's offsets, of a drop still settling in the layout that goes (its order is the files' already).
      // * Its size is the new layout's to give, as to an item put in for the first time: a cell the album's layout
      // * gives no valid width (the browser drops a negative one) is not left at the width of its old place
      itemDiv.classList.remove('album-item', 'grouped-item', 'popup-item-stacked', 'is-dragging');
      itemDiv.style.top = itemDiv.style.insetInlineStart = itemDiv.style.transform = '';
      itemDiv.style.width = itemDiv.style.height = '';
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
    // * the media are dragged among themselves: one of them alone has nowhere to go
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
        prepareAlbum({
          container: albumContainer,
          items: sendFileDetails.map((o) => ({w: o.width, h: o.height})),
          maxWidth: MAX_WIDTH,
          minWidth: 100,
          spacing: ALBUM_SPACING
        });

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
    // * a section of one file has nothing to drag its row among: no sorting for it
    filesSortables = fileSectionLists.filter((items) => items.childElementCount > 1).map(createFilesSortable);
    // * the buttons laid out now too, a render's still to be done
    setMovesUnavailable(isRendering());
  }

  // * what is sent has an order of the user's to give it: more than one of it, where more than one can be sent
  function isRendering() {
    return laidOutRender !== lastRender;
  }

  function hasOrder() {
    return canHaveMultipleFiles() && files.length > 1;
  }

  // * a drag under way ends where it began: what is sent goes in the order it stands in as Send is pressed (and none is
  // * moved until the send is over), a render makes the items anew under it, a menu opened as an item is held takes the
  // * keys. Done once the settling of the one let go is over
  function cancelDrags() {
    return Promise.all([mediaSortable, ...filesSortables].map((sortable) => sortable?.cancel()));
  }

  // * a time to send at is picked over the popup, which then takes the drags and the keys: the order is held till the
  // * picker is up, as it can wait to be told whether a send when online can be offered
  async function scheduleSend(...args: Parameters<typeof chat.input.scheduleSending>) {
    ++sendsUnderWay;
    cancelDrags();
    try {
      await chat.input.scheduleSending(...args);
    } finally {
      --sendsUnderWay;
    }
  }

  // * the order can be changed while all of it is shown
  function canReorder() {
    return hasOrder() &&
      !isRendering() &&
      !send.isPending() &&
      !sendsUnderWay &&
      !isMediaEditorOpen &&
      !context.destroyed;
  }

  // * a drag takes the items' places as they stand when it begins: not while the popup is still coming into place, nor
  // * while they are on their way to new ones, nor while a drop in another list is still to lay them out anew
  function canDragItems() {
    return openAnimationDeferred.isFulfilled &&
      !itemMoves.size &&
      !fileSectionLists.some((section) => fileGlides.get(section)?.isGliding()) &&
      !isSorting() &&
      canReorder();
  }

  // * an item is held, or a file let go of is taking its place - in a list a render may have replaced since, which
  // * still puts the file in its new place in the order once it is there
  function isSorting() {
    // * the lists done with are let go of
    for(const list of sortingLists) {
      if(!list.classList.contains('is-reordering')) {
        sortingLists.delete(list);
      }
    }

    return sortingLists.size > 0;
  }

  // * the media's and the files' sortings alike: they scroll the popup, and lay the items out anew in the files' order
  function createItemsSortable(options: Pick<ConstructorParameters<typeof Sortable>[0],
    'list' | 'middleware' | 'axis' | 'itemSelector' | 'onPickUp' | 'onDrop' | 'onSort'>) {
    return new Sortable({
      scrollable: {container: scrollableEl},
      // * a press on a file opens it, and one on a medium shows what can be done with it: a click is not a drag
      threshold: PRESSABLE_DRAG_THRESHOLD,
      moveInDom: false,
      enabled: canDragItems,
      // * a layout of the items ends a drag first: a file's section stays as it is under one
      staticRun: true,
      // * an item held still by the finger that took it up stays where it was: nothing scrolls under it
      edgeScrollOnMove: true,
      // * an audio file's seek bar, voice or music: a press on it seeks, its row stays where it is
      ignoreSelector: '.audio-waveform, .progress-line',
      ...options,
      onPickUp: (element) => {
        // * a section each file drop lays out anew is not kept after: the ones done with go as another is taken up
        isSorting();
        sortingLists.add(options.list);
        options.onPickUp?.(element);
      },
      // * and the one held goes from it as it has settled, laid out anew or not
      onEnd: () => {
        sortingLists.delete(options.list);
      }
    });
  }

  /**
   * Puts the item at `from` of a run of them (the media, or the files of a section) at `to`: the run's files take
   * the places it had among the files, whatever stands between them, and everything is laid out anew
   */
  function moveItem(items: HTMLElement[], from: number, to: number, options: Parameters<typeof relayoutItems>[0] = {}) {
    const element = items[from];
    // * the items a render is making are laid out in the new order once made
    if(!reorderFiles(items, from, to) || isRendering()) {
      return;
    }

    // * a file goes to its place in its section, the rows it passes gliding to theirs, and nothing else moves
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

  /**
   * A file's row put at `to` of its section, as the order is, and nothing else of the popup changes: no layout of all of
   * it. What the keyboard was on in it keeps the focus, as through a relayout
   */
  function moveFileRow(element: HTMLElement, section: HTMLElement, to: number, from: number) {
    const {activeElement} = element.ownerDocument;
    const focused = Modes.a11y && element.contains(activeElement) ? activeElement as HTMLElement : undefined;
    positionElementByIndex(element, section, to, from);
    describeItemPositions();
    focused?.focus({preventScroll: true});
  }

  // * the files, and what is sent, in the order a move of the item at `from` of a run to `to` gives - at once, the
  // * items laid out in it or not yet (a file let go of settles in its place first)
  function reorderFiles(items: HTMLElement[], from: number, to: number) {
    const runFiles = items.map((itemDiv) => itemFiles.get(itemDiv));
    // * a file taken off since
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

  // * what is sent, in the files' order (in place: the array is the one read everywhere)
  function sortSendFileDetails() {
    const {sendFileDetails} = willAttach;
    sendFileDetails.splice(0, sendFileDetails.length, ...putInOrder(sendFileDetails, files, (params) => params.file as File));
  }

  /**
   * Lays the items out anew where they were already laid out once, and takes each from where it stood to its new
   * place - the one let go of (`dropped`) from where it was let go - at the size it has there
   */
  function relayoutItems({dropped, animate = true, reveal}: {
    dropped?: {element: HTMLElement, rect: DOMRect},
    // * off where the items stand in their new places already (a list a drag made way in)
    animate?: boolean,
    // * the item that is to be seen in its new place: the one the keyboard moved, which keeps the focus
    reveal?: HTMLElement
  }) {
    // * a drop settling as the popup closes (its order is the files' already): nothing is to be laid out
    if(context.destroyed) {
      return;
    }

    hideActiveActionsMenu();
    // * a reorder moves things to new places: at a level below the full one they are just there
    animate &&= liteMode.isAvailable('motion');

    // * every read before any write. Where each stands as it is seen, and how its corners are rounded: part of the way
    // * to the place a reorder just before this one put it in, which it goes on from
    // * Nothing of it for a layout that is just there (a list the drag made way in, the reduced level)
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

    // * scrolled to before the items' new places are measured: they go to where they are seen then. What the focus is
    // * on in it, rather than the whole of one taller than the view; and once more when the moves are over, the media's
    // * height come to its own (one growing can take it out of sight again)
    revealedItem = reveal && focused && reveal.contains(focused) ? focused : reveal;
    if(revealedItem) {
      revealInScroll(revealedItem);
    }

    onScroll();

    if(!animate) {
      // * only what a spoiler of an item in sight needs measuring, and only for one whose size has changed
      fitSeenMediaSpoilers();
      mediaContainer.classList.remove('is-moving-items');
      // * no moves to end, after which it would be scrolled to again: nothing kept of it (its file deleted next)
      revealedItem = undefined;
      return;
    }

    const moves: {itemDiv: HTMLElement, from: DOMRect, to: DOMRect, fromCorners: number[][], toCorners: number[][]}[] = [];
    const viewport = scrollableEl.getBoundingClientRect();
    willAttach.sendFileDetails.forEach((params) => {
      const {itemDiv} = params;
      const was = before.get(itemDiv);
      const from = was?.rect;
      const to = itemDiv.getBoundingClientRect();
      // * a spoiler in sight in the new layout is drawn for its new size now; one out of sight, as it comes into it
      if(to.bottom > viewport.top && to.top < viewport.bottom) {
        fitMediaSpoiler(params);
      }

      if(!from || !to.width || !to.height) {
        return;
      }

      const moved = Math.abs(from.width - to.width) >= 1 || Math.abs(from.height - to.height) >= 1 ||
        Math.abs(from.left - to.left) >= 1 || Math.abs(from.top - to.top) >= 1;
      // * only what is seen on its way: one that neither starts, ends nor passes in sight is just there
      const seen = Math.max(from.bottom, to.bottom) > viewport.top && Math.min(from.top, to.top) < viewport.bottom;
      if(moved && seen) {
        moves.push({itemDiv, from, to, fromCorners: was.corners, toCorners: getCornerRadii(itemDiv)});
      }
    });

    // * an item's corners go from the ones it had to the ones of its new place with it (an album's outer one is rounded,
    // * one alone is all round), each of them drawn round as the item is stretched on its way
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

    // * nothing moved where it is seen: no end to scroll to it again at
    if(!itemMoves.size) {
      revealedItem = undefined;
    }
  }

  // * an element's corners, physical, as they are drawn now (a move under way included): each a radius across and down
  function getCornerRadii(element: HTMLElement) {
    const style = getComputedStyle(element);
    // * as they are seen: a move under way stretches them by its scale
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
      // * one of a layout that is gone (its moves cleared as a new one began) ends its own part only: the new layout has
      // * done the rest, once
      const tracked = itemMoves.delete(animation);
      onEnd?.();
      if(tracked && !itemMoves.size && !context.destroyed) {
        // * an album grown with its moves can have brought a cell into sight whose spoiler is of its old size
        fitSeenMediaSpoilers();
        const revealed = revealedItem;
        revealedItem = undefined;
        if(revealed?.isConnected && revealed.contains(revealed.ownerDocument.activeElement)) {
          revealInScroll(revealed);
        }

        mediaContainer.classList.remove('is-moving-items');
        // * the media's height has come to its own: the scroll's ends and bar go by it
        onScroll();
      }
    });
  }

  // * with the layer, Alt and an up or down arrow move the item holding the focus a place earlier or later, as a drag
  // * does: among the media, or among the files of its section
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

  // * with the layer, where an item moved from the keyboard or a menu stands now, said aloud: the focus stays on what
  // * it was on, which says nothing new by itself
  function announceMove(item: HTMLElement) {
    const items = getItemRun(item);
    if(moveStatus && item.isConnected) {
      moveStatus.textContent = I18n.format('Popup.Attach.Moved', true, [items.indexOf(item) + 1, items.length]);
    }
  }

  /**
   * With the layer, an item's actions button tells by its description which file it is of, and where that stands
   * among the ones it moves among: the buttons are named alike
   */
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
        // * told only as the button's description: not read again as text of its own, browsing the row
        description.setAttribute('aria-hidden', 'true');
        description.id = createUniqueId();
        itemDiv.append(description);
        trigger.setAttribute('aria-describedby', description.id);
      }

      // * the name in the direction of its own, whichever the interface's
      const name = document.createElement('span');
      name.dir = 'auto';
      name.textContent = itemFiles.get(itemDiv)?.name || '';
      description.replaceChildren(i18n('Popup.Attach.ItemPosition', [name, idx + 1, items.length]));
    });

    describe(Array.from(mediaContainer.querySelectorAll<HTMLElement>(MEDIA_ITEM_SELECTOR)));
    new Set(Array.from(mediaContainer.querySelectorAll<HTMLElement>('.popup-item-document'), (item) => item.parentElement))
    .forEach((list) => describe(Array.from(list.children) as HTMLElement[]));
  }

  // * an item's actions menu by its button, on the other side of it where the one asked for has no room (the first
  // * photo's, at the window's top)

  function positionItemMenu(button: HTMLElement, menu: HTMLElement, direction: FloatingMenuDirection) {
    // * by where the button comes to: a move still under way (a key pressed as it went) is taken to its end, a drag
    // * (the menu asked for from the keyboard as an item is held) ends where it began, as the menu's opening ends it,
    // * and the button is brought into view as the move's end would
    itemMoves.forEach((animation) => animation.finish());
    cancelDrags();
    revealInScroll(button);
    // * where its item stands, not where the drag's offset, settling back, still shows it
    let rect = button.getBoundingClientRect();
    const transform = getComputedStyle(button.closest('.popup-item')).transform;
    if(transform && transform !== 'none') {
      const matrix = new DOMMatrixReadOnly(transform);
      rect = new DOMRect(rect.x - matrix.m41, rect.y - matrix.m42, rect.width, rect.height);
    }

    // * of as many rows as a middle photo's, in a window as short as a Document PiP one: it scrolls rather than goes out
    fitFloatingMenuToWindow(menu);
    positionFloatingMenu(rect, menu, direction, [0, 4]);
  }

  // * with the layer, what the keyboard was on in an item stays so: taking the items out of the document takes the
  // * focus off it
  function layoutItemsKeepingFocus() {
    const {activeElement} = mediaContainer.ownerDocument;
    let focused = Modes.a11y && mediaContainer.contains(activeElement) ? activeElement as HTMLElement : undefined;
    layoutItems();
    if(focused?.isConnected) {
      // * or its item's control that can take it: a File actions button the layout hid (its section left of one row).
      // * One with none left (a medium being converted, alone now) leaves it to the caption
      if(focused.hidden) {
        focused = getItemFocusTarget(focused.closest<HTMLElement>('.popup-item')) || messageInputField?.input || focused;
      }

      focused.focus({preventScroll: true});
    }

    return focused;
  }

  // * with the layer, the control of an item's that the focus goes to: its actions button, or the row's Delete, of a
  // * file whose actions button is hidden (the only one in its section)
  function getItemFocusTarget(itemDiv: HTMLElement) {
    return Array.from(itemDiv.querySelectorAll<HTMLElement>(
      '.popup-item-media-more, .popup-item-document-more, .popup-item-document-delete'
    )).find((element) => !element.hidden);
  }

  function setMovesUnavailable(unavailable: boolean) {
    if(Modes.a11y) mediaContainer.querySelectorAll('.popup-item-document-more, .popup-item-media-moves').forEach((button) => {
      if(unavailable) button.setAttribute('aria-disabled', 'true');
      else button.removeAttribute('aria-disabled');
    });
  }

  /**
   * With the layer, the actions button of an item whose only actions are a drag's (getMoveButtons): a file, a medium
   * being converted. Which file it is of, and where that stands, it tells by its description (describeItemPositions);
   * it is shown while there is an order to change (layoutItems)
   */
  /**
   * An item's actions menu button (with the layer): what `getButtons` offers, if anything (null: no menu), and the moves.
   * A menu asked for as an item is held (from the keyboard) ends the drag, where it began, as its opening would, and has
   * what it offers once the item has settled in its place: its moves are of the order then, and it stands by it
   */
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

  // * a medium being converted has no actions of its own yet, but can be dragged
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

  // * the run an item moves in: the media, however they are laid out, or the files of its section
  function getItemRun(item: HTMLElement) {
    return item.matches(MEDIA_ITEM_SELECTOR) ?
      Array.from(mediaContainer.querySelectorAll<HTMLElement>(MEDIA_ITEM_SELECTOR)) :
      getSortableRun(item);
  }

  /**
   * What a drag does, for whom a drag is out of reach (a screen reader on touch, with the layer): an item a place
   * earlier or later, in its actions menu
   */
  function getMoveButtons(item: HTMLElement, trigger: HTMLElement): ButtonMenuItemOptionsVerifiable[] {
    if(!canReorder() || isSorting()) {
      return [];
    }

    const items = getItemRun(item);
    const from = items.indexOf(item);
    const button = (text: LangPackKey, step: number): ButtonMenuItemOptionsVerifiable => ({
      text,
      onClick: () => {
        // * the menu is gone by now: the order may have changed meanwhile
        const items = getItemRun(item);
        const from = items.indexOf(item);
        const to = from + step;
        if(from !== -1 && to >= 0 && to < items.length && canReorder() && !isSorting()) {
          // * the focus goes back to the menu's button: it is the one to be seen, of an item taller than the view too
          moveItem(items, from, to, {reveal: trigger});
          announceMove(item);
        }
      }
    });

    return [
      from > 0 && button('Popup.Attach.MoveEarlier', -1),
      from !== -1 && from < items.length - 1 && button('Popup.Attach.MoveLater', 1)
    ].filter(Boolean);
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

    // * the items drawn already as they are to be: laid out anew, not made again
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
    // * with the layer, the buttons whose only actions are the moves tell they have none till the items are laid out
    setMovesUnavailable(true);
    // * a drag under way ends where it began: the items are made anew under it, and its drop would be laid out by
    // * neither (the order taken, the rows left where they were till the render is done)
    cancelDrags();
    Promise.all(promises).then(() => {
      // * the items made for a popup gone meanwhile are not laid out: what they set up would outlive it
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

      // * the price taken off while the items were made, for an image found no photo's once drawn (attachNotPhoto):
      // * the spoilers it put on the items before go with it, as when an unpayable file is added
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
        // * kept, it stays in view, where the new layout can have moved it out of (the caption is not in the media's)
        if(mediaContainer.contains(focused)) revealInScroll(focused);
      } else if(focused) {
        // * of one made anew (a conversion done, an edit done), the same file's new actions button takes it once enabled:
        // * the file its item showed, whichever render made it
        const itemDiv = focused.closest<HTMLElement>('.popup-item');
        refocusedFile = itemDiv && itemFiles.get(itemDiv);
      }

      destroyReplaced();
      replacedByEarlierRenders.splice(0).forEach((destroy) => destroy());

      // * by the files put under one, whichever render made their items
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
          // * one still being made (the price dropped)
          dropSpoilerChoice(params);
        }
      });

      // * the ones kept, which the new layout can have given another size
      fitSeenMediaSpoilers();
      return true;
    }).then((laidOut) => {
      if(!laidOut || context.destroyed) {
        return;
      }

      onRender();
      onScroll();
      afterTwoFrames().then(afterRender);
    });
  }

  const handle: NewMediaPopupHandle = {
    addFiles,
    setStarsAmount,
    appendDrops,
    hide: () => {
      setShow(false);
    }
  };

  function Inner() {
    context = useContext(PopupContext);
    starsState = createStarsState();

    onCleanup(() => {
      listenerSetter.removeAll();
      actionsMenuListenerSetter.removeAll();
      staleSpoilersObserver?.disconnect();
    });

    onMount(() => {
      construct();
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
            // * which of its ends are reached, for the gradients at them (_mediaAttacher.scss)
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
