/*
 * Originally from:
 * https://github.com/zhukov/webogram
 * Copyright (C) 2014 Igor Zhukov <igor.beatle@gmail.com>
 * https://github.com/zhukov/webogram/blob/master/LICENSE
 */

import type {ApiFileManager} from '@appManagers/apiFileManager';
import type {MediaSize} from '@helpers/mediaSize';
import type {Progress} from '@lib/appDownloadManager';
import type {VIDEO_MIME_TYPE} from '@environment/videoMimeTypesSupport';
import type {Mirrors} from '@lib/apiManagerProxy';
import LazyLoadQueueBase from '@components/lazyLoadQueueBase';
import deferredPromise, {CancellablePromise} from '@helpers/cancellablePromise';
import tsNow from '@helpers/tsNow';
import bytesToHex from '@helpers/bytes/bytesToHex';
import {nextRandomUint, randomLong} from '@helpers/random';
import {BotCommand, Chat, ChatFull, Dialog as MTDialog, DocumentAttribute, EphemeralMessage, EphemeralSendMessage, InputMedia, InputMessage, InputMessageReadMetric, InputSingleMedia, Message, MessageAction, MessageEntity, MessageFwdHeader, MessageMedia, MessageReplies, MessageReplyHeader, MessagesBotCallbackAnswer, MessagesDialogs, MessagesFilter, MessagesMessages, MethodDeclMap, PageBlock, PeerNotifySettings, PhotoSize, SendMessageAction, Update, Photo, Updates, ReplyMarkup, InputPeer, InputPhoto, InputDocument, WebPage, GeoPoint, InputChannel, InputDialogPeer, ReactionCount, MessagePeerReaction, MessagesSearchCounter, Peer, MessageReactions, Document, InputFile, Reaction, ForumTopic as MTForumTopic, MessagesForumTopics, MessagesGetReplies, MessagesGetHistory, MessagesAffectedHistory, MessagesAffectedMessages, MessagesTranscribedAudio, ReadParticipantDate, WebDocument, MessagesSearch, MessagesSearchGlobal, InputReplyTo, MessagesSendMessage, MessagesSendMedia, MessagesGetSavedHistory, MessagesSavedDialogs, SavedDialog as MTSavedDialog, User, MissingInvitee, TextWithEntities, ChannelsSearchPosts, FactCheck, MessageExtendedMedia, SponsoredMessage, MessagesSponsoredMessages, InputGroupCall, TodoItem, TodoCompletion, SearchPostsFlood, MessagesDeleteSavedHistory, ChannelsDeleteParticipantHistory, MessagesDeleteHistory, MessagesDeleteTopicHistory, RichMessage, RichText} from '@layer';
import type {InputRichMessage} from '@layer';
import {ArgumentTypes, InvokeApiOptions, Modify} from '@types';
import {LogTypes} from '@lib/logger';
import {ReferenceBytes, ReferenceContext} from '@lib/storages/references';
import {AnyDialog, FilterType, GLOBAL_FOLDER_ID} from '@lib/storages/dialogs';
import {ChatRights} from '@appManagers/appChatsManager';
import {MyDocument} from '@appManagers/appDocsManager';
import {MyPhoto} from '@appManagers/appPhotosManager';
import DEBUG from '@config/debug';
import SlicedArray, {Slice, SliceEnd} from '@helpers/slicedArray';
import {CHANNEL_CUTOFF_RETRY_LIMIT, EPHEMERAL_MESSAGE_ID_OFFSET, FOLDER_ID_ALL, FOLDER_ID_ARCHIVE, GENERAL_TOPIC_ID, HIDDEN_PEER_ID, MESSAGES_ALBUM_MAX_SIZE, MUTE_UNTIL, NULL_PEER_ID, REAL_FOLDERS, REAL_FOLDER_ID, REPLIES_HIDDEN_CHANNEL_ID, REPLIES_PEER_ID, SERVICE_PEER_ID, TEST_NO_SAVED, THUMB_TYPE_FULL, TOPIC_COLORS} from '@appManagers/constants';
import {getMiddleware} from '@helpers/middleware';
import assumeType from '@helpers/assumeType';
import copy from '@helpers/object/copy';
import getObjectKeysAndSort from '@helpers/object/getObjectKeysAndSort';
import forEachReverse from '@helpers/array/forEachReverse';
import deepEqual from '@helpers/object/deepEqual';
import splitStringByLength from '@helpers/string/splitStringByLength';
import sliceMessageEntities from '@helpers/sliceMessageEntities';
import debounce from '@helpers/schedulers/debounce';
import {AppManager} from '@appManagers/manager';
import getPhotoMediaInput from '@appManagers/utils/photos/getPhotoMediaInput';
import parseMarkdown from '@lib/richTextProcessor/parseMarkdown';
import getServerMessageId from '@appManagers/utils/messageId/getServerMessageId';
import getDialogsPaginationOffsets from '@appManagers/utils/dialogs/getDialogsPaginationOffsets';
import getReadMaxIdIfUnread from '@appManagers/utils/messages/getReadMaxIdIfUnread';
import isOwnMessage from '@appManagers/utils/messages/isOwnMessage';
import isEphemeralMessageId from '@appManagers/utils/messageId/isEphemeralMessageId';
import isEphemeralMessage from '@appManagers/utils/messages/isEphemeralMessage';
import isAnchoredEphemeralMessage from '@appManagers/utils/messages/isAnchoredEphemeralMessage';
import isLocalMessage from '@appManagers/utils/messages/isLocalMessage';
import canReplyToMessage from '@appManagers/utils/messages/canReplyToMessage';
import canReplyToEphemeralMessage from '@appManagers/utils/messages/canReplyToEphemeralMessage';
import isForceReplyMarkup from '@appManagers/utils/messages/isForceReplyMarkup';
import resolveEphemeralCommand, {
  EphemeralCommandCandidate
} from '@appManagers/utils/bots/resolveEphemeralCommand';
import filterMessagesByInputFilter, {isChatPhotoMessage} from '@appManagers/utils/messages/filterMessagesByInputFilter';
import ctx from '@environment/ctx';
import {getEnvironment} from '@environment/utils';
import getDialogIndex from '@appManagers/utils/dialogs/getDialogIndex';
import defineNotNumerableProperties from '@helpers/object/defineNotNumerableProperties';
import getDocumentMediaInput from '@appManagers/utils/docs/getDocumentMediaInput';
import getFileNameForUpload from '@helpers/getFileNameForUpload';
import noop from '@helpers/noop';
import MTProtoMessagePort from '@lib/mainWorker/mainMessagePort';
import getGroupedText from '@appManagers/utils/messages/getGroupedText';
import pause from '@helpers/schedulers/pause';
import makeError from '@helpers/makeError';
import getStickerEffectThumb from '@appManagers/utils/stickers/getStickerEffectThumb';
import getDocumentInput from '@appManagers/utils/docs/getDocumentInput';
import collectInputRichMessageReferences from '@appManagers/utils/richMessage/collectInputRichMessageReferences';
import toggleRichMessageChecklist from '@appManagers/utils/richMessage/toggleChecklist';
import toInputRichMessage from '@appManagers/utils/richMessage/toInputRichMessage';
import {getInputReplyQuote} from '@lib/richMessage';
import {
  RichMessageValidationOptions,
  resolveRichMessageLimits,
  validateRichMessage as validateRichMessageStructure
} from '@appManagers/utils/richMessage/validateRichMessage';
import resolveRichMessageMapAvailability from '@appManagers/utils/richMessage/resolveMapAvailability';
import reactionsEqual from '@appManagers/utils/reactions/reactionsEqual';
import getPeerActiveUsernames from '@appManagers/utils/peers/getPeerActiveUsernames';
import {BroadcastEvents} from '@lib/rootScope';
import setBooleanFlag from '@helpers/object/setBooleanFlag';
import getMessageThreadId from '@appManagers/utils/messages/getMessageThreadId';
import getPinnedMessagesKey from '@appManagers/utils/messages/getPinnedMessagesKey';
import callbackify from '@helpers/callbackify';
import wrapMessageEntities from '@lib/richTextProcessor/wrapMessageEntities';
import isLegacyMessageId from '@appManagers/utils/messageId/isLegacyMessageId';
import isGlobalHistoryMessageId from '@appManagers/utils/messageId/isGlobalHistoryMessageId';
import {FullMid, makeFullMid} from '@appManagers/utils/messages/fullMid';
import {joinDeepPath} from '@helpers/object/setDeepProperty';
import {LOCAL_ENTITIES} from '@lib/richTextProcessor';
import {isDialog, isSavedDialog, isForumTopic, isMonoforumDialog} from '@appManagers/utils/dialogs/isDialog';
import getDialogKey from '@appManagers/utils/dialogs/getDialogKey';
import getSelectionActions, {DialogSelectionState, DialogsSelectionActions} from '@appManagers/utils/dialogs/dialogsSelectionActions';
import getTopicsActions, {TopicSelectionState, TopicsSelectionActions} from '@appManagers/utils/dialogs/topicsSelectionActions';
import getHistoryStorageKey, {getSearchStorageFilterKey} from '@appManagers/utils/messages/getHistoryStorageKey';
import {ApiLimitType} from '@appManagers/apiManagerMethods';
import getFwdFromName from '@appManagers/utils/messages/getFwdFromName';
import getPeerChannelId from '@appManagers/utils/peers/getPeerChannelId';
import filterUnique from '@helpers/array/filterUnique';
import getSearchType from '@appManagers/utils/messages/getSearchType';
import getMainGroupedMessage from '@appManagers/utils/messages/getMainGroupedMessage';
import getUnreadReactions from '@appManagers/utils/messages/getUnreadReactions';
import isMentionUnread from '@appManagers/utils/messages/isMentionUnread';
import canMessageHaveFactCheck from '@appManagers/utils/messages/canMessageHaveFactCheck';
import PaidMessagesQueue from '@appManagers/utils/messages/paidMessagesQueue';
import type {ConfirmedPaymentResult} from '@components/chat/paidMessagesInterceptor';
import RepayRequestHandler, {RepayRequest} from '@appManagers/utils/repayRequestHandler';
import getPhotoInput from '@appManagers/utils/photos/getPhotoInput';
import {increment, MonoforumDialog} from '@lib/storages/monoforumDialogs';
import formatStarsAmount from '@appManagers/utils/payments/formatStarsAmount';
import {makeMessageMediaInputForSuggestedPost} from '@appManagers/utils/messages/makeMessageMediaInput';
import createObservedState, {wrapObject} from '@helpers/createObservedState';
import createHistoryStorage, {createHistoryStorageSearchSlicedArray} from '@appManagers/utils/messages/createHistoryStorage';
import {isTempId} from '@appManagers/utils/messages/isTempId';
import forwardKeepsAuthor from '@appManagers/utils/messages/forwardKeepsAuthor';
import fitSymbols from '@helpers/string/fitSymbols';
import isObject from '@helpers/object/isObject';
import pickKeys from '@helpers/object/pickKeys';
import namedPromises from '@helpers/namedPromises';
import callbackifyAll from '@helpers/callbackifyAll';
import forgetSettledRequest from '@helpers/forgetSettledRequest';
import {createBotforumTopicFromAction} from '@appManagers/utils/dialogs/createBotforumTopicFromAction';
import {AttachedMedia, CreatePollPayload} from '@components/popups/createPoll/storeContext';
import StreamedMessageDrafts, {StreamedMessageDraft, StreamedMessageDraftContent, StreamedMessageDraftRemovalReason, StreamedMessageDraftScope, StreamedMessageStopScope, getStreamedMessageContentMatchText} from '@appManagers/utils/messages/streamedMessageDrafts';
import GramTransferDrafts, {GramTransferDraftContent, WALLET_FIRST_GRAMS_SUGGESTION} from '@lib/wallet/transferMessages';
import getFolderPinLimitType from '@appManagers/utils/dialogs/getFolderPinLimitType';

// console.trace('include');
// TODO: если удалить диалог находясь в папке, то он не удалится из папки и будет виден в настройках

const DO_NOT_READ_HISTORY = false;
const DO_NOT_SEND_MESSAGES = false;
const SEND_MESSAGES_TO_PAID_QUEUE = false;
const DO_NOT_DELETE_MESSAGES = false;
const FETCH_TARGETED_MESSAGE = false;

const GLOBAL_HISTORY_PEER_ID = NULL_PEER_ID;
const TOPIC_TITLE_MAX_LENGTH = 16;
const TOPIC_TITLE_DEFAULT = 'New Chat';
const EPHEMERAL_MESSAGE_KEEP_DURATION = 2 * 86400;
const EPHEMERAL_MESSAGE_PRUNE_INTERVAL = 3600e3;
const EPHEMERAL_REPLY_RESOLVE_DELAY = 2e3;
const EPHEMERAL_RETRY_KEEP_DURATION = 15 * 60e3;
const EPHEMERAL_RETRY_MAX_COUNT = 20;
const STREAMED_MESSAGE_DRAFT_TTL = 30_000;
// * messages.reportMessagesDelivery: the messages saved meanwhile go in one request per chat, of at most
// * as many ids as tdesktop sends (data_histories.cpp, kReportDeliveriesPerRequest)
const DELIVERY_REPORT_DELAY = 100;
const DELIVERY_REPORTS_PER_REQUEST = 50;

const SUGGESTED_POST_MIN_THRESHOLD_SECONDS = 60; // avoid last minute suggests, or if the user was thinking a lot before clicking send

/** A suggested post's publishing time as sent: none when it is too close to `serverTime` (now by the server's clock) */
export function getSuggestedPostScheduleDate(timestamp: number, serverTime: number) {
  return timestamp && timestamp >= serverTime + SUGGESTED_POST_MIN_THRESHOLD_SECONDS ? timestamp : undefined;
}

function degradeUnresolvedRichMessageMentions<T>(value: T, userIds: Set<string>): T {
  if(Array.isArray(value)) {
    return value.map((item) => degradeUnresolvedRichMessageMentions(item, userIds)) as T;
  }

  if(!value || typeof(value) !== 'object' || ArrayBuffer.isView(value)) {
    return value;
  }

  const object = value as Record<string, unknown>;
  if(object._ === 'textMentionName' && userIds.has(String(object.user_id))) {
    return degradeUnresolvedRichMessageMentions(object.text, userIds) as T;
  }

  return Object.fromEntries(
    Object.entries(object).map(([key, child]) => [
      key,
      degradeUnresolvedRichMessageMentions(child, userIds)
    ])
  ) as T;
}

export enum HistoryType {
  Chat,
  Thread,
  Topic,
  Saved,
  Monoforum
};

export type SendFileDetails = {
  file: File | Blob | MyDocument,
} & Partial<{
  duration: number,
  width: number,
  height: number,
  objectURLBlob: Blob,
  objectURL: string,
  thumb: {
    isCover?: boolean;

    blob: Blob,
    url?: string,
    size: MediaSize
  },
  strippedBytes: PhotoSize.photoStrippedSize['bytes'],
  spoiler: boolean,
  /**
   * If it's a GIF (looped)
   */
  isAnimated: boolean,
  // * a track's name and artist from its own tags (`readAudioTags`)
  audioTitle: string,
  audioPerformer: string
}>;

export type UploadedRichMessageMedia = {
  document?: Document.document,
  photo?: Photo.photo,
  spoiler?: boolean,
  type: 'audio' | 'document' | 'photo' | 'video'
};

/** A rich message's media before the server's: the local file, as a sent message's is until then. */
export type PreparedRichMessageMedia = {
  document?: MyDocument,
  photo?: MyPhoto
};

export type HistoryStorageKey = `${HistoryStorage['type']}_${PeerId}` | `replies_${PeerId}_${number}` | `search_${PeerId}_${SearchStorageFilterKey}_${number}`;
export type HistoryStorage = {
  _maxId: number,
  count: number | null,
  history?: SlicedArray<number>,
  searchHistory?: SlicedArray<`${PeerId}_${number}`>,

  readonly maxId?: number,
  readPromise?: Promise<void>,
  readMaxId?: number,
  readOutboxMaxId?: number,
  triedToReadMaxId?: number,

  maxOutId?: number,
  replyMarkup?: ReplyMarkup,

  readonly type: 'history' | 'replies' | 'search',
  key: HistoryStorageKey,
  wasFetched?: boolean;

  channelJoinedMid?: number,
  // * a broadcast channel's history waits for the page that holds the place the account joined it at
  awaitsChannelJoined?: boolean,

  // * for search
  filterMessages?: (messages: MyMessage[]) => MyMessage[],
  filterMessage?: (message: MyMessage) => boolean,
  onMidInsertion?: (mid: number) => void,
  nextRate?: number,
};

export type HistoryResult = {
  count: number,
  history: number[],
  isEnd: ReturnType<Slice<number>['getEnds']>,
  offsetIdOffset?: number,
  nextRate?: number,
  messages?: MyMessage[],
  flood?: SearchPostsFlood
};

export type Dialog = MTDialog.dialog;
export type ForumTopic = MTForumTopic.forumTopic;
export type SavedDialog = MTSavedDialog.savedDialog;

export type MyMessage = Message.message | Message.messageService;
export type ConversationPreview = {
  peerId: PeerId,
  dialog?: Dialog,
  lastMessage?: MyMessage
};
export type MyEphemeralMessage = Message.message & {
  ephemeral_id: number,
  ephemeral_receiver_id: UserId,
  ephemeral_order?: number
};
/** Everything an ephemeral message rewrites on the message that shows it. */
type EphemeralMessageContent = Pick<Message.message,
  'message' | 'entities' | 'media' | 'reply_markup' | 'rich_message' | 'edit_date'
> & {invert_media?: true};

type AnchoredEphemeral = {
  ephemeralId: number,
  /** the mid of the ordinary message being stood in for */
  mid: number,
  receiverId: UserId,
  backup: EphemeralMessageContent,
  /** what stands in, to put back over a fresh server copy of the anchor */
  content: EphemeralMessageContent
};

export type MyInputMessagesFilter = 'inputMessagesFilterEmpty'
  | 'inputMessagesFilterPhotos'
  | 'inputMessagesFilterPhotoVideo'
  | 'inputMessagesFilterVideo'
  | 'inputMessagesFilterDocument'
  | 'inputMessagesFilterVoice'
  | 'inputMessagesFilterRoundVoice'
  | 'inputMessagesFilterRoundVideo'
  | 'inputMessagesFilterMusic'
  | 'inputMessagesFilterGif'
  | 'inputMessagesFilterUrl'
  | 'inputMessagesFilterMyMentions'
  | 'inputMessagesFilterChatPhotos'
  | 'inputMessagesFilterPinned'
  | 'inputMessagesFilterPhoneCalls';

export type PinnedStorage = Partial<{
  promise: Promise<PinnedStorage>,
  count: number,
  maxId: number
}>;
export type MessagesStorage = Map<number, Message.message | Message.messageService> & {peerId: PeerId, type: MessagesStorageType, key: MessagesStorageKey};
export type MessagesStorageType = 'scheduled' | 'history' | 'grouped' | 'logs' | 'welcome';
export type MessagesStorageKey = `${PeerId}_${MessagesStorageType}`;

type PendingAfterMsg = Partial<InvokeApiOptions & {
  afterMessageId: string,
  messageId: string
}>;

type MapValueType<A> = A extends Map<any, infer V> ? V : never;

export type BatchUpdates = {
  'messages_reactions': AppMessagesManager['batchUpdateReactions'],
  'messages_views': AppMessagesManager['batchUpdateViews']
};

type PendingMessageDetails = {
  peerId: PeerId,
  tempId: number,
  threadId: number,
  storage: MessagesStorage,
  sequential?: boolean,
};

const processAfter = (cb: () => void) => {
  // setTimeout(cb, 0);
  cb();
};

// * a chat put to be handled without a dialog (scheduleHandleNewDialogs) is one to ask the server for
const isDialogToReload = (scheduled: {dialog?: Dialog}) => !!scheduled && 'dialog' in scheduled && !scheduled.dialog;

const passHistoryStorageProperties: Set<keyof HistoryStorage> = new Set([
  '_maxId',
  'count',
  'readMaxId',
  'readOutboxMaxId',
  'maxOutId',
  'replyMarkup',
  'key',
  'wasFetched'
]);

export type SuggestedPostPayload = {
  stars?: number,
  timestamp?: number,
  changeMid?: number,
  hasMedia?: boolean,
  monoforumThreadId?: PeerId
};

export type RichMessagePayload = {
  input: InputRichMessage.inputRichMessage,
  output: RichMessage
};

export type RichMessagePostingState = {
  mode: 'enabled' | 'premium' | 'disabled',
  available: boolean,
  allowed: boolean
};

type RichMessageChecklistEdit = {
  peerId: PeerId,
  mid: number,
  scheduled: boolean,
  base: RichMessage.richMessage,
  current: RichMessage.richMessage,
  revision: number,
  timer?: number,
  inFlight?: Promise<void>,
  flushPending?: boolean
};

// * a tick of a to-do list, with the completion it shows (none for an untick)
type TodoToggle = {
  taskId: number,
  action: 'complete' | 'uncomplete',
  completion?: TodoCompletion
};

export type MessageSendingParams = Partial<{
  peerId: PeerId,
  threadId: number,
  replyToMsgId: number,
  replyToStoryId: number,
  // * a quote of a rich message is its fragments (`rich`), `text` and `entities` what they read
  replyToQuote: {text: string, entities?: MessageEntity[], offset?: number, rich?: RichText[]},
  replyToPollOption: Uint8Array,
  replyToPeerId: PeerId,
  replyTo: InputReplyTo,
  replyToMonoforumPeerId: PeerId,
  scheduleDate: number,
  scheduleRepeatPeriod: number,
  silent: boolean,
  sendAsPeerId: number,
  updateStickersetOrder: boolean,
  savedReaction: Reaction[],
  invertMedia: boolean,
  effect: DocId,
  confirmedPaymentResult: ConfirmedPaymentResult,
  suggestedPost: SuggestedPostPayload,
  ephemeral: boolean,                // ! FOR INNER USE ONLY
  ephemeralReceiverId: UserId,       // ! FOR INNER USE ONLY
  forceOrdinary: boolean,             // ! FOR INNER USE ONLY
  /** layer 229: a chat's welcome message — an ephemeral template new members are sent. INNER USE ONLY */
  welcome: boolean
}>;

export type MessageForwardParams = MessageSendingParams & {
  fromPeerId: PeerId,
  mids: number[]
} & Partial<{
  withMyScore: true,
  dropAuthor: boolean,
  dropCaptions: boolean,
  /** layer 229: `mids` are ephemeral messages, forwarded by their ephemeral ids. INNER USE ONLY */
  fromEphemeral: boolean,
  allowDropRichAuthor: boolean,
  /** the second a forwarded video starts at for whoever gets it ("Share at 0:42") */
  videoTimestamp: number
}>;

export type RequestHistoryOptions = {
  peerId?: PeerId,
  offsetId?: number,
  offsetPeerId?: PeerId, // to get the offset message
  limit?: number,
  addOffset?: number,
  offsetDate?: number,
  threadId?: number,
  monoforumThreadId?: PeerId,
  // search
  nextRate?: number,
  folderId?: number,
  query?: string,
  inputFilter?: {
    _: MyInputMessagesFilter,
  },
  minDate?: number,
  maxDate?: number,
  savedReaction?: (Reaction.reactionCustomEmoji | Reaction.reactionEmoji)[],
  needRealOffsetIdOffset?: boolean,
  fromPeerId?: PeerId,
  isPublicHashtag?: boolean,
  isPublicPosts?: boolean,
  allowStars?: Long,
  isCacheableSearch?: boolean,
  hashtagType?: 'this' | 'my' | 'public',
  chatType?: 'all' | 'users' | 'groups' | 'channels',
  communityId?: ChatId,
  // * a page may leave out an album its edge cuts, which comes whole with the next page, rather than wait for a second
  // * request to fill it: for a reader that tells the end by `isEnd` only, not by a page shorter than asked for
  leaveOutEdgeAlbums?: boolean,
  previewOnly?: boolean,                  // ! FOR INNER USE ONLY
  recursion?: boolean,                  // ! FOR INNER USE ONLY
  // * a list of media of a supergroup made of a group runs on from the supergroup's part into the group's, and does not
  // * hold the supergroup's message 1, at which its history joins them. For a page of the group, the supergroup's oldest
  // * message in the list; for the supergroup's oldest page, the group's newest
  migrationJoinMid?: number,            // ! FOR INNER USE ONLY
  historyType?: HistoryType,            // ! FOR INNER USE ONLY
  searchType?: 'cached' | 'uncached'    // ! FOR INNER USE ONLY
};

export type GetEphemeralHistoryOptions = {
  peerId: PeerId,
  threadId?: number,
  limit?: number
};

type GetHistoryTypeOptions = {
  threadId?: number,
  monoforumPeerId?: number
};

export type SearchStorageFilterKey = string;

// * a local delete of a pending message: its chat is known, and a temporary id does not name one
type LocalUpdateDeleteMessages = Update.updateDeleteMessages & {peerId?: PeerId};

type GetUnreadMentionsOptions = {
  peerId: PeerId,
  threadId?: number,
  isReaction?: boolean,
  isPollVote?: boolean
};

type UploadThumbAndCoverArgs = {
  peer: InputPeer,
  blob: Blob,
  isCover: boolean
  onUploadPromise?: (promise: CancellablePromise<InputFile>) => void
};

type UploadVideoCoverArgs = {
  peer: InputPeer,
  file: InputFile
};

type ReadHistoryArgs = {
  peerId: PeerId,
  maxId?: number,
  threadId?: number,
  monoforumThreadId?: PeerId,
  force?: boolean
};

type MarkDialogUnreadArgs = {
  peerId: PeerId,
  read?: boolean,
  monoforumThreadId?: PeerId
};

type FlushHistoryArgs = {
  peerId: PeerId,
  justClear?: boolean,
  revoke?: boolean,
  threadOrSavedId?: number,
  monoforumThreadId?: PeerId,
  // Date-range delete bounds (unix seconds, inclusive). Honoured ONLY for the
  // user-peer branch (`messages.deleteHistory`); ignored elsewhere because
  // `channels.deleteHistory` and friends don't accept date params.
  minDate?: number,
  maxDate?: number
};

type DoFlushHistoryArgs = {
  peerId: PeerId,
  justClear?: boolean,
  revoke?: boolean,
  threadOrSavedId?: number,
  monoforumThreadId?: PeerId,
  participantPeerId?: PeerId,
  minDate?: number,
  maxDate?: number,
  recursion?: boolean
};

export type SendContactArgs = {
  peerId: PeerId,
  threadId?: number,
  replyToMsgId?: number,
  monoforumThreadId?: PeerId,
  contactPeerId: PeerId,
  confirmedPaymentResult?: ConfirmedPaymentResult
};

type GenerateTopicCreatedServiceMessageArgs = {
  peerId: PeerId,
  title: string
};

type CreateBotforumTopicArgs = {
  peerId: PeerId,
  title: string,
  tempId: number,
  randomId: string,
  message: ReturnType<AppMessagesManager['generateTopicCreatedServiceMessage']>,
  iconColor?: number
};

type GetPendingOrCreateBotforumTopicArgs = {
  peerId: PeerId,
  title?: string
};

type SendFileArgs = MessageSendingParams & SendFileDetails & Partial<{
  isRoundMessage: boolean,
  isVoiceMessage: boolean,
  isGroupedItem: boolean,
  isMedia: boolean,

  groupId: string,
  caption: string,
  entities: MessageEntity[],
  background: boolean,
  clearDraft: boolean,
  noSound: boolean,

  waveform: Uint8Array,

  stars: number,
  groupedMessage: Message.message,
  // * the id a paid album's file keeps its media under until it is sent: the album's ids follow each other
  mediaTempId: number,

  // ! only for internal use
  processAfter?: typeof processAfter
}>;

type SendingAttachType = 'document' | 'audio' | 'video' | 'voice' | 'photo';

type MakeDocumentAndMetaForSendingFileArgs = Pick<SendFileArgs,
  | 'file'
  | 'strippedBytes'
  | 'entities'
  | 'isVoiceMessage'
  | 'width'
  | 'height'
  | 'objectURL'
  | 'objectURLBlob'
  | 'waveform'
  | 'duration'
  | 'isMedia'
  | 'isRoundMessage'
  | 'noSound'
  | 'thumb'
  | 'isAnimated'
  | 'audioTitle'
  | 'audioPerformer'
> & {
  mediaTempId: number;
  isDocument: boolean;
  // a file whatever it holds: no audio branch either (a rich message's file block)
  forceFile?: boolean;
};

type EditMessageMediaArgs = {
  message: Message.message;
  text: string;
  sendFileDetails: SendFileDetails;
  options?: Partial<{
    newMedia: InputMedia;
    scheduleDate: number;
    entities: MessageEntity[];
    isMedia: boolean;
  }> & Partial<Pick<Parameters<AppMessagesManager['sendText']>[0], 'webPage' | 'webPageOptions' | 'noWebPage' | 'invertMedia'>>
};

type MakeMediaUploadDeferredArgs = Pick<SendFileDetails, 'file'>;

type SyncSentAndUploadPromisesArgs = {
  sentDeferred: CancellablePromise<any>;
  uploadFileDeferred: CancellablePromise<any>;
  file: File | Blob;
};

type UploadMediaFileArgs =
  Pick<SendFileDetails, 'thumb' | 'spoiler'>
  &
  Pick<ReturnType<AppMessagesManager['makeDocumentAndMetaForSendingFile']>, 'fileType' | 'apiFileName' | 'attachType' | 'attributes' | 'actionName'>
  &
  {
    peerId: PeerId;
    uploadingFileName: string;
    file: File | Blob;

    onUploadDeferred?: (deferred: CancellablePromise<any>) => void;
    onThumbnailUploadDeferred?: (deferred: CancellablePromise<any>) => void;
  };

type InvokeEditMessageMediaArgs = {
  message: Message.message;
  inputMedia: InputMedia;
  entities?: MessageEntity[];
  scheduleDate?: number;
  invertMedia?: boolean;
};

type MessageContext = {searchStorages?: Set<HistoryStorage>};

type DeletedMessageCounts = {
  count: number,
  unread: number,
  unreadMentions: number,
  unreadReactions: number
};

type EphemeralSendContext = {
  drop: true
} | {
  drop: false,
  // absent for a welcome message: it goes to whoever joins next
  receiverId: UserId,
  replyTo?: InputReplyTo.inputReplyToEphemeralMessage,
  welcome?: true
};

type SendEphemeralMessageArgs = Omit<EphemeralSendMessage, 'peer' | 'receiver_id' | 'random_id'> & {
  peerId: PeerId,
  receiverId: UserId,
  randomId?: Long
};

type PendingEphemeralRetry = {
  expiresAt: number,
  action: {
    type: 'message',
    params: SendEphemeralMessageArgs & {randomId: Long}
  } | {
    type: 'file',
    options: SendFileArgs
  }
};

export class AppMessagesManager extends AppManager {
  private messagesStorageByPeerId: {[peerId: string]: MessagesStorage};
  private groupedMessagesStorage: {[groupId: string]: MessagesStorage}; // will be used for albums
  private scheduledMessagesStorage: {[peerId: PeerId]: MessagesStorage};
  /** the scheduled storages the server's whole list came into: one a send filled first holds only that message */
  private scheduledMessagesLoaded = new WeakSet<MessagesStorage>();
  private welcomeMessagesStorage: {[peerId: PeerId]: MessagesStorage};
  private welcomeMessagesHashes: Map<PeerId, Long>;
  private logsMessagesStorage: {[peerId: PeerId]: MessagesStorage}; // messages extracted from admin logs

  private historiesStorage: {
    [peerId: PeerId]: HistoryStorage
  };
  private threadsStorage: {
    [peerId: PeerId]: {
      [threadId: string]: HistoryStorage
    }
  };
  private searchesStorage: {
    [peerId: PeerId]: {
      [threadId: string]: {
        [inputFilter in SearchStorageFilterKey]?: HistoryStorage
      }
    }
  } & {[key: HistoryStorageKey]: HistoryStorage};
  private pinnedMessages: {[key: string]: PinnedStorage};
  private references: {[key: string]: MessageContext};

  private threadsServiceMessagesIdsStorage: {[peerId_threadId: string]: number};
  private threadsToReplies: {
    [peerId_threadId: string]: string;
  };

  private pendingByRandomId: {
    [randomId: string]: PendingMessageDetails
  } = {};
  // * by the chat as well: a channel's mid is its bare id, the same in every channel
  private pendingByMessageId: {[fullMid: FullMid]: Long} = {};
  private pendingAfterMsgs: {[peerId: PeerId]: PendingAfterMsg} = {};
  public pendingTopMsgs: {[peerId in PeerId | `${PeerId}_${number}`]: number} = {};
  private fillConversationsPromises: {[folderId: string]: Promise<void>} = {};
  // * by the chat too, not by the temporary id alone: two empty chats both start at 0.0001
  private tempFinalizeCallbacks: {
    [fullMid: FullMid]: {
      [callbackName: string]: Partial<{
        deferred: CancellablePromise<void>,
        callback: (message: MyMessage) => Promise<any>
      }>
    }
  } = {};

  private pendingNewBotforumTopics: Record<PeerId, {
    newId?: number;
    tempId: number;
    beforeMessageSendCallbacks: Array<() => void>;
    // * the messages sent to the topic while it is being made: sent once it is, failed if it cannot be
    queuedMessages: Message.message[];
  }> = {};
  // * a topic that could not be made, by its chat and temporary id (temporary ids are a chat's own): a send still
  // * preparing took it as its reply then
  private failedBotforumTopics: Map<FullMid, ApiError> = new Map();

  public sendSmthLazyLoadQueue = new LazyLoadQueueBase(10);
  private conversationPreviewLoadQueue = new LazyLoadQueueBase(4);
  private conversationPreviewPromises = new Map<
    PeerId,
    Promise<ConversationPreview>
  >();

  private needSingleMessages: Map<PeerId, Map<number, CancellablePromise<Message.message | Message.messageService>>> = new Map();
  private inFlightSingleMessages: Map<PeerId, Set<Map<number, CancellablePromise<Message.message | Message.messageService>>>> = new Map();
  private fetchSingleMessagesPromise: Promise<void>;
  private extendedMedia: Map<PeerId, Map<number, CancellablePromise<void>>> = new Map();
  private richMessages: Map<string, Promise<RichMessage | undefined>> = new Map();
  private richMessageRefreshes: Map<string, Promise<RichMessage | undefined>> = new Map();
  private channelAvailableMinIds: Map<PeerId, number> = new Map();
  private channelAvailableMinIdsGeneration = 0;
  private channelAvailableMinIdGenerations: Map<PeerId, number> = new Map();
  private channelAvailableMinIdRequestGenerations: Map<PeerId, number> = new Map();
  private channelAvailableMinIdsEpoch = 0;
  private richMessageChecklistEdits: Map<string, RichMessageChecklistEdit> = new Map();
  // * by `${peerId}:${mid}` of a to-do list with ticks not answered yet: the completion the server has of each
  // * task they touch (none if not completed), which a refused tick goes back to
  private todoChecklistBases: Map<string, Map<number, TodoCompletion>> = new Map();

  private deletedMessages: Set<string> = new Set();
  private missingMessages: Set<string> = new Set();

  private maxSeenId = 0;

  public migratedFromTo: {[peerId: PeerId]: PeerId} = {};
  public migratedToFrom: {[peerId: PeerId]: PeerId} = {};

  private newDialogsHandlePromise: Promise<any>;
  public newDialogsToHandle: Map<PeerId, {dialog?: Dialog, topics?: Map<number, ForumTopic>, saved?: Map<number, SavedDialog>}> = new Map();
  public newUpdatesAfterReloadToHandle: {[key: string]: Set<Update>} = {};

  private notificationsHandlePromise: number;
  private notificationsSyncPromise: Promise<void>;
  private notificationsToHandle: {[key: string]: {
    fwdCount: number,
    fromId: PeerId,
    topMessage?: MyMessage,
    /** queued while the first difference after the app start was being applied */
    isInitialSync?: boolean
  }} = {};

  private reloadConversationsPromise: Promise<void>;
  private reloadConversationsPeers: Map<PeerId, {inputDialogPeer: InputDialogPeer, promise: CancellablePromise<Dialog>, sentRequest?: boolean}> = new Map();

  private groupedTempId = 0;
  private mediaTempId = 0;
  private mediaTempMap: {[tempId: number]: number} = {};

  private typings: {[key: string]: {action: SendMessageAction, timeout?: number}} = {};
  private uploadActionsSentAt: Map<string, number> = new Map();

  private middleware: ReturnType<typeof getMiddleware>;

  private unreadMentions: {[key: string]: SlicedArray<number>} = {};
  private goToNextMentionPromises: {[key: string]: Promise<number>} = {};

  private batchUpdates: {
    [k in keyof BatchUpdates]?: {
      callback: BatchUpdates[k],
      batch: ArgumentTypes<BatchUpdates[k]>[0]
    }
  } = {};
  private batchUpdatesDebounced: () => Promise<void>;

  private uploadFilePromises: {[fileName: string]: CancellablePromise<any>};
  // a file send waiting its turn in `sendSmthLazyLoadQueue`, by `uploadingFileName`: its upload has not begun, so a
  // cancel of the upload has only this to call off
  private queuedFileSends: Map<string, () => void> = new Map();
  // a rich message's media between its preparation and the end of its upload, by `uploadingFileName`
  private preparedRichMessageMedia: Map<string, {
    metadata: ReturnType<AppMessagesManager['makeDocumentAndMetaForSendingFile']>,
    deferred: CancellablePromise<void>
  }> = new Map();

  private tempMids: {[peerId: PeerId]: number} = {};

  private historyMaxIdSubscribed: Map<HistoryStorageKey, number> = new Map();

  private factCheckBatcher: Batcher<PeerId, number, FactCheck>;
  // * `${peerId}_${mid}` of every message whose delivery has been reported, so that it is reported once
  private reportedDeliveries: Set<string> = new Set();
  // * the messages of each chat waiting for their report, and the chats whose report is on its way: a chat
  // * sends one at a time, and one that hangs holds up no other (tdesktop's `_pendingDeliveryReport`,
  // * `_deliveryReportSent`)
  private pendingDeliveryReports: Map<PeerId, Set<number>> = new Map();
  private deliveryReportsSending: Set<PeerId> = new Set();
  private deliveryReportsTimeout: number;
  private checklistBatcher: Batcher<string, TodoToggle, void>;

  private waitingTranscriptions: Map<string, CancellablePromise<MessagesTranscribedAudio>>;
  // * the finished transcription of a voice or round message by `${peerId}_${mid}`, which is what is
  // * rated (desktop's `Transcribes::_ids`), and the ones rated already, never asked about again
  private transcriptionIds: Map<string, MessagesTranscribedAudio['transcription_id']>;
  private ratedTranscriptionIds: Set<string> = new Set();
  private paidMessagesQueue = new PaidMessagesQueue;

  public repayRequestHandler: RepayRequestHandler;

  private streamedMessageDrafts = new StreamedMessageDrafts();
  private streamedMessageStoppableScopes = new Set<string>();
  private streamedMessageDraftTtl = STREAMED_MESSAGE_DRAFT_TTL;
  private streamedMessageDraftTimeout: number;

  private gramTransferDrafts = new GramTransferDrafts();

  private pendingEditingMessages: Map<FullMid, {
    canceled?: boolean;
    mediaTempId: number;
    originalMessage: Message.message;
  }> = new Map();

  private ephemeralMidsByPeerId: Map<PeerId, Map<number, number>>;
  private anchoredEphemerals: Map<PeerId, Map<number, AnchoredEphemeral>>;
  private ephemeralOrderByPeerId: Map<PeerId, Map<number, number>>;
  private ephemeralOrder: number;
  private pendingEphemeralMessages: Map<string, {
    message: EphemeralMessage,
    deadline: number
  }>;
  private pendingEphemeralMessagesTimeout: number;
  private ephemeralCallbackTopicHints: Map<PeerId, Map<UserId, number>>;
  private pendingEphemeralRetries: Map<number, PendingEphemeralRetry>;
  private ephemeralRetryId: number;

  constructor() {
    super();
    this.name = 'MESSAGES';
    this.logTypes = LogTypes.Error | LogTypes.Debug | LogTypes.Log | LogTypes.Warn;
  }

  protected after() {
    this.clear(true);

    this.rootScope.addEventListener('app_config', this.setStreamedMessageDraftTtl);
    Promise.resolve(this.apiManager.getAppConfig()).then(this.setStreamedMessageDraftTtl, noop);

    this.repayRequestHandler = new RepayRequestHandler({
      rootScope: this.rootScope,
      apiUpdatesManager: this.apiUpdatesManager
    });

    this.apiUpdatesManager.addMultipleEventsListeners({
      updateMessageID: this.onUpdateMessageId,

      updateNewDiscussionMessage: this.onUpdateNewMessage,
      updateNewMessage: this.onUpdateNewMessage,
      updateNewChannelMessage: this.onUpdateNewMessage,

      updateDialogUnreadMark: this.onUpdateDialogUnreadMark,

      updateEditMessage: this.onUpdateEditMessage,
      updateEditChannelMessage: this.onUpdateEditMessage,

      updateMessageReactions: this.onUpdateMessageReactions,

      updateReadChannelDiscussionInbox: this.onUpdateReadHistory,
      updateReadChannelDiscussionOutbox: this.onUpdateReadHistory,
      updateReadHistoryInbox: this.onUpdateReadHistory,
      updateReadHistoryOutbox: this.onUpdateReadHistory,
      updateReadChannelInbox: this.onUpdateReadHistory,
      updateReadChannelOutbox: this.onUpdateReadHistory,
      updateReadMonoForumInbox: this.onUpdateReadHistory,
      updateReadMonoForumOutbox: this.onUpdateReadHistory,

      updateChannelReadMessagesContents: this.onUpdateReadMessagesContents,
      updateReadMessagesContents: this.onUpdateReadMessagesContents,

      updateChannelAvailableMessages: this.onUpdateChannelAvailableMessages,

      updateDeleteMessages: this.onUpdateDeleteMessages,
      updateDeleteChannelMessages: this.onUpdateDeleteMessages,

      updateNewEphemeralMessage: this.onUpdateNewEphemeralMessage,
      updateEditEphemeralMessage: this.onUpdateEditEphemeralMessage,
      updateDeleteEphemeralMessages: this.onUpdateDeleteEphemeralMessages,

      updateChannel: this.onUpdateChannel,

      updateChannelReload: this.onUpdateChannelReload,

      updateChannelMessageViews: this.onUpdateChannelMessageViews,

      updateServiceNotification: this.onUpdateServiceNotification,

      updatePinnedMessages: this.onUpdatePinnedMessages,
      updatePinnedChannelMessages: this.onUpdatePinnedMessages,

      updateNotifySettings: this.onUpdateNotifySettings,

      updateNewScheduledMessage: this.onUpdateNewScheduledMessage,

      updateDeleteScheduledMessages: this.onUpdateDeleteScheduledMessages,

      updateMessageExtendedMedia: this.onUpdateMessageExtendedMedia,

      updateMessageWidgetData: this.onUpdateMessageWidgetData,

      updateEditForumTopic: this.onUpdateEditForumTopic,

      updateTranscribedAudio: this.onUpdateTranscribedAudio
    });

    ctx.setInterval(this.pruneEphemeralMessages, EPHEMERAL_MESSAGE_PRUNE_INTERVAL);

    // ! Invalidate notify settings, can optimize though
    this.rootScope.addEventListener('notify_peer_type_settings', ({key, settings}) => {
      const dialogs = this.dialogsStorage.getFolderDialogs(0).concat(this.dialogsStorage.getFolderDialogs(1)) as Dialog[];
      let filterFunc: (dialog: typeof dialogs[0]) => boolean;
      if(key === 'notifyUsers') filterFunc = (dialog) => dialog.peerId.isUser();
      else if(key === 'notifyBroadcasts') filterFunc = (dialog) => this.appPeersManager.isBroadcast(dialog.peerId);
      else filterFunc = (dialog) => this.appPeersManager.isAnyGroup(dialog.peerId);

      dialogs
      .filter(filterFunc)
      .forEach((dialog) => {
        this.rootScope.dispatchEvent('dialog_notify_settings', dialog);
      });
    });

    this.rootScope.addEventListener('webpage_updated', ({id, msgs}) => {
      msgs.forEach(({peerId, mid, isScheduled}) => {
        const storage = isScheduled ? this.getScheduledMessagesStorage(peerId) : this.getHistoryMessagesStorage(peerId);
        const message = this.getMessageFromStorage(storage, mid) as Message.message;
        if(!message) {
          return;
        }

        this.modifyMessage(message, (message) => {
          message.media = {
            _: 'messageMediaWebPage',
            pFlags: {},
            ...(message.media as MessageMedia.messageMediaWebPage || {}),
            webpage: this.appWebPagesManager.getCachedWebPage(id)
          };
        }, storage);

        this.dispatchMessageEditEvent(message, storage.key);
      });
    });

    this.rootScope.addEventListener('draft_updated', ({peerId, threadId, monoforumThreadId, draft}) => {
      if(monoforumThreadId) {
        const dialog = this.monoforumDialogsStorage.getDialogByParent(peerId, monoforumThreadId);

        if(!dialog) return;

        dialog.draft = draft;
        this.monoforumDialogsStorage.updateDialogIndex(dialog);

        this.rootScope.dispatchEvent('monoforum_draft_update', {dialog});

        return;
      }

      const dialog = this.dialogsStorage.getAnyDialog(peerId, threadId) as Dialog | ForumTopic;
      if(dialog) {
        dialog.draft = draft;

        let drop = false;
        if(!draft && !getServerMessageId(dialog.top_message)) {
          this.dialogsStorage.dropDialog(peerId);
          drop = true;
        } else {
          this.dialogsStorage.generateIndexForDialog(dialog);
          this.dialogsStorage.pushDialog({dialog});
        }

        this.rootScope.dispatchEvent('dialog_draft', {
          peerId,
          dialog,
          drop,
          draft
        });
      } else if(threadId) {
        const chat = this.appChatsManager.getChat(peerId.toChatId());
        if(!chat) {
          this.reloadConversation(peerId);
        } else if((chat as Chat.channel).pFlags.forum) {
          this.dialogsStorage.getForumTopicById(peerId, threadId);
        }
      } else {
        this.reloadConversation(peerId);
      }
    });

    this.rootScope.addEventListener('poll_update', ({poll}) => {
      const set = this.appPollsManager.pollToMessages[poll.id];
      if(!set) {
        return;
      }

      for(const key of set) {
        const {message, isScheduled} = this.appPollsManager.getPollMessageByKey(key);
        if(message) {
          this.onMessageModification(
            message,
            isScheduled ? this.getScheduledMessagesStorage(message.peerId) : undefined
          );
          if(!isScheduled) this.setDialogToStateIfMessageIsTop(message);
        }
      }
    });

    // * clear forum cache
    this.rootScope.addEventListener('chat_toggle_forum', ({chatId, enabled}) => {
      const peerId = chatId.toPeerId(true);
      if(!enabled) {
        delete this.threadsStorage[peerId];

        for(const key in this.pinnedMessages) {
          if(+key === peerId && key.startsWith(peerId + '_')) {
            delete this.pinnedMessages[key];
          }
        }
      }
    });

    this.rootScope.addEventListener('dialog_drop', (dialog) => {
      if(isDialog(dialog)) {
        this.flushStoragesByPeerId(dialog.peerId);
      }
    });

    this.batchUpdatesDebounced = debounce(() => {
      for(const event in this.batchUpdates) {
        const details = this.batchUpdates[event as keyof BatchUpdates];
        delete this.batchUpdates[event as keyof BatchUpdates];

        // @ts-ignore
        const result = details.callback(details.batch);
        if(result && (!(result instanceof Array) || result.length)) {
          this.rootScope.dispatchEvent(event as keyof BatchUpdates, result as any);
        }
      }
    }, 33, false, true);

    this.factCheckBatcher = new Batcher({
      processBatch: this.processFactCheckBatch
    });

    this.checklistBatcher = this.createChecklistBatcher();

    return this.appStateManager.getState().then((state) => {
      if(state.maxSeenMsgId) {
        this.maxSeenId = state.maxSeenMsgId;
      }
    });
  }

  public clear = (init?: boolean) => {
    this.clearStreamedMessageDrafts(init);
    this.gramTransferDrafts.clear();

    if(this.middleware) {
      this.middleware.clean();
      this.waitingTranscriptions.forEach((promise) => promise.reject());
    } else {
      this.middleware = getMiddleware();
      this.uploadFilePromises = {};
    }

    this.fillConversationsPromises = {};
    this.messagesStorageByPeerId = {};
    this.groupedMessagesStorage = {};
    this.scheduledMessagesStorage = {};
    this.welcomeMessagesStorage = {};
    this.welcomeMessagesHashes = new Map();
    this.logsMessagesStorage = {};
    this.historiesStorage = {};
    this.threadsStorage = {};
    this.searchesStorage = {};
    this.pinnedMessages = {};
    this.threadsServiceMessagesIdsStorage = {};
    this.threadsToReplies = {};
    this.references = {};
    this.waitingTranscriptions = new Map();
    this.transcriptionIds = new Map();
    this.pendingNewBotforumTopics = {};
    this.failedBotforumTopics = new Map();
    this.pendingEditingMessages = new Map();
    this.ephemeralMidsByPeerId = new Map();
    this.anchoredEphemerals = new Map();
    this.ephemeralOrderByPeerId = new Map();
    this.ephemeralOrder = 0;
    this.pendingEphemeralMessages = new Map();
    this.ephemeralCallbackTopicHints = new Map();
    this.pendingEphemeralRetries = new Map();
    this.ephemeralRetryId = 0;
    if(this.pendingEphemeralMessagesTimeout) {
      ctx.clearTimeout(this.pendingEphemeralMessagesTimeout);
      this.pendingEphemeralMessagesTimeout = undefined;
    }
    this.richMessages.clear();
    this.richMessageRefreshes.clear();
    this.reportedDeliveries.clear();
    this.pendingDeliveryReports.clear();
    this.channelAvailableMinIds.clear();
    this.channelAvailableMinIdGenerations.clear();
    this.channelAvailableMinIdRequestGenerations.clear();
    ++this.channelAvailableMinIdsEpoch;
    ++this.channelAvailableMinIdsGeneration;
    this.missingMessages.clear();
    this.clearSingleMessageRequests();
    this.richMessageChecklistEdits.forEach((state) => {
      if(state.timer) clearTimeout(state.timer);
    });
    this.richMessageChecklistEdits.clear();
    this.todoChecklistBases.clear();

    if(!init) {
      this.appProfileManager.clearBotCommands();
    }

    this.dialogsStorage && this.dialogsStorage.clear(init);
    this.filtersStorage && this.filtersStorage.clear(init);
  };

  public getInputEntities(entities: MessageEntity[]) {
    const sendEntities = copy(entities);
    forEachReverse(sendEntities, (entity, idx, arr) => {
      if(LOCAL_ENTITIES.has(entity._)) {
        arr.splice(idx, 1);
      } else if(entity._ === 'messageEntityMentionName') {
        (entity as any as MessageEntity.inputMessageEntityMentionName)._ = 'inputMessageEntityMentionName';
        (entity as any as MessageEntity.inputMessageEntityMentionName).user_id = this.appUsersManager.getUserInput(entity.user_id);
      }
    });

    if(!sendEntities.length) {
      return;
    }

    return sendEntities;
  }

  public isEphemeralMessage(message: any): message is MyEphemeralMessage {
    return isEphemeralMessage(message);
  }

  /**
   * An ephemeral message the server delivered, which lives by its ephemeral id and apart from the
   * global storage. The placeholder of our own ephemeral media send is not one yet: until its echo
   * replaces it, it is a pending message like any other, stored and deleted as one.
   */
  private isDeliveredEphemeralMessage(message: MyMessage) {
    return this.isEphemeralMessage(message) && !message.pFlags.is_outgoing;
  }

  public isAnchoredEphemeralMessage(message: any) {
    return isAnchoredEphemeralMessage(message);
  }

  public dispatchMessageEditEvent(message: MyMessage, storageKey = message.storageKey) {
    if(this.isEphemeralMessage(message)) {
      this.rootScope.dispatchEvent('ephemeral_history_edit', {
        storageKey,
        peerId: message.peerId,
        mid: message.mid,
        message
      });
      return;
    }

    this.rootScope.dispatchEvent('message_edit', {
      storageKey,
      peerId: message.peerId,
      mid: message.mid,
      message
    });
  }

  public getEphemeralMessage(peerId: PeerId, ephemeralId: number) {
    const mids = this.ephemeralMidsByPeerId.get(peerId);
    const mid = mids?.get(ephemeralId);
    if(mid === undefined) {
      return;
    }

    const message = this.getMessageByPeer(peerId, mid);
    if(this.isEphemeralMessage(message)) {
      return message;
    }

    mids.delete(ephemeralId);
    const order = this.ephemeralOrderByPeerId.get(peerId);
    order?.delete(ephemeralId);
    if(order && !order.size) {
      this.ephemeralOrderByPeerId.delete(peerId);
    }
    if(!mids.size) {
      this.ephemeralMidsByPeerId.delete(peerId);
    }
  }

  public getEphemeralHistory({peerId, threadId, limit}: GetEphemeralHistoryOptions) {
    const midsById = this.ephemeralMidsByPeerId.get(peerId);
    if(!midsById) {
      return [];
    }

    const isForum = this.appPeersManager.isForum(peerId);
    const isBotforum = this.appPeersManager.isBotforum(peerId);
    const mids: number[] = [];
    for(const mid of midsById.values()) {
      const message = this.getMessageByPeer(peerId, mid);
      if(
        !this.isEphemeralMessage(message) ||
        (
          threadId !== undefined &&
          getMessageThreadId(message, {isForum, isBotforum}) !== threadId
        )
      ) {
        continue;
      }

      mids.push(mid);
    }

    const order = this.ephemeralOrderByPeerId.get(peerId);
    mids.sort((a, b) => {
      const aMessage = this.getMessageByPeer(peerId, a) as MyEphemeralMessage;
      const bMessage = this.getMessageByPeer(peerId, b) as MyEphemeralMessage;
      return bMessage.date - aMessage.date ||
        (order?.get(bMessage.ephemeral_id) || 0) - (order?.get(aMessage.ephemeral_id) || 0);
    });

    return limit === undefined ? mids : mids.slice(0, Math.max(0, limit));
  }

  private getEphemeralSendReceiverId(message: Message.message) {
    const receiverId = message.pFlags.out ?
      message.ephemeral_receiver_id :
      canReplyToEphemeralMessage(message) ? message.fromId.toUserId() : undefined;

    return receiverId && this.appUsersManager.getUser(receiverId)?._ === 'user' ?
      receiverId :
      undefined;
  }

  private resolveEphemeralCommand(peerId: PeerId, text: string) {
    if(!this.appPeersManager.isAnyGroup(peerId)) {
      return {state: 'none'} as const;
    }

    const fullChat = this.appProfileManager.getCachedFullChat(peerId.toChatId());
    const candidates: EphemeralCommandCandidate[] = [];
    const addCandidate = (botId: UserId, commands: BotCommand[]) => {
      if(!botId || !commands?.length) {
        return;
      }

      const bot = this.appUsersManager.getUser(botId);
      candidates.push({
        botId,
        commands,
        username: bot?._ === 'user' ?
          this.appPeersManager.getPeerUsername(botId.toPeerId(false)) :
          undefined,
        available: bot?._ === 'user'
      });
    };

    const botInfos = fullChat && 'bot_info' in fullChat ? fullChat.bot_info : undefined;
    for(const botInfo of botInfos || []) {
      addCandidate(+botInfo.user_id as UserId, botInfo.commands);
    }

    const commandsByBot = this.appProfileManager.getCachedBotCommands(peerId);
    for(const id in commandsByBot || {}) {
      addCandidate(+id as UserId, commandsByBot[id]);
    }

    return resolveEphemeralCommand(text, candidates);
  }

  private getEphemeralSendContext(
    peerId: PeerId,
    text: string,
    replyToMsgId?: number,
    replyTo?: InputReplyTo,
    ephemeral?: boolean,
    ephemeralReceiverId?: UserId,
    welcome?: boolean
  ): EphemeralSendContext {
    // a welcome message is sent to nobody yet: no receiver, no reply, only the chat
    if(welcome) {
      return {drop: false, receiverId: undefined, welcome: true};
    }

    const hasEphemeralReply = replyTo?._ === 'inputReplyToEphemeralMessage' ||
      (
        !!replyToMsgId &&
        (
          this.isEphemeralMessageId(replyToMsgId) ||
          this.isEphemeralMessage(this.getMessageByPeer(peerId, replyToMsgId))
        )
      );
    // ephemeral messages live in groups and in private chats with bots (desktop's
    // `SupportsEphemeral`). In a bot chat only a reply to the bot's ephemeral message reaches it —
    // a bare ephemeral command is accepted by the server yet never delivered to the bot, which is
    // why `resolveEphemeralCommand` stays with groups
    const isBotChat = peerId.isUser() && this.appUsersManager.isBot(peerId.toUserId());
    if(!this.appPeersManager.isAnyGroup(peerId) && !isBotChat) {
      return ephemeral || hasEphemeralReply ?
        this.blockEphemeralSend(peerId, 'unavailable') :
        undefined;
    }

    let replyMessage: Message;
    if(replyToMsgId) {
      replyMessage = this.getMessageByPeer(peerId, replyToMsgId);
    } else if(replyTo?._ === 'inputReplyToEphemeralMessage') {
      replyMessage = this.getEphemeralMessage(peerId, replyTo.id);
    }

    if(hasEphemeralReply && !replyMessage) {
      return this.blockEphemeralSend(peerId, 'unavailable');
    }

    if(replyMessage) {
      if(this.isEphemeralMessage(replyMessage)) {
        if(replyMessage.pFlags.out) {
          return this.blockEphemeralSend(peerId, 'unavailable');
        }

        const receiverId = this.getEphemeralSendReceiverId(replyMessage);
        if(receiverId) {
          return {
            drop: false,
            receiverId,
            replyTo: {
              _: 'inputReplyToEphemeralMessage',
              id: replyMessage.ephemeral_id
            }
          };
        }

        return this.blockEphemeralSend(peerId, 'unavailable');
      }
    }

    if(ephemeralReceiverId) {
      return this.appUsersManager.getUser(ephemeralReceiverId)?._ === 'user' ?
        {drop: false, receiverId: ephemeralReceiverId} :
        this.blockEphemeralSend(peerId, 'unavailable');
    }

    const commandResolution = this.resolveEphemeralCommand(peerId, text);
    if(commandResolution.state === 'resolved') {
      return {drop: false, receiverId: commandResolution.receiverId};
    }

    if(commandResolution.state !== 'none') {
      return this.blockEphemeralSend(peerId, commandResolution.state);
    }

    if(ephemeral) {
      return this.blockEphemeralSend(peerId, 'unavailable');
    }
  }

  private blockEphemeralSend(peerId: PeerId, reason: 'ambiguous' | 'unavailable'): EphemeralSendContext {
    this.rootScope.dispatchEvent('ephemeral_send_blocked', {peerId, reason});
    return {drop: true};
  }

  public sendEphemeralMessage({
    peerId,
    receiverId,
    randomId = randomLong(),
    ...params
  }: SendEphemeralMessageArgs) {
    // a welcome template goes to nobody and answers nothing (receiver_id = inputUserEmpty and no
    // reply, as desktop sends it): a reply the composer still holds must not ride along
    if(params.welcome) {
      delete params.reply_to;
    }

    return this.invokeEphemeralMessageSend({
      ...params,
      peerId,
      receiverId,
      randomId
    });
  }

  private invokeEphemeralMessageSend(
    params: SendEphemeralMessageArgs & {randomId: Long},
    retryId?: number
  ) {
    const {peerId, receiverId, randomId, ...apiParams} = params;
    return this.invokeWithRichMessageReferenceRetry(apiParams.rich_message, () => this.apiManager.invokeApi('ephemeral.sendMessage', {
      ...apiParams,
      peer: this.appPeersManager.getInputPeerById(peerId),
      receiver_id: receiverId ? this.appUsersManager.getUserInput(receiverId) : {_: 'inputUserEmpty'},
      random_id: randomId
    })).then((updates) => {
      if(retryId !== undefined) {
        this.pendingEphemeralRetries.delete(retryId);
      }

      this.apiUpdatesManager.processUpdateMessage(updates);
      return updates;
    }).catch((error) => {
      this.registerEphemeralRetry(peerId, {
        type: 'message',
        params
      }, retryId);
      throw error;
    });
  }

  public retryEphemeralMessage(retryId: number) {
    const retry = this.pendingEphemeralRetries.get(retryId);
    if(!retry || retry.expiresAt <= Date.now()) {
      this.pendingEphemeralRetries.delete(retryId);
      return Promise.reject(makeError('MESSAGE_ID_INVALID'));
    }

    const {action} = retry;
    if(action.type === 'message') {
      return this.invokeEphemeralMessageSend(action.params, retryId);
    }

    this.pendingEphemeralRetries.delete(retryId);
    return this.sendFile(action.options).then(noop);
  }

  private registerEphemeralRetry(
    peerId: PeerId,
    action: PendingEphemeralRetry['action'],
    retryId = ++this.ephemeralRetryId
  ) {
    this.pruneEphemeralRetries();
    this.pendingEphemeralRetries.delete(retryId);
    this.pendingEphemeralRetries.set(retryId, {
      expiresAt: Date.now() + EPHEMERAL_RETRY_KEEP_DURATION,
      action
    });
    if(this.pendingEphemeralRetries.size > EPHEMERAL_RETRY_MAX_COUNT) {
      this.pendingEphemeralRetries.delete(this.pendingEphemeralRetries.keys().next().value);
    }

    this.rootScope.dispatchEvent('ephemeral_send_error', {peerId, retryId});
  }

  private pruneEphemeralRetries() {
    const now = Date.now();
    for(const [retryId, retry] of this.pendingEphemeralRetries) {
      if(retry.expiresAt <= now) {
        this.pendingEphemeralRetries.delete(retryId);
      }
    }
  }

  public deleteEphemeralMessage(peerId: PeerId, mid: number) {
    const message = this.getMessageByPeer(peerId, mid);
    // the placeholder of an ephemeral media send still uploading: deleting it calls the send off
    if((message as Message.message)?.pFlags?.is_outgoing) {
      this.cancelUploadingEphemeralSend(message as Message.message);
      return Promise.resolve();
    }

    // an anchored one is an ordinary message wearing ephemeral content — deleting it gives the
    // original back rather than removing a bubble (desktop's `EphemeralMessages::deleteMessage`)
    if(!this.isEphemeralMessage(message) && !isAnchoredEphemeralMessage(message)) {
      return Promise.resolve();
    }

    const receiverId = message.ephemeral_receiver_id;
    const ephemeralId = message.ephemeral_id;
    this.removeEphemeralMessages(peerId, [ephemeralId]);
    if(!receiverId || this.appUsersManager.getUser(receiverId)?._ !== 'user') {
      return Promise.resolve();
    }

    return this.apiManager.invokeApi('ephemeral.deleteMessage', {
      peer: this.appPeersManager.getInputPeerById(peerId),
      receiver_id: this.appUsersManager.getUserInput(receiverId),
      id: ephemeralId
    }).catch(noop).then(noop);
  }

  public reportEphemeralMessage(peerId: PeerId, mid: number, option: Uint8Array, message = '') {
    const ephemeralMessage = this.getMessageByPeer(peerId, mid);
    if(
      (!this.isEphemeralMessage(ephemeralMessage) && !isAnchoredEphemeralMessage(ephemeralMessage)) ||
      ephemeralMessage.pFlags.out
    ) {
      return Promise.reject({type: 'MESSAGE_ID_INVALID'} as ApiError);
    }

    return this.apiManager.invokeApi('ephemeral.reportMessage', {
      peer: this.appPeersManager.getInputPeerById(peerId),
      id: ephemeralMessage.ephemeral_id,
      option,
      message
    });
  }

  public getEphemeralCallbackAnswer(peerId: PeerId, mid: number, data?: Uint8Array) {
    const message = this.getMessageByPeer(peerId, mid);
    // an anchored one carries the bot's keyboard too, and its buttons answer by ephemeral id
    // (desktop's `lookupId` covers both kinds the same way)
    if(!this.isEphemeralMessage(message) && !isAnchoredEphemeralMessage(message)) {
      const answer: MessagesBotCallbackAnswer = {
        _: 'messages.botCallbackAnswer',
        pFlags: {},
        cache_time: 0
      };
      return Promise.resolve(answer);
    }

    const receiverId = this.getEphemeralSendReceiverId(message);
    const isForum = this.appPeersManager.isForum(peerId);
    const isBotforum = this.appPeersManager.isBotforum(peerId);
    const threadId = (isForum || isBotforum) ?
      getMessageThreadId(message, {isForum, isBotforum}) :
      undefined;
    if(receiverId && threadId && (!isForum || threadId !== GENERAL_TOPIC_ID)) {
      const hints = this.ephemeralCallbackTopicHints.get(peerId) ?? new Map();
      hints.set(receiverId, threadId);
      this.ephemeralCallbackTopicHints.set(peerId, hints);
    }

    return this.apiManager.invokeApi('ephemeral.getCallbackAnswer', {
      peer: this.appPeersManager.getInputPeerById(peerId),
      id: message.ephemeral_id,
      data
    }, {stopTime: -1, noErrorBox: true});
  }

  private getEphemeralPendingKey(peerId: PeerId, ephemeralId: number) {
    return `${peerId}_${ephemeralId}`;
  }

  private getEphemeralPeerId(message: EphemeralMessage) {
    // layer 229 made `peer_id` optional, and it only identifies the chat when it is not a user:
    // in a private bot chat the chat is the bot itself, which is `receiver_id` on the way out
    // and `from_id` on the way in (desktop's `PeerIdFromEphemeral`).
    const peerId = message.peer_id ? this.appPeersManager.getPeerId(message.peer_id) : undefined;
    if(peerId && !peerId.isUser()) {
      return peerId;
    }

    return message.pFlags.out ?
      (+message.receiver_id as UserId).toPeerId() :
      this.appPeersManager.getPeerId(message.from_id);
  }

  private hasUnresolvedEphemeralReply(message: EphemeralMessage) {
    const replyTo = message.reply_to;
    if(
      replyTo?._ !== 'messageReplyHeader' ||
      !replyTo.pFlags.reply_to_ephemeral ||
      replyTo.reply_to_msg_id === undefined
    ) {
      return false;
    }

    return !this.getEphemeralMessage(this.getEphemeralPeerId(message), replyTo.reply_to_msg_id);
  }

  private queuePendingEphemeralMessage(message: EphemeralMessage) {
    const peerId = this.getEphemeralPeerId(message);
    const key = this.getEphemeralPendingKey(peerId, message.id);
    const existing = this.pendingEphemeralMessages.get(key);
    this.pendingEphemeralMessages.set(key, {
      message,
      deadline: existing?.deadline ?? Date.now() + EPHEMERAL_REPLY_RESOLVE_DELAY
    });
    this.schedulePendingEphemeralMessagesTimeout();
  }

  private schedulePendingEphemeralMessagesTimeout() {
    if(this.pendingEphemeralMessagesTimeout) {
      ctx.clearTimeout(this.pendingEphemeralMessagesTimeout);
      this.pendingEphemeralMessagesTimeout = undefined;
    }

    if(!this.pendingEphemeralMessages.size) {
      return;
    }

    let nearestDeadline = Infinity;
    for(const {deadline} of this.pendingEphemeralMessages.values()) {
      nearestDeadline = Math.min(nearestDeadline, deadline);
    }

    this.pendingEphemeralMessagesTimeout = ctx.setTimeout(() => {
      this.pendingEphemeralMessagesTimeout = undefined;
      this.flushPendingEphemeralMessages(true);
    }, Math.max(0, nearestDeadline - Date.now()));
  }

  private flushPendingEphemeralMessages(flushExpired = false) {
    let inserted: boolean;
    do {
      inserted = false;
      const now = Date.now();
      for(const [key, pending] of this.pendingEphemeralMessages) {
        const unresolved = this.hasUnresolvedEphemeralReply(pending.message);
        const forceMissingReply = unresolved && flushExpired && pending.deadline <= now;
        if(unresolved && !forceMissingReply) {
          continue;
        }

        this.pendingEphemeralMessages.delete(key);
        this.insertEphemeralMessage(pending.message, forceMissingReply);
        inserted = true;
      }
    } while(inserted);

    this.schedulePendingEphemeralMessagesTimeout();
  }

  private getEphemeralBotId(message: EphemeralMessage) {
    if(message.pFlags.out) {
      return +message.receiver_id as UserId;
    }

    const fromId = this.appPeersManager.getPeerId(message.from_id);
    return fromId.isUser() ? fromId.toUserId() : undefined;
  }

  private takeEphemeralCallbackTopicHint(message: EphemeralMessage) {
    if(message.pFlags.out) {
      return;
    }

    const peerId = this.getEphemeralPeerId(message);
    const botId = this.getEphemeralBotId(message);
    const hints = this.ephemeralCallbackTopicHints.get(peerId);
    const threadId = hints?.get(botId);
    if(threadId !== undefined) {
      hints.delete(botId);
      if(!hints.size) {
        this.ephemeralCallbackTopicHints.delete(peerId);
      }
    }

    return threadId;
  }

  public isEphemeralMessageId(mid: number) {
    return isEphemeralMessageId(mid);
  }

  private generateEphemeralMessageId(peerId: PeerId, ephemeralId: number) {
    const storage = this.getHistoryMessagesStorage(peerId);
    let rawId = ephemeralId >>> 0;
    let mid = EPHEMERAL_MESSAGE_ID_OFFSET + rawId;
    do {
      if(!storage.has(mid)) {
        return mid;
      }

      rawId = (rawId + 1) >>> 0;
      mid = EPHEMERAL_MESSAGE_ID_OFFSET + rawId;
    } while(rawId !== (ephemeralId >>> 0));

    throw makeError('UNKNOWN');
  }

  /**
   * Deleting the placeholder of an ephemeral media send — or of a welcome template — calls the send
   * off: the file stops uploading and the placeholder goes.
   */
  private cancelUploadingEphemeralSend(message: Message.message) {
    message.uploadingFileName?.forEach((fileName) => this.apiFileManager.cancelDownload(fileName));
    this.cancelPendingMessage(message.random_id);
  }

  /** What an ephemeral message is kept as locally, before its kind adds its own. */
  private makeLocalEphemeralMessage(message: EphemeralMessage, peerId: PeerId, id: number): Message.message {
    return {
      _: 'message',
      pFlags: {
        ...(message.pFlags.out ? {out: true} : {}),
        // layer 229 added these two to `ephemeralMessage`
        ...(message.pFlags.invert_media ? {invert_media: true} : {}),
        ...(message.pFlags.noforwards ? {noforwards: true} : {})
      },
      id,
      from_id: message.from_id,
      // the chat the message was put into, not the server's peer_id: in a private chat with a bot
      // that one names the reader (desktop's `PeerIdFromEphemeral` decides the chat either way)
      peer_id: this.appPeersManager.getOutputPeer(peerId),
      date: message.date,
      message: message.message,
      entities: message.entities,
      media: message.media,
      rich_message: message.rich_message,
      reply_markup: message.reply_markup
    };
  }

  private makeEphemeralMessage(message: EphemeralMessage, localMid: number, forceMissingReply: boolean) {
    const peerId = this.getEphemeralPeerId(message);
    let ephemeralReplyTarget: Message.message;
    let replyTo = message.reply_to && copy(message.reply_to);
    if(replyTo?._ === 'messageReplyHeader') {
      replyTo.pFlags = {...replyTo.pFlags};
      if(replyTo.pFlags.reply_to_ephemeral && replyTo.reply_to_msg_id !== undefined) {
        const originalMessage = this.getEphemeralMessage(peerId, replyTo.reply_to_msg_id);
        if(originalMessage) {
          ephemeralReplyTarget = originalMessage;
          replyTo.reply_to_msg_id = originalMessage.mid;
        } else if(forceMissingReply) {
          delete replyTo.pFlags.reply_to_ephemeral;
          delete replyTo.reply_to_msg_id;
        }
      }
    }

    let topMsgId = message.top_msg_id;
    if(topMsgId === undefined && ephemeralReplyTarget) {
      const isForum = this.appPeersManager.isForum(peerId);
      const isBotforum = this.appPeersManager.isBotforum(peerId);
      const targetThreadId = (isForum || isBotforum) ?
        getMessageThreadId(ephemeralReplyTarget, {isForum, isBotforum}) :
        undefined;
      if(targetThreadId && (!isForum || targetThreadId !== GENERAL_TOPIC_ID)) {
        topMsgId = targetThreadId;
      }
    }

    if(
      topMsgId === undefined &&
      replyTo?._ !== 'messageReplyStoryHeader' &&
      !replyTo?.reply_to_top_id &&
      !replyTo?.reply_to_msg_id
    ) {
      topMsgId = this.takeEphemeralCallbackTopicHint(message);
    }

    if(topMsgId !== undefined) {
      if(replyTo?._ !== 'messageReplyHeader') {
        replyTo = {
          _: 'messageReplyHeader',
          pFlags: {}
        };
      }

      replyTo.pFlags.forum_topic = true;
      replyTo.reply_to_top_id = topMsgId;
    }

    if(
      replyTo?._ === 'messageReplyHeader' &&
      !Object.values(replyTo.pFlags).some(Boolean) &&
      replyTo.reply_to_msg_id === undefined &&
      replyTo.reply_to_peer_id === undefined &&
      replyTo.reply_from === undefined &&
      replyTo.reply_media === undefined &&
      replyTo.reply_to_top_id === undefined &&
      replyTo.quote_text === undefined &&
      replyTo.quote_entities === undefined &&
      replyTo.quote_offset === undefined &&
      replyTo.quote_rich === undefined &&
      replyTo.todo_item_id === undefined &&
      replyTo.poll_option === undefined &&
      replyTo.reply_to_msg_deleted === undefined
    ) {
      replyTo = undefined;
    }

    const localMessage = this.makeLocalEphemeralMessage(message, peerId, localMid);
    localMessage.pFlags.ephemeral = true;
    localMessage.reply_to = replyTo;
    localMessage.ephemeral_id = message.id;
    localMessage.ephemeral_receiver_id = +message.receiver_id as UserId;
    return localMessage;
  }

  private getAnchoredEphemeralMid(peerId: PeerId, message: EphemeralMessage) {
    const anchorMsgId = message.anchor_msg_id;
    if(!anchorMsgId) {
      return;
    }

    const channelId = getPeerChannelId(message.peer_id) || (
      this.appPeersManager.isChannel(peerId) ? peerId.toChatId() : undefined
    );

    return this.appMessagesIdsManager.generateMessageId(anchorMsgId, channelId);
  }

  private getAnchoredEphemeral(peerId: PeerId, ephemeralId: number) {
    return this.anchoredEphemerals?.get(peerId)?.get(ephemeralId);
  }

  private hasAnchoredEphemeralAtMid(peerId: PeerId, mid: number) {
    const anchored = this.anchoredEphemerals?.get(peerId);
    if(!anchored) {
      return false;
    }

    for(const entry of anchored.values()) {
      if(entry.mid === mid) {
        return true;
      }
    }

    return false;
  }

  /** Snapshot of what a stored message shows, so an anchored stand-in can be undone. */
  private captureMessageContent(message: Message.message): EphemeralMessageContent {
    return {
      message: message.message,
      entities: message.entities,
      media: message.media,
      reply_markup: message.reply_markup,
      rich_message: message.rich_message,
      edit_date: message.edit_date,
      invert_media: message.pFlags.invert_media
    };
  }

  private getEphemeralMessageContent(message: EphemeralMessage): EphemeralMessageContent {
    return {
      message: message.message,
      entities: message.entities,
      media: message.media,
      reply_markup: message.reply_markup,
      rich_message: message.rich_message,
      // desktop hides the edited mark while an ephemeral message stands in
      edit_date: undefined,
      invert_media: message.pFlags.invert_media
    };
  }

  /**
   * Swaps what a stored message shows and publishes the edit. `decorate` is the only thing the
   * callers differ in: an anchored message also gains (or loses) its stand-in marks.
   */
  private replaceMessageContentInPlace(
    oldMessage: Message.message,
    content: EphemeralMessageContent,
    decorate?: (newMessage: Message.message) => void
  ) {
    const storage = this.getHistoryMessagesStorage(oldMessage.peerId);
    const newMessage: Message.message = {...oldMessage, pFlags: {...oldMessage.pFlags}};
    this.applyMessageContent(newMessage, content);
    decorate?.(newMessage);

    const richMessageChanged = this.releaseEditedMessageRichMedia(oldMessage, newMessage);
    this.saveMessage(newMessage, {storage});
    delete newMessage.pFlags.unread;
    this.setMessageToStorage(storage, newMessage);
    this.handleEditedMessage(oldMessage, newMessage, storage, richMessageChanged);
    this.dispatchMessageEditEvent(newMessage, storage.key);
    return newMessage;
  }

  /** Writes what an anchor shows into a message that is not stored yet. */
  private applyMessageContent(message: Message.message, content: EphemeralMessageContent) {
    message.message = content.message;
    message.entities = content.entities;
    message.media = content.media;
    message.reply_markup = content.reply_markup;
    message.rich_message = content.rich_message;
    message.edit_date = content.edit_date;
    if(content.invert_media) message.pFlags.invert_media = true;
    else delete message.pFlags.invert_media;
    delete message.totalEntities;
  }

  private markAnchoredEphemeral(newMessage: Message.message, anchored: AnchoredEphemeral | undefined) {
    if(anchored) {
      newMessage.pFlags.ephemeral_anchored = true;
      newMessage.ephemeral_id = anchored.ephemeralId;
      newMessage.ephemeral_receiver_id = anchored.receiverId;
    } else {
      delete newMessage.pFlags.ephemeral_anchored;
      delete newMessage.ephemeral_id;
      delete newMessage.ephemeral_receiver_id;
    }
  }

  /**
   * Layer 229's anchored ephemeral messages. Instead of adding a bubble of its own, such a message
   * stands in for an ordinary message the reader already has: its text, media and keyboard replace
   * that message's until the bot takes it back, and the original is restored from a backup. Only
   * this reader sees the substitution, so the message must not be forwarded, quoted or linked while
   * it lasts — `isAnchoredEphemeralMessage` marks it for those gates.
   *
   * Returns the anchor message once the content is standing in for it, or undefined when the
   * anchor cannot take it.
   */
  private applyAnchoredEphemeralMessage(peerId: PeerId, message: EphemeralMessage) {
    const mid = this.getAnchoredEphemeralMid(peerId, message);
    if(mid === undefined) {
      return;
    }

    const target = this.getMessageByPeer(peerId, mid);
    // Same refusals as desktop's `applyAnchored`: only a plain, already delivered, single message
    // can be stood in for — never a service message, an album part, another ephemeral one, or one
    // that only exists locally (a pending send, a streamed draft; those carry a fractional mid).
    if(
      target?._ !== 'message' ||
      !Number.isInteger(target.mid) ||
      !getServerMessageId(target.mid) ||
      target.grouped_id ||
      isLocalMessage(target) ||
      this.isEphemeralMessage(target) ||
      this.hasAnchoredEphemeralAtMid(peerId, mid)
    ) {
      return;
    }

    const anchored: AnchoredEphemeral = {
      ephemeralId: message.id,
      mid,
      receiverId: +message.receiver_id as UserId,
      backup: this.captureMessageContent(target),
      content: this.getEphemeralMessageContent(message)
    };

    this.anchoredEphemerals ??= new Map();
    let byId = this.anchoredEphemerals.get(peerId);
    if(!byId) {
      this.anchoredEphemerals.set(peerId, byId = new Map());
    }
    byId.set(message.id, anchored);

    return this.replaceMessageContentInPlace(
      target,
      anchored.content,
      (newMessage) => this.markAnchoredEphemeral(newMessage, anchored)
    );
  }

  private editAnchoredEphemeralMessage(peerId: PeerId, anchored: AnchoredEphemeral, message: EphemeralMessage) {
    const target = this.getMessageByPeer(peerId, anchored.mid);
    if(target?._ !== 'message') {
      return;
    }

    anchored.content = this.getEphemeralMessageContent(message);
    return this.replaceMessageContentInPlace(
      target,
      anchored.content,
      (newMessage) => this.markAnchoredEphemeral(newMessage, anchored)
    );
  }

  /**
   * The server sent an anchor over again — a history reload, since an edit drops the anchor
   * before saving. Its fresh copy becomes what Revert brings back, and the stand-in stays on top:
   * desktop keeps the existing item there, and replacing it would lose the bot's content while
   * the registration still claims it is shown.
   */
  private keepAnchoredEphemeralOverRefetch(peerId: PeerId, message: Message.message) {
    const byId = this.anchoredEphemerals?.get(peerId);
    if(!byId || message.pFlags.ephemeral_anchored) {
      return;
    }

    for(const anchored of byId.values()) {
      if(anchored.mid !== message.mid) {
        continue;
      }

      anchored.backup = this.captureMessageContent(message);
      this.applyMessageContent(message, anchored.content);
      this.markAnchoredEphemeral(message, anchored);
      return;
    }
  }

  /** Puts the original message back. */
  private revertAnchoredEphemeral(peerId: PeerId, ephemeralId: number) {
    const byId = this.anchoredEphemerals?.get(peerId);
    const anchored = byId?.get(ephemeralId);
    if(!anchored) {
      return false;
    }

    byId.delete(ephemeralId);
    if(!byId.size) {
      this.anchoredEphemerals?.delete(peerId);
    }

    const target = this.getMessageByPeer(peerId, anchored.mid);
    if(target?._ === 'message') {
      this.replaceMessageContentInPlace(
        target,
        anchored.backup,
        (newMessage) => this.markAnchoredEphemeral(newMessage, undefined)
      );
    }

    return true;
  }

  /**
   * Everything in this chat is being thrown away, so there is nothing to restore the originals
   * onto — drop the registrations without reverting (desktop's `EphemeralMessages::clear`).
   */
  private forgetAnchoredEphemeralsForPeer(peerId: PeerId) {
    this.anchoredEphemerals?.delete(peerId);
  }

  /**
   * The real message changed (an edit, a resend) or went away — whatever the bot was showing over
   * it is stale, so the registration is dropped without writing the old backup back over it.
   */
  private forgetAnchoredEphemeralsAtMids(peerId: PeerId, mids: Iterable<number>) {
    const byId = this.anchoredEphemerals?.get(peerId);
    if(!byId) {
      return;
    }

    const midSet = mids instanceof Set ? mids : new Set(mids);
    for(const [ephemeralId, anchored] of byId) {
      if(midSet.has(anchored.mid)) {
        byId.delete(ephemeralId);
      }
    }

    if(!byId.size) {
      this.anchoredEphemerals?.delete(peerId);
    }
  }

  private insertEphemeralMessage(message: EphemeralMessage, forceMissingReply = false) {
    const peerId = this.getEphemeralPeerId(message);
    if(message.date < this.timeManager.getServerTime() - EPHEMERAL_MESSAGE_KEEP_DURATION) {
      return;
    }

    const existing = this.getEphemeralMessage(peerId, message.id);
    if(existing) {
      return existing;
    }

    const anchoredExisting = this.getAnchoredEphemeral(peerId, message.id);
    if(anchoredExisting) {
      return this.getMessageByPeer(peerId, anchoredExisting.mid) as Message.message;
    }

    // An ephemeral message that names an anchor stands in for that message rather than adding one.
    // When the anchor cannot take it (gone, an album, already stood in for), desktop falls back to
    // rendering it as an ordinary ephemeral message — so do we.
    const anchoredMessage = this.applyAnchoredEphemeralMessage(peerId, message);
    if(anchoredMessage) {
      return anchoredMessage;
    }

    const storage = this.getHistoryMessagesStorage(peerId);
    const localMessage = this.makeEphemeralMessage(
      message,
      this.generateEphemeralMessageId(peerId, message.id),
      forceMissingReply
    );
    const storedMessage = this.saveMessage(localMessage, {storage}) as Message.message;
    delete storedMessage.pFlags.unread;
    storedMessage.storageKey = storage.key;
    this.setMessageToStorage(storage, storedMessage);

    let mids = this.ephemeralMidsByPeerId.get(peerId);
    if(!mids) {
      this.ephemeralMidsByPeerId.set(peerId, mids = new Map());
    }
    mids.set(message.id, storedMessage.mid);

    let order = this.ephemeralOrderByPeerId.get(peerId);
    if(!order) {
      this.ephemeralOrderByPeerId.set(peerId, order = new Map());
    }
    const ephemeralOrder = ++this.ephemeralOrder;
    order.set(message.id, ephemeralOrder);
    (storedMessage as MyEphemeralMessage).ephemeral_order = ephemeralOrder;

    this.rootScope.dispatchEvent('ephemeral_history_append', {
      storageKey: storage.key,
      message: storedMessage as MyEphemeralMessage
    });

    // a bot's keyboard or force-reply comes on ephemeral messages too (layer 229): it becomes the
    // chat's keyboard like any other (desktop adds them through the same `addNewItem`), and a
    // press answers the bot privately, in reply to this message. One sent to a topic is that
    // topic's keyboard as well, and goes there now: loading the topic's history will not bring it
    const historyStorages = [this.getHistoryStorage(peerId)];
    const isForum = this.appPeersManager.isForum(peerId);
    const isBotforum = this.appPeersManager.isBotforum(peerId);
    const topicId = (isForum || isBotforum) && getMessageThreadId(storedMessage, {isForum, isBotforum});
    if(topicId) {
      historyStorages.push(this.getHistoryStorage(peerId, topicId));
    }

    let replyMarkupChanged = false;
    for(const historyStorage of historyStorages) {
      replyMarkupChanged = this.mergeReplyKeyboard(historyStorage, storedMessage) || replyMarkupChanged;
    }

    if(replyMarkupChanged) {
      this.rootScope.dispatchEvent('history_reply_markup', {peerId});
    }

    return storedMessage;
  }

  private editEphemeralMessage(message: EphemeralMessage, oldMessage: Message.message) {
    this.replaceMessageContentInPlace(oldMessage, this.getEphemeralMessageContent(message));
  }

  private removeEphemeralMessages(peerId: PeerId, ephemeralIds: number[]) {
    const midsById = this.ephemeralMidsByPeerId.get(peerId);
    const storage = this.getHistoryMessagesStorage(peerId);
    const deletedMids = new Set<number>();

    for(const ephemeralId of ephemeralIds) {
      this.pendingEphemeralMessages.delete(this.getEphemeralPendingKey(peerId, ephemeralId));

      // an anchored one is not a bubble of its own — it hands the original message back
      if(this.revertAnchoredEphemeral(peerId, ephemeralId)) {
        continue;
      }

      const mid = midsById?.get(ephemeralId);
      midsById?.delete(ephemeralId);
      const order = this.ephemeralOrderByPeerId.get(peerId);
      order?.delete(ephemeralId);
      if(order && !order.size) {
        this.ephemeralOrderByPeerId.delete(peerId);
      }
      if(mid === undefined) {
        continue;
      }

      const message = this.getMessageFromStorage(storage, mid);
      if(this.isEphemeralMessage(message) && message.ephemeral_id === ephemeralId) {
        this.handleReleasingMessage(message, storage);
        this.deleteMessageFromStorage(storage, mid);
        deletedMids.add(mid);
      }
    }

    if(midsById && !midsById.size) {
      this.ephemeralMidsByPeerId.delete(peerId);
    }

    this.schedulePendingEphemeralMessagesTimeout();

    if(!deletedMids.size) {
      return;
    }

    this.forgetDeletedReplyMarkup(
      peerId,
      [this.getHistoryStorage(peerId), ...Object.values(this.threadsStorage[peerId] || {})],
      deletedMids
    );

    this.rootScope.dispatchEvent('ephemeral_history_delete', {peerId, msgs: deletedMids});
  }

  /**
   * The keyboard goes with the message that brought it, from the chat and its topics (tdesktop's
   * History::itemVanished -> clearLastKeyboard). `keepPlace`: a hide at its message stands in its place, so that an
   * older keyboard a history load brings is not the chat's again, as tdesktop's lastKeyboardInited keeps it - an
   * ephemeral one's place is its date, which a hide cannot keep
   */
  private forgetDeletedReplyMarkup(
    peerId: PeerId,
    historyStorages: HistoryStorage[],
    deletedMids: Set<number>,
    keepPlace?: boolean
  ) {
    let replyMarkupChanged = false;
    for(const historyStorage of historyStorages) {
      const {replyMarkup} = historyStorage;
      // * a hide that stands at a deleted message already keeps its place
      if(replyMarkup && deletedMids.has(replyMarkup.mid) && !(keepPlace && replyMarkup._ === 'replyKeyboardHide')) {
        historyStorage.replyMarkup = keepPlace ? {_: 'replyKeyboardHide', mid: replyMarkup.mid, pFlags: {}} : undefined;
        replyMarkupChanged = true;
      }
    }

    if(replyMarkupChanged) {
      this.rootScope.dispatchEvent('history_reply_markup', {peerId});
    }
  }

  private pruneEphemeralMessages = () => {
    this.pruneEphemeralRetries();
    const minDate = tsNow(true) - EPHEMERAL_MESSAGE_KEEP_DURATION;
    for(const [peerId, midsById] of this.ephemeralMidsByPeerId) {
      const storage = this.getHistoryMessagesStorage(peerId);
      const expiredIds: number[] = [];
      for(const [ephemeralId, mid] of midsById) {
        const message = this.getMessageFromStorage(storage, mid);
        if(!message || message.date < minDate) {
          expiredIds.push(ephemeralId);
        }
      }

      if(expiredIds.length) {
        this.removeEphemeralMessages(peerId, expiredIds);
      }
    }
  };

  private onUpdateNewEphemeralMessage = (update: Update.updateNewEphemeralMessage) => {
    const {message} = update;
    if(message.pFlags.welcome_template) {
      this.applyWelcomeMessage(message);
      return;
    }

    const peerId = this.getEphemeralPeerId(message);
    if(this.getEphemeralMessage(peerId, message.id) || this.getAnchoredEphemeral(peerId, message.id)) {
      return;
    }

    if(this.hasUnresolvedEphemeralReply(message)) {
      this.queuePendingEphemeralMessage(message);
      return;
    }

    this.insertEphemeralMessage(message);
    this.flushPendingEphemeralMessages();
  };

  private onUpdateEditEphemeralMessage = (update: Update.updateEditEphemeralMessage) => {
    const {message} = update;
    if(message.pFlags.welcome_template) {
      this.applyWelcomeMessage(message);
      return;
    }

    const peerId = this.getEphemeralPeerId(message);
    const anchored = this.getAnchoredEphemeral(peerId, message.id);
    if(anchored) {
      this.editAnchoredEphemeralMessage(peerId, anchored, message);
      return;
    }

    const existing = this.getEphemeralMessage(peerId, message.id);
    if(existing) {
      this.editEphemeralMessage(message, existing);
    } else {
      const key = this.getEphemeralPendingKey(peerId, message.id);
      if(this.hasUnresolvedEphemeralReply(message)) {
        this.queuePendingEphemeralMessage(message);
        return;
      }

      this.pendingEphemeralMessages.delete(key);
      this.insertEphemeralMessage(message);
      this.flushPendingEphemeralMessages();
    }
  };

  private onUpdateDeleteEphemeralMessages = (update: Update.updateDeleteEphemeralMessages) => {
    const peerId = this.appPeersManager.getPeerId(update.peer);
    // a deleted welcome template comes the same way (desktop's `applyDelete` goes first)
    const welcomeStorage = this.welcomeMessagesStorage?.[peerId];
    const ids = welcomeStorage ? update.ids.filter((id) => {
      return !this.removeWelcomeMessages(peerId, [this.getWelcomeMessageMid(peerId, id)]).length;
    }) : update.ids;
    this.removeEphemeralMessages(peerId, ids);
  };

  public resolveInputRichMessage(input: InputRichMessage.inputRichMessage) {
    const {documentIds, photoIds, userIds} = collectInputRichMessageReferences(input);
    const missingReferences: string[] = [];
    const unresolvedUserIds = new Set<string>();
    const documents = [...(input.documents || [])];
    const documentKeys = new Set<string>();
    documents.forEach((document) => {
      if(document._ === 'inputDocument') {
        documentKeys.add(String(document.id));
      }
    });
    documentIds.forEach((documentId) => {
      const key = String(documentId);
      if(documentKeys.has(key)) return;
      const document = this.appDocsManager.getDoc(documentId as DocId);
      if(!document) {
        missingReferences.push(`document:${key}`);
        return;
      }
      documents.push(getDocumentInput(document));
      documentKeys.add(key);
    });

    const photos = [...(input.photos || [])];
    const photoKeys = new Set<string>();
    photos.forEach((photo) => {
      if(photo._ === 'inputPhoto') {
        photoKeys.add(String(photo.id));
      }
    });
    photoIds.forEach((photoId) => {
      const key = String(photoId);
      if(photoKeys.has(key)) return;
      const photo = this.appPhotosManager.getPhoto(photoId);
      if(!photo) {
        missingReferences.push(`photo:${key}`);
        return;
      }
      photos.push(getPhotoInput(photo));
      photoKeys.add(key);
    });

    const users = [...(input.users || [])];
    const userKeys = new Set<string>();
    users.forEach((user) => {
      if(user._ === 'inputUser' || user._ === 'inputUserFromMessage') {
        userKeys.add(String(user.user_id));
      }
    });
    userIds.forEach((userId) => {
      const key = String(userId);
      if(userKeys.has(key)) return;
      if(!this.appUsersManager.getUser(userId as UserId)) {
        unresolvedUserIds.add(key);
        return;
      }
      users.push(this.appUsersManager.getUserInput(userId as UserId));
      userKeys.add(key);
    });

    if(missingReferences.length) {
      throw makeError('UNKNOWN', `RICH_MESSAGE_REFERENCES_MISSING ${missingReferences.join(', ')}`);
    }

    return {
      ...input,
      blocks: unresolvedUserIds.size ?
        degradeUnresolvedRichMessageMentions(input.blocks, unresolvedUserIds) :
        input.blocks,
      documents: documents.length ? documents : undefined,
      photos: photos.length ? photos : undefined,
      users: users.length ? users : undefined
    };
  }

  private refreshInputRichMessageReferences(input: InputRichMessage.inputRichMessage) {
    type InputReference = InputDocument.inputDocument | InputPhoto.inputPhoto;
    const inputsByReference = new Map<InputReference['file_reference'], InputReference[]>();
    const addInput = (input: InputReference) => {
      const inputs = inputsByReference.get(input.file_reference);
      if(inputs) {
        inputs.push(input);
      } else {
        inputsByReference.set(input.file_reference, [input]);
      }
    };

    input.documents?.forEach((document) => {
      if(document._ === 'inputDocument') {
        addInput(document);
      }
    });
    input.photos?.forEach((photo) => {
      if(photo._ === 'inputPhoto') {
        addInput(photo);
      }
    });

    if(!inputsByReference.size) {
      return Promise.resolve(false);
    }

    return Promise.all([...inputsByReference].map(([reference, inputs]) => {
      return this.referencesStorage.refreshReference(reference).then((refreshedReference) => {
        inputs.forEach((input) => {
          input.file_reference = refreshedReference;
        });
        return true;
      }, () => false);
    })).then((refreshed) => refreshed.some(Boolean));
  }

  public invokeWithRichMessageReferenceRetry<T>(
    input: InputRichMessage | undefined,
    invoke: () => Promise<T>
  ): Promise<T> {
    if(input?._ !== 'inputRichMessage') {
      return invoke();
    }

    return invoke().catch(async(error: ApiError) => {
      const fileReferenceError = error?.type === 'FILE_REFERENCE_EXPIRED' ||
        error?.type === 'FILE_REFERENCE_INVALID' ||
        /^FILE_REFERENCE_\d+_(?:EXPIRED|INVALID)$/.test(error?.type || '');
      if(
        !fileReferenceError
      ) {
        throw error;
      }

      if(!await this.refreshInputRichMessageReferences(input)) {
        throw error;
      }

      return invoke();
    });
  }

  private resolveRichMessageOutput(input: InputRichMessage.inputRichMessage, output: RichMessage): RichMessage {
    const {documentIds, photoIds} = collectInputRichMessageReferences(input);
    const documents = [...(output.documents || [])];
    const documentKeys = new Set(documents.map((document) => String(document.id)));
    const photos = [...(output.photos || [])];
    const photoKeys = new Set(photos.map((photo) => String(photo.id)));
    let changed = false;

    documentIds.forEach((documentId) => {
      const key = String(documentId);
      if(documentKeys.has(key)) return;
      const document = this.appDocsManager.getDoc(documentId as DocId);
      if(!document) return;
      documents.push(document);
      documentKeys.add(key);
      changed = true;
    });

    photoIds.forEach((photoId) => {
      const key = String(photoId);
      if(photoKeys.has(key)) return;
      const photo = this.appPhotosManager.getPhoto(photoId);
      if(!photo) return;
      photos.push(photo);
      photoKeys.add(key);
      changed = true;
    });

    return {
      ...output,
      pFlags: input.pFlags.rtl ? {rtl: true} : {},
      blocks: input.blocks,
      documents: changed ? documents : output.documents,
      photos: changed ? photos : output.photos
    };
  }

  private getRichMessageValidation(
    input: InputRichMessage.inputRichMessage,
    appConfig: MTAppConfig,
    options?: RichMessageValidationOptions
  ) {
    return validateRichMessageStructure(input, resolveRichMessageLimits(appConfig), options);
  }

  private resolveRichMessagePostingState(appConfig: MTAppConfig): RichMessagePostingState {
    const configured = appConfig.rich_message_posting;
    const mode = configured === undefined ?
      'premium' :
      configured === 'enabled' || configured === 'premium' || configured === 'disabled' ?
        configured :
        'disabled';
    return {
      mode,
      available: mode !== 'disabled',
      allowed: mode === 'enabled' || mode === 'premium' && !!this.rootScope.premium
    };
  }

  public async getRichMessagePostingState() {
    return this.resolveRichMessagePostingState(await this.apiManager.getAppConfig());
  }

  public async isRichMessageMapAvailable() {
    return resolveRichMessageMapAvailability(await this.apiManager.getConfig());
  }

  private assertRichMessagePostingAllowed(appConfig: MTAppConfig) {
    const state = this.resolveRichMessagePostingState(appConfig);
    if(state.allowed) return state;
    throw makeError(
      state.mode === 'premium' ? 'PREMIUM_ACCOUNT_REQUIRED' : 'UNKNOWN',
      state.mode === 'premium' ? 'RICH_MESSAGE_PREMIUM_REQUIRED' : 'RICH_MESSAGE_POSTING_DISABLED'
    );
  }

  public async validateRichMessage(
    input: InputRichMessage.inputRichMessage,
    options?: RichMessageValidationOptions
  ) {
    const resolved = this.resolveInputRichMessage(input) as InputRichMessage.inputRichMessage;
    return this.getRichMessageValidation(resolved, await this.apiManager.getAppConfig(), options);
  }

  private assertRichMessageValidation(validation: Awaited<ReturnType<AppMessagesManager['validateRichMessage']>>) {
    if(!validation.valid) {
      throw makeError('UNKNOWN', `RICH_MESSAGE_LIMIT_${validation.error}`);
    }
  }

  public async assertRichMessage(
    input: InputRichMessage.inputRichMessage,
    options?: RichMessageValidationOptions
  ) {
    const validation = await this.validateRichMessage(input, options);
    this.assertRichMessageValidation(validation);
    return validation;
  }

  public invokeAfterMessageIsSent(peerId: PeerId, tempId: number, callbackName: string, callback: (message: MyMessage) => Promise<any>) {
    const finalize = this.tempFinalizeCallbacks[makeFullMid(peerId, tempId)] ??= {};
    let obj = finalize[callbackName];
    if(!obj) {
      obj = finalize[callbackName] = {deferred: deferredPromise<void>()};
      void obj.deferred.catch(noop);
    }

    obj.callback = callback;

    return obj.deferred;
  }

  private takeTempFinalizeCallbacks(peerId: PeerId, tempId: number) {
    const key = makeFullMid(peerId, tempId);
    const callbacks = this.tempFinalizeCallbacks[key];
    delete this.tempFinalizeCallbacks[key];
    return callbacks;
  }

  public rejectPendingMessageCallbacks(peerId: PeerId, tempId: number, error: ApiError) {
    const callbacks = this.takeTempFinalizeCallbacks(peerId, tempId);
    if(!callbacks) {
      return;
    }

    for(const name in callbacks) {
      callbacks[name].deferred?.reject(error);
    }
  }

  public async editMessage(
    message: MyMessage,
    text: string,
    options: Partial<{
      newMedia: InputMedia,
      scheduleDate: number,
      scheduleRepeatPeriod: number,
      entities: MessageEntity[],
      richMessage: RichMessagePayload
    }> & Partial<Pick<Parameters<AppMessagesManager['sendText']>[0], 'webPage' | 'webPageOptions' | 'noWebPage' | 'invertMedia'>> = {}
  ): Promise<void> {
    /* if(!this.canEditMessage(messageId)) {
      return Promise.reject({type: 'MESSAGE_EDIT_FORBIDDEN'});
    } */

    if(this.isEphemeralMessage(message)) {
      return Promise.reject({type: 'MESSAGE_EDIT_FORBIDDEN'} as ApiError);
    }

    const richMessage = options.richMessage;
    const inputRichMessage = richMessage && this.resolveInputRichMessage(richMessage.input);
    if(inputRichMessage?._ === 'inputRichMessage') {
      await this.assertRichMessage(inputRichMessage);
    }

    if(message._ === 'message' && message.pFlags.welcome_template) {
      return this.editWelcomeMessage(message, text, options, inputRichMessage);
    }

    const {mid, peerId} = message;

    if(message.pFlags.is_outgoing) {
      return this.invokeAfterMessageIsSent(peerId, mid, 'edit', (message) => {
        // this.log('invoke editMessage callback', message);
        return this.editMessage(message, text, options);
      });
    }

    let entities = richMessage ? [] : options.entities || [];
    if(text && !richMessage) {
      [text, entities] = parseMarkdown(text, entities);
    }

    const sendEntities = richMessage ? undefined : this.getInputEntities(entities);

    const inputMediaWebPage = richMessage ? undefined : this.getInputMediaWebPage(options);

    const schedule_date = options.scheduleDate || ((message as Message.message).pFlags.is_scheduled ? message.date : undefined);
    const invoke = () => this.apiManager.invokeApi('messages.editMessage', {
      peer: this.appPeersManager.getInputPeerById(peerId),
      id: message.id,
      message: richMessage ? undefined : text,
      media: richMessage ? undefined : options.newMedia,
      entities: sendEntities,
      rich_message: inputRichMessage,
      no_webpage: richMessage ? true : options.noWebPage,
      schedule_date,
      schedule_repeat_period: options.scheduleRepeatPeriod || undefined,
      invert_media: richMessage ? undefined : options.invertMedia,
      ...(inputMediaWebPage ? {media: inputMediaWebPage} : {})
    });
    return this.invokeWithRichMessageReferenceRetry(inputRichMessage, invoke).then((updates) => {
      this.invalidateRichMessage(peerId, mid);
      this.apiUpdatesManager.processUpdateMessage(updates);
    }, this.onEditMessageError);
  }

  /** Saving an edit that changes nothing is no failure; an empty one the composer explains. */
  private onEditMessageError = (error: ApiError) => {
    this.log.error('editMessage error:', error);

    if(error?.type === 'MESSAGE_NOT_MODIFIED') {
      error.handled = true;
      return;
    }

    if(error?.type === 'MESSAGE_EMPTY') {
      error.handled = true;
    }

    throw error;
  };

  public async editMessageMedia({message, text, sendFileDetails, options = {}}: EditMessageMediaArgs) {
    let {file} = sendFileDetails;
    const {peerId} = message;

    const originalMessage = structuredClone(message);

    const isDocument = !(file instanceof File) && !(file instanceof Blob);
    if(isDocument) {
      file = this.appDocsManager.getDoc((file as MyDocument).id) || file;
    }

    let caption = text || '';

    let entities = options.entities || [];
    if(caption) {
      [caption, entities] = parseMarkdown(caption, entities);
    }

    const mediaTempId = this.mediaTempId++;

    const {photo, document, attachType, actionName, fileType, apiFileName, attributes} = this.makeDocumentAndMetaForSendingFile({
      file,
      isDocument,
      mediaTempId,
      entities,
      isMedia: options.isMedia,
      ...pickKeys(sendFileDetails, [
        'strippedBytes',
        'width',
        'height',
        'objectURL',
        'objectURLBlob',
        'duration',
        'thumb',
        'isAnimated',
        'audioTitle',
        'audioPerformer'
      ])
    });

    const {deferred: sentDeferred, uploadingFileName} = this.makeMediaUploadDeferred({file});

    const media: MessageMedia = isDocument ? undefined : {
      _: photo ? 'messageMediaPhoto' : 'messageMediaDocument',
      pFlags: {},
      // preloader,
      photo,
      document
    };

    if(options.invertMedia) {
      message.pFlags.invert_media = true;
    }

    message.entities = entities;
    message.message = caption;
    message.media = isDocument ? {
      _: 'messageMediaDocument',
      pFlags: {},
      document: file
    } as MessageMedia.messageMediaDocument : media;
    message.uploadingFileName = [uploadingFileName];

    const upload = () => {
      if(isDocument) {
        const inputMedia: InputMedia = {
          _: 'inputMediaDocument',
          id: getDocumentInput(file as MyDocument),
          pFlags: {}
        };

        sentDeferred.resolve(inputMedia);
      } else if(file instanceof File || file instanceof Blob) {
        try {
          const uploadMediaPromise = this.uploadMediaFile({
            peerId,
            ...pickKeys(sendFileDetails, ['thumb', 'spoiler']),
            file,
            uploadingFileName,
            fileType,
            apiFileName,
            attachType,
            attributes,
            actionName,
            onUploadDeferred: (uploadFileDeferred) => {
              this.syncSentAndUploadPromises({sentDeferred, uploadFileDeferred, file});
            }
          });

          uploadMediaPromise.then((inputMedia) => sentDeferred.resolve(inputMedia), (e) => sentDeferred.reject(e));
        } catch(error) {
          sentDeferred.reject(error);
        }
      }

      return sentDeferred;
    };

    upload();

    this.runTempUpdateForMessageEdit(message);

    // Needs to be after the updateEditMessage event
    this.pendingEditingMessages.set(makeFullMid(message), {
      originalMessage,
      mediaTempId
    });

    let inputMedia: InputMedia;
    try {
      inputMedia = await sentDeferred;
    } catch(error) {
      this.revertMessageEdit(message);
      throw error;
    }
    MTProtoMessagePort.getInstance<false>().invoke('log', {m: 'my-debug', inputMedia});

    const callInvoke = (message: Message.message) => this.invokeEditMessageMedia({
      message,
      inputMedia,
      entities,
      scheduleDate: options.scheduleDate,
      invertMedia: options.invertMedia
    });

    if(!message.pFlags.is_outgoing) {
      return callInvoke(message);
    }

    return this.invokeAfterMessageIsSent(message.peerId, message.mid, 'edit', (message) => {
      if(message?._ !== 'message') return;
      return callInvoke(message);
    });
  }

  public makeMediaUploadDeferred({file}: MakeMediaUploadDeferredArgs) {
    const deferred = deferredPromise<InputMedia>();

    const uploadingFileName = file instanceof Blob ? getFileNameForUpload(file) : undefined;
    if(uploadingFileName) {
      this.uploadFilePromises[uploadingFileName] = deferred;
    }

    return {deferred, uploadingFileName};
  }

  public syncSentAndUploadPromises({sentDeferred, uploadFileDeferred, file}: SyncSentAndUploadPromisesArgs) {
    uploadFileDeferred.addNotifyListener((progress: Progress) => {
      sentDeferred.notifyAll(progress);
    });

    sentDeferred.notifyAll({done: 0, total: file.size});
  }

  public async uploadMediaFile({peerId, file, uploadingFileName, fileType, apiFileName, attachType, attributes, thumb, spoiler, actionName, onUploadDeferred, onThumbnailUploadDeferred}: UploadMediaFileArgs) {
    const uploadPromise = this.apiFileManager.upload({file, fileName: uploadingFileName});
    onUploadDeferred?.(uploadPromise);

    let thumbUploadPromise: ReturnType<typeof this.uploadThumbAndCover>;
    if(this.canUploadThumb(attachType) && thumb?.blob) {
      thumbUploadPromise = this.uploadThumbAndCover({
        blob: thumb.blob,
        isCover: !!thumb.isCover,
        peer: this.appPeersManager.getInputPeerById(peerId),
        onUploadPromise: onThumbnailUploadDeferred
      });
    }

    const inputFile = await uploadPromise;

    (inputFile as InputFile.inputFile).name = apiFileName;

    let inputMedia: InputMedia;

    switch(attachType) {
      case 'photo':
        inputMedia = {
          _: 'inputMediaUploadedPhoto',
          file: inputFile,
          pFlags: {
            spoiler: spoiler || undefined
          }
        };
        break;

      default:
        inputMedia = {
          _: 'inputMediaUploadedDocument',
          file: inputFile,
          mime_type: fileType,
          pFlags: {
            force_file: actionName === 'sendMessageUploadDocumentAction' || undefined,
            spoiler: spoiler || undefined
            // nosound_video: options.noSound ? true : undefined
          },
          attributes
        };
    }

    if(thumbUploadPromise) {
      try {
        const thumbUploadResult = await thumbUploadPromise;
        assumeType<InputMedia.inputMediaUploadedDocument>(inputMedia);

        inputMedia.thumb = thumbUploadResult.file;
        inputMedia.video_cover = thumbUploadResult.coverPhoto;
      } catch(err) {
        this.log.error('sendFile thumb upload error:', err);
      }
    }

    return inputMedia;
  }

  /**
   * A rich message's media before its upload, as a sent message's is: the file at hand, so what
   * was uploaded is never downloaded back, and the upload registered where a message's is — the
   * composer draws the media from this and shows its upload as a bubble shows one.
   */
  public prepareRichMessageMedia(options: {
    sendFileDetails: SendFileDetails,
    uploadingFileName: string,
    // a file block: any file, sent as a file (force_file, its name and nothing else of it) — the
    // way the other clients send one; music stays an audio block all the same
    asFile?: boolean
  }): PreparedRichMessageMedia {
    const {sendFileDetails, uploadingFileName, asFile} = options;
    const {file} = sendFileDetails;
    if(!(file instanceof File) && !(file instanceof Blob)) {
      throw makeError('UNKNOWN', 'RICH_MESSAGE_MEDIA_FILE_REQUIRED');
    }

    const metadata = this.makeDocumentAndMetaForSendingFile({
      mediaTempId: this.mediaTempId++,
      isDocument: false,
      file,
      objectURLBlob: file,
      entities: [],
      isMedia: !asFile,
      // what the composer made a file block stays one, an audio/wav too
      forceFile: asFile,
      ...pickKeys(sendFileDetails, [
        'strippedBytes',
        'width',
        'height',
        'objectURL',
        'duration',
        'thumb',
        'isAnimated',
        'audioTitle',
        'audioPerformer'
      ])
    });
    if(
      metadata.attachType !== 'audio' &&
      metadata.attachType !== 'photo' &&
      metadata.attachType !== 'video' &&
      !(asFile && metadata.attachType === 'document')
    ) {
      throw makeError('UNKNOWN', 'RICH_MESSAGE_MEDIA_TYPE_UNSUPPORTED');
    }

    this.failRichMessageMedia(uploadingFileName, makeError('UPLOAD_CANCELED'));
    const deferred = deferredPromise<void>();
    // settled for whoever asked about it; a rejection nobody asked about is no error
    deferred.catch(noop);
    this.uploadFilePromises[uploadingFileName] = deferred;
    this.preparedRichMessageMedia.set(uploadingFileName, {metadata, deferred});
    return {document: metadata.document, photo: metadata.photo};
  }

  /** The composer's cancel of a rich message's media, uploading or only prepared. */
  public cancelRichMessageMedia(uploadingFileName: string) {
    this.apiFileManager.cancelDownload(uploadingFileName);
  }

  /**
   * A cancel that found no transfer to stop (`apiFileManager.cancelDownload`, which the upload's ring
   * calls too): a rich message's media only prepared, or past its bytes and still waiting for
   * `messages.uploadMedia`, is given up here.
   */
  public cancelPreparedRichMessageMedia(uploadingFileName: string) {
    if(!this.preparedRichMessageMedia.has(uploadingFileName)) return false;
    this.failRichMessageMedia(uploadingFileName, makeError('UPLOAD_CANCELED'));
    return true;
  }

  private forgetRichMessageMedia(uploadingFileName: string) {
    const prepared = this.preparedRichMessageMedia.get(uploadingFileName);
    if(!prepared) return;
    this.preparedRichMessageMedia.delete(uploadingFileName);
    if(this.uploadFilePromises[uploadingFileName] === prepared.deferred) {
      delete this.uploadFilePromises[uploadingFileName];
    }

    return prepared;
  }

  private failRichMessageMedia(uploadingFileName: string, error: ApiError) {
    const prepared = this.forgetRichMessageMedia(uploadingFileName);
    if(!prepared) return;
    prepared.deferred.reject(error);
    // nothing takes the local file over now
    const {document, photo} = prepared.metadata;
    if(document) {
      this.thumbsStorage.deleteCacheContext(document);
      this.thumbsStorage.deleteCacheContext(document, 'local-thumb');
    } else if(photo) {
      this.thumbsStorage.deleteCacheContext(photo, THUMB_TYPE_FULL);
    }
  }

  public async uploadRichMessageMedia(options: {
    peerId: PeerId,
    sendFileDetails: SendFileDetails,
    uploadingFileName?: string,
    asFile?: boolean
  }): Promise<UploadedRichMessageMedia> {
    const {sendFileDetails, peerId, asFile} = options;
    const file = sendFileDetails.file as File | Blob;
    const uploadingFileName = options.uploadingFileName ||
      (file instanceof Blob ? getFileNameForUpload(file) : undefined);
    if(!this.preparedRichMessageMedia.has(uploadingFileName)) {
      this.prepareRichMessageMedia({sendFileDetails, uploadingFileName, asFile});
    }

    const {metadata, deferred} = this.preparedRichMessageMedia.get(uploadingFileName);
    const isCurrent = () => this.preparedRichMessageMedia.get(uploadingFileName)?.deferred === deferred;
    // cancelled once its bytes were sent (cancelPreparedRichMessageMedia): nothing completes
    const assertCurrent = () => {
      if(!isCurrent()) throw makeError('UPLOAD_CANCELED');
    };
    try {
      const inputMedia = await this.uploadMediaFile({
        peerId,
        file,
        uploadingFileName,
        ...pickKeys(sendFileDetails, ['objectURL', 'thumb']),
        spoiler: metadata.attachType === 'photo' || metadata.attachType === 'video' ? sendFileDetails.spoiler : undefined,
        ...pickKeys(metadata, [
          'fileType',
          'apiFileName',
          'attachType',
          'attributes',
          'actionName'
        ]),
        // its progress goes where a sent message's does
        onUploadDeferred: (uploadFileDeferred) => {
          this.syncSentAndUploadPromises({sentDeferred: deferred, uploadFileDeferred, file});
        }
      });
      assertCurrent();
      const uploaded = await this.apiManager.invokeApi('messages.uploadMedia', {
        peer: this.appPeersManager.getInputPeerById(peerId),
        media: inputMedia
      });
      assertCurrent();
      // the server's media takes the local file over, as a sent message's does
      if(uploaded._ === 'messageMediaPhoto' && uploaded.photo?._ === 'photo' && metadata.photo) {
        this.updatePhoto(uploaded.photo, '' + metadata.photo.id);
      } else if(uploaded._ === 'messageMediaDocument' && uploaded.document?._ === 'document' && metadata.document) {
        this.updateDocument(uploaded.document, '' + metadata.document.id);
      }

      const result = this.getUploadedRichMessageMedia(metadata.attachType, uploaded, sendFileDetails.spoiler);
      this.forgetRichMessageMedia(uploadingFileName);
      deferred.resolve();
      return result;
    } catch(error) {
      if(isCurrent()) this.failRichMessageMedia(uploadingFileName, error as ApiError);
      throw error;
    }
  }

  private getUploadedRichMessageMedia(
    attachType: string,
    uploaded: MessageMedia,
    spoiler?: boolean
  ): UploadedRichMessageMedia {
    if(attachType === 'photo' && uploaded._ === 'messageMediaPhoto') {
      return {
        type: 'photo',
        photo: this.appPhotosManager.savePhoto(uploaded.photo),
        spoiler: spoiler || undefined
      };
    }
    if(attachType === 'video' && uploaded._ === 'messageMediaDocument') {
      return {
        type: 'video',
        document: this.appDocsManager.saveDoc(uploaded.document),
        spoiler: spoiler || undefined
      };
    }
    if(attachType === 'audio' && uploaded._ === 'messageMediaDocument') {
      return {
        type: 'audio',
        document: this.appDocsManager.saveDoc(uploaded.document)
      };
    }
    if(attachType === 'document' && uploaded._ === 'messageMediaDocument') {
      return {
        type: 'document',
        document: this.appDocsManager.saveDoc(uploaded.document)
      };
    }

    throw makeError('UNKNOWN', 'RICH_MESSAGE_MEDIA_UPLOAD_INVALID');
  }

  private runTempUpdateForMessageEdit(message: Message.message) {
    if(message.pFlags?.is_scheduled) {
      this.onUpdateNewScheduledMessage({
        _: 'updateNewScheduledMessage',
        message
      });
    } else {
      this.onUpdateEditMessage({
        _:  'updateEditMessage',
        message,
        pts: 0,
        pts_count: 0
      });
    }
  }

  private invokeEditMessageMedia({message, inputMedia, entities, scheduleDate, invertMedia}: InvokeEditMessageMediaArgs) {
    const sendEntities = this.getInputEntities(entities);

    const schedule_date = scheduleDate || (message.pFlags.is_scheduled ? message.date : undefined);
    return this.apiManager.invokeApi('messages.editMessage', {
      peer: this.appPeersManager.getInputPeerById(message.peerId),
      id: message.id,
      message: message.message,
      entities: sendEntities,
      media: inputMedia,
      schedule_date,
      invert_media: invertMedia
    }).then((updates) => {
      this.apiUpdatesManager.processUpdateMessage(updates);
    }, (error: ApiError) => {
      this.log.error('editMessage error:', error);

      this.revertMessageEdit(message);

      if(error?.type === 'MESSAGE_NOT_MODIFIED') {
        error.handled = true;
        return;
      }

      if(error?.type === 'MESSAGE_EMPTY') {
        error.handled = true;
      }

      throw error;
    }).finally(() => {
      this.pendingEditingMessages.delete(makeFullMid(message));
    });
  }

  private revertMessageEdit(message: Message.message) {
    const key = makeFullMid(message);
    const pending = this.pendingEditingMessages.get(key);
    if(!pending) return;

    pending.canceled = true;
    const pendingMessage = this.getMessageByPeer(message.peerId, message.mid);
    if(pendingMessage?._ === 'message') {
      this.releaseTemporaryMediaCache(pendingMessage.media);
    }

    this.runTempUpdateForMessageEdit(pending.originalMessage);

    this.pendingEditingMessages.delete(key);
  }

  public async transcribeAudio(message: Message.message, noPending?: boolean): Promise<MessagesTranscribedAudio> {
    if(this.isEphemeralMessage(message)) {
      throw makeError('MESSAGE_ID_INVALID');
    }

    const {id, peerId} = message;

    const process = (result: MessagesTranscribedAudio) => {
      this.apiUpdatesManager.processLocalUpdate({
        _: 'updateTranscribedAudio',
        msg_id: message.id,
        peer: this.appPeersManager.getOutputPeer(peerId),
        pFlags: result.pFlags,
        text: result.text,
        transcription_id: result.transcription_id
      });

      return result;
    };

    const key = `${peerId}_${message.mid}`;
    let promise: CancellablePromise<MessagesTranscribedAudio>;
    if(noPending) {
      promise = this.waitingTranscriptions.get(key);
      if(!promise) {
        this.waitingTranscriptions.set(key, promise = deferredPromise());
        promise.finally(() => {
          this.waitingTranscriptions.delete(key);
        }).catch(noop);
      }
    }

    const ret = this.apiManager.invokeApiSingleProcess({
      method: 'messages.transcribeAudio',
      params: {
        peer: this.appPeersManager.getInputPeerById(peerId),
        msg_id: id
      },
      processResult: process,
      processError: (error) => {
        if(error.type === 'TRANSCRIPTION_FAILED' || error.type === 'MSG_VOICE_MISSING') {
          process({
            _: 'messages.transcribedAudio',
            transcription_id: 0,
            text: '',
            pFlags: {}
          });
        }

        throw error;
      }
    });

    if(promise) {
      // * the update ends the wait; a request that fails without one (a flood wait, the network) ends it too
      ret.catch((error) => promise.reject(error));
    }

    return promise || ret;
  }

  /** Whether the message's transcription is finished and not rated yet (desktop's `HasRateTranscribeItem`) */
  public canRateTranscription(peerId: PeerId, mid: number) {
    const transcriptionId = this.transcriptionIds.get(`${peerId}_${mid}`);
    return !!transcriptionId && !this.ratedTranscriptionIds.has('' + transcriptionId);
  }

  /** Rates the message's transcription once: the session does not ask about it again */
  public rateTranscribedAudio(peerId: PeerId, mid: number, good: boolean) {
    const transcriptionId = this.transcriptionIds.get(`${peerId}_${mid}`);
    if(!this.canRateTranscription(peerId, mid)) {
      return Promise.resolve(false);
    }

    this.ratedTranscriptionIds.add('' + transcriptionId);
    return this.apiManager.invokeApi('messages.rateTranscribedAudio', {
      peer: this.appPeersManager.getInputPeerById(peerId),
      msg_id: getServerMessageId(mid),
      transcription_id: transcriptionId,
      good
    });
  }

  private getCommonThingsForSending() {
    return namedPromises({
      config: this.apiManager.getConfig(),
      appConfig: this.apiManager.getAppConfig()
    });
  }

  public async sendText(
    options: MessageSendingParams & Partial<{
      text: string,
      entities: MessageEntity[],
      viaBotId: BotId,
      queryId: string,
      resultId: string,
      noWebPage: boolean,
      replyMarkup: ReplyMarkup,
      clearDraft: boolean,
      invertMedia: boolean,
      richMessage: RichMessagePayload,
      webPage: WebPage,
      webPageOptions: Partial<{
        largeMedia: boolean,
        smallMedia: boolean,
        optional: boolean
      }>,
      // * a part of a longer text: text whatever it holds (a part that is a die alone is not sent as one)
      splitPart: boolean,
      // * text the user did not type (a bot's button label, a command clicked): sent as it is, its Markdown unread
      noMarkdown: boolean
    }>
  ): Promise<void> {
    let {peerId, text} = options;
    text ||= '';
    const richMessage = options.richMessage;
    const inputRichMessage = richMessage && this.resolveInputRichMessage(richMessage.input);
    const outputRichMessage = richMessage && this.resolveRichMessageOutput(inputRichMessage, richMessage.output);
    // * Markdown is read only in a text the user typed: not in an inline bot's result, a label sent as it is (noMarkdown),
    // * a rich message
    const parsesMarkdown = !options.viaBotId && !options.noMarkdown && !richMessage;
    if(!text.trim() && !richMessage && !options.suggestedPost?.changeMid) {
      return;
    }

    peerId = this.appPeersManager.getPeerMigratedTo(peerId) || peerId;
    options.peerId = peerId;
    const ephemeralContext = options.forceOrdinary ?
      options.ephemeral ? {drop: true} as EphemeralSendContext : undefined :
      this.getEphemeralSendContext(
        peerId,
        text,
        options.replyToMsgId,
        options.replyTo,
        options.ephemeral,
        options.ephemeralReceiverId,
        options.welcome
      );

    options.entities ??= [];
    options.webPageOptions ??= {};

    const {config, appConfig} = await this.checkSendOptions(options);

    if(inputRichMessage?._ === 'inputRichMessage') {
      this.assertRichMessagePostingAllowed(appConfig);
      const validation = this.getRichMessageValidation(inputRichMessage, appConfig);
      this.assertRichMessageValidation(validation);
    }

    if(ephemeralContext) {
      if(!('receiverId' in ephemeralContext) || options.scheduleDate) {
        return;
      }

      const {receiverId, replyTo: ephemeralReplyTo} = ephemeralContext;
      let entities = options.entities;
      if(parsesMarkdown) {
        [text, entities] = parseMarkdown(text, entities);
      }

      if(options.clearDraft) {
        this.appDraftsManager.clearDraft({
          peerId,
          threadId: options.threadId
        });
      }

      return this.sendEphemeralMessage({
        peerId,
        receiverId,
        welcome: ephemeralContext.welcome,
        // a rich message is its own content, as in an ordinary send
        message: richMessage ? '' : text,
        entities: richMessage ? undefined : this.getInputEntities(entities),
        media: richMessage ? undefined : this.getInputMediaWebPage(options),
        rich_message: inputRichMessage,
        // the link preview keeps the side of the text the user put it on, as it does for an
        // ordinary send (desktop sets the same flag from `webPage.invert`)
        invert_media: richMessage ? undefined : options.invertMedia || undefined,
        query_id: options.queryId,
        reply_markup: options.replyMarkup,
        reply_to: ephemeralReplyTo || options.replyTo
      }).then(noop);
    }

    // * a custom emoji whose emoticon is a die is sent as itself, as in tdesktop
    if(
      !richMessage &&
      !options.splitPart &&
      appConfig.emojies_send_dice?.includes(text.trim()) &&
      !options.entities.some((entity) => entity._ === 'messageEntityCustomEmoji')
    ) {
      return this.sendOther({
        ...options,
        inputMedia: {
          _: 'inputMediaDice',
          emoticon: text.trim()
        }
      });
    }

    const MAX_LENGTH = config.message_length_max;
    // * a bot's result goes by its id, whole: each part of it would ask for all of it again
    const splitted = richMessage || options.viaBotId ? [text] : splitStringByLength(text, MAX_LENGTH);
    text = splitted[0];
    if(splitted.length > 1) {
      if(options.webPage?._ === 'webPage' && !text.includes(options.webPage.url)) {
        delete options.webPage;
      }
    }

    peerId = this.appPeersManager.getPeerMigratedTo(peerId) || peerId;

    const originalEntities = richMessage ? undefined : options.entities;
    let entities = splitted.length > 1 && originalEntities?.length ?
      sliceMessageEntities(originalEntities, 0, text.length) :
      originalEntities;
    // * the part's own entities as they come, to send it again with: parseMarkdown moves the ones it is given
    const partEntities = copy(entities);
    if(parsesMarkdown) {
      [text, entities] = parseMarkdown(text, entities);
    }

    const sendEntities = richMessage ? undefined : this.getInputEntities(entities);

    const message = this.generateOutgoingMessage(peerId, options);
    message.entities = richMessage ? undefined : entities;
    message.message = richMessage ? '' : text;
    message.rich_message = outputRichMessage;

    const isChannel = this.appPeersManager.isChannel(peerId);

    const webPageSend = richMessage ? {} : this.generateOutgoingWebPage(message, options);

    const toggleError = (error?: ApiError, repayRequest?: RepayRequest) => {
      this.onMessagesSendError([message], error, repayRequest);
      this.rootScope.dispatchEvent('messages_pending');
    };

    const paidStars = options.confirmedPaymentResult?.starsAmount || undefined;

    message.send = () => {
      toggleError();
      const sentRequestOptions: PendingAfterMsg = {};
      if(this.pendingAfterMsgs[peerId]) {
        sentRequestOptions.afterMessageId = this.pendingAfterMsgs[peerId].messageId;
      }

      const sendAs = options.sendAsPeerId ? this.appPeersManager.getInputPeerById(options.sendAsPeerId) : undefined
      const inputPeer = this.appPeersManager.getInputPeerById(peerId);
      const replyTo = options.replyTo;
      let apiPromise: any;
      if(options.viaBotId) {
        apiPromise = this.apiManager.invokeApiAfter('messages.sendInlineBotResult', {
          peer: inputPeer,
          random_id: message.random_id,
          reply_to: replyTo,
          query_id: options.queryId,
          id: options.resultId,
          clear_draft: options.clearDraft,
          schedule_date: options.scheduleDate || undefined,
          silent: options.silent,
          send_as: sendAs,
          allow_paid_stars: paidStars
        }, sentRequestOptions);
      } else {
        let media: InputMedia | undefined;
        if(options.suggestedPost?.changeMid) {
          const changingMessage = this.getMessageByPeer(peerId, options.suggestedPost.changeMid);
          if(changingMessage?._ === 'message')
            media = makeMessageMediaInputForSuggestedPost(changingMessage.media)
        }

        const commonOptions: Partial<MessagesSendMessage | MessagesSendMedia> = {
          peer: inputPeer,
          message: richMessage ? '' : text,
          random_id: message.random_id,
          reply_to: replyTo,
          entities: sendEntities,
          clear_draft: options.clearDraft,
          schedule_date: options.scheduleDate || undefined,
          schedule_repeat_period: options.scheduleRepeatPeriod || undefined,
          silent: options.silent,
          send_as: sendAs,
          update_stickersets_order: options.updateStickersetOrder,
          invert_media: richMessage ? undefined : options.invertMedia,
          effect: options.effect,
          allow_paid_stars: paidStars,
          suggested_post: message.suggested_post,
          media: richMessage ? undefined : media
        };

        const mergedOptions: MessagesSendMessage | MessagesSendMedia = {
          ...commonOptions as any,
          ...(richMessage ? {
            no_webpage: true,
            rich_message: inputRichMessage
          } : webPageSend)
        };

        // * an expired reference of its media is renewed and it goes once more within the same request, which a send
        // * after it in the chat waits for (InvokeApiOptions.renewFileReference)
        if(inputRichMessage?._ === 'inputRichMessage') {
          sentRequestOptions.renewFileReference = () => this.refreshInputRichMessageReferences(inputRichMessage);
        }

        apiPromise = this.apiManager.invokeApiAfter(
          richMessage || (!options.webPage && !media) ? 'messages.sendMessage' : 'messages.sendMedia',
          mergedOptions,
          sentRequestOptions
        );
      }

      this.pendingAfterMsgs[peerId] = sentRequestOptions;

      return apiPromise.then((updates: Updates) => {
        if(updates._ === 'updateShortSentMessage') {
          // * fix copying object with promise
          const promise = message.promise;
          delete message.promise;
          const newMessage = copy(message);
          defineNotNumerableProperties(message, ['promise']);
          message.promise = promise;

          newMessage.date = updates.date;
          newMessage.id = updates.id;
          newMessage.media = updates.media;
          newMessage.entities = updates.entities;
          newMessage.ttl_period = updates.ttl_period;
          this.wrapMessageEntities(newMessage);
          if(updates.pFlags.out) {
            newMessage.pFlags.out = true;
          }

          // * override with new updates
          const {pts, pts_count} = updates;

          this.apiUpdatesManager.processLocalUpdate({
            _: 'updateMessageID',
            random_id: message.random_id,
            id: newMessage.id
          });

          this.apiUpdatesManager.processLocalUpdate({
            _: options.scheduleDate ? 'updateNewScheduledMessage' : (isChannel ? 'updateNewChannelMessage' : 'updateNewMessage'),
            message: newMessage,
            pts,
            pts_count
          });

          updates = undefined;
        } else if((updates as Updates.updates).updates) {
          (updates as Updates.updates).updates.forEach((update) => {
            if(update._ === 'updateDraftMessage') {
              update.local = true;
            }
          });
        }

        if(updates) {
          this.apiUpdatesManager.processUpdateMessage(updates);
        }

        // * a message confirmed by updateShortSentMessage has no updates to process, and costs its stars all the same
        this.apiUpdatesManager.processPaidMessageUpdate({
          paidStars,
          reservationId: options.confirmedPaymentResult?.reservationId
        });

        message.promise.resolve();
      }, (error: ApiError) => {
        const repayRequest = this.repayRequestHandler.tryRegisterRequest({
          error,
          messageCount: 1,
          repayCallback: (override) => {
            this.cancelPendingMessage(message.random_id);
            // * this part alone: the parts after it are sent again by their own requests
            this.sendText({
              ...options,
              text: splitted[0],
              entities: partEntities,
              splitPart: options.splitPart || splitted.length > 1,
              ...override
            })
          },
          paidStars,
          reservationId: options.confirmedPaymentResult?.reservationId
        });

        toggleError(error, repayRequest);
        message.promise.reject(error);
        throw error;
      }).finally(() => {
        if(this.pendingAfterMsgs[peerId] === sentRequestOptions) {
          delete this.pendingAfterMsgs[peerId];
        }
      });
    };

    this.beforeMessageSending(message, {
      isScheduled: !!options.scheduleDate || undefined,
      threadId: options.threadId,
      replyToMsgId: options.replyToMsgId,
      clearDraft: options.clearDraft,
      sequential: true,
      confirmedPaymentResult: options.confirmedPaymentResult
    });

    const promises: ReturnType<AppMessagesManager['sendText']>[] = [message.promise];
    let partOffset = splitted[0].length;
    for(let i = 1; i < splitted.length; ++i) {
      promises.push(this.sendText({
        ...options,
        peerId,
        splitPart: true,
        text: splitted[i],
        entities: originalEntities?.length ? sliceMessageEntities(originalEntities, partOffset, splitted[i].length) : undefined
      }));
      partOffset += splitted[i].length;
    }

    return Promise.all(promises).then(noop);
  }

  public async sendFile(options: SendFileArgs) {
    if(options.stars && options.isAnimated) {
      // * paid media can only contain photos and plain videos, the server rejects
      // * animated documents with EXTENDED_MEDIA_TYPE_INVALID — send the GIF as a silent video
      options = {...options, isAnimated: false};
    }

    let file = options.file;
    let {peerId} = options;
    peerId = this.appPeersManager.getPeerMigratedTo(peerId) || peerId;
    options.peerId = peerId;
    const ephemeralContext = options.forceOrdinary ?
      options.ephemeral ? {drop: true} as EphemeralSendContext : undefined :
      this.getEphemeralSendContext(
        peerId,
        options.caption || '',
        options.replyToMsgId,
        options.replyTo,
        options.ephemeral,
        options.ephemeralReceiverId,
        options.welcome
      );

    await this.checkSendOptions(options);
    if(ephemeralContext && (!('receiverId' in ephemeralContext) || options.scheduleDate)) {
      return;
    }

    const activeEphemeralContext = ephemeralContext && 'receiverId' in ephemeralContext ?
      ephemeralContext :
      undefined;
    if(activeEphemeralContext) {
      options = {
        ...options,
        stars: undefined,
        confirmedPaymentResult: undefined
      };
    }

    const isDocument = !(file instanceof File) && !(file instanceof Blob);
    if(isDocument) {
      file = this.appDocsManager.getDoc((file as MyDocument).id) || file;
    }

    const hadMessageBefore = !!options.groupedMessage;
    const message = options.groupedMessage || this.generateOutgoingMessage(peerId, options);
    // an ephemeral media send shows a placeholder while it uploads, as desktop's local sending
    // item does, and the echo of the send replaces it. It reads as what it becomes: an ephemeral
    // message only visible to its bot (`ephemeral_id` 0 — it has no server id yet), or a welcome
    // template, which sits in the welcome section and comes from the chat
    const ephemeralPlaceholder = !!activeEphemeralContext && !hadMessageBefore;
    const isWelcome = !!activeEphemeralContext?.welcome;
    if(ephemeralPlaceholder && isWelcome) {
      message.pFlags.welcome_template = true;
      message.from_id = message.peer_id;
    } else if(ephemeralPlaceholder) {
      message.pFlags.ephemeral = true;
      (message as MyEphemeralMessage).ephemeral_id = 0;
      (message as MyEphemeralMessage).ephemeral_receiver_id = activeEphemeralContext.receiverId;
    }

    let caption = options.caption || '';

    let entities = options.entities || [];
    if(caption) {
      [caption, entities] = parseMarkdown(caption, entities);
    }

    const mediaTempId = options.mediaTempId ?? message.id;

    const documentAndMeta = this.makeDocumentAndMetaForSendingFile({
      mediaTempId,
      isDocument,
      file,
      entities,
      ...pickKeys(options, [
        'strippedBytes',
        'isVoiceMessage',
        'width',
        'height',
        'objectURL',
        'objectURLBlob',
        'waveform',
        'duration',
        'isMedia',
        'isRoundMessage',
        'noSound',
        'thumb',
        'isAnimated',
        'audioTitle',
        'audioPerformer'
      ])
    });

    const {
      document,
      apiFileName,
      actionName,
      photo,
      fileType,
      mediaUnread,
      attributes
    } = documentAndMeta;

    const {
      attachType
    } = documentAndMeta;

    if(message && mediaUnread) {
      message.pFlags.media_unread = true;
    }

    this.log('sendFile', file, fileType);
    this.log('sendFile', attachType, apiFileName, file.type, options);

    const sentDeferred = deferredPromise<InputMedia>();

    const media: MessageMedia = {
      _: photo && !isDocument ? 'messageMediaPhoto' : 'messageMediaDocument',
      pFlags: {
        ...(options.spoiler ? {spoiler: true} : {})
      },
      photo,
      document: isDocument ? file as Document.document : document
    };

    if(!isDocument) {
      defineNotNumerableProperties(media as any, ['promise']);
      (media as any).promise = sentDeferred;
    }

    const sendEntities = this.getInputEntities(entities);

    const uploadingFileName = !isDocument ? getFileNameForUpload(file as File | Blob) : undefined;
    if(uploadingFileName) {
      this.uploadFilePromises[uploadingFileName] = sentDeferred;
    }

    if(!hadMessageBefore) {
      if(options.invertMedia) {
        message.pFlags.invert_media = true;
      }

      message.entities = entities;
      message.message = caption;
      message.media = media;
      message.uploadingFileName = uploadingFileName ? [uploadingFileName] : undefined;

      if(options.stars && !options.isGroupedItem) {
        message.media = this.generateOutgoingPaidMedia([message], options.stars);
      }
    }

    const toggleError = (error?: ApiError, repayRequest?: RepayRequest) => {
      if(activeEphemeralContext) {
        if(error) {
          this.log.error('ephemeral media send error:', error);
        }

        return;
      }

      this.onMessagesSendError([message], error, repayRequest);
      this.rootScope.dispatchEvent('messages_pending');
    };

    let uploaded = false,
      uploadPromise: ReturnType<ApiFileManager['upload']>,
      thumbUpload: CancellablePromise<InputFile>;

    const upload = () => {
      if(isDocument) {
        let inputMedia: InputMedia = {
          _: 'inputMediaDocument',
          id: getDocumentInput(file as MyDocument),
          pFlags: pickKeys((media as MessageMedia.messageMediaDocument).pFlags, ['spoiler'])
        };

        if(options.stars && !options.isGroupedItem) {
          inputMedia = {
            _: 'inputMediaPaidMedia',
            extended_media: [inputMedia],
            stars_amount: '' + options.stars
          };
        }

        sentDeferred.resolve(inputMedia);
      } else if(file instanceof File || file instanceof Blob) {
        const load = () => {
          if(!uploaded || message?.error) {
            uploaded = false;

            uploadPromise = this.apiFileManager.upload({file, fileName: uploadingFileName});
            uploadPromise.catch((err) => {
              if(uploaded) {
                return;
              }

              this.log('cancelling upload', media);

              message && this.cancelPendingMessage(message.random_id);
              if(!activeEphemeralContext) {
                this.setTyping(peerId, {_: 'sendMessageCancelAction'}, undefined, options.threadId).catch(noop);
              }
              sentDeferred.reject(err);
            });

            uploadPromise.addNotifyListener((progress: Progress) => {
              /* if(DEBUG) {
                this.log('upload progress', progress);
              } */

              const percents = Math.max(1, Math.floor(100 * progress.done / progress.total));
              // an ephemeral send is nobody else's business: the chat is not told of the upload
              if(actionName && !activeEphemeralContext) {
                this.sendUploadAction(peerId, options.threadId, {_: actionName, progress: percents | 0});
              }
              sentDeferred.notifyAll(progress);
            });

            sentDeferred.notifyAll({done: 0, total: file.size});
          }

          let thumbUploadPromise: ReturnType<typeof this.uploadThumbAndCover>;
          if(this.canUploadThumb(attachType) && options.thumb?.blob) {
            thumbUploadPromise = this.uploadThumbAndCover({
              blob: options.thumb.blob,
              isCover: !!options.thumb.isCover,
              peer: this.appPeersManager.getInputPeerById(peerId),
              onUploadPromise: (promise) => thumbUpload = promise
            });
            // * waited for only once the file is up: the file's failure or cancel below calls it off unread
            thumbUploadPromise.catch(noop);
          }

          uploadPromise && uploadPromise.then(async(inputFile) => {
            /* if(DEBUG) {
              this.log('appMessagesManager: sendFile uploaded:', inputFile);
            } */

            (inputFile as InputFile.inputFile).name = apiFileName;
            uploaded = true;
            let inputMedia: InputMedia;
            switch(attachType) {
              case 'photo':
                inputMedia = {
                  _: 'inputMediaUploadedPhoto',
                  file: inputFile,
                  pFlags: {
                    spoiler: options.spoiler || undefined
                  }
                };
                break;

              default:
                inputMedia = {
                  _: 'inputMediaUploadedDocument',
                  file: inputFile,
                  mime_type: fileType,
                  pFlags: {
                    force_file: actionName === 'sendMessageUploadDocumentAction' || undefined,
                    spoiler: options.spoiler || undefined,
                    // * the server rejects a silent paid video without this flag
                    // * (it classifies it as a GIF): EXTENDED_MEDIA_TYPE_INVALID
                    nosound_video: (options.stars && attachType === 'video') || undefined
                    // nosound_video: options.noSound ? true : undefined
                  },
                  attributes
                };
            }

            if(thumbUploadPromise) {
              try {
                const thumbUploadResult = await thumbUploadPromise;
                assumeType<InputMedia.inputMediaUploadedDocument>(inputMedia);

                inputMedia.thumb = thumbUploadResult.file;
                inputMedia.video_cover = thumbUploadResult.coverPhoto;
              } catch(err) {
                this.log.error('sendFile thumb upload error:', err);
              }
            }

            // * the thumbnail and the cover above are the document's, inside the paid media as in a paid album
            if(options.stars && !options.isGroupedItem) {
              inputMedia = {
                _: 'inputMediaPaidMedia',
                extended_media: [inputMedia],
                stars_amount: '' + options.stars
              };
            }

            sentDeferred.resolve(inputMedia);
          }, (error: ApiError) => {
            // * the thumbnail (and the cover it makes) goes nowhere without the file: its upload cancelled or failed stops it
            // * (one refused before it began has nothing to cancel)
            thumbUpload?.cancel?.();

            if(activeEphemeralContext && error?.type !== 'UPLOAD_CANCELED') {
              this.registerEphemeralRetry(peerId, {
                type: 'file',
                options
              });
            }

            // * the upload's catch above called the send off and took the message away: marked failed now, it would
            // * come back into the chat's storage, and the tab's, as a message that is not there
            if(message && !this.pendingByRandomId[message.random_id]) {
              return;
            }

            toggleError(error);
          });

          return sentDeferred;
        };

        if(options.isGroupedItem) {
          load();
        } else {
          let canceledWhileQueued = false;
          const cancelQueued = () => {
            canceledWhileQueued = true;
            this.queuedFileSends.delete(uploadingFileName);
            message && this.cancelPendingMessage(message.random_id);
            sentDeferred.reject(makeError('UPLOAD_CANCELED'));
          };

          if(uploadingFileName) {
            this.queuedFileSends.set(uploadingFileName, cancelQueued);
          }

          this.sendSmthLazyLoadQueue.push({
            load: () => {
              if(this.queuedFileSends.get(uploadingFileName) === cancelQueued) {
                this.queuedFileSends.delete(uploadingFileName);
              }

              // * its upload was canceled before its turn came: nothing is uploaded, nothing is sent
              return canceledWhileQueued ? Promise.resolve() : load();
            }
          });
        }
      }

      return sentDeferred;
    };

    if(!hadMessageBefore && !options.confirmedPaymentResult?.canUndo) {
      message.send = upload;
    }

    if(!hadMessageBefore) this.beforeMessageSending(message, {
      isGroupedItem: options.isGroupedItem,
      isScheduled: !!options.scheduleDate || undefined,
      threadId: options.threadId,
      replyToMsgId: options.replyToMsgId,
      clearDraft: options.clearDraft,
      processAfter: options.processAfter,
      noOutgoingMessage: !!activeEphemeralContext && !ephemeralPlaceholder,
      // an ephemeral message never becomes the chat's last message
      keepOutOfDialog: ephemeralPlaceholder,
      isWelcome: ephemeralPlaceholder && isWelcome
    });

    if(!options.isGroupedItem) {
      const paidStars = options.confirmedPaymentResult?.starsAmount || undefined;

      const invokeSend = (inputMedia: Awaited<typeof sentDeferred>) => {
        if(activeEphemeralContext) {
          // its placeholder was deleted while it uploaded: the send is off
          if(ephemeralPlaceholder && !this.pendingByRandomId[message.random_id]) {
            return Promise.resolve();
          }

          return this.sendEphemeralMessage({
            peerId,
            receiverId: activeEphemeralContext.receiverId,
            welcome: activeEphemeralContext.welcome,
            message: caption,
            entities: sendEntities,
            media: inputMedia,
            // the caption above the media, as desktop sends it for ephemeral media
            invert_media: options.invertMedia || undefined,
            reply_to: activeEphemeralContext.replyTo || options.replyTo,
            randomId: message.random_id
          }).then(noop).finally(() => {
            // the echo of the send stands in its place now, or the send failed and says so
            if(ephemeralPlaceholder) {
              this.cancelPendingMessage(message.random_id);
            }
          });
        }

        return this.apiManager.invokeApi('messages.sendMedia', {
          background: options.background,
          peer: this.appPeersManager.getInputPeerById(peerId),
          media: inputMedia,
          message: caption,
          random_id: message.random_id,
          reply_to: options.replyTo,
          schedule_date: options.scheduleDate,
          schedule_repeat_period: options.scheduleRepeatPeriod || undefined,
          silent: options.silent,
          entities: sendEntities,
          clear_draft: options.clearDraft,
          send_as: options.sendAsPeerId ? this.appPeersManager.getInputPeerById(options.sendAsPeerId) : undefined,
          update_stickersets_order: options.updateStickersetOrder,
          invert_media: options.invertMedia,
          effect: options.effect,
          allow_paid_stars: paidStars,
          suggested_post: message.suggested_post
        }).then((updates) => {
          this.apiUpdatesManager.processUpdateMessage(updates)
          this.apiUpdatesManager.processPaidMessageUpdate({
            paidStars,
            reservationId: options.confirmedPaymentResult?.reservationId
          });
        });
      };

      const send = () => {
        sentDeferred.then((inputMedia) => {
          if(!activeEphemeralContext) {
            this.setTyping(peerId, {_: 'sendMessageCancelAction'}, undefined, options.threadId);
          }

          let promise: Promise<void>;
          if(inputMedia._ === 'inputMediaDocument') {
            promise = this.apiFileManager.invokeApiWithReference({
              context: inputMedia.id as InputDocument.inputDocument,
              callback: () => invokeSend(inputMedia)
            });
          } else {
            promise = invokeSend(inputMedia);
          }

          return promise.catch((error: ApiError) => {
            // an ephemeral send already said it failed (its retry toast) and took its placeholder
            // away; nothing awaits this chain, so a rethrow would only be an unhandled rejection
            if(activeEphemeralContext) {
              toggleError(error);
              return;
            }

            if(attachType === 'photo' &&
              (error.type === 'PHOTO_INVALID_DIMENSIONS' ||
              error.type === 'PHOTO_SAVE_FILE_INVALID')) {
              // The server rejected the photo (e.g. oversized after editing). The
              // photo->document auto-fallback that used to live here never actually
              // re-sent — by this point the upload deferred is already settled and
              // send() isn't re-invoked — so the message was left silently stuck
              // with no error. Surface the error on the bubble instead.
              error.handled = true;
              toggleError(error);
              throw error;
            }

            const repayRequest = this.repayRequestHandler.tryRegisterRequest({
              error,
              messageCount: 1,
              paidStars,
              repayCallback: (override) => {
                this.cancelPendingMessage(message.random_id, true);
                return this.sendFile({...options, ...override}).finally(() => {
                  this.releaseTemporaryMediaCache(message.media);
                });
              },
              reservationId: options.confirmedPaymentResult?.reservationId
            });

            toggleError(error, repayRequest);
            throw error;
          });
        }, noop); // * an upload that failed or was canceled has called the send off itself

        const messagePromise = message.promise as CancellablePromise<void>;
        sentDeferred.then(
          () => messagePromise.resolve(),
          (err) => messagePromise.reject(err)
        );
      };

      if(options.confirmedPaymentResult?.canUndo) {
        upload();

        this.paidMessagesQueue.add(peerId, {
          send,
          cancel: () => {
            this.cancelPendingMessage(message.random_id);
            (message.promise as CancellablePromise<void>)?.reject();
            // * the file goes nowhere now: its upload stops, or never starts if it still waits its turn, and so does its
            // * thumbnail's. Going on, they told the chat a file was being sent, and held the files sent after it back -
            // * its turn is over at once, whatever is still on its way (a cover being made). Nobody awaits it any more
            sentDeferred.catch(noop);
            uploadingFileName && this.apiFileManager.cancelDownload(uploadingFileName);
            thumbUpload?.cancel?.();
            sentDeferred.reject(makeError('UPLOAD_CANCELED'));
          }
        });
      } else {
        send();
      }
    }

    const ret: {
      message: typeof message,
      promise: typeof sentDeferred,
      send: typeof upload,
      media: typeof media,
      uploadingFileName: typeof uploadingFileName
    } = {
      message,
      media,
      uploadingFileName
    } as any;

    defineNotNumerableProperties(ret, ['promise', 'send']);
    ret.promise = sentDeferred;
    ret.send = upload;

    return ret;
  }

  public makeDocumentAndMetaForSendingFile(args: MakeDocumentAndMetaForSendingFileArgs) {
    const {file, isDocument, mediaTempId} = args;

    let attachType: SendingAttachType, apiFileName: string;
    let mediaUnread: boolean;

    const fileType = (file as Document.document).mime_type || file.type;
    const fileName = file instanceof File ? file.name : '';

    const attributes: DocumentAttribute[] = [];

    const isPhoto = getEnvironment().IMAGE_MIME_TYPES_SUPPORTED.has(fileType);

    const strippedPhotoSize: PhotoSize.photoStrippedSize = args.strippedBytes && {
      _: 'photoStrippedSize',
      bytes: args.strippedBytes,
      type: 'i'
    };

    let photo: MyPhoto, document: MyDocument;

    let actionName: Extract<SendMessageAction['_'], 'sendMessageUploadAudioAction' | 'sendMessageUploadDocumentAction' | 'sendMessageUploadPhotoAction' | 'sendMessageUploadVideoAction'>;

    if(isDocument) { // maybe it's a sticker or gif
      attachType = 'document';
      apiFileName = '';
    } else if(!args.forceFile && (fileType.indexOf('audio/') === 0 || ['video/ogg'].indexOf(fileType) >= 0)) {
      attachType = 'audio';
      apiFileName = 'audio.' + (fileType.split('/')[1] === 'ogg' ? 'ogg' : 'mp3');
      actionName = 'sendMessageUploadAudioAction';

      if(args.isVoiceMessage) {
        attachType = 'voice';
        mediaUnread = true;
      }

      const attribute: DocumentAttribute.documentAttributeAudio = {
        _: 'documentAttributeAudio',
        pFlags: {
          voice: args.isVoiceMessage || undefined
        },
        waveform: args.waveform,
        duration: args.duration ?? 0
      };

      if(!args.isVoiceMessage) {
        attribute.title = args.audioTitle;
        attribute.performer = args.audioPerformer;
      }

      attributes.push(attribute);
    } else if(!args.isMedia || args.forceFile) {
      attachType = 'document';
      apiFileName = 'document.' + fileType.split('/')[1];
      actionName = 'sendMessageUploadDocumentAction';
    } else if(isPhoto) {
      attachType = 'photo';
      apiFileName = 'photo.' + fileType.split('/')[1];
      actionName = 'sendMessageUploadPhotoAction';

      const photoSize = {
        _: 'photoSize',
        w: args.width,
        h: args.height,
        type: THUMB_TYPE_FULL,
        location: null,
        size: file.size
      } as PhotoSize.photoSize;

      photo = {
        _: 'photo',
        id: mediaTempId,
        sizes: [photoSize],
        w: args.width,
        h: args.height
      } as any;

      if(strippedPhotoSize) {
        photo.sizes.unshift(strippedPhotoSize);
      }

      this.thumbsStorage.setCacheContextBlob(
        photo,
        photoSize.type,
        file as Blob,
        file.size,
        undefined,
        true
      );

      photo = this.appPhotosManager.savePhoto(photo);
    } else if(getEnvironment().VIDEO_MIME_TYPES_SUPPORTED.has(fileType as VIDEO_MIME_TYPE)) {
      attachType = 'video';
      apiFileName = 'video.mp4';
      actionName = 'sendMessageUploadVideoAction';

      const videoAttribute: DocumentAttribute.documentAttributeVideo = {
        _: 'documentAttributeVideo',
        pFlags: {
          round_message: args.isRoundMessage || undefined,
          supports_streaming: true
        },
        duration: args.duration,
        w: args.width,
        h: args.height
      };

      attributes.push(videoAttribute);

      // * must follow after video attribute
      if(args.isAnimated) {
        attributes.push({
          _: 'documentAttributeAnimated'
        });
      }
    } else {
      attachType = 'document';
      apiFileName = 'document.' + fileType.split('/')[1];
      actionName = 'sendMessageUploadDocumentAction';
    }

    attributes.push({_: 'documentAttributeFilename', file_name: fileName || apiFileName});

    if(
      (['document', 'video', 'audio', 'voice'] as (typeof attachType)[]).includes(attachType) &&
      !isDocument
    ) {
      const thumbs: PhotoSize[] = [];
      document = {
        _: 'document',
        id: mediaTempId,
        duration: args.duration,
        attributes,
        w: args.width,
        h: args.height,
        thumbs,
        mime_type: fileType,
        size: file.size
      } as any;

      const objectURLBlob = args.objectURLBlob || (args.objectURL && file as Blob);
      if(objectURLBlob) {
        this.thumbsStorage.setCacheContextBlob(
          document,
          undefined,
          objectURLBlob,
          objectURLBlob.size,
          undefined,
          true
        );
      }

      let thumb: PhotoSize.photoSize;
      if(isPhoto) {
        attributes.push({
          _: 'documentAttributeImageSize',
          w: args.width,
          h: args.height
        });

        thumb = {
          _: 'photoSize',
          w: args.width,
          h: args.height,
          type: THUMB_TYPE_FULL,
          size: file.size
        };
      } else if(this.canUploadThumb(attachType)) {
        if(args.thumb) {
          thumb = {
            _: 'photoSize',
            w: args.thumb.size.width,
            h: args.thumb.size.height,
            type: 'local-thumb',
            size: args.thumb.blob.size
          };

          this.thumbsStorage.setCacheContextBlob(
            document,
            thumb.type,
            args.thumb.blob,
            thumb.size,
            undefined,
            true
          );
        }
      }

      if(thumb) {
        thumbs.push(thumb);
      }

      if(strippedPhotoSize) {
        thumbs.unshift(strippedPhotoSize);
      }

      /* if(thumbs.length) {
        const thumb = thumbs[0] as PhotoSize.photoSize;
        const docThumb = appPhotosManager.getDocumentCachedThumb(document.id);
        docThumb.downloaded = thumb.size;
        docThumb.url = thumb.url;
      } */

      document = this.appDocsManager.saveDoc(document);
    }

    return {
      document,
      apiFileName,
      actionName,
      attachType,
      photo,
      fileType,
      mediaUnread,
      attributes
    };
  }

  // * a video's frame and a track's album cover go up as the document's thumbnail
  private canUploadThumb(attachType: SendingAttachType) {
    return attachType === 'video' || attachType === 'audio';
  }

  private async uploadThumbAndCover({blob, isCover, peer, onUploadPromise}: UploadThumbAndCoverArgs) {
    const promise = this.apiFileManager.upload({file: blob});
    onUploadPromise?.(promise);

    const file = await promise;

    if(!isCover) return {file};

    try {
      const coverPhoto = await this.uploadVideoCover({file, peer});
      return {file, coverPhoto};
    } catch(err) {
      this.log.error('uploadVideoCover error:', err);
    }

    return {file};
  }

  private async uploadVideoCover({file, peer}: UploadVideoCoverArgs) {
    const media: InputMedia.inputMediaUploadedPhoto = {
      _: 'inputMediaUploadedPhoto',
      file,
      pFlags: {}
    };

    const messageMedia = await this.apiManager.invokeApi('messages.uploadMedia', {peer, media});

    if(messageMedia._ !== 'messageMediaPhoto') throw new Error('Uploaded video cover is not a photo');

    const photo = this.appPhotosManager.savePhoto(messageMedia.photo);

    return getPhotoInput(photo);
  }

  public async sendGrouped(options: MessageSendingParams & {
    isMedia?: boolean,
    entities?: MessageEntity[],
    caption?: string,
    sendFileDetails: SendFileDetails[],
    clearDraft?: boolean,
    stars?: number
  }) {
    let {peerId} = options;
    peerId = this.appPeersManager.getPeerMigratedTo(peerId) || peerId;
    options.peerId = peerId;
    const ephemeralContext = options.forceOrdinary ?
      options.ephemeral ? {drop: true} as EphemeralSendContext : undefined :
      this.getEphemeralSendContext(
        peerId,
        options.caption || '',
        options.replyToMsgId,
        options.replyTo,
        options.ephemeral,
        options.ephemeralReceiverId,
        options.welcome
      );

    await this.checkSendOptions(options);
    if(ephemeralContext && (!('receiverId' in ephemeralContext) || options.scheduleDate)) {
      return;
    }
    const activeEphemeralContext = ephemeralContext && 'receiverId' in ephemeralContext ?
      ephemeralContext :
      undefined;
    if(activeEphemeralContext) {
      options = {
        ...options,
        stars: undefined,
        confirmedPaymentResult: undefined
      };
    }

    if(!options.sendFileDetails.length) {
      return;
    }

    if(activeEphemeralContext) {
      if(options.sendFileDetails.length > 1 && !activeEphemeralContext.replyTo) {
        return;
      }

      return this.sendFile({...options, ...options.sendFileDetails[0]});
    }

    if(options.sendFileDetails.length === 1) {
      return this.sendFile({...options, ...options.sendFileDetails[0]});
    }

    let caption = options.caption || '';
    let entities = options.entities || [];
    if(caption) {
      [caption, entities] = parseMarkdown(caption, entities);
    }

    const sendEntities = this.getInputEntities(entities);

    const log = this.log.bindPrefix('sendGrouped');
    log(options);

    const groupId = options.stars ? undefined : '' + ++this.groupedTempId;

    const callbacks: Array<() => void> = [];
    const processAfter = (cb: () => void) => {
      callbacks.push(cb);
    };

    let firstResult: ReturnType<AppMessagesManager['sendFile']>;
    const isSingleMessageForAlbum = !!options.stars;
    const preserveMediaTempId = this.mediaTempId;
    if(isSingleMessageForAlbum) {
      // * the files reserve their ids at once: finalizing the album reads them as following each other
      this.mediaTempId += options.sendFileDetails.length;
    }

    const _results = options.sendFileDetails.map(async(details, idx) => {
      // * a paid album is one message, made by the first file: the others are its media and go into it,
      // * so they wait for it (sendFile awaits before it makes a message)
      const groupedMessage = isSingleMessageForAlbum && idx ? (await firstResult).message : undefined;
      const o: Parameters<AppMessagesManager['sendFile']>[0] = {
        peerId,
        isGroupedItem: true,
        isMedia: options.isMedia,
        scheduleDate: options.scheduleDate,
        silent: options.silent,
        replyToMsgId: options.replyToMsgId,
        replyTo: options.replyTo,
        replyToStoryId: options.replyToStoryId,
        replyToQuote: options.replyToQuote,
        threadId: options.threadId,
        sendAsPeerId: options.sendAsPeerId,
        mediaTempId: isSingleMessageForAlbum ? preserveMediaTempId + idx : undefined,
        groupedMessage,
        groupId,
        stars: options.stars,
        processAfter,
        ...details
      };

      if(idx === 0) {
        o.caption = caption;
        o.entities = entities;
        o.effect = options.effect;
      }

      const promise = this.sendFile(o);
      if(idx === 0) {
        firstResult = promise;
      }

      const result = await promise;
      if(idx === 0) {
        result.message.paid_message_stars = options.confirmedPaymentResult?.starsAmount;
      }

      return result;
    });
    const results = await Promise.all(_results);

    if(options.stars) {
      const message = results[0].message;
      message.media = this.generateOutgoingPaidMedia(results, options.stars);
      this.mediaTempMap[message.id] = preserveMediaTempId;
      message.uploadingFileName = results.map(({uploadingFileName}) => uploadingFileName);
    }

    if(options.clearDraft) {
      callbacks.push(() => {
        this.appDraftsManager.clearDraft({peerId, threadId: options.threadId, monoforumThreadId: options.replyToMonoforumPeerId});
      });
    }

    callbacks.forEach((callback) => {
      callback();
    });

    // * test pending
    if(DO_NOT_SEND_MESSAGES) {
      return;
    }

    const toggleError = (message: Message.message, error?: ApiError, repayRequest?: RepayRequest) => {
      if(message.error === error) {
        return;
      }

      if(activeEphemeralContext) {
        if(error) {
          log.error('ephemeral media send error:', error);
        }

        return;
      }

      // * a send called off meanwhile (a paid album undone while its files upload) has taken its messages away:
      // * marked failed now, they would come back into the chat's storage, and the tab's, as messages that are not there
      if(!this.pendingByRandomId[message.random_id]) {
        return;
      }

      this.onMessagesSendError([message], error, repayRequest);
      this.rootScope.dispatchEvent('messages_pending');
    };

    const inputPeer = this.appPeersManager.getInputPeerById(peerId);
    const invoke = (multiMedia: InputSingleMedia[]) => {
      this.setTyping(peerId, {_: 'sendMessageCancelAction'}, undefined, options.threadId);

      const deferred = deferredPromise<void>();
      this.sendSmthLazyLoadQueue.push({
        load: () => {
          const paidStars = options.confirmedPaymentResult?.starsAmount * multiMedia.length || undefined;
          if(activeEphemeralContext) {
            let promise = Promise.resolve();
            for(const input of multiMedia) {
              promise = promise.then(() => this.sendEphemeralMessage({
                peerId,
                receiverId: activeEphemeralContext.receiverId,
                welcome: activeEphemeralContext.welcome,
                message: input.message,
                entities: input.entities,
                media: input.media,
                reply_to: activeEphemeralContext.replyTo || options.replyTo,
                randomId: input.random_id
              }).then(noop));
            }

            return promise.then(() => {
              deferred.resolve();
            }, (error: ApiError) => {
              results.forEach(({message}) => toggleError(message, error));
              deferred.reject(error);
            });
          }

          return this.apiManager.invokeApi(options.stars ? 'messages.sendMedia' : 'messages.sendMultiMedia', {
            peer: inputPeer,
            reply_to: options.replyTo,
            schedule_date: options.scheduleDate,
            schedule_repeat_period: options.scheduleRepeatPeriod || undefined,
            silent: options.silent,
            clear_draft: options.clearDraft,
            send_as: options.sendAsPeerId ? this.appPeersManager.getInputPeerById(options.sendAsPeerId) : undefined,
            update_stickersets_order: options.updateStickersetOrder,
            invert_media: options.invertMedia,
            effect: options.effect,
            allow_paid_stars: paidStars,
            ...(options.stars ? {
              media: multiMedia[0].media,
              message: multiMedia[0].message,
              entities: multiMedia[0].entities,
              random_id: multiMedia[0].random_id
            } : {
              multi_media: multiMedia
            })
          }).then((updates) => {
            this.apiUpdatesManager.processUpdateMessage(updates);
            this.apiUpdatesManager.processPaidMessageUpdate({
              paidStars,
              reservationId: options.confirmedPaymentResult?.reservationId
            });

            deferred.resolve();
          }, (error: ApiError) => {
            const repayRequest = this.repayRequestHandler.tryRegisterRequest({
              error,
              paidStars,
              messageCount: multiMedia.length,
              repayCallback: (override) => {
                results.forEach(({message}) => this.cancelPendingMessage(message.random_id, true));
                return this.sendGrouped({...options, ...override}).finally(() => {
                  results.forEach(({message}) => this.releaseTemporaryMediaCache(message.media));
                });
              },
              reservationId: options.confirmedPaymentResult?.reservationId
            });

            results.forEach(({message}) => toggleError(message, error, repayRequest));
            deferred.reject(error);
          });
        }
      });

      return deferred;
    };

    const promises: Promise<InputSingleMedia>[] = results.map(async({message, send}) => {
      let inputMedia: InputMedia;
      try {
        inputMedia = await send() as InputMedia;
      } catch(err) {
        const isUploadCanceled = (err as ApiError).type === 'UPLOAD_CANCELED';
        if(isUploadCanceled && !isSingleMessageForAlbum) {
          return undefined;
        }

        if(!isUploadCanceled) {
          log.error('upload item error:', err, message);
        }
        toggleError(message, err as ApiError);
        throw err;
      }

      let messageMedia: MessageMedia;
      try {
        messageMedia = await this.apiManager.invokeApi('messages.uploadMedia', {
          peer: inputPeer,
          media: inputMedia
        });
      } catch(err) {
        log.error('uploadMedia error:', err, message);
        toggleError(message, err as ApiError);
        throw err;
      }

      const originalInputMedia = inputMedia;
      if(messageMedia._ === 'messageMediaPhoto') {
        const photo = this.appPhotosManager.savePhoto(messageMedia.photo);
        inputMedia = getPhotoMediaInput(photo);
      } else if(messageMedia._ === 'messageMediaDocument') {
        const doc = this.appDocsManager.saveDoc(messageMedia.document);
        inputMedia = getDocumentMediaInput(doc);
      }

      // copy original flags
      const copyProperties: (keyof InputMedia.inputMediaPhoto)[] = [
        'pFlags',
        'ttl_seconds'
      ];

      copyProperties.forEach((property) => {
        // @ts-ignore
        inputMedia[property] = originalInputMedia[property] ?? inputMedia[property];
      });

      const inputSingleMedia: InputSingleMedia = {
        _: 'inputSingleMedia',
        media: inputMedia,
        random_id: message?.random_id,
        message: ''
      };

      return inputSingleMedia;
    });

    const inputsPromise = Promise.all(promises).then((inputs) => {
      inputs = inputs.filter(Boolean);
      if(!inputs.length) {
        return;
      }

      // * the album's one caption goes with its first file sent, as its message shows it, not with the file whose upload
      // * is done first
      inputs[0].message = caption;
      inputs[0].entities = sendEntities;

      if(options.stars) {
        const spliced = inputs.splice(1, Infinity);
        inputs[0].media = {
          _: 'inputMediaPaidMedia',
          extended_media: [
            inputs[0].media,
            ...spliced.map(({media}) => media)
          ],
          stars_amount: '' + options.stars
        };
      }

      return inputs;
    }, (error) => {
      // * the album goes whole or not at all (its bubble pairs the sent files with its items by their order):
      // * a file that cannot be sent leaves the others unsent too, failed with it, so they can be deleted
      // * instead of waiting for good
      results.forEach(({message}) => message.error || toggleError(message, error));
      throw error;
    });

    const sendInputs = (inputs: InputSingleMedia[]) => inputs && invoke(inputs);
    if(options.confirmedPaymentResult?.canUndo) {
      // * queued at once, as a single file is: the time to undo runs from the confirmation, and the tab sends
      // * the queue when it is over, uploaded or not — an album queued only after its uploads came too late
      // * for that and was cancelled by the queue's fallback
      this.paidMessagesQueue.add(peerId, {
        send: () => void inputsPromise.then(sendInputs, noop),
        cancel: () => results.forEach(({message}) => this.cancelPendingMessage(message.random_id))
      });
      return inputsPromise.then(noop);
    }

    return inputsPromise.then(sendInputs);
  }

  public sendContact({peerId, threadId, replyToMsgId, contactPeerId, monoforumThreadId, confirmedPaymentResult}: SendContactArgs) {
    return this.sendOther({
      peerId,
      threadId,
      replyToMsgId,
      inputMedia: this.appUsersManager.getContactMediaInput(contactPeerId),
      replyToMonoforumPeerId: monoforumThreadId,
      confirmedPaymentResult
    });
  }

  public async sendOther(
    options: MessageSendingParams & Partial<{
      inputMedia: InputMedia | {_: 'messageMediaPending', messageMedia: MessageMedia},
      viaBotId: BotId,
      replyMarkup: ReplyMarkup,
      clearDraft: boolean,
      queryId: string
      resultId: string,
      geoPoint: GeoPoint,
      webDocument?: WebDocument,
      /** The text under the media as the server will send it (an inline widget's): the bubble shows it from the start. */
      caption: {message: string, entities?: MessageEntity[]}
    }>
  ) {
    let {peerId, inputMedia} = options;
    peerId = this.appPeersManager.getPeerMigratedTo(peerId) || peerId;
    options.peerId = peerId;

    // * a game shared by its short name has no `Game` here to draw before the server answers - the
    // * message comes with the update, as tdesktop and Android show it; so does an inline result with no media of its
    // * own to draw (a text with a link preview, a rich message), which the server makes from the result
    const noOutgoingMessage = /* inputMedia?._ === 'inputMediaPhotoExternal' ||  */inputMedia?._ === 'inputMediaDocumentExternal' ||
      inputMedia?._ === 'inputMediaGame' ||
      (!inputMedia && !!options.viaBotId);
    const ephemeralContext = options.forceOrdinary ?
      options.ephemeral ? {drop: true} as EphemeralSendContext : undefined :
      this.getEphemeralSendContext(
        peerId,
        '',
        options.replyToMsgId,
        options.replyTo,
        options.ephemeral,
        options.ephemeralReceiverId,
        options.welcome
      );
    if(inputMedia?._ === 'inputMediaTodo') {
      this.stripEphemeralReply(options);
    }
    await this.checkSendOptions(options);
    if(ephemeralContext) {
      if(
        !('receiverId' in ephemeralContext) ||
        options.scheduleDate ||
        inputMedia._ === 'messageMediaPending' ||
        inputMedia._ === 'inputMediaTodo' ||
        inputMedia._ === 'inputMediaPoll'
      ) {
        return;
      }

      const {receiverId, replyTo: ephemeralReplyTo} = ephemeralContext;
      if(options.clearDraft) {
        this.appDraftsManager.clearDraft({
          peerId,
          threadId: options.threadId
        });
      }

      return this.sendEphemeralMessage({
        peerId,
        receiverId,
        welcome: ephemeralContext.welcome,
        message: '',
        media: inputMedia,
        query_id: options.queryId,
        reply_markup: options.replyMarkup,
        reply_to: ephemeralReplyTo || options.replyTo
      }).then(noop);
    }

    const message = this.generateOutgoingMessage(peerId, options);

    let media: MessageMedia;
    switch(inputMedia?._) {
      case 'inputMediaPoll': {
        // const pollId = '' + message.id;
        const pollId = randomLong();
        inputMedia.poll.id = pollId;
        this.appPollsManager.savePoll(inputMedia.poll, {
          _: 'pollResults',
          total_voters: 0,
          pFlags: {},
          recent_voters: []
        });

        const {poll, results} = this.appPollsManager.getPoll(pollId);
        media = {
          _: 'messageMediaPoll',
          poll,
          results
        };

        break;
      }

      case 'inputMediaPhoto': {
        media = {
          _: 'messageMediaPhoto',
          photo: this.appPhotosManager.getPhoto((inputMedia.id as InputPhoto.inputPhoto).id),
          pFlags: pickKeys(inputMedia.pFlags, ['spoiler'])
        };
        break;
      }

      case 'inputMediaDocument': {
        const doc = this.appDocsManager.getDoc((inputMedia.id as InputDocument.inputDocument).id);
        media = {
          _: 'messageMediaDocument',
          document: doc,
          pFlags: pickKeys(inputMedia.pFlags, ['spoiler'])
        };
        break;
      }

      case 'inputMediaContact': {
        media = {
          _: 'messageMediaContact',
          phone_number: inputMedia.phone_number,
          first_name: inputMedia.first_name,
          last_name: inputMedia.last_name,
          user_id: inputMedia.user_id ?? '0',
          vcard: inputMedia.vcard
        };
        break;
      }

      case 'inputMediaGeoPoint': {
        media = {
          _: 'messageMediaGeo',
          geo: options.geoPoint
        };
        break;
      }

      case 'inputMediaVenue': {
        media = {
          _: 'messageMediaVenue',
          geo: options.geoPoint,
          title: inputMedia.title,
          address: inputMedia.address,
          provider: inputMedia.provider,
          venue_id: inputMedia.venue_id,
          venue_type: inputMedia.venue_type
        };
        break;
      }

      case 'inputMediaPhotoExternal': {
        if(noOutgoingMessage) {
          break;
        }

        media = {
          _: 'messageMediaPhotoExternal',
          photo: options.webDocument
        };
        break;
      }

      case 'inputMediaDocumentExternal': {
        if(noOutgoingMessage) {
          break;
        }

        media = {
          _: 'messageMediaDocumentExternal',
          document: options.webDocument
        };
        break;
      }

      case 'inputMediaStory': {
        media = {
          _: 'messageMediaStory',
          id: inputMedia.id,
          pFlags: {},
          peer: this.appPeersManager.getOutputPeer(this.appPeersManager.getPeerId(inputMedia.peer))
        };
        break;
      }

      case 'inputMediaTodo': {
        media = {
          _: 'messageMediaToDo',
          todo: inputMedia.todo
        };
        break;
      }

      case 'inputMediaDice': {
        media = {
          _: 'messageMediaDice',
          emoticon: inputMedia.emoticon,
          value: 0
        };
        break;
      }

      case 'messageMediaPending': {
        media = inputMedia.messageMedia;
        break;
      }
    }

    message.media = media;
    if(options.caption) {
      message.message = options.caption.message;
      message.entities = options.caption.entities;
      if(options.invertMedia) message.pFlags.invert_media = true;
    }

    const toggleError = (error?: ApiError, repayRequest?: RepayRequest) => {
      this.onMessagesSendError([message], error, repayRequest);
      this.rootScope.dispatchEvent('messages_pending');
    };

    message.send = () => {
      const sentRequestOptions: PendingAfterMsg = {};
      if(this.pendingAfterMsgs[peerId]) {
        sentRequestOptions.afterMessageId = this.pendingAfterMsgs[peerId].messageId;
      }

      const paidStars = options.confirmedPaymentResult?.starsAmount || undefined;
      const sendAs = options.sendAsPeerId ? this.appPeersManager.getInputPeerById(options.sendAsPeerId) : undefined;
      let apiPromise: Promise<any>;
      if(options.viaBotId) {
        apiPromise = this.apiManager.invokeApiAfter('messages.sendInlineBotResult', {
          peer: this.appPeersManager.getInputPeerById(peerId),
          random_id: message.random_id,
          reply_to: options.replyTo,
          query_id: options.queryId,
          id: options.resultId,
          clear_draft: options.clearDraft,
          schedule_date: options.scheduleDate,
          silent: options.silent,
          send_as: sendAs,
          allow_paid_stars: paidStars
        }, sentRequestOptions);
      } else {
        // * a file the server has (a saved track, a picked one) goes with its file reference: an expired one is renewed
        // * and the media sent once more, as tdesktop sends existing media (api_sending.cpp) - within the same request,
        // * which a send after it in the chat waits for
        const inputFile = inputMedia._ === 'inputMediaDocument' || inputMedia._ === 'inputMediaPhoto' ? inputMedia.id : undefined;
        if(inputFile?._ === 'inputDocument' || inputFile?._ === 'inputPhoto') {
          // * the bytes kept here, which a refresh renews in place: the tab's copy of them would go again as it was
          const kept = inputFile._ === 'inputDocument' ?
            this.appDocsManager.getDoc(inputFile.id) :
            this.appPhotosManager.getPhoto(inputFile.id);
          if(kept?.file_reference) {
            inputFile.file_reference = kept.file_reference;
          }

          const usedHex = bytesToHex(inputFile.file_reference);
          sentRequestOptions.renewFileReference = () => this.apiFileManager.renewReference(inputFile, usedHex);
        }

        apiPromise = this.apiManager.invokeApiAfter('messages.sendMedia', {
          peer: this.appPeersManager.getInputPeerById(peerId),
          media: inputMedia as InputMedia,
          random_id: message.random_id,
          reply_to: options.replyTo,
          message: message.message,
          entities: undefined,
          clear_draft: options.clearDraft,
          schedule_date: options.scheduleDate,
          schedule_repeat_period: options.scheduleRepeatPeriod || undefined,
          silent: options.silent,
          send_as: sendAs,
          update_stickersets_order: options.updateStickersetOrder,
          allow_paid_stars: paidStars
        }, sentRequestOptions);
      }

      this.pendingAfterMsgs[peerId] = sentRequestOptions;

      return apiPromise.then((updates) => {
        if(updates.updates) {
          updates.updates.forEach((update: Update) => {
            if(update._ === 'updateDraftMessage') {
              update.local = true;
            }
          });
        }

        this.apiUpdatesManager.processUpdateMessage(updates);
        this.apiUpdatesManager.processPaidMessageUpdate({
          paidStars,
          reservationId: options.confirmedPaymentResult?.reservationId
        });
        promise.resolve();
      }, (error: ApiError) => {
        const repayRequest = this.repayRequestHandler.tryRegisterRequest({
          error,
          paidStars,
          messageCount: 1,
          repayCallback: (override) => {
            this.cancelPendingMessage(message.random_id);
            this.sendOther({...options, ...override});
          },
          reservationId: options.confirmedPaymentResult?.reservationId
        });
        toggleError(error, repayRequest);
        promise.reject(error);
        throw error;
      }).finally(() => {
        if(this.pendingAfterMsgs[peerId] === sentRequestOptions) {
          delete this.pendingAfterMsgs[peerId];
        }
      });
    };

    this.beforeMessageSending(message, {
      isScheduled: !!options.scheduleDate || undefined,
      threadId: options.threadId,
      replyToMsgId: options.replyToMsgId,
      clearDraft: options.clearDraft,
      sequential: true,
      noOutgoingMessage,
      confirmedPaymentResult: options.confirmedPaymentResult
    });

    const promise = message.promise;
    return promise;
  }

  public getMediaTempId() {
    return this.mediaTempId++;
  }

  public toggleError(message: Message.message, error?: ApiError, repayRequest?: RepayRequest) {
    this.onMessagesSendError([message], error, repayRequest);
    this.rootScope.dispatchEvent('messages_pending');
  };

  public getMonoforumThreadId(peerId: PeerId, savedPeerId: Peer) {
    return savedPeerId && this.appPeersManager.isMonoforum(peerId) ? this.appPeersManager.getPeerId(savedPeerId) : undefined;
  }

  public getInputReplyTo(options: MessageSendingParams): InputReplyTo {
    if(options.replyToStoryId) {
      return {
        _: 'inputReplyToStory',
        story_id: options.replyToStoryId,
        peer: this.appPeersManager.getInputPeerById(options.peerId)
      };
    } else if(options.replyToMsgId) {
      const replyMessage = this.getMessageByPeer(options.peerId, options.replyToMsgId);
      if(this.isEphemeralMessage(replyMessage)) {
        return {
          _: 'inputReplyToEphemeralMessage',
          id: replyMessage.ephemeral_id
        };
      }
      if(this.isEphemeralMessageId(options.replyToMsgId)) {
        return;
      }

      const threadRootMsgId = this.getThreadRootMsgId(options);
      return {
        _: 'inputReplyToMessage',
        monoforum_peer_id: this.appPeersManager.canManageDirectMessages(options.peerId) && options.replyToMonoforumPeerId ?
          this.appPeersManager.getInputPeerById(options.replyToMonoforumPeerId) :
          undefined,
        reply_to_msg_id: getServerMessageId(options.replyToMsgId),
        reply_to_peer_id: options.replyToPeerId && this.appPeersManager.getInputPeerById(options.replyToPeerId),
        top_msg_id: threadRootMsgId ? getServerMessageId(threadRootMsgId) : undefined,
        poll_option: options.replyToPollOption,
        ...(options.replyToQuote && getInputReplyQuote(options.replyToQuote))
      };
    } else if(this.appPeersManager.canManageDirectMessages(options.peerId) && options.replyToMonoforumPeerId) {
      return {
        _: 'inputReplyToMonoForum',
        monoforum_peer_id: this.appPeersManager.getInputPeerById(options.replyToMonoforumPeerId)
      };
    }
  }

  public stripEphemeralReply(options: MessageSendingParams) {
    const isEphemeralReply = options.replyTo?._ === 'inputReplyToEphemeralMessage' ||
      (
        !!options.replyToMsgId &&
        (
          this.isEphemeralMessageId(options.replyToMsgId) ||
          this.isEphemeralMessage(this.getMessageByPeer(options.peerId, options.replyToMsgId))
        )
      );
    if(!isEphemeralReply) {
      return false;
    }

    options.replyToMsgId = undefined;
    options.replyTo = undefined;
    options.replyToQuote = undefined;
    options.replyToPollOption = undefined;
    options.replyToPeerId = undefined;
    return true;
  }

  private stripStaleEphemeralReply(options: MessageSendingParams) {
    const replyTo = options.replyTo;
    const message = options.replyToMsgId ?
      this.getMessageByPeer(options.peerId, options.replyToMsgId) :
      replyTo?._ === 'inputReplyToEphemeralMessage' ?
        this.getEphemeralMessage(options.peerId, replyTo.id) :
        undefined;
    if(
      (
        this.isEphemeralMessageId(options.replyToMsgId) ||
        replyTo?._ === 'inputReplyToEphemeralMessage'
      ) &&
      !this.isEphemeralMessage(message)
    ) {
      return this.stripEphemeralReply(options);
    }

    return false;
  }

  /**
   * The message a thread grows from, if it is one. A thread of Saved Messages is the peer its messages came from (My
   * Notes: one's own), no message
   */
  private getThreadRootMsgId({peerId, threadId}: Pick<MessageSendingParams, 'peerId' | 'threadId'>) {
    return threadId && !this.appPeersManager.isSavedDialog(peerId, threadId) ? threadId : undefined;
  }

  /**
   * What a message sent in a thread replies to with nothing chosen: the thread's root (tdesktop's ReplyToForMTP)
   */
  public getThreadReplyToMsgId({peerId, threadId, replyToMsgId}: Pick<MessageSendingParams, 'peerId' | 'threadId' | 'replyToMsgId'>) {
    return replyToMsgId || this.getThreadRootMsgId({peerId, threadId});
  }

  public checkSendOptions(options: MessageSendingParams & Partial<{text: string}>) {
    this.stripStaleEphemeralReply(options);

    const {peerId} = options;
    if(
      this.appPeersManager.isBotforum(peerId) &&
      this.appPeersManager.canManageBotforumTopics(peerId) &&
      !options.replyToMsgId &&
      (!options.threadId || isTempId(options.threadId))
    ) {
      options.threadId = undefined;
      const pendingTopic = this.getPendingOrCreateBotforumTopic({peerId, title: fitSymbols(options.text || TOPIC_TITLE_DEFAULT, TOPIC_TITLE_MAX_LENGTH)});

      if(!options.replyToMsgId) {
        options.replyToMsgId = pendingTopic.tempId;
        pendingTopic.beforeMessageSendCallbacks.push(() => {
          options.replyToMsgId = pendingTopic.newId;
          if(options.replyTo?._ === 'inputReplyToMessage') options.replyTo.reply_to_msg_id = pendingTopic.newId;
        });
      }
    }

    options.replyToMsgId = this.getThreadReplyToMsgId(options);
    options.replyTo ??= this.getInputReplyTo(options);
    // if(options.scheduleDate) {
    //   const minTimestamp = (Date.now() / 1000 | 0) + 10;
    //   if(options.scheduleDate <= minTimestamp) {
    //     delete options.scheduleDate;
    //   }
    // }

    // * make sure every sending method is awaiting the same promises
    return this.getCommonThingsForSending();
  }

  public beforeMessageSending(message: Message.message, options: Pick<MessageSendingParams, 'threadId' | 'replyToMsgId' | 'savedReaction' | 'confirmedPaymentResult'> & Partial<{
    isGroupedItem: boolean,
    isScheduled: boolean,
    clearDraft: boolean,
    sequential: boolean,
    processAfter?: (cb: () => void) => void,
    noOutgoingMessage?: boolean,
    keepOutOfDialog?: boolean,
    /** a welcome template's placeholder: it lives in the welcome section, not in the history */
    isWelcome?: boolean
  }> = {}) {
    const messageId = message.id;
    const peerId = this.getMessagePeer(message);
    const storage = options.isScheduled ? this.getScheduledMessagesStorage(peerId) :
      options.isWelcome ? this.getWelcomeMessagesStorage(peerId) :
      this.getHistoryMessagesStorage(peerId);
    const monoforumThreadId = this.getMonoforumThreadId(peerId, message.saved_peer_id);

    message.storageKey = storage.key;

    const callbacks: Array<() => void> = [];
    if(options.isWelcome && !options.noOutgoingMessage) {
      this.saveMessages([message], {storage, isOutgoing: true});
      callbacks.push(() => {
        this.rootScope.dispatchEvent('welcome_message_new', message);
      });
    } else if(options.isScheduled && !options.noOutgoingMessage) {
      // if(!options.isGroupedItem) {
      this.saveMessages([message], {storage, isScheduled: true, isOutgoing: true});
      callbacks.push(() => {
        this.rootScope.dispatchEvent('scheduled_new', message);
      });
    } else if(!options.noOutgoingMessage) {
      /* if(options.threadId && this.threadsStorage[peerId]) {
        delete this.threadsStorage[peerId][options.threadId];
      } */
      const storages: HistoryStorage[] = [
        this.getHistoryStorage(peerId),
        options.threadId ? this.getHistoryStorage(peerId, options.threadId) : undefined
      ].filter(Boolean);

      for(const storage of storages) {
        storage.history.unshift(messageId);
      }

      this.saveMessages([message], {storage, isOutgoing: true});
      if(!options.keepOutOfDialog) {
        this.setDialogTopMessage(message);
      }
      this.updateMessageContextForInserting(message);

      if(options.threadId && !options.keepOutOfDialog) {
        const dialog = this.dialogsStorage.getAnyDialog(peerId, options.threadId);
        if(dialog) {
          this.setDialogTopMessage(message, dialog);
        }
      }

      if(monoforumThreadId && !options.keepOutOfDialog) {
        this.monoforumDialogsStorage.checkLastMessageForExistingDialog(message);
      }

      callbacks.push(() => {
        this.rootScope.dispatchEvent('history_append', {storageKey: storage.key, message});
        // storages.forEach((historyStorage) => {
        //   this.rootScope.dispatchEvent('history_append', {storageKey: historyStorage.key, message});
        // });
      });
    }

    let pending: PendingMessageDetails;
    if(!options.noOutgoingMessage) {
      pending = this.pendingByRandomId[message.random_id] = {
        peerId,
        tempId: messageId,
        threadId: options.threadId,
        storage,
        sequential: options.sequential
      };

      if(!options.isScheduled && !options.keepOutOfDialog) {
        this.pendingTopMsgs[peerId] = messageId;

        if(options.threadId) {
          this.pendingTopMsgs[`${peerId}_${options.threadId}`] = messageId;
        }
      }
    }

    // * whether the user is suspicious is asked once the server has the message: their settings may come
    // * in the meantime; a scheduled message reaches no one yet and changes nothing
    if(!options.isScheduled && !options.isWelcome && peerId.isUser() && peerId !== this.appPeersManager.peerId) {
      const endSuspiciousPeer = async() => this.appProfileManager.endSuspiciousPeer(peerId);
      if(pending) {
        this.invokeAfterMessageIsSent(peerId, messageId, 'endSuspiciousPeer', endSuspiciousPeer);
      } else {
        // * a send that makes no message of its own (an inline result with an outside file) has no pending one to wait for
        message.promise?.then(endSuspiciousPeer, noop);
      }
    }

    if(message.reactions) {
      const reaction = message.reactions.results[0].reaction;
      this.invokeAfterMessageIsSent(
        peerId,
        messageId,
        'reactions',
        (message) => {
          return this.appReactionsManager.sendReaction({message, reaction});
        }
      );
    }

    if(!options.isGroupedItem && message.send) {
      callbacks.push(() => {
        if(options.clearDraft) {
          this.appDraftsManager.clearDraft({
            peerId,
            threadId: options.threadId,
            monoforumThreadId
          });
        }
        if(DO_NOT_SEND_MESSAGES) return;

        const topicError = options.replyToMsgId && this.failedBotforumTopics.get(makeFullMid(peerId, options.replyToMsgId));
        if(topicError) {
          // * prepared for a topic that could not be made: it fails like those that waited for it, rather than being
          // * sent as a reply to the temporary id, which comes out as the message before it
          this.toggleError(message, topicError);
          message.promise?.reject(topicError);
        } else if(this.pendingNewBotforumTopics[peerId] && !options.threadId) {
          this.pendingNewBotforumTopics[peerId].queuedMessages.push(message);
        } else if(SEND_MESSAGES_TO_PAID_QUEUE || options.confirmedPaymentResult?.canUndo) {
          this.paidMessagesQueue.add(peerId, {
            send: () => void message?.send?.(),
            cancel: () => void this.cancelPendingMessage(message?.random_id)
          });
        } else {
          message.send();
        }
      });
    }

    if(callbacks.length) {
      (options.processAfter || processAfter)(() => {
        for(const callback of callbacks) {
          callback();
        }
      });
    }

    return pending;
  }

  public generateStandaloneOutgoingMessage(peerId: PeerId) {
    const message = this.generateOutgoingMessage(peerId, {});
    this.saveMessage(message, {storage: new Map() as any});
    return message;
  }

  public generateOutgoingMessage(
    peerId: PeerId,
    options: MessageSendingParams & Partial<{
      viaBotId: BotId,
      groupId: string,
      replyMarkup: ReplyMarkup,
    }>
  ) {
    let postAuthor: string;
    const isBroadcast = this.appPeersManager.isBroadcast(peerId);
    if(isBroadcast) {
      const chat = this.appPeersManager.getPeer(peerId) as Chat.channel;
      if(chat.pFlags.signatures) {
        const user = this.appUsersManager.getSelf();
        const fullName = user.first_name + (user.last_name ? ' ' + user.last_name : '');
        postAuthor = fullName;
      }
    }

    let topMessage: number;
    if(options.threadId && !this.appPeersManager.isForum(peerId) && !this.appPeersManager.isBotforum(peerId)) {
      const historyStorage = this.getHistoryStorage(peerId, options.threadId);
      topMessage = historyStorage.history.first[0];
    }

    let media: MessageMedia;
    if(options.suggestedPost?.changeMid) {
      const changingMessage = this.getMessageByPeer(peerId, options.suggestedPost.changeMid);

      if(changingMessage?._ === 'message' && makeMessageMediaInputForSuggestedPost(changingMessage.media)) {
        media = changingMessage.media;
      }
    }

    let fromId: Peer;
    if(this.appPeersManager.isMonoforum(peerId) && this.appPeersManager.canManageDirectMessages(peerId)) {
      const chat = this.appChatsManager.getChat(peerId.toChatId());
      const linkedChannelId = chat?._ === 'channel' && chat?.pFlags?.monoforum && chat?.linked_monoforum_id?.toPeerId?.(true) || undefined;
      fromId = this.appPeersManager.getOutputPeer(linkedChannelId);
    } else {
      fromId = options.sendAsPeerId ? this.appPeersManager.getOutputPeer(options.sendAsPeerId) : this.generateFromId(peerId);
    }

    const message: Message.message = {
      _: 'message',
      id: this.generateTempMessageId(peerId, topMessage),
      from_id: fromId,
      peer_id: this.appPeersManager.getOutputPeer(peerId),
      post_author: postAuthor,
      pFlags: this.generateFlags(peerId),
      date: options.scheduleDate || this.timeManager.getServerTime(),
      message: '',
      grouped_id: options.groupId,
      random_id: randomLong(),
      reply_to: this.generateReplyHeader(peerId, options.replyTo),
      via_bot_id: options.viaBotId,
      reply_markup: options.replyMarkup,
      replies: this.generateReplies(peerId, options.replyTo),
      views: isBroadcast && 1,
      pending: true,
      effect: options.effect,
      paid_message_stars: options.confirmedPaymentResult?.starsAmount || undefined,
      schedule_repeat_period: options.scheduleRepeatPeriod || undefined,
      saved_peer_id: options.replyToMonoforumPeerId ? this.appPeersManager.getOutputPeer(options.replyToMonoforumPeerId) : (peerId === this.appPeersManager.peerId ? this.appPeersManager.getOutputPeer(this.appPeersManager.peerId) : undefined),
      media,
      suggested_post: options.suggestedPost ? {
        _: 'suggestedPost',
        pFlags: {},
        price: options.suggestedPost.stars ? formatStarsAmount(options.suggestedPost.stars) : undefined,
        schedule_date: getSuggestedPostScheduleDate(options.suggestedPost.timestamp, this.timeManager.getServerTime())
      } : undefined
    };

    defineNotNumerableProperties(message, ['send', 'promise']);
    if(options.groupId === undefined) {
      message.promise = deferredPromise();
    }

    if(options.savedReaction) {
      message.reactions = {
        _: 'messageReactions',
        pFlags: {
          reactions_as_tags: true
        },
        results: options.savedReaction.map((reaction) => {
          return {
            _: 'reactionCount',
            count: 1,
            reaction,
            chosen_order: 0
          };
        })
      };
    }

    return message;
  }

  private generateTopicCreatedServiceMessage({peerId, title}: GenerateTopicCreatedServiceMessageArgs) {
    const iconColor = TOPIC_COLORS[Math.floor(Math.random() * TOPIC_COLORS.length)];

    const message = {
      _: 'messageService',
      pFlags: {
        out: true,
        reactions_are_possible: true
      },
      id: this.generateTempMessageId(peerId),
      random_id: randomLong(),
      from_id: this.appPeersManager.getOutputPeer(this.rootScope.myId),
      peer_id: this.appPeersManager.getOutputPeer(peerId),
      date: this.timeManager.getServerTime(),
      pending: true,
      action: {
        _: 'messageActionTopicCreate',
        pFlags: {
          title_missing: true
        },
        title: title,
        icon_color: iconColor
      }
    } satisfies Message.messageService;

    return message;
  }

  private generateReplyHeader(peerId: PeerId, replyTo: InputReplyTo): MessageReplyHeader {
    if(!replyTo) {
      return;
    }

    if(replyTo._ === 'inputReplyToMonoForum') {
      return;
    }

    if(replyTo._ === 'inputReplyToStory') {
      return {
        _: 'messageReplyStoryHeader',
        story_id: replyTo.story_id,
        peer: this.appPeersManager.getOutputPeer(this.appPeersManager.getPeerId(replyTo.peer))
      };
    }

    if(replyTo._ === 'inputReplyToEphemeralMessage') {
      const originalMessage = this.getEphemeralMessage(peerId, replyTo.id);
      if(!originalMessage) {
        return;
      }

      return {
        _: 'messageReplyHeader',
        pFlags: {
          reply_to_ephemeral: true
        },
        reply_to_msg_id: originalMessage.mid
      };
    }

    const replyWillBeInPeerId = peerId;
    const replyToPeerId = this.appPeersManager.getPeerId(replyTo.reply_to_peer_id);
    if(replyToPeerId) {
      peerId = replyToPeerId;
    }

    const channelId = this.appPeersManager.isChannel(peerId) ? peerId.toChatId() : undefined;
    const isForum = this.appPeersManager.isForum(peerId);
    const isBotforum = this.appPeersManager.isBotforum(peerId);
    const replyToMsgId = this.appMessagesIdsManager.generateMessageId(replyTo.reply_to_msg_id, channelId);
    let replyToTopId = replyTo.top_msg_id ? this.appMessagesIdsManager.generateMessageId(replyTo.top_msg_id, channelId) : undefined;
    const originalMessage = this.getMessageByPeer(peerId, replyToMsgId);

    if(isForum && !replyToTopId && originalMessage) {
      replyToTopId = getMessageThreadId(originalMessage, {isForum: true});
    }

    if(isBotforum && !replyToTopId && originalMessage && getMessageThreadId(originalMessage, {isBotforum: true})) {
      replyToTopId = getMessageThreadId(originalMessage, {isBotforum: true});
    }

    const header: MessageReplyHeader = {
      _: 'messageReplyHeader',
      pFlags: {},
      reply_to_msg_id: replyToMsgId || replyToTopId,
      poll_option: replyTo.poll_option
    };

    if(replyToTopId && ((isForum && GENERAL_TOPIC_ID !== replyToTopId) || isBotforum)) {
      header.pFlags.forum_topic = true;
    }

    if(replyToTopId && header.reply_to_msg_id !== replyToTopId) {
      header.reply_to_top_id = replyToTopId;
    }

    if(replyTo.quote_rich?.length) {
      header.quote_rich = replyTo.quote_rich;
      header.quote_offset = replyTo.quote_offset;
      header.pFlags.quote = true;
    } else if(replyTo.quote_text) {
      header.quote_text = replyTo.quote_text;
      header.quote_entities = replyTo.quote_entities;
      header.quote_offset = replyTo.quote_offset;
      header.pFlags.quote = true;
    }

    if(replyToPeerId) {
      if(replyToPeerId.isUser() || !this.appPeersManager.isPeerPublic(replyToPeerId)) {
        delete header.reply_to_msg_id;
        if(!header.quote_rich) header.quote_text ??= (originalMessage as Message.message).message;
      } else {
        header.reply_to_peer_id = this.appPeersManager.getOutputPeer(replyToPeerId);
      }
    }

    header.reply_media = (originalMessage as Message.message)?.media;

    if(originalMessage && replyWillBeInPeerId !== originalMessage.peerId) {
      header.reply_from = this.generateForwardHeader(peerId, originalMessage as Message.message, true);
    }

    return header;
  }

  private generateReplies(peerId: PeerId, replyTo?: InputReplyTo) {
    let replies: MessageReplies.messageReplies;
    if(this.appPeersManager.isBroadcast(peerId)) {
      const channelFull = this.appProfileManager.getCachedFullChat(peerId.toChatId()) as ChatFull.channelFull;
      if(channelFull?.linked_chat_id) {
        replies = {
          _: 'messageReplies',
          pFlags: {
            comments: true
          },
          channel_id: channelFull.linked_chat_id,
          replies: 0,
          replies_pts: 0
        };
      }
    } else if(this.appPeersManager.isMegagroup(peerId) && !replyTo) {
      replies = {
        _: 'messageReplies',
        pFlags: {},
        replies: 0,
        replies_pts: 0
      };
    }

    return replies;
  }

  /**
   * Generate correct from_id according to anonymous or broadcast
   * Won't return peer if message is sent by the peer
   */
  public generateFromId(peerId: PeerId) {
    if(this.appPeersManager.isAnyChat(peerId) && (this.appPeersManager.isBroadcast(peerId) || this.isAnonymousSending(peerId))) {
      return undefined;
    } else {
      return this.appPeersManager.getOutputPeer(this.appUsersManager.getSelf().id.toPeerId());
    }
  }

  private generateFlags(peerId: PeerId) {
    const pFlags: Message.message['pFlags'] = {};
    const fromId = this.appUsersManager.getSelf().id;
    if(peerId !== fromId) {
      pFlags.out = true;

      if(!this.appPeersManager.isChannel(peerId) && !this.appUsersManager.isBot(peerId)) {
        pFlags.unread = true;
      }
    }

    if(this.appPeersManager.isBroadcast(peerId)) {
      pFlags.post = true;
    }

    return pFlags;
  }

  private generateForwardHeader(toPeerId: PeerId, originalMessage: Message.message, isReply?: boolean) {
    if(!originalMessage) {
      return;
    }

    const myId = this.appPeersManager.peerId;
    const fromPeerId = originalMessage.peerId;
    const isBroadcast = this.appPeersManager.isBroadcast(fromPeerId);
    // * a signed channel post belongs to the channel, not to the user who signed it
    const fromId = isBroadcast && originalMessage.fromId.isUser() ? fromPeerId : originalMessage.fromId;
    const originalFwdFrom = originalMessage.fwd_from;
    if(
      fromId === myId &&
      fromPeerId === myId &&
      !originalFwdFrom &&
      !isReply
    ) {
      return;
    }

    // * saveMessage subtracts the server time offset from a forward header's dates, so the already
    // * adjusted date copied here has to be compensated for it first — otherwise it is subtracted twice.
    // * A reply header is not normalized there, so its date is copied as it is.
    const dateOffset = isReply ? 0 : this.timeManager.getServerTimeOffset();

    const fwdHeader: MessageFwdHeader.messageFwdHeader = {
      _: 'messageFwdHeader',
      date: originalMessage.date + dateOffset,
      pFlags: {}
    };

    let privateForwardName: string;
    if(fromId.isUser()) {
      const userFull = this.appProfileManager.getCachedFullUser(fromId.toUserId());
      privateForwardName = userFull?.private_forward_name;
    }

    if(originalFwdFrom) {
      const copyKeys: (keyof MessageFwdHeader.messageFwdHeader)[] = [
        'from_id',
        'from_name',
        'channel_post',
        'post_author'
      ];

      copyKeys.forEach((key) => {
        // @ts-ignore
        fwdHeader[key] = originalFwdFrom[key];
      });
    } else {
      fwdHeader.post_author = originalMessage.post_author;

      if(!privateForwardName) {
        fwdHeader.from_id = this.appPeersManager.getOutputPeer(fromId);
      }

      if(isBroadcast) {
        fwdHeader.channel_post = originalMessage.id;
      }
    }

    fwdHeader.from_name ||= privateForwardName;

    if(toPeerId === myId && !isReply) {
      if(privateForwardName) {
        if(fwdHeader.from_name) {
          fwdHeader.saved_from_name = privateForwardName;
        }
      } else {
        fwdHeader.saved_from_msg_id = originalMessage.id;
        fwdHeader.saved_from_peer = this.appPeersManager.getOutputPeer(fromPeerId);
        if(originalFwdFrom) {
          fwdHeader.saved_from_id = this.appPeersManager.getOutputPeer(fromId);
        }
      }

      if(originalMessage.pFlags.out && !isBroadcast) {
        fwdHeader.pFlags.saved_out = true;
      }

      if(originalFwdFrom) {
        fwdHeader.saved_date = originalMessage.date + dateOffset;
      }
    }

    return fwdHeader;
  }

  private getInputMediaWebPage(options: Parameters<AppMessagesManager['sendText']>[0]): InputMedia.inputMediaWebPage {
    if(!options.webPage) {
      return;
    }

    return {
      _: 'inputMediaWebPage',
      url: (options.webPage as WebPage.webPage).url,
      pFlags: {
        force_large_media: options.webPageOptions.largeMedia || undefined,
        force_small_media: options.webPageOptions.smallMedia || undefined,
        optional: options.webPageOptions.optional || undefined
      }
    };
  }

  private generateOutgoingWebPage(
    message: Message.message,
    options: Parameters<AppMessagesManager['sendText']>[0]
  ): {media: InputMedia.inputMediaWebPage} | {no_webpage: boolean} | {} {
    if(message._ !== 'message') {
      return {};
    }

    if(!options.webPage) {
      return {no_webpage: options.noWebPage};
    }

    message.media = {
      _: 'messageMediaWebPage',
      pFlags: {
        force_large_media: options.webPageOptions.largeMedia || undefined,
        force_small_media: options.webPageOptions.smallMedia || undefined
      },
      webpage: options.webPage
    };

    if(options.invertMedia) {
      message.pFlags.invert_media = true;
    }

    return {
      media: this.getInputMediaWebPage(options)
    };
  }

  public generateFakeAvatarMessage(peerId: PeerId, photo: Photo) {
    const maxId = Number.MAX_SAFE_INTEGER;
    const message: Message.messageService = {
      _: 'messageService',
      pFlags: {},
      action: {
        _: 'messageActionChannelEditPhoto',
        photo
      },
      id: maxId,
      peer_id: this.appPeersManager.getOutputPeer(peerId),
      mid: maxId,
      peerId,
      date: (photo as Photo.photo).date,
      fromId: peerId
    };

    this.getHistoryMessagesStorage(peerId).set(maxId, message);
    return message;
  }

  private generateOutgoingPaidMedia(messages: {media?: MessageMedia}[], stars: number): MessageMedia.messageMediaPaidMedia {
    return {
      _: 'messageMediaPaidMedia',
      extended_media: messages.map(({media}) => ({_: 'messageExtendedMedia', media})),
      stars_amount: '' + stars
    };
  }

  /** A cancel of a file send's upload that has not begun yet, still waiting its turn: the send is called off */
  public cancelQueuedFileSend(uploadingFileName: string) {
    const cancel = this.queuedFileSends.get(uploadingFileName);
    cancel?.();
    return !!cancel;
  }

  public getUploadPromise(uploadFileName: string) {
    return this.uploadFilePromises[uploadFileName];
  }

  public isAnonymousSending(peerId: PeerId): boolean {
    if(!peerId.isAnyChat()) {
      return false;
    }

    const chat = this.appPeersManager.getPeer(peerId);
    return (chat as Chat.channel).admin_rights?.pFlags?.anonymous;
  }

  public setDialogTopMessage(
    message: MyMessage,
    dialog: AnyDialog = this.getDialogOnly(message.peerId)
  ) {
    if(!dialog) {
      return;
    }

    dialog.top_message = message.mid;

    const historyStorage = this.getHistoryStorage(
      message.peerId,
      isDialog(dialog) ? undefined : getDialogKey(dialog)
    );
    historyStorage._maxId = message.mid;

    this.dialogsStorage.generateIndexForDialog(dialog, false, message);

    this.scheduleHandleNewDialogs(message.peerId, dialog);
  }

  /**
   * Deletes messages of a chat here, after the server has (`affected`) or with nothing to tell it. The chat is named, not
   * looked up by the ids: a temporary one is only its chat's, so no chat is found by it. `peerId` is left out only for
   * server ids, which find their chat themselves: those of the group a supergroup was made of, the call log's.
   */
  public processLocalDeleteMessages(peerId: PeerId, mids: number[], affected?: Pick<MessagesAffectedMessages, 'pts' | 'pts_count'>) {
    if(peerId && this.appPeersManager.isChannel(peerId)) {
      this.apiUpdatesManager.processLocalUpdate({
        _: 'updateDeleteChannelMessages',
        channel_id: peerId.toChatId(),
        messages: mids,
        pts: affected?.pts,
        pts_count: affected?.pts_count
      });
      return;
    }

    const update: LocalUpdateDeleteMessages = {
      _: 'updateDeleteMessages',
      messages: mids,
      pts: affected?.pts,
      pts_count: affected?.pts_count,
      peerId
    };
    this.apiUpdatesManager.processLocalUpdate(update);
  }

  public cancelPendingMessage(randomId: string, preserveMedia = false) {
    const pendingData = this.pendingByRandomId[randomId];

    /* if(DEBUG) {
      this.log('cancelPendingMessage', randomId, pendingData);
    } */

    if(pendingData) {
      const {peerId, tempId, storage} = pendingData;
      // a welcome template's placeholder never entered the history: the section drops it
      if(storage.type === 'welcome') {
        this.rejectPendingMessageCallbacks(peerId, tempId, makeError('UPLOAD_CANCELED'));
        delete this.pendingByRandomId[randomId];
        this.removeWelcomeMessages(peerId, [tempId]);
        return true;
      }

      const tempMessage = this.getMessageFromStorage(storage, tempId);

      if(tempMessage?._ === 'message' && tempMessage?.media?._ === 'messageMediaPoll') {
        const pollId = tempMessage.media.poll.id;
        this.appPollsManager.runUploadingCancelCallbacksForPoll(pollId);
      }

      // * a scheduled message is the scheduled list's: the history never had it. It leaves the list as the server's
      // * deletion takes one out of it - an album it was in is told what is left of it - and is released there
      const isScheduled = storage.type === 'scheduled';
      if(isScheduled) {
        this.handleDeletedMessages(peerId, storage, [tempId], false, preserveMedia);
      } else {
        this.processLocalDeleteMessages(peerId, [tempId]);
        this.getHistoryStorage(peerId).history.delete(tempId);
      }

      this.rejectPendingMessageCallbacks(peerId, tempId, makeError('UPLOAD_CANCELED'));
      tempMessage && !isScheduled && this.handleReleasingMessage(tempMessage, storage, preserveMedia);
      delete this.pendingByRandomId[randomId];
      this.deleteMessageFromStorage(storage, tempId);
      this.deletePendingTopMsg(peerId, tempId);

      if(isScheduled) {
        this.rootScope.dispatchEvent('scheduled_delete', {peerId, mids: [tempId]});
      }

      return true;
    }

    return false;
  }

  // MARK: Gram transfer drafts

  /**
   * Shows a Gram transfer in the recipient's chat while it is out (tdesktop: TransferMessages::create): a local
   * service message made the moment `wallet.sendTransfer` is invoked with `randomId`, which the served message
   * replaces like any sent one (`message_sent`). Nothing here sends it — the wallet does. Returns its temporary id.
   */
  public createGramTransferDraft(options: GramTransferDraftContent & {peerId: PeerId, randomId: string}) {
    const {peerId, randomId} = options;
    if(this.pendingByRandomId[randomId]) {
      return;
    }

    // * the newest server id the chat holds; a temporary id is the server id it follows plus a fraction
    const floor = Math.floor(Math.max(this.getDialogOnly(peerId)?.top_message || 0, this.historiesStorage[peerId]?.maxId || 0));
    const comment = options.comment || undefined;
    const commentEncrypted = !!comment && !!options.commentEncrypted;
    const message: Message.messageService = {
      _: 'messageService',
      id: this.generateTempMessageId(peerId),
      pFlags: {...this.generateFlags(peerId), out: true},
      from_id: this.generateFromId(peerId),
      peer_id: this.appPeersManager.getOutputPeer(peerId),
      saved_peer_id: peerId === this.appPeersManager.peerId ? this.appPeersManager.getOutputPeer(peerId) : undefined,
      date: this.timeManager.getServerTime(),
      action: {
        _: 'messageActionGramTransfer',
        pFlags: commentEncrypted ? {comment_encrypted: true} : {},
        amount: options.amount,
        peer_address: options.address,
        // * only the server assigns it
        transaction_id: '',
        comment
      },
      random_id: randomId,
      pending: true
    };

    this.gramTransferDrafts.add({
      randomId,
      peerId,
      floor,
      amount: options.amount,
      address: options.address,
      comment,
      commentEncrypted
    });
    // * the history path reads nothing a service message lacks, and with no `send` nothing is sent
    this.beforeMessageSending(message as MyMessage as Message.message);
    return message.mid;
  }

  /**
   * The transfer did not go out: the draft shows as failed, `error.type` saying why. Its random id stays, so a
   * served message that comes after all still replaces it.
   */
  public failGramTransferDraft(randomId: string, reason: ErrorType) {
    const message = this.gramTransferDrafts.forget(randomId) && this.getSendingGramTransferDraft(randomId);
    if(!message) {
      return false;
    }

    this.onMessagesSendError([message as MyMessage as Message.message], makeError(reason));
    this.rootScope.dispatchEvent('messages_pending');
    return true;
  }

  /** The transfer was called off before anyone could tell how it went: the draft leaves the chat. */
  public dropGramTransferDraft(randomId: string) {
    const message = this.gramTransferDrafts.forget(randomId) && this.getSendingGramTransferDraft(randomId);
    return !!message && this.cancelPendingMessage(randomId);
  }

  /** the draft's message while it is still sending: not failed, not replaced, not deleted */
  private getSendingGramTransferDraft(randomId: string) {
    const pending = this.pendingByRandomId[randomId];
    const message = pending && this.getMessageFromStorage(pending.storage, pending.tempId);
    if(message?.pFlags.is_outgoing && !message.error) {
      return message;
    }
  }

  /** A served transfer no `updateMessageID` claimed takes a draft by content: the random id to finalize it with. */
  private adoptGramTransferDraft(message: MyMessage) {
    if(message._ !== 'messageService' || !this.gramTransferDrafts.size) {
      return;
    }

    const peerId = message.peerId;
    const draft = this.gramTransferDrafts.adopt({
      peerId,
      mid: message.mid,
      out: !!message.pFlags.out,
      action: message.action,
      held: !!this.getHistoryStorage(peerId).history.findSlice(message.mid),
      isSending: (draft) => !!this.getSendingGramTransferDraft(draft.randomId)
    });

    return draft?.randomId;
  }

  /* public async refreshConversations() {
    const limit = 200, outDialogs: Dialog[] = [];
    for(let folderId = 0; folderId < 2; ++folderId) {
      let offsetDate = 0;
      for(;;) {
        const {dialogs, isEnd} = await this.getTopMessages(limit, folderId, offsetDate);

        if(dialogs.length) {
          outDialogs.push(...dialogs as Dialog[]);
          const dialog = dialogs[dialogs.length - 1];

          // * get peerId and mid manually, because dialog can be migrated peer and it won't be saved
          const peerId = getPeerId(dialog.peer);
          const mid = this.appMessagesIdsManager.generateMessageId(dialog.top_message);
          offsetDate = this.getMessageByPeer(peerId, mid).date;

          if(!offsetDate) {
            console.error('refreshConversations: got no offsetDate', dialog);
            break;
          }
        }

        if(isEnd) {
          break;
        }
      }
    }

    let obj: {[peerId: string]: Dialog} = {};
    outDialogs.forEach((dialog) => {
      obj[dialog.peerId] = dialog;
    });
    rootScope.dispatchEvent('dialogs_multiupdate', obj);

    return outDialogs;
  } */

  private deletePendingTopMsg(peerId: PeerId, id: number) {
    if(this.pendingTopMsgs[peerId] === id) {
      delete this.pendingTopMsgs[peerId];
    }
  }

  // * a second caller waits for the loading that is already going on instead of paging alongside it.
  // * One cut short by a state reset (`clear`) is not waited for: the reset starts the map anew, and
  // * the old loading lets go of its own map only
  public fillConversations(folderId = GLOBAL_FOLDER_ID): Promise<void> {
    const key = '' + folderId;
    const promises = this.fillConversationsPromises;
    return promises[key] ??= (async() => {
      const middleware = this.middleware.get();
      while(!this.dialogsStorage.isDialogsLoaded(folderId)) {
        const result = await this.getTopMessages({limit: 100, folderId});
        if(!middleware() || !result || result.isEnd) {
          break;
        }
      }
    })().finally(() => {
      delete promises[key];
    });
  }

  /* public async getConversationsAll(query = '', folderId = 0) {
    const limit = 200, outDialogs: Dialog[] = [];
    for(; folderId < 2; ++folderId) {
      let offsetIndex = 0;
      for(;;) {
        const {dialogs} = await appMessagesManager.getConversations(query, offsetIndex, limit, folderId).promise;

        if(dialogs.length) {
          outDialogs.push(...dialogs);
          offsetIndex = dialogs[dialogs.length - 1].index || 0;
        } else {
          break;
        }
      }
    }

    return outDialogs;
  } */

  // Forum topics (channel.pFlags.forum) AND botforum topics (user.pFlags.bot_forum_view)
  // both have their own per-topic historyStorage.readMaxId. Only legacy reply-thread
  // discussions in plain channels use the read cursor merged with the parent chat's.
  private isMergedReadCursorThread(peerId: PeerId, threadId?: number) {
    if(!threadId) {
      return false;
    }

    return !this.appChatsManager.isForum(peerId.toChatId()) && !this.appPeersManager.isBotforum(peerId);
  }

  /**
   * The inbox read cursor itself: every message above it has not been read yet.
   * Unlike {@link getReadMaxIdIfUnread} it does not collapse to 0 once the chat has
   * nothing left unread — that answer only makes sense for the unread delimiter and
   * the jump target; used to decide whether a single message is unread it would mark
   * EVERY message of a fully read chat as unread.
   */
  public getInboxReadMaxId(peerId: PeerId, threadId?: number) {
    const historyStorage = this.getHistoryStorage(peerId, threadId);
    if(this.isMergedReadCursorThread(peerId, threadId)) {
      const chatHistoryStorage = this.getHistoryStorage(peerId);
      return Math.max(chatHistoryStorage.readMaxId ?? 0, historyStorage.readMaxId);
    }

    // return peerId.isUser() ? Math.max(historyStorage.readMaxId, historyStorage.readOutboxMaxId) : historyStorage.readMaxId;
    return historyStorage.readMaxId;
  }

  public getReadMaxIdIfUnread(peerId: PeerId, threadId?: number) {
    const historyStorage = this.getHistoryStorage(peerId, threadId);
    const readMaxId = this.getInboxReadMaxId(peerId, threadId);
    const message = this.getMessageByPeer(peerId, historyStorage.maxId); // usually message is missing, so pFlags.out won't be there anyway
    return getReadMaxIdIfUnread({
      readMaxId,
      maxId: historyStorage.maxId,
      topMessageOut: message?.pFlags?.out,
      mergedThread: this.isMergedReadCursorThread(peerId, threadId)
    });
  }

  // public lolSet = new Set();
  public getTopMessages({
    limit,
    folderId,
    query,
    offsetTopic,
    filterType = this.dialogsStorage.getFilterType(folderId),
    excludeCommunityDialogs = folderId !== FOLDER_ID_ARCHIVE
  }: {
    limit: number,
    folderId: number,
    query?: string,
    offsetTopic?: ForumTopic,
    filterType?: FilterType,
    excludeCommunityDialogs?: boolean
  }, overwrite = false, cutoffAttempt = 0): Promise<{
    isEnd: boolean,
    count: number,
    dialogs: Array<Dialog | ForumTopic | SavedDialog>
  }> {
    const log = this.log.bindPrefix('getTopMessages-' + nextRandomUint(16));
    // const dialogs = this.dialogsStorage.getFolder(folderId);
    let offsetId = 0;
    let offsetPeerId: PeerId;
    let offsetIndex = 0;
    query ||= undefined;

    const isSearch = !!query;
    const peerId = this.dialogsStorage.isVirtualFilter(folderId) ? folderId : undefined;
    // * the main chat list (`messages.getDialogs`) is paged by the date, id and peer of the LAST dialog
    // * of the previous page, like tdesktop does — not by the oldest date seen, which a single dialog
    // * returned out of its date order would push far into the past, skipping every dialog in between
    const isDialogsList = !peerId && !isSearch && filterType !== FilterType.Forum && filterType !== FilterType.Saved;
    const paginationOffsets = isDialogsList ? this.dialogsStorage.getDialogsPaginationOffsets(folderId) : undefined;

    let offsetDate: number;
    if(paginationOffsets) {
      // * raw server values, sent as they are
      offsetDate = paginationOffsets.date;
      offsetId = paginationOffsets.id;
      offsetPeerId = paginationOffsets.peerId;
      offsetIndex = (offsetDate - this.timeManager.getServerTimeOffset()) * 0x10000;
    } else {
      offsetDate = this.dialogsStorage.getOffsetDate(folderId);
      if(offsetDate) {
        offsetIndex = offsetDate * 0x10000;
        offsetDate = this.timeManager.toServerTime(offsetDate);
      }
    }

    const useLimit = 100;
    const middleware = this.middleware.get();
    const cutoffGeneration = filterType === FilterType.Saved ?
      undefined :
      this.getChannelAvailableMinIdGeneration();
    // * read before the request: the dialogs' notification settings and drafts are older than what changed since
    const settingsAskedAt = this.appNotificationsManager.getSettingsClock();
    const draftsAskedAt = this.appDraftsManager.getDraftsClock();

    const processResult = (result: MessagesDialogs | MessagesForumTopics | MessagesSavedDialogs) => {
      if(!middleware()) {
        return null;
      }
      if(
        cutoffGeneration !== undefined &&
        cutoffGeneration !== this.getChannelAvailableMinIdGeneration() &&
        cutoffAttempt < CHANNEL_CUTOFF_RETRY_LIMIT
      ) {
        return this.getTopMessages({
          limit,
          folderId,
          query,
          offsetTopic,
          filterType,
          excludeCommunityDialogs
        }, true, cutoffAttempt + 1);
      }
      if(
        result._ === 'messages.dialogsNotModified' ||
        result._ === 'messages.savedDialogsNotModified'
      ) return null;
      if(result._ === 'messages.forumTopics') {
        result = this.dialogsStorage.processTopics(peerId, result) as MessagesForumTopics;
      }

      log('result', result);

      const shouldResetPinnedOrder =
        !peerId &&
        !offsetId &&
        !offsetDate &&
        !offsetPeerId &&
        folderId !== GLOBAL_FOLDER_ID;
      if(shouldResetPinnedOrder && folderId !== FOLDER_ID_ALL) {
        log('resetting pinned order', folderId);
        this.dialogsStorage.resetPinnedOrder(folderId);
      }

      if(!peerId && !offsetDate) {
        log('adding missed dialogs');
        // telegramMeWebManager.setAuthorized(true);
        this.appDraftsManager.addMissedDialogs();
      }

      // * from the raw response: saveApiResult and saveDialog rewrite the ids and dates below
      if(isDialogsList && (result._ === 'messages.dialogs' || result._ === 'messages.dialogsSlice')) {
        const nextOffsets = getDialogsPaginationOffsets(result.dialogs, result.messages);
        if(nextOffsets) {
          this.dialogsStorage.setDialogsPaginationOffsets(folderId, nextOffsets);
        }
      }

      this.saveApiResult(result);

      let maxSeenIdIncremented = !!offsetDate;
      let hasPrepend = false;
      const noIdsDialogs: BroadcastEvents['dialogs_multiupdate'] = new Map();
      const setFolderId: REAL_FOLDER_ID = folderId === GLOBAL_FOLDER_ID ? FOLDER_ID_ALL : folderId as REAL_FOLDER_ID;
      const saveGlobalOffset = (!!peerId && !isSearch) || folderId === GLOBAL_FOLDER_ID;
      let items: Array<Dialog | ForumTopic | SavedDialog>;
      if(result._ === 'messages.forumTopics') {
        items = result.topics as ForumTopic[];
      } else if(result._ === 'messages.savedDialogs' || result._ === 'messages.savedDialogsSlice') {
        items = result.dialogs as SavedDialog[];
      } else {
        items = this.dialogsStorage.filterDialogsForStorage(
          result.dialogs,
          shouldResetPinnedOrder && folderId === FOLDER_ID_ALL ? (order) => {
            log('seeding pinned order', folderId, order);
            this.dialogsStorage.handleDialogsPinned(folderId, order);
          } : undefined,
          settingsAskedAt
        );
      }

      log('saving', {setFolderId, saveGlobalOffset, noIdsDialogs, isSearch});
      forEachReverse(items, (dialog, idx, arr) => {
        if(!dialog) {
          arr.splice(idx, 1);
          return;
        }

        // ! никогда не передавать сюда folderId: ответ по папке 1 содержит ещё и закреплённые
        // ! диалоги папки 0 (см. комментарий у запроса), а folder_id сервер проставляет сам
        this.dialogsStorage.saveDialog({
          dialog,
          ignoreOffsetDate: !isSearch,
          saveGlobalOffset,
          settingsAskedAt,
          draftsAskedAt
        });

        if(dialog.peerId === undefined) {
          arr.splice(idx, 1);
          // this.log.error('bugged dialog?', dialog);
          // debugger;
          return;
        }

        if(
          !maxSeenIdIncremented &&
          !this.appPeersManager.isChannel(dialog.peerId || this.dialogsStorage.getDialogPeerId(dialog))
        ) {
          this.incrementMaxSeenId(dialog.top_message);
          maxSeenIdIncremented = true;
        }

        // if(!folderId && !dialog.folder_id) {
        //   this.lolSet.add(dialog.peerId);
        // }

        if(offsetIndex && getDialogIndex(dialog) > offsetIndex) {
          this.scheduleHandleNewDialogs(dialog.peerId, dialog);
          hasPrepend = true;
        }

        // ! это может случиться, если запрос идёт не по папке 0, а по 1. почему-то read'ов нет
        // ! в итоге, чтобы получить 1 диалог, делается первый запрос по папке 0, потом запрос для архивных по папке 1, и потом ещё перезагрузка архивного диалога
        if(
          !peerId &&
          !isSavedDialog(dialog) &&
          !getServerMessageId(dialog.read_inbox_max_id) &&
          !getServerMessageId(dialog.read_outbox_max_id) &&
          !dialog.unread_count &&
          getServerMessageId(dialog.top_message)
        ) {
          noIdsDialogs.set(dialog.peerId, {dialog: dialog as Dialog});

          this.log.error('noIdsDialogs', dialog, params);
        } else if(dialog.top_message) { // * fix sending status
          const topMessage = this.getMessageByPeer(dialog.peerId, dialog.top_message);
          if(topMessage) {
            this.setMessageUnreadByDialog(topMessage, dialog);
            this.dialogsStorage.setDialogToState(dialog);
          }
        }
      });

      if(noIdsDialogs.size) {
        // setTimeout(() => { // test bad situation
        const peerIds = [...noIdsDialogs.keys()];
        const promises = peerIds.map((peerId) => this.reloadConversation(peerId));
        Promise.all(promises).then(() => {
          this.rootScope.dispatchEvent('dialogs_multiupdate', noIdsDialogs);

          for(let i = 0; i < peerIds.length; ++i) {
            const peerId = peerIds[i];
            this.rootScope.dispatchEvent('dialog_unread', {
              peerId,
              dialog: this.getDialogOnly(peerId)
            });
          }
        });
        // }, 10e3);
      }

      const rawCount = (result as MessagesDialogs.messagesDialogsSlice).count;
      const count = (
        excludeCommunityDialogs &&
        !isSearch &&
        filterType === FilterType.Folder
      ) ? Math.max(
          0,
          (rawCount || 0) - this.appCommunitiesManager.getCommunityDialogsCount()
        ) : rawCount;

      // exclude empty draft dialogs
      const folderDialogs = this.dialogsStorage.getFolderDialogs(folderId, false);
      let dialogsLength = 0;
      if(!isSearch) for(let i = 0, length = folderDialogs.length; i < length; ++i) {
        const dialog = folderDialogs[i];
        if(getServerMessageId(dialog.top_message) || (dialog as Dialog).draft) {
          ++dialogsLength;
        } else {
          this.log.error('something strange with dialog', dialog);
        }
      }

      let isEnd: boolean;
      if(isSearch) {
        isEnd = !count || items.length === count;
      } else {
        isEnd = /* limit > dialogsResult.dialogs.length || */
          !count ||
          dialogsLength >= count ||
          !items.length;
      }

      if(isEnd && !isSearch) {
        this.dialogsStorage.setDialogsLoaded(folderId, true);
      }

      if(hasPrepend) {
        this.scheduleHandleNewDialogs();
      } else {
        this.rootScope.dispatchEvent('dialogs_multiupdate', new Map());
      }

      log('end', {isEnd, hasPrepend, offsetDate: this.dialogsStorage.getOffsetDate(folderId)});

      const dialogs = items;
      const slicedDialogs = limit === useLimit ? dialogs : dialogs.slice(0, limit);

      if(result._ === 'messages.forumTopics' && !isSearch) {
        this.dialogsStorage.updateForumTopicsPaginationOffsets(peerId, result.topics as ForumTopic[]);
      }

      return {
        isEnd: isEnd && slicedDialogs[slicedDialogs.length - 1] === dialogs[dialogs.length - 1],
        count: Math.max(count || 0, items.length),
        dialogs: slicedDialogs
      };
    };

    const requestOptions: InvokeApiOptions & {overwrite?: boolean} = {
      // timeout: APITIMEOUT,
      noErrorBox: true,
      overwrite
    };

    let promise: Promise<Awaited<ReturnType<typeof processResult>>>, method: string, params: any;
    if(filterType === FilterType.Forum) {
      // ! topics are paginated by the offsets of the LAST topic of the previous page, not by the
      // ! folder's global offset date: the latter is never filled for forums (it comes from the
      // ! peer's own history, which topics don't share), so paging with it repeats the first page
      // ! forever and the list freezes after ~100 topics.
      // ! the offsets are the per-forum ones advanced strictly in the server's response order —
      // ! never the tail of the locally sorted list: drafts reorder it, and topics fetched by id
      // ! (every topic draft injects its topic on startup) can sit far below the loaded frontier,
      // ! so a tail-derived offset would make the next page skip everything in between.
      // ! server search still pages by its own results' tail; the top message is read from the
      // ! peer's own storage: a botforum's peer is a user, so its mids are legacy ones and a
      // ! by-id lookup could pick another chat's message
      const paginationOffsets = !isSearch && this.dialogsStorage.getForumTopicsPaginationOffsets(peerId);
      const offsetTopicMessage = offsetTopic &&
        this.getMessageFromStorage(this.getHistoryMessagesStorage(peerId), offsetTopic.top_message);
      promise = this.apiManager.invokeApiSingleProcess({
        method: method = 'messages.getForumTopics',
        params: params = {
          peer: this.appPeersManager.getInputPeerById(peerId),
          limit: useLimit,
          ...(paginationOffsets ? {
            offset_date: paginationOffsets.date,
            offset_id: paginationOffsets.id,
            offset_topic: paginationOffsets.topic
          } : {
            offset_date: offsetTopicMessage?.date || offsetTopic?.date || 0,
            offset_id: offsetTopic ? getServerMessageId(offsetTopic.top_message) : 0,
            offset_topic: offsetTopic ? getServerMessageId(offsetTopic.id) : 0,
            q: query
          })
        },
        options: requestOptions,
        processResult
      });
    } else if(filterType === FilterType.Saved) {
      promise = this.apiManager.invokeApiSingleProcess({
        method: method = 'messages.getSavedDialogs',
        params: params = {
          offset_date: offsetDate,
          offset_id: offsetId,
          offset_peer: this.appPeersManager.getInputPeerById(offsetPeerId),
          limit: useLimit,
          hash: '0'
        },
        options: requestOptions,
        processResult
      });
    } else {
      // ! ВНИМАНИЕ: ОЧЕНЬ СЛОЖНАЯ ЛОГИКА:
      // ! если делать запрос сначала по папке 0, потом по папке 1, по индексу 0 в массиве будет один и тот же диалог, с dialog.pFlags.pinned, ЛОЛ???
      // ! т.е., с запросом folder_id: 1, и exclude_pinned: 0, в результате будут ещё и закреплённые с папки 0
      promise = this.apiManager.invokeApiSingleProcess({
        method: method = 'messages.getDialogs',
        params: params = {
          folder_id: folderId,
          offset_date: offsetDate,
          offset_id: offsetId,
          offset_peer: this.appPeersManager.getInputPeerById(offsetPeerId),
          limit: useLimit,
          hash: '0'
        },
        options: requestOptions,
        processResult
      });
    }

    log('invoke', method, params);

    return promise;
  }

  public async forwardMessagesInner(options: MessageForwardParams) {
    let {peerId, fromPeerId, mids} = options;
    // delete options.replyToMsgId;
    // delete options.threadId;

    peerId = this.appPeersManager.getPeerMigratedTo(peerId) || peerId;
    mids = mids.slice().sort((a, b) => a - b);

    for(let i = 0, length = mids.length; i < length; ++i) {
      const mid = mids[i];
      const originalMessage = this.getMessageByPeer(fromPeerId, mid) as Message.message;
      if(originalMessage.pFlags.is_outgoing && !originalMessage.rich_message) { // this can happen when forwarding a changelog
        this.sendText({
          peerId,
          threadId: options.threadId,
          sendAsPeerId: options.sendAsPeerId,
          text: originalMessage.message,
          entities: originalMessage.entities,
          scheduleDate: options.scheduleDate,
          silent: options.silent,
          confirmedPaymentResult: options.confirmedPaymentResult
        });

        mids.splice(i--, 1);
        --length;
      }
    }

    if(!mids.length) {
      return Promise.resolve();
    }

    const config = await this.apiManager.getConfig();
    const overflowMids = mids.splice(config.forwarded_count_max, mids.length - config.forwarded_count_max);

    const keepsAuthor = mids.some((mid) => forwardKeepsAuthor(
      this.getMessageByPeer(fromPeerId, mid) as Message.message,
      !!options.allowDropRichAuthor
    ));
    const dropCaptions = !!options.dropCaptions && !keepsAuthor;
    const dropAuthor = (!!options.dropAuthor || dropCaptions) && !keepsAuthor;

    const groups: {
      [groupId: string]: {
        tempId: string,
        messages: Message.message[]
      }
    } = {};

    const newMids: number[] = [];
    const newMessages = mids.map((mid) => {
      const originalMessage = this.getMessageByPeer(fromPeerId, mid) as Message.message;
      const message: Message.message = this.generateOutgoingMessage(peerId, options);
      newMids.push(message.id);

      const keys: Array<keyof Message.message> = [
        'entities',
        'media',
        'rich_message'
        // 'reply_markup'
      ];

      const flags: Array<keyof Message.message['pFlags']> = [
        'invert_media'
      ];

      // Only Premium accounts can hide the author of rich messages. Keep the
      // optimistic header aligned with the server.
      if(!dropAuthor) {
        message.fwd_from = this.generateForwardHeader(peerId, originalMessage);
        keys.push('views', 'forwards');

        if(message.fwd_from?.from_name && peerId === this.appPeersManager.peerId) {
          delete message.from_id;
        }
      }

      if(!dropCaptions || !originalMessage.media) {
        keys.push('message');
      }

      const replyToMid = (originalMessage.reply_to as MessageReplyHeader.messageReplyHeader)?.reply_to_msg_id;
      const replyToMessageIdx = mids.indexOf(replyToMid);
      if(replyToMid && replyToMessageIdx !== -1) {
        const newReplyToMid = newMids[replyToMessageIdx];
        message.reply_to = {
          _: 'messageReplyHeader',
          reply_to_msg_id: newReplyToMid,
          pFlags: {}
        };

        /* this.invokeAfterMessageIsSent(newReplyToMid, 'reply', async(originalMessage) => {
          message.reply_to.reply_to_msg_id = originalMessage.mid;
        }); */
      }

      keys.forEach((key) => {
        // @ts-ignore
        message[key] = copy(originalMessage[key]);
      });

      flags.forEach((key) => {
        // @ts-ignore
        message.pFlags[key] = originalMessage.pFlags[key];
      });

      const document = (message.media as MessageMedia.messageMediaDocument)?.document as MyDocument;
      if(document) {
        const types: MyDocument['type'][] = ['round', 'voice'];
        if(types.includes(document.type)) {
          (message as MyMessage).pFlags.media_unread = true;
        }

        if(document.sticker && !this.rootScope.premium) {
          const effectThumb = getStickerEffectThumb(document);
          if(effectThumb) {
            (message.media as MessageMedia.messageMediaDocument).pFlags.nopremium = true;
          }
        }
      }

      // a widget forwarded is a copy (widget-sandbox docs/tgw-format.md): never the original's chat state, and whether it
      // may ask the bot is the server's to say (fwd_allow_queries, which the original does not show)
      if(message.media?._ === 'messageMediaWidget') {
        message.media.pFlags = {is_copy: true};
        delete message.media.chat_data;
      }

      if(originalMessage.grouped_id) {
        const group = groups[originalMessage.grouped_id] ??= {tempId: '' + ++this.groupedTempId, messages: []};
        group.messages.push(message);
      }

      if(originalMessage.restriction_reason) {
        message.restriction_reason = originalMessage.restriction_reason;
      }

      if(peerId === this.appPeersManager.peerId) {
        message.saved_peer_id = this.appPeersManager.getOutputPeer(fromPeerId);
      }

      return message;
    });

    for(const groupId in groups) {
      const group = groups[groupId];
      if(group.messages.length > 1) {
        group.messages.forEach((message) => {
          message.grouped_id = group.tempId;
        });

        // * save factcheck to new message
        const originalMainMessage = getMainGroupedMessage(this.getMessagesByGroupedId(groupId));
        const message = getMainGroupedMessage(group.messages);
        if(originalMainMessage.factcheck) {
          message.factcheck = originalMainMessage.factcheck;
        }
      }
    }

    try {
      newMessages.forEach((message) => {
        this.beforeMessageSending(message, {
          isScheduled: !!options.scheduleDate || undefined,
          sequential: true,
          threadId: message.peerId === this.appPeersManager.peerId ? fromPeerId : undefined,
          confirmedPaymentResult: options.confirmedPaymentResult
        });
      });
    } catch(err) {
      // * bailing out halfway would strand the already registered messages as pending forever,
      // * and nothing would ever be sent — drop them all and let the caller see the failure
      newMessages.forEach((message) => this.cancelPendingMessage(message.random_id));
      this.log.error('forwardMessages: failed to prepare messages', err, fromPeerId, mids);
      throw err;
    }

    const sentRequestOptions: PendingAfterMsg = {};
    if(this.pendingAfterMsgs[peerId]) {
      sentRequestOptions.afterMessageId = this.pendingAfterMsgs[peerId].messageId;
    }

    const paidStars = options.confirmedPaymentResult ? options.confirmedPaymentResult?.starsAmount * mids.length : undefined;

    // Resolved now, not inside `send()`: a paid forward is queued and only sent once the user
    // confirms, by which time an ephemeral message may already be gone from the storage.
    const forwardIds = mids.map((mid) => (options.fromEphemeral ?
      (this.getMessageByPeer(fromPeerId, mid) as MyEphemeralMessage).ephemeral_id :
      getServerMessageId(mid)
    ));

    const send = () => this.apiManager.invokeApiAfter('messages.forwardMessages', {
      from_peer: this.appPeersManager.getInputPeerById(fromPeerId),
      from_ephemeral: options.fromEphemeral || undefined,
      id: forwardIds,
      random_id: newMessages.map((message) => message.random_id),
      to_peer: this.appPeersManager.getInputPeerById(peerId),
      with_my_score: options.withMyScore,
      silent: options.silent,
      schedule_date: options.scheduleDate,
      schedule_repeat_period: options.scheduleRepeatPeriod || undefined,
      drop_author: dropAuthor || undefined,
      drop_media_captions: dropCaptions || undefined,
      send_as: options.sendAsPeerId ? this.appPeersManager.getInputPeerById(options.sendAsPeerId) : undefined,
      top_msg_id: options.threadId ? this.appMessagesIdsManager.generateMessageId(options.threadId) : undefined,
      video_timestamp: options.videoTimestamp,
      allow_paid_stars: paidStars,
      reply_to: this.getInputReplyTo({
        peerId,
        replyToMonoforumPeerId: options.replyToMonoforumPeerId,
        replyToMsgId: this.appPeersManager.isBotforum(peerId) ? options.threadId : undefined
      })
    }, sentRequestOptions).then((updates) => {
      this.log('forwardMessages updates:', updates);
      this.apiUpdatesManager.processUpdateMessage(updates);
      this.apiUpdatesManager.processPaidMessageUpdate({
        paidStars,
        reservationId: options.confirmedPaymentResult?.reservationId
      });
    }, (error: ApiError) => {
      const repayRequest = this.repayRequestHandler.tryRegisterRequest({
        error,
        messageCount: newMessages.length,
        paidStars,
        repayCallback: (override) => {
          newMessages.forEach(message => {
            this.cancelPendingMessage(message.random_id);
          });
          this.forwardMessagesInner({...options, mids, ...override});
        },
        reservationId: options.confirmedPaymentResult?.reservationId
      });

      this.onMessagesSendError(newMessages, error, repayRequest);
      throw error;
    }).finally(() => {
      if(this.pendingAfterMsgs[peerId] === sentRequestOptions) {
        delete this.pendingAfterMsgs[peerId];
      }
    });

    const cancel = () => {
      newMessages.forEach(message => this.cancelPendingMessage(message.random_id));
    };

    this.pendingAfterMsgs[peerId] = sentRequestOptions;

    if(options.confirmedPaymentResult?.canUndo) {
      this.paidMessagesQueue.add(peerId, {
        send: () => void send(),
        cancel
      });

      if(overflowMids.length) this.forwardMessages({
        ...options,
        peerId,
        fromPeerId,
        mids: overflowMids
      });

      return;
    }

    const promises: Promise<any>[] = [send()];
    if(overflowMids.length) {
      promises.push(this.forwardMessages({
        ...options,
        peerId,
        fromPeerId,
        mids: overflowMids
      }));
    }

    return Promise.all(promises).then(noop);
  }

  public async forwardMessages(options: MessageForwardParams) {
    const ephemeralMids: number[] = [];
    const regularMids: number[] = [];
    for(const mid of options.mids) {
      const message = this.getMessageByPeer(options.fromPeerId, mid);
      // an anchored ephemeral message shows content that is not its own — forwarding it would
      // pass on the bot's stand-in as if the sender had written it
      if(isAnchoredEphemeralMessage(message)) {
        continue;
      }

      // layer 229 forwards an ephemeral message by its ephemeral id with `from_ephemeral` set.
      // The two id spaces cannot share one request, so they are sent apart.
      if(this.isEphemeralMessage(message)) {
        ephemeralMids.push(mid);
      } else if(!this.isEphemeralMessageId(mid)) {
        regularMids.push(mid);
      }
    }

    options = {...options, mids: [...regularMids, ...ephemeralMids]};
    if(!options.mids.length) {
      return;
    }

    if(
      options.replyToMsgId &&
      (
        this.isEphemeralMessageId(options.replyToMsgId) ||
        this.isEphemeralMessage(this.getMessageByPeer(options.peerId, options.replyToMsgId))
      )
    ) {
      return;
    }

    await this.checkSendOptions(options);
    const allowDropRichAuthor = !!this.rootScope.premium;

    const {peerId, fromPeerId} = options;
    const promises: Promise<any>[] = [];

    if(ephemeralMids.length) {
      promises.push(this.forwardMessagesInner({
        ...options,
        allowDropRichAuthor,
        peerId,
        fromPeerId,
        mids: ephemeralMids,
        fromEphemeral: true
      }));
    }

    if(regularMids.length) {
      const channelId = this.appPeersManager.isChannel(fromPeerId) ? fromPeerId.toChatId() : undefined;
      const splitted = this.appMessagesIdsManager.splitMessageIdsByChannels(regularMids, channelId);
      promises.push(...splitted.map(([_channelId, {mids}]) => {
        return this.forwardMessagesInner({
          ...options,
          allowDropRichAuthor,
          peerId,
          fromPeerId: _channelId ? channelId.toPeerId(true) : this.getMessageByPeer(fromPeerId, mids[0]).peerId,
          mids,
          fromEphemeral: false
        });
      }));
    }

    return Promise.all(promises).then(noop);
  }

  public generateEmptyMessage(mid: number): Message.message | Message.messageService {
    return undefined;
    // return {
    //   _: 'messageEmpty',
    //   id: getServerMessageId(mid),
    //   mid,
    //   deleted: true,
    //   pFlags: {}
    // };
  }

  private onMessagesSendError(messages: Message.message[], error?: ApiError, repayRequest?: RepayRequest) {
    messages.forEach((message) => {
      if(message.error === error) {
        return;
      }

      // * cancel uploading rest of files if it's a single-message album
      const {uploadingFileName} = message;
      if(uploadingFileName?.length > 1) {
        uploadingFileName.forEach((name) => {
          this.apiFileManager.cancelDownload(name);
        });
      }

      // * in the storage the send put it into (a scheduled message is the scheduled list's). One no longer there - its
      // * send called off while it was going - is gone, and is not put back
      const storage = this.getMessagesStorage(message.storageKey ?? this.getHistoryMessagesStorage(message.peerId));
      if(storage.has(message.mid)) this.modifyMessage(message, (message) => {
        if(error) {
          message.error = error;
          message.repayRequest = repayRequest;
        } else {
          delete message.error;
          delete message.repayRequest;
        }
      }, storage, true);

      if(error) {
        this.rootScope.dispatchEvent('message_error', {storageKey: message.storageKey, peerId: message.peerId, tempId: message.mid, error});

        const dialog = this.getDialogOnly(message.peerId);
        if(dialog) {
          this.rootScope.dispatchEvent('dialog_unread', {peerId: message.peerId, dialog});
        }
      }
    });
  }

  private onMessageModification(message: MyMessage, storage?: MessagesStorage | MessagesStorageKey) {
    this.setMessageToStorage(storage ?? this.getHistoryMessagesStorage(message.peerId), message);
  }

  public updateMessageContextForDeletion(message: MyMessage, deletion?: boolean, newMid?: number) {
    const context = this.getReferenceContextByMessage(message, true);
    if(!context) {
      return;
    }

    let deleted = false;
    const {searchStorages} = context;
    searchStorages?.forEach((searchStorage) => {
      if(!deletion && searchStorage.filterMessage(message)) {
        return;
      }

      deleted = true;

      searchStorage.history.delete(message.mid);
      if(searchStorage.count) {
        searchStorage.count = Math.max(0, searchStorage.count - 1);
      }

      searchStorages.delete(searchStorage);

      if(this.historyMaxIdSubscribed.has(searchStorage.key) && !newMid) {
        this.rootScope.dispatchEvent('history_delete_key', {historyKey: searchStorage.key, mid: message.mid});
      }
    });

    if(!deleted) {
      return;
    }

    if(searchStorages && !searchStorages.size) {
      delete context.searchStorages;
    }

    if(!Object.keys(context).length) {
      delete this.references[message.peerId + '_' + message.mid];
    }
  }

  public updateMessageContextForInserting(message: MyMessage) {
    // * a scheduled message is no result of the chat's searches until it is sent
    if((message as Message.message).pFlags?.is_scheduled) {
      return;
    }

    const threadId = getMessageThreadId(message);
    const searchStorages = this.searchesStorage[message.peerId];
    if(!searchStorages) {
      return;
    }

    const context = this.getReferenceContextByMessage(message, true);
    const contextSearchStorages = context?.searchStorages;

    const searchStorages2 = filterUnique([searchStorages[undefined as number], searchStorages[threadId]].filter(Boolean));
    searchStorages2.forEach((searchStorages) => {
      for(const key in searchStorages) {
        const searchStorage = searchStorages[key];
        if(contextSearchStorages?.has(searchStorage)) {
          continue;
        }

        if(!searchStorage.filterMessage(message)) {
          continue;
        }

        const {first, last} = searchStorage.history;
        const {mid} = message;

        let inserted = true;
        if(first.isEnd(SliceEnd.Both) && first[0] === undefined) {
          searchStorage.history.unshift(mid);
        } else if(first.isEnd(SliceEnd.Bottom) && first[0] < mid) {
          searchStorage.history.unshift(mid);
        } else if(last.isEnd(SliceEnd.Top) && last[last.length - 1] > mid) {
          searchStorage.history.push(mid);
        } else {
          const found = searchStorage.history.findSliceOffset(mid);
          const slice = found?.slice || [] as number[];
          const lowerIndex = slice.findIndex((_mid) => mid > _mid);
          const lowerValue = slice[lowerIndex];
          const higherValue = slice[lowerIndex - 1];
          if(lowerValue && higherValue) {
            slice.splice(lowerIndex, 0, mid);
          } else {
            inserted = false;
            this.log.error('cannot insert message for search filter', message, found, searchStorage);
          }
        }

        if(inserted) {
          searchStorage.onMidInsertion(mid);
          ++searchStorage.count;
        }

        this.log('inserting message for search filter', message.mid, key);
      }
    });
  }

  public updateMessageContext(message: MyMessage) {
    this.updateMessageContextForDeletion(message);
    this.updateMessageContextForInserting(message);
  }

  public modifyMessage<T extends MyMessage>(
    message: T,
    callback: (message: T) => T | void,
    storage?: false | MessagesStorage | MessagesStorageKey,
    local?: boolean
  ) {
    message = callback(message) || message;
    if(storage !== false) this.onMessageModification(message, storage);
    if(!local) this.setDialogToStateIfMessageIsTop(message);
    this.updateMessageContext(message);

    return message;
  }

  private iterateHistoryStorages(
    storages: HistoryStorage | Record<string, HistoryStorage>,
    callback: (storage: HistoryStorage) => void
  ) {
    if(!storages) {
      return;
    }

    if('key' in storages) {
      callback(storages as HistoryStorage);
      return;
    }

    for(const key in storages) {
      const storage = storages[key];
      this.iterateHistoryStorages(storage, callback);
    }
  }

  public mirrorAllMessages(port?: MessageEventSource) {
    const mirror: Mirrors['messages'] = {};
    [
      this.messagesStorageByPeerId,
      this.scheduledMessagesStorage,
      this.welcomeMessagesStorage
    ].forEach((storages) => {
      for(const key in storages) {
        const storage = storages[key];
        mirror[storage.key] = Object.fromEntries(storage.entries());
      }
    });

    MTProtoMessagePort.getInstance<false>().invokeVoid('mirror', {
      name: 'messages',
      value: mirror,
      accountNumber: this.getAccountNumber()
    }, port);

    const historyMirror: Mirrors['historyStorage'] = {};
    [
      this.historiesStorage,
      this.searchesStorage,
      this.threadsStorage
    ].forEach((storages) => {
      this.iterateHistoryStorages(storages as any, (historyStorage) => {
        historyMirror[historyStorage.key] = this.historyStorageAsTransferable(historyStorage);
      });
    });

    MTProtoMessagePort.getInstance<false>().invokeVoid('mirror', {
      name: 'historyStorage',
      value: historyMirror,
      accountNumber: this.getAccountNumber()
    }, port);
  }

  // * The worker keeps the full message cache for every account; the tab only mirrors slices of it.
  // * Counts only - a per-message byte estimate would cost more than it is worth (see memoryStats).
  public getMemoryStats() {
    const countStorages = (byKey: {[key: string]: MessagesStorage}) => {
      let storages = 0, messages = 0;
      for(const key in byKey) {
        ++storages;
        messages += byKey[key].size;
      }

      return {storages, messages};
    };

    const history = countStorages(this.messagesStorageByPeerId);
    const grouped = countStorages(this.groupedMessagesStorage);
    const scheduled = countStorages(this.scheduledMessagesStorage);
    const logs = countStorages(this.logsMessagesStorage);

    let threadHistories = 0;
    for(const peerId in this.threadsStorage) {
      threadHistories += Object.keys(this.threadsStorage[peerId]).length;
    }

    return {
      messageStorages: history.storages + grouped.storages + scheduled.storages + logs.storages,
      cachedMessages: history.messages + grouped.messages + scheduled.messages + logs.messages,
      historyStorages: Object.keys(this.historiesStorage).length,
      threadHistoryStorages: threadHistories,
      searchStorages: Object.keys(this.searchesStorage).length
    };
  }

  public getMessagesStorageByKey(key: MessagesStorageKey) {
    const s = key.split('_');
    const peerId: PeerId = +s[0];
    const type: MessagesStorageType = s[1] as any;
    if(type === 'welcome') return this.getWelcomeMessagesStorage(peerId);
    return type === 'scheduled' ? this.getScheduledMessagesStorage(peerId) : this.getHistoryMessagesStorage(peerId);
  }

  public getMessageFromStorage(storage: MessagesStorage | MessagesStorageKey, mid: number) {
    storage = this.getMessagesStorage(storage);

    const localMessage = storage?.get(mid);
    if(this.isEphemeralMessage(localMessage)) {
      return localMessage;
    }

    // * use global storage instead
    if(storage?.type === 'history' && isGlobalHistoryMessageId(mid)) {
      storage = this.getGlobalHistoryMessagesStorage();
    }

    return storage?.get(mid)/*  || this.generateEmptyMessage(mid) */;
  }

  public setMessageToStorage(storage: MessagesStorage | MessagesStorageKey, message: MyMessage) {
    storage = this.getMessagesStorage(storage);

    const {mid} = message;
    // * global storage mirror
    if(
      storage?.type === 'history' &&
      isGlobalHistoryMessageId(mid) &&
      storage.peerId !== GLOBAL_HISTORY_PEER_ID &&
      !this.isDeliveredEphemeralMessage(message)
    ) {
      const globalStorage = this.getGlobalHistoryMessagesStorage();
      this.setMessageToStorage(globalStorage, message);
    }

    if(storage.type !== 'grouped') {
      MTProtoMessagePort.getInstance<false>().invokeVoid('mirror', {
        name: 'messages',
        key: joinDeepPath(storage.key, mid),
        value: message,
        accountNumber: this.getAccountNumber()
      });
    }

    return storage?.set(mid, message);
  }

  public deleteMessageFromStorage(storage: MessagesStorage, mid: number) {
    const message = storage?.get(mid);
    if(
      storage?.type === 'history' &&
      isGlobalHistoryMessageId(mid) &&
      storage.peerId !== GLOBAL_HISTORY_PEER_ID &&
      !this.isDeliveredEphemeralMessage(message)
    ) {
      const globalStorage = this.getGlobalHistoryMessagesStorage();
      this.deleteMessageFromStorage(globalStorage, mid);
    }

    if(storage.type !== 'grouped') {
      MTProtoMessagePort.getInstance<false>().invokeVoid('mirror', {
        name: 'messages',
        key: joinDeepPath(storage.key, mid),
        accountNumber: this.getAccountNumber()
      });
    }

    return storage?.delete(mid);
  }

  public deleteMessageFromHistoryStorage(peerId: PeerId, mid: number) {
    const storage = this.getHistoryMessagesStorage(peerId);
    return this.deleteMessageFromStorage(storage, mid);
  }

  private createMessageStorage(peerId: PeerId, type: MessagesStorageType) {
    const storage: MessagesStorage = new Map() as any;
    storage.peerId = peerId;
    storage.type = type;
    storage.key = `${peerId}_${type}`;

    /* let num = 0;
    Object.defineProperty(storage, 'num', {
      get: () => ++num,
      set: (_num: number) => num = _num,
      enumerable: false
    });

    Object.defineProperty(storage, 'generateIndex', {
      value: (message: any) => {
        if(message.index === undefined) {
          message.index = (message.date * 0x10000) + (storage.num & 0xFFFF);
        }
      },
      enumerable: false
    }); */

    return storage;
  }

  public getHistoryMessagesStorage(peerId: PeerId) {
    return this.messagesStorageByPeerId[peerId] ??= this.createMessageStorage(peerId, 'history');
  }

  public getLogsMessagesStorage(peerId: PeerId) {
    return this.logsMessagesStorage[peerId] ??= this.createMessageStorage(peerId, 'logs');
  }

  public getGlobalHistoryMessagesStorage() {
    return this.getHistoryMessagesStorage(GLOBAL_HISTORY_PEER_ID);
  }

  public getMessagesStorage(key: MessagesStorageKey | MessagesStorage): MessagesStorage {
    if(typeof(key) === 'object') {
      return key;
    } else {
      return this.getMessagesStorageByKey(key);
    }
  }

  public getMessageById(messageId: number) {
    if(isGlobalHistoryMessageId(messageId)) {
      return this.getMessageFromStorage(this.getGlobalHistoryMessagesStorage(), messageId);
    }

    return this.generateEmptyMessage(messageId);

    // for(const peerId in this.messagesStorageByPeerId) {
    //   if(this.appPeersManager.isChannel(peerId.toPeerId())) {
    //     continue;
    //   }

    //   const message = this.messagesStorageByPeerId[peerId].get(messageId);
    //   if(message) {
    //     return message;
    //   }
    // }

    // return this.getMessageFromStorage(null, messageId);
  }

  /**
   * The chat a message id is known under by deletedMessages, missingMessages and the single-message requests: a server
   * id of a basic group is account-wide, so it goes under the global history's; a temporary id stays its chat's.
   */
  private getMessageIdPeerId(peerId: PeerId, mid: number) {
    return peerId.isAnyChat() && isGlobalHistoryMessageId(mid) ? GLOBAL_HISTORY_PEER_ID : peerId;
  }

  public getMessageByPeer(peerId: PeerId, messageId: number) {
    if(!peerId) {
      return this.getMessageById(messageId);
    }

    return this.getMessageFromStorage(this.getHistoryMessagesStorage(peerId), messageId);
  }

  public getMessageByPeerOrFromLogs(peerId: PeerId, messageId: number) {
    if(!peerId) {
      return this.getMessageById(messageId);
    }

    return this.getMessageFromStorage(this.getHistoryMessagesStorage(peerId), messageId) || this.getMessageFromStorage(this.getLogsMessagesStorage(peerId), messageId);
  }

  public getMessagePeer(message: any): PeerId {
    const toId = message?.peer_id && this.appPeersManager.getPeerId(message.peer_id) || NULL_PEER_ID;

    return toId;
  }

  public getDialogOnly(peerId: PeerId) {
    return this.dialogsStorage.getDialogOnly(peerId);
  }

  public cantForwardDeleteMids(storageKey: MessagesStorageKey, mids: number[]) {
    const storage = this.getMessagesStorage(storageKey);
    let cantForward = !mids.length, cantDelete = !mids.length;
    for(const mid of mids) {
      const message = this.getMessageFromStorage(storage, mid);
      if(!cantForward) {
        cantForward = !this.canForward(message);
      }

      if(!cantDelete) {
        cantDelete = !this.canDeleteMessage(message);
      }

      if(cantForward && cantDelete) break;
    }

    return {cantForward, cantDelete};
  }

  // * the counts of a chat, or of a topic of its forum together with the forum's, which sums its topics' up. A thread
  // * of comments has none of its own: its chat's are asked for
  public reloadConversationOrTopic(peerId: PeerId, threadId?: number) {
    const topicId = this.getForumThreadId(peerId, threadId);
    if(topicId) {
      this.dialogsStorage.getForumTopicById(peerId, topicId).catch(noop);
    }

    this.reloadConversation(peerId);
  }

  // * the counts a thread's unread mention, reaction or vote is in: its forum topic's, or - for a topic not loaded here
  // * and a thread of comments - its chat's
  private getThreadCountsDialog(peerId: PeerId, threadId?: number) {
    return (this.dialogsStorage.getAnyDialog(peerId, threadId) ?? this.dialogsStorage.getAnyDialog(peerId)) as Dialog | ForumTopic;
  }

  /** Whether the chat is yet to be asked for (scheduleHandleNewDialogs), or its request yet to be answered */
  public isReloadingConversation(peerId: PeerId) {
    return this.reloadConversationsPeers.has(peerId) || isDialogToReload(this.newDialogsToHandle.get(peerId));
  }

  public reloadConversation(inputPeer?: PeerId | InputPeer): CancellablePromise<Dialog>;
  public reloadConversation(inputPeer: PeerId | InputPeer, useThrottled?: boolean): CancellablePromise<Dialog>;
  public reloadConversation(inputPeer: PeerId | InputPeer, useThrottled?: boolean) {
    const log = this.log.bindPrefix('reloadConversation');
    let promise: CancellablePromise<Dialog>;
    if(inputPeer !== undefined) {
      const peerId = this.appPeersManager.getPeerId(inputPeer);

      let obj = this.reloadConversationsPeers.get(peerId);
      if(obj && (useThrottled || !obj.sentRequest)) {
        promise = obj.promise;
      }

      log.warn({peerId, throttled: !!promise, sentRequest: obj?.sentRequest});

      if(promise) {
        return promise;
      }

      promise = deferredPromise();
      this.reloadConversationsPeers.set(peerId, obj = {
        inputDialogPeer: this.appPeersManager.getInputDialogPeerById(inputPeer),
        promise
      });
    }

    if(this.reloadConversationsPromise) {
      return promise || this.reloadConversationsPromise;
    }

    log('creating throttled promise');
    this.reloadConversationsPromise = pause(0).then(() => {
      const reloadConversationsPeers = new Map(this.reloadConversationsPeers);
      const inputDialogPeers = [...reloadConversationsPeers.values()].map((obj) => {
        obj.sentRequest = true;
        return obj.inputDialogPeer;
      });

      const fullfillLeft = () => {
        log('fullfilling left', reloadConversationsPeers);
        for(const [peerId, obj] of reloadConversationsPeers) {
          if(this.reloadConversationsPeers.get(peerId) === obj) {
            this.reloadConversationsPeers.delete(peerId);
          }

          obj.promise.resolve(undefined);
        }
      };

      const invoke = async() => {
        for(let attempt = 0; ; ++attempt) {
          const cutoffGenerations = new Map(
            [...reloadConversationsPeers.keys()].map((peerId) => [
              peerId,
              this.getChannelAvailableMinIdGeneration(peerId)
            ])
          );
          const cutoffChanged = () => attempt < CHANNEL_CUTOFF_RETRY_LIMIT &&
            [...cutoffGenerations].some(([peerId, generation]) => (
              generation !== this.getChannelAvailableMinIdGeneration(peerId)
            ));
          const settingsAskedAt = this.appNotificationsManager.getSettingsClock();
          const draftsAskedAt = this.appDraftsManager.getDraftsClock();
          const result = await this.apiManager.invokeApi(
            'messages.getPeerDialogs',
            {peers: inputDialogPeers},
            {floodMaxTimeout: Infinity}
          );
          if(cutoffChanged()) {
            continue;
          }
          const currentState = this.apiUpdatesManager.updatesState;
          const {state} = result;
          if(currentState.pts && currentState.pts !== state.pts) {
            this.log.warn('current pts is different, will try again', currentState.pts, state.pts);
            await pause(500);
            continue;
          }

          if(cutoffChanged()) {
            continue;
          }

          log('result', result);

          for(const [peerId, obj] of reloadConversationsPeers) {
            if(this.reloadConversationsPeers.get(peerId) === obj) {
              this.reloadConversationsPeers.delete(peerId);
            }
          }

          this.dialogsStorage.applyDialogs(result, undefined, settingsAskedAt, draftsAskedAt);

          result.dialogs.forEach((dialog) => {
            if(dialog._ !== 'dialog') {
              return;
            }

            const peerId = dialog.peerId;
            if(!peerId) {
              return;
            }

            const obj = reloadConversationsPeers.get(peerId);
            obj.promise.resolve(dialog as Dialog);
            reloadConversationsPeers.delete(peerId);
          });
          return;
        }
      };

      return invoke().catch((err) => {
        log.error(err);
      }).then(() => {
        fullfillLeft();

        this.reloadConversationsPromise = null;
        if(this.reloadConversationsPeers.size) {
          this.reloadConversation();
        }
      });
    });

    return promise || this.reloadConversationsPromise;
  }

  public getConversationPreviews(
    peerIds: PeerId[]
  ): ConversationPreview[] {
    return filterUnique(peerIds).map((peerId) => {
      const dialog = this.getDialogOnly(peerId);
      const historyTopMessage = this.getHistoryStorage(peerId).maxId;
      const dialogLastMessage = dialog?.top_message ?
        this.getMessageByPeer(peerId, dialog.top_message) :
        undefined;
      return {
        peerId,
        dialog,
        lastMessage: dialogLastMessage || (historyTopMessage ?
          this.getMessageByPeer(peerId, historyTopMessage) :
          undefined)
      };
    });
  }

  private loadConversationPreview(
    peerId: PeerId
  ): Promise<ConversationPreview> {
    const currentPromise = this.conversationPreviewPromises.get(peerId);
    if(currentPromise) {
      return currentPromise;
    }

    let resolvePreview: (preview: ConversationPreview) => void;
    const promise = new Promise<ConversationPreview>((resolve) => {
      resolvePreview = resolve;
    });
    this.conversationPreviewPromises.set(peerId, promise);
    this.conversationPreviewLoadQueue.push({
      load: async() => {
        try {
          const result = await this.getHistory({
            peerId,
            limit: 1,
            previewOnly: true
          });
          const mid = result.history[0];
          resolvePreview({
            peerId,
            dialog: this.getDialogOnly(peerId),
            lastMessage: mid ? this.getMessageByPeer(peerId, mid) : undefined
          });
        } catch{
          resolvePreview({
            peerId,
            dialog: this.getDialogOnly(peerId)
          });
        }
      }
    });

    void promise.finally(() => {
      if(this.conversationPreviewPromises.get(peerId) === promise) {
        this.conversationPreviewPromises.delete(peerId);
      }
    });
    return promise;
  }

  public loadConversationPreviews(
    peerIds: PeerId[]
  ): Promise<ConversationPreview[]> {
    peerIds = filterUnique(peerIds);
    return Promise.all(peerIds.map((peerId) => {
      return this.loadConversationPreview(peerId);
    }));
  }

  public doFlushHistory({
    peerId,
    justClear,
    revoke,
    threadOrSavedId,
    participantPeerId,
    monoforumThreadId,
    minDate,
    maxDate,
    recursion
  }: DoFlushHistoryArgs): Promise<true> {
    const isSavedDialog = this.appPeersManager.isSavedDialog(peerId, threadOrSavedId);
    const processResult = (affectedHistory: MessagesAffectedHistory) => {
      this.apiUpdatesManager.processLocalUpdate({
        _: 'updatePts',
        pts: affectedHistory.pts,
        pts_count: affectedHistory.pts_count
      });

      let filterMessage: (message: MyMessage) => boolean;
      const deletedMids: number[] = [];
      if(!affectedHistory.offset) {
        if(monoforumThreadId) {
          filterMessage = (message) => this.appPeersManager.getPeerId(message.saved_peer_id) === monoforumThreadId;
        } else if(participantPeerId) {
          filterMessage = (message) => message.fromId === participantPeerId;
        } else if(isSavedDialog) {
          filterMessage = (message) => {
            const savedPeerId = (message as Message.message).saved_peer_id;
            if(savedPeerId) {
              return this.appPeersManager.getPeerId(savedPeerId) === threadOrSavedId;
            } else {
              return message.fromId === this.appPeersManager.peerId;
            }
          };
        } else if(this.appPeersManager.isBotforum(peerId) && threadOrSavedId) {
          filterMessage = (message) => getMessageThreadId(message, {isBotforum: true}) === threadOrSavedId;
        } else if(this.appPeersManager.isForum(peerId) && threadOrSavedId) {
          filterMessage = (message) => getMessageThreadId(message, {isForum: true}) === threadOrSavedId;
        }
      }

      if(minDate !== undefined || maxDate !== undefined) {
        const c = filterMessage;
        filterMessage = (message) => {
          if(c && !c(message)) {
            return false;
          }

          const date = message.date;
          return (minDate === undefined || date >= minDate) &&
            (maxDate === undefined || date <= maxDate);
        };
      }

      if(filterMessage) {
        // a widget's storage goes with its message, also one that is not loaded here
        this.appWidgetsManager.deleteWidgetStorageOf(peerId, filterMessage);
        const messagesStorage = this.getHistoryMessagesStorage(peerId);
        const ephemeralIds: number[] = [];
        for(const [mid, message] of messagesStorage) {
          if(filterMessage(message)) {
            if(this.isEphemeralMessage(message)) {
              ephemeralIds.push(message.ephemeral_id);
            } else {
              deletedMids.push(mid);
            }
          }
        }

        if(ephemeralIds.length) {
          this.removeEphemeralMessages(peerId, ephemeralIds);
        }
      }

      if(deletedMids.length) {
        this.processLocalDeleteMessages(peerId, deletedMids);
      }

      if(!affectedHistory.offset) {
        return true;
      }

      return this.doFlushHistory({
        peerId,
        justClear,
        revoke,
        threadOrSavedId,
        participantPeerId,
        monoforumThreadId,
        minDate,
        maxDate,
        recursion: true
      });
    };

    let method: 'messages.deleteSavedHistory' | 'channels.deleteParticipantHistory' | 'messages.deleteHistory' | 'messages.deleteTopicHistory';
    let params: MessagesDeleteSavedHistory | ChannelsDeleteParticipantHistory | MessagesDeleteHistory | MessagesDeleteTopicHistory;
    const options = recursion ? {overwrite: true} : undefined;
    if(monoforumThreadId) {
      method = 'messages.deleteSavedHistory';
      params = {
        parent_peer: this.appPeersManager.getInputPeerById(peerId),
        peer: this.appPeersManager.getInputPeerById(monoforumThreadId),
        max_id: 0,
        min_date: minDate,
        max_date: maxDate
      };
    } else if(participantPeerId) {
      method = 'channels.deleteParticipantHistory';
      params = {
        channel: this.appChatsManager.getChannelInput(peerId.toChatId()),
        participant: this.appPeersManager.getInputPeerById(participantPeerId)
      };
    } else if(!threadOrSavedId) {
      method = 'messages.deleteHistory';
      params = {
        just_clear: justClear,
        revoke,
        peer: this.appPeersManager.getInputPeerById(peerId),
        max_id: 0,
        min_date: minDate,
        max_date: maxDate
      };
    } else if(isSavedDialog) {
      method = 'messages.deleteSavedHistory';
      params = {
        peer: this.appPeersManager.getInputPeerById(threadOrSavedId),
        max_id: 0,
        min_date: minDate,
        max_date: maxDate
      };
    } else {
      method = 'messages.deleteTopicHistory';
      params = {
        peer: this.appPeersManager.getInputPeerById(peerId),
        top_msg_id: getServerMessageId(threadOrSavedId)
      };
    }

    return this.apiManager.invokeApiSingleProcess({
      method,
      params,
      options,
      processResult
    });;
  }

  public async flushHistory({
    peerId,
    justClear,
    revoke,
    threadOrSavedId,
    monoforumThreadId,
    minDate,
    maxDate
  }: FlushHistoryArgs) {
    // Skip the channel-wide-clear shortcut when the caller asked for a date
    // range — channels.deleteHistory has no min_date/max_date and would
    // otherwise wipe the entire channel. Date-bounded calls fall through to
    // doFlushHistory → messages.deleteHistory below; if the server rejects
    // that for channels, the await will throw and the picker stays open.
    if(
      this.appPeersManager.isChannel(peerId) &&
      !threadOrSavedId &&
      !monoforumThreadId &&
      !minDate &&
      !maxDate
    ) {
      const promise = this.getHistory({
        peerId,
        offsetId: 0,
        limit: 1
      });

      const historyResult = await promise;

      const channelId = peerId.toChatId();
      // The three places the top message can be read from drift apart — a dialog whose
      // top_message lagged behind the loaded history left messages standing after a
      // clear — so take the highest id any of them knows rather than the first one that
      // answers. Overshooting is free (the server clamps `max_id` to what exists),
      // undershooting silently spares messages. `getServerMessageId` maps ephemeral
      // (client-only) ids to 0, which drops them from the running maximum.
      const maxId = Math.max(...[
        historyResult.history[0],
        this.getDialogOnly(peerId)?.top_message,
        this.getHistoryStorage(peerId).maxId
      ].map((mid) => (mid && getServerMessageId(mid)) || 0));
      return this.apiManager.invokeApiSingle('channels.deleteHistory', {
        channel: this.appChatsManager.getChannelInput(channelId),
        for_everyone: revoke,
        max_id: maxId
      }).then((updates) => {
        // The answer is an `Updates` naming the ids the server actually removed — apply
        // it rather than assuming everything up to `max_id` is gone. A channel keeps its
        // creation service message through a clear, only the real update carries the pts,
        // and a history too big to enumerate comes back as `updateChannelTooLong`, which
        // `processUpdateMessage` turns into a difference fetch.
        this.apiUpdatesManager.processUpdateMessage(updates);
        // a widget's storage goes with the history up to `max_id`, including messages that were never loaded here
        this.appWidgetsManager.deletePeerWidgetStorage(peerId, maxId);

        // ephemeral messages live on the client alone, so no update can mention them
        this.forgetAnchoredEphemeralsForPeer(peerId);
        const ephemeralIds = [...(this.ephemeralMidsByPeerId.get(peerId)?.keys() || [])];
        if(ephemeralIds.length) {
          this.removeEphemeralMessages(peerId, ephemeralIds);
        }

        return true;
      });
    }

    const partly = minDate !== undefined || maxDate !== undefined;
    return this.doFlushHistory({
      peerId,
      justClear,
      revoke,
      threadOrSavedId,
      monoforumThreadId,
      minDate,
      maxDate
    }).then(() => {
      if(partly) {
        return;
      }

      if(monoforumThreadId) {
        this.monoforumDialogsStorage.dropDeletedDialogs(peerId, [monoforumThreadId]);
        return;
      }

      if(!threadOrSavedId) {
        this.flushStoragesByPeerId(peerId);
        // here, not in flushStoragesByPeerId: that one also runs when a channel only reloads (a deleted chat's go with
        // its dialog, dropDialogOnDeletion)
        if(justClear) this.appWidgetsManager.deletePeerWidgetStorage(peerId);
      }

      if(justClear) {
        this.rootScope.dispatchEvent('dialog_flush', {peerId, dialog: this.getDialogOnly(peerId)});
      } else {
        const key = this.getTypingKey(peerId, threadOrSavedId);
        delete this.notificationsToHandle[key];
        delete this.typings[key];

        if(!threadOrSavedId) {
          const c = this.reloadConversationsPeers.get(peerId);
          if(c) {
            this.reloadConversationsPeers.delete(peerId);
            c.promise.resolve(undefined);
          }
        }

        this.dialogsStorage.dropDialogOnDeletion(peerId, threadOrSavedId);
      }
    });
  }

  public flushStoragesByPeerId(peerId: PeerId) {
    this.invalidateRichMessagesByPeerId(peerId);
    this.appTranslationsManager.resetPeerTranslations(peerId);
    this.clearStreamedMessageDraftsForPeer(peerId);
    this.rootScope.dispatchEvent('peer_history_flush', {peerId});

    this.forgetAnchoredEphemeralsForPeer(peerId);
    const ephemeralIds = [...(this.ephemeralMidsByPeerId.get(peerId)?.keys() || [])];
    if(ephemeralIds.length) {
      this.removeEphemeralMessages(peerId, ephemeralIds);
    }
    this.ephemeralCallbackTopicHints.delete(peerId);
    for(const [key, {message}] of this.pendingEphemeralMessages) {
      if(this.getEphemeralPeerId(message) === peerId) {
        this.pendingEphemeralMessages.delete(key);
      }
    }
    this.schedulePendingEphemeralMessagesTimeout();

    [
      this.historiesStorage[peerId],
      this.searchesStorage[peerId],
      this.threadsStorage[peerId]
    ].forEach((s) => {
      this.iterateHistoryStorages(s as any, (historyStorage) => {
        MTProtoMessagePort.getInstance<false>().invokeVoid('mirror', {
          name: 'historyStorage',
          key: joinDeepPath(historyStorage.key, 'delete'),
          accountNumber: this.getAccountNumber()
        });
      });
    });

    [
      this.historiesStorage,
      this.threadsStorage,
      this.searchesStorage,
      this.pendingAfterMsgs,
      this.pendingTopMsgs
    ].forEach((s) => {
      delete s[peerId];
    });

    this.flushPinnedMessagesCache(peerId);

    this.clearSingleMessageRequestsForPeer(peerId);

    [
      this.messagesStorageByPeerId,
      this.scheduledMessagesStorage
    ].forEach((s) => {
      const ss = s[peerId];
      if(!ss) {
        return;
      }

      if(ss.type === 'history') {
        ss.forEach((message, mid) => {
          delete this.references[peerId + '_' + mid];
        });
      }

      ss.forEach((message) => {
        this.handleReleasingMessage(message, ss);
      });

      if(ss.type === 'history' && !this.appPeersManager.isChannel(peerId)) {
        // * each goes from where the tab reads it: a server id from the global storage, a temporary one from the chat's
        const globalStorage = this.getGlobalHistoryMessagesStorage();
        ss.forEach((message, mid) => {
          this.deleteMessageFromStorage(isGlobalHistoryMessageId(mid) ? globalStorage : ss, mid);
        });
      }

      ss.clear();
      delete s[peerId];
    });

    this.dialogsStorage.flushForumTopicsCache(peerId);
  }

  public hidePinnedMessages(peerId: PeerId, threadId?: number) {
    return Promise.all([
      this.appStateManager.getState(),
      this.getPinnedMessage(peerId, threadId)
    ])
    .then(([state, pinned]) => {
      state.hiddenPinnedMessages[getPinnedMessagesKey(peerId, threadId)] = pinned.maxId;
      this.appStateManager.pushToState('hiddenPinnedMessages', state.hiddenPinnedMessages);
      this.rootScope.dispatchEvent('peer_pinned_hidden', {peerId, threadId, maxId: pinned.maxId});
    });
  }

  // Every cached pin of the peer, thread-scoped entries included: the plate in a
  // forum topic (or a saved sub-dialog) caches under `${peerId}_${threadId}`, and
  // `getPinnedMessage` short-circuits on a cached `maxId` forever — so dropping
  // only the peer-wide key would leave a topic pointing at a pin that's gone.
  private flushPinnedMessagesCache(peerId: PeerId) {
    for(const key in this.pinnedMessages || {}) {
      if(+key === peerId || key.startsWith(peerId + '_')) {
        delete this.pinnedMessages[key];
      }
    }
  }

  public getPinnedMessage(peerId: PeerId, threadId?: number) {
    const p = this.pinnedMessages[getPinnedMessagesKey(peerId, threadId)] ??= {};
    if(p.promise) return p.promise;
    // `count` alone settles it: a peer/thread with nothing pinned has no `maxId`
    // to short-circuit on, and would otherwise re-run this on every call.
    else if(p.maxId || p.count !== undefined) return Promise.resolve(p);

    return p.promise = Promise.resolve(this.getHistory({
      peerId,
      inputFilter: {_: 'inputMessagesFilterPinned'},
      offsetId: 0,
      limit: 1,
      threadId
    })).then((result) => {
      p.count = result.count;
      p.maxId = result.history[0];
      return p;
    }).finally(() => {
      delete p.promise;
    });
  }

  public getPinnedMessagesCount(peerId: PeerId, threadId?: number) {
    return this.pinnedMessages[getPinnedMessagesKey(peerId, threadId)]?.count;
  }

  public getPinnedMessagesMaxId(peerId: PeerId, threadId?: number) {
    return this.pinnedMessages[getPinnedMessagesKey(peerId, threadId)]?.maxId;
  }

  public updatePinnedMessage(peerId: PeerId, mid: number, unpin?: boolean, silent?: boolean, pm_oneside?: boolean) {
    if(
      this.isEphemeralMessageId(mid) ||
      this.isEphemeralMessage(this.getMessageByPeer(peerId, mid))
    ) {
      return Promise.resolve();
    }

    return this.apiManager.invokeApi('messages.updatePinnedMessage', {
      peer: this.appPeersManager.getInputPeerById(peerId),
      unpin,
      silent,
      pm_oneside,
      id: getServerMessageId(mid)
    }).then((updates) => {
      // this.log('pinned updates:', updates);
      this.apiUpdatesManager.processUpdateMessage(updates);
    });
  }

  public unpinAllMessages(peerId: PeerId, threadId?: number): Promise<boolean> {
    return this.apiManager.invokeApiSingle('messages.unpinAllMessages', {
      peer: this.appPeersManager.getInputPeerById(peerId),
      top_msg_id: threadId ? getServerMessageId(threadId) : undefined
    }).then((affectedHistory) => {
      this.apiUpdatesManager.processLocalUpdate({
        _: 'updatePts',
        pts: affectedHistory.pts,
        pts_count: affectedHistory.pts_count
      });

      if(!affectedHistory.offset) {
        const storage = this.getHistoryMessagesStorage(peerId);
        const isForum = threadId ? this.appPeersManager.isForum(peerId) : false;
        const isBotforum = threadId ? this.appPeersManager.isBotforum(peerId) : false;
        storage.forEach((message) => {
          if(!(message as Message.message).pFlags.pinned) {
            return;
          }

          // the request only unpinned this thread — leave the other topics' pins
          if(threadId && getMessageThreadId(message, {isForum, isBotforum}) !== threadId) {
            return;
          }

          // * through modifyMessage, as onUpdatePinnedMessages does, so that the tab's copy is unpinned too
          this.modifyMessage(message as Message.message, (message) => {
            delete message.pFlags.pinned;
          }, storage);
        });

        this.rootScope.dispatchEvent('peer_pinned_messages', {peerId, threadId, unpinAll: true});
        this.flushPinnedMessagesCache(peerId);

        return true;
      }

      return this.unpinAllMessages(peerId, threadId);
    });
  }

  public getGroupedText(grouped_id: string) {
    const group = this.groupedMessagesStorage[grouped_id];
    return getGroupedText(Array.from(group.values()) as Message.message[]);
  }

  public getGroupsFirstMessage(message: Message.message) {
    if(!message?.grouped_id) return message;

    const storage = this.groupedMessagesStorage[message.grouped_id];
    let minMid = Number.MAX_SAFE_INTEGER;
    for(const message of storage.values()) {
      if(message.mid < minMid) {
        minMid = message.mid;
      }
    }

    return this.getMessageFromStorage(storage, minMid) as Message.message;
  }

  public getMidsByGroupedId(groupedId: string, sort: 'asc' | 'desc' = 'asc') {
    return getObjectKeysAndSort(this.groupedMessagesStorage[groupedId], sort);
  }

  public getMessagesByGroupedId(groupedId: string) {
    const mids = this.getMidsByGroupedId(groupedId, 'asc');
    const storage = this.groupedMessagesStorage[groupedId];
    return mids.map((mid) => this.getMessageFromStorage(storage, mid) as Message.message);
  }

  public getMidsByMessage(message: Message) {
    if(!message) return [];
    else if((message as Message.message).grouped_id) return this.getMidsByGroupedId((message as Message.message).grouped_id);
    else return [message.mid];
  }

  public filterMessages(message: MyMessage, verify: (message: MyMessage) => boolean) {
    const out: MyMessage[] = [];
    if((message as Message.message).grouped_id) {
      const storage = this.groupedMessagesStorage[(message as Message.message).grouped_id];
      for(const message of storage.values()) {
        if(verify(message)) {
          out.push(message);
        }
      }
    } else {
      if(verify(message)) {
        out.push(message);
      }
    }

    return out;
  }

  public generateTempMessageId(peerId: PeerId, topMessage?: number, canBeOld?: boolean) {
    if(!topMessage) {
      const dialog = this.getDialogOnly(peerId);
      const historyStorage = this.historiesStorage[peerId];
      topMessage = (dialog?.top_message ?? historyStorage?.maxId) || 0;
    }

    const tempMid = this.tempMids[peerId];
    if(tempMid && tempMid > topMessage && !canBeOld) {
      topMessage = tempMid;
    }

    const channelId = this.appPeersManager.isChannel(peerId) ? peerId.toChatId() : undefined;
    const newMid = this.appMessagesIdsManager.generateTempMessageId(topMessage, channelId);
    if(!tempMid || newMid > tempMid) {
      this.tempMids[peerId] = newMid;
    }

    return newMid;
  }

  public setMessageUnreadByDialog(
    message: MyMessage,
    dialog: AnyDialog = this.getDialogOnly(message.peerId)
  ) {
    if(isSavedDialog(dialog)) {
      return;
    }

    if(dialog && message.mid) {
      if(message.mid > dialog[message.pFlags.out ?
        'read_outbox_max_id' :
        'read_inbox_max_id']) {
        message.pFlags.unread = true;
      }
    }
  }

  /**
   * A message id is only meaningful inside its channel's namespace, so every id in the header has to be
   * generated against the channel it belongs to. `saved_from_peer` is routinely a user (a forward out of a
   * private chat), and such ids stay as they are — but a `channel_post` that resolves to no channel at all
   * is a malformed header, and leaving it raw would silently never match a stored mid.
   */
  private normalizeForwardHeaderMessageIds(fwdHeader: MessageFwdHeader.messageFwdHeader) {
    const savedFromChannelId = getPeerChannelId(fwdHeader.saved_from_peer);
    if(fwdHeader.saved_from_msg_id) {
      fwdHeader.saved_from_msg_id = this.appMessagesIdsManager.generateMessageId(fwdHeader.saved_from_msg_id, savedFromChannelId);
    }

    if(fwdHeader.channel_post) {
      const channelId = getPeerChannelId(fwdHeader.from_id) || savedFromChannelId;
      if(!channelId) {
        this.log.error('fwd header has channel_post without a channel peer', fwdHeader);
      }

      fwdHeader.channel_post = this.appMessagesIdsManager.generateMessageId(fwdHeader.channel_post, channelId);
    }
  }

  public saveMessage(message: Message, options: Partial<{
    storage: MessagesStorage,
    isScheduled: true,
    isOutgoing: true,
    // isNew: boolean, // * new - from update
  }> = {}) {
    if(!message || message._ === 'messageEmpty') {
      return;
    }

    message.pFlags ??= {};

    // * exclude from state
    // defineNotNumerableProperties(message, ['rReply', 'mid', 'savedFrom', 'fwdFromId', 'fromId', 'peerId', 'reply_to_mid', 'viaBotId']);

    const overwriting = !!message.peerId;
    const peerId = this.getMessagePeer(message);
    const storage = options.storage || this.getHistoryMessagesStorage(peerId);
    const isChannel = message.peer_id._ === 'peerChannel';
    const isBroadcast = isChannel && this.appChatsManager.isBroadcast(peerId.toChatId());
    const isMessage = message._ === 'message';
    const channelId = isChannel ? peerId.toChatId() : undefined;

    if(options.isOutgoing) {
      message.pFlags.is_outgoing = true;
    }

    const mid = this.appMessagesIdsManager.generateMessageId(message.id, channelId);
    message.mid = mid;
    this.missingMessages.delete(`${this.getMessageIdPeerId(peerId, mid)}_${mid}`);

    if(isMessage) {
      if(options.isScheduled) {
        message.pFlags.is_scheduled = true;
      }

      if(message.grouped_id) {
        const storage = this.groupedMessagesStorage[message.grouped_id] ??= this.createMessageStorage(peerId, 'grouped');
        this.setMessageToStorage(storage, message);
      }

      if(message.via_bot_id) {
        // ! WARNING
        message.viaBotId = message.via_bot_id as any;
      }
    }

    const mediaContext = options.isOutgoing ? undefined : this.getMessageReferenceContext(peerId, mid, options.isScheduled);
    if(isMessage && message.rich_message) {
      message.rich_message = this.processRichMessage(
        message.rich_message,
        options.isOutgoing ? undefined : this.getRichMessageReferenceContext(peerId, mid)
      );
    }

    // this.log(dT(), 'msg unread', mid, apiMessage.pFlags.out, dialog && dialog[apiMessage.pFlags.out ? 'read_outbox_max_id' : 'read_inbox_max_id'])

    const replyTo = message.reply_to;
    if(replyTo) {
      if(replyTo._ === 'messageReplyHeader') {
        // * the id is of the chat the reply names (a reply in another chat), or of its own: a channel's makes a mid of
        // * that channel, a private chat's or a basic group's is the id as it is
        const replyToPeer = replyTo.reply_to_peer_id;
        const replyToChannelId = replyToPeer ? getPeerChannelId(replyToPeer) : channelId;

        if(replyTo.reply_to_msg_id) {
          replyTo.reply_to_msg_id = message.reply_to_mid = this.appMessagesIdsManager.generateMessageId(replyTo.reply_to_msg_id, replyToChannelId);
          // * known there as a deletion or a load records it (a basic group's id is the account's)
          const key = `${this.getMessageIdPeerId(this.getReplyToPeerId(replyTo, peerId), replyTo.reply_to_msg_id)}_${replyTo.reply_to_msg_id}`;
          if(this.deletedMessages.has(key) || this.missingMessages.has(key)) {
            replyTo.reply_to_msg_deleted = true;
          }
        }

        // * the thread is a channel's: the one the reply names (comments of a discussion group not joined), or its own
        if(replyTo.reply_to_top_id) {
          replyTo.reply_to_top_id = this.appMessagesIdsManager.generateMessageId(replyTo.reply_to_top_id, replyToChannelId || channelId);
        }

        this.saveMessageMedia(replyTo, 'reply_media', mediaContext, options.isScheduled);
      }
    }

    const replies = isMessage && message.replies;
    if(replies) {
      if(replies.max_id) replies.max_id = this.appMessagesIdsManager.generateMessageId(replies.max_id, replies.channel_id);
      if(replies.read_max_id) replies.read_max_id = this.appMessagesIdsManager.generateMessageId(replies.read_max_id, replies.channel_id);
    }

    if(!overwriting) {
      message.date -= this.timeManager.getServerTimeOffset();
    }

    // storage.generateIndex(message);
    const myId = this.appPeersManager.peerId;

    const fwdHeader = isMessage && (message as Message.message).fwd_from;

    message.peerId = peerId;
    if(peerId === myId/*  && !message.from_id && !message.fwd_from */) {
      if(isMessage && !message.saved_peer_id) {
        let peerId: PeerId;
        if(!fwdHeader) {
          peerId = myId;
        } else if(fwdHeader.saved_from_peer) {
          message.saved_peer_id = fwdHeader.saved_from_peer;
        } else if(fwdHeader.from_id) {
          peerId = myId;
        } else if(fwdHeader.from_name) {
          peerId = HIDDEN_PEER_ID;
        } else {
          peerId = myId;
        }

        message.saved_peer_id ||= this.appPeersManager.getOutputPeer(peerId);
      }

      const fromId = (fwdHeader?.saved_from_id/*  && (this.appPeersManager.getPeerId(fwdHeader.saved_from_id) !== myId && fwdHeader.saved_from_id) */) || fwdHeader?.from_id;
      message.fromId = fwdHeader ? (fromId && !getFwdFromName(fwdHeader) ? this.appPeersManager.getPeerId(fromId) : NULL_PEER_ID) : myId;
    } else if(message.from_id) {
      message.fromId = this.appPeersManager.getPeerId(message.from_id);
    } else {
      message.fromId = peerId;
    }

    this.setMessageUnreadByDialog(message);

    if(fwdHeader) {
      // if(peerId === myID) {
      this.normalizeForwardHeaderMessageIds(fwdHeader);

      const peer = fwdHeader.saved_from_peer || fwdHeader.from_id;
      const msgId = fwdHeader.saved_from_msg_id || fwdHeader.channel_post;
      if(peer && msgId) {
        const savedFromPeerId = this.appPeersManager.getPeerId(peer);
        const savedFromMid = this.appMessagesIdsManager.generateMessageId(msgId, getPeerChannelId(peer));
        message.savedFrom = savedFromPeerId + '_' + savedFromMid;
      }

      /* if(peerId.isAnyChat() || peerId === myID) {
          message.fromId = appPeersManager.getPeerID(!message.from_id || deepEqual(message.from_id, fwdHeader.from_id) ? fwdHeader.from_id : message.from_id);
        } */
      /* } else {
        apiMessage.fwdPostID = fwdHeader.channel_post;
      } */

      message.fwdFromId = this.appPeersManager.getPeerId(fwdHeader.from_id);

      if(!overwriting) {
        const offset = this.timeManager.getServerTimeOffset();
        fwdHeader.date -= offset;
        // * it is rendered instead of `date` when present, so it has to live in the same clock
        if(fwdHeader.saved_date) fwdHeader.saved_date -= offset;
      }
    }

    /* if(isMessage) {
      const entities = message.entities;
      if(entities && entities.find((entity) => entity._ === 'messageEntitySpoiler')) {
        message.media = {_: 'messageMediaUnsupported'};
      }
    } */

    const unsupported = this.saveMessageMedia(message, 'media', mediaContext, options.isScheduled);

    // if(isMessage && !unsupported && message.entities) {
    //   unsupported = message.entities.some((entity) => entity._ === 'messageEntityCustomEmoji');
    // }

    if(isMessage && unsupported) {
      message.media = {_: 'messageMediaUnsupported'};
      message.message = '';
      delete message.entities;
      delete message.totalEntities;
    }

    if(!isMessage && message.action) {
      const action = message.action as MessageAction;
      const suffix = message.fromId === this.appUsersManager.getSelf().id ? 'You' : '';
      let migrateFrom: PeerId, migrateTo: PeerId;

      if((action as MessageAction.messageActionChatEditPhoto).photo) {
        (action as MessageAction.messageActionChatEditPhoto).photo =
          this.appPhotosManager.savePhoto((action as MessageAction.messageActionChatEditPhoto).photo, mediaContext);
      }

      if('document' in action) {
        action.document = this.appDocsManager.saveDoc(action.document as Document, mediaContext);
      }

      switch(action._) {
        case 'messageActionSetChatTheme':
          action.theme = this.appThemesManager.saveChatTheme(action.theme);
          break;

        case 'messageActionSetChatWallPaper':
          action.wallpaper = this.appThemesManager.saveWallPaper(action.wallpaper);
          break;

        // case 'messageActionChannelEditPhoto':
        case 'messageActionChatEditPhoto':
          // action.photo = appPhotosManager.savePhoto(action.photo, mediaContext);
          if((action.photo as Photo.photo)?.video_sizes) {
            // @ts-ignore
            action._ = isBroadcast ? 'messageActionChannelEditVideo' : 'messageActionChatEditVideo';
          } else {
            if(isBroadcast) { // ! messageActionChannelEditPhoto не существует в принципе, это используется для перевода.
              // @ts-ignore
              action._ = 'messageActionChannelEditPhoto';
            }
          }
          break;

        case 'messageActionGroupCall': {
          // assumeType<MessageAction.messageActionGroupCall>(action);

          this.appGroupCallsManager.saveGroupCall(action.call as InputGroupCall.inputGroupCall);

          let type: string;
          if(action.duration === undefined) {
            type = 'started';
          } else {
            type = 'ended'
          }

          if(!isBroadcast) {
            type += '_by' + suffix;
          }

          // @ts-ignore
          action.type = type;

          break;
        }

        case 'messageActionInviteToGroupCall':
          this.appGroupCallsManager.registerInvitedToGroupCall(action);
          break;

        case 'messageActionChatEditTitle':
          /* if(options.isNew) {
            const chat = appChatsManager.getChat(peerId.toChatId());
            chat.title = action.title;
            appChatsManager.saveApiChat(chat, true);
          } */

          if(isBroadcast) {
            // @ts-ignore
            action._ = 'messageActionChannelEditTitle';
          }
          break;

        case 'messageActionChatDeletePhoto':
          if(isBroadcast) {
            // @ts-ignore
            action._ = 'messageActionChannelDeletePhoto';
          }
          break;

        case 'messageActionChatAddUser':
          if(action.users.length === 1) {
            // @ts-ignore
            action.user_id = action.users[0];
            // @ts-ignore
            if(message.fromId === action.user_id) {
              if(isChannel) {
                // @ts-ignore
                action._ = 'messageActionChatJoined' + suffix;
              } else {
                // @ts-ignore
                action._ = 'messageActionChatReturn' + suffix;
              }
            }
          } else if(action.users.length > 1) {
            // @ts-ignore
            action._ = 'messageActionChatAddUsers';
          }
          break;

        case 'messageActionChatDeleteUser':
          if(message.fromId === action.user_id) {
            // @ts-ignore
            action._ = 'messageActionChatLeave' + suffix;
          }
          break;

        case 'messageActionChannelMigrateFrom':
          migrateFrom = action.chat_id.toPeerId(true);
          migrateTo = peerId;
          break

        case 'messageActionChatMigrateTo':
          migrateFrom = peerId;
          migrateTo = action.channel_id.toPeerId(true);
          break;

        case 'messageActionHistoryClear':
          // apiMessage.deleted = true;
          message.clear_history = true;
          delete message.pFlags.out;
          delete message.pFlags.unread;
          break;

        case 'messageActionPhoneCall':
          // @ts-ignore
          action.type =
            (action.pFlags.video ? 'video_' : '') +
            (action.duration !== undefined ? (message.pFlags.out ? 'out_' : 'in_') : '') +
            (
              action.duration !== undefined ? 'ok' : (
                action.reason._ === 'phoneCallDiscardReasonMissed' ?
                  'missed' :
                  'cancelled'
              )
            );
          break;

        case 'messageActionPrizeStars':
          action.giveaway_msg_id = this.appMessagesIdsManager.generateMessageId(
            action.giveaway_msg_id,
            this.appPeersManager.getPeerId(action.boost_peer).toChatId()
          );
          break;
      }

      if(migrateFrom &&
          migrateTo &&
          !this.getMigration(migrateFrom)) {
        this.migrateChecks(migrateFrom, migrateTo);
      }
    }

    // only the chat's own copy: a log or scheduled copy of the anchor is no fresh original
    if(isMessage && storage.type === 'history') {
      this.keepAnchoredEphemeralOverRefetch(peerId, message);
    }

    if(isMessage && message.message.length && !message.totalEntities) {
      this.wrapMessageEntities(message);
    }

    if(storage.type === 'history') {
      this.appPeersManager.registerMessagePeers(message);
    }

    // * only the chat's own copy: a scheduled, log or welcome one is not a delivered message
    if(isMessage && message.report_delivery_until_date && storage.type === 'history') {
      this.reportMessageDelivery(message);
    }

    this.setMessageToStorage(storage, message);

    return message;
  }

  /**
   * The server wants to hear that a message reached the device, until `report_delivery_until_date`.
   * Like tdesktop (history_item.cpp), every message that comes from the server is checked, wherever
   * from (an update, a history page); each is reported once, with the others of its chat that came
   * in meanwhile, and a failed report is not repeated.
   */
  private reportMessageDelivery(message: Message.message) {
    const {peerId, mid} = message;
    const key = `${peerId}_${mid}`;
    if(
      this.reportedDeliveries.has(key) ||
      message.report_delivery_until_date <= this.timeManager.getServerTime() ||
      this.isEphemeralMessage(message) ||
      !getServerMessageId(mid)
    ) {
      return;
    }

    this.reportedDeliveries.add(key);
    let mids = this.pendingDeliveryReports.get(peerId);
    if(!mids) {
      this.pendingDeliveryReports.set(peerId, mids = new Set());
    }

    mids.add(mid);
    this.scheduleDeliveryReports();
  }

  private scheduleDeliveryReports() {
    this.deliveryReportsTimeout ??= ctx.setTimeout(this.sendDeliveryReports, DELIVERY_REPORT_DELAY);
  }

  private sendDeliveryReports = () => {
    this.deliveryReportsTimeout = undefined;
    this.pendingDeliveryReports.forEach((pendingMids, peerId) => {
      if(this.deliveryReportsSending.has(peerId)) {
        return;
      }

      const mids = [...pendingMids].slice(0, DELIVERY_REPORTS_PER_REQUEST);
      mids.forEach((mid) => pendingMids.delete(mid));
      if(!pendingMids.size) {
        this.pendingDeliveryReports.delete(peerId);
      }

      this.deliveryReportsSending.add(peerId);
      // * a failed report is dropped: the other clients drop it too
      this.apiManager.invokeApi('messages.reportMessagesDelivery', {
        peer: this.appPeersManager.getInputPeerById(peerId),
        id: mids.map((mid) => getServerMessageId(mid))
      }).catch(noop).finally(() => {
        this.deliveryReportsSending.delete(peerId);
        if(this.pendingDeliveryReports.has(peerId)) {
          this.scheduleDeliveryReports();
        }
      });
    });
  };

  public saveMessages(messages: any[], options: Partial<{
    storage: MessagesStorage,
    isScheduled: true,
    isOutgoing: true,
    // isNew: boolean, // * new - from update
  }> = {}): (Message.message | Message.messageService)[] {
    if(!messages || (messages as any).saved) return messages;
    (messages as any).saved = true;
    messages.forEach((message, idx, arr) => {
      arr[idx] = this.saveMessage(message, options);
    });

    return messages;
  }

  public saveMessageMedia<K extends string>(message: {
    reply_media?: MessageMedia,
    peerId?: PeerId,
    mid?: number
  } & Partial<Record<K, MessageMedia>>, key: K, mediaContext?: ReferenceContext, isScheduled?: boolean) {
    const media = message[key];
    if(!media) {
      return;
    }

    let unsupported = false;

    switch(media._) {
      case 'messageMediaEmpty': {
        delete message[key];
        break;
      }

      case 'messageMediaPhoto': {
        media.photo = this.appPhotosManager.savePhoto(media.photo, mediaContext);
        break;
      }

      case 'messageMediaPoll': {
        const result = this.appPollsManager.savePoll(media.poll, media.results, message.peerId && message as Message.message);
        media.poll = result.poll;
        media.results = result.results;
        if(media.attached_media) {
          const attachedMedia = media.attached_media;
          if(attachedMedia._ !== 'messageMediaWebPage' || attachedMedia.webpage._ !== 'webPageEmpty') {
            this.saveMessageMedia(media, 'attached_media', mediaContext);
          }
        }
        break;
      }

      case 'messageMediaDocument': {
        const originalDoc = media.document;
        media.document = this.appDocsManager.saveDoc(originalDoc, mediaContext, media.alt_documents);
        break;
      }

      case 'messageMediaWebPage': {
        const messageKey = message.peerId ? this.appWebPagesManager.getMessageKeyForPendingWebPage(message.peerId, message.mid, isScheduled) : undefined;
        media.webpage = this.appWebPagesManager.saveWebPage(media.webpage, messageKey, mediaContext);

        if(!media.webpage) {
          delete message[key];
        }

        break;
      }

      case 'messageMediaGame': {
        media.game = this.appGamesManager.saveGame(media.game, mediaContext);
        break;
      }

      case 'messageMediaInvoice': {
        media.photo = this.appWebDocsManager.saveWebDocument(media.photo);
        const extendedMedia = media.extended_media;
        if(extendedMedia?._ === 'messageExtendedMedia') {
          const extendedMediaMedia = extendedMedia.media;
          (extendedMediaMedia as MessageMedia.messageMediaPhoto).photo = this.appPhotosManager.savePhoto((extendedMediaMedia as MessageMedia.messageMediaPhoto).photo, mediaContext);
          (extendedMediaMedia as MessageMedia.messageMediaDocument).document = this.appDocsManager.saveDoc((extendedMediaMedia as MessageMedia.messageMediaDocument).document, mediaContext);
        }
        break;
      }

      case 'messageMediaStory': {
        const cache = this.appStoriesManager.getPeerStoriesCache(this.appPeersManager.getPeerId(media.peer));
        media.story = this.appStoriesManager.saveStoryItems([media.story], cache)[0];
        break;
      }

      case 'messageMediaGiveawayResults': {
        media.launch_msg_id = this.appMessagesIdsManager.generateMessageId(media.launch_msg_id, media.channel_id);
        break;
      }

      case 'messageMediaPaidMedia': {
        media.extended_media.forEach((extendedMedia) => {
          if(extendedMedia._ === 'messageExtendedMedia') {
            this.saveMessageMedia(extendedMedia, 'media', mediaContext, isScheduled);
          }
        });
        break;
      }

      case 'messageMediaUnsupported': {
        unsupported = true;
        break;
      }
    }

    return unsupported;
  }

  public saveApiResult(result: Partial<{chats: Chat[], users: User[], messages: Message[]}>) {
    this.appPeersManager.saveApiPeers(result);
    if(result.messages) {
      // A request issued before updateChannelAvailableMessages can finish afterwards. Remove
      // inaccessible channel messages before saveMessages mutates the result array, otherwise an
      // old history/search/single-message response can resurrect data we just purged.
      forEachReverse(result.messages, (message, index, messages) => {
        if(this.isMessageUnavailableByChannelCutoff(message)) {
          messages.splice(index, 1);
        }
      });
    }
    this.saveMessages(result.messages);
  }

  private isMessageUnavailableByChannelCutoff(message: Message) {
    if(!message || message._ === 'messageEmpty' || message.peer_id?._ !== 'peerChannel') {
      return false;
    }

    const peerId = message.peer_id.channel_id.toPeerId(true);
    const mid = this.appMessagesIdsManager.generateMessageId(message.id, message.peer_id.channel_id);
    return this.isMessageIdUnavailableByChannelCutoff(peerId, mid);
  }

  public isMessageIdUnavailableByChannelCutoff(peerId: PeerId, mid: number) {
    const availableMinId = this.channelAvailableMinIds.get(peerId);
    return availableMinId !== undefined && this.isChannelServerMidAtOrBefore(mid, availableMinId);
  }

  /** Whether an update deleted the message while this session ran. */
  public isMessageDeleted(peerId: PeerId, mid: number) {
    return this.deletedMessages.has(`${this.getMessageIdPeerId(peerId, mid)}_${mid}`);
  }

  public getChannelAvailableMinIdGeneration(peerId?: PeerId) {
    return peerId === undefined ?
      this.channelAvailableMinIdsGeneration :
      `${this.channelAvailableMinIdsEpoch}:${this.channelAvailableMinIdGenerations.get(peerId) || 0}`;
  }

  public getChannelAvailableMinIdRequestGeneration(peerId: PeerId) {
    return `${this.channelAvailableMinIdsEpoch}:${this.channelAvailableMinIdRequestGenerations.get(peerId) || 0}`;
  }

  private bumpChannelAvailableMinIdRequestGeneration(peerId: PeerId) {
    this.channelAvailableMinIdRequestGenerations.set(
      peerId,
      (this.channelAvailableMinIdRequestGenerations.get(peerId) || 0) + 1
    );
  }

  private bumpChannelAvailableMinIdGeneration(peerId: PeerId) {
    ++this.channelAvailableMinIdsGeneration;
    this.channelAvailableMinIdGenerations.set(
      peerId,
      (this.channelAvailableMinIdGenerations.get(peerId) || 0) + 1
    );
    this.bumpChannelAvailableMinIdRequestGeneration(peerId);
  }

  public processRichMessage(richMessage: RichMessage, mediaContext?: ReferenceContext) {
    if(!richMessage) return richMessage;

    richMessage.photos = (richMessage.photos || [])
    .map((photo) => this.appPhotosManager.savePhoto(photo, mediaContext))
    .filter(Boolean);
    richMessage.documents = (richMessage.documents || [])
    .map((document) => this.appDocsManager.saveDoc(document, mediaContext))
    .filter(Boolean);

    const blocks: PageBlock[] = [...(richMessage.blocks || [])];
    // * one by one: a spread of a block's tens of thousands of children overflows the stack
    const pushBlocks = (children: PageBlock[]) => {
      for(const child of children) blocks.push(child);
    };
    for(let index = 0; index < blocks.length; ++index) {
      const block = blocks[index];
      switch(block._) {
        case 'pageBlockChannel':
          this.appChatsManager.saveApiChat(block.channel);
          break;
        case 'pageBlockCover':
          blocks.push(block.cover);
          break;
        case 'pageBlockEmbedPost':
        case 'pageBlockDetails':
        case 'pageBlockBlockquoteBlocks':
          pushBlocks(block.blocks);
          break;
        case 'pageBlockCollage':
        case 'pageBlockSlideshow':
          pushBlocks(block.items);
          break;
        case 'pageBlockList':
        case 'pageBlockOrderedList':
          for(const item of block.items) {
            if('blocks' in item) pushBlocks(item.blocks);
          }
          break;
      }
    }

    return richMessage;
  }

  public releaseRichMessage(
    richMessage: RichMessage,
    mediaContext: ReferenceContext,
    preserveTemporaryMedia = false,
    preservedRichMessage?: RichMessage
  ) {
    if(!richMessage) return;

    const preservedPhotos = new Map(
      (preservedRichMessage?.photos || [])
      .filter((photo): photo is Photo.photo => photo?._ === 'photo')
      .map((photo) => [photo.id, photo.file_reference] as const)
    );
    const preservedDocuments = new Map(
      (preservedRichMessage?.documents || [])
      .filter((document): document is Document.document => document?._ === 'document')
      .map((document) => [document.id, document.file_reference] as const)
    );

    (richMessage.photos || []).forEach((photo) => {
      if(
        photo._ === 'photo' &&
        !this.isRichMediaPreserved(preservedPhotos, photo.id, photo.file_reference)
      ) {
        this.releaseMediaResource(photo, mediaContext, preserveTemporaryMedia);
      }
    });
    (richMessage.documents || []).forEach((document) => {
      if(
        document._ === 'document' &&
        !this.isRichMediaPreserved(preservedDocuments, document.id, document.file_reference)
      ) {
        this.releaseMediaResource(document, mediaContext, preserveTemporaryMedia);
      }
    });
  }

  private isRichMediaPreserved<Id>(
    preservedMedia: Map<Id, ReferenceBytes>,
    id: Id,
    reference: ReferenceBytes
  ) {
    if(!preservedMedia.has(id)) return false;
    const preservedReference = preservedMedia.get(id);
    return !preservedReference || deepEqual(preservedReference, reference);
  }

  private releaseMediaResource(
    media: Photo.photo | Document.document,
    mediaContext?: ReferenceContext,
    preserveTemporaryMedia = false
  ) {
    if(media.file_reference) {
      if(mediaContext) {
        this.referencesStorage.deleteContext(media.file_reference, mediaContext);
      }
      return;
    }

    if(preserveTemporaryMedia) return;
    this.thumbsStorage.deleteCacheContext(media);
    if(media._ === 'document') {
      this.thumbsStorage.deleteCacheContext(media, 'local-thumb');
    }
  }

  private invalidateRichMessage(peerId: PeerId, mid: number) {
    const key = `${peerId}_${mid}`;
    this.richMessages.delete(key);
    this.richMessageRefreshes.delete(key);
  }

  private invalidateRichMessagesByPeerId(peerId: PeerId) {
    const keyPrefix = `${peerId}_`;
    for(const map of [this.richMessages, this.richMessageRefreshes]) {
      for(const key of map.keys()) {
        if(key.startsWith(keyPrefix)) {
          map.delete(key);
        }
      }
    }
  }

  /**
   * What renews the file references of a message's media. A scheduled message is asked for by its
   * own method (tdesktop apiwrap.cpp, iOS AccountViewTracker): its id means another message, or
   * none, to `messages.getMessages`.
   */
  private getMessageReferenceContext(
    peerId: PeerId,
    mid: number,
    isScheduled?: boolean
  ): ReferenceContext.referenceContextMessage | ReferenceContext.referenceContextScheduledMessage {
    return {
      type: isScheduled ? 'scheduledMessage' : 'message',
      peerId,
      messageId: mid
    };
  }

  private getRichMessageReferenceContext(
    peerId: PeerId,
    mid: number
  ): ReferenceContext.referenceContextMessageRich {
    return {
      type: 'messageRich',
      peerId,
      messageId: mid
    };
  }

  public getRichMessage(peerId: PeerId, mid: number) {
    if(this.isMessageIdUnavailableByChannelCutoff(peerId, mid)) {
      return Promise.resolve(undefined);
    }

    const key = `${peerId}_${mid}`;
    const cached = this.richMessages.get(key);
    if(cached) {
      return cached;
    }

    const serverMessageId = getServerMessageId(mid);
    const promise: Promise<RichMessage | undefined> = this.apiManager.invokeApi('messages.getRichMessage', {
      peer: this.appPeersManager.getInputPeerById(peerId),
      id: serverMessageId
    }, {
      noErrorBox: true
    }).then((result) => {
      if(this.richMessages.get(key) !== promise) {
        throw makeError('MESSAGE_ID_INVALID');
      }

      const messages = result._ === 'messages.messagesNotModified' ? [] : result.messages;
      if(result._ !== 'messages.messagesNotModified') {
        const incomingMessage = messages.find((message) => (
          message?._ === 'message' && message.id === serverMessageId
        )) as Message.message;
        const oldMessage = this.getMessageByPeer(peerId, mid);
        if(oldMessage?._ === 'message' && incomingMessage) {
          this.releaseRichMessage(
            oldMessage.rich_message,
            this.getRichMessageReferenceContext(peerId, mid),
            false,
            incomingMessage.rich_message
          );
        }
        this.saveApiResult(result);
      }

      const message = messages.find((message) => (
        message?._ === 'message' &&
        message.id === serverMessageId &&
        message.rich_message
      )) as Message.message;

      return message?.rich_message;
    }).catch((error) => {
      if(this.richMessages.get(key) === promise) {
        this.richMessages.delete(key);
      }
      throw error;
    });

    this.richMessages.set(key, promise);
    return promise;
  }

  public refreshRichMessage(peerId: PeerId, mid: number) {
    if(this.isMessageIdUnavailableByChannelCutoff(peerId, mid)) {
      return Promise.resolve(undefined);
    }

    const key = `${peerId}_${mid}`;
    const refreshing = this.richMessageRefreshes.get(key);
    if(refreshing) return refreshing;

    this.invalidateRichMessage(peerId, mid);
    const promise = this.getRichMessage(peerId, mid);
    this.richMessageRefreshes.set(key, promise);
    return forgetSettledRequest(this.richMessageRefreshes, key, promise);
  }

  public async getFirstMessageToEdit({
    peerId,
    threadId,
    monoforumThreadId,
    forReply,
    mid,
    up
  }: {
    peerId: PeerId,
    threadId?: number,
    monoforumThreadId?: PeerId,
    forReply?: boolean,
    mid?: number,
    up?: boolean
  }) {
    const historyStorage = this.getHistoryStorage(peerId, threadId || monoforumThreadId);
    const slice = historyStorage.history.slice;
    if(!slice.isEnd(SliceEnd.Bottom)) {
      return;
    }

    let mids = [...slice.slice()];
    if(mid) {
      const index = mids.indexOf(mid);
      if(index === -1) {
        return;
      }

      if(up) {
        mids = mids.slice(index + 1);
      } else {
        mids = mids.slice(0, index).reverse();
      }

      forEachReverse(mids, (mid, idx) => {
        const message = this.getMessageByPeer(peerId, mid);
        if(this.getGroupsFirstMessage(message as Message.message) !== message) {
          mids.splice(idx, 1)
        }
      });
    }

    if(!mids.length) {
      return;
    }

    let goodMessage: Message.message | Message.messageService;
    const myPeerId = this.appPeersManager.peerId;
    for(const mid of mids) {
      const message = this.getMessageByPeer(peerId, mid);
      const good = forReply ?
        canReplyToMessage(message) :
        (myPeerId === peerId ? message.fromId === myPeerId : message.pFlags.out);

      if(good) {
        if(forReply || await this.canEditMessage(message, 'text')) {
          goodMessage = this.getGroupsFirstMessage(message as Message.message);
          break;
        }

        // * this check will allow editing only last message
        // break;
      }
    }

    return goodMessage;
  }

  public wrapMessageEntities(_message: {message: string, entities?: MessageEntity[], totalEntities?: MessageEntity[]} | TextWithEntities) {
    if('message' in _message) {
      const {message, entities, totalEntities} = wrapMessageEntities(_message.message, _message.entities);
      _message.message = message;
      if(_message.entities) _message.entities = entities;
      _message.totalEntities = totalEntities;
    } else {
      const {message, totalEntities} = wrapMessageEntities(_message.text, _message.entities);
      _message.text = message;
      _message.entities = totalEntities;
    }
  }

  // * an empty `mids` array reports the peer itself
  public reportMessages(peerId: PeerId, mids: number[], option: Uint8Array, message?: string) {
    const ephemeralMids = mids.filter((mid) => {
      const message = this.getMessageByPeer(peerId, mid);
      return this.isEphemeralMessageId(mid) ||
        this.isEphemeralMessage(message) ||
        isAnchoredEphemeralMessage(message);
    });
    if(ephemeralMids.length) {
      if(mids.length !== 1) {
        return Promise.reject(makeError('UNKNOWN'));
      }

      return this.reportEphemeralMessage(peerId, ephemeralMids[0], option, message);
    }

    return this.apiManager.invokeApiSingle('messages.report', {
      peer: this.appPeersManager.getInputPeerById(peerId),
      id: mids.map((mid) => getServerMessageId(mid)),
      option,
      message
    });
  }

  public reportSpamMessages(peerId: PeerId, participantPeerId: PeerId, mids: number[]) {
    mids = mids.filter((mid) => {
      if(this.isEphemeralMessageId(mid)) return false;
      const message = this.getMessageByPeer(peerId, mid);
      return !this.isEphemeralMessage(message) && !isLocalMessage(message);
    });
    if(!mids.length) {
      return Promise.resolve();
    }

    return this.apiManager.invokeApiSingle('channels.reportSpam', {
      channel: this.appChatsManager.getChannelInput(peerId.toChatId()),
      participant: this.appPeersManager.getInputPeerById(participantPeerId),
      id: mids.map((mid) => getServerMessageId(mid))
    });
  }

  public async unblockBot(botId: BotId) {
    if(await this.appProfileManager.isUserBlocked(botId)) {
      await this.appUsersManager.toggleBlock(botId.toPeerId(false), false);
    }
  }

  public async addBotToChat(botId: BotId, chatId: ChatId, startParam?: string): Promise<void> {
    if(startParam) {
      await this.startBot(botId, chatId, startParam);
      return;
    }

    let promise: Promise<MissingInvitee[]>;
    if(this.appChatsManager.isChannel(chatId)) {
      promise = this.appChatsManager.inviteToChannel(chatId, [botId]);
    } else {
      promise = this.appChatsManager.addChatUser(chatId, botId, 0);
    }

    await promise.catch((error: ApiError) => {
      if(error?.type === 'USER_ALREADY_PARTICIPANT') {
        error.handled = true;
        return;
      }

      throw error;
    });
  }

  public async startBot(botId: BotId, chatId?: ChatId, startParam?: string): Promise<void> {
    const peerId = chatId ? chatId.toPeerId(true) : botId.toPeerId();
    if(!chatId) {
      await this.unblockBot(botId);
    }

    if(startParam) {
      const randomId = randomLong();

      await this.apiManager.invokeApi('messages.startBot', {
        bot: this.appUsersManager.getUserInput(botId),
        peer: this.appPeersManager.getInputPeerById(peerId),
        random_id: randomId,
        start_param: startParam
      }).then((updates) => {
        this.apiUpdatesManager.processUpdateMessage(updates);
      });
      return;
    }

    if(chatId) {
      await this.addBotToChat(botId, chatId);
      return;
    }

    await this.sendText({
      peerId,
      text: '/start'
    });
  }

  public editPeerFolders(peerIds: PeerId[], folderId: REAL_FOLDER_ID) {
    if(!REAL_FOLDERS.has(folderId)) {
      throw makeError('UNKNOWN');
    }

    this.apiManager.invokeApi('folders.editPeerFolders', {
      folder_peers: peerIds.map((peerId) => {
        return {
          _: 'inputFolderPeer',
          peer: this.appPeersManager.getInputPeerById(peerId),
          folder_id: folderId
        };
      })
    }).then((updates) => {
      peerIds.forEach((peerId) => {
        if(folderId === FOLDER_ID_ALL) {
          this.appProfileManager.refreshPeerSettingsIfNeeded(peerId);
        }
      });

      // this.log('editPeerFolders updates:', updates);
      this.apiUpdatesManager.processUpdateMessage(updates); // WARNING! возможно тут нужно добавлять channelId, и вызывать апдейт для каждого канала отдельно
    });
  }

  public getFilter(filterId: number) {
    return this.filtersStorage.getFilter(filterId);
  }

  /**
   * Refuses a pin that would take a list past its limit. The pins counted are the ones the user can
   * see there (`getVisiblePinnedCount`), and `adding` is how many the pin would add.
   */
  private async assertPinnedLimit(filterId: number, limitType: ApiLimitType, adding: number, errorType: ErrorType) {
    const max = await this.apiManager.getLimit(limitType);
    if(this.dialogsStorage.getVisiblePinnedCount(filterId) + adding > max) {
      throw makeError(errorType);
    }
  }

  public async toggleDialogPin(options: {
    peerId: PeerId,
    filterId?: number,
    topicOrSavedId?: number
  }) {
    let {peerId, topicOrSavedId, filterId} = options;

    if(filterId !== undefined && !REAL_FOLDERS.has(filterId)) {
      return this.filtersStorage.toggleDialogPin(peerId, filterId);
    }

    const dialog = this.dialogsStorage.getAnyDialog(peerId, topicOrSavedId);
    if(!dialog) throw undefined;

    const isSaved = isSavedDialog(dialog);
    const isTopic = isForumTopic(dialog);
    const _isDialog = isDialog(dialog);

    filterId ??= this.dialogsStorage.getDialogFilterId(dialog);
    const pinned = dialog.pFlags?.pinned ? undefined : true;

    if(pinned) {
      let limitType: ApiLimitType;
      if(isSaved) {
        limitType = 'savedPin';
      } else if(isTopic) {
        limitType = 'topicPin';
      } else {
        limitType = getFolderPinLimitType(filterId);
      }

      await this.assertPinnedLimit(filterId, limitType, 1, !_isDialog ? 'PINNED_TOO_MUCH' : 'PINNED_DIALOGS_TOO_MUCH');
    }

    if(isTopic) {
      return this.updatePinnedForumTopic(peerId, topicOrSavedId, pinned);
    }

    if(isSaved) {
      return this.apiManager.invokeApi('messages.toggleSavedDialogPin', {
        peer: this.appPeersManager.getInputDialogPeerById(topicOrSavedId),
        pinned
      }).then(() => {
        this.apiUpdatesManager.saveUpdate({
          _: 'updateSavedDialogPinned',
          peer: this.appPeersManager.getDialogPeer(topicOrSavedId),
          pFlags: pinned ? {pinned} : {}
        });
      });
    }

    return this.setDialogPin({
      peerId,
      pinned: !!pinned,
      folderId: filterId as REAL_FOLDER_ID
    });
  }

  public setDialogPin(options: {
    peerId: PeerId,
    pinned: boolean,
    folderId: REAL_FOLDER_ID,
    applyUpdate?: boolean
  }) {
    const {peerId, pinned, folderId, applyUpdate = true} = options;
    return this.apiManager.invokeApi('messages.toggleDialogPin', {
      peer: this.appPeersManager.getInputDialogPeerById(peerId),
      pinned: pinned || undefined
    }).then(() => {
      if(applyUpdate) {
        this.applyDialogPinUpdate({peerId, pinned, folderId});
      }
    });
  }

  public applyDialogPinUpdate(options: {
    peerId: PeerId,
    pinned: boolean,
    folderId: REAL_FOLDER_ID
  }) {
    const {peerId, pinned, folderId} = options;
    this.apiUpdatesManager.saveUpdate({
      _: 'updateDialogPinned',
      peer: this.appPeersManager.getDialogPeer(peerId),
      folder_id: folderId,
      pFlags: pinned ? {pinned: true} : {}
    });
  }

  /**
   * Saves a new order of one list's pinned dialogs, the way the other clients do: the whole
   * order goes out at once with `force`, and it is applied locally first - the server echoes
   * the very same thing back as `updatePinnedDialogs`.
   *
   * `filterId` is the list the pins belong to, in the same space as everywhere else in
   * `dialogsStorage` (a real folder, a chat folder, a forum's peer id, or our own peer id for
   * the Saved Messages sublists), and `order` is its pinned keys in visual order, topmost
   * first: peer ids for a folder, topic ids for a forum, saved-peer ids for Saved Messages.
   */
  public reorderPinnedDialogs({filterId, order}: {
    filterId: number,
    order: (PeerId | number)[]
  }) {
    const filterType = this.dialogsStorage.getFilterType(filterId);
    if(filterType !== FilterType.Forum && filterType !== FilterType.Saved && !REAL_FOLDERS.has(filterId)) {
      return this.filtersStorage.reorderPinnedDialogs(filterId, order as PeerId[]);
    }

    this.dialogsStorage.handleDialogsPinned(filterId, order);
    switch(filterType) {
      case FilterType.Forum: {
        return this.apiManager.invokeApi('messages.reorderPinnedForumTopics', {
          force: true,
          peer: this.appPeersManager.getInputPeerById(filterId),
          order: order.map((topicId) => getServerMessageId(topicId as number))
        }).then((updates) => {
          this.apiUpdatesManager.processUpdateMessage(updates);
        });
      }

      case FilterType.Saved: {
        return this.apiManager.invokeApi('messages.reorderPinnedSavedDialogs', {
          force: true,
          order: order.map((savedPeerId) => this.appPeersManager.getInputDialogPeerById(savedPeerId as PeerId))
        }).then(noop);
      }

      default: {
        return this.apiManager.invokeApi('messages.reorderPinnedDialogs', {
          force: true,
          folder_id: filterId,
          order: order.map((peerId) => this.appPeersManager.getInputDialogPeerById(peerId as PeerId))
        }).then(noop);
      }
    }
  }

  public async markDialogUnread({peerId, read, monoforumThreadId}: MarkDialogUnreadArgs) {
    const dialog = monoforumThreadId ?
      this.monoforumDialogsStorage.getDialogByParent(peerId, monoforumThreadId) :
      this.getDialogOnly(peerId);

    if(!dialog) return Promise.reject();

    if(
      this.appPeersManager.isForum(peerId) &&
      dialog._ === 'dialog' &&
      !dialog.pFlags.view_forum_as_messages
    ) {
      // * loads the first topics when none are yet
      await this.dialogsStorage.getForumUnreadCount(peerId);
      const folder = this.dialogsStorage.getFolder(peerId);
      // * a forum shown as topics is read by reading its topics and is never marked unread: only an unread mark
      // * set elsewhere on one with no unread topic left goes on below, to be cleared
      if(folder.unreadPeerIds.size || !dialog.pFlags.unread_mark) {
        for(const topicId of folder.unreadPeerIds) {
          this.readForumTopic(peerId, topicId);
        }
        return;
      }
    }

    const unread = read || dialog.pFlags?.unread_mark ? undefined : true;

    if(!unread && dialog.unread_count) {
      const promise = this.readHistory({
        peerId,
        monoforumThreadId,
        maxId: dialog.top_message,
        force: true
      });
      if(!dialog.pFlags.unread_mark) {
        return promise;
      }
    }

    return this.apiManager.invokeApi('messages.markDialogUnread', {
      parent_peer: monoforumThreadId ?
        this.appPeersManager.getInputPeerById(peerId) :
        undefined,
      peer: monoforumThreadId ?
        this.appPeersManager.getInputDialogPeerById(monoforumThreadId) :
        this.appPeersManager.getInputDialogPeerById(peerId),
      unread
    }).then(() => {
      const pFlags: Update.updateDialogUnreadMark['pFlags'] = unread ? {unread} : {};
      this.onUpdateDialogUnreadMark({
        _: 'updateDialogUnreadMark',
        peer: this.appPeersManager.getDialogPeer(peerId),
        saved_peer_id: monoforumThreadId ?
          this.appPeersManager.getOutputPeer(monoforumThreadId) :
          undefined,
        pFlags
      });
    });
  }

  /**
   * What the multi-chat action bar can offer for these chats (`getDialogsSelectionActions` decides
   * that, off the state gathered here).
   *
   * `filterId` is the list the selection was made in - a chat is pinned within a list, not in
   * itself. A chat that is gone from under the selection leaves nothing that could be offered for
   * all of them, so nothing is.
   */
  public getDialogsSelectionActions(peerIds: PeerId[], filterId: number): DialogsSelectionActions {
    const states: DialogSelectionState[] = [];
    for(const peerId of peerIds) {
      const dialog = this.getDialogOnly(peerId);
      if(!dialog) {
        return {};
      }

      states.push({
        pinned: this.dialogsStorage.isDialogPinned(peerId, filterId),
        unread: this.isDialogUnread(dialog),
        forum: this.appPeersManager.isForum(peerId),
        muted: this.appNotificationsManager.isPeerLocalMuted({peerId, respectType: true}),
        archived: dialog.folder_id === FOLDER_ID_ARCHIVE,
        self: peerId === this.appPeersManager.peerId
      });
    }

    return getSelectionActions(states);
  }

  /**
   * Pins or unpins several dialogs at once, skipping the ones already in the wanted state - what a
   * multi-chat "Pin" does elsewhere. The limit is checked once, against the pins the list would
   * end up with, so the action either happens whole or not at all.
   *
   * `peerIds` in visual order, topmost first: a pin goes to the top of the list, so they are put
   * there as one block (a chat folder) or bottom up (a real folder) to keep the order the user was
   * looking at.
   */
  public async setDialogsPinned({peerIds, pinned, filterId}: {
    peerIds: PeerId[],
    pinned: boolean,
    filterId: number
  }) {
    // * a chat that is gone from the dialogs meanwhile has nothing to pin in a real folder (a chat folder keeps its pins by id)
    const toChange = peerIds.filter((peerId) => {
      return (!REAL_FOLDERS.has(filterId) || this.dialogsStorage.getDialogOnly(peerId)) &&
        this.dialogsStorage.isDialogPinned(peerId, filterId) !== pinned;
    });
    if(!toChange.length) {
      return;
    }

    // * a chat folder carries its pins itself, so the whole change is one edit of the folder (which
    // * checks its own limit) - going through `toggleDialogPin` would be a round trip, and a full
    // * rewrite of the folder, per chat
    if(!REAL_FOLDERS.has(filterId)) {
      return this.filtersStorage.toggleDialogsPin(filterId, toChange, pinned);
    }

    if(pinned) {
      await this.assertPinnedLimit(filterId, getFolderPinLimitType(filterId), toChange.length, 'PINNED_DIALOGS_TOO_MUCH');
    }

    // a real folder takes one chat at a time, and every pin goes to the top - so bottom up
    for(const peerId of pinned ? toChange.slice().reverse() : toChange) {
      await this.setDialogPin({peerId, pinned, folderId: filterId as REAL_FOLDER_ID});
    }
  }

  /**
   * Which of these chats a bulk delete could also delete for the other side. Only a private chat
   * can be, and only with someone who is still there to read it - the same question Android asks
   * for its own "Delete for both sides where possible" checkbox.
   */
  public getDialogsRevokable(peerIds: PeerId[]) {
    return peerIds.filter((peerId) => {
      return peerId.isUser() &&
        this.canRevokeMessages(peerId) &&
        !this.appUsersManager.isDeleted(peerId.toUserId());
    });
  }

  /**
   * Mutes or unmutes several dialogs at once, for the multi-select action bars: chats, or the
   * topics of a forum (`threadId`)
   */
  public toggleDialogsMute({dialogs, mute}: {dialogs: {peerId: PeerId, threadId?: number}[], mute: boolean}) {
    return Promise.all(dialogs.map(({peerId, threadId}) => this.togglePeerMute({peerId, mute, threadId}))).then(noop);
  }

  /**
   * Marks several dialogs read or unread at once, for the multi-chat action bar. One dialog that
   * cannot take it (it went away under the selection) does not hold back the rest.
   */
  public markDialogsUnread({peerIds, read}: {peerIds: PeerId[], read?: boolean}) {
    return Promise.all(peerIds.map((peerId) => this.markDialogUnread({peerId, read}).catch(noop))).then(noop);
  }

  /**
   * What the multi-topic action bar can offer for these topics of one forum
   * (`getTopicsSelectionActions` decides that, off the state gathered here). A topic that is gone
   * from under the selection leaves nothing that could be offered for all of them, so nothing is.
   */
  public getTopicsSelectionActions(peerId: PeerId, topicIds: number[]): TopicsSelectionActions {
    const states: TopicSelectionState[] = [];
    for(const topicId of topicIds) {
      const topic = this.dialogsStorage.getForumTopic(peerId, topicId);
      if(!topic) {
        return {};
      }

      const canManage = this.dialogsStorage.canManageTopic(topic);
      states.push({
        unread: !!topic.unread_count,
        muted: this.appNotificationsManager.isPeerLocalMuted({peerId, threadId: topicId, respectType: true}),
        pinned: !!topic.pFlags.pinned,
        closed: !!topic.pFlags.closed,
        hidden: !!topic.pFlags.hidden,
        general: topicId === GENERAL_TOPIC_ID,
        canManage,
        // the General topic is a part of the forum itself - it is hidden rather than deleted
        canDelete: canManage && topicId !== GENERAL_TOPIC_ID
      });
    }

    return getTopicsActions(states);
  }

  /** Reads a topic of a forum up to the message it ends with */
  private readForumTopic(peerId: PeerId, topicId: number) {
    const topic = this.dialogsStorage.getForumTopic(peerId, topicId);
    return this.readHistory({peerId, maxId: topic.top_message, threadId: topicId, force: true});
  }

  /** Reads several topics of one forum at once; one that has nothing unread is left alone */
  public readTopics({peerId, topicIds}: {peerId: PeerId, topicIds: number[]}) {
    return Promise.all(topicIds.map((topicId) => {
      if(!this.dialogsStorage.getForumTopic(peerId, topicId)?.unread_count) {
        return;
      }

      return this.readForumTopic(peerId, topicId).catch(noop);
    })).then(noop);
  }

  /** Closes or reopens several topics of one forum at once */
  public toggleTopicsClosed({peerId, topicIds, closed}: {peerId: PeerId, topicIds: number[], closed: boolean}) {
    return Promise.all(topicIds.map((topicId) => {
      return this.editForumTopic({peerId, topicId, closed}).catch(noop);
    })).then(noop);
  }

  /** Deletes several topics of one forum at once, with everything that was written in them */
  public deleteTopics({peerId, topicIds}: {peerId: PeerId, topicIds: number[]}) {
    return Promise.all(topicIds.map((topicId) => {
      return this.flushHistory({peerId, threadOrSavedId: topicId, justClear: false}).catch(noop);
    })).then(noop);
  }

  public migrateChecks(migrateFrom: PeerId, migrateTo: PeerId) {
    if(!this.getMigration(migrateFrom) && this.appChatsManager.hasChat(migrateTo.toChatId())) {
      const fromChat = this.appChatsManager.getChat(migrateFrom.toChatId()) as Chat.chat;
      if(fromChat?.migrated_to && (fromChat.migrated_to as InputChannel.inputChannel).channel_id === migrateTo.toChatId()) {
        this.migratedFromTo[migrateFrom] = migrateTo;
        this.migratedToFrom[migrateTo] = migrateFrom;

        this.rootScope.dispatchEvent('dialog_migrate', {migrateFrom, migrateTo});

        this.dialogsStorage.dropDialogWithEvent(migrateFrom);
      }
    }
  }

  private canMessageBeEdited(message: Message, kind: 'text' | 'poll') {
    if((message as Message.message)?.pFlags?.is_outgoing) {
      return false;
    }

    const goodMedias = [
      'messageMediaPhoto',
      'messageMediaDocument',
      'messageMediaWebPage',
      'messageMediaToDo'
    ];

    if(kind === 'poll') {
      goodMedias.push('messageMediaPoll');
    }

    if(!message ||
        message._ !== 'message' ||
        message.fwd_from ||
        message.via_bot_id ||
        message.media && goodMedias.indexOf(message.media._) === -1 ||
        message.fromId && this.appUsersManager.isBot(message.fromId)) {
      return false;
    }

    if(message.media?._ === 'messageMediaDocument' &&
        (!message.media.document || (message.media.document as Document.document).sticker || (message.media.document as Document.document).type === 'round')) {
      return false;
    }

    return true;
  }

  public async canEditMessage(message: Message.message | Message.messageService, kind: 'text' | 'poll' = 'text') {
    // an anchored one shows the bot's content, not its own — editing it would send that back
    if(this.isEphemeralMessage(message) || isAnchoredEphemeralMessage(message)) {
      return false;
    }

    // a welcome message stays editable for as long as it exists, by anyone who manages them —
    // a rich one too, unless only part of it came (its id is no message's, so the rest cannot be
    // fetched)
    if(message?._ === 'message' && message.pFlags.welcome_template) {
      return kind === 'text' &&
        !message.rich_message?.pFlags.part &&
        this.canMessageBeEdited(message, kind) &&
        this.canManageWelcomeMessages(message.peerId);
    }

    if(!message || !this.canMessageBeEdited(message, kind)) {
      return false;
    }

    // * second rule for saved messages, because there is no 'out' flag
    if(/* message.pFlags.out ||  */this.getMessagePeer(message) === this.appUsersManager.getSelf().id) {
      return true;
    }

    const {peerId} = message;

    const canEditMessageInPeer = this.appPeersManager.isBroadcast(peerId) ?
      this.appChatsManager.hasRights(peerId.toChatId(), 'edit_messages') :
      (
        peerId.isAnyChat() && kind === 'text' ?
          !this.getMigration(message.peerId)?.next && (this.appChatsManager.hasRights(peerId.toChatId(), 'send_plain') || this.appChatsManager.hasRights(peerId.toChatId(), 'send_media')) :
          true
      ) && message.pFlags.out;

    const cannotManageDirectMessages = this.appPeersManager.isMonoforum(message.peerId) && !this.appPeersManager.canManageDirectMessages(message.peerId);

    if(
      !canEditMessageInPeer || (
        (message.peer_id._ !== 'peerChannel' || cannotManageDirectMessages) &&
        message.date < (tsNow(true) - (await this.apiManager.getConfig()).edit_time_limit) &&
        (message as Message.message).media?._ !== 'messageMediaPoll'
      )
    ) {
      return false;
    }

    return true;
  }

  public canManageWelcomeMessages(peerId: PeerId) {
    return peerId.isAnyChat() && this.appChatsManager.hasRights(peerId.toChatId(), 'manage_welcome_messages');
  }

  public canDeleteMessage(message: MyMessage) {
    if(message?._ === 'message' && message.pFlags.welcome_template) {
      return this.canManageWelcomeMessages(message.peerId);
    }

    return this.isEphemeralMessage(message) || message && (
      message.peerId.isUser() ||
      message.pFlags.out ||
      this.appChatsManager.getChat(message.peerId.toChatId())._ === 'chat' ||
      this.appChatsManager.hasRights(message.peerId.toChatId(), 'delete_messages')
    ) && (
      !message.pFlags.is_outgoing ||
      !!message.error ||
      // * never sent, and no send of it waits (it has no random_id): the changelog put into the service chat on an
      // * update is the client's alone, and is deleted here (deleteMessagesInner)
      (message._ === 'message' && !message.random_id)
    );
  }

  public getReplyKeyboard(peerId: PeerId) {
    return this.getHistoryStorage(peerId).replyMarkup;
  }

  /**
   * Whether a message comes after the one the chat's keyboard came with. Ephemeral mids live in a
   * range of their own above every history mid, so when either side is ephemeral the date decides.
   */
  private isAfterReplyMarkup(message: Message.messageService | Message.message, replyMarkup: ReplyMarkup) {
    if(message.mid === replyMarkup.mid) {
      return false;
    }

    if(!isEphemeralMessageId(message.mid) && !isEphemeralMessageId(replyMarkup.mid)) {
      return message.mid > replyMarkup.mid;
    }

    // strictly later: our own ephemeral command comes back from the server only after the bot's
    // answer to it may already be here, dated the same second — it is not an answer to that answer.
    // A tie keeps the keyboard there is for incoming ones too: a history load merges every message
    // of that second again, older ones included
    const keyboardMessage = this.getMessageByPeer(message.peerId, replyMarkup.mid);
    return !keyboardMessage || message.date > keyboardMessage.date;
  }

  public mergeReplyKeyboard(historyStorage: HistoryStorage, message: Message.messageService | Message.message) {
    // this.log('merge', message.mid, message.reply_markup, historyStorage.reply_markup)
    if(!message) {
      return false;
    }

    const messageReplyMarkup = (message as Message.message).reply_markup;
    if(!messageReplyMarkup &&
      !message.pFlags?.out &&
      !(message as Message.messageService).action) {
      return false;
    }

    // layer 229 lets an inline markup force a reply. Such a markup takes part in the
    // last-keyboard bookkeeping (so the input can reply to it), every other inline one
    // lives entirely inside its own bubble.
    if(messageReplyMarkup?._ === 'replyInlineMarkup' && !messageReplyMarkup.pFlags.force_reply) {
      return false;
    }

    const lastReplyMarkup = historyStorage.replyMarkup;
    if(messageReplyMarkup) {
      if(lastReplyMarkup && !this.isAfterReplyMarkup(message, lastReplyMarkup)) {
        return false;
      }

      // a selective one is for those its message mentions, and for the author of the message it
      // answers: the server marks it `mentioned` for them (desktop's `mentionsMe`, Android's)
      if(
        (messageReplyMarkup as ReplyMarkup.replyKeyboardMarkup).pFlags.selective &&
        !(message as Message.message).pFlags.mentioned
      ) {
        return false;
      }

      if(historyStorage.maxOutId &&
        message.mid < historyStorage.maxOutId &&
        (messageReplyMarkup as ReplyMarkup.replyKeyboardMarkup | ReplyMarkup.replyKeyboardForceReply).pFlags.single_use) {
        (messageReplyMarkup as ReplyMarkup.replyKeyboardMarkup | ReplyMarkup.replyKeyboardForceReply).pFlags.hidden = true;
      }

      messageReplyMarkup.mid = message.mid;
      /* messageReplyMarkup = Object.assign({
        mid: message.mid
      }, messageReplyMarkup); */

      if(messageReplyMarkup._ !== 'replyKeyboardHide') {
        messageReplyMarkup.fromId = this.appPeersManager.getPeerId(message.from_id || message.peer_id);
      }

      historyStorage.replyMarkup = messageReplyMarkup;
      // this.log('set', historyStorage.reply_markup)
      return true;
    }

    if(message.pFlags.out) {
      if(lastReplyMarkup) {
        assumeType<ReplyMarkup.replyKeyboardMarkup>(lastReplyMarkup);
        // a single-use keyboard is spent by the next message, a force-reply by the answer to it
        // (desktop's `lastKeyboardUsed`) — so reopening the chat does not ask for the reply again
        // * by a message of ours, not a service one: a pin of the prompt points at it too, and answers nothing
        const answersForceReply = isForceReplyMarkup(lastReplyMarkup) &&
          message._ === 'message' &&
          message.reply_to_mid === lastReplyMarkup.mid;
        // * a single-use one by a text (a contact or a place it asked for leaves it), a force-reply by any answer - a
        // * photo or a voice message too, as tdesktop's lastForceReplyReplied
        if((lastReplyMarkup.pFlags.single_use || answersForceReply) &&
          !lastReplyMarkup.pFlags.hidden &&
          (answersForceReply || this.isAfterReplyMarkup(message, lastReplyMarkup) || message.pFlags.is_outgoing) &&
          (answersForceReply || (message as Message.message).message)) {
          // a new object rather than a flag set in place: only top-level writes of the history
          // storage reach the tab's mirror, and the tab is where the flag is read
          historyStorage.replyMarkup = {
            ...lastReplyMarkup,
            pFlags: {...lastReplyMarkup.pFlags, hidden: true}
          };
          return true;
        }
      } else if(
        // ephemeral mids are random and above the history's: they would make every later
        // single-use keyboard look answered already
        !isEphemeralMessageId(message.mid) &&
        (!historyStorage.maxOutId || message.mid > historyStorage.maxOutId)
      ) {
        historyStorage.maxOutId = message.mid;
      }
    }

    assumeType<Message.messageService>(message);
    if(message.action?._ === 'messageActionChatDeleteUser' &&
      (lastReplyMarkup ?
        message.action.user_id === (lastReplyMarkup as ReplyMarkup.replyKeyboardMarkup).fromId :
        this.appUsersManager.isBot(message.action.user_id)
      )
    ) {
      historyStorage.replyMarkup = {
        _: 'replyKeyboardHide',
        mid: message.mid,
        pFlags: {}
      };
      // this.log('set', historyStorage.reply_markup)
      return true;
    }

    return false;
  }

  public getReferenceContext(peerId: PeerId, mid: number, onlyCached?: boolean) {
    const key = peerId + '_' + mid;
    let context = this.references[key];
    if(!context && !onlyCached) {
      context = this.references[key] = {};
    }

    return context;
  }

  public getReferenceContextByMessage(message: Message.message | Message.messageService, onlyCached?: boolean) {
    return this.getReferenceContext(message.peerId, message.mid, onlyCached);
  }

  public getSearchStorage(options: RequestHistoryOptions) {
    const o: Parameters<typeof getSearchStorageFilterKey>[0] = {...options, type: 'search'};
    if(getSearchType(options) === 'uncached') {
      const historyStorage = this.createHistoryStorage(o);
      return historyStorage;
    }

    const filter = getSearchStorageFilterKey(o);
    const key = getHistoryStorageKey(o);
    let searchStorage: HistoryStorage;
    if(options.isCacheableSearch) {
      searchStorage = this.searchesStorage[key] ??= this.createHistoryStorage(o);
    } else {
      searchStorage = ((this.searchesStorage[options.peerId] ??= {})[options.threadId || options.monoforumThreadId] ??= {})[filter] ??= this.createHistoryStorage(o);
    }

    if(options.isCacheableSearch) { // * don't update messages list if it's a global search

    } else if(!searchStorage.onMidInsertion) {
      // * the slices a request brings are marked in mergeHistoryResult: overriding history.insertSlice
      // * does nothing, the mirroring proxy around history keeps the method it first handed out
      searchStorage.filterMessages = (messages) => {
        return filterMessagesByInputFilter({
          inputFilter: options.inputFilter._,
          limit: messages.length,
          messages,
          savedReaction: options.savedReaction
        });
      };

      searchStorage.filterMessage = (message) => {
        return !!searchStorage.filterMessages([message]).length;
      };

      searchStorage.onMidInsertion = (mid) => {
        const context = this.getReferenceContext(options.peerId, mid);
        (context.searchStorages ??= new Set()).add(searchStorage);
      };
    }

    return searchStorage;
  }

  public async getSearchCounters(
    peerId: PeerId,
    filters: MessagesFilter[],
    canCache = true,
    threadId?: number,
    cutoffAttempt = 0
  ): Promise<MessagesSearchCounter[]> {
    peerId = this.appPeersManager.getPeerMigratedTo(peerId) || peerId;
    if(await this.appPeersManager.isPeerRestricted(peerId)) {
      return Promise.resolve(filters.map((filter) => {
        return {
          _: 'messages.searchCounter',
          pFlags: {},
          filter: filter,
          count: 0
        };
      }));
    }

    const historyType = this.getHistoryType(peerId, {threadId});
    const migration = this.getMigration(peerId);
    const cutoffGenerations = new Map(
      [peerId, migration?.prev].filter(Boolean).map((peerId) => [
        peerId,
        this.getChannelAvailableMinIdGeneration(peerId)
      ])
    );
    const hasCutoffChanged = () => cutoffAttempt < CHANNEL_CUTOFF_RETRY_LIMIT &&
      [...cutoffGenerations].some(([peerId, generation]) => (
        generation !== this.getChannelAvailableMinIdGeneration(peerId)
      ));

    const method = 'messages.getSearchCounters';
    const func = (canCache ? this.apiManager.invokeApiCacheable : this.apiManager.invokeApi).bind(this.apiManager);
    const result = func(method, {
      peer: this.appPeersManager.getInputPeerById(peerId),
      filters,
      top_msg_id: threadId && historyType !== HistoryType.Saved ? getServerMessageId(threadId) : undefined,
      saved_peer_id: historyType === HistoryType.Saved ? this.appPeersManager.getInputPeerById(threadId) : undefined
    }, {cacheSeconds: 60e3});

    if(migration) {
      const legacyResult = func(method, {
        peer: this.appPeersManager.getInputPeerById(migration.prev),
        filters
      });

      const [searchCounters, legacySearchCounters] = await Promise.all([result, legacyResult]);
      if(hasCutoffChanged()) return this.getSearchCounters(peerId, filters, canCache, threadId, cutoffAttempt + 1);
      const out: MessagesSearchCounter[] = searchCounters.map((searchCounter, idx) => {
        return {
          ...searchCounter,
          count: searchCounter.count + legacySearchCounters[idx].count
        };
      });

      const exact = await this.makeSearchCountersExact(peerId, threadId, out);
      if(hasCutoffChanged()) return this.getSearchCounters(peerId, filters, canCache, threadId, cutoffAttempt + 1);
      return exact;
    }

    const searchCounters = await result;
    if(hasCutoffChanged()) return this.getSearchCounters(peerId, filters, canCache, threadId, cutoffAttempt + 1);
    const exact = await this.makeSearchCountersExact(peerId, threadId, searchCounters);
    if(hasCutoffChanged()) return this.getSearchCounters(peerId, filters, canCache, threadId, cutoffAttempt + 1);
    return exact;
  }

  /**
   * The server may flag a `messages.getSearchCounters` answer as `inexact`, and
   * for Saved Messages that number is not merely imprecise but plainly wrong: it
   * reports 5 pinned messages against 17 real ones, 171 photos against 276.
   * Re-read those counters from the very search the tab lists, so a number can
   * never contradict the content shown under it — that search merges a migrated
   * chat's history on its own, so it supersedes the sum above instead of adding
   * to it, and its result is cached in the search storage the tab reuses.
   * Counters the server calls exact (channels, groups) are passed through
   * untouched, and a re-read that fails keeps the server's guess.
   */
  private makeSearchCountersExact(
    peerId: PeerId,
    threadId: number,
    counters: MessagesSearchCounter[]
  ): MaybePromise<MessagesSearchCounter[]> {
    if(!counters.some((counter) => counter.pFlags?.inexact)) {
      return counters;
    }

    return Promise.all(counters.map(async(counter) => {
      if(!counter.pFlags?.inexact) {
        return counter;
      }

      try {
        const {count} = await this.getHistory({
          peerId,
          threadId,
          inputFilter: counter.filter as {_: MyInputMessagesFilter},
          offsetId: 0,
          limit: 1
        });

        if(typeof(count) !== 'number') {
          return counter;
        }

        return {...counter, pFlags: {}, count};
      } catch(err) {
        this.log.error('exact search counter error:', peerId, counter.filter._, err);
        return counter;
      }
    }));
  }

  // True if the user can revoke (delete-for-everyone) messages in this peer.
  // - self chat: false (only one side exists)
  // - bot: false (we can only delete our own messages, not the bot's)
  // - user-to-user: true (either party can revoke any message)
  // - chat / channel: requires the `delete_messages` admin right
  public canRevokeMessages(peerId: PeerId): boolean {
    if(peerId === this.rootScope.myId) return false;
    if(peerId.isUser()) return !this.appPeersManager.isBot(peerId);
    return this.appChatsManager.hasRights(peerId.toChatId(), 'delete_messages');
  }

  public getSearchResultsCalendar({
    peerId,
    filter,
    offsetId = 0,
    offsetDate = 0,
    threadId
  }: {
    peerId: PeerId,
    filter: MessagesFilter,
    offsetId?: number,
    offsetDate?: number,
    threadId?: number
  }, overwrite = false, cutoffAttempt = 0): Promise<MethodDeclMap['messages.getSearchResultsCalendar']['res']> {
    const cutoffGeneration = this.getChannelAvailableMinIdGeneration(peerId);
    return this.apiManager.invokeApiSingleProcess({
      method: 'messages.getSearchResultsCalendar',
      params: {
        peer: this.appPeersManager.getInputPeerById(peerId),
        saved_peer_id: threadId ? this.appPeersManager.getInputPeerById(threadId) : undefined,
        filter,
        offset_id: offsetId,
        offset_date: offsetDate
      },
      options: {overwrite},
      processResult: (result) => {
        if(
          cutoffGeneration !== this.getChannelAvailableMinIdGeneration(peerId) &&
          cutoffAttempt < CHANNEL_CUTOFF_RETRY_LIMIT
        ) {
          return this.getSearchResultsCalendar(
            {peerId, filter, offsetId, offsetDate, threadId},
            true,
            cutoffAttempt + 1
          );
        }
        this.saveApiResult(result);
        return result;
      }
    });
  }

  public filterMessagesByInputFilterFromStorage(inputFilter: MyInputMessagesFilter, history: number[], storage: MessagesStorage | MessagesStorageKey, limit: number) {
    const _storage = this.getMessagesStorage(storage);
    return filterMessagesByInputFilter({inputFilter, messages: history.map((mid) => _storage.get(mid)), limit});
  }

  public subscribeRepliesThread(peerId: PeerId, mid: number) {
    const repliesKey = peerId + '_' + mid;
    for(const threadKey in this.threadsToReplies) {
      if(this.threadsToReplies[threadKey] === repliesKey) return;
    }

    this.getDiscussionMessage(peerId, mid);
  }

  public generateThreadServiceStartMessage(message: Message.message | Message.messageService) {
    const {peerId, mid} = message;
    const threadKey = peerId + '_' + mid;
    const serviceStartMid = this.threadsServiceMessagesIdsStorage[threadKey];
    if(serviceStartMid) return serviceStartMid;

    const maxMid = Math.max(...this.getMidsByMessage(message));
    const serviceStartMessage: Message.messageService = {
      _: 'messageService',
      pFlags: {
        is_single: true
      },
      id: this.generateTempMessageId(peerId, maxMid, true),
      date: message.date,
      from_id: {_: 'peerUser', user_id: NULL_PEER_ID}/* message.from_id */,
      peer_id: message.peer_id,
      action: {
        _: 'messageActionDiscussionStarted'
      },
      reply_to: this.generateReplyHeader(
        peerId,
        this.getInputReplyTo({replyToMsgId: mid, threadId: mid})
      )
    };

    this.saveMessages([serviceStartMessage], {isOutgoing: true});
    return this.threadsServiceMessagesIdsStorage[threadKey] = serviceStartMessage.mid;
  }

  public getThreadServiceMessageId(peerId: PeerId, threadId: number) {
    return this.threadsServiceMessagesIdsStorage[peerId + '_' + threadId];
  }

  public getDiscussionMessage(
    peerId: PeerId,
    mid: number,
    overwrite = false,
    cutoffAttempt = 0
  ): Promise<MyMessage | undefined> {
    const cutoffGeneration = this.getChannelAvailableMinIdGeneration();
    return this.apiManager.invokeApiSingleProcess({
      method: 'messages.getDiscussionMessage',
      params: {
        peer: this.appPeersManager.getInputPeerById(peerId),
        msg_id: getServerMessageId(mid)
      },
      options: {overwrite},
      processResult: (result) => {
        if(
          cutoffGeneration !== this.getChannelAvailableMinIdGeneration() &&
          cutoffAttempt < CHANNEL_CUTOFF_RETRY_LIMIT
        ) {
          return this.getDiscussionMessage(peerId, mid, true, cutoffAttempt + 1);
        }
        const firstMessage = result.messages[0] as Message.message;
        this.saveApiResult(result);

        if(firstMessage?._ !== 'message' || result.messages[0] !== firstMessage) return;
        const message = this.getDiscussionRootMessage(firstMessage);
        if(!message) return;
        const threadKey = message.peerId + '_' + message.mid;
        const channelId = message.peerId.toChatId();

        // this.generateThreadServiceStartMessage(message);

        this.log('got discussion message', peerId, mid, result, message.peerId, message.mid);

        const historyStorage = this.getHistoryStorage(message.peerId, message.mid);
        const newMaxId = result.max_id = this.appMessagesIdsManager.generateMessageId(result.max_id, channelId) || 0;
        result.read_inbox_max_id = historyStorage.readMaxId = this.appMessagesIdsManager.generateMessageId(result.read_inbox_max_id ?? message.mid, channelId);
        result.read_outbox_max_id = historyStorage.readOutboxMaxId = this.appMessagesIdsManager.generateMessageId(result.read_outbox_max_id, channelId) || 0;

        const first = historyStorage.history.first;
        if(historyStorage.maxId && historyStorage.maxId < newMaxId && first.isEnd(SliceEnd.Bottom)) {
          first.unsetEnd(SliceEnd.Bottom);
        }
        historyStorage._maxId = newMaxId;

        this.threadsToReplies[threadKey] = peerId + '_' + mid;

        return message;
      }
    });
  }

  // * shared media counters are cached in the worker for a long time, so any message that can land
  // * in one of the filters (i.e. any non-service message) has to invalidate them
  private clearSearchCountersCache(peerId: PeerId) {
    this.apiManager.clearCache('messages.getSearchCounters', (params) => {
      return this.appPeersManager.getPeerId(params.peer) === peerId;
    });
  }

  private handleNewMessage(message: MyMessage) {
    if(message._ === 'message') {
      this.clearSearchCountersCache(message.peerId);
    }

    this.rootScope.dispatchEvent('history_multiappend', message);
  }

  private handleNewDialogs = () => {
    let newMaxSeenId = 0;
    const updateMap: BroadcastEvents['dialogs_multiupdate']= new Map();

    const processDialog = (dialog: AnyDialog) => {
      const {peerId} = dialog;
      this.dialogsStorage.pushDialog({dialog});
      if(!this.appPeersManager.isChannel(peerId)) {
        newMaxSeenId = Math.max(newMaxSeenId, dialog.top_message || 0);
      }

      let cache = updateMap.get(peerId);
      if(!cache) {
        updateMap.set(peerId, cache = {});
      }

      if(isForumTopic(dialog)) {
        (cache.topics ??= new Map()).set(dialog.id, dialog);
      } else if(isSavedDialog(dialog)) {
        (cache.saved ??= new Map()).set(dialog.savedPeerId, dialog);
      } else {
        cache.dialog = dialog;
      }
    };

    for(const [peerId, obj] of this.newDialogsToHandle) {
      const {dialog, topics, saved} = obj;

      if(isDialogToReload(obj)) {
        this.reloadConversation(peerId.toPeerId());
      } else if(dialog && this.dialogsStorage.getDialogOnly(peerId)) { // * can be already dropped
        processDialog(dialog);
      }

      topics?.forEach((topic, id) => {
        if(!topic) {
          this.dialogsStorage.getForumTopicById(peerId, id);
        } else if(this.dialogsStorage.getForumTopic(peerId, id)) { // * can be already dropped
          processDialog(topic);
        }
      });

      saved?.forEach((savedDialog, savedPeerId) => {
        if(!savedDialog) {
          this.dialogsStorage.getSavedDialogById(savedPeerId);
        } else if(this.dialogsStorage.getAnyDialog(peerId, savedPeerId)) { // * can be already dropped
          processDialog(savedDialog);
        }
      });
    }

    // this.log('after order:', this.dialogsStorage[0].map((d) => d.peerId));

    if(newMaxSeenId !== 0) {
      this.incrementMaxSeenId(newMaxSeenId);
    }

    this.rootScope.dispatchEvent('dialogs_multiupdate', updateMap);
    this.newDialogsToHandle.clear();
  };

  public scheduleHandleNewDialogs(peerId?: PeerId, dialog?: AnyDialog | ForumTopic['id'] | SavedDialog['savedPeerId']) {
    if(peerId !== undefined) {
      let obj = this.newDialogsToHandle.get(peerId);
      if(!obj) {
        this.newDialogsToHandle.set(peerId, obj = {});
      }

      const isObject = typeof(dialog) === 'object';
      if(!dialog || (isObject && isDialog(dialog))) {
        obj.dialog = dialog as Dialog;
      } else {
        const threadOrSavedId = isObject ? getDialogKey(dialog) : dialog;
        const map: Map<number, ForumTopic | SavedDialog> = this.getHistoryType(
          peerId,
          {threadId: threadOrSavedId}
        ) === HistoryType.Saved ?
          obj.saved ??= new Map() :
          obj.topics ??= new Map();

        if(isObject) {
          map.set(threadOrSavedId, dialog as ForumTopic | SavedDialog);
        } else {
          map.set(threadOrSavedId, undefined);
        }
      }
    }

    return this.newDialogsHandlePromise ??= pause(0).then(() => {
      this.newDialogsHandlePromise = undefined;
      this.handleNewDialogs();
    });
  }

  // * `peerId` is the chat the messages are of, none for those of a group a supergroup was made of (processLocalDeleteMessages)
  private async deleteMessagesInner(peerId: PeerId, mids: number[], revoke?: boolean, isRecursion?: boolean) {
    const channelId = peerId && this.appPeersManager.isChannel(peerId) ? peerId.toChatId() : undefined;
    let promise: Promise<any>;

    if(channelId && !isRecursion) {
      const channel = this.appChatsManager.getChat(channelId) as Chat.channel;
      if(!channel.pFlags.creator && !channel.admin_rights?.pFlags?.delete_messages) {
        mids = mids.filter((mid) => {
          const message = this.getMessageByPeer(channelId.toPeerId(true), mid);
          return !!message.pFlags.out;
        });

        if(!mids.length) {
          return;
        }
      }
    }

    const config = await this.apiManager.getConfig();
    const overflowMids = mids.splice(config.forwarded_count_max, mids.length - config.forwarded_count_max);

    const serverMessageIds = mids.map((mid) => {
      const messageId = getServerMessageId(mid);
      // filter outgoing messages
      return this.appMessagesIdsManager.generateMessageId(messageId, channelId) === mid && messageId;
    }).filter(Boolean);

    if(DO_NOT_DELETE_MESSAGES) {
      this.processLocalDeleteMessages(peerId, mids, {pts: 0, pts_count: 0});
      return;
    }

    if(!serverMessageIds.length) {
      // * none the server has: the changelog put into the service chat on an update is the client's alone
      promise = Promise.resolve();
    } else if(channelId) {
      promise = this.apiManager.invokeApi('channels.deleteMessages', {
        channel: this.appChatsManager.getChannelInput(channelId),
        id: serverMessageIds
      });
    } else {
      promise = this.apiManager.invokeApi('messages.deleteMessages', {
        revoke,
        id: serverMessageIds
      });
    }

    promise = promise.then((affectedMessages?: MessagesAffectedMessages) => {
      this.processLocalDeleteMessages(peerId, mids, affectedMessages);
    });

    const promises: (typeof promise)[] = [promise];
    if(overflowMids.length) {
      promises.push(this.deleteMessagesInner(peerId, overflowMids, revoke, true));
    }

    return Promise.all(promises).then(noop);
  }

  public deleteMessages(peerId: PeerId, mids: number[], revoke?: boolean) {
    const ephemeralMids: number[] = [];
    mids = mids.filter((mid) => {
      const message = this.getMessageByPeer(peerId, mid);
      if(
        this.isEphemeralMessageId(mid) ||
        this.isEphemeralMessage(message) ||
        isAnchoredEphemeralMessage(message)
      ) {
        ephemeralMids.push(mid);
        return false;
      }

      // * a send that failed the server has nothing of: it is called off, which takes the message away and
      // * forgets the send (else it is still waited for, and slow mode holds every next one back)
      if(
        (message as Message.message)?.pFlags?.is_outgoing &&
        (message as Message.message).error &&
        this.cancelPendingMessage((message as Message.message).random_id)
      ) {
        return false;
      }

      return true;
    });

    const isChannel = this.appPeersManager.isChannel(peerId);
    const splitted = this.appMessagesIdsManager.splitMessageIdsByChannels(mids, isChannel ? peerId.toChatId() : undefined);
    const promises: Promise<void>[] = ephemeralMids.map((mid) => this.deleteEphemeralMessage(peerId, mid));
    promises.push(...splitted.map(([channelId, {mids}]) => {
      // * a supergroup's own ids, or the ids of the group it was made of; any other chat's are all its own
      return this.deleteMessagesInner(channelId ? channelId.toPeerId(true) : (isChannel ? undefined : peerId), mids, revoke);
    }));

    return Promise.all(promises).then(noop);
  }

  /**
   * Clears the whole call log — the "Clear All" of the Calls list.
   *
   * `messages.deletePhoneCallHistory` deletes one server-side page per call and
   * reports how much is left in `offset`, so it has to be looped until the
   * server answers `0` (tdesktop calls_box_controller.cpp:757, Android
   * CallLogActivity.java:900). Every answer carries the deleted ids as an
   * `updateDeleteMessages`, so the local state (and the list) empties as we go.
   */
  public async deletePhoneCallHistory(revoke?: boolean): Promise<void> {
    for(;;) {
      const result = await this.apiManager.invokeApi('messages.deletePhoneCallHistory', {revoke});

      // Calls only ever live in private chats, whose server ids are already
      // tweb mids — no channel offset to apply.
      this.processLocalDeleteMessages(undefined, result.messages, result);

      // `offset` alone drives the loop, but a page that deleted nothing while
      // still reporting more would spin it forever — stop on no progress.
      if(!result.offset || !result.messages.length) {
        break;
      }
    }
  }

  public readHistory({peerId, maxId = 0, threadId, monoforumThreadId, force = false}: ReadHistoryArgs) {
    if(DO_NOT_READ_HISTORY) {
      return Promise.resolve();
    }

    if(maxId && (
      this.isEphemeralMessageId(maxId) ||
      this.isEphemeralMessage(this.getMessageByPeer(peerId, maxId))
    )) {
      const dialog = this.dialogsStorage.getAnyDialog(peerId, threadId || monoforumThreadId);
      maxId = dialog?.top_message || this.getHistoryStorage(peerId, threadId || monoforumThreadId).maxId || 0;
    }

    // console.trace('start read')
    this.log('readHistory:', peerId, maxId, threadId);

    // A maxId from a foreign mid namespace (channel-offset mid for a legacy peer or vice versa)
    // can only be a value leaked from another chat — e.g. raced in from the UI during a fast peer
    // switch. It must not get through: `getServerMessageId(maxId)` would ask the server to read up
    // to an arbitrary point, and storing it in `triedToReadMaxId` (monotonic) would permanently
    // latch `skipServerCall`, silently disabling server reads for this peer until the worker dies.
    if(maxId && isLegacyMessageId(maxId) === this.appPeersManager.isChannel(peerId)) {
      this.log.error('readHistory: refusing maxId from a foreign mid namespace', peerId, maxId, threadId, monoforumThreadId);
      return Promise.resolve();
    }

    const readMaxId = this.getReadMaxIdIfUnread(peerId, threadId);
    if(!readMaxId) {
      if(threadId && !force) {
        const forumTopic = this.dialogsStorage.getForumTopic(peerId, threadId);
        if(forumTopic && !getServerMessageId(forumTopic.read_inbox_max_id)) {
          force = true;
        }
      }

      if(!force) {
        const isAnyForum = this.appChatsManager.isForum(peerId.toChatId()) || this.appPeersManager.isBotforum(peerId);
        const dialog = isAnyForum && threadId ?
          this.dialogsStorage.getForumTopic(peerId, threadId) :
          this.appPeersManager.isMonoforum(peerId) && monoforumThreadId ?
            this.monoforumDialogsStorage.getDialogByParent(peerId, monoforumThreadId) :
            this.getDialogOnly(peerId);

        if(dialog && this.isDialogUnread(dialog)) {
          force = true;
        }
      }

      if(!force) {
        this.log('readHistory: isn\'t unread');
        return Promise.resolve();
      }
    }

    const historyStorage = this.getHistoryStorage(peerId, threadId || monoforumThreadId);

    // The server call is the only thing that may be redundant when
    // `triedToReadMaxId >= maxId`. The local apply must always run because the
    // user can scroll into messages whose mid <= a previously-read maxId
    // (e.g. messages loaded later, or scrolling up after a fast jump to bottom).
    // Without this, the unread counter "freezes" mid-scroll on high-volume chats.
    const skipServerCall = historyStorage.triedToReadMaxId >= maxId || !!historyStorage.readPromise;

    let apiPromise: Promise<any>;
    if(monoforumThreadId) {
      if(!skipServerCall) {
        apiPromise = this.apiManager.invokeApi('messages.readSavedHistory', {
          parent_peer: this.appPeersManager.getInputPeerById(peerId),
          peer: this.appPeersManager.getInputPeerById(monoforumThreadId),
          max_id: getServerMessageId(maxId)
        });
      }

      this.apiUpdatesManager.processLocalUpdate({
        _: 'updateReadMonoForumInbox',
        read_max_id: maxId,
        channel_id: peerId.toChatId(),
        saved_peer_id: this.appPeersManager.getOutputPeer(monoforumThreadId)
      });
    } else if(threadId) {
      if(!skipServerCall) {
        apiPromise = this.apiManager.invokeApi('messages.readDiscussion', {
          peer: this.appPeersManager.getInputPeerById(peerId),
          msg_id: getServerMessageId(threadId),
          read_max_id: getServerMessageId(maxId)
        });
        // apiPromise = new Promise<void>((resolve) => resolve());
      }

      if(peerId.isAnyChat()) {
        this.apiUpdatesManager.processLocalUpdate({
          _: 'updateReadChannelDiscussionInbox',
          channel_id: peerId.toChatId(),
          top_msg_id: threadId,
          read_max_id: maxId
        });
      } else {
        this.apiUpdatesManager.processLocalUpdate({
          _: 'updateReadHistoryInbox',
          peer: this.appPeersManager.getOutputPeer(peerId),
          top_msg_id: threadId,
          max_id: maxId,
          still_unread_count: 0,
          pts: undefined,
          pts_count: undefined
        });
      }
    } else if(this.appPeersManager.isChannel(peerId)) {
      if(!skipServerCall) {
        apiPromise = this.apiManager.invokeApi('channels.readHistory', {
          channel: this.appChatsManager.getChannelInput(peerId.toChatId()),
          max_id: getServerMessageId(maxId)
        });
      }

      this.apiUpdatesManager.processLocalUpdate({
        _: 'updateReadChannelInbox',
        max_id: maxId,
        channel_id: peerId.toChatId(),
        still_unread_count: undefined,
        pts: undefined
      });
    } else {
      if(!skipServerCall) {
        apiPromise = this.apiManager.invokeApi('messages.readHistory', {
          peer: this.appPeersManager.getInputPeerById(peerId),
          max_id: getServerMessageId(maxId)
        }).then((affectedMessages) => {
          this.apiUpdatesManager.processLocalUpdate({
            _: 'updatePts',
            pts: affectedMessages.pts,
            pts_count: affectedMessages.pts_count
          });
        });
      }

      this.apiUpdatesManager.processLocalUpdate({
        _: 'updateReadHistoryInbox',
        max_id: maxId,
        peer: this.appPeersManager.getOutputPeer(peerId),
        still_unread_count: undefined,
        pts: undefined,
        pts_count: undefined
      });
    }

    this.rootScope.dispatchEvent('notification_reset', this.appPeersManager.getPeerString(peerId));

    // Track the highest maxId the server was asked for, so future overlapping calls
    // can correctly decide whether the server call is still needed. A read that was
    // only applied here, while another one was in flight, is not one of them: the
    // `finally` below sends it once that one is answered, and counting it here would
    // make it look sent already.
    const triedBefore = historyStorage.triedToReadMaxId;
    if(apiPromise && !(historyStorage.triedToReadMaxId >= maxId)) {
      historyStorage.triedToReadMaxId = maxId;
    }

    if(historyStorage.readPromise) {
      return historyStorage.readPromise;
    }

    if(!apiPromise) {
      // server call was skipped because triedToReadMaxId already covered it
      return Promise.resolve();
    }

    apiPromise.catch(() => {
      // * a read the server did not take is not sent: the next one for it asks again
      if(historyStorage.triedToReadMaxId === maxId) {
        historyStorage.triedToReadMaxId = triedBefore;
      }
    }).finally(() => {
      delete historyStorage.readPromise;

      const {readMaxId} = historyStorage;
      this.log('readHistory: promise finally', maxId, readMaxId);

      if(readMaxId > maxId) {
        this.readHistory({peerId, maxId: readMaxId, threadId, monoforumThreadId, force: true});
      }
    });

    return historyStorage.readPromise = apiPromise;
  }

  public readAllHistory(peerId: PeerId, threadId?: number, force = false) {
    const historyStorage = this.getHistoryStorage(peerId, threadId);
    if(historyStorage.maxId) {
      this.readHistory({peerId, maxId: historyStorage.maxId, threadId, force}); // lol
    }
  }

  private getUnreadMentionsKey({peerId, threadId, isReaction, isPollVote}: GetUnreadMentionsOptions) {
    return peerId +
      (threadId ? `_${threadId}` : '') +
      (isReaction ? '_reaction' : '') +
      (isPollVote ? '_pollvote' : '');
  }

  private getDialogUnreadMentions(dialog: Dialog | ForumTopic, isReaction?: boolean, isPollVote?: boolean) {
    if(!dialog) return undefined;
    if(isPollVote) return dialog.unread_poll_votes_count;
    if(isReaction) return dialog.unread_reactions_count;
    return dialog.unread_mentions_count;
  }

  private fixDialogUnreadMentionsIfNoMessage({peerId, threadId, isReaction, isPollVote, force}: GetUnreadMentionsOptions & {force?: boolean}) {
    const dialog = this.getThreadCountsDialog(peerId, threadId);
    if(force || this.getDialogUnreadMentions(dialog, isReaction, isPollVote)) {
      this.reloadConversationOrTopic(peerId, threadId);
    }
  }

  private modifyCachedMentions(options: GetUnreadMentionsOptions & {mid?: number, add: boolean}) {
    const {mid, add} = options;
    const slicedArray = this.unreadMentions[this.getUnreadMentionsKey(options)];
    if(!slicedArray) return;

    if(add) {
      if(slicedArray.first.isEnd(SliceEnd.Top)) {
        slicedArray.insertSlice([mid]);
      }
    } else if(mid) {
      slicedArray.delete(mid);
    } else { // clear it
      slicedArray.slices.splice(1, Infinity);
      slicedArray.first.length = 0;
      slicedArray.first.setEnd(SliceEnd.Both);
    }
  }

  public modifyCachedMentionsAndSave(options: GetUnreadMentionsOptions & {mid: number, addMention?: boolean | number, addReaction?: boolean | number, addPollVote?: boolean | number}) {
    const dialog = this.dialogsStorage.getAnyDialog(options.peerId, options.threadId) as Dialog | ForumTopic;
    if(!dialog) {
      return;
    }

    const releaseUnreadCount = this.dialogsStorage.prepareDialogUnreadCountModifying(dialog);

    const a: [boolean | number, 'unread_reactions_count' | 'unread_mentions_count' | 'unread_poll_votes_count'][] = [
      [options.addMention, 'unread_mentions_count'],
      [options.addReaction, 'unread_reactions_count'],
      [options.addPollVote, 'unread_poll_votes_count']
    ];

    a.forEach(([add, key]) => {
      if(add === undefined) {
        return;
      }

      if(add) dialog[key] += +add;
      else dialog[key] = Math.max(0, dialog[key] - Math.max(1, +add));
      this.modifyCachedMentions({
        ...options,
        threadId: isForumTopic(dialog) ? options.threadId : undefined,
        isReaction: key === 'unread_reactions_count',
        isPollVote: key === 'unread_poll_votes_count',
        // * a negative count (all of them read) takes off, it does not add
        add: +add > 0
      });
    });

    releaseUnreadCount();

    this.rootScope.dispatchEvent('dialog_unread', {peerId: options.peerId, dialog});
    this.dialogsStorage.setDialogToState(dialog);
  }

  private fixUnreadMentionsCountIfNeeded({peerId, threadId, slicedArray, isReaction, isPollVote}: GetUnreadMentionsOptions & {slicedArray: SlicedArray<number>}) {
    const dialog = this.getThreadCountsDialog(peerId, threadId);
    if(!slicedArray.length && this.getDialogUnreadMentions(dialog, isReaction, isPollVote)) {
      this.reloadConversationOrTopic(peerId, threadId);
    }
  }

  public goToNextMention(options: GetUnreadMentionsOptions) {
    /* this.getUnreadMentions(peerId, 1, 2, 0).then((messages) => {
      console.log(messages);
    }); */

    const key = this.getUnreadMentionsKey(options);
    const promise = this.goToNextMentionPromises[key];
    if(promise) {
      return promise;
    }

    const slicedArray = this.unreadMentions[key] ??= new SlicedArray();
    const length = slicedArray.length;
    const isTopEnd = slicedArray.first.isEnd(SliceEnd.Top);

    if(!length && isTopEnd) {
      this.fixUnreadMentionsCountIfNeeded({...options, slicedArray});
      return Promise.resolve();
    }

    let loadNextPromise = Promise.resolve();
    if(!isTopEnd && length < 25) {
      loadNextPromise = this.loadNextMentions(options);
    }

    return this.goToNextMentionPromises[key] = loadNextPromise.then(() => {
      const last = slicedArray.last;
      const mid = last && last[last.length - 1];

      const isTopEnd = slicedArray.first.isEnd(SliceEnd.Top);

      if(mid) {
        slicedArray.delete(mid);

        // Note that the isTopEnd gets reset when the slice becomes empty, so we're using the cached isTopEnd from above
        if(options.isPollVote && isTopEnd && !slicedArray.length) {
          this.onUnreadPollVotesTraversalEnd({...options, slicedArray});
        }

        return mid;
      } else {
        this.fixUnreadMentionsCountIfNeeded({...options, slicedArray});
      }
    }).finally(() => {
      delete this.goToNextMentionPromises[key];
    });
  }

  // When the user has navigated through every known unread item, decide how to
  // reconcile a still-positive dialog counter:
  //  - mentions/reactions: keep the legacy behavior of refetching the dialog,
  //    since per-message reads (via `readMessages`) are the primary path that
  //    drives the counter down — this is just a safety net for stale snapshots.
  //  - poll votes: there is no per-message read flow, so the only way to clear
  //    `unread_poll_votes_count` is to actively call `messages.readPollVotes`.
  private onUnreadPollVotesTraversalEnd(options: GetUnreadMentionsOptions & {slicedArray: SlicedArray<number>}) {
    const dialog = this.dialogsStorage.getAnyDialog(options.peerId, options.threadId) as Dialog | ForumTopic;
    if(this.getDialogUnreadMentions(dialog, options.isReaction, options.isPollVote)) {
      this.readMentions(options.peerId, options.threadId, options.isReaction, options.isPollVote).catch(noop);
    }
  }

  private async loadNextMentions(options: GetUnreadMentionsOptions) {
    const {peerId} = options;
    const slicedArray = this.unreadMentions[this.getUnreadMentionsKey(options)];
    const backLimit = 50;
    const addOffset = -backLimit;
    const limit = backLimit;
    for(let attempt = 0; ; ++attempt) {
      const maxId = slicedArray.first[0] || 1;
      const cutoffGeneration = this.getChannelAvailableMinIdGeneration(peerId);
      const messages = await this.getUnreadMentions({...options, offsetId: maxId, addOffset, limit});
      if(
        cutoffGeneration !== this.getChannelAvailableMinIdGeneration(peerId) &&
        attempt < CHANNEL_CUTOFF_RETRY_LIMIT
      ) continue;
      this.mergeHistoryResult({
        slicedArray,
        historyResult: messages,
        offsetId: maxId === 1 ? 0 : maxId,
        limit,
        addOffset,
        peerId
      });
      return;
    }
  }

  private getUnreadMentions({
    peerId,
    offsetId,
    addOffset,
    limit,
    maxId = 0,
    minId = 0,
    threadId,
    isReaction,
    isPollVote
  }: GetUnreadMentionsOptions & {
    offsetId: number,
    addOffset: number,
    limit: number,
    maxId?: number,
    minId?: number
  }, overwrite = false, cutoffAttempt = 0): Promise<Exclude<MessagesMessages, MessagesMessages.messagesMessagesNotModified>> {
    const method = isPollVote ?
      'messages.getUnreadPollVotes' :
      isReaction ? 'messages.getUnreadReactions' : 'messages.getUnreadMentions';
    const cutoffGeneration = this.getChannelAvailableMinIdGeneration(peerId);
    return this.apiManager.invokeApiSingleProcess({
      method,
      params: {
        peer: this.appPeersManager.getInputPeerById(peerId),
        offset_id: getServerMessageId(offsetId),
        add_offset: addOffset,
        limit,
        max_id: getServerMessageId(maxId),
        min_id: getServerMessageId(minId),
        top_msg_id: threadId ? getServerMessageId(threadId) : undefined
      },
      options: {overwrite},
      processResult: (messagesMessages) => {
        assumeType<Exclude<MessagesMessages, MessagesMessages.messagesMessagesNotModified>>(messagesMessages);
        if(
          cutoffGeneration !== this.getChannelAvailableMinIdGeneration(peerId) &&
          cutoffAttempt < CHANNEL_CUTOFF_RETRY_LIMIT
        ) {
          return this.getUnreadMentions({
            peerId,
            offsetId,
            addOffset,
            limit,
            maxId,
            minId,
            threadId,
            isReaction,
            isPollVote
          }, true, cutoffAttempt + 1);
        }
        this.saveApiResult(messagesMessages);

        return messagesMessages;
      }
    });
  }

  public readMessages(peerId: PeerId, msgIds: number[]) {
    if(DO_NOT_READ_HISTORY) {
      return Promise.resolve();
    }

    msgIds = msgIds.filter((mid) => (
      !this.isEphemeralMessageId(mid) &&
      !this.isEphemeralMessage(this.getMessageByPeer(peerId, mid))
    ));
    if(!msgIds.length) {
      return Promise.resolve();
    }

    // Inspect the messages BEFORE we strip the local-form mids: we need to
    // know how many of them are mentions or carry unread reactions.
    // * `messages.readMessageContents` reads the mention or the reactions of each message seen (tdlib counts a
    // * mention off on it). `messages.readMentions` / `readReactions` read EVERY one of the chat (topic) on every
    // * device - "when the last unread mention is read" (core.telegram.org/api/mentions), never before
    const isForum = this.appPeersManager.isForum(peerId);
    const isBotforum = this.appPeersManager.isBotforum(peerId);
    let mentionsRead = 0;
    let reactionsRead = 0;
    // For a forum/botforum these reads happen inside a single topic; derive its
    // id from the messages so the server-side reset is scoped to that topic.
    let threadId: number;
    for(const mid of msgIds) {
      const message = this.getMessageByPeer(peerId, mid) as MyMessage;
      if(!message) continue;
      if(isMentionUnread(message)) ++mentionsRead;
      if(getUnreadReactions(message)) ++reactionsRead;
      if((isForum || isBotforum) && !threadId) {
        threadId = getMessageThreadId(message as Message.message, {isForum, isBotforum});
      }
    }

    // Capture the badge state BEFORE processLocalUpdate (called below) flips
    // our local counters to 0 — otherwise the follow-up readMentions would
    // always be skipped and the server-side counter would stay stale. In a
    // forum topic the mention/reaction counters live on the TOPIC dialog (the
    // parent channel dialog tracks them per-topic, not aggregated), so read the
    // badge from the topic — otherwise reactions in topics never get reset.
    // * The chat's all are read only once these messages are all the badge has left, as Android does for
    // * reactions (ChatActivity reads the chat's reactions once its count of unseen ones reaches 0) — one
    // * reaction or mention seen out of thousands read them all before
    const dialog = this.dialogsStorage.getAnyDialog(peerId, threadId) as Dialog | ForumTopic | undefined;
    const readsAll = (read: number, unread: number) => !!read && !!unread && read >= unread;
    const readsAllMentions = readsAll(mentionsRead, dialog?.unread_mentions_count);
    const readsAllReactions = readsAll(reactionsRead, dialog?.unread_reactions_count);

    msgIds = msgIds.map((mid) => getServerMessageId(mid));
    let promise: Promise<any>, update: Update.updateChannelReadMessagesContents | Update.updateReadMessagesContents;
    if(peerId.isAnyChat() && this.appPeersManager.isChannel(peerId)) {
      const channelId = peerId.toChatId();

      update = {
        _: 'updateChannelReadMessagesContents',
        channel_id: channelId,
        messages: msgIds
      };

      promise = this.apiManager.invokeApi('channels.readMessageContents', {
        channel: this.appChatsManager.getChannelInput(channelId),
        id: msgIds
      });
    } else {
      update = {
        _: 'updateReadMessagesContents',
        messages: msgIds,
        pts: undefined,
        pts_count: undefined
      };

      promise = this.apiManager.invokeApi('messages.readMessageContents', {
        id: msgIds
      }).then((affectedMessages) => {
        (update as Update.updateReadMessagesContents).pts = affectedMessages.pts;
        (update as Update.updateReadMessagesContents).pts_count = affectedMessages.pts_count;
        this.apiUpdatesManager.processLocalUpdate(update);
      });
    }

    this.apiUpdatesManager.processLocalUpdate(update);

    if(readsAllMentions || readsAllReactions) {
      const followUps: Promise<any>[] = [promise];
      if(readsAllMentions) {
        followUps.push(promise.then(() => this.readLastMentions(peerId, threadId, msgIds)).catch(noop));
      }
      if(readsAllReactions) {
        followUps.push(this.readMentions(peerId, threadId, true).catch(noop));
      }
      promise = Promise.all(followUps).then(() => {});
    }

    return promise;
  }

  /**
   * The mentions just read were the last ones by the count kept here, which drifts from the server's (a voice mention
   * is not counted as it comes, a read of the history counts one off too): the server is asked first. A mention it
   * still has unread and that is not among them is left for the user to see, and the count is taken from the server
   */
  private async readLastMentions(peerId: PeerId, threadId: number, readIds: number[]) {
    const {messages} = await this.getUnreadMentions({
      peerId,
      threadId,
      offsetId: 0,
      addOffset: 0,
      limit: readIds.length + 1
    }, true);

    if(messages.some((message) => !readIds.includes(message.id))) {
      this.reloadConversationOrTopic(peerId, threadId);
      return;
    }

    return this.readMentions(peerId, threadId);
  }

  public async readMentions(peerId: PeerId, threadId?: number, isReaction?: boolean, isPollVote?: boolean): Promise<boolean> {
    if(DO_NOT_READ_HISTORY) {
      return;
    }

    const method = isPollVote ?
      'messages.readPollVotes' :
      isReaction ? 'messages.readReactions' : 'messages.readMentions';
    return this.apiManager.invokeApi(method, {
      peer: this.appPeersManager.getInputPeerById(peerId),
      top_msg_id: threadId ? getServerMessageId(threadId) : undefined
    }).then((affectedHistory) => {
      this.apiUpdatesManager.processLocalUpdate({
        _: 'updatePts',
        pts: affectedHistory.pts,
        pts_count: affectedHistory.pts_count
      });

      if(!affectedHistory.offset) {
        const dialog = this.dialogsStorage.getAnyDialog(peerId, threadId) as Dialog | ForumTopic;
        const modifyOptions: Parameters<AppMessagesManager['modifyCachedMentionsAndSave']>[0] = {
          peerId,
          threadId,
          mid: undefined
        };
        if(isPollVote) modifyOptions.addPollVote = -dialog.unread_poll_votes_count;
        else if(isReaction) modifyOptions.addReaction = -dialog.unread_reactions_count;
        else modifyOptions.addMention = -dialog.unread_mentions_count;
        this.modifyCachedMentionsAndSave(modifyOptions);
        return true;
      }

      return this.readMentions(peerId, threadId, isReaction, isPollVote);
    });
  }

  public toggleHistoryKeySubscription(historyKey: HistoryStorageKey, subscribe: boolean) {
    if(!historyKey) {
      return;
    }

    const previous = this.historyMaxIdSubscribed.get(historyKey) || 0;
    if(subscribe) {
      this.historyMaxIdSubscribed.set(historyKey, previous + 1);
    } else {
      if(previous) {
        if(previous === 1) this.historyMaxIdSubscribed.delete(historyKey);
        this.historyMaxIdSubscribed.set(historyKey, previous - 1);
      }

      if(!this.historyMaxIdSubscribed.get(historyKey)) {
        delete this.searchesStorage[historyKey];
      }
    }
  }

  public getDetailsForChannelJoinedService(peerId: PeerId, historyStorage: HistoryStorage, slice?: SlicedArray<number>['slice']) {
    if(peerId.isUser() || historyStorage.channelJoinedMid) {
      return;
    }

    const chatId = peerId.toChatId();
    const chat = this.appChatsManager.getChat(chatId);
    const date = (chat as Chat.channel)?.date;
    if(!date || !this.appChatsManager.isInChat(chatId) || !(chat as Chat.channel).pFlags.broadcast) {
      return;
    }

    const slices = slice ? [slice] : historyStorage.history.slices;
    for(const slice of slices) {
      let newerMessage: Message, olderMessage: Message;

      for(const mid of slice) {
        const message = this.getMessageByPeer(peerId, mid);
        if(!message) {
          this.log.error('no message from historyStorage?', peerId, historyStorage, slice, mid);
          debugger;
          continue;
        }

        if(message.date >= date) {
          newerMessage = message;
        } else {
          olderMessage = message;
          break;
        }
      }

      const isNewerGood = newerMessage || slice.isEnd(SliceEnd.Bottom);
      const isOlderGood = olderMessage || slice.isEnd(SliceEnd.Top);
      if(isNewerGood && isOlderGood) {
        return {
          date,
          slice,
          newerMessage,
          olderMessage
        };
      }
    }
  }

  public insertChannelJoinedService(peerId: PeerId, historyStorage: HistoryStorage, _slice?: SlicedArray<number>['slice']) {
    const details = this.getDetailsForChannelJoinedService(peerId, historyStorage, _slice);
    if(!details) {
      return false;
    }

    const {date, slice, newerMessage, olderMessage} = details;

    // * at its place in the history, however far below an outgoing message's temporary id that is - and past the ids
    // * messages still being sent hold there
    let mid = this.generateTempMessageId(peerId, olderMessage?.mid || newerMessage.mid - 1, true);
    while(this.getMessageByPeer(peerId, mid)) {
      mid = this.generateTempMessageId(peerId, mid, true);
    }
    this.log('will insert channel joined', peerId, mid, newerMessage?.mid, olderMessage?.mid, slice);

    const message: Message.messageService = {
      _: 'messageService',
      pFlags: {
        is_single: true,
        out: true
      },
      id: mid,
      date,
      from_id: {_: 'peerUser', user_id: NULL_PEER_ID},
      peer_id: this.appPeersManager.getOutputPeer(peerId),
      action: {
        _: 'messageActionChannelJoined'
      }
    };
    this.saveMessages([message], {isOutgoing: true});

    // * by splice, which the tab's copy of the slice is told of (a slice's push and unshift are not)
    const index = slice.findIndex((value) => value < mid);
    slice.splice(index === -1 ? slice.length : index, 0, mid);

    historyStorage._maxId = Math.max(historyStorage.maxId, message.mid);
    historyStorage.channelJoinedMid = message.mid;
    delete historyStorage.awaitsChannelJoined;

    const dialog = this.getDialogOnly(peerId);
    if(dialog && dialog.top_message < message.mid) {
      this.setDialogTopMessage(message, dialog);
    }

    this.handleNewMessage(message);

    return true;
  }

  private processNewHistoryStorage(peerId: PeerId, historyStorage: HistoryStorage) {
    // * not by overriding history.insertSlice: the mirror's proxy keeps the method it handed out first, so an override
    // * is never called from outside (mergeHistoryResult puts it in a page it inserts, after the tab is told of the page)
    if(this.appPeersManager.isBroadcast(peerId)) {
      historyStorage.awaitsChannelJoined = true;
    }

    return historyStorage;
  }

  public createHistoryStorage(options: Parameters<typeof getHistoryStorageKey>[0]): HistoryStorage {
    const historyStorage = createHistoryStorage(options);
    if(options.searchType === 'uncached') {
      return historyStorage;
    }

    if(options.isCacheableSearch && options.searchType === 'cached') {
      historyStorage.searchHistory = createHistoryStorageSearchSlicedArray();
    } else {
      historyStorage.history = new SlicedArray();
    }

    // * using proxy to catch only outside calls
    let ignoreSliceCalls = false;
    const observeKey = historyStorage.searchHistory ? 'searchHistory' : 'history';
    const observed = createObservedState(historyStorage, {
      onSet: ({prop, value, oldValue, state}) => {
        if(!passHistoryStorageProperties.has(prop as keyof HistoryStorage)) {
          return;
        }

        MTProtoMessagePort.getInstance<false>().invokeVoid('mirror', {
          name: 'historyStorage',
          key: joinDeepPath(
            prop === 'key' ? oldValue : historyStorage.key,
            prop
          ),
          value,
          accountNumber: this.getAccountNumber()
        });
      },

      observe: {
        [observeKey]: {
          methods: ['push', 'unshift', 'insertSlice', 'delete', 'deleteSlice'],
          onCallBefore: () => {
            ignoreSliceCalls = true;
          },
          onCall: ({method, args, result, state}) => {
            ignoreSliceCalls = false;

            args.forEach((arg, idx, array) => {
              if(isObject(arg) && arg.unwrapped) {
                array[idx] = arg.unwrapped;
              }
            });

            // console.log('history', method, args, result, state);
            MTProtoMessagePort.getInstance<false>().invokeVoid('mirror', {
              name: 'historyStorage',
              key: joinDeepPath(historyStorage.key, observeKey, method),
              value: args,
              accountNumber: this.getAccountNumber()
            });
          }
        }
      }
    });

    // * can't listen as proxy because it won't call from inside of SlicedArray
    // * afterwards listening only outside calls
    // * also make sure that slice is included in the history
    const slicedArrayToObserve = observed[observeKey];
    const originalConstructSlice: any = slicedArrayToObserve.constructSlice.bind(slicedArrayToObserve);
    slicedArrayToObserve.constructSlice = (...args: any[]) => {
      const result = originalConstructSlice(...args as any);
      const proxy = wrapObject(result, {
        methods: ['setEnd', 'unsetEnd', 'splice'],
        onCall: ({method, args, result, state}) => {
          if(ignoreSliceCalls) {
            return;
          }

          const index = slicedArrayToObserve.slices.indexOf(proxy);
          if(index === -1) {
            // console.warn('slice unknown call', observed, proxy);
            return;
          }

          // console.log('slice call', method, args, result, state);
          MTProtoMessagePort.getInstance<false>().invokeVoid('mirror', {
            name: 'historyStorage',
            key: joinDeepPath(historyStorage.key, 'slices', index, method),
            value: args,
            accountNumber: this.getAccountNumber()
          });
        }
      }, historyStorage);
      proxy.unwrapped = result;
      return proxy;
    };
    slicedArrayToObserve.slices.splice(0, Infinity, slicedArrayToObserve.constructSlice() as any);

    return observed;
  }

  public getHistoryStorage(peerId: PeerId, threadId?: number) {
    if(threadId) {
      // threadId = this.getLocalMessageId(threadId);
      return (this.threadsStorage[peerId] ??= {})[threadId] ??= this.createHistoryStorage({type: 'replies', peerId, threadId});
    }

    return this.historiesStorage[peerId] ??= this.processNewHistoryStorage(peerId, this.createHistoryStorage({type: 'history', peerId}));
  }

  private historyStorageAsTransferable(historyStorage: HistoryStorage) {
    const {
      history,
      searchHistory,
      maxId
    } = historyStorage;

    const historyStorageCopy = {};
    passHistoryStorageProperties.forEach((prop) => {
      // @ts-ignore
      historyStorageCopy[prop] = historyStorage[prop];
    });

    const ret: any = {
      ...historyStorageCopy,
      history: undefined as HistoryStorage,
      historySerialized: history.toJSON(),
      searchHistory: undefined as HistoryStorage,
      searchHistorySerialized: searchHistory?.toJSON(),
      maxId
    };

    for(const key in ret) {
      if(ret[key] === undefined) {
        delete ret[key];
      }
    }

    return ret;
  }

  private getNotifyPeerSettings(peerId: PeerId, threadId?: number) {
    const inputNotifyPeer = this.appPeersManager.getInputNotifyPeerById({peerId, ignorePeerId: true, threadId});
    return Promise.all([
      this.appNotificationsManager.getNotifyPeerTypeSettings(),
      this.appNotificationsManager.getNotifySettings(inputNotifyPeer)
    ]).then(([_, peerTypeNotifySettings]) => {
      return {
        muted: this.appNotificationsManager.isPeerLocalMuted({peerId, respectType: true, threadId}),
        soundOff: this.appNotificationsManager.isPeerLocalSoundOff({peerId, threadId}),
        peerTypeNotifySettings
      };
    });
  }

  private handleNotifications = () => {
    ctx.clearTimeout(this.notificationsHandlePromise);
    this.notificationsHandlePromise = undefined;

    // var timeout = $rootScope.idle.isIDLE && StatusManager.isOtherDeviceActive() ? 30000 : 1000;
    // const timeout = 1000;

    const notificationsToHandle = this.notificationsToHandle;
    this.notificationsToHandle = {};

    for(const key in notificationsToHandle) {
      const [peerId, threadId] = key.split('_');
      // if(rootScope.peerId === peerId && !rootScope.idle.isIDLE) {
      // continue;
      // }

      const notifyPeerToHandle = notificationsToHandle[key];
      const notifyPeerId = peerId.toPeerId();

      // * hold it back while a difference is being applied: the read mark, the deletion or the
      // * mute change that cancels this notification can still be in it (in a later
      // * `updates.differenceSlice`, or in the channel's own difference)
      if(this.apiUpdatesManager.shouldWaitForSync(notifyPeerId)) {
        this.notificationsToHandle[key] = notifyPeerToHandle;
        this.handleNotificationsAfterSync(notifyPeerId);
        continue;
      }

      this.getNotifyPeerSettings(notifyPeerId, threadId ? +threadId : undefined)
      .then((notifySettings) => {
        const topMessage = notifyPeerToHandle.topMessage;
        if((notifySettings.muted && !topMessage.pFlags.mentioned) || !topMessage.pFlags.unread) {
          return;
        }

        // setTimeout(() => {
        if(topMessage.pFlags.unread) {
          this.notifyAboutMessage(topMessage, {
            fwdCount: notifyPeerToHandle.fwdCount,
            notifySettings,
            isInitialSync: notifyPeerToHandle.isInitialSync
          });
        }
        // }, timeout);
      });
    }
  };

  /** flush the notifications held back by {@link handleNotifications} once the difference is applied */
  private handleNotificationsAfterSync(peerId: PeerId) {
    if(this.notificationsSyncPromise) {
      return;
    }

    const promise = this.notificationsSyncPromise = this.apiUpdatesManager.waitForSync(peerId);

    promise.then(() => {
      if(this.notificationsSyncPromise !== promise) {
        return;
      }

      this.notificationsSyncPromise = undefined;
      this.handleNotifications();
    });
  }

  public getUpdateAfterReloadKey(peerId: PeerId, threadOrSavedId?: number) {
    return peerId + (threadOrSavedId ? '_' + threadOrSavedId : '');
  }

  private handleNewUpdateAfterReload(peerId: PeerId, update: Update, threadOrSavedId?: number) {
    const set = this.newUpdatesAfterReloadToHandle[this.getUpdateAfterReloadKey(peerId, threadOrSavedId)] ??= new Set();
    if(set.has(update)) {
      this.log.error('here we go again', peerId);
      return;
    }

    (update as any).ignoreExisting = true;
    set.add(update);
    this.scheduleHandleNewDialogs(peerId, threadOrSavedId);
  }

  private updateSlowModeOnNewMessage(message: MyMessage) {
    const {peerId} = message;
    if(message.pFlags.out && !peerId.isUser()) {
      const chatId = peerId.toChatId();
      this.appProfileManager.modifyCachedFullChat<ChatFull.channelFull>(chatId, (chatFull) => {
        const chat = this.appChatsManager.getChat(chatId) as Chat.channel;
        if(!(chatFull.slowmode_seconds && !chat.admin_rights) || this.appChatsManager.isRestrictionLiftedByBoosts(chatId)) {
          return false;
        }
        // * a date of the server's, as the one getFullChannel brings: the message's is moved into the device's time
        chatFull.slowmode_next_send_date = this.timeManager.toServerTime(message.date) + chatFull.slowmode_seconds;
      });
    }
  }

  private updateNoForwardsOnNewMessage(message: MyMessage) {
    const action = (message as Message.messageService).action;
    if(action?._ !== 'messageActionNoForwardsToggle') {
      return;
    }

    this.appProfileManager.modifyCachedFullUser(message.peerId.toUserId(), (userFull) => {
      const {pFlags} = userFull;
      if(action.new_value) {
        if(message.pFlags.out) {
          pFlags.noforwards_my_enabled = true;
        } else {
          pFlags.noforwards_peer_enabled = true;
        }
      } else {
        delete pFlags.noforwards_my_enabled;
        delete pFlags.noforwards_peer_enabled;
      }
    });
  }

  private updateChatBackgroundOnNewMessage(message: MyMessage) {
    const action = (message as Message.messageService).action;
    if(!message.peerId.isUser()) {
      return;
    }

    if(action?._ === 'messageActionSetChatTheme') {
      const theme = action.theme;
      this.appProfileManager.modifyCachedFullUser(message.peerId.toUserId(), (userFull) => {
        if(theme._ === 'chatThemeUniqueGift' || theme.emoticon) {
          userFull.theme = theme;
        } else {
          delete userFull.theme;
        }
      });
    } else if(action?._ === 'messageActionSetChatWallPaper') {
      // * as tdesktop takes it: a wallpaper of one's own, or one the other side set for both
      const isOwn = isOwnMessage(message, this.rootScope.myId);
      if(!isOwn && !action.pFlags.for_both) {
        return;
      }

      this.appProfileManager.setCachedChatWallPaper(message.peerId, action.wallpaper, !isOwn);
    }
  }

  public hasOutgoingMessage(peerId: PeerId) {
    for(const randomId in this.pendingByRandomId) {
      const pending = this.pendingByRandomId[randomId];
      if(pending.peerId === peerId) {
        return true;
      }
    }

    return false;
  }

  public editForumTopic(options: {
    peerId: PeerId,
    topicId: number,
    title?: string,
    iconEmojiId?: DocId,
    closed?: boolean,
    hidden?: boolean
  }) {
    const {peerId, topicId, title, iconEmojiId, closed, hidden} = options;
    return this.apiManager.invokeApi('messages.editForumTopic', {
      peer: this.appPeersManager.getInputPeerById(peerId),
      topic_id: getServerMessageId(topicId),
      title,
      // * the General topic has no icon of its own: renamed, it is sent without one, as every official client does
      // * (tdesktop EditForumTopicBox, iOS editForumChannelTopic) - an icon of 0 is still an icon to change
      icon_emoji_id: topicId === GENERAL_TOPIC_ID ? undefined : iconEmojiId,
      closed,
      hidden
    }).then((updates) => {
      this.apiUpdatesManager.processUpdateMessage(updates);
    });
  }

  public async createForumTopic(options: {
    peerId: PeerId,
    title: string,
    iconColor: number,
    iconEmojiId: DocId
  }) {
    const {peerId, title, iconColor, iconEmojiId} = options;

    const channelId = peerId.isUser() ? undefined : peerId.toChatId();
    const channelFull = channelId ? undefined : await this.appProfileManager.getChannelFull(channelId);
    const sendAsInputPeer = channelFull?.default_send_as && this.appPeersManager.getInputPeerById(this.appPeersManager.getPeerId(channelFull.default_send_as));

    return this.apiManager.invokeApi('messages.createForumTopic', {
      peer: this.appPeersManager.getInputPeerById(peerId),
      title,
      icon_color: iconColor,
      icon_emoji_id: iconEmojiId,
      random_id: randomLong(),
      send_as: sendAsInputPeer
    }).then((updates) => {
      this.apiUpdatesManager.processUpdateMessage(updates);

      const update = (updates as Updates.updates).updates.find((update) => update._ === 'updateNewChannelMessage') as Update.updateNewChannelMessage;
      return this.appMessagesIdsManager.generateMessageId(update.message.id, channelId);
    });
  }

  private getPendingOrCreateBotforumTopic({peerId, title}: GetPendingOrCreateBotforumTopicArgs) {
    if(this.pendingNewBotforumTopics[peerId]) {
      return this.pendingNewBotforumTopics[peerId];
    }

    const topicCreatedMessage = this.generateTopicCreatedServiceMessage({peerId, title: title || 'New Chat'})
    const temporaryThreadId = topicCreatedMessage.id;

    const storages: HistoryStorage[] = [
      this.getHistoryStorage(peerId),
      this.getHistoryStorage(peerId, temporaryThreadId)
    ].filter(Boolean);

    for(const storage of storages) {
      storage.history.unshift(temporaryThreadId);
    }

    const [message] = this.saveMessages([topicCreatedMessage]);

    const storage = this.getHistoryMessagesStorage(peerId);
    this.rootScope.dispatchEvent('history_append', {storageKey: storage.key, message});

    this.createPendingBotforumTopic({
      peerId,
      tempId: topicCreatedMessage.id,
      randomId: topicCreatedMessage.random_id,
      title: title || 'New Chat',
      message: topicCreatedMessage,
      iconColor: topicCreatedMessage.action.icon_color
    });

    return this.pendingNewBotforumTopics[peerId];
  }

  private async createPendingBotforumTopic({peerId, title, tempId, randomId, message, iconColor}: CreateBotforumTopicArgs) {
    const beforeMessageSendCallbacks: Array<() => void> = [];
    const queuedMessages: Message.message[] = [];

    this.pendingNewBotforumTopics[peerId] = {
      tempId,
      beforeMessageSendCallbacks,
      queuedMessages
    };

    const temporaryTopic = this.generateTemporaryTopic(message);
    const dumpTemporaryTopic = this.dialogsStorage.setTemporaryForumTopic(temporaryTopic);

    this.rootScope.dispatchEvent('botforum_pending_topic_created', {peerId, tempId});

    const pendingTopic = this.pendingNewBotforumTopics[peerId];
    // * the temporary topic goes, and the topic stops being waited for unless a clear() put another in its place
    const finish = () => {
      dumpTemporaryTopic();
      if(this.pendingNewBotforumTopics[peerId] === pendingTopic) {
        delete this.pendingNewBotforumTopics[peerId];
      }
    };

    this.pendingByRandomId[randomId] = {
      tempId: pendingTopic.tempId,
      threadId: pendingTopic.tempId,
      peerId,
      storage: this.getHistoryMessagesStorage(peerId)
    };

    let updates: Updates;
    try {
      updates = await this.apiManager.invokeApi('messages.createForumTopic', {
        peer: this.appPeersManager.getInputPeerById(peerId),
        title,
        icon_color: iconColor,
        random_id: randomId,
        title_missing: true
      });
    } catch(error) {
      // * the topic is not made: it goes, what waited for it fails (to be deleted or sent again), and the next
      // * send makes a topic anew
      this.log.error('botforum topic error:', error);
      this.failedBotforumTopics.set(makeFullMid(peerId, tempId), error as ApiError);
      finish();
      this.cancelPendingMessage(randomId);
      this.onMessagesSendError(queuedMessages, error as ApiError);
      this.rootScope.dispatchEvent('messages_pending');
      this.rootScope.dispatchEvent('botforum_pending_topic_failed', {peerId, tempId});
      return;
    }

    if(updates._ === 'updates') {
      const messageIdUpdate = updates.updates.find((update) => update._ === 'updateMessageID');
      if(messageIdUpdate) {
        pendingTopic.newId = this.appMessagesIdsManager.generateMessageId(messageIdUpdate.id);
      }
    }

    this.apiUpdatesManager.processUpdateMessage(updates);

    await this.dialogsStorage.getForumTopicById(peerId, pendingTopic.newId);
    this.rootScope.dispatchEvent('botforum_pending_topic_created', {peerId, tempId, newId: pendingTopic.newId});

    finish();

    beforeMessageSendCallbacks.forEach((callback) => callback());
    queuedMessages.forEach((message) => message.send());
  }

  private generateTemporaryTopic(message: ReturnType<AppMessagesManager['generateTopicCreatedServiceMessage']> & Pick<Message.messageService, 'peerId'>): MTForumTopic.forumTopic {
    return {
      _: 'forumTopic',
      id: message.id,
      peerId: message.peerId,
      date: message.date,
      from_id: message.from_id,
      title: message.action.title,
      icon_color: message.action.icon_color,
      top_message: message.id,
      read_inbox_max_id: 0,
      read_outbox_max_id: 0,
      unread_count: 0,
      unread_mentions_count: 0,
      unread_reactions_count: 0,
      unread_poll_votes_count: 0,
      notify_settings: {_: 'peerNotifySettings'},
      pFlags: {
        title_missing: true
      }
    };
  }

  public updatePinnedForumTopic(peerId: PeerId, topicId: number, pinned: boolean) {
    return this.apiManager.invokeApi('messages.updatePinnedForumTopic', {
      peer: this.appPeersManager.getInputPeerById(peerId),
      topic_id: getServerMessageId(topicId),
      pinned
    }).then((updates) => {
      this.apiUpdatesManager.processUpdateMessage(updates);
    });
  }

  private onUpdateMessageId = (update: Update.updateMessageID) => {
    const randomId = update.random_id;
    const pendingData = this.pendingByRandomId[randomId];
    if(!pendingData) {
      return;
    }

    const {peerId} = pendingData;
    const channelId = this.appPeersManager.isChannel(peerId) ? peerId.toChatId() : undefined;
    const mid = this.appMessagesIdsManager.generateMessageId(update.id, channelId);
    // * a Gram transfer draft is never promoted over a served message already in the chat
    const pairing = this.gramTransferDrafts.getPairing(randomId, mid, !!this.getMessageFromStorage(pendingData.storage, mid));
    if(pairing !== 'pair') {
      if(pairing === 'drop') {
        this.dropGramTransferDraft(String(randomId));
      }

      return;
    }

    this.pendingByMessageId[makeFullMid(peerId, mid)] = randomId;
    // const {storage} = pendingData;
    // const message = this.getMessageFromStorage(storage, mid);
    // if(message) { // if message somehow already exists
    //   this.checkPendingMessage(message);
    // }
  };

  private onUpdateNewMessage = (update: Update.updateNewDiscussionMessage | Update.updateNewMessage | Update.updateNewChannelMessage) => {
    const message = update.message as MyMessage;
    if(this.isMessageUnavailableByChannelCutoff(message)) return;
    const peerId = this.getMessagePeer(message);
    const storage = this.getHistoryMessagesStorage(peerId);

    // * local update
    const isLocalThreadUpdate = update._ === 'updateNewDiscussionMessage';

    // * temporary save the message for info (peerId, reply mids...)
    this.saveMessages([message], {storage: this.createMessageStorage(peerId, 'history')});

    // * check if sent message is already in storage
    // const oldMessage = this.getMessageFromStorage(storage, message.mid);
    // if(
    //   (message as Message.message).pFlags.is_outgoing &&
    //   oldMessage &&
    //   !(oldMessage as Message.message).pFlags.is_outgoing
    // ) {
    //   this.checkPendingMessage(message);
    //   return;
    // }

    const isForum = this.appPeersManager.isForum(peerId);
    const threadKey = this.getThreadKey(message);
    let threadId = threadKey ? +threadKey.split('_')[1] : undefined;

    // A `messageActionTopicCreate` service message only ever exists inside a forum, so its arrival is
    // itself proof the channel is a forum — even when our cached channel flag is still stale (e.g. the
    // group was JUST converted into a forum on another account and `pFlags.forum=true` hasn't reached
    // us yet). Trusting the stale flag here would leave `threadId` undefined (getMessageThreadId only
    // derives it for a topic-create when `isForum` is already true), the whole topic-create branch
    // below would be skipped, and the brand-new topic would be dropped until a full app reload.
    const topicCreateAction = message._ === 'messageService' &&
      (message as Message.messageService).action?._ === 'messageActionTopicCreate' ?
      (message as Message.messageService).action as MessageAction.messageActionTopicCreate :
      undefined;
    if(topicCreateAction && !threadId) {
      threadId = (message as MyMessage).mid;
    }

    const dialog = this.dialogsStorage.getAnyDialog(peerId, isLocalThreadUpdate ? threadId : undefined);

    if((!dialog || this.reloadConversationsPeers.has(peerId)) && !isLocalThreadUpdate) {
      let good = true;
      if(peerId.isAnyChat()) {
        good = this.appChatsManager.isInChat(peerId.toChatId());
      }

      if(good) {
        this.handleNewUpdateAfterReload(peerId, update);
        return;
      }

      // return;
    }

    let isHandledByTopicCopy = false;
    if(threadId && !isLocalThreadUpdate) {
      const threadStorage = this.threadsStorage[peerId]?.[threadId];
      const update = {
        _: 'updateNewDiscussionMessage',
        message
      } as Update.updateNewDiscussionMessage;

      if((this.appChatsManager.isForum(peerId.toChatId()) || this.appPeersManager.isBotforum(peerId) || topicCreateAction) && !this.dialogsStorage.getForumTopic(peerId, threadId)) {
        if(topicCreateAction) {
          // The topic-create service message already carries the whole topic (title, icon, id), so
          // build it locally instead of fetching it by id. `messages.getForumTopicsByID` races
          // server-side replication right after creation — it can briefly report the brand-new topic
          // as deleted/absent, which would blacklist it in `deletedTopics` permanently and hide it
          // until a full reload (reopening the forum / new messages in the topic wouldn't recover it).
          this.dialogsStorage.applyLocalForumTopics(peerId, [
            createBotforumTopicFromAction({message: message as Message.messageService, action: topicCreateAction})
          ]);
        } else {
          // this.dialogsStorage.getForumTopicById(peerId, threadId);
          this.handleNewUpdateAfterReload(peerId, update, threadId);
        }
      } else if(peerId === this.appPeersManager.peerId && !this.dialogsStorage.getAnyDialog(peerId, threadId)) {
        this.handleNewUpdateAfterReload(peerId, update, threadId);
      } else if(threadStorage) {
        this.onUpdateNewMessage(update);
        isHandledByTopicCopy = true;
      }
    }

    if(message._ === 'messageService') {
      const {action} = message;
      if(action._ === 'messageActionPaymentSent' && message.reply_to) {
        const replyTo = message.reply_to as MessageReplyHeader.messageReplyHeader;
        this.rootScope.dispatchEvent('payment_sent', {
          peerId: this.getReplyToPeerId(replyTo, message.peerId),
          mid: message.reply_to_mid,
          receiptMessage: message
        });
      }

      // * the server adds the "first Grams" suggestion with the first transfer and pushes nothing
      if(action._ === 'messageActionGramTransfer' && !isLocalThreadUpdate) {
        this.appPromoManager.invalidateSuggestion(WALLET_FIRST_GRAMS_SUGGESTION);
      }

      if(!isLocalThreadUpdate) {
        this.dispatchTonConnectRequest(message);
      }

      if(action._ === 'messageActionTopicEdit' && !isLocalThreadUpdate && !this.applyForumTopicEdit(peerId, threadId, action)) {
        this.dialogsStorage.getForumTopicById(peerId, threadId);
      }

      if(action._ === 'messageActionPaidMessagesPrice' && this.appPeersManager.isBroadcast(message?.peerId)) {
        const chat = this.appChatsManager.getChat(message.peerId.toChatId());
        const linkedChatId = chat?._ === 'channel' && !chat?.pFlags?.monoforum && chat?.linked_monoforum_id;

        if(linkedChatId) this.reloadConversation(linkedChatId.toPeerId(true));
      }
    }

    /* if(update._ === 'updateNewChannelMessage') {
      const chat = appChatsManager.getChat(peerId.toChatId());
      if(chat.pFlags && (chat.pFlags.left || chat.pFlags.kicked)) {
        return;
      }
    } */

    this.saveMessages([message], {storage});
    // this.log.warn(dT(), 'message unread', message.mid, message.pFlags.unread)

    /* if((message as Message.message).grouped_id) {
      this.log('updateNewMessage', message);
    } */

    // * so message can exist if reloadConversation came back earlier with mid
    const ignoreExisting: boolean = (update as any).ignoreExisting;
    // * a message is offered to its bot's stream once: by its topic copy handled above, else by itself — a topic copy
    // * replayed once the topic is loaded comes after it. Offered again, it could take another of the bot's streams
    this.checkPendingMessage(message, isHandledByTopicCopy || (isLocalThreadUpdate && ignoreExisting));
    const historyStorage = this.getHistoryStorage(peerId, isLocalThreadUpdate ? threadId : undefined);

    if(!isLocalThreadUpdate) {
      this.updateMessageRepliesIfNeeded(message, true);
      // * before the check below: a history loaded meanwhile may have the message already, and the chat its old background
      this.updateChatBackgroundOnNewMessage(message);
    }

    const isExisting = !!historyStorage.history.findSlice(message.mid);
    this.updateMessageContextForInserting(message);
    if(isExisting) {
      if(!ignoreExisting) {
        return false;
      }
    } else {
      // * catch situation with disconnect. if message's id is lower than we already have (in bottom end slice), will sort it
      const firstSlice = historyStorage.history.first;
      let inserted = false;
      if(firstSlice.isEnd(SliceEnd.Bottom)) {
        let i = 0;
        for(const length = firstSlice.length; i < length; ++i) {
          if(message.mid > firstSlice[i]) {
            break;
          }
        }

        if(i > 0) {
          firstSlice.splice(i, 0, message.mid);
          inserted = true;
        }
      }

      if(!inserted) {
        historyStorage.history.unshift(message.mid);
      }

      if(historyStorage.count !== null) {
        ++historyStorage.count;
      }
    }

    if(!historyStorage.maxId || message.mid > historyStorage.maxId) {
      historyStorage._maxId = message.mid;
    }

    if(this.mergeReplyKeyboard(historyStorage, message)) {
      this.rootScope.dispatchEvent('history_reply_markup', {peerId});
    }

    const fromId = message.fromId;
    if(fromId.isUser() && !message.pFlags.out && message.from_id) {
      if(!(message as Message.message).pFlags.offline) {
        this.appUsersManager.forceUserOnline(fromId, message.date);
      }

      const action: SendMessageAction = {
        _: 'sendMessageCancelAction'
      };

      let update: Update.updateUserTyping | Update.updateChatUserTyping | Update.updateChannelUserTyping;
      if(peerId.isUser()) {
        update = {
          _: 'updateUserTyping',
          action,
          user_id: fromId
        };
      } else if(this.appPeersManager.isChannel(peerId)) {
        update = {
          _: 'updateChannelUserTyping',
          action,
          channel_id: peerId.toChatId(),
          from_id: this.appPeersManager.getOutputPeer(fromId),
          top_msg_id: threadId ? getServerMessageId(threadId) : undefined
        };
      } else {
        update = {
          _: 'updateChatUserTyping',
          action,
          chat_id: peerId.toChatId(),
          from_id: this.appPeersManager.getOutputPeer(fromId)
        };
      }

      this.apiUpdatesManager.processLocalUpdate(update);
    }

    if(!isLocalThreadUpdate) {
      this.updateSlowModeOnNewMessage(message);
      this.updateNoForwardsOnNewMessage(message);
    }

    // commented to render the message if it's been sent faster than history_append came to main thread
    // if(!pendingMessage) {
    if(!isLocalThreadUpdate) {
      this.handleNewMessage(message);
    }
    // }

    const isTopic = isForumTopic(dialog);
    const isSaved = isSavedDialog(dialog);
    if((isLocalThreadUpdate && !isTopic && !isSaved) || !dialog) {
      return;
    }

    const inboxUnread = !message.pFlags.out && message.pFlags.unread;

    {
      // Guard against double-counting: never increment for a message whose mid
      // is already covered by `read_inbox_max_id` (e.g. a stale replay from
      // the after-reload queue, or a duplicated update bypassing pts dedup).
      const readInboxMaxId = (dialog as MTDialog.dialog).read_inbox_max_id;
      const isPastReadCursor = readInboxMaxId !== undefined && message.mid <= readInboxMaxId;
      if(inboxUnread && message.mid > dialog.top_message && !isSaved && !isPastReadCursor) {
        const releaseUnreadCount = this.dialogsStorage.prepareDialogUnreadCountModifying(dialog);

        ++dialog.unread_count;
        if(isMentionUnread(message)) {
          ++dialog.unread_mentions_count;
          this.modifyCachedMentions({peerId, mid: message.mid, add: true, threadId: isTopic ? threadId : undefined});
        }

        releaseUnreadCount();
      }

      if(message.mid >= dialog.top_message) {
        this.setDialogTopMessage(message, dialog);
      }
    }

    if(((!isLocalThreadUpdate && !isForum) || isTopic) && inboxUnread) {
      const notifyPeer = threadKey || peerId;
      const notifyPeerToHandle = this.notificationsToHandle[notifyPeer] ??= {
        fwdCount: 0,
        fromId: NULL_PEER_ID,
        isInitialSync: this.apiUpdatesManager.isInitialSync()
      };

      if(notifyPeerToHandle.fromId !== fromId) {
        notifyPeerToHandle.fromId = fromId;
        notifyPeerToHandle.fwdCount = 0;
      }

      if((message as Message.message).fwd_from) {
        ++notifyPeerToHandle.fwdCount;
      }

      notifyPeerToHandle.topMessage = message;

      this.notificationsHandlePromise ??= ctx.setTimeout(this.handleNotifications, 0);
    }

    const isMonoforumMessage = message.peerId !== this.rootScope.myId && message.saved_peer_id;

    if(isMonoforumMessage) {
      this.monoforumDialogsStorage.checkLastMessageForExistingDialog(message);
    }
  };

  private onUpdateMessageReactions = (update: Update.updateMessageReactions) => {
    const {peer, msg_id, top_msg_id, saved_peer_id} = update;
    let {reactions, local} = update;
    const channelId = (peer as Peer.peerChannel).channel_id;
    const mid = this.appMessagesIdsManager.generateMessageId(msg_id, channelId);
    const threadId = this.appMessagesIdsManager.generateMessageId(top_msg_id, channelId);
    const peerId = this.appPeersManager.getPeerId(peer);
    const monoforumThreadId = this.getMonoforumThreadId(peerId, saved_peer_id);
    const message: MyMessage = this.getMessageByPeer(peerId, mid);

    // TODO: Check if we can avoid refetching the dialog in case we have enough messages to measure the changes ourselves
    if(monoforumThreadId) this.monoforumDialogsStorage.updateDialogIfExists(peerId, monoforumThreadId);

    if(!message) {
      this.fixDialogUnreadMentionsIfNoMessage({peerId, threadId, force: true});
      return;
    }

    // * the server's reactions, with the user's own on their way put over them: shown so, not kept so
    if(!local) {
      const taken = this.appReactionsManager.takeServerReactions(message as Message.message, reactions);
      reactions = taken.reactions;
      local = taken.own;
    }

    // * a channel's posts on screen have their reactions asked for every 10 seconds, and most come back as they
    // * were: each one dispatched had its reactions rendered anew on the main thread for nothing. The server's
    // * answer still saves what a reaction of our own only showed (a local update is not saved)
    if(deepEqual(message.reactions, reactions)) {
      if(!local) this.setDialogToStateIfMessageIsTop(message);
      return;
    }

    const modifyUnreadReactions = (add: boolean) => {
      this.modifyCachedMentionsAndSave({
        peerId,
        mid: message.mid,
        threadId,
        addReaction: add
      });
    };

    const recentReactions = reactions?.recent_reactions;
    const previousReactions = message.reactions;
    const previousRecentReactions = previousReactions?.recent_reactions;
    const wasUnread = !!previousRecentReactions?.some((reaction) => reaction.pFlags.unread);
    // * the last reaction taken off comes without `recent_reactions` at all, while a `min` object leaves them out
    // * whatever they are: it says nothing of the unread ones
    const isUnread = !recentReactions && reactions?.pFlags.min && reactions.results.length ?
      wasUnread :
      !!recentReactions?.some((reaction) => reaction.pFlags.unread);
    // * someone's reaction to our message that has come unread, the newest first: not one read in another session, which
    // * comes back changed too, read (as tdesktop's CheckReactionNotificationSchedule)
    const recentReaction = message.pFlags.out && !wasUnread && recentReactions?.find((reaction) => {
      return reaction.pFlags.unread && this.appPeersManager.getPeerId(reaction.peer_id) !== this.appPeersManager.peerId;
    });
    if(recentReaction) {
      this.getNotifyPeerSettings(peerId).then((notifySettings) => {
        if(/* notifySettings.muted ||  */!notifySettings.peerTypeNotifySettings.show_previews) return;
        this.notifyAboutMessage(message, {
          peerReaction: recentReaction,
          notifySettings
        });
      });
    }

    if(message.pFlags.out && isUnread !== wasUnread) {
      modifyUnreadReactions(isUnread);

      // Forum / botforum: keep the parent forum dialog's aggregate reaction
      // badge in sync when a topic reaction is read (mirrors the mention
      // propagation in onUpdateReadHistory / onUpdateReadMessagesContents).
      if(!isUnread && threadId && (this.appPeersManager.isForum(peerId) || this.appPeersManager.isBotforum(peerId))) {
        const parentDialog = this.getDialogOnly(peerId);
        if(parentDialog && parentDialog.unread_reactions_count > 0) {
          const releaseParent = this.dialogsStorage.prepareDialogUnreadCountModifying(parentDialog);
          parentDialog.unread_reactions_count = Math.max(0, parentDialog.unread_reactions_count - 1);
          releaseParent();
          this.rootScope.dispatchEvent('dialog_unread', {peerId, dialog: parentDialog});
          this.dialogsStorage.setDialogToState(parentDialog);
        }
      }
    }

    const key = message.peerId + '_' + message.mid;
    this.pushBatchUpdate('messages_reactions', this.batchUpdateReactions, key, () => copy(message.reactions));

    this.modifyMessage(message, (message) => {
      message.reactions = reactions;
    }, undefined, local);
  };

  private onUpdateDialogUnreadMark = (update: Update.updateDialogUnreadMark) => {
    // this.log('updateDialogUnreadMark', update);
    if(update.peer._ !== 'dialogPeer') {
      return;
    }

    const peerId = this.appPeersManager.getPeerId(update.peer.peer);
    const monoforumThreadId = this.getMonoforumThreadId(peerId, update.saved_peer_id);

    const dialog = this.getDialogOnly(peerId);

    if(!dialog) {
      this.scheduleHandleNewDialogs(peerId);
    }

    // * a thread of a channel's direct messages keeps its mark itself: the channel's own dialog may not be loaded
    // * while its threads are (opened from the channel, far down the chat list)
    if(monoforumThreadId) {
      this.monoforumDialogsStorage.updateDialogUnreadMark({
        parentPeerId: peerId,
        peerId: monoforumThreadId,
        unread: !!update?.pFlags?.unread
      });
    } else if(dialog) {
      const releaseUnreadCount = this.dialogsStorage.prepareDialogUnreadCountModifying(dialog);

      if(!update.pFlags.unread) {
        delete dialog.pFlags.unread_mark;
      } else {
        dialog.pFlags.unread_mark = true;
      }

      releaseUnreadCount();
      // * refresh chat-folder membership: toggling unread_mark can move the
      // * dialog in/out of exclude_read folders, but the filter index isn't
      // * updated by the counter modify above. Without this, a read dialog
      // * lingers in an "Unread" folder after its unread_mark is cleared
      // * (e.g. from another client) until something else re-processes it.
      this.dialogsStorage.processDialogForFilters(dialog);
      this.dialogsStorage.setDialogToState(dialog);
      this.rootScope.dispatchEvent('dialogs_multiupdate', new Map([[peerId, {dialog}]]));
    }
  };

  /**
   * A dApp's request in the service chat (TON Connect): the wallet hears of a new one, and of one the server marked
   * answered — by an edit, which comes whether or not the chat is loaded
   */
  private dispatchTonConnectRequest(message: MyMessage) {
    const action = message?._ === 'messageService' ? message.action : undefined;
    if(action?._ !== 'messageActionWalletTonConnectRequest' || message.pFlags.out || this.getMessagePeer(message) !== SERVICE_PEER_ID) {
      return;
    }

    this.rootScope.dispatchEvent('wallet_tonconnect_request', {
      sessionId: String(action.session_id),
      msgId: message.id,
      expires: action.expires,
      topic: action.topic,
      accepted: !!action.pFlags.accepted,
      declined: !!action.pFlags.declined
    });
  }

  private onUpdateEditMessage = (update: Update.updateEditMessage | Update.updateEditChannelMessage) => {
    const message = update.message as MyMessage;
    const peerId = this.getMessagePeer(message);
    this.dispatchTonConnectRequest(message);
    // * a call's outgoing invitation edited, loaded or not: it is no longer ringing
    this.appGroupCallsManager.onConferenceInviteMessageEdit(message);
    const channelId = this.appPeersManager.isChannel(peerId) ? peerId.toChatId() : undefined;
    const mid = this.appMessagesIdsManager.generateMessageId(message.id, channelId);
    this.invalidateRichMessage(peerId, mid);
    const storage = this.getHistoryMessagesStorage(peerId);
    if(!storage.has(mid)) {
      this.fixDialogUnreadMentionsIfNoMessage({peerId, threadId: getMessageThreadId(message, {isForum: this.appPeersManager.isForum(peerId), isBotforum: this.appPeersManager.isBotforum(peerId)}), force: true});
      // this.fixDialogUnreadMentionsIfNoMessage(peerId);
      return;
    }

    // console.trace(dT(), 'edit message', message)

    // the real message changed under an ephemeral stand-in: the backup no longer describes it,
    // so drop the anchor and let the edit through (desktop reverts in `applyEdition` for the
    // same reason)
    this.forgetAnchoredEphemeralsAtMids(peerId, [mid]);

    const oldMessage: Message = this.getMessageFromStorage(storage, mid);
    const richMessageChanged = this.releaseEditedMessageRichMedia(oldMessage, message);
    const newMessage = this.modifyMessage(oldMessage, () => {
      this.saveMessages([message], {storage});
      const newMessage: Message = this.getMessageFromStorage(storage, mid);
      // if(newMessage?._ === 'message' && oldMessage?._ === 'message' && oldMessage.uploadingFileName) {
      //   newMessage.uploadingFileName = [...oldMessage.uploadingFileName];
      // }

      return newMessage;
    }, false, true);

    // * a channel's ids are its own: another channel's post of the same number has the same mid
    const pendingEdit = this.pendingEditingMessages.get(makeFullMid(peerId, mid));
    if(pendingEdit && !pendingEdit.canceled) {
      const {mediaTempId} = pendingEdit;
      if(message._ === 'message') {
        if(message.media?._ === 'messageMediaPhoto' && message.media.photo?._ === 'photo') {
          this.updatePhoto(message.media.photo, '' + mediaTempId);
        } else if(message.media?._ === 'messageMediaDocument' && message.media.document?._ === 'document') {
          this.updateDocument(message.media.document, mediaTempId);
        }
      }
    }

    this.handleEditedMessage(oldMessage, newMessage, storage, richMessageChanged);

    const dialog = this.getDialogOnly(peerId);

    // if sender erased mention
    /* if(dialog.unread_mentions_count && (oldMessage as Message.message)?.pFlags?.mentioned && !message.pFlags.mentioned) {
      --dialog.unread_mentions_count;
      this.modifyCachedMentions(peerId, mid, false);
    } */

    const isTopMessage = dialog?.top_message === mid;
    if((message as Message.messageService).clear_history) {
      if(isTopMessage) {
        this.rootScope.dispatchEvent('dialog_flush', {peerId, dialog});
      }

      return;
    }

    let dispatchEditEvent = true;
    if(oldMessage && !deepEqual(oldMessage.reactions, (newMessage as Message.message | Message.messageService).reactions)) {
      // * no sense in dispatching message_edit if only reactions have changed - along with an edit date hidden from
      // * view, which moves with them. A rich message that came in part is drawn anew all the same: the rest of it,
      // * fetched apart, may have changed without the part
      dispatchEditEvent = !!(newMessage as Message.message).rich_message?.pFlags.part || !deepEqual<any>(
        oldMessage,
        newMessage,
        (newMessage as Message.message).pFlags?.edit_hide ? ['reactions', 'edit_date'] : ['reactions']
      );

      const newReactions = (newMessage as Message.message | Message.messageService).reactions;
      (newMessage as Message.message | Message.messageService).reactions = oldMessage.reactions;
      this.apiUpdatesManager.processLocalUpdate({
        _: 'updateMessageReactions',
        peer: this.appPeersManager.getOutputPeer(peerId),
        msg_id: message.id,
        reactions: newReactions
      });
    }

    dispatchEditEvent && this.rootScope.dispatchEvent('message_edit', {
      storageKey: storage.key,
      peerId,
      mid,
      message
    });

    if(isTopMessage) {
      this.dialogsStorage.setDialogToState(dialog);
    }

    const map: BroadcastEvents['dialogs_multiupdate'] = new Map();
    const getUpdateCache = () => {
      let cache = map.get(peerId);
      if(!cache) {
        map.set(peerId, cache = {});
      }

      return cache;
    };

    if((isTopMessage || (message as Message.message).grouped_id) && dialog) {
      getUpdateCache().dialog = dialog;
    }

    const threadKey = this.getThreadKey(message);
    if(threadKey) {
      const threadOrSavedId = +threadKey.split('_')[1];
      const dialog = this.dialogsStorage.getAnyDialog(peerId, threadOrSavedId);
      if(dialog) {
        (getUpdateCache()[isSavedDialog(dialog) ? 'saved' : 'topics'] ??= new Map()).set(threadOrSavedId, dialog);
      }
    }

    if(map.size) {
      this.rootScope.dispatchEvent('dialogs_multiupdate', map);
    }

    if(message.saved_peer_id && peerId !== this.rootScope.myId) {
      const monoforumThreadId = this.getMonoforumThreadId(peerId, message.saved_peer_id);
      const monoforumDialog = this.monoforumDialogsStorage.getDialogByParent(peerId, monoforumThreadId);

      if(monoforumDialog?.top_message === mid)
        this.rootScope.dispatchEvent('monoforum_dialogs_update', {dialogs: [monoforumDialog]})
    }
  };

  private onUpdateReadHistory = (update: Update.updateReadChannelDiscussionInbox | Update.updateReadChannelDiscussionOutbox
    | Update.updateReadHistoryInbox | Update.updateReadHistoryOutbox
    | Update.updateReadChannelInbox | Update.updateReadChannelOutbox
    | Update.updateReadMonoForumInbox | Update.updateReadMonoForumOutbox) => {
    const channelId = (update as Update.updateReadChannelInbox).channel_id;
    const maxId = this.appMessagesIdsManager.generateMessageId((update as Update.updateReadChannelInbox).max_id || (update as Update.updateReadChannelDiscussionInbox).read_max_id, channelId);
    const threadId = this.appMessagesIdsManager.generateMessageId((update as Update.updateReadChannelDiscussionInbox).top_msg_id, channelId);
    const peerId = channelId ? channelId.toPeerId(true) : this.appPeersManager.getPeerId((update as Update.updateReadHistoryInbox).peer);
    const monoforumThreadId = this.getMonoforumThreadId(peerId, (update as Update.updateReadMonoForumInbox).saved_peer_id);

    const isOut = update._ === 'updateReadHistoryOutbox' ||
      update._ === 'updateReadChannelOutbox' ||
      update._ === 'updateReadChannelDiscussionOutbox' ||
      update._ === 'updateReadMonoForumOutbox' ? true : undefined;

    const isForum = channelId ? this.appChatsManager.isForum(channelId) : false;
    const isBotforum = this.appPeersManager.isBotforum(peerId);
    const isMonoforum = channelId ? this.appChatsManager.isMonoforum(channelId) : false;
    const storage = this.getHistoryMessagesStorage(peerId);
    const history = getObjectKeysAndSort(storage, 'desc');
    const foundDialog = threadId && (isForum || isBotforum) ?
      this.dialogsStorage.getForumTopic(peerId, threadId) :
      this.getDialogOnly(peerId);
    const stillUnreadCount = (update as Update.updateReadChannelInbox).still_unread_count;
    let newUnreadCount = 0;
    let newUnreadMentionsCount = 0;
    let foundAffected = false;

    // this.log.warn(dT(), 'read', peerId, isOut ? 'out' : 'in', maxId)

    const historyStorage = this.getHistoryStorage(peerId, threadId || monoforumThreadId);

    // * a read is never undone: an update that reads less than the chat is read already - the echo of an earlier read
    // * of this tab overtaken by a later one, another client's read that comes late - takes the unread flag off what it
    // * reads and leaves the cursors and the counters, its still_unread_count being as old as it is: rolled back, the
    // * later read waiting to be sent would look sent (tdesktop: History::applyInboxReadUpdate). A thread's own cursor
    // * is its storage's (and its topic's), not the chat's; the cursors of a group that is no forum are moved by a read
    // * of one of its threads too (a post's comments), so a read of the group itself below them is not known to be stale
    const ownDialog = (!threadId && !monoforumThreadId) || (foundDialog && isForumTopic(foundDialog)) ? foundDialog : undefined;
    const isMovedByThreads = !threadId && !monoforumThreadId && !!channelId && !isForum &&
      !this.appPeersManager.isBroadcast(peerId);
    const isStale = !isMovedByThreads && maxId < Math.max(
      (isOut ? historyStorage.readOutboxMaxId : historyStorage.readMaxId) || 0,
      (isOut ? ownDialog?.read_outbox_max_id : ownDialog?.read_inbox_max_id) || 0
    );

    if(peerId.isUser() && isOut) {
      this.appUsersManager.forceUserOnline(peerId.toUserId());
    }

    if(threadId) {
      const repliesKey = this.threadsToReplies[peerId + '_' + threadId];
      if(repliesKey) {
        const [peerId, mid] = repliesKey.split('_');
        this.updateMessage(peerId.toPeerId(), +mid, 'replies_updated');
      }
    }

    const releaseUnreadCount = foundDialog && this.dialogsStorage.prepareDialogUnreadCountModifying(foundDialog);
    const readMaxId = this.getReadMaxIdIfUnread(peerId, threadId || monoforumThreadId);
    const monoforumDialogsTouched: Record<PeerId, MonoforumDialog> = {};
    // Forum: aggregate mention reads from a topic up to the parent forum dialog
    const isTopicRead = !!threadId && (isForum || isBotforum) && foundDialog && isForumTopic(foundDialog);
    let parentMentionDecrement = 0;

    for(let i = 0, length = history.length; i < length; i++) {
      const mid = history[i];
      if(mid > maxId) {
        continue;
      }

      const message: MyMessage = storage.get(mid);

      if(message.pFlags.out !== isOut) {
        continue;
      }

      const messageThreadId = getMessageThreadId(message, {isForum, isBotforum});

      if(threadId && messageThreadId !== threadId ||
        monoforumThreadId && messageThreadId !== monoforumThreadId) {
        continue;
      }

      const isUnread = message.pFlags.unread || (readMaxId && readMaxId < mid);

      if(!isUnread) {
        break;
      }

      // this.log.warn('read', messageId, isUnread, message)
      this.modifyMessage(message, (message) => {
        delete message.pFlags.unread;
      }, storage, true);
      foundAffected ||= true;

      if(!message.pFlags.out && foundDialog && !isStale) {
        if(stillUnreadCount === undefined) {
          newUnreadCount = --foundDialog.unread_count;
        }

        if(isMentionUnread(message)) {
          newUnreadMentionsCount = --foundDialog.unread_mentions_count;
          this.modifyCachedMentions({peerId, mid: message.mid, add: false});
          if(isTopicRead) ++parentMentionDecrement;
        }
      }

      if(isMonoforum && !isStale) {
        const monoforumDialog = this.monoforumDialogsStorage.getDialogByParent(peerId, messageThreadId);
        if(!message.pFlags.out && monoforumDialog) {
          monoforumDialogsTouched[monoforumDialog.peerId] = monoforumDialog;
          increment(monoforumDialog, 'unread_count', -1);
          if(isMentionUnread(message)) {
            increment(monoforumDialog, 'unread_reactions_count', -1);
          }
        }
      }

      this.rootScope.dispatchEvent('notification_cancel', `msg_${this.getAccountNumber()}_${peerId}_${mid}`);
    }

    // * the loop above can only reach messages that are in memory, which is not the case for a read
    // * that arrives from another client for a peer whose history hasn't been loaded yet.
    // * Only a whole-peer read can be applied as a range — a thread one shares the message id space
    // * with the rest of the peer, so it would cancel notifications of threads nobody has read
    if(!isOut && !threadId && !monoforumThreadId) {
      this.rootScope.dispatchEvent('notification_cancel_up_to', {
        accountNumber: this.getAccountNumber(),
        peerId,
        maxId
      });
    }

    if(!isStale) {
      if(isOut) historyStorage.readOutboxMaxId = maxId;
      else historyStorage.readMaxId = maxId;
    }

    if(foundDialog) {
      if(!isStale) {
        if(isOut) foundDialog.read_outbox_max_id = maxId;
        else foundDialog.read_inbox_max_id = maxId;
      }

      if(!isOut && !isStale) {
        let setCount: number;
        if(stillUnreadCount !== undefined) {
          setCount = stillUnreadCount;
        } else if(
          newUnreadCount < 0 ||
          maxId >= foundDialog.top_message ||
          !readMaxId
        ) {
          setCount = 0;
        } else if(newUnreadCount && foundDialog.top_message > maxId) {
          setCount = newUnreadCount;
        }

        if(setCount !== undefined) {
          foundDialog.unread_count = setCount;
        }

        if(newUnreadMentionsCount < 0 || !foundDialog.unread_count) {
          foundDialog.unread_mentions_count = 0;
        }
      }

      releaseUnreadCount?.();

      this.dialogsStorage.processDialogForFilters(foundDialog);

      this.rootScope.dispatchEvent('dialog_unread', {peerId, dialog: foundDialog});
      this.dialogsStorage.setDialogToState(foundDialog);

      if(!foundAffected && !isStale && stillUnreadCount === undefined && !isOut && foundDialog.unread_count) {
        if(isForumTopic(foundDialog)) {
          this.dialogsStorage.getForumTopicById(peerId, threadId);
        } else  {
          this.reloadConversation(peerId);
        }
      }
    }

    if(foundAffected) {
      this.rootScope.dispatchEvent('messages_read');
    }

    // Forum: propagate the topic's mention reads to the parent forum dialog so
    // its mention badge stays in sync. Without this the parent shows a stale
    // count even after every mention in the topic was read.
    if(parentMentionDecrement > 0) {
      const parentDialog = this.getDialogOnly(peerId);
      if(parentDialog) {
        const releaseParent = this.dialogsStorage.prepareDialogUnreadCountModifying(parentDialog);
        parentDialog.unread_mentions_count = Math.max(0, parentDialog.unread_mentions_count - parentMentionDecrement);
        releaseParent();
        this.rootScope.dispatchEvent('dialog_unread', {peerId, dialog: parentDialog});
        this.dialogsStorage.setDialogToState(parentDialog);
      }
    }

    if(!threadId && channelId) {
      const threadKeyPart = peerId + '_';
      for(const threadKey in this.threadsToReplies) {
        if(threadKey.indexOf(threadKeyPart) === 0) {
          const [peerId, mid] = this.threadsToReplies[threadKey].split('_');
          this.rootScope.dispatchEvent('replies_updated', this.getMessageByPeer(peerId.toPeerId(), +mid) as Message.message);
        }
      }
    }

    const monoforumDialogs = Object.values(monoforumDialogsTouched);
    if(monoforumDialogs.length) {
      this.rootScope.dispatchEvent('monoforum_dialogs_update', {dialogs: monoforumDialogs});
    }
  };

  private onUpdateReadMessagesContents = (update: Update.updateChannelReadMessagesContents | Update.updateReadMessagesContents) => {
    const channelId = (update as Update.updateChannelReadMessagesContents).channel_id;
    const topMsgId = (update as Update.updateChannelReadMessagesContents).top_msg_id;
    const threadId = topMsgId ? this.appMessagesIdsManager.generateMessageId(topMsgId, channelId) : undefined;
    const mids = (update as Update.updateReadMessagesContents).messages.map((id) => this.appMessagesIdsManager.generateMessageId(id, channelId));
    const peerId = channelId ? channelId.toPeerId(true) : this.findPeerIdByMids(mids);
    const isForum = this.appPeersManager.isForum(peerId);
    const isBotforum = this.appPeersManager.isBotforum(peerId);
    for(let i = 0, length = mids.length; i < length; ++i) {
      const mid = mids[i];
      let message: MyMessage = this.getMessageByPeer(peerId, mid);
      if(message) {
        if(message.pFlags.media_unread) {
          // Capture the mention-unread state BEFORE clearing media_unread.
          // `isMentionUnread` requires `pFlags.media_unread`; if we evaluated
          // it after the delete it would always be false and the dialog's
          // `unread_mentions_count` would never decrement. (issue #380)
          const wasMentionUnread = !message.pFlags.out && isMentionUnread(message);

          message = this.modifyMessage(message, (message) => {
            delete message.pFlags.media_unread;
          });

          if(wasMentionUnread) {
            // * a read made here (readMessages) names no topic: the mention comes off the message's own, or the topic's
            // * count would stay up while the parent's came down
            const mentionThreadId = threadId ?? (isForum || isBotforum ?
              getMessageThreadId(message as Message.message, {isForum, isBotforum}) :
              undefined);
            this.modifyCachedMentionsAndSave({peerId, mid, threadId: mentionThreadId, addMention: false});

            // Forum / botforum: also bring down the parent forum dialog's
            // aggregate mention badge (mirrors the Bug-4 propagation in
            // onUpdateReadHistory).
            if(mentionThreadId && (isForum || isBotforum)) {
              // * the forum viewed as messages jumps through the mentions of every topic
              this.modifyCachedMentions({peerId, mid, add: false});
              const parentDialog = this.getDialogOnly(peerId);
              if(parentDialog && parentDialog.unread_mentions_count > 0) {
                const releaseParent = this.dialogsStorage.prepareDialogUnreadCountModifying(parentDialog);
                parentDialog.unread_mentions_count = Math.max(0, parentDialog.unread_mentions_count - 1);
                releaseParent();
                this.rootScope.dispatchEvent('dialog_unread', {peerId, dialog: parentDialog});
                this.dialogsStorage.setDialogToState(parentDialog);
              }
            }
          }
        }

        if(((message as Message.message).media as MessageMedia.messageMediaPhoto)?.ttl_seconds) {
          message = this.modifyMessage(message, (message) => {
            delete ((message as Message.message).media as MessageMedia.messageMediaPhoto).photo;
            delete ((message as Message.message).media as MessageMedia.messageMediaDocument).document;
          });

          this.rootScope.dispatchEvent('message_edit', {
            message,
            storageKey: this.getHistoryMessagesStorage(message.peerId).key,
            peerId,
            mid: message.mid
          });
        }

        if(getUnreadReactions(message)) {
          // * while the user's own are on their way, only shown so: the server's word kept apart is read too
          const {reactions: newReactions, local} = this.appReactionsManager.readReactions(message);

          // Forum / botforum: scope the re-dispatched reaction update to its
          // topic. Without top_msg_id it lands on the parent forum dialog
          // (threadId undefined) and the TOPIC's unread_reactions_count never
          // decrements — the reaction badge stays stuck. Derive the topic from
          // the message so this works for both the local readMessages path (no
          // top_msg_id on the update) and server-sent updates.
          const reactionThreadId = threadId ?? ((isForum || isBotforum) ?
            getMessageThreadId(message as Message.message, {isForum, isBotforum}) :
            undefined);
          this.apiUpdatesManager.processLocalUpdate({
            _: 'updateMessageReactions',
            peer: this.appPeersManager.getOutputPeer(peerId),
            msg_id: message.id,
            top_msg_id: reactionThreadId ? getServerMessageId(reactionThreadId) : undefined,
            reactions: newReactions,
            local
          });
        }
      } else {
        this.fixDialogUnreadMentionsIfNoMessage({peerId, threadId});
        this.fixDialogUnreadMentionsIfNoMessage({peerId, threadId, isReaction: true});
        this.fixDialogUnreadMentionsIfNoMessage({peerId, threadId, isPollVote: true});
      }
    }

    this.rootScope.dispatchEvent('messages_media_read', {peerId, mids});
  };

  private isChannelServerMidAtOrBefore(mid: number, maxMid: number) {
    return Number.isInteger(mid) &&
      !this.isEphemeralMessageId(mid) &&
      !isLegacyMessageId(mid) &&
      getServerMessageId(mid) > 0 &&
      mid <= maxMid;
  }

  private getSlicedArrayValues<T extends number | string>(slicedArray?: SlicedArray<T>) {
    return slicedArray?.slices?.flatMap((slice) => [...slice]) || [];
  }

  private deleteHistoryStorageMidsAtOrBefore(historyStorage: HistoryStorage, maxMid: number) {
    const deleted = new Set<number>();
    for(const mid of this.getSlicedArrayValues(historyStorage?.history)) {
      if(this.isChannelServerMidAtOrBefore(mid, maxMid) && historyStorage.history.delete(mid)) {
        deleted.add(mid);
      }
    }

    if(this.isChannelServerMidAtOrBefore(historyStorage?._maxId, maxMid)) {
      historyStorage._maxId = undefined;
    }
    if(this.isChannelServerMidAtOrBefore(historyStorage?.maxOutId, maxMid)) {
      historyStorage.maxOutId = undefined;
    }
    if(this.isChannelServerMidAtOrBefore(historyStorage?.channelJoinedMid, maxMid)) {
      historyStorage.channelJoinedMid = undefined;
    }
    if(this.isChannelServerMidAtOrBefore((historyStorage?.replyMarkup as any)?.mid, maxMid)) {
      historyStorage.replyMarkup = undefined;
    }

    return deleted;
  }

  private deleteGlobalSearchMidsAtOrBefore(peerId: PeerId, maxMid: number) {
    const deleted = new Set<number>();
    this.iterateHistoryStorages(this.searchesStorage as any, (historyStorage) => {
      const searchHistory = historyStorage.searchHistory;
      if(!searchHistory) return;

      for(const key of this.getSlicedArrayValues(searchHistory)) {
        const separator = key.lastIndexOf('_');
        const entryPeerId = +key.slice(0, separator) as PeerId;
        const mid = +key.slice(separator + 1);
        if(
          entryPeerId === peerId &&
          this.isChannelServerMidAtOrBefore(mid, maxMid) &&
          searchHistory.delete(key)
        ) {
          deleted.add(mid);
        }
      }
    });
    return deleted;
  }

  /**
   * A thread rooted above the cutoff that lost nothing to it keeps its count: every reply is newer than its root, so
   * the count the server gave still holds. Making it unknown left an open thread saying "0 Comments" and one entered
   * again loading forever. A monoforum's threads are keyed by peers, not by roots
   */
  private markChannelCutoffHistoryCountsUnknown(peerId: PeerId, availableMinId: number, reachedThreads: Set<HistoryStorage>) {
    this.invalidateHistoryStorageFetchState(this.historiesStorage?.[peerId]);
    for(const threadId in this.threadsStorage?.[peerId]) {
      const historyStorage = this.threadsStorage[peerId][+threadId];
      if(
        !reachedThreads.has(historyStorage) &&
        !this.isChannelServerMidAtOrBefore(+threadId, availableMinId) &&
        !this.appPeersManager.isMonoforum(peerId)
      ) {
        continue;
      }

      this.invalidateHistoryStorageFetchState(historyStorage);
    }
    this.iterateHistoryStorages(this.searchesStorage?.[peerId] as any, (historyStorage) => {
      this.invalidateHistoryStorageFetchState(historyStorage);
    });
    this.iterateHistoryStorages(this.searchesStorage as any, (historyStorage) => {
      if(historyStorage.searchHistory) this.invalidateHistoryStorageFetchState(historyStorage);
    });
  }

  private invalidateHistoryStorageFetchState(historyStorage?: HistoryStorage) {
    if(!historyStorage) return;
    historyStorage.count = null;
    historyStorage.wasFetched = false;
    historyStorage.nextRate = undefined;
  }

  private invalidateRichMessagesAtOrBefore(peerId: PeerId, maxMid: number) {
    const mids = new Set<number>();
    const cached = new Map<number, Promise<RichMessage | undefined>>();
    const keyPrefix = `${peerId}_`;
    for(const map of [this.richMessages, this.richMessageRefreshes]) {
      for(const key of map.keys()) {
        if(!key.startsWith(keyPrefix)) continue;
        const mid = +key.slice(keyPrefix.length);
        if(this.isChannelServerMidAtOrBefore(mid, maxMid)) {
          mids.add(mid);
          if(map === this.richMessages) cached.set(mid, map.get(key));
        }
      }
    }
    mids.forEach((mid) => {
      this.invalidateRichMessage(peerId, mid);
      cached.get(mid)?.then((richMessage) => {
        this.releaseRichMessage(
          richMessage,
          this.getRichMessageReferenceContext(peerId, mid)
        );
      }, noop);
    });
    return mids;
  }

  private reopenHistoryStorageAfterChannelCutoffLowered(historyStorage?: HistoryStorage) {
    if(!historyStorage) return;

    for(const slicedArray of [historyStorage.history, historyStorage.searchHistory]) {
      slicedArray?.slices.forEach((slice) => slice.unsetEnd(SliceEnd.Top));
    }
    this.invalidateHistoryStorageFetchState(historyStorage);
  }

  private resetSlicedArrayAfterChannelCutoffChanged(slicedArray: SlicedArray<any>) {
    const first = slicedArray.first;
    for(const slice of slicedArray.slices.slice(1)) {
      slicedArray.deleteSlice(slice);
    }
    first.splice(0, first.length);
  }

  private resetSearchHistoryAfterChannelCutoffLowered(historyStorage: HistoryStorage) {
    const searchHistory = historyStorage.searchHistory;
    if(!searchHistory) return;

    this.resetSlicedArrayAfterChannelCutoffChanged(searchHistory);
    this.invalidateHistoryStorageFetchState(historyStorage);
  }

  private resetUnreadMentionsAfterChannelCutoffChanged(peerId: PeerId) {
    const prefix = `${peerId}`;
    for(const key in this.unreadMentions) {
      if(key !== prefix && !key.startsWith(prefix + '_')) continue;
      this.resetSlicedArrayAfterChannelCutoffChanged(this.unreadMentions[key]);
    }
  }

  private clearChannelCutoffMissingMessages(peerId: PeerId, maxMid: number) {
    const prefix = `${peerId}_`;
    for(const key of this.missingMessages) {
      if(!key.startsWith(prefix)) continue;
      const mid = +key.slice(prefix.length);
      if(this.isChannelServerMidAtOrBefore(mid, maxMid)) this.missingMessages.delete(key);
    }
  }

  private reopenChannelRepliesAfterCutoffLowered(peerId: PeerId, minMid: number, previousMinMid: number) {
    const seen = new Set<MyMessage>();
    for(const storage of Object.values(this.messagesStorageByPeerId)) {
      for(const message of storage.values()) {
        if(seen.has(message)) continue;
        seen.add(message);

        const replyTo = message.reply_to;
        if(replyTo?._ !== 'messageReplyHeader' || !replyTo.reply_to_msg_deleted) continue;
        const replyToPeerId = this.getReplyToPeerId(replyTo, message.peerId);
        const replyToMid = message.reply_to_mid;
        if(
          replyToPeerId !== peerId ||
          replyToMid <= minMid ||
          !this.isChannelServerMidAtOrBefore(replyToMid, previousMinMid) ||
          this.deletedMessages.has(`${replyToPeerId}_${replyToMid}`)
        ) {
          continue;
        }

        delete replyTo.reply_to_msg_deleted;
        this.dispatchMessageEditEvent(message, storage.key);
      }
    }
  }

  private reopenChannelCachesAfterCutoffLowered(peerId: PeerId, minMid: number, previousMinMid: number) {
    this.reopenHistoryStorageAfterChannelCutoffLowered(this.historiesStorage?.[peerId]);
    this.iterateHistoryStorages(this.threadsStorage?.[peerId], (historyStorage) => {
      this.reopenHistoryStorageAfterChannelCutoffLowered(historyStorage);
    });
    this.iterateHistoryStorages(this.searchesStorage?.[peerId] as any, (historyStorage) => {
      this.reopenHistoryStorageAfterChannelCutoffLowered(historyStorage);
    });
    this.iterateHistoryStorages(this.searchesStorage as any, (historyStorage) => {
      this.resetSearchHistoryAfterChannelCutoffLowered(historyStorage);
    });
    this.flushPinnedMessagesCache(peerId);
    this.reopenChannelRepliesAfterCutoffLowered(peerId, minMid, previousMinMid);

    this.reloadConversation(peerId, true);
    const cache = this.dialogsStorage.getForumTopicsCacheIfExists(peerId);
    if(cache) {
      for(const [threadId, topic] of cache.topics) {
        if(!this.isChannelServerMidAtOrBefore(topic.top_message, previousMinMid)) continue;
        this.dialogsStorage.getForumTopicById(peerId, threadId).catch(noop);
      }
    }
    for(const [monoforumPeerId, dialog] of this.monoforumDialogsStorage.getDialogsByParentIfExists(peerId) || []) {
      if(!this.isChannelServerMidAtOrBefore(dialog.top_message, previousMinMid)) continue;
      this.monoforumDialogsStorage.updateDialogsByPeerId({parentPeerId: peerId, ids: [monoforumPeerId]});
    }
  }

  private getChannelCutoffDialogTops(peerId: PeerId) {
    const tops: Array<{mid: number, threadId?: number, monoforumPeerId?: PeerId}> = [];
    const dialog = this.getDialogOnly(peerId);
    if(dialog) tops.push({mid: dialog.top_message});

    const cache = this.dialogsStorage.getForumTopicsCacheIfExists(peerId);
    if(cache) {
      const topics = new Map([...cache.topics, ...cache.temporaryTopics]);
      for(const [threadId, topic] of topics) {
        tops.push({mid: topic.top_message, threadId});
      }
    }

    const monoforumDialogs = this.monoforumDialogsStorage.getDialogsByParentIfExists(peerId);
    for(const [monoforumPeerId, dialog] of monoforumDialogs || []) {
      tops.push({mid: dialog.top_message, monoforumPeerId});
    }

    return tops;
  }

  private reconcileChannelCutoffDialogTops(
    peerId: PeerId,
    deletedMids: Set<number>,
    alreadyReconciledMids: Set<number>,
    tops: ReturnType<AppMessagesManager['getChannelCutoffDialogTops']>
  ) {
    const needsReconcile = (mid: number) => (
      deletedMids.has(mid) && !alreadyReconciledMids.has(mid)
    );

    for(const {mid, threadId, monoforumPeerId} of tops) {
      if(!needsReconcile(mid)) continue;
      if(monoforumPeerId !== undefined) {
        this.monoforumDialogsStorage.updateDialogsByPeerId({parentPeerId: peerId, ids: [monoforumPeerId]});
      } else if(threadId === undefined) this.reloadConversation(peerId, true);
      else this.dialogsStorage.getForumTopicById(peerId, threadId).catch(noop);
    }
  }

  private onUpdateChannelAvailableMessages = (update: Update.updateChannelAvailableMessages) => {
    this.bumpChannelAvailableMinIdRequestGeneration(update.channel_id.toPeerId(true));
    this.applyChannelAvailableMinId(update.channel_id, update.available_min_id);
  };

  public applyChannelAvailableMinId(channelId: ChatId, minId: number, authoritative = false) {
    const peerId = channelId.toPeerId(true);
    if(authoritative) this.bumpChannelAvailableMinIdRequestGeneration(peerId);
    const receivedMinId = minId > 0 ?
      this.appMessagesIdsManager.generateMessageId(minId, channelId) :
      0;
    const previousMinId = this.channelAvailableMinIds.get(peerId) || 0;
    const availableMinId = authoritative ? receivedMinId : Math.max(previousMinId, receivedMinId);
    const cutoffChanged = availableMinId !== previousMinId;
    if(cutoffChanged) {
      if(availableMinId) this.channelAvailableMinIds.set(peerId, availableMinId);
      else this.channelAvailableMinIds.delete(peerId);
      this.bumpChannelAvailableMinIdGeneration(peerId);
    }

    const fullChat = this.appProfileManager?.getCachedFullChat(channelId);
    let fullChatChanged = false;
    if(!authoritative && fullChat?._ === 'channelFull') {
      const rawAvailableMinId = getServerMessageId(availableMinId);
      if(rawAvailableMinId) {
        if(fullChat.available_min_id !== rawAvailableMinId) {
          fullChat.available_min_id = rawAvailableMinId;
          fullChatChanged = true;
        }
      } else if(fullChat.available_min_id !== undefined) {
        delete fullChat.available_min_id;
        fullChatChanged = true;
      }
      if(
        availableMinId &&
        this.isChannelServerMidAtOrBefore(fullChat.pinned_msg_id, availableMinId)
      ) {
        delete fullChat.pinned_msg_id;
        fullChatChanged = true;
      }
    }
    if(!cutoffChanged) {
      if(fullChatChanged) this.rootScope.dispatchEvent('chat_full_update', channelId);
      return;
    }

    this.clearSearchCountersCache(peerId);
    this.resetUnreadMentionsAfterChannelCutoffChanged(peerId);

    if(availableMinId < previousMinId) {
      this.reopenChannelCachesAfterCutoffLowered(peerId, availableMinId, previousMinId);
      if(fullChatChanged) this.rootScope.dispatchEvent('chat_full_update', channelId);
      return;
    }

    this.clearChannelCutoffMissingMessages(peerId, availableMinId);

    const loadedMids = [...(this.messagesStorageByPeerId[peerId]?.keys() || [])]
    .filter((mid) => this.isChannelServerMidAtOrBefore(mid, availableMinId));
    const deleteUpdate: Update.updateDeleteChannelMessages = {
      _: 'updateDeleteChannelMessages',
      // Every other producer of this field passes raw server ids and the handler generates mids
      // from them. These are already generated — which is only safe because generateMessageId
      // strips the offset before re-adding it, so running it twice is a no-op.
      messages: loadedMids,
      channel_id: channelId,
      pts: undefined,
      pts_count: undefined
    };
    const alreadyReconciledMids = this.onUpdateDeleteMessages(
      deleteUpdate,
      {dispatchHistoryDelete: false, markAsDeleted: false, clearSearchCounters: false}
    );
    const deletedMids = new Set(alreadyReconciledMids);

    const addDeleted = (mids: Iterable<number>) => {
      for(const mid of mids) deletedMids.add(mid);
    };
    addDeleted(this.deleteHistoryStorageMidsAtOrBefore(this.historiesStorage?.[peerId], availableMinId));
    const reachedThreads = new Set<HistoryStorage>();
    this.iterateHistoryStorages(this.threadsStorage?.[peerId], (historyStorage) => {
      const deleted = this.deleteHistoryStorageMidsAtOrBefore(historyStorage, availableMinId);
      if(deleted.size) reachedThreads.add(historyStorage);
      addDeleted(deleted);
    });
    this.iterateHistoryStorages(this.searchesStorage?.[peerId] as any, (historyStorage) => {
      addDeleted(this.deleteHistoryStorageMidsAtOrBefore(historyStorage, availableMinId));
    });
    addDeleted(this.deleteGlobalSearchMidsAtOrBefore(peerId, availableMinId));
    this.markChannelCutoffHistoryCountsUnknown(peerId, availableMinId, reachedThreads);
    addDeleted(this.invalidateRichMessagesAtOrBefore(peerId, availableMinId));
    addDeleted(this.appTranslationsManager.resetPeerTranslationsByChannelCutoff(peerId));
    this.appWidgetsManager.deleteWidgetStorageByChannelCutoff(peerId, availableMinId);

    const pendingSingles = this.needSingleMessages.get(peerId);
    const singleMessageMaps = [
      pendingSingles,
      ...(this.inFlightSingleMessages.get(peerId) || [])
    ].filter(Boolean);
    for(const singleMessages of singleMessageMaps) {
      for(const [mid, promise] of singleMessages) {
        if(!this.isChannelServerMidAtOrBefore(mid, availableMinId)) continue;
        singleMessages.delete(mid);
        promise.resolve(this.generateEmptyMessage(mid));
        deletedMids.add(mid);
      }
    }
    if(pendingSingles && !pendingSingles.size) this.needSingleMessages.delete(peerId);

    for(const key in this.pinnedMessages || {}) {
      if(+key !== peerId && !key.startsWith(peerId + '_')) continue;
      const maxId = this.pinnedMessages[key].maxId;
      if(this.isChannelServerMidAtOrBefore(maxId, availableMinId)) deletedMids.add(maxId);
    }
    this.flushPinnedMessagesCache(peerId);

    const dialogTops = this.getChannelCutoffDialogTops(peerId);
    for(const {mid} of dialogTops) {
      if(this.isMessageIdUnavailableByChannelCutoff(peerId, mid)) deletedMids.add(mid);
    }

    if(deletedMids.size) {
      this.reconcileChannelCutoffDialogTops(peerId, deletedMids, alreadyReconciledMids, dialogTops);
      this.rootScope.dispatchEvent('history_delete', {peerId, msgs: deletedMids});
    }
    if(fullChatChanged) this.rootScope.dispatchEvent('chat_full_update', channelId);
  }

  private onUpdateDeleteMessages = (
    update: Update.updateDeleteMessages | Update.updateDeleteChannelMessages,
    options: {
      dispatchHistoryDelete?: boolean,
      markAsDeleted?: boolean,
      clearSearchCounters?: boolean,
      deleteWidgetStorage?: boolean
    } = {}
  ) => {
    const channelId = (update as Update.updateDeleteChannelMessages).channel_id;
    let mids = (update as any as Update.updateDeleteChannelMessages).messages.map((id) => this.appMessagesIdsManager.generateMessageId(id, channelId));
    const peerId: PeerId = channelId ? channelId.toPeerId(true) : (update as LocalUpdateDeleteMessages).peerId ?? this.findPeerIdByMids(mids);

    // a widget's storage goes with its message, loaded or not, once for the batch: private chats' and basic groups'
    // server ids are the account's, so a batch may name messages of several chats (a temporary id is only its chat's)
    if(options.deleteWidgetStorage !== false) {
      if(channelId) {
        this.appWidgetsManager.deleteWidgetStorage(peerId, mids);
      } else {
        this.appWidgetsManager.deleteWidgetStorageByLegacyMids(mids, peerId);
      }
    }

    // * a call's outgoing invitation deleted, loaded or not: the invitation goes with it
    if(!channelId) {
      this.appGroupCallsManager.onMessagesDeleted(mids);
    }

    if(!peerId) {
      return new Set<number>();
    }

    // * and the rest of a batch found by its messages (the call log cleared) goes to each chat its own; an id loaded
    // * nowhere goes with the chat found, as before
    if(!channelId && !(update as LocalUpdateDeleteMessages).peerId) {
      const midsByPeerId = new Map<PeerId, number[]>();
      for(const mid of mids) {
        const messagePeerId = this.getMessageById(mid)?.peerId ?? peerId;
        const peerMids = midsByPeerId.get(messagePeerId);
        if(peerMids) peerMids.push(mid);
        else midsByPeerId.set(messagePeerId, [mid]);
      }

      if(midsByPeerId.size > 1) {
        const deleted = new Set<number>();
        midsByPeerId.forEach((mids, peerId) => {
          const chatUpdate: LocalUpdateDeleteMessages = {...update as Update.updateDeleteMessages, messages: mids, peerId};
          this.onUpdateDeleteMessages(chatUpdate, {...options, deleteWidgetStorage: false})
          .forEach((mid) => deleted.add(mid));
        });
        return deleted;
      }
    }

    const ephemeralIds: number[] = [];
    mids = mids.filter((mid) => {
      const message = this.getMessageByPeer(peerId, mid);
      if(!this.isDeliveredEphemeralMessage(message)) {
        return true;
      }

      ephemeralIds.push((message as MyEphemeralMessage).ephemeral_id);
      return false;
    });
    if(ephemeralIds.length) {
      this.removeEphemeralMessages(peerId, ephemeralIds);
    }
    if(!mids.length) {
      return new Set<number>();
    }

    if(options.clearSearchCounters !== false) this.clearSearchCountersCache(peerId);

    // * one of the chat's earlier photos goes with its message
    const deletesChatPhoto = peerId.isAnyChat() &&
      mids.some((mid) => isChatPhotoMessage(this.getMessageByPeer(peerId, mid)));

    const historyUpdated = this.handleDeletedMessages(
      peerId,
      this.getHistoryMessagesStorage(peerId),
      mids,
      options.markAsDeleted
    );

    const virtual = new Map<number, {dialog: ForumTopic | SavedDialog, counts: DeletedMessageCounts}>();
    const monoforumDialogs: MonoforumDialog[] = [];
    const threadsStorages = Array.from(historyUpdated.byThreadKey).flatMap(([threadKey, counts]) => {
      const [peerId, mid] = threadKey.split('_');
      const threadPeerId = peerId.toPeerId();
      const threadId = +mid;
      const monoforumDialog = this.monoforumDialogsStorage.getDialogByParent(threadPeerId, threadId);
      if(monoforumDialog) monoforumDialogs.push(monoforumDialog);

      const dialog = this.dialogsStorage.getAnyDialog(threadPeerId, threadId) as ForumTopic | SavedDialog;
      if(dialog) virtual.set(threadId, {dialog, counts});
      if(!this.threadsStorage?.[threadPeerId]?.[threadId]) return [];
      return [{
        historyStorage: this.getHistoryStorage(peerId.toPeerId(), +mid),
        deletedCount: counts.count
      }];
    });

    const historyStorages = [
      {
        historyStorage: this.getHistoryStorage(peerId),
        deletedCount: historyUpdated.count
      },
      ...threadsStorages
    ];
    historyStorages.forEach(({historyStorage, deletedCount}) => {
      for(const mid of historyUpdated.msgs) {
        historyStorage.history.delete(mid);
      }

      if(deletedCount && historyStorage.count) {
        historyStorage.count = Math.max(0, historyStorage.count - deletedCount);
      }
    });

    this.forgetDeletedReplyMarkup(peerId, historyStorages.map(({historyStorage}) => historyStorage), historyUpdated.msgs, true);

    if(options.dispatchHistoryDelete !== false) {
      this.rootScope.dispatchEvent('history_delete', {peerId, msgs: historyUpdated.msgs});
    }

    if(deletesChatPhoto) {
      this.rootScope.dispatchEvent('peer_photos_update', {peerId});
    }

    const dialogs: Array<{dialog: AnyDialog, counts: DeletedMessageCounts}> = [
      ...virtual.values()
    ];

    const dialog = this.getDialogOnly(peerId);
    if(dialog) {
      dialogs.unshift({dialog, counts: historyUpdated});
    }

    dialogs.forEach(({dialog, counts}) => {
      const isTopic = isForumTopic(dialog);
      const isSaved = isSavedDialog(dialog);
      const _isDialog = isDialog(dialog);
      const affected = !!(counts.unreadMentions || counts.unread || counts.unreadReactions);
      const releaseUnreadCount = affected && this.dialogsStorage.prepareDialogUnreadCountModifying(dialog);

      if(!isSaved && counts.unread) {
        dialog.unread_count = Math.max(0, dialog.unread_count - counts.unread);
      }

      if(!isSaved && counts.unreadMentions) {
        dialog.unread_mentions_count = !dialog.unread_count ? 0 : Math.max(0, dialog.unread_mentions_count - counts.unreadMentions);
      }

      if(!isSaved && counts.unreadReactions) {
        dialog.unread_reactions_count = Math.max(0, dialog.unread_reactions_count - counts.unreadReactions);
      }

      if(affected) {
        releaseUnreadCount();
        // * refresh chat-folder membership: deleting unread messages can drop
        // * unread_count to 0, which must remove the dialog from exclude_read
        // * folders. The counter modify above does NOT touch the filter index,
        // * so without this a read-now dialog lingers in an "Unread" folder
        // * (no badge) until something else re-processes it.
        this.dialogsStorage.processDialogForFilters(dialog);

        if(!isSaved) { // ! WARNING, was `!isTopic` here
          this.rootScope.dispatchEvent('dialog_unread', {peerId, dialog});
        }
      }

      if(historyUpdated.msgs.has(dialog.top_message)) {
        const historyStorage = this.getHistoryStorage(dialog.peerId, _isDialog ? undefined : getDialogKey(dialog));
        const slice = historyStorage.history.first;

        // If there are some temporary messages in the history, we still want to reload the dialog in case it was fully deleted (e.g. from other client)
        const hasMessages = !!slice.filter(id => !isTempId(id)).length;

        if(slice.isEnd(SliceEnd.Bottom) && hasMessages) {
          const mid = slice[0];
          const message = this.getMessageByPeer(peerId, mid);
          this.setDialogTopMessage(message, dialog);
        } else if(isTopic) {
          this.dialogsStorage.getForumTopicById(peerId, dialog.id);
        } else if(isSaved) {
          this.dialogsStorage.getSavedDialogById(dialog.savedPeerId);
        } else {
          this.reloadConversation(peerId);
        }
      }

      this.dialogsStorage.setDialogToState(dialog);
    });

    for(const {parentPeerId, peerId} of monoforumDialogs) {
      // TODO: Do not refetch if the top_message was not deleted or the new top_message is cached
      this.monoforumDialogsStorage.updateDialogsByPeerId({parentPeerId, ids: [peerId]});
    }

    return historyUpdated.msgs;
  };

  private onUpdateChannel = (update: Update.updateChannel) => {
    const channelId = update.channel_id;
    const peerId = channelId.toPeerId(true);
    const channel = this.appChatsManager.getChat(channelId);
    if(channel?._ !== 'channel') {
      return;
    }

    const needDialog = this.appChatsManager.isInChat(channelId);

    const canViewHistory = !!getPeerActiveUsernames(channel)[0] || !channel.pFlags.left;
    const historyStorage = this.historiesStorage[peerId];
    const hasHistory = historyStorage !== undefined;

    if(canViewHistory !== hasHistory) {
      delete this.historiesStorage[peerId];
      this.rootScope.dispatchEvent('history_forbidden', peerId);

      if(historyStorage) {
        MTProtoMessagePort.getInstance<false>().invokeVoid('mirror', {
          name: 'historyStorage',
          key: joinDeepPath(historyStorage.key, 'delete'),
          accountNumber: this.getAccountNumber()
        });
      }
    }

    const dialog = this.getDialogOnly(peerId);
    if(!!dialog !== needDialog) {
      if(needDialog) {
        this.reloadConversation(peerId);
      } else {
        this.dialogsStorage.dropDialogOnDeletion(peerId);
      }
    }

    this.rootScope.dispatchEvent('channel_update', channelId);
  };

  private onUpdateChannelReload = (update: Update.updateChannelReload) => {
    const peerId = update.channel_id.toPeerId(true);

    // if(this.appPeersManager.isForum(peerId)) {
    //   const cache = this.dialogsStorage.getForumTopicsCache(peerId);
    //   if(cache.topics.size) {

    //   }
    // }

    this.flushStoragesByPeerId(peerId);
    Promise.all([
      this.reloadConversation(peerId)
    ]).then(() => {
      this.rootScope.dispatchEvent('history_reload', peerId);
    });
  };

  private onUpdateChannelMessageViews = (update: Update.updateChannelMessageViews) => {
    const views = update.views;
    const peerId = update.channel_id.toPeerId(true);
    const mid = this.appMessagesIdsManager.generateMessageId(update.id, update.channel_id);
    const message = this.getMessageByPeer(peerId, mid) as Message.message;
    if(message?.views !== undefined && message.views < views) {
      this.modifyMessage(message, (message) => {
        message.views = views;
      });
      this.pushBatchUpdate('messages_views', this.batchUpdateViews, message.peerId + '_' + message.mid);
    }
  };

  private onUpdateServiceNotification = (update: Update.updateServiceNotification) => {
    // this.log('updateServiceNotification', update);
    if(update.pFlags?.popup) {
      this.rootScope.dispatchEvent('service_notification', update);
      return;
    }

    const fromId = SERVICE_PEER_ID;
    const peerId = fromId;
    const mid = this.generateTempMessageId(peerId);
    const message: Message.message = {
      _: 'message',
      id: mid,
      from_id: this.appPeersManager.getOutputPeer(fromId),
      peer_id: this.appPeersManager.getOutputPeer(peerId),
      pFlags: {unread: true},
      date: (update.inbox_date || tsNow(true)) + this.timeManager.getServerTimeOffset(),
      message: update.message,
      media: update.media,
      entities: update.entities
    };
    if(!this.appUsersManager.hasUser(fromId)) {
      this.appUsersManager.saveApiUsers([{
        _: 'user',
        id: fromId,
        pFlags: {verified: true},
        access_hash: '0',
        first_name: 'Telegram',
        phone: '42777'
      }]);
    }
    this.saveMessages([message], {isOutgoing: true});

    if(update.inbox_date) {
      this.pendingTopMsgs[peerId] = mid;
      this.onUpdateNewMessage({
        _: 'updateNewMessage',
        message,
        pts: undefined,
        pts_count: undefined
      });
    }
  };

  private onUpdatePinnedMessages = (update: Update.updatePinnedMessages | Update.updatePinnedChannelMessages) => {
    const channelId = update._ === 'updatePinnedChannelMessages' ? update.channel_id : undefined;
    const peerId = channelId ? channelId.toPeerId(true) : this.appPeersManager.getPeerId((update as Update.updatePinnedMessages).peer);

    const mids = update.messages.map((id) => this.appMessagesIdsManager.generateMessageId(id, channelId));
    const pinned = update.pFlags?.pinned;
    const storage = this.getHistoryMessagesStorage(peerId);
    const missingMessages = mids.filter((mid) => !storage.has(mid));
    const getMissingPromise = missingMessages.length && Promise.resolve(this.reloadMessages(peerId, missingMessages)).catch(noop);
    callbackify(getMissingPromise, () => {
      let processMessage: (message: Message.message) => void;
      if(pinned) {
        processMessage = (message) => {
          message.pFlags.pinned = true;
        };
      } else {
        processMessage = (message) => {
          delete message.pFlags.pinned;
        };
      }

      for(const mid of mids) {
        const message = storage.get(mid) as Message.message;
        // * one the server has not given: deleted since, or before the history this member sees
        if(!message) {
          continue;
        }

        this.modifyMessage(message, (message) => {
          processMessage(message);
        }, storage);
      }

      this.resetPinnedMessagesCache(peerId, mids, pinned);
    });
  };

  private onUpdateNotifySettings = (update: Update.updateNotifySettings) => {
    const {peer, notify_settings} = update;
    const isTopic = peer._ === 'notifyForumTopic';
    const isPeerType = peer._ === 'notifyPeer' || isTopic;
    if(!isPeerType) {
      return;
    }

    const peerId = this.appPeersManager.getPeerId(peer.peer);
    const dialog = this.dialogsStorage.getAnyDialog(
      peerId,
      isTopic ? this.appNotificationsManager.getTopicThreadId(peer) : undefined
    ) as Dialog | ForumTopic;
    if(!dialog) {
      return;
    }

    dialog.notify_settings = notify_settings;
    this.rootScope.dispatchEvent('dialog_notify_settings', dialog);
    this.dialogsStorage.setDialogToState(dialog);
  };

  private onUpdateNewScheduledMessage = (update: Update.updateNewScheduledMessage) => {
    const message = update.message as MyMessage;
    const peerId = this.getMessagePeer(message);

    const storage = this.scheduledMessagesStorage[peerId];
    if(!storage) {
      return;
    }

    const channelId = this.appPeersManager.isChannel(peerId) ? peerId.toChatId() : undefined;
    const mid = this.appMessagesIdsManager.generateMessageId(message.id, channelId);

    const oldMessage = this.getMessageFromStorage(storage, mid);
    let richMessageChanged: boolean;
    if(oldMessage) {
      richMessageChanged = this.releaseEditedMessageRichMedia(oldMessage, message);
    }
    this.saveMessages([message], {storage, isScheduled: true});
    const newMessage = this.getMessageFromStorage(storage, mid);

    // * a send's own message is here before its update when the chat's list came meanwhile: it is still the send's
    // * to finish, as a new message of the history is (onUpdateNewMessage asks checkPendingMessage either way)
    const pendingMessage = this.checkPendingMessage(message);
    if(pendingMessage) {
      return;
    }

    if(oldMessage) {
      this.handleEditedMessage(oldMessage, newMessage, storage, richMessageChanged);
      this.rootScope.dispatchEvent('message_edit', {storageKey: storage.key, peerId, mid: message.mid, message});
    } else {
      this.rootScope.dispatchEvent('scheduled_new', message as Message.message);
    }
  };

  private onUpdateDeleteScheduledMessages = (update: Update.updateDeleteScheduledMessages) => {
    const channelId = (update.peer as Peer.peerChannel).channel_id;
    const peerId = this.appPeersManager.getPeerId(update.peer);

    const storage = this.scheduledMessagesStorage[peerId];
    if(storage) {
      const mids = update.messages.map((id) => this.appMessagesIdsManager.generateMessageId(id, channelId));
      // * scheduled ids are numbered apart from the history's, and in a channel fall on its messages' mids:
      // * the history message with the same id is not marked deleted
      this.handleDeletedMessages(peerId, storage, mids, false);

      this.rootScope.dispatchEvent('scheduled_delete', {peerId, mids});
    }
  };

  private onUpdateMessageExtendedMedia = (update: Update.updateMessageExtendedMedia) => {
    const channelId = (update.peer as Peer.peerChannel).channel_id;
    const peerId = this.appPeersManager.getPeerId(update.peer);
    const mid = this.appMessagesIdsManager.generateMessageId(update.msg_id, channelId);
    const storage = this.getHistoryMessagesStorage(peerId);
    if(!storage.has(mid)) {
      // this.fixDialogUnreadMentionsIfNoMessage(peerId);
      return;
    }

    const message = this.getMessageFromStorage(storage, mid) as Message.message;
    const messageMedia = message.media as MessageMedia.messageMediaInvoice | MessageMedia.messageMediaPaidMedia;
    const b = messageMedia.extended_media;
    const isArray = Array.isArray(b);
    const before = isArray ? b : [b];
    if(before.some((extendedMedia) => extendedMedia?._ === 'messageExtendedMedia')) {
      return;
    }

    messageMedia.extended_media = isArray ? update.extended_media : update.extended_media[0];
    this.onUpdateEditMessage({
      _: 'updateEditMessage',
      message,
      pts: 0,
      pts_count: 0
    });
  };

  /**
   * A forum topic edited: what is given changes, the rest stays as it is (its service message, messageActionTopicEdit,
   * or updateEditForumTopic). Returns whether the topic is here to take it.
   */
  private applyForumTopicEdit(
    peerId: PeerId,
    topicId: number,
    edit: Pick<MessageAction.messageActionTopicEdit, 'title' | 'icon_emoji_id' | 'closed' | 'hidden'>
  ) {
    const topic = this.dialogsStorage.getForumTopic(peerId, topicId);
    if(!topic) {
      return false;
    }

    const oldTopic = copy(topic);

    if(edit.title !== undefined) {
      topic.title = edit.title;
    }

    if(edit.closed !== undefined) {
      setBooleanFlag(topic.pFlags, 'closed', edit.closed);
    }

    if(edit.hidden !== undefined) {
      setBooleanFlag(topic.pFlags, 'hidden', edit.hidden);
    }

    if(edit.icon_emoji_id !== undefined) {
      topic.icon_emoji_id = edit.icon_emoji_id;
    }

    this.scheduleHandleNewDialogs(peerId, topic);

    this.dialogsStorage.processTopicUpdate(topic, oldTopic);
    return true;
  }

  /** A topic edited with no service message to tell of it; one not loaded here is not asked for, as desktop does. */
  private onUpdateEditForumTopic = (update: Update.updateEditForumTopic) => {
    const peerId = this.appPeersManager.getPeerId(update.peer);
    const channelId = peerId.isAnyChat() ? peerId.toChatId() : undefined;
    this.applyForumTopicEdit(peerId, this.appMessagesIdsManager.generateMessageId(update.topic_id, channelId), update);
  };

  /**
   * A widget's state, without its HTML: the bot edited the chat state or the shared state of one message (in a
   * supergroup it comes as an edit of the post instead).
   */
  private onUpdateMessageWidgetData = (update: Update.updateMessageWidgetData) => {
    const channelId = (update.peer as Peer.peerChannel).channel_id;
    const peerId = this.appPeersManager.getPeerId(update.peer);
    const mid = this.appMessagesIdsManager.generateMessageId(update.msg_id, channelId);
    this.setMessagesWidgetData([{peerId, mid}], update);
  };

  /**
   * A widget's state changed (docs/tgw-format.md, "The widget's state and requests"): the bot's edit, or a shared
   * widget's public_data polled for the messages that show it. Kept in each loaded message, whose bubble hands it to
   * the running widget (an edit that keeps the HTML). A field not given stays; an empty string clears it. Under an
   * anchored ephemeral message standing in for it, it goes into the message kept to put back on Revert.
   */
  public setMessagesWidgetData(
    messages: {peerId: PeerId, mid: number}[],
    data: Partial<Pick<MessageMedia.messageMediaWidget, 'public_data' | 'public_data_hash' | 'chat_data'>>
  ) {
    for(const {peerId, mid} of messages) {
      const message = this.getMessageByPeer(peerId, mid) as Message.message;
      const covered = message?.pFlags?.ephemeral_anchored ?
        [...(this.anchoredEphemerals?.get(peerId)?.values() ?? [])].find((anchored) => anchored.mid === mid) :
        undefined;
      const media = covered ? covered.backup.media : message?.media;
      if(media?._ !== 'messageMediaWidget') continue;
      if(data.public_data !== undefined) {
        if(data.public_data) media.public_data = data.public_data;
        else delete media.public_data;
        // a shared widget's hash goes with it, an emptied state's too (it is what a poll asks with)
        if(data.public_data_hash) media.public_data_hash = data.public_data_hash;
        else delete media.public_data_hash;
      }

      if(data.chat_data !== undefined) {
        if(data.chat_data) media.chat_data = data.chat_data;
        else delete media.chat_data;
      }

      if(!covered) this.runTempUpdateForMessageEdit(message);
    }
  }

  private onUpdateTranscribedAudio = (update: Update.updateTranscribedAudio) => {
    const channelId = (update.peer as Peer.peerChannel).channel_id;
    const peerId = this.appPeersManager.getPeerId(update.peer);
    const text = update.text;
    const mid = this.appMessagesIdsManager.generateMessageId(update.msg_id, channelId);

    const key = `${peerId}_${mid}`;
    if(!update.pFlags.pending && text && update.transcription_id) {
      this.transcriptionIds.set(key, update.transcription_id);
    } else {
      this.transcriptionIds.delete(key);
    }

    const waitingPromise = this.waitingTranscriptions.get(key);
    if(!update.pFlags.pending && waitingPromise) {
      waitingPromise.resolve({
        _: 'messages.transcribedAudio',
        pFlags: {},
        text,
        transcription_id: update.transcription_id
      });
    }

    this.rootScope.dispatchEvent('message_transcribed', {peerId, mid, text, pending: update.pFlags.pending});
  };

  public setDialogToStateIfMessageIsTop(message: MyMessage) {
    if(this.isMessageIsTopMessage(message)) {
      this.dialogsStorage.setDialogToState(this.getDialogOnly(message.peerId));
    }
  }

  public isMessageIsTopMessage(message: MyMessage) {
    const dialog = this.getDialogOnly(message.peerId);
    return dialog && dialog.top_message === message.mid;
  }

  private updateMessageRepliesIfNeeded(threadMessage: MyMessage, add: boolean) {
    try { // * на всякий случай, скорее всего это не понадобится
      const threadKey = this.getThreadKey(threadMessage);
      if(threadKey) {
        const repliesKey = this.threadsToReplies[threadKey];
        if(repliesKey) {
          const [peerId, mid] = repliesKey.split('_');

          this.updateMessage(peerId.toPeerId(), +mid, 'replies_updated');
        } else if(threadMessage.reply_to) { // * regular group replies
          const threadId = +threadKey.split('_').pop();
          const originalMessage = this.getMessageByPeer(threadMessage.peerId, threadId) as Message.message;
          const replies = originalMessage?.replies;
          if(replies) {
            this.modifyMessage(originalMessage, (message) => {
              const replies = message.replies;
              replies.replies = Math.max(0, replies.replies + (add ? 1 : -1));
              this.rootScope.dispatchEvent('replies_short_update', message);
            });
          }
        }
      }
    } catch(err) {
      this.log.error('incrementMessageReplies err', err, threadMessage);
    }
  }

  private getThreadKey(threadMessage: MyMessage) {
    let threadKey = '';
    const peerId = threadMessage?.peerId;
    if(!peerId) {
      return threadKey;
    }

    if(peerId.isAnyChat() || this.appPeersManager.isBotforum(peerId) || (threadMessage as Message.message).saved_peer_id) {
      const threadId = getMessageThreadId(threadMessage, {
        isForum: this.appChatsManager.isForum(peerId.toChatId()),
        isBotforum: this.appPeersManager.isBotforum(peerId)
      });
      if(threadId) {
        threadKey = peerId + '_' + threadId;
      }
    }

    return threadKey;
  }

  public updateMessage(peerId: PeerId, mid: number, broadcastEventName?: 'replies_updated'): Promise<Message.message> {
    const promise: Promise<Message.message> = Promise.resolve(this.reloadMessage(peerId, mid, true)).then(() => {
      const message = this.getMessageByPeer(peerId, mid) as Message.message;
      if(!message) {
        return;
      }

      if(broadcastEventName) {
        this.rootScope.dispatchEvent(broadcastEventName, message);
      }

      return message;
    });

    return promise;
  }

  private checkPendingMessage(message: MyMessage, isRepeatedDelivery?: boolean) {
    const fullMid = makeFullMid(message);
    const randomId = this.pendingByMessageId[fullMid] ?? this.adoptGramTransferDraft(message);

    let pendingMessage: ReturnType<AppMessagesManager['finalizePendingMessage']>;
    if(randomId) {
      const pendingData = this.pendingByRandomId[randomId];
      if(pendingMessage = this.finalizePendingMessage(randomId, message)) {
        this.rootScope.dispatchEvent('history_update', {
          storageKey: pendingData.storage.key,
          message,
          tempId: pendingData.tempId,
          sequential: pendingData.sequential
        });
      }

      this.gramTransferDrafts.settle(randomId, message.mid);
      delete this.pendingByMessageId[fullMid];
    }

    if(!isRepeatedDelivery) {
      this.adoptStreamedMessageDraft(message);
    }
    return pendingMessage;
  }

  public mutePeer(options: {peerId: PeerId, muteUntil: number, threadId?: number}) {
    if(!(options = this.appNotificationsManager.validatePeerSettings(options))) {
      return;
    }

    const {peerId, muteUntil, threadId} = options;
    const peer = this.appPeersManager.getInputPeerById(peerId);
    return this.appNotificationsManager.editNotifySettings(threadId ? {
      _: 'inputNotifyForumTopic',
      peer,
      top_msg_id: getServerMessageId(threadId)
    } : {
      _: 'inputNotifyPeer',
      peer
    }, {mute_until: muteUntil});
  }

  public togglePeerMute({peerId, mute, threadId}: {peerId: PeerId, mute?: boolean, threadId?: number}) {
    if(mute === undefined) {
      mute = !this.appNotificationsManager.isPeerLocalMuted({peerId, respectType: false, threadId});
    }

    return this.mutePeer({peerId, muteUntil: mute ? MUTE_UNTIL : 0, threadId});
  }

  private findPeerIdByMids(mids: number[]) {
    for(let length = mids.length, i = length - 1; i >= 0; --i) {
      const mid = mids[i];
      const message = this.getMessageById(mid);
      if(message) {
        return message.peerId;
      }
    }
  }

  public async canSendToPeer(peerId: PeerId, threadId?: number, action: ChatRights = 'send_messages') {
    // * as the app starts, a chat can be opened (a link in the address, a quick click) before the peers kept on disk are
    // * in: asked then, a peer not there yet answered that nothing could be sent, and the field stayed locked for good
    await (peerId.isUser() ? this.appUsersManager.loaded : this.appChatsManager.loaded)?.catch(noop);
    if(await this.appPeersManager.isPeerRestricted(peerId)) {
      return false;
    }

    const appConfig = await this.apiManager.getAppConfig();
    if(appConfig.freeze_since_date) {
      const username = appConfig.freeze_appeal_url.split('/').pop();
      const peer = await this.appUsersManager.resolveUsername(username);
      return peerId === peer.id.toPeerId(peer._ !== 'user');
    }

    if(peerId.isAnyChat()) {
      const chatId = peerId.toChatId();
      if(threadId) {
        const topic = this.dialogsStorage.getForumTopic(peerId, threadId);
        if(topic?.pFlags?.closed && !this.dialogsStorage.canManageTopic(topic)) {
          return false;
        }
      }

      return this.appChatsManager.hasRights(chatId, action, undefined, !!threadId);
    } else {
      return this.appUsersManager.canSendToUser(peerId);
    }
  }

  public finalizePendingMessage(randomId: Long, finalMessage: MyMessage) {
    const pendingData = this.pendingByRandomId[randomId];
    if(!pendingData) {
      return;
    }

    const {peerId, tempId, threadId, storage} = pendingData;

    [
      this.getHistoryStorage(peerId),
      threadId ? this.getHistoryStorage(peerId, threadId) : undefined
    ]
    .filter(Boolean)
    .forEach((storage) => {
      storage.history.delete(tempId);
    });

    // this.log('pending', randomID, historyStorage.pending)

    const tempMessage: MyMessage = this.getMessageFromStorage(storage, tempId);
    if(tempMessage) {
      this.updateMessageContextForDeletion(tempMessage, true, finalMessage.mid);
      delete finalMessage.pFlags.is_outgoing;
      delete finalMessage.pending;
      delete finalMessage.error;
      delete finalMessage.random_id;
      delete finalMessage.send;
      if(finalMessage._ === 'message') {
        delete finalMessage.pFlags.currentlyTyping;
      }
    }

    this.rootScope.dispatchEvent('messages_pending');

    delete this.pendingByRandomId[randomId];
    this.deletePendingTopMsg(peerId, tempId);

    // what its widget kept goes under the server's id, also with no temporary copy left (a flush) to tell a bubble
    if((finalMessage as Message.message).media?._ === 'messageMediaWidget') {
      this.appWidgetsManager.onWidgetMessageSent(peerId, tempId, finalMessage.mid);
    }

    this.finalizePendingMessageCallbacks(storage, tempId, finalMessage);

    return tempMessage;
  }

  public finalizePendingMessageCallbacks(storage: MessagesStorage, tempId: number, message: MyMessage) {
    const callbacks = this.takeTempFinalizeCallbacks(storage.peerId, tempId);
    // this.log.warn(callbacks, tempId);
    if(callbacks !== undefined) {
      for(const name in callbacks) {
        const {deferred, callback} = callbacks[name];
        // this.log(`finalizePendingMessageCallbacks: will invoke ${name} callback`);
        Promise.resolve()
        .then(() => callback(message))
        .then(deferred.resolve.bind(deferred), deferred.reject.bind(deferred));
      }
    }

    const tempMessage = this.getMessageFromStorage(storage, tempId);

    // set cached url to media
    if((message as Message.message).media) {
      assumeType<Message.message>(message);
      const {photo: newPhoto, document: newDoc} = message.media as any;
      const newExtendedMedia = (message.media as MessageMedia.messageMediaPaidMedia).extended_media as MessageExtendedMedia.messageExtendedMedia[];

      if(newPhoto) {
        this.updatePhoto(newPhoto, '' + tempId);
      } else if(newDoc) {
        this.updateDocument(newDoc, '' + tempId);
      } else if(newExtendedMedia) {
        const mediaTempId = this.mediaTempMap[tempId];
        newExtendedMedia.forEach((extendedMedia, idx) => {
          const {photo} = extendedMedia.media as MessageMedia.messageMediaPhoto;
          const {document} = extendedMedia.media as MessageMedia.messageMediaDocument;
          const id = '' + (mediaTempId + idx);
          if(photo) this.updatePhoto(photo as Photo.photo, id);
          else if(document) this.updateDocument(document as Document.document, id);
        });
      } else if(message.media._ === 'messageMediaPoll' && tempMessage?._ === 'message' && tempMessage.media._ === 'messageMediaPoll') {
        const updateMedia = (prevMedia: MessageMedia | InputMedia, newMedia: MessageMedia | InputMedia) => {
          if(prevMedia?._ === 'messageMediaPhoto' && newMedia?._ === 'messageMediaPhoto' && newMedia.photo?._ === 'photo') {
            this.updatePhoto(newMedia.photo, '' + prevMedia.photo.id)
          }
          if(prevMedia?._ === 'messageMediaDocument' && newMedia?._ === 'messageMediaDocument' && newMedia.document?._ === 'document') {
            this.updateDocument(newMedia.document, '' + prevMedia.document.id)
          }
        }

        const prevPollId = tempMessage.media.poll.id;
        delete this.appPollsManager.polls[prevPollId];
        delete this.appPollsManager.results[prevPollId];

        updateMedia(tempMessage.media.attached_media, message.media.attached_media);
        updateMedia(tempMessage.media.results?.solution_media, message.media.results?.solution_media);

        const prevAnswers = tempMessage.media.poll.answers ?? [];
        const newAnswers = message.media.poll.answers ?? [];

        for(let i = 0; i < prevAnswers.length; i++) {
          if(prevAnswers[i]?._ !== 'pollAnswer' || newAnswers[i]?._ !== 'pollAnswer') continue;
          updateMedia(prevAnswers[i].media, newAnswers[i]?.media);
        }
      }
    }

    this.deleteMessageFromStorage(storage, tempId);

    // * the chat's history was flushed (cleared, deleted, reloaded) while it was being sent: its temp message went
    // * with it, released already, and has no bubble left to become the sent one
    if(!tempMessage) {
      return;
    }

    if(!(tempMessage as Message.message).reply_markup && (message as Message.message).reply_markup) {
      setTimeout(() => { // TODO: refactor it to normal buttons adding
        if(!this.getMessageFromStorage(storage, message.mid)) {
          return;
        }

        this.rootScope.dispatchEvent('message_edit', {storageKey: storage.key, peerId: message.peerId, mid: message.mid, message});
      }, 0);
    }

    this.handleReleasingMessage(tempMessage, storage);
    this.onMessageModification(message, storage); // * mirror it

    this.rootScope.dispatchEvent('message_sent', {storageKey: storage.key, tempId, tempMessage, mid: message.mid, message});
  }

  private updatePhoto(newPhoto: Photo.photo, photoId: string) {
    const photo = this.appPhotosManager.getPhoto(photoId);
    if(!photo) {
      return;
    }

    const newPhotoSize = newPhoto.sizes[newPhoto.sizes.length - 1];
    this.thumbsStorage.moveCacheContext(photo, newPhoto, THUMB_TYPE_FULL, newPhotoSize.type);

    // const photoSize = newPhoto.sizes[newPhoto.sizes.length - 1] as PhotoSize.photoSize;
    // const downloadOptions = getPhotoDownloadOptions(newPhoto, photoSize);
    // const fileName = getFileNameByLocation(downloadOptions.location);
    // this.appDownloadManager.fakeDownload(fileName, oldCacheContext.url);
  };

  private updateDocument(newDoc: Document.document, docId: DocId) {
    const oldDoc = this.appDocsManager.getDoc(docId);
    if(!oldDoc) {
      return;
    }

    const oldCacheContext = this.thumbsStorage.getCacheContext(oldDoc);
    let movedCacheContext = false;
    if(
      /* doc._ !== 'documentEmpty' &&  */
      oldDoc.type &&
      oldDoc.type !== 'sticker' &&
      oldDoc.mime_type !== 'image/gif' &&
      oldCacheContext.url
    ) {
      this.thumbsStorage.moveCacheContext(oldDoc, newDoc);
      movedCacheContext = true;

      // const fileName = getDocumentInputFileName(newDoc);
      // this.appDownloadManager.fakeDownload(fileName, oldCacheContext.url);
    }
    if(!movedCacheContext) {
      this.thumbsStorage.deleteCacheContext(oldDoc);
    }

    // The optimistic video poster is keyed only by the temporary document.
    // Once the server document replaces it, no renderer can ask for this
    // `local-thumb` key anymore, so release its shared owner instead of
    // retaining the Blob until the general LRU eventually evicts it.
    this.thumbsStorage.deleteCacheContext(oldDoc, 'local-thumb');
  };

  public incrementMaxSeenId(maxId: number) {
    if(
      !maxId ||
      this.isEphemeralMessageId(maxId) ||
      !(!this.maxSeenId || maxId > this.maxSeenId)
    ) {
      return false;
    }

    this.maxSeenId = maxId;
    this.appStateManager.pushToState('maxSeenMsgId', maxId);

    this.apiManager.invokeApi('messages.receivedMessages', {
      max_id: getServerMessageId(maxId)
    });
  }

  public async getMessageReactionsListAndReadParticipants(
    message: Message.message,
    limit?: number,
    reaction?: Reaction,
    offset?: string,
    skipReadParticipants?: boolean,
    skipReactionsList?: boolean
  ) {
    const emptyMessageReactionsList = {
      reactions: [] as MessagePeerReaction[],
      count: 0,
      next_offset: undefined as string
    };

    if(
      isEphemeralMessageId(message?.mid) ||
      (message?._ === 'message' && message.pFlags.ephemeral)
    ) {
      return {
        reactions: emptyMessageReactionsList.reactions,
        reactionsCount: emptyMessageReactionsList.count,
        readParticipantDates: [] as ReadParticipantDate[],
        combined: [],
        nextOffset: emptyMessageReactionsList.next_offset
      };
    }

    const canViewMessageReadParticipants = await this.canViewMessageReadParticipants(message);
    limit ??= canViewMessageReadParticipants ? 100 : 50;

    return Promise.all([
      canViewMessageReadParticipants && !reaction && !skipReadParticipants ? this.getMessageReadParticipants(message.peerId, message.mid).catch(() => [] as ReadParticipantDate[]) : [] as ReadParticipantDate[],

      !skipReactionsList ? this.appReactionsManager.getMessageReactionsList(message.peerId, message.mid, limit, reaction, offset).catch((err) => emptyMessageReactionsList) : emptyMessageReactionsList
    ]).then(([readParticipantDates, messageReactionsList]) => {
      const filteredReadParticipants = readParticipantDates.slice();
      forEachReverse(filteredReadParticipants, ({user_id}, idx, arr) => {
        if(messageReactionsList.reactions.some((reaction) => this.appPeersManager.getPeerId(reaction.peer_id) === user_id.toPeerId())) {
          arr.splice(idx, 1);
        }
      });

      let combined: {
        peerId: PeerId,
        date?: number,
        reaction?: Reaction,
        isMyReaction?: boolean
      }[] = messageReactionsList.reactions.map((reaction) => {
        return {
          peerId: this.appPeersManager.getPeerId(reaction.peer_id),
          reaction: reaction.reaction,
          date: reaction.date,
          isMyReaction: !!reaction.pFlags.my
        };
      });

      combined = combined.concat(filteredReadParticipants.map(({user_id, date}) => ({date, peerId: user_id.toPeerId()})));

      return {
        reactions: messageReactionsList.reactions,
        reactionsCount: messageReactionsList.count,
        readParticipantDates: readParticipantDates,
        combined: combined,
        nextOffset: messageReactionsList.next_offset
      };
    });
  }

  public getMessageReadParticipants(peerId: PeerId, mid: number) {
    if(
      this.isEphemeralMessageId(mid) ||
      this.isEphemeralMessage(this.getMessageByPeer(peerId, mid))
    ) {
      return Promise.resolve([] as ReadParticipantDate[]);
    }

    return this.apiManager.invokeApiSingle('messages.getMessageReadParticipants', {
      peer: this.appPeersManager.getInputPeerById(peerId),
      msg_id: getServerMessageId(mid)
    }).then((readParticipantDates) => { // ! convert long to number
      readParticipantDates.forEach((readParticipantDate) => readParticipantDate.user_id = readParticipantDate.user_id.toUserId());
      return readParticipantDates;
    });
  }

  public getOutboxReadDate(peerId: PeerId, mid: number) {
    if(
      this.isEphemeralMessageId(mid) ||
      this.isEphemeralMessage(this.getMessageByPeer(peerId, mid))
    ) {
      return Promise.reject(makeError('UNKNOWN'));
    }

    return this.apiManager.invokeApiSingle('messages.getOutboxReadDate', {
      peer: this.appPeersManager.getInputPeerById(peerId),
      msg_id: getServerMessageId(mid)
    });
  }

  public async canViewMessageReadParticipants(message: MyMessage) {
    if(
      !message ||
      this.isEphemeralMessage(message) ||
      message.pFlags.is_outgoing ||
      !message.pFlags.out ||
      message.pFlags.unread ||
      message.peerId === this.appPeersManager.peerId ||
      this.appPeersManager.isBroadcast(message.peerId) ||
      this.appPeersManager.isMonoforum(message.peerId) ||
      this.appPeersManager.isBot(message.peerId) ||
      (message as Message.message).pFlags.is_scheduled
    ) {
      return false;
    }

    const appConfig = await this.apiManager.getAppConfig();
    const diff = tsNow(true) - message.date;
    if(message.peerId.isUser()) {
      const userFull = await this.appProfileManager.getProfile(message.peerId.toUserId());
      return diff < appConfig.pm_read_date_expire_period && !userFull.pFlags.read_dates_private;
    }

    const chat = this.appChatsManager.getChat(message.peerId.toChatId()) as Chat.chat | Chat.channel;
    return chat.participants_count <= appConfig.chat_read_mark_size_threshold &&
      diff < appConfig.chat_read_mark_expire_period;
  }

  public incrementMessageViews(peerId: PeerId, mids: number[]) {
    mids = mids.filter((mid) => (
      !this.isEphemeralMessageId(mid) &&
      !this.isEphemeralMessage(this.getMessageByPeer(peerId, mid))
    ));
    if(!mids.length) {
      return;
    }

    return this.apiManager.invokeApiSingle('messages.getMessagesViews', {
      peer: this.appPeersManager.getInputPeerById(peerId),
      id: mids.map((mid) => getServerMessageId(mid)),
      increment: true
    }).then((views) => {
      this.appPeersManager.saveApiPeers(views);

      for(let i = 0, length = mids.length; i < length; ++i) {
        this.apiUpdatesManager.processLocalUpdate({
          _: 'updateChannelMessageViews',
          channel_id: peerId.toChatId(),
          id: mids[i],
          views: views.views[i].views
        });
      }
    });
  }

  private async notifyAboutMessage(message: MyMessage, options: Partial<{
    fwdCount: number,
    peerReaction: MessagePeerReaction,
    /** the chat's, as {@link getNotifyPeerSettings} gives them: its type's, and whether its sound is off */
    notifySettings: Awaited<ReturnType<AppMessagesManager['getNotifyPeerSettings']>>,
    /** captured when the notification was queued, since the sync is over by the time it's flushed */
    isInitialSync: boolean
  }> = {}) {
    const peerId = this.getMessagePeer(message);

    return this.appNotificationsManager.routeNotification(peerId, {
      message,
      fwdCount: options.fwdCount,
      peerReaction: options.peerReaction,
      peerTypeNotifySettings: options.notifySettings?.peerTypeNotifySettings,
      noSound: options.notifySettings?.soundOff
    }, options.isInitialSync);
  }

  public getScheduledMessagesStorage(peerId: PeerId) {
    return this.scheduledMessagesStorage[peerId] ??= this.createMessageStorage(peerId, 'scheduled');
  }

  public getScheduledMessageByPeer(peerId: PeerId, mid: number) {
    return this.getMessageFromStorage(this.getScheduledMessagesStorage(peerId), mid);
  }

  public async getScheduledMessages(peerId: PeerId) {
    if(!(await this.canSendToPeer(peerId))) return;
    if(this.appPeersManager.isMonoforum(peerId)) return;

    const storage = this.getScheduledMessagesStorage(peerId);
    if(storage.size && this.scheduledMessagesLoaded.has(storage)) {
      return [...storage.keys()];
    }

    return this.apiManager.invokeApiSingle('messages.getScheduledHistory', {
      peer: this.appPeersManager.getInputPeerById(peerId),
      hash: ''
    }).then((historyResult) => {
      if(historyResult._ !== 'messages.messagesNotModified') {
        this.appUsersManager.saveApiUsers(historyResult.users);
        this.appChatsManager.saveApiChats(historyResult.chats);

        const storage = this.getScheduledMessagesStorage(peerId);
        this.saveMessages(historyResult.messages, {storage, isScheduled: true});
        this.scheduledMessagesLoaded.add(storage);
        return [...storage.keys()];
      }

      return [];
    });
  }

  /**
   * A scheduled message asked for again, for the file references of its media. Only the copy kept is
   * renewed: one sent or deleted, or a cache cleared, while the request is on its way is not brought
   * back by its answer, and one edited meanwhile, which came with fresh references of its own, is newer
   * than the answer and stays as it is.
   */
  public async reloadScheduledMessage(peerId: PeerId, mid: number) {
    const storage = this.scheduledMessagesStorage[peerId];
    const message = storage?.get(mid);
    if(!message) {
      return;
    }

    const messagesResult = await this.apiManager.invokeApiSingle('messages.getScheduledMessages', {
      peer: this.appPeersManager.getInputPeerById(peerId),
      id: [getServerMessageId(mid)]
    });
    if(this.scheduledMessagesStorage[peerId] !== storage) {
      return;
    }

    if(messagesResult._ === 'messages.messagesNotModified' || storage.get(mid) !== message) {
      return this.getMessageFromStorage(storage, mid);
    }

    this.appPeersManager.saveApiPeers(messagesResult);
    this.saveMessages(messagesResult.messages, {storage, isScheduled: true});
    return this.getMessageFromStorage(storage, mid);
  }

  public sendScheduledMessages(peerId: PeerId, mids: number[]) {
    return this.apiManager.invokeApi('messages.sendScheduledMessages', {
      peer: this.appPeersManager.getInputPeerById(peerId),
      id: mids.map((mid) => getServerMessageId(mid))
    }).then((updates) => {
      this.apiUpdatesManager.processUpdateMessage(updates);
    });
  }

  // * welcome messages (layer 229)

  public getWelcomeMessagesStorage(peerId: PeerId) {
    return this.welcomeMessagesStorage[peerId] ??= this.createMessageStorage(peerId, 'welcome');
  }

  public getWelcomeMessage(peerId: PeerId, mid: number) {
    return this.getMessageFromStorage(this.getWelcomeMessagesStorage(peerId), mid);
  }

  /** How many welcome messages the chat has; `load` asks the server for the list first. */
  public getWelcomeMessagesCount(peerId: PeerId, load?: boolean): MaybePromise<number> {
    return load ?
      this.getWelcomeMessages(peerId).then((mids) => mids.length) :
      this.getWelcomeMessagesStorage(peerId).size;
  }

  /** How many welcome messages a chat may have (desktop and Android read the same key). */
  public async getWelcomeMessagesLimit() {
    const appConfig = await this.apiManager.getAppConfig();
    return appConfig.ephemeral_welcome_messages_max ?? 5;
  }

  private getWelcomeMessageMid(peerId: PeerId, ephemeralId: number) {
    const channelId = this.appPeersManager.isChannel(peerId) ? peerId.toChatId() : undefined;
    return this.appMessagesIdsManager.generateMessageId(ephemeralId, channelId);
  }

  /** The chat's welcome messages in the order they are sent in, oldest first. */
  public getWelcomeMessagesMids(peerId: PeerId) {
    const storage = this.getWelcomeMessagesStorage(peerId);
    return [...storage.values()]
    .sort((a, b) => (a.date - b.date) || (a.mid - b.mid))
    .map((message) => message.mid);
  }

  /**
   * Layer 229's welcome messages: templates a chat's admins write, which the server sends, as
   * ephemeral messages, to each member who joins. They are kept apart from the chat's history,
   * like desktop's `WelcomeMessages`, and are only ever seen in their own section.
   */
  public getWelcomeMessages(peerId: PeerId): Promise<number[]> {
    return this.apiManager.invokeApiSingleProcess({
      method: 'ephemeral.getWelcomeMessages',
      params: {
        peer: this.appPeersManager.getInputPeerById(peerId),
        hash: this.welcomeMessagesHashes.get(peerId) ?? 0
      },
      processResult: (result) => {
        if(result._ === 'ephemeral.welcomeMessages') {
          this.welcomeMessagesHashes.set(peerId, result.hash);
          const received = new Set(result.messages.map((message) => this.saveWelcomeMessage(message).message.mid));
          const storage = this.getWelcomeMessagesStorage(peerId);
          // a template still uploading is not on the server yet: it stays until its echo comes
          const gone = [...storage.keys()].filter((mid) => {
            return !received.has(mid) && !(storage.get(mid) as Message.message).pFlags.is_outgoing;
          });
          this.removeWelcomeMessages(peerId, gone);
        }

        return this.getWelcomeMessagesMids(peerId);
      }
    });
  }

  private saveWelcomeMessage(message: EphemeralMessage) {
    const peerId = this.getEphemeralPeerId(message);
    const storage = this.getWelcomeMessagesStorage(peerId);
    const existing = this.getMessageFromStorage(storage, this.getWelcomeMessageMid(peerId, message.id));
    const localMessage = this.makeLocalEphemeralMessage(message, peerId, message.id);
    localMessage.pFlags.welcome_template = true;
    // new members get it from the chat itself, whoever wrote it: desktop shows the chat as its
    // sender (`displayFrom`), Android writes the chat into from_id. It also keeps a template a bot
    // admin wrote editable by the other admins, as a bot's own message would not be
    localMessage.from_id = localMessage.peer_id;

    if(existing) {
      this.handleReleasingMessage(existing, storage);
    }

    const stored = this.saveMessage(localMessage, {storage}) as Message.message;
    delete stored.pFlags.unread;
    stored.storageKey = storage.key;
    this.setMessageToStorage(storage, stored);
    return {message: stored, existing};
  }

  /** An update carrying a welcome template: a new one, or a change to one, by any of the admins. */
  private applyWelcomeMessage(message: EphemeralMessage) {
    const {message: stored, existing} = this.saveWelcomeMessage(message);
    if(existing) {
      this.dispatchMessageEditEvent(stored, stored.storageKey);
    } else {
      this.rootScope.dispatchEvent('welcome_message_new', stored);
    }
  }

  private removeWelcomeMessages(peerId: PeerId, mids: number[]) {
    const storage = this.getWelcomeMessagesStorage(peerId);
    const removed = mids.filter((mid) => {
      const message = storage.get(mid);
      if(!message) return false;
      this.handleReleasingMessage(message, storage);
      this.deleteMessageFromStorage(storage, mid);
      return true;
    });

    if(removed.length) {
      this.rootScope.dispatchEvent('welcome_messages_delete', {peerId, mids: removed});
    }

    return removed;
  }

  private editWelcomeMessage(
    message: Message.message,
    text: string,
    options: Parameters<AppMessagesManager['editMessage']>[2],
    inputRichMessage?: InputRichMessage
  ) {
    let entities = options.entities || [];
    if(text && !inputRichMessage) {
      [text, entities] = parseMarkdown(text, entities);
    }

    // a rich template is its own content, as a rich message is in an ordinary edit
    const invoke = () => this.apiManager.invokeApi('ephemeral.editMessage', {
      welcome: true,
      peer: this.appPeersManager.getInputPeerById(message.peerId),
      receiver_id: {_: 'inputUserEmpty'},
      id: getServerMessageId(message.mid),
      invert_media: inputRichMessage ? undefined : options.invertMedia,
      message: inputRichMessage ? undefined : text,
      entities: inputRichMessage ? undefined : this.getInputEntities(entities),
      // there is no `no_webpage` here: the link preview picked in the composer rides as media, as
      // it does when the template is sent
      media: inputRichMessage ? undefined : this.getInputMediaWebPage(options) ?? options.newMedia,
      rich_message: inputRichMessage
    });
    return this.invokeWithRichMessageReferenceRetry(inputRichMessage, invoke).then((updates) => {
      this.apiUpdatesManager.processUpdateMessage(updates);
    }, this.onEditMessageError);
  }

  /**
   * A template still uploading has no server id: deleting it calls its send off, or its echo
   * would bring it back. Returns the ones the server has to delete.
   */
  private cancelUploadingWelcomeMessages(peerId: PeerId, mids: number[]) {
    const storage = this.getWelcomeMessagesStorage(peerId);
    return mids.filter((mid) => {
      const message = storage.get(mid) as Message.message;
      if(!message?.pFlags.is_outgoing) {
        return true;
      }

      this.cancelUploadingEphemeralSend(message);
      return false;
    });
  }

  public deleteWelcomeMessages(peerId: PeerId, mids: number[]) {
    const peer = this.appPeersManager.getInputPeerById(peerId);
    mids = this.cancelUploadingWelcomeMessages(peerId, mids);
    const promises = mids.map((mid) => this.apiManager.invokeApi('ephemeral.deleteWelcomeMessage', {
      peer,
      id: getServerMessageId(mid)
    }));
    this.removeWelcomeMessages(peerId, mids);
    return Promise.all(promises).then(noop);
  }

  public deleteAllWelcomeMessages(peerId: PeerId) {
    const promise = this.apiManager.invokeApi('ephemeral.deleteAllWelcomeMessages', {
      peer: this.appPeersManager.getInputPeerById(peerId)
    });
    const mids = [...this.getWelcomeMessagesStorage(peerId).keys()];
    this.removeWelcomeMessages(peerId, this.cancelUploadingWelcomeMessages(peerId, mids));
    return promise.then(noop);
  }

  public deleteScheduledMessages(peerId: PeerId, mids: number[]) {
    return this.apiManager.invokeApi('messages.deleteScheduledMessages', {
      peer: this.appPeersManager.getInputPeerById(peerId),
      id: mids.map((mid) => getServerMessageId(mid))
    }).then((updates) => {
      this.apiUpdatesManager.processUpdateMessage(updates);
    });
  }

  public getMessageWithReplies(message: Message.message) {
    return getMainGroupedMessage(this.filterMessages(message, (message) => !!(message as Message.message).replies) as Message.message[]);
  }

  /**
   * The message a discussion starts from: the one of its album that carries the replies, else the album's main one.
   * The server may leave `replies` out of a valid root, and tdesktop does not ask for it either
   */
  public getDiscussionRootMessage(message: Message.message) {
    if(message?._ !== 'message') return;
    return this.getMessageWithReplies(message) ||
      getMainGroupedMessage(this.filterMessages(message, (message) => message._ === 'message') as Message.message[]) ||
      message;
  }

  public getMessageWithCommentReplies(message: Message.message) {
    if(message.peerId !== REPLIES_PEER_ID) {
      message = this.getMessageWithReplies(message);
      const replies = message?.replies;
      if(!(replies && replies.pFlags.comments && replies.channel_id.toChatId() !== REPLIES_HIDDEN_CHANNEL_ID)) {
        return;
      }
    }

    return message;
  }

  public isFetchIntervalNeeded(peerId: PeerId) {
    return peerId.isAnyChat() && (
      !this.appChatsManager.isInChat(peerId.toChatId()) ||
      this.appChatsManager.isForum(peerId.toChatId())
    );
  }

  // public async getNewHistory(peerId: PeerId, threadId?: number) {
  //   if(!this.isFetchIntervalNeeded(peerId)) {
  //     return;
  //   }

  //   const historyStorage = this.getHistoryStorage(peerId, threadId);
  //   const slice = historyStorage.history.slice;
  //   if(!slice.isEnd(SliceEnd.Bottom)) {
  //     return;
  //   }

  //   delete historyStorage.maxId;
  //   slice.unsetEnd(SliceEnd.Bottom);

  //   // if there is no id - then request by first id because cannot request by id 0 with backLimit
  //   const historyResult = await this.getHistory({peerId, offsetId: slice[0] ?? 1, limit: 0, backLimit: 50, threadId});
  //   for(let i = 0, length = historyResult.history.length; i < length; ++i) {
  //     this.handleNewMessage(this.getMessageByPeer(peerId, historyResult.history[i]));
  //   }

  //   return {isBottomEnd: historyStorage.history.slice.isEnd(SliceEnd.Bottom)};
  // }

  public getMigration(peerId: PeerId) {
    const next = this.migratedFromTo[peerId];
    const prev = this.migratedToFrom[peerId];
    return next || prev ? {next, prev} : undefined;
  }

  public getHistoryType(peerId: PeerId, {threadId, monoforumPeerId}: GetHistoryTypeOptions = {}) {
    if(monoforumPeerId) return HistoryType.Monoforum;

    if(threadId) {
      if(this.appPeersManager.isBotforum(peerId)) {
        return HistoryType.Topic;
      } else if(peerId.isUser()) {
        return HistoryType.Saved;
      } else if(this.appPeersManager.isForum(peerId)) {
        return HistoryType.Topic;
      } else {
        return HistoryType.Thread;
      }
    } else {
      return HistoryType.Chat;
    }
  }

  public processRequestHistoryOptions(options: RequestHistoryOptions & {backLimit?: number, historyStorage?: HistoryStorage}) {
    options.offsetId ??= 0;
    options.historyType ??= this.getHistoryType(options.peerId, {threadId: options.threadId, monoforumPeerId: options.monoforumThreadId});
    options.searchType ??= getSearchType(options);
    if(options.savedReaction) {
      options.savedReaction = options.savedReaction.filter(Boolean);
      if(!options.savedReaction.length) {
        delete options.savedReaction;
      } else {
        options.inputFilter ??= {_: 'inputMessagesFilterEmpty'};
      }
    }

    if(options.addOffset === undefined) {
      options.addOffset = 0;

      if(options.backLimit) {
        options.addOffset = -options.backLimit;
        options.limit += options.backLimit;
      }
    }

    if(TEST_NO_SAVED && options.historyType === HistoryType.Saved) {
      throw makeError('SAVED_DIALOGS_UNSUPPORTED');
    }

    options.historyStorage ??= options.searchType ?
      this.getSearchStorage(options) :
      this.getHistoryStorage(options.peerId, options.monoforumThreadId || options.threadId);

    return options;
  }

  /**
   * * https://core.telegram.org/api/offsets, offset_id is inclusive
   */
  public getHistory(options: RequestHistoryOptions & {
    backLimit?: number,
    historyStorage?: HistoryStorage,
    fetchIfWasNotFetched?: boolean
  }): Promise<HistoryResult> | HistoryResult {
    this.processRequestHistoryOptions(options);

    const {historyStorage, limit, addOffset, offsetId, offsetPeerId, needRealOffsetIdOffset} = options;

    const isPeerRestrictedPromise = options.peerId ?
      this.appPeersManager.isPeerRestricted(options.peerId) :
      false;
    if(isPeerRestrictedPromise instanceof Promise) {
      return isPeerRestrictedPromise.then(() => this.getHistory(options));
    } else if(isPeerRestrictedPromise) {
      // * nothing to show, and nothing of it kept in the storage: marked as all of the history, the first page loaded
      // * once the chat can be shown (sensitive content allowed, the age confirmed) would stand for all of it
      return {
        count: 0,
        history: [],
        isEnd: {top: true, bottom: true, both: true},
        offsetIdOffset: 0
      };
    }

    const getPossibleSlice = () => {
      let haveSlice: ReturnType<SlicedArray<any>['sliceMe']>
      if(historyStorage.searchHistory) {
        haveSlice = historyStorage.searchHistory.sliceMe(offsetId ? `${offsetPeerId}_${offsetId}` : undefined, addOffset, limit);
      } else {
        haveSlice = historyStorage.history.sliceMe(offsetId, addOffset, limit);
      }

      return haveSlice;
    };

    const isThreadTemporary = options.threadId && isTempId(options.threadId);

    const willFill = options.fetchIfWasNotFetched && !historyStorage.wasFetched && !isThreadTemporary;

    // * an offset newer than the newest of the slice it falls on, when that slice does not reach the newest of all:
    // * what lies between them is not known (the slice holds what is older), and is loaded
    const isOffsetKnown = () => {
      if(!offsetId || historyStorage.searchHistory) {
        return true;
      }

      const found = historyStorage.history.findSliceOffset(offsetId);
      return !!found && (found.offset > 0 || found.slice.isEnd(SliceEnd.Bottom));
    };

    const haveSlice = getPossibleSlice();
    if(
      !willFill &&
      haveSlice &&
      // * a slice whose total is unknown (never fetched, or invalidated since) is loaded again
      typeof(historyStorage.count) === 'number' &&
      (haveSlice.slice.length === limit || (haveSlice.fulfilled & SliceEnd.Both) === SliceEnd.Both) &&
      (!needRealOffsetIdOffset || haveSlice.slice.isEnd(SliceEnd.Bottom)) &&
      isOffsetKnown()
    ) {
      return {
        count: historyStorage.count,
        history: Array.from(haveSlice.slice),
        isEnd: haveSlice.slice.getEnds(),
        offsetIdOffset: haveSlice.offsetIdOffset,
        messages: options.isCacheableSearch ? haveSlice.slice.map((str) => this.getMessageByPeer(+str.split('_')[0], +str.split('_')[1])) : undefined
      };
    }

    if(isThreadTemporary) {
      const first = historyStorage.history.first;
      first.setEnd(SliceEnd.Both);

      const slice = first.slice(0, 0);
      slice.setEnd(SliceEnd.Both);

      return {
        count: 0,
        history: Array.from(slice),
        isEnd: slice.getEnds(),
        offsetIdOffset: 0
      };
    }

    return this.fillHistoryStorage(
      options as Modify<typeof options, {historyStorage: HistoryStorage}>
    ).then((historyResult) => {
      if(options.searchType === 'uncached') {
        // const migration = this.getMigration(options.peerId);
        // if(migration) {
        //   const excludeMid = this.appMessagesIdsManager.generateMessageId(1, migration.next || options.peerId);
        //   const idx = f.indexOf(excludeMid);
        //   if(idx !== -1) {
        //     f.splice(idx, 1);
        //   }
        // }

        const mids = historyResult.messages.map((message) => message.mid);

        return {
          count: (historyResult as MessagesMessages.messagesMessagesSlice).count ?? historyStorage.count,
          history: mids,
          isEnd: historyStorage.history.slice.getEnds(),
          offsetIdOffset: (historyResult as MessagesMessages.messagesMessagesSlice)?.offset_id_offset || 0,
          nextRate: (historyResult as MessagesMessages.messagesMessagesSlice)?.next_rate,
          messages: historyResult.messages as MyMessage[],
          flood: (historyResult as MessagesMessages.messagesMessagesSlice)?.search_flood
        };
      }

      const slice = getPossibleSlice();
      const f = slice?.slice || historyStorage.history.constructSlice();
      const isEnd = f.getEnds();
      let offsetIdOffset: number;
      if(needRealOffsetIdOffset) {
        offsetIdOffset = (historyResult as MessagesMessages.messagesMessagesSlice).offset_id_offset || 0;
      } else {
        offsetIdOffset = slice?.offsetIdOffset || historyStorage.count;
      }

      return {
        count: historyStorage.count,
        history: Array.from(f),
        isEnd,
        offsetIdOffset,
        messages: options.isCacheableSearch ? f.map((v) => this.getMessageByPeer(v.split('_')[0].toPeerId(), +v.split('_')[1])) : undefined
      };
    });
  }

  // * a page that comes without a count (`messages.messages`) is the whole of what was asked for
  private getHistoryResultCount(historyResult: Exclude<MessagesMessages, MessagesMessages.messagesMessagesNotModified>) {
    return (historyResult as MessagesMessages.messagesMessagesSlice).count ?? historyResult.messages.length;
  }

  /**
   * The server's count is taken as it is. A page without one (`messages.messages`) is the whole history when it reaches
   * both of its ends (a page asked from the newest message must also have come back shorter than asked: the ends of
   * one without an offset are taken from its own length): its length is the total. Any other page neither sets its
   * length as the total nor lowers a known one
   */
  private getHistoryStorageCountFromResult(
    historyStorage: HistoryStorage,
    historyResult: Exclude<MessagesMessages, MessagesMessages.messagesMessagesNotModified>,
    options: Pick<RequestHistoryOptions, 'offsetId' | 'addOffset' | 'limit'>,
    reachesBothEnds: boolean
  ) {
    const serverCount = (historyResult as MessagesMessages.messagesMessagesSlice).count;
    if(typeof(serverCount) === 'number') {
      return serverCount;
    }

    const {length} = historyResult.messages;
    const fromNewest = !options.offsetId && !options.addOffset;
    if(reachesBothEnds && (!fromNewest || length < options.limit)) {
      return length;
    }

    const knownCount = historyStorage.count;
    return typeof(knownCount) === 'number' ? Math.max(knownCount, length) : null;
  }

  public isHistoryResultEnd({
    historyResult,
    limit,
    addOffset,
    offsetId,
    offsetPeerId,
    inputFilter,
    peerId
  }: {
    historyResult: Exclude<MessagesMessages, MessagesMessages.messagesMessagesNotModified>,
  } & Pick<RequestHistoryOptions, 'limit' | 'addOffset' | 'offsetId' | 'offsetPeerId' | 'peerId' | 'inputFilter'>) {
    const {offset_id_offset, messages} = historyResult as MessagesMessages.messagesMessagesSlice;

    const mids = messages.map(({mid}) => mid);

    const count = (historyResult as MessagesMessages.messagesMessagesSlice).count || messages.length;

    const topWasMeantToLoad = addOffset < 0 ? limit + addOffset : limit;
    const bottomWasMeantToLoad = Math.abs(addOffset);

    // * means global search
    // * have to reset offsetId, because messages aren't sorted and can be loaded only from the top
    if(!peerId && inputFilter) {
      offsetId = 0;
    }

    let offsetIdOffset = offset_id_offset;
    let isTopEnd = false, isBottomEnd = !offsetId;
    let topLoaded = messages.length, bottomLoaded = 0;
    let isOffsetIncluded = false;

    const serverOffsetId = offsetId && getServerMessageId(offsetId);
    if(serverOffsetId) {
      let i = 0;
      for(const length = mids.length; i < length; ++i) {
        if(offsetId > mids[i]) {
          break;
        }
      }

      isOffsetIncluded = mids.includes(offsetId);
      topLoaded = messages.length - i;
      bottomLoaded = i;
    }

    // offsetIdOffset = undefined;

    // if(offsetIdOffset === undefined && !bottomWasMeantToLoad) {
    //   offsetIdOffset = 0;
    // }

    if(offsetIdOffset !== undefined) {
      isTopEnd = offsetIdOffset >= (count - topWasMeantToLoad) || count < topWasMeantToLoad;
      isBottomEnd = !offsetIdOffset || (addOffset < 0 && (offsetIdOffset + addOffset) <= 0);
    } else if(serverOffsetId) {
      if(topWasMeantToLoad) isTopEnd = topLoaded < topWasMeantToLoad;
      if(bottomWasMeantToLoad) isBottomEnd = bottomLoaded < bottomWasMeantToLoad;

      if(isTopEnd || isBottomEnd) {
        offsetIdOffset = isTopEnd ? count - topLoaded : bottomLoaded - +isOffsetIncluded;
      }
    } else if(messages.length >= count) {
      isTopEnd = true;
      isBottomEnd = true;
    }

    offsetIdOffset ??= 0;

    return {
      count,
      offsetIdOffset,
      isTopEnd,
      isBottomEnd,
      mids,
      topWasMeantToLoad,
      bottomWasMeantToLoad,
      topLoaded,
      bottomLoaded
    };
  }

  public mergeHistoryResult(options: RequestHistoryOptions & {
    slicedArray: SlicedArray<number>,
    historyResult: Parameters<AppMessagesManager['isHistoryResultEnd']>[0]['historyResult'],
    historyStorage?: HistoryStorage
  }) {
    const {
      slicedArray,
      historyResult,
      offsetId,
      addOffset,
      peerId,
      historyStorage
    } = options;

    const searchSlicedArray = historyStorage?.searchHistory;
    const {messages} = historyResult as MessagesMessages.messagesMessagesSlice;
    const isEnd = this.isHistoryResultEnd(options);
    const {count, offsetIdOffset, mids} = isEnd;
    const migration = this.getMigration(peerId);

    // * the group's newest message in a list of media, whose page waits apart for the supergroup's part to reach it
    let unjoinedMigrationMid: number;
    if(migration && historyStorage && historyStorage.type !== 'replies') {
      if(migration.prev) {
        if(options.migrationJoinMid && mids.length) {
          mids.push(options.migrationJoinMid);
        }

        isEnd.isTopEnd = false;
      } else if(migration.next) {
        if(isEnd.isBottomEnd) {
          // * the history goes on into the group's after the supergroup's message 1; a list of media, after the
          // * supergroup's oldest message in it, when its part has been loaded to the end
          const joinMid = options.migrationJoinMid ?? (options.inputFilter ?
            undefined :
            this.appMessagesIdsManager.generateMessageId(1, migration.next.toChatId()));
          if(joinMid) {
            mids.unshift(joinMid);
          } else {
            unjoinedMigrationMid = mids[0];
          }

          isEnd.isBottomEnd = false;
        }
      }
    }

    // * add bound manually.
    // * offset_id will be inclusive only if there is 'add_offset' <= -1 (-1 - will only include the 'offset_id')
    // * check that offset_id is not 0
    if(
      !FETCH_TARGETED_MESSAGE &&
      offsetId &&
      getServerMessageId(offsetId) &&
      !mids.includes(offsetId) &&
      offsetIdOffset <= count &&
      (addOffset || 0) >= 0 && // ! warning
      !searchSlicedArray &&
      !!historyStorage.history.findSlice(offsetId)
    ) {
      let i = 0;
      for(const length = mids.length; i < length; ++i) {
        if(offsetId > mids[i]) {
          break;
        }
      }

      mids.splice(i, 0, offsetId);
    }

    let slice: Slice<any>, hadSlice: boolean;
    if(!count) {
      slice = slicedArray.slice;
      hadSlice = true;
    } else if(searchSlicedArray) {
      let full = messages.map((message) => `${(message as Message.message).peerId}_${message.mid}`) as `${PeerId}_${number}`[];
      full = full.filter((str) => !searchSlicedArray.first.includes(str));
      slice = searchSlicedArray.insertSlice(full);
      hadSlice = !!slice;
    } else {
      slice = slicedArray.insertSlice(mids);
      hadSlice = !!slice;
      slice ||= slicedArray.slice;

      // * a search storage keeps track of its messages: an edit or a deletion finds it through them, and
      // * without the mark an edited message would be inserted a second time
      if(hadSlice && historyStorage?.onMidInsertion) {
        mids.forEach(historyStorage.onMidInsertion);
      }
    }

    if(hadSlice) {
      if(isEnd.isTopEnd) {
        slice.setEnd(SliceEnd.Top);
      }

      if(isEnd.isBottomEnd) {
        slice.setEnd(SliceEnd.Bottom);
      }

      // * "You joined this channel" goes into the page that holds the place the account joined at, between two posts
      if(historyStorage?.awaitsChannelJoined && slice.length) {
        this.insertChannelJoinedService(peerId, historyStorage, slice);
      }
    }

    return {slice, mids, messages, unjoinedMigrationMid, ...isEnd};
  }

  private async fillHistoryStorage(options: RequestHistoryOptions & {
    historyStorage: HistoryStorage,
    recursion?: boolean,
    cutoffAttempt?: number
  }): Promise<Exclude<MessagesMessages, MessagesMessages.messagesMessagesNotModified>> {
    const {
      offsetId,
      historyStorage,
      inputFilter,
      recursion       // save before setting
    } = options;

    options.recursion = true;

    let {peerId} = options;

    const wasMaxId = historyStorage.maxId;
    const middleware = this.middleware.get();
    let migration = this.getMigration(peerId);

    let requestPeerId = peerId;
    if(offsetId && migration?.prev && getServerMessageId(offsetId) === offsetId) {
      requestPeerId = migration.prev;
    }

    if(peerId) {
      peerId = options.peerId = this.appPeersManager.getPeerMigratedTo(peerId) || peerId;
    }

    const isRequestingLegacy = requestPeerId !== peerId;
    const isRequestingGlobalCacheable = options.searchType === 'cached' && options.isCacheableSearch;
    if(isRequestingGlobalCacheable && historyStorage.nextRate) {
      const last = historyStorage.searchHistory.last;
      const [peerId, mid] = last[last.length - 1].split('_');
      // * the key already holds the mid, don't look up a message that can be gone by now
      options.offsetId = +mid;
      options.offsetPeerId = peerId.toPeerId();
      options.nextRate = historyStorage.nextRate;
    }

    const channelCutoffGeneration = this.getChannelAvailableMinIdGeneration(requestPeerId);
    const historyResult = await this.requestHistory({
      ...options,
      peerId: requestPeerId
    });

    if(!middleware()) {
      return;
    }
    const cutoffAttempt = options.cutoffAttempt || 0;
    if(
      channelCutoffGeneration !== this.getChannelAvailableMinIdGeneration(requestPeerId) &&
      cutoffAttempt < CHANNEL_CUTOFF_RETRY_LIMIT
    ) {
      return this.fillHistoryStorage({...options, recursion, cutoffAttempt: cutoffAttempt + 1});
    }

    if(isRequestingGlobalCacheable) {
      historyStorage.nextRate = (historyResult as MessagesMessages.messagesMessagesSlice).next_rate;
    }

    const mergedResult = this.mergeHistoryResult({
      ...options,
      slicedArray: historyStorage.history,
      historyResult,
      peerId: requestPeerId
    });

    historyStorage.wasFetched = true;

    const {
      isBottomEnd,
      isTopEnd,
      slice,
      messages,
      topWasMeantToLoad,
      bottomWasMeantToLoad,
      topLoaded,
      bottomLoaded,
      unjoinedMigrationMid
    } = mergedResult;

    // * before the other part of a migrated chat adds its messages to the page. A page that came whole has no place
    // * from the server: it is as many of its messages as are not older than the offset
    const pageCount = this.getHistoryResultCount(historyResult);
    const pageOffsetIdOffset = (historyResult as MessagesMessages.messagesMessagesSlice).offset_id_offset ??
      (offsetId && (historyResult as MessagesMessages.messagesMessagesSlice).count === undefined ?
        messages.filter((message) => message.mid >= offsetId).length :
        0);

    if(!isRequestingLegacy) {
      historyStorage.count = this.getHistoryStorageCountFromResult(historyStorage, historyResult, options, isTopEnd && isBottomEnd);
    }

    if(!inputFilter) for(let i = 0, length = messages.length; i < length; ++i) {
      const message = messages[i] as MyMessage;
      if(this.mergeReplyKeyboard(historyStorage, message)) {
        this.rootScope.dispatchEvent('history_reply_markup', {peerId});
      }
    }

    if(!inputFilter && isBottomEnd) {
      const newMaxId = slice[0];

      if(historyStorage.maxId === wasMaxId) {
        const first = historyStorage.history.first;
        if(first !== slice) {
          // * what the slice held of the server's is stale; a message still being sent there is the client's own and
          // * newer than the page: it stays at the page's newest end, as on a send into the loaded chat - the chat's
          // * newest message, as the send made it (setDialogTopMessage), for the max id below. An ephemeral media's
          // * placeholder never becomes the chat's last message (beforeMessageSending's keepOutOfDialog): at the newest
          // * end it would, so it goes with the slice
          const messagesStorage = this.getHistoryMessagesStorage(peerId);
          const sending = first.filter((mid) => {
            if(mid <= newMaxId) return false;
            const message = this.getMessageFromStorage(messagesStorage, mid);
            return !!message?.pFlags.is_outgoing && !this.isEphemeralMessage(message);
          });

          historyStorage.history.deleteSlice(first);
          if(sending.length) {
            slice.splice(0, 0, ...sending);
          }
        }

        if(historyStorage.maxId !== newMaxId) {
          historyStorage._maxId = slice[0]; // ! WARNING

          if(!options.previewOnly) {
            // when top_message is deleted but cached
            this.reloadConversation(peerId);
          }
        }
      }
    }

    // * a result that is not the bottom end still extends the bottom-end slice upward when it
    // * overlaps its top (insertSlice unshifts the newer mids), so the stored top has to follow
    const first = historyStorage.history?.first;
    if(!inputFilter && first?.isEnd(SliceEnd.Bottom) && first[0] > historyStorage.maxId) {
      historyStorage._maxId = first[0];

      if(!options.previewOnly) {
        this.reloadConversation(peerId);
      }
    }

    // * load grouped missing messages (only once per recursion)
    if(!inputFilter && !recursion) {
      const firstMessage = messages[0] as Message.message;
      const lastMessage = messages[messages.length - 1] as Message.message;

      // * erase unfilled grouped messages if they're last elements in their history slices (`messages` newest first) -
      // * at an edge the slice does not know to be the history's end, which nothing goes on past
      const eraseUnfilledGroupedMessages = (bottom: boolean, messages: Message.message[]) => {
        const messagesSlice = (bottom ? messages : messages.slice().reverse()).slice(0, MESSAGES_ALBUM_MAX_SIZE);
        const groupedIds = messagesSlice.map((message) => message.grouped_id);
        const slice = messagesSlice[0] && historyStorage.history.findSlice(messagesSlice[0].mid);
        if(
          groupedIds[0] &&
          groupedIds[0] !== groupedIds[MESSAGES_ALBUM_MAX_SIZE - 1] &&
          slice &&
          slice.index === (bottom ? 0 : slice.slice.length - 1) &&
          !slice.slice.isEnd(bottom ? SliceEnd.Bottom : SliceEnd.Top)
        ) {
          messagesSlice.forEach((message) => {
            if(message.grouped_id === groupedIds[0]) {
              historyStorage.history.delete(message.mid);
            }
          });
        }
      };

      const fillBottom = !isBottomEnd && !!firstMessage?.grouped_id;
      const fillTop = !isTopEnd && !!lastMessage?.grouped_id && lastMessage.grouped_id !== firstMessage?.grouped_id;

      // * the albums at the edges of the page, which may go on past them, are left out of it rather than loaded whole by
      // * second requests first (`leaveOutEdgeAlbums`): the page waited for those, and so did the first screen of a chat
      // * opened from the server. They come with the next pages. When one holds the message asked for, or they are all
      // * of the page, both are loaded whole as before: the request for one takes in part of the other again
      const edgeGroupedIds = [fillBottom && firstMessage.grouped_id, fillTop && lastMessage.grouped_id].filter(Boolean);
      const inEdgeAlbums = messages.filter((message) => edgeGroupedIds.includes((message as Message.message).grouped_id));
      const leaveOut = options.leaveOutEdgeAlbums &&
        inEdgeAlbums.length < messages.length &&
        !inEdgeAlbums.some((message) => message.mid === offsetId);

      const fillMissingGroupedMessages = async(bottom: boolean) => {
        if(!middleware()) {
          return;
        }

        const {
          isEnd,
          history,
          messages = history.map((mid) => this.getMessageByPeer(peerId, mid))
        } = await this.getHistory({
          ...options,
          offsetId: (bottom ? firstMessage : lastMessage).mid,
          limit: (MESSAGES_ALBUM_MAX_SIZE + 1) * 2,
          addOffset: -(MESSAGES_ALBUM_MAX_SIZE + 1)
        });

        if(!middleware()) {
          return;
        }

        if(!isEnd[bottom ? 'bottom' : 'top']) {
          eraseUnfilledGroupedMessages(bottom, messages as Message.message[]);
        }
      };

      if(fillBottom) {
        if(leaveOut) eraseUnfilledGroupedMessages(true, messages as Message.message[]);
        else await fillMissingGroupedMessages(true);
      }

      if(fillTop) {
        if(leaveOut) eraseUnfilledGroupedMessages(false, messages as Message.message[]);
        else await fillMissingGroupedMessages(false);
      }
    }
    // * grouped end

    if(options.threadId) {
      if(isTopEnd && options.historyType === HistoryType.Thread) {
        const last = historyStorage.history.last;
        const firstMessage = this.getMessageByPeer(peerId, options.threadId/* last[last.length - 1] */) as Message.message;
        const message = this.getDiscussionRootMessage(firstMessage);
        // * the root is gone (deleted, or not loaded): the thread starts with its first reply
        if(!message) {
          return historyResult;
        }

        const threadServiceMid = this.generateThreadServiceStartMessage(message);
        const mids = this.getMidsByMessage(message);
        const addSlice = [
          threadServiceMid,
          ...mids.sort((a, b) => b - a)
        ];

        // * shouldn't happen, but just in case
        forEachReverse(addSlice, (mid, idx, arr) => {
          if(last.includes(mid)) {
            arr.splice(idx, 1);
          }
        });

        const lastLength = last.length;
        if(last.isEnd(SliceEnd.Top) && lastLength) {
          addSlice.unshift(last[lastLength - 1]);
        }

        historyStorage.history.insertSlice(addSlice);

        this.log('inserted thread service start message', peerId, options.threadId, threadServiceMid);
      }

      return historyResult;
    }

    // * support migrated chats
    // * if found migrated chat during the load
    migration ??= this.getMigration(peerId);

    // * only a page that came short of the older side ran out of the supergroup's: one given more of the older ones
    // * than asked (nothing newer to give) holds none of its oldest, and has nothing to take from the group's
    if(migration?.prev && topLoaded < topWasMeantToLoad && !isTopEnd) {
      const toLoad = topWasMeantToLoad - topLoaded;
      // * a list of media goes on into the group's after the supergroup's oldest message there: the last of the
      // * supergroup's in the slice that holds the page (or the message an empty page was asked from) - the slice may
      // * run on into the group's already
      let migrationJoinMid: number;
      if(inputFilter) {
        const supergroupSlice = messages.length ?
          slice :
          (offsetId ? historyStorage.history.findSlice(offsetId)?.slice : undefined);
        for(let i = (supergroupSlice?.length ?? 0) - 1; i >= 0 && migrationJoinMid === undefined; --i) {
          if(!isLegacyMessageId(supergroupSlice[i])) migrationJoinMid = supergroupSlice[i];
        }
      }

      const migratedResult = await this.fillHistoryStorage({
        ...options,
        peerId: migration.prev,
        offsetId: 0,
        limit: toLoad,
        addOffset: 0,
        migrationJoinMid
      });

      historyResult.messages.push(...migratedResult.messages);

      const migratedResultCount = this.getHistoryResultCount(migratedResult);
      (historyResult as MessagesMessages.messagesMessagesSlice).count = pageCount + migratedResultCount;
    }/*  else if(migration?.prev && inputFilter) {
      const migratedResult = await this.requestHistory({
        ...options,
        peerId: migration.prev,
        offsetId: 0,
        limit: 1
      });

      const migratedResultCount = (migratedResult as MessagesMessages.messagesMessagesSlice).count ?? migratedResult.messages.length;
      (historyResult as MessagesMessages.messagesMessagesSlice).count = ((historyResult as MessagesMessages.messagesMessagesSlice).count || 0) + migratedResultCount;

      const offsetIdOffset = (historyResult as MessagesMessages.messagesMessagesSlice).offset_id_offset || 0;
      (historyResult as MessagesMessages.messagesMessagesSlice).offset_id_offset = offsetIdOffset + migratedResultCount;
    } */ else if((migration?.next || isRequestingLegacy) && bottomWasMeantToLoad !== bottomLoaded && !isBottomEnd) {
      const toLoad = bottomWasMeantToLoad - bottomLoaded;
      const migratedResult = await this.fillHistoryStorage({
        ...options,
        offsetId: this.appMessagesIdsManager.generateMessageId(1, peerId.toChatId()),
        limit: toLoad,
        addOffset: -toLoad,
        // * the supergroup's oldest page of a list of media, which the group's page waits for
        migrationJoinMid: unjoinedMigrationMid
      });

      historyResult.messages.unshift(...migratedResult.messages);

      const migratedResultCount = this.getHistoryResultCount(migratedResult);
      (historyResult as MessagesMessages.messagesMessagesSlice).count = pageCount + migratedResultCount;

      (historyResult as MessagesMessages.messagesMessagesSlice).offset_id_offset = pageOffsetIdOffset + migratedResultCount;
    } else if(migration && inputFilter && !recursion) {
      const migratedResult = await this.requestHistory({
        ...options,
        peerId: isRequestingLegacy ? peerId : migration.prev,
        offsetId: 0,
        limit: 1
      });

      const migratedResultCount = this.getHistoryResultCount(migratedResult);
      (historyResult as MessagesMessages.messagesMessagesSlice).count = pageCount + migratedResultCount;

      // * the group's messages are counted from the newest after all of the supergroup's
      if(isRequestingLegacy) {
        (historyResult as MessagesMessages.messagesMessagesSlice).offset_id_offset = pageOffsetIdOffset + migratedResultCount;
      }
    }

    if(!middleware()) {
      return;
    }

    // * a list of media runs through both parts, and is counted through them (the media viewer's places)
    if(migration && inputFilter && !recursion) {
      historyStorage.count = (historyResult as MessagesMessages.messagesMessagesSlice).count;
    }
    // * migration end

    // * fill grouped messages when loading tags history
    if(inputFilter && options.savedReaction) {
      const differentGroupedMessages = historyResult.messages.filter((message) => (message as Message.message).grouped_id) as Message.message[];
      await Promise.all(differentGroupedMessages.map((message) => {
        return this.getHistory({
          peerId: message.peerId,
          offsetId: message.mid,
          limit: (MESSAGES_ALBUM_MAX_SIZE + 1) * 2,
          addOffset: -(MESSAGES_ALBUM_MAX_SIZE + 1)
        });
      }));
      if(!middleware()) {
        return;
      }
    }

    return historyResult;
  }

  /** How many free public post searches are left, and whether this query is one of them */
  public checkSearchPostsFlood(query: string) {
    return this.apiManager.invokeApi('channels.checkSearchPostsFlood', {query});
  }

  public requestHistory(
    requestOptions: RequestHistoryOptions,
    overwrite = false
  ): Promise<Exclude<MessagesMessages, MessagesMessages.messagesMessagesNotModified>> {
    let {
      peerId,
      offsetId = 0,
      limit = 50,
      addOffset = 0,
      offsetDate = 0,
      threadId = 0,
      monoforumThreadId,

      offsetPeerId,
      nextRate,
      folderId,
      query,
      inputFilter,
      minDate,
      maxDate,
      historyType = this.getHistoryType(peerId, {threadId}),
      chatType,
      communityId,
      fromPeerId,
      savedReaction,
      isPublicHashtag,
      isPublicPosts,
      allowStars,
      previewOnly
    } = requestOptions;
    const fetchTargetedMessage = FETCH_TARGETED_MESSAGE && !addOffset;
    if(fetchTargetedMessage) {
      addOffset = -1;
      limit += 1;
    }

    const offsetMessage = offsetId && this.getMessageByPeer(offsetPeerId || peerId, offsetId);
    offsetPeerId ??= offsetMessage?.peerId;

    offsetId = getServerMessageId(offsetId) || 0;
    threadId = historyType === HistoryType.Saved ? threadId : (getServerMessageId(threadId) || 0);

    minDate = minDate ? minDate / 1000 | 0 : 0;
    maxDate = maxDate ? maxDate / 1000 | 0 : 0;

    let options: MessagesGetReplies | MessagesGetHistory | MessagesSearch | MessagesSearchGlobal | MessagesGetSavedHistory | ChannelsSearchPosts;
    let method: 'messages.getReplies' | 'messages.getHistory' | 'messages.search' | 'messages.searchGlobal' | 'messages.getSavedHistory' | 'channels.searchPosts';
    const commonOptions = {
      peer: this.appPeersManager.getInputPeerById(peerId),
      offset_id: offsetId,
      offset_date: offsetDate,
      add_offset: addOffset,
      limit,
      max_id: 0,
      min_id: 0,
      hash: 0
    };

    if(savedReaction) {
      inputFilter ??= {_: 'inputMessagesFilterEmpty'};
    }

    if(isPublicHashtag || isPublicPosts) {
      const searchOptions: ChannelsSearchPosts = {
        ...commonOptions,
        offset_rate: nextRate,
        offset_peer: this.appPeersManager.getInputPeerById(offsetPeerId)
      };
      if(isPublicHashtag) {
        searchOptions.hashtag = query.slice(1)
      } else {
        searchOptions.query = query
        searchOptions.allow_paid_stars = allowStars
      }

      method = 'channels.searchPosts';
      options = searchOptions;
    // The call log is the one peerless `messages.search`: the server answers
    // `inputMessagesFilterPhoneCalls` over `inputPeerEmpty` with the whole
    // history of calls, and `messages.searchGlobal` has no such index. Every
    // client loads the Calls list this way (tdesktop
    // calls_box_controller.cpp:552, Android CallLogActivity.java:1322).
    } else if(inputFilter && (peerId || inputFilter._ === 'inputMessagesFilterPhoneCalls') && !communityId && !nextRate && folderId === undefined/*  || !query */) {
      const savedPeerIdInput = monoforumThreadId ?
        this.appPeersManager.getInputPeerById(monoforumThreadId) :
        historyType === HistoryType.Saved ?
          this.appPeersManager.getInputPeerById(threadId) :
          undefined;

      const searchOptions: MessagesSearch = {
        ...commonOptions,
        q: query || '',
        filter: inputFilter as any as MessagesFilter,
        min_date: minDate,
        max_date: maxDate,
        top_msg_id: historyType === HistoryType.Saved ? undefined : threadId,
        saved_peer_id: savedPeerIdInput,
        from_id: fromPeerId ? this.appPeersManager.getInputPeerById(fromPeerId) : undefined,
        saved_reaction: savedReaction
      };

      method = 'messages.search';
      options = searchOptions;
    } else if(inputFilter) {
      const searchGlobalOptions: MessagesSearchGlobal = {
        ...commonOptions,
        q: query || '',
        filter: inputFilter as any as MessagesFilter,
        min_date: minDate,
        max_date: maxDate,
        offset_rate: nextRate,
        offset_peer: this.appPeersManager.getInputPeerById(offsetPeerId),
        folder_id: communityId ? undefined : folderId,
        community: communityId ? this.appChatsManager.getChannelInput(communityId) : undefined,
        users_only: chatType === 'users' || undefined,
        groups_only: chatType === 'groups' || undefined,
        broadcasts_only: chatType === 'channels' || undefined
      };

      method = 'messages.searchGlobal';
      options = searchGlobalOptions;
    } else if(historyType === HistoryType.Thread || historyType === HistoryType.Topic) {
      const getRepliesOptions: MessagesGetReplies = {
        ...commonOptions,
        msg_id: threadId
      };

      method = 'messages.getReplies';
      options = getRepliesOptions;
    } else if(historyType === HistoryType.Monoforum) {
      const getSavedHistoryOptions: MessagesGetSavedHistory = {
        ...commonOptions,
        parent_peer: this.appPeersManager.getInputPeerById(peerId),
        peer: this.appPeersManager.getInputPeerById(monoforumThreadId)
      };

      method = 'messages.getSavedHistory';
      options = getSavedHistoryOptions;
    } else if(historyType === HistoryType.Saved) {
      const getSavedHistoryOptions: MessagesGetSavedHistory = {
        ...commonOptions,
        peer: this.appPeersManager.getInputPeerById(threadId)
      };

      method = 'messages.getSavedHistory';
      options = getSavedHistoryOptions;
    } else {
      const getHistoryOptions: MessagesGetHistory = {
        ...commonOptions
      };

      method = 'messages.getHistory';
      options = getHistoryOptions;
    }

    const cutoffGeneration = peerId ?
      this.getChannelAvailableMinIdGeneration(peerId) :
      this.getChannelAvailableMinIdGeneration();
    const hasCutoffChanged = () => cutoffGeneration !== (peerId ?
      this.getChannelAvailableMinIdGeneration(peerId) :
      this.getChannelAvailableMinIdGeneration());

    return this.apiManager.invokeApiSingleProcess({
      method,
      params: options,
      options: {
        // timeout: APITIMEOUT,
        noErrorBox: true,
        overwrite
      },
      processResult: (historyResult) => {
        assumeType<Exclude<MessagesMessages, MessagesMessages.messagesMessagesNotModified>>(historyResult);
        if(hasCutoffChanged()) return this.requestHistory(requestOptions, true);
        if(DEBUG) {
          this.log('requestHistory result:', peerId, copy(historyResult), offsetId, limit, addOffset);
        }

        const {messages} = historyResult;

        this.saveApiResult(historyResult);

      // Mirror `pFlags.pinned` onto messages returned by a pinned-filter
      // query. `onUpdatePinnedMessages` only fires for *changes* the server
      // pushes during this session; messages already pinned before the
      // session started would otherwise stay flagless in the regular
      // history storage, conflicting with later writes of the same
      // message and breaking call sites that read `message.pFlags.pinned`
      // (e.g. the bubble context menu's Pin/Unpin choice).
        if(inputFilter?._ === 'inputMessagesFilterPinned' && messages.length) {
          const channelId = this.appPeersManager.isChannel(peerId) ? peerId.toChatId() : undefined;
          const storage = this.getHistoryMessagesStorage(peerId);
          for(const message of messages) {
            if(!message || message._ === 'messageEmpty') continue;
            const mid = this.appMessagesIdsManager.generateMessageId(message.id, channelId);
            const stored = storage.get(mid) as Message.message;
            if(stored && !stored.pFlags.pinned) {
              this.modifyMessage(stored, (m) => {
                m.pFlags.pinned = true;
              }, storage);
            }
          }
        }

        if('pts' in historyResult) {
          this.apiUpdatesManager.addChannelState(peerId.toChatId(), historyResult.pts);
        }

        let length = messages.length,
          count = (historyResult as MessagesMessages.messagesMessagesSlice).count;
        if(length && !messages[length - 1]) {
          messages.splice(length - 1, 1);
          length--;
          count--;
        }

        return historyResult;
      },
      processError: (error: ApiError) => {
        switch(error.type) {
          case 'CHANNEL_PRIVATE':
            if(previewOnly) {
              break;
            }

            let channel = this.appChatsManager.getChat(peerId.toChatId());
            if(channel._ === 'channel') {
              channel = {
                _: 'channelForbidden',
                id: channel.id,
                access_hash: channel.access_hash,
                title: channel.title,
                pFlags: channel.pFlags
              };
            }

            this.appChatsManager.saveApiChats([channel]);

            this.apiUpdatesManager.processLocalUpdate({
              _: 'updateChannel',
              channel_id: channel.id
            });
            break;
        }

        throw error;
      }
    });
  }

  private settleSingleMessageRequests(
    requests: Map<number, CancellablePromise<Message.message | Message.messageService>>
  ) {
    for(const [mid, promise] of requests) {
      promise.resolve(this.generateEmptyMessage(mid));
    }
    requests.clear();
  }

  private clearSingleMessageRequests() {
    const peerIds = new Set([
      ...this.needSingleMessages.keys(),
      ...this.inFlightSingleMessages.keys()
    ]);
    for(const peerId of peerIds) this.clearSingleMessageRequestsForPeer(peerId);
    this.fetchSingleMessagesPromise = undefined;
  }

  private clearSingleMessageRequestsForPeer(peerId: PeerId) {
    const queued = this.needSingleMessages.get(peerId);
    if(queued) {
      this.needSingleMessages.delete(peerId);
      this.settleSingleMessageRequests(queued);
    }

    const inFlight = this.inFlightSingleMessages.get(peerId);
    if(!inFlight) return;
    this.inFlightSingleMessages.delete(peerId);
    for(const requests of inFlight) this.settleSingleMessageRequests(requests);
    inFlight.clear();
  }

  private retrySingleMessageRequests(
    peerId: PeerId,
    requests: Map<number, CancellablePromise<Message.message | Message.messageService>>
  ) {
    let queued = this.needSingleMessages.get(peerId);
    for(const [mid, promise] of requests) {
      const currentMessage = this.getMessageByPeer(peerId, mid);
      if(currentMessage) {
        promise.resolve(currentMessage);
      } else if(this.isMessageIdUnavailableByChannelCutoff(peerId, mid)) {
        promise.resolve(this.generateEmptyMessage(mid));
      } else {
        queued ??= new Map();
        const existing = queued.get(mid);
        if(existing) {
          existing.then(
            (message) => promise.resolve(message),
            () => promise.resolve(this.generateEmptyMessage(mid))
          );
        } else {
          queued.set(mid, promise);
        }
      }
    }
    requests.clear();
    if(queued?.size) this.needSingleMessages.set(peerId, queued);
  }

  public fetchSingleMessages() {
    if(this.fetchSingleMessagesPromise) return this.fetchSingleMessagesPromise;

    const middleware = this.middleware.get();
    const batchPromise = pause(0).then(() => {
      if(this.fetchSingleMessagesPromise !== batchPromise || !middleware()) return;

      const requestPromises: Promise<void>[] = [];

      for(const [peerId, map] of this.needSingleMessages) {
        this.needSingleMessages.delete(peerId);
        let inFlight = this.inFlightSingleMessages.get(peerId);
        if(!inFlight) this.inFlightSingleMessages.set(peerId, inFlight = new Set());
        inFlight.add(map);

        const mids = [...map.keys()];
        const cutoffGeneration = this.getChannelAvailableMinIdGeneration(peerId);
        const msgIds: InputMessage[] = mids.map((mid) => {
          return {
            _: 'inputMessageID',
            id: getServerMessageId(mid)
          };
        });

        let promise: Promise<MethodDeclMap['channels.getMessages']['res'] | MethodDeclMap['messages.getMessages']['res']>;
        const channelId = this.appPeersManager.isChannel(peerId) ? peerId.toChatId() : undefined;
        if(channelId) {
          promise = this.apiManager.invokeApiSingle('channels.getMessages', {
            channel: this.appChatsManager.getChannelInput(channelId),
            id: msgIds
          });
        } else {
          promise = this.apiManager.invokeApiSingle('messages.getMessages', {
            id: msgIds
          });
        }

        const after = promise.then((getMessagesResult) => {
          assumeType<Exclude<MessagesMessages.messagesMessages, MessagesMessages.messagesMessagesNotModified>>(getMessagesResult);
          if(
            this.fetchSingleMessagesPromise !== batchPromise ||
            !middleware() ||
            this.inFlightSingleMessages.get(peerId) !== inFlight ||
            !inFlight.has(map)
          ) return;
          if(cutoffGeneration !== this.getChannelAvailableMinIdGeneration(peerId)) {
            this.retrySingleMessageRequests(peerId, map);
            return;
          }

          this.saveApiResult(getMessagesResult);
          const {messages} = getMessagesResult;

          for(let i = 0; i < messages.length; ++i) {
            const message = messages[i];
            if(!message || message._ === 'messageEmpty') {
              continue;
            }

            const mid = this.appMessagesIdsManager.generateMessageId(message.id, channelId);
            const promise = map.get(mid);
            if(!promise) continue;
            promise.resolve(message as MyMessage);
            map.delete(mid);
          }

          if(map.size) {
            for(const [mid, promise] of map) {
              const currentMessage = this.getMessageByPeer(peerId, mid);
              if(currentMessage) {
                promise.resolve(currentMessage);
                continue;
              }
              if(!this.isMessageIdUnavailableByChannelCutoff(peerId, mid)) {
                this.missingMessages.add(`${this.getMessageIdPeerId(peerId, mid)}_${mid}`);
              }
              promise.resolve(this.generateEmptyMessage(mid));
            }
          }
          this.rootScope.dispatchEvent('messages_downloaded', {peerId, mids});
        }, () => {
          if(
            this.fetchSingleMessagesPromise === batchPromise &&
            middleware() &&
            this.inFlightSingleMessages.get(peerId) === inFlight &&
            inFlight.has(map)
          ) {
            this.settleSingleMessageRequests(map);
            this.rootScope.dispatchEvent('messages_downloaded', {peerId, mids});
          }
        }).finally(() => {
          inFlight.delete(map);
          if(!inFlight.size && this.inFlightSingleMessages.get(peerId) === inFlight) {
            this.inFlightSingleMessages.delete(peerId);
          }
        });

        requestPromises.push(after);
      }

      return Promise.all(requestPromises).then(noop, noop);
    }).then(() => {
      if(this.fetchSingleMessagesPromise === batchPromise) {
        this.fetchSingleMessagesPromise = undefined;
        if(this.needSingleMessages.size) this.fetchSingleMessages();
      }
    });
    this.fetchSingleMessagesPromise = batchPromise;
    return batchPromise;
  }

  public reloadMessage(peerId: PeerId, mid: number, overwrite?: boolean): MaybePromise<MyMessage> {
    let message = this.getMessageByPeer(peerId, mid);
    if(this.isEphemeralMessage(message) || this.isEphemeralMessageId(mid)) {
      this.rootScope.dispatchEvent('messages_downloaded', {peerId, mids: [mid]});
      return message;
    }

    peerId = this.getMessageIdPeerId(peerId, mid);
    message = this.getMessageByPeer(peerId, mid);
    const unavailableByCutoff = this.isMessageIdUnavailableByChannelCutoff(peerId, mid);
    if(
      unavailableByCutoff ||
      this.deletedMessages.has(`${peerId}_${mid}`) ||
      this.missingMessages.has(`${peerId}_${mid}`) ||
      (message && !overwrite)
    ) {
      this.rootScope.dispatchEvent('messages_downloaded', {peerId, mids: [mid]});
      return unavailableByCutoff ? this.generateEmptyMessage(mid) : message;
    } else {
      let map = this.needSingleMessages.get(peerId);
      if(!map) {
        this.needSingleMessages.set(peerId, map = new Map());
      }

      let promise = map.get(mid);
      if(promise) {
        return promise;
      }

      promise = deferredPromise();
      map.set(mid, promise);
      this.fetchSingleMessages();
      return promise;
    }
  }

  public reloadMessages(peerId: PeerId, mid: number[], overwrite?: boolean): MaybePromise<MyMessage[]> {
    return callbackifyAll(mid.map((mid) => {
      return this.reloadMessage(peerId, mid, overwrite);
    }), (messages) => messages);
  }

  /**
   * These messages as they are, asked for again unless loaded, and those of them the server says are not there (`gone`:
   * deleted, cut off, or missing when asked for). One whose request failed is not gone: that tells nothing of it
   */
  public async recheckMessages(peerId: PeerId, mids: number[]) {
    const messages = await this.reloadMessages(peerId, mids);
    const gone = mids.filter((mid) => {
      const messagePeerId = this.getMessageIdPeerId(peerId, mid);
      const key = `${messagePeerId}_${mid}`;
      return this.deletedMessages.has(key) ||
        this.missingMessages.has(key) ||
        this.isMessageIdUnavailableByChannelCutoff(messagePeerId, mid);
    });
    return {messages, gone};
  }

  public getExtendedMedia(peerId: PeerId, mids: number[]) {
    mids = mids.filter((mid) => (
      !this.isEphemeralMessageId(mid) &&
      !this.isEphemeralMessage(this.getMessageByPeer(peerId, mid))
    ));
    if(!mids.length) {
      return Promise.resolve([]);
    }

    let map = this.extendedMedia.get(peerId);
    if(!map) {
      this.extendedMedia.set(peerId, map = new Map());
    }

    const deferred = deferredPromise<void>();
    const toRequest: number[] = [];
    const promises = mids.map((mid) => {
      let promise = map.get(mid);
      if(!promise) {
        map.set(mid, promise = deferred);
        toRequest.push(mid);

        promise.then(() => {
          map.delete(mid);
          if(!map.size && this.extendedMedia.get(peerId) === map) {
            this.extendedMedia.delete(peerId);
          }
        });
      }

      return promise;
    });

    if(!toRequest.length) {
      deferred.resolve();
    } else {
      this.apiManager.invokeApi('messages.getExtendedMedia', {
        peer: this.appPeersManager.getInputPeerById(peerId),
        id: toRequest.map((mid) => getServerMessageId(mid))
      }).then((updates) => {
        this.apiUpdatesManager.processUpdateMessage(updates);
      }, noop).then(() => {
        // * a request the server refused is over as well: the next poll asks for its mids again
        deferred.resolve();
      });
    }

    return Promise.all(promises);
  }

  private clearMessageReplyTo(message: MyMessage) {
    let cleared = false;
    if(!message) return cleared;
    message = this.getMessageByPeerOrFromLogs(message.peerId, message.mid); // message can come from other thread
    if(!message || (message.reply_to as MessageReplyHeader.messageReplyHeader).reply_to_msg_deleted) return cleared;
    this.modifyMessage(message, (message) => {
      (message.reply_to as MessageReplyHeader.messageReplyHeader).reply_to_msg_deleted = true;
    }, this.getHistoryMessagesStorage(message.peerId), true); // * mirror it
    cleared = true;
    return cleared;
  }

  public fetchMessageReplyTo(message: MyMessage) {
    if(!message) return this.generateEmptyMessage(0);
    message = this.getMessageByPeerOrFromLogs(message.peerId, message.mid); // message can come from other thread
    if(!message?.reply_to) return this.generateEmptyMessage(0);
    const replyTo = message.reply_to;
    if(replyTo._ === 'messageReplyStoryHeader') {
      const result = this.appStoriesManager.getStoryById(this.appPeersManager.getPeerId(replyTo.peer), replyTo.story_id);
      return callbackify(result, (story) => {
        // if(!story) {
        //   this.clearMessageReplyTo(message);
        // }

        return story;
      });
    }

    if(replyTo.pFlags.reply_to_ephemeral) {
      const originalMessage = this.getMessageByPeer(message.peerId, message.reply_to_mid);
      if(!originalMessage && this.clearMessageReplyTo(message)) {
        this.dispatchMessageEditEvent(
          message,
          this.getHistoryMessagesStorage(message.peerId).key
        );
      }

      return originalMessage;
    }

    const replyToPeerId = this.getReplyToPeerId(replyTo, message.peerId);
    const result = this.reloadMessage(replyToPeerId, message.reply_to_mid);
    return callbackify(result, (originalMessage) => {
      if(
        !originalMessage &&
        !this.isMessageIdUnavailableByChannelCutoff(replyToPeerId, message.reply_to_mid)
      ) { // ! break the infinite loop
        this.clearMessageReplyTo(message);
      }

      if(message._ === 'messageService' && result instanceof Promise) {
        const peerId = message.peerId;
        this.rootScope.dispatchEvent('message_edit', {
          storageKey: `${peerId}_history`,
          peerId: peerId,
          mid: message.mid,
          message
        });

        if(this.isMessageIsTopMessage(message)) {
          this.rootScope.dispatchEvent('dialogs_multiupdate', new Map([[peerId, {dialog: this.getDialogOnly(peerId)}]]));
        }
      }

      return originalMessage;
    });
  }

  private getTypingKey(peerId: PeerId, threadId?: number) {
    return threadId ? `${peerId}_${threadId}` : peerId;
  }

  // * a thread that is a topic of its chat's own (a forum's, a bot's): a thread of comments is its chat's - a thread's
  // * action goes to the chat itself, its counts are the chat's
  private getForumThreadId(peerId: PeerId, threadId?: number) {
    return threadId && (this.appPeersManager.isForum(peerId) || this.appPeersManager.isBotforum(peerId)) ?
      threadId :
      undefined;
  }

  // * an upload action goes to a chat at most once in 5 s for each kind of file, as tdesktop's SendProgressManager
  // * does (every part of every file uploading there reports, and an album's photos and videos interleave), and then
  // * it goes for sure: the other side shows it for 6 s, past setTyping's own wait for a repeat
  private sendUploadAction(peerId: PeerId, threadId: number, action: SendMessageAction) {
    threadId = this.getForumThreadId(peerId, threadId);
    const key = this.getTypingKey(peerId, threadId) + '_' + action._;
    const now = Date.now();
    if(now - (this.uploadActionsSentAt.get(key) ?? -Infinity) < 5000) {
      return;
    }

    this.uploadActionsSentAt.set(key, now);
    this.setTyping(peerId, action, true, threadId).catch(noop);
  }

  public async setTyping(
    peerId: PeerId,
    action: SendMessageAction,
    force?: boolean,
    threadId?: number
  ): Promise<boolean> {
    threadId = this.getForumThreadId(peerId, threadId);

    const key = this.getTypingKey(peerId, threadId);
    let typing = this.typings[key];
    const isDraftAction = action._ === 'sendMessageTextDraftAction' ||
      action._ === 'inputSendMessageRichMessageDraftAction';
    if(
      !peerId ||
      !(await this.canSendToPeer(peerId)) ||
      peerId === this.appPeersManager.peerId ||
      (!force && !isDraftAction && typing?.action?._ === action._) ||
      this.appPeersManager.isMonoforum(peerId)
    ) {
      return Promise.resolve(false);
    }

    let inputRichMessage: InputRichMessage.inputRichMessage;
    if(
      action._ === 'inputSendMessageRichMessageDraftAction' &&
      action.rich_message._ === 'inputRichMessage'
    ) {
      inputRichMessage = this.resolveInputRichMessage(action.rich_message);
      await this.assertRichMessage(inputRichMessage, {streaming: true});
      action = {
        ...action,
        rich_message: inputRichMessage
      };
    }

    if(typing?.timeout) {
      clearTimeout(typing.timeout);
    }

    typing = this.typings[key] = {
      action
    };

    const invoke = () => this.apiManager.invokeApi('messages.setTyping', {
      peer: this.appPeersManager.getInputPeerById(peerId),
      action,
      top_msg_id: threadId ? getServerMessageId(threadId) : undefined
    });
    return this.invokeWithRichMessageReferenceRetry(inputRichMessage, invoke).finally(() => {
      if(typing === this.typings[key]) {
        typing.timeout = ctx.setTimeout(() => {
          delete this.typings[key];
        }, 6000);
      }
    });
  }

  public releaseTemporaryMediaCache(media?: MessageMedia) {
    if(!media) {
      return;
    }

    if(media._ === 'messageMediaPhoto' && media.photo?._ === 'photo') {
      this.releaseMediaResource(media.photo);
      return;
    }

    if(media._ === 'messageMediaDocument' && media.document?._ === 'document') {
      this.releaseMediaResource(media.document);
      return;
    }

    if(media._ === 'messageMediaPaidMedia') {
      media.extended_media.forEach((extendedMedia) => {
        if(extendedMedia._ === 'messageExtendedMedia') {
          this.releaseTemporaryMediaCache(extendedMedia.media);
        }
      });
      return;
    }

    if(media._ === 'messageMediaPoll') {
      this.releaseTemporaryMediaCache(media.attached_media);
      this.releaseTemporaryMediaCache(media.results?.solution_media);
      media.poll.answers.forEach((answer) => {
        if(answer._ === 'pollAnswer') {
          this.releaseTemporaryMediaCache(answer.media);
        }
      });
    }
  }

  private handleReleasingMessage(
    message: MyMessage,
    storage: MessagesStorage,
    preserveMedia = false
  ) {
    const media = (message as Message.message).media;
    const isScheduled = storage.type === 'scheduled';
    const mediaContext = this.getMessageReferenceContext(message.peerId, message.mid, isScheduled);
    if(media) {
      const c = (media as MessageMedia.messageMediaWebPage).webpage as WebPage.webPage || media as MessageMedia.messageMediaPhoto | MessageMedia.messageMediaDocument;
      const smth: Photo.photo | MyDocument = (c as MessageMedia.messageMediaPhoto).photo as any || (c as MessageMedia.messageMediaDocument).document as any;

      if(smth) {
        this.releaseMediaResource(smth, mediaContext, true);
      }
      if(!preserveMedia) {
        this.releaseTemporaryMediaCache(media);
      }

      if('webpage' in media && media.webpage) {
        const messageKey = this.appWebPagesManager.getMessageKeyForPendingWebPage(message.peerId, message.mid, isScheduled);
        this.appWebPagesManager.deleteWebPageFromPending(media.webpage, messageKey);
      }

      if((media as MessageMedia.messageMediaPoll).poll) {
        this.appPollsManager.updatePollToMessage(message as Message.message, false);
      }
    }

    const richMessage = (message as Message.message).rich_message;
    if(richMessage) {
      this.releaseRichMessage(
        richMessage,
        this.getRichMessageReferenceContext(message.peerId, message.mid),
        preserveMedia
      );
    }

    this.invalidateRichMessage(message.peerId, message.mid);

    if((message as Message.message).summary_from_language) {
      this.appTranslationsManager.clearSummaries(message.peerId, message.mid);
    }
  }

  private handleDeletedMessages(
    peerId: PeerId,
    storage: MessagesStorage,
    messages: number[],
    markAsDeleted = true,
    preserveMedia = false
  ) {
    // type T = {savedPeerId?: number};
    const history: DeletedMessageCounts & {
      // msgs: Map<number, {savedPeerId?: number}>,
      msgs: Set<number>,
      byThreadKey: Map<string, DeletedMessageCounts>,
      grouped?: {[groupId: string]: Set<number>},
    } = {
      count: 0,
      unread: 0,
      unreadMentions: 0,
      unreadReactions: 0,
      msgs: new Set(),
      byThreadKey: new Map()
    };

    const shouldClearContexts = storage.type === 'history';

    if(storage.type === 'history') {
      this.forgetAnchoredEphemeralsAtMids(peerId, messages);
    }

    // * a message not loaded here above the chat's read cursor may have been counted unread: its count is the server's
    // * to give again (tdesktop: History::unknownMessageDeleted). The cursor is looked up at the first such message
    let readMaxId: number, unknownUnreadDeleted = false;

    for(const mid of messages) {
      if(markAsDeleted) {
        const key = `${this.getMessageIdPeerId(peerId, mid)}_${mid}`;
        this.deletedMessages.add(key);
        this.missingMessages.delete(key);
      }

      this.invalidateRichMessage(peerId, mid);
      if(shouldClearContexts) {
        this.appTranslationsManager.resetMessageTranslations(peerId, mid);
      }

      const message: MyMessage = this.getMessageFromStorage(storage, mid);
      if(!message) {
        this.fixDialogUnreadMentionsIfNoMessage({peerId});
        this.fixDialogUnreadMentionsIfNoMessage({peerId, isReaction: true});
        this.fixDialogUnreadMentionsIfNoMessage({peerId, isPollVote: true});
        if(shouldClearContexts && !unknownUnreadDeleted) {
          readMaxId ??= this.getDialogOnly(peerId)?.read_inbox_max_id ?? Infinity;
          unknownUnreadDeleted = mid > readMaxId;
        }
        continue;
      }

      const threadKey = this.getThreadKey(message);
      let threadCounts: DeletedMessageCounts;
      if(threadKey) {
        threadCounts = history.byThreadKey.get(threadKey);
        if(!threadCounts) {
          history.byThreadKey.set(threadKey, threadCounts = {
            count: 0,
            unread: 0,
            unreadMentions: 0,
            unreadReactions: 0
          });
        }
      }

      this.handleReleasingMessage(message, storage, preserveMedia);

      if((message as Message.message).pFlags.pinned) {
        this.resetPinnedMessagesCache(peerId, [mid], false);
      }

      // * a scheduled one was never counted among its thread's replies
      if(shouldClearContexts) {
        this.updateMessageRepliesIfNeeded(message, false);
      }

      if(!message.pFlags.out && !message.pFlags.is_outgoing && message.pFlags.unread) {
        ++history.unread;
        if(threadCounts) ++threadCounts.unread;
        this.rootScope.dispatchEvent('notification_cancel', `msg_${this.getAccountNumber()}_${peerId}_${mid}`);

        if(isMentionUnread(message)) {
          ++history.unreadMentions;
          if(threadCounts) ++threadCounts.unreadMentions;
          this.modifyCachedMentions({peerId, mid, add: false});
        }
      }

      // const details: T = {};
      // const savedPeerId = (message as Message.message).saved_peer_id;
      // if(savedPeerId) {
      //   details.savedPeerId = this.appPeersManager.getPeerId(savedPeerId);
      // }

      ++history.count;
      if(threadCounts) ++threadCounts.count;
      history.msgs.add(mid/* , details */);

      const groupedId = (message as Message.message).grouped_id;
      if(groupedId) {
        const groupedStorage = this.groupedMessagesStorage[groupedId];
        if(groupedStorage) {
          this.deleteMessageFromStorage(groupedStorage, mid);

          if(!history.grouped) history.grouped = {};
          (history.grouped[groupedId] || (history.grouped[groupedId] = new Set())).add(mid);

          // * an album deleted whole is not told what is left of it, the others deleted from are
          if(!groupedStorage.size) {
            delete history.grouped[groupedId];
            delete this.groupedMessagesStorage[groupedId];
          }
        }
      }

      if(shouldClearContexts) {
        this.updateMessageContextForDeletion(message, true);

        // * it should have a better place :(
        const reactions = (message as Message.message).reactions;
        if(reactions && reactions.pFlags.reactions_as_tags) {
          this.appReactionsManager.processMessageReactionsChanges({
            message: message as Message.message,
            changedResults: [],
            removedResults: reactions.results
          });
        }

        const recentReactions = reactions?.recent_reactions;
        if(message.pFlags.out && recentReactions?.some((reaction) => reaction.pFlags.unread)) {
          ++history.unreadReactions;
          if(threadCounts) ++threadCounts.unreadReactions;
          this.modifyCachedMentions({
            peerId,
            mid,
            add: false,
            isReaction: true
          });
        }
      }

      this.deleteMessageFromStorage(storage, mid);
    }

    if(history.grouped) {
      for(const groupedId in history.grouped) {
        this.dispatchGroupedEdit(groupedId, storage, [...history.grouped[groupedId]]);
        /* const mids = this.getMidsByAlbum(groupId);
        if(mids.length) {
          const mid = Math.max(...mids);
          rootScope.$broadcast('message_edit', {peerId, mid, justMedia: false});
        } */
      }
    }

    if(unknownUnreadDeleted) {
      this.reloadConversation(peerId);
    }

    return history;
  }

  private releaseEditedMessageRichMedia(oldMessage: Message, newMessage: Message) {
    if(oldMessage?._ !== 'message') return false;

    const newRichMessage = (newMessage as Message.message)?.rich_message;
    const changed = !deepEqual(oldMessage.rich_message, newRichMessage);
    if(changed) {
      this.releaseRichMessage(
        oldMessage.rich_message,
        this.getRichMessageReferenceContext(oldMessage.peerId, oldMessage.mid),
        false,
        newRichMessage
      );
    }

    return changed;
  }

  private handleEditedMessage(
    oldMessage: Message,
    newMessage: Message,
    storage: MessagesStorage,
    richMessageChanged: boolean
  ) {
    if(oldMessage._ === 'message') {
      if((oldMessage.media as MessageMedia.messageMediaWebPage)?.webpage) {
        const messageKey = this.appWebPagesManager.getMessageKeyForPendingWebPage(oldMessage.peerId, oldMessage.mid, !!oldMessage.pFlags.is_scheduled);
        this.appWebPagesManager.deleteWebPageFromPending((oldMessage.media as MessageMedia.messageMediaWebPage).webpage, messageKey);
      }

      const groupedId = oldMessage.grouped_id;
      if(groupedId) {
        this.dispatchGroupedEdit(groupedId, storage, []);
      }

      const isTranslated = this.appTranslationsManager.hasTriedToTranslateMessage(oldMessage.peerId, oldMessage.mid);
      const hasRichSource = !!oldMessage.rich_message ||
        !!(newMessage as Message.message).rich_message ||
        this.richMessages.has(`${oldMessage.peerId}_${oldMessage.mid}`);
      if(isTranslated && (
        oldMessage.message !== (newMessage as Message.message).message ||
        !deepEqual(oldMessage.entities, (newMessage as Message.message).entities) ||
        richMessageChanged ||
        hasRichSource
      )) {
        this.appTranslationsManager.resetMessageTranslations(oldMessage.peerId, oldMessage.mid);
      }

      if(oldMessage.summary_from_language) {
        this.appTranslationsManager.clearSummaries(oldMessage.peerId, oldMessage.mid);
      }

      // The separately fetched full rich payload can change on any edit even when
      // the compact message revision does not carry a new rich_message field.
      this.invalidateRichMessage(oldMessage.peerId, oldMessage.mid);
    }
  }

  private dispatchGroupedEdit(groupedId: string, storage: MessagesStorage, deletedMids?: number[]) {
    const mids = this.getMidsByGroupedId(groupedId);
    const messages = mids.map((mid) => this.getMessageFromStorage(storage, mid)) as Message.message[];
    this.rootScope.dispatchEvent('grouped_edit', {
      peerId: messages[0].peerId,
      groupedId,
      deletedMids: deletedMids || [],
      messages
    });
  }

  public getDialogUnreadCount(dialog: Dialog | ForumTopic | MonoforumDialog) {
    let unreadCount = dialog.unread_count;
    if(
      !isForumTopic(dialog) &&
      !isMonoforumDialog(dialog) &&
      this.appPeersManager.isForum(dialog.peerId) &&
      !dialog.pFlags.view_forum_as_messages
    ) {
      const forumUnreadCount = this.dialogsStorage.getForumUnreadCount(dialog.peerId);
      if(forumUnreadCount instanceof Promise) {
        unreadCount = 0;
      } else {
        unreadCount = forumUnreadCount.count;
      }
    }

    return unreadCount || +!!(dialog as Dialog).pFlags?.unread_mark;
  }

  public isDialogUnread(dialog: AnyDialog | MonoforumDialog) {
    return !isSavedDialog(dialog) && !!this.getDialogUnreadCount(dialog);
  }

  public canForward(message: Message.message | Message.messageService) {
    // layer 229 made ephemeral messages forwardable — by their ephemeral id, with
    // `from_ephemeral`. The chat's and the message's own no-forwards still apply, exactly as
    // they do in desktop's `allowsForward`. An anchored one is never forwardable: what it shows
    // belongs to the message it stands in front of.
    return message?._ === 'message' &&
      !isAnchoredEphemeralMessage(message) &&
      !(message as Message.message).pFlags.noforwards &&
      !(message.media as MessageMedia.messageMediaPhoto)?.ttl_seconds &&
      !this.appPeersManager.noForwards(message.peerId);
  }

  private pushBatchUpdate<E extends keyof BatchUpdates, C extends BatchUpdates[E]>(
    event: E,
    callback: C,
    key: string,
    getElementCallback?: () => MapValueType<ArgumentTypes<C>[0]>
  ) {
    let details = this.batchUpdates[event];
    if(!details) {
      // @ts-ignore
      details = this.batchUpdates[event] = {
        callback,
        batch: new Map()
      };
    }

    if(!details.batch.has(key)) {
      // @ts-ignore
      details.batch.set(key, getElementCallback ? getElementCallback() : undefined);
      this.batchUpdatesDebounced();
    }
  }

  private resetPinnedMessagesCache(peerId: PeerId, mids: number[], pinned: boolean) {
    this.flushPinnedMessagesCache(peerId);
    // Also drop the cached `inputMessagesFilterPinned` search storages
    // for this peer. Otherwise a subsequent `getHistory({inputFilter: pinned})`
    // returns the stale pre-update slice, leaving the plate showing a
    // now-unpinned message.
    const peerSearches = this.searchesStorage[peerId];
    if(peerSearches) {
      for(const threadKey in peerSearches) {
        delete peerSearches[threadKey]?.inputMessagesFilterPinned;
      }
    }
    this.appStateManager.getState().then((state) => {
      // thread-scoped entries included, same reasoning as `flushPinnedMessagesCache`:
      // the plate in a topic keys its hidden state under `${peerId}_${threadId}`
      for(const key in state.hiddenPinnedMessages) {
        if(+key === peerId || key.startsWith(peerId + '_')) {
          delete state.hiddenPinnedMessages[key];
        }
      }

      this.appStateManager.pushToState('hiddenPinnedMessages', state.hiddenPinnedMessages);
      this.rootScope.dispatchEvent('peer_pinned_messages', {peerId, mids, pinned});
    });
  }

  private getMessagesFromMap<T extends Map<any, any>>(map: T) {
    const newMap: Map<Message.message, MapValueType<T>> = new Map();
    for(const [key, value] of map) {
      const [peerIdStr, mid] = key.split('_');
      const message = this.getMessageByPeer(peerIdStr.toPeerId(), +mid) as Message.message;
      if(!message) {
        continue;
      }

      newMap.set(message, value);
    }

    return newMap;
  }

  private batchUpdateViews = (batch: Map<string, undefined>) => {
    const toDispatch: {peerId: PeerId, mid: number, views: number}[] = [];

    const map = this.getMessagesFromMap(batch);
    for(const [message] of map) {
      toDispatch.push({
        peerId: message.peerId,
        mid: message.mid,
        views: message.views
      })
    }

    return toDispatch;
  };

  private batchUpdateReactions = (batch: Map<string, MessageReactions>) => {
    const toDispatch: BroadcastEvents['messages_reactions'] = [];

    const map = this.getMessagesFromMap(batch);
    for(const [message, previousReactions] of map) {
      const results = message.reactions?.results ?? [];
      const previousResults = previousReactions?.results ?? [];
      const changedResults = results.filter((reactionCount) => {
        const previousReactionCount = previousResults.find((_reactionCount) => reactionsEqual(_reactionCount.reaction, reactionCount.reaction));
        return (
          message.pFlags.out && (
            !previousReactionCount ||
            reactionCount.count > previousReactionCount.count
          )
        ) || (
          reactionCount.chosen_order !== undefined && (
            !previousReactionCount ||
            previousReactionCount.chosen_order === undefined
          )
        );
      });

      const removedResults = previousResults.filter((reactionCount) => {
        return !results.some((_reactionCount) => reactionsEqual(_reactionCount.reaction, reactionCount.reaction));
      });

      toDispatch.push({message, changedResults, removedResults});
    }

    return toDispatch;
  };

  public saveDefaultSendAs(peerId: PeerId, sendAsPeerId: PeerId) {
    this.appProfileManager.modifyCachedFullChat<ChatFull.channelFull>(peerId.toChatId(), (channelFull) => {
      channelFull.default_send_as = this.appPeersManager.getOutputPeer(sendAsPeerId);
    });

    return this.apiManager.invokeApi('messages.saveDefaultSendAs', {
      peer: this.appPeersManager.getInputPeerById(peerId),
      send_as: this.appPeersManager.getInputPeerById(sendAsPeerId)
    });
  }

  public sendBotRequestedPeer(
    peerId: PeerId,
    buttonId: number,
    requestedPeerIds: PeerId[],
    source: {mid: number} | {webappReqId: string}
  ) {
    if(
      'mid' in source &&
      (
        this.isEphemeralMessageId(source.mid) ||
        this.isEphemeralMessage(this.getMessageByPeer(peerId, source.mid))
      )
    ) {
      return Promise.resolve();
    }

    return this.apiManager.invokeApi('messages.sendBotRequestedPeer', {
      peer: this.appPeersManager.getInputPeerById(peerId),
      msg_id: 'mid' in source ? getServerMessageId(source.mid) : undefined,
      webapp_req_id: 'webappReqId' in source ? source.webappReqId : undefined,
      button_id: buttonId,
      requested_peers: requestedPeerIds.map((peerId) => this.appPeersManager.getInputPeerById(peerId))
    }).then((updates) => {
      this.apiUpdatesManager.processUpdateMessage(updates);
    });
  }

  public reportSpam(peerId: PeerId) {
    return this.apiManager.invokeApi('messages.reportSpam', {
      peer: this.appPeersManager.getInputPeerById(peerId)
    });
  }

  public reportMusicListen(id: InputDocument, listenedDuration: number) {
    return this.apiManager.invokeApi('messages.reportMusicListen', {
      id,
      listened_duration: listenedDuration
    });
  }

  private readMetricsPending: Map<PeerId, Omit<InputMessageReadMetric.inputMessageReadMetric, '_'>[]> = new Map();
  private readMetricsFlushTimeout: number;

  // Enqueues a finalized post-engagement metric (msg_id is a local mid, converted on flush) and
  // batches per-peer sends of messages.reportReadMetrics, mirroring tdesktop's 5s flush window.
  public reportReadMetrics(peerId: PeerId, metric: Omit<InputMessageReadMetric.inputMessageReadMetric, '_'>) {
    if(
      this.isEphemeralMessageId(metric.msg_id) ||
      this.isEphemeralMessage(this.getMessageByPeer(peerId, metric.msg_id))
    ) {
      return;
    }

    let metrics = this.readMetricsPending.get(peerId);
    if(!metrics) {
      this.readMetricsPending.set(peerId, metrics = []);
    }

    metrics.push(metric);

    if(this.readMetricsFlushTimeout === undefined) {
      this.readMetricsFlushTimeout = ctx.setTimeout(this.flushReadMetrics, 5000);
    }
  }

  private flushReadMetrics = () => {
    this.readMetricsFlushTimeout = undefined;
    const pending = this.readMetricsPending;
    this.readMetricsPending = new Map();

    pending.forEach((metrics, peerId) => {
      metrics = metrics.filter((metric) => !this.isEphemeralMessageId(metric.msg_id));
      if(!metrics.length) {
        return;
      }

      this.apiManager.invokeApi('messages.reportReadMetrics', {
        peer: this.appPeersManager.getInputPeerById(peerId),
        metrics: metrics.map((metric) => ({
          ...metric,
          _: 'inputMessageReadMetric',
          msg_id: getServerMessageId(metric.msg_id)
        })) as InputMessageReadMetric[]
      }).catch(() => {});
    });
  };

  private processFactCheckBatch = async(batch: AppMessagesManager['factCheckBatcher']['batchMap']) => {
    for(const [peerId, midsMap] of batch) {
      const mids = [...midsMap.keys()].slice(0, 100);

      try {
        const result = await this.apiManager.invokeApi('messages.getFactCheck', {
          peer: this.appPeersManager.getInputPeerById(peerId),
          msg_id: mids.map((mid) => getServerMessageId(mid))
        });

        result.forEach((factCheck, idx) => {
          const mid = mids[idx];

          const message = this.getMessageByPeer(peerId, mid) as Message.message;
          if(message) {
            this.modifyMessage(message, (message) => {
              message.factcheck = factCheck;
            });
          }

          const promise = midsMap.get(mid);
          promise.resolve(factCheck);
          midsMap.delete(mid);
        });
      } catch(err) {
        mids.forEach((mid) => {
          const promise = midsMap.get(mid);
          promise.reject(err);
          midsMap.delete(mid);
        });
      }

      if(!midsMap.size) {
        batch.delete(peerId);
      }
    }
  };

  public canUpdateFactCheck(peerId: PeerId, mid: number) {
    if(!this.appPeersManager.isBroadcast(peerId)) {
      return false;
    }

    const message = this.getMessageByPeer(peerId, mid);
    if(!canMessageHaveFactCheck(message)) {
      return false;
    }

    return callbackify(this.apiManager.getAppConfig(), (appConfig) => {
      return !!appConfig.can_edit_factcheck;
    });
  }

  public updateFactCheck(peerId: PeerId, mid: number, text?: TextWithEntities) {
    let promise: Promise<Updates>;
    if(!text) {
      promise = this.apiManager.invokeApi('messages.deleteFactCheck', {
        peer: this.appPeersManager.getInputPeerById(peerId),
        msg_id: getServerMessageId(mid)
      });
    } else {
      promise = this.apiManager.invokeApi('messages.editFactCheck', {
        peer: this.appPeersManager.getInputPeerById(peerId),
        msg_id: getServerMessageId(mid),
        text
      });
    }

    return promise.then((updates) => {
      this.apiUpdatesManager.processUpdateMessage(updates);
    });
  }

  public getFactCheck(peerId: PeerId, mid: number) {
    const message = this.getMessageByPeer(peerId, mid) as Message.message;
    if(message && message.factcheck && !message.factcheck.pFlags.need_check) {
      return message.factcheck;
    }

    return this.factCheckBatcher.addToBatch(peerId, mid);
  }

  public reportSponsoredMessage(randomId: SponsoredMessage['random_id'], option: Uint8Array) {
    return this.apiManager.invokeApi('messages.reportSponsoredMessage', {
      random_id: randomId,
      option
    });
  }

  public async getSponsoredMessage(peerId: PeerId): Promise<MessagesSponsoredMessages> {
    // return Promise.resolve({
    //   '_': 'messages.sponsoredMessages',
    //   'posts_between': 5,
    //   'messages': Array.from({length: 5}, () => ({
    //     '_': 'sponsoredMessage',
    //     'pFlags': {},
    //     'flags': 9,
    //     'random_id': new Uint8Array([80, 5, 249, 174, 44, 73, 173, 14, 246, 81, 187, 182, 223, 5, 4, 128]),
    //     'from_id': {
    //       '_': 'peerUser',
    //       'user_id': 983000232
    //     },
    //     'message': 'This is a long sponsored message. In fact, it has the maximum length allowed on the platform – 160 characters 😬😬. It\'s promoting a bot with a start parameter.' + peerId,
    //     'url': 'https://t.me/QuizBot?start=GreatMinds',
    //     'title': 'QuizBot',
    //     'button_text': 'Start'
    //   })),
    //   'chats': [],
    //   'users': [
    //     {
    //       '_': 'user',
    //       'pFlags': {
    //         'bot': true,
    //         'verified': true,
    //         'apply_min_photo': true
    //       },
    //       'flags': 34226219,
    //       'id': 983000232,
    //       'access_hash': '-294959558742535650',
    //       'first_name': 'Quiz Bot',
    //       'username': 'QuizBot',
    //       'photo': {
    //         '_': 'userProfilePhoto',
    //         'pFlags': {},
    //         'flags': 2,
    //         'photo_id': '4221953848856651689',
    //         'stripped_thumb': new Uint8Array([1, 8, 8, 155, 247, 95, 103, 255, 0, 110, 138, 40, 174, 132, 142, 6, 238, 127]),
    //         'dc_id': 2
    //       },
    //       'bot_info_version': 11,
    //       'bot_inline_placeholder': 'Search a quiz...',
    //       'sortName': 'quiz bot'
    //     }
    //   ]
    // });

    // * don't show sponsored messages in own channels, nor to a Premium account that hid them
    // * (Android's `isSponsoredDisabled`: the own full user, while it is known)
    if(this.isSponsoredHidden() || (!peerId.isUser() && await this.canSendToPeer(peerId))) {
      return Promise.resolve({
        _: 'messages.sponsoredMessagesEmpty'
      });
    }

    const promise = this.apiManager.invokeApiCacheable('messages.getSponsoredMessages', {
      peer: this.appPeersManager.getInputPeerById(peerId)
    }, {cacheSeconds: 300});

    return promise.then((sponsoredMessages) => {
      if(sponsoredMessages._ !== 'messages.sponsoredMessages') {
        return sponsoredMessages;
      }

      this.appPeersManager.saveApiPeers(sponsoredMessages);

      const sponsoredMessage = sponsoredMessages.messages.shift();
      sponsoredMessages.messages.push(sponsoredMessage);

      sponsoredMessages.messages.forEach((sponsoredMessage) => {
        if(sponsoredMessage.photo) {
          sponsoredMessage.photo = this.appPhotosManager.savePhoto(sponsoredMessage.photo);
        }

        if(sponsoredMessage.media) {
          this.saveMessageMedia(sponsoredMessage, 'media', undefined);
        }

        // sponsoredMessage.pFlags.can_report = true;
      });

      return sponsoredMessages;
    });
  }

  private isSponsoredHidden() {
    if(!this.rootScope.premium) {
      return false;
    }

    const userFull = this.appProfileManager.getCachedFullUser(this.rootScope.myId.toUserId());
    return !!userFull && !userFull.pFlags.sponsored_enabled;
  }

  /**
   * `account.toggleSponsoredMessages` — whether a Premium account still sees ads (its own, say). The
   * answers cached for five minutes were given under the old choice, so they go, and the open chats
   * hear of it (`sponsored_messages_toggle`).
   */
  public async toggleSponsoredMessages(enabled: boolean) {
    const result = await this.apiManager.invokeApi('account.toggleSponsoredMessages', {enabled});
    if(!result) {
      throw new Error('ACCOUNT_TOGGLE_SPONSORED_MESSAGES_FAILED');
    }

    this.appProfileManager.modifyCachedFullUser(this.rootScope.myId.toUserId(), (userFull) => {
      if(enabled) userFull.pFlags.sponsored_enabled = true;
      else delete userFull.pFlags.sponsored_enabled;
    });
    this.apiManager.clearCache('messages.getSponsoredMessages', () => true);
    this.rootScope.dispatchEvent('sponsored_messages_toggle', enabled);

    return result;
  }

  public viewSponsoredMessage(randomId: SponsoredMessage['random_id']) {
    return this.apiManager.invokeApiSingle('messages.viewSponsoredMessage', {
      random_id: randomId
    });
  }

  public clickSponsoredMessage(randomId: SponsoredMessage['random_id']) {
    return this.apiManager.invokeApiSingle('messages.clickSponsoredMessage', {
      random_id: randomId
    });
  }

  public sendQueuedPaidMessages(peerId: PeerId) {
    this.paidMessagesQueue.sendFor(peerId);
  }

  public cancelQueuedPaidMessages(peerId: PeerId) {
    this.paidMessagesQueue.cancelFor(peerId);
  }

  private getRichMessageChecklistStorage(state: Pick<RichMessageChecklistEdit, 'peerId' | 'scheduled'>) {
    return state.scheduled ?
      this.getScheduledMessagesStorage(state.peerId) :
      this.getHistoryMessagesStorage(state.peerId);
  }

  private applyRichMessageChecklistUpdate(state: RichMessageChecklistEdit, richMessage: RichMessage.richMessage) {
    const storage = this.getRichMessageChecklistStorage(state);
    const message = this.getMessageFromStorage(storage, state.mid) as Message.message;
    if(!message) return false;

    this.modifyMessage(message, (message) => {
      message.rich_message = richMessage;
    }, storage);
    this.invalidateRichMessage(state.peerId, state.mid);
    this.rootScope.dispatchEvent('message_edit', {
      storageKey: storage.key,
      peerId: state.peerId,
      mid: state.mid,
      message
    });
    return true;
  }

  private scheduleRichMessageChecklistEdit(key: string, state: RichMessageChecklistEdit, delay = 350) {
    if(state.timer) clearTimeout(state.timer);
    state.timer = ctx.setTimeout(() => {
      state.timer = undefined;
      void this.flushRichMessageChecklistEdit(key, state);
    }, delay);
  }

  private async flushRichMessageChecklistEdit(key: string, state: RichMessageChecklistEdit) {
    if(this.richMessageChecklistEdits.get(key) !== state) return;
    if(state.inFlight) {
      state.flushPending = true;
      return;
    }

    const storage = this.getRichMessageChecklistStorage(state);
    const message = this.getMessageFromStorage(storage, state.mid) as Message.message;
    if(!message?.rich_message) {
      this.richMessageChecklistEdits.delete(key);
      return;
    }

    const sentRevision = state.revision;
    const sentRichMessage = state.current;
    let failed = false;
    const promise = this.editMessage(message, '', {
      richMessage: {
        input: toInputRichMessage(sentRichMessage),
        output: sentRichMessage
      }
    });
    state.inFlight = promise;

    try {
      await promise;
    } catch(error) {
      failed = true;
      this.log.error('rich message checklist edit error:', error);
    }

    if(this.richMessageChecklistEdits.get(key) !== state) return;
    state.inFlight = undefined;

    if(failed) {
      this.applyRichMessageChecklistUpdate(state, state.base);
      this.richMessageChecklistEdits.delete(key);
      return;
    }

    if(state.revision === sentRevision) {
      this.richMessageChecklistEdits.delete(key);
      return;
    }

    // The first edit completed while another checkbox was toggled. Keep the
    // newer local page visible after the older server update, then send the
    // accumulated follow-up edit. The successful payload is now our rollback
    // base if that follow-up fails.
    state.base = sentRichMessage;
    this.applyRichMessageChecklistUpdate(state, state.current);
    if(state.flushPending || !state.timer) {
      state.flushPending = false;
      this.scheduleRichMessageChecklistEdit(key, state, 0);
    }
  }

  public async toggleRichMessageChecklist(params: {
    peerId: PeerId,
    mid: number,
    path: number[],
    checked: boolean,
    scheduled?: boolean
  }) {
    const scheduled = !!params.scheduled;
    const storage = scheduled ?
      this.getScheduledMessagesStorage(params.peerId) :
      this.getHistoryMessagesStorage(params.peerId);
    const message = this.getMessageFromStorage(storage, params.mid) as Message.message;
    if(!message?.rich_message || message.rich_message.pFlags.part) return false;
    if(!await this.canEditMessage(message, 'text')) return false;

    const key = `${scheduled ? 'scheduled' : 'history'}:${params.peerId}:${params.mid}`;
    let state = this.richMessageChecklistEdits.get(key);
    const current = state?.current || message.rich_message;
    const updated = toggleRichMessageChecklist(current, params.path, params.checked);
    if(!updated) return false;
    if(updated === current) return true;

    if(!state) {
      state = {
        peerId: params.peerId,
        mid: params.mid,
        scheduled,
        base: copy(current),
        current: updated,
        revision: 1
      };
      this.richMessageChecklistEdits.set(key, state);
    } else {
      state.current = updated;
      ++state.revision;
    }

    this.applyRichMessageChecklistUpdate(state, updated);
    this.scheduleRichMessageChecklistEdit(key, state);
    return true;
  }

  public confirmRepayRequest(requestId: number, confirmedPaymentResult: ConfirmedPaymentResult) {
    return this.repayRequestHandler.confirmRepayRequest(requestId, confirmedPaymentResult);
  }

  public cancelRepayRequest(requestId: number) {
    this.repayRequestHandler.cancelRepayRequest(requestId);
  }

  public async updateTodo(params: {
    peerId: PeerId,
    mid: number,
    taskId: number,
    action: 'complete' | 'uncomplete',
  }) {
    // generate message_edit update
    const storage = this.getHistoryMessagesStorage(params.peerId);
    const message = this.getMessageFromStorage(storage, params.mid) as Message.message;
    if(!message || this.isEphemeralMessage(message)) {
      return;
    }

    const key = `${params.peerId}:${params.mid}`;
    const {taskId, action} = params;
    const toggle: TodoToggle = {
      taskId,
      action,
      completion: action === 'complete' ? {
        _: 'todoCompletion',
        id: taskId,
        completed_by: this.appPeersManager.getOutputPeer(this.rootScope.myId),
        date: Date.now() / 1000
      } : undefined
    };

    this.modifyMessage(message, (message) => {
      const checklist = message.media as MessageMedia.messageMediaToDo;
      let base = this.todoChecklistBases.get(key);
      if(!base) this.todoChecklistBases.set(key, base = new Map());
      // * the first tick of the task that is not answered yet: what the list shows of it is what the server has
      if(!base.has(taskId)) base.set(taskId, checklist.completions?.find((completion) => completion.id === taskId));
      this.setTodoCompletion(checklist, taskId, toggle.completion);
    }, storage);

    this.rootScope.dispatchEvent('message_edit', {
      storageKey: storage.key,
      peerId: params.peerId,
      mid: params.mid,
      message
    });

    this.checklistBatcher.addToBatch(key, toggle);
  }

  private setTodoCompletion(checklist: MessageMedia.messageMediaToDo, taskId: number, completion?: TodoCompletion) {
    checklist.completions ??= [];
    const existing = checklist.completions.findIndex((completion) => completion.id === taskId);
    if(existing !== -1) checklist.completions.splice(existing, 1);
    if(completion) checklist.completions.push(completion);
  }

  private createChecklistBatcher() {
    return new Batcher<string, TodoToggle, void>({
      delay: 500,
      debounce: true,
      processBatch: this.processChecklistBatch
    });
  }

  private processChecklistBatch = async(batch: AppMessagesManager['checklistBatcher']['batchMap']) => {
    for(const [key, list] of batch) {
      // * taken out before the request: a tick made while it is on its way starts a list of its own, which
      // * this loop sends after it (the batcher runs one batch at a time) instead of dropping it with this one
      batch.delete(key);
      const [peerId, mid] = key.split(':').map(Number);
      const toggles = [...list.keys()];

      const completedIds = new Set<number>();
      const incompletedIds = new Set<number>();

      for(const [{taskId, action}, promise] of list) {
        promise.resolve();

        if(action === 'complete') {
          incompletedIds.delete(taskId);
          completedIds.add(taskId);
        } else {
          completedIds.delete(taskId);
          incompletedIds.add(taskId);
        }
      }

      if(!completedIds.size && !incompletedIds.size) {
        continue;
      }

      let refused = false;
      try {
        const updates = await this.apiManager.invokeApi('messages.toggleTodoCompleted', {
          completed: Array.from(completedIds),
          incompleted: Array.from(incompletedIds),
          peer: this.appPeersManager.getInputPeerById(peerId),
          msg_id: getServerMessageId(mid)
        });

        this.apiUpdatesManager.processUpdateMessage(updates);
      } catch(e) {
        console.error(e);
        refused = (e as any).type !== 'MESSAGE_NOT_MODIFIED';
      }

      const base = this.todoChecklistBases.get(key);
      if(!refused) {
        toggles.forEach((toggle) => base?.set(toggle.taskId, toggle.completion));
      }

      const queued = [...(batch.get(key)?.keys() ?? [])];
      if(!queued.length) {
        this.todoChecklistBases.delete(key);
      }

      // * the tasks of a refused request go back to what the server has, and the ones ticked since it went show
      // * their newest tick on top of that (the server's answer to this request may have taken it off)
      const taskIds = new Set([...(refused ? toggles : []), ...queued].map((toggle) => toggle.taskId));
      const storage = this.getHistoryMessagesStorage(peerId);
      const message = this.getMessageFromStorage(storage, mid) as Message.message;
      if(!base || !taskIds.size || !message) {
        continue;
      }

      this.modifyMessage(message, (message) => {
        const checklist = message.media as MessageMedia.messageMediaToDo;
        for(const taskId of taskIds) {
          let completion = base.get(taskId);
          for(const toggle of queued) {
            if(toggle.taskId === taskId) completion = toggle.completion;
          }

          this.setTodoCompletion(checklist, taskId, completion);
        }
      }, storage);

      this.rootScope.dispatchEvent('message_edit', {
        storageKey: storage.key,
        peerId,
        mid,
        message
      });
    }
  };

  public async appendTodo(params: {
    peerId: PeerId,
    mid: number,
    tasks: TodoItem[]
  }) {
    // generate message_edit update
    const storage = this.getHistoryMessagesStorage(params.peerId);
    const message = this.getMessageFromStorage(storage, params.mid) as Message.message;
    if(!message || this.isEphemeralMessage(message)) {
      return;
    }

    this.modifyMessage(message, (message) => {
      const checklist = message.media as MessageMedia.messageMediaToDo;
      checklist.todo.list.push(...params.tasks);
    }, storage)

    this.rootScope.dispatchEvent('message_edit', {
      storageKey: storage.key,
      peerId: params.peerId,
      mid: params.mid,
      message
    })

    await this.apiManager.invokeApiSingleProcess({
      method: 'messages.appendTodoList',
      params: {
        peer: this.appPeersManager.getInputPeerById(params.peerId),
        msg_id: getServerMessageId(params.mid),
        list: params.tasks
      },
      processResult: (updates) => {
        this.apiUpdatesManager.processUpdateMessage(updates);
      }
    })
  }

  public handleStreamedMessageTypingUpdate(
    update: Update.updateUserTyping | Update.updateChatUserTyping | Update.updateChannelUserTyping,
    fromDifference = false
  ) {
    const {action} = update;
    const scope = this.getStreamedMessageDraftScope(update);

    if(action._ === 'sendMessageCancelAction') {
      // This action cancels the ordinary typing indicator. It has no random id
      // and therefore cannot identify a streamed draft; those are removed by
      // a stale draft action from a difference or by their own TTL.
      return false;
    }

    // layer 229: the bot tells us the stream is over (because we asked, or on its own).
    if(action._ === 'sendMessageStopDraftAction') {
      this.applyStreamedMessageDraftStop({...scope, randomId: '' + action.random_id});
      return true;
    }

    if(
      action._ !== 'sendMessageTextDraftAction' &&
      action._ !== 'sendMessageRichMessageDraftAction'
    ) {
      return false;
    }

    const randomId = '' + action.random_id;
    const content: StreamedMessageDraftContent = action._ === 'sendMessageTextDraftAction' ? {
      kind: 'text',
      text: action.text
    } : {
      kind: 'rich',
      richMessage: action.rich_message
    };
    if(fromDifference) {
      // Desktop drops the draft by random id alone here (HistoryStreamedDrafts::applyPrepared ->
      // clearByRandomId, `when` being 0 while requesting a difference). Matching the content too
      // is deliberately stricter: a difference can replay a revision older than the one already
      // applied live, and killing the draft over that would tear the bubble down mid-stream.
      const draft = this.streamedMessageDrafts.removeExact({...scope, randomId}, content);
      if(draft) {
        this.removeStreamedMessageDrafts([draft], 'cancelled');
        this.scheduleStreamedMessageDraftExpiration();
      }
      return true;
    }

    const now = Date.now();
    if(this.streamedMessageDrafts.isFinalized({...scope, randomId}, now)) {
      return true;
    }

    // A revision that was already in flight when the reader pressed Stop must not revive the stream.
    if(this.streamedMessageDrafts.isStopped({...scope, randomId}, now)) {
      return true;
    }

    const {draft, previous, removed, changed} = this.streamedMessageDrafts.upsert({
      ...scope,
      randomId,
      createTempId: () => this.generateStreamedMessageTempId(scope.peerId),
      date: this.timeManager.getServerTime(),
      now,
      ttl: this.streamedMessageDraftTtl,
      content,
      canStop: !!action.pFlags.can_stop,
      keepOnStop: !!action.pFlags.keep_on_stop
    });

    this.removeStreamedMessageDrafts(removed, 'superseded');
    if(changed) {
      this.saveAndDispatchStreamedMessageDraft(draft, !previous);
    }
    this.notifyStreamedMessageStoppable(draft);
    this.scheduleStreamedMessageDraftExpiration();
    return true;
  }

  /**
   * Asks the bot streaming into this chat/topic to stop, the way the Stop button in the composer
   * does in the other clients: one `sendMessageStopDraftAction` carrying the stream's random id,
   * applied locally straight away so the button does not linger.
   */
  public stopStreamedMessageDraft(peerId: PeerId, threadId?: number) {
    const draft = this.streamedMessageDrafts.findStoppable({peerId, threadId: threadId || 0});
    if(!draft) {
      return false;
    }

    // `force`: setTyping dedupes by action type, and a second stop must still reach the bot.
    this.setTyping(peerId, {
      _: 'sendMessageStopDraftAction',
      random_id: draft.randomId
    }, true, draft.threadId || undefined).catch(noop);

    this.applyStreamedMessageDraftStop(draft);
    return true;
  }

  public isStreamedMessageDraftStoppable(peerId: PeerId, threadId?: number) {
    return !!this.streamedMessageDrafts.findStoppable({peerId, threadId: threadId || 0});
  }

  private applyStreamedMessageDraftStop(
    options: StreamedMessageDraftScope & {randomId: string}
  ) {
    const result = this.streamedMessageDrafts.applyStop(
      options,
      Date.now() + this.streamedMessageDraftTtl
    );

    if(result?.removed) {
      this.removeStreamedMessageDrafts([result.draft], 'cancelled');
    }

    this.notifyStreamedMessageStoppable(options);
    this.scheduleStreamedMessageDraftExpiration();
  }

  private notifyStreamedMessageStoppable(scope: StreamedMessageStopScope) {
    const peerId = scope.peerId;
    const threadId = scope.threadId || 0;
    const key = `${peerId}_${threadId}`;
    const stoppable = !!this.streamedMessageDrafts.findStoppable({peerId, threadId});
    if(stoppable === this.streamedMessageStoppableScopes.has(key)) {
      return;
    }

    if(stoppable) this.streamedMessageStoppableScopes.add(key);
    else this.streamedMessageStoppableScopes.delete(key);

    this.rootScope?.dispatchEvent('streamed_message_stoppable', {peerId, threadId, stoppable});
  }

  private getStreamedMessageDraftScope(
    update: Update.updateUserTyping | Update.updateChatUserTyping | Update.updateChannelUserTyping
  ) {
    const peerId = this.appPeersManager.getPeerId(update);
    const authorId = update._ === 'updateUserTyping' ?
      update.user_id.toPeerId() :
      this.appPeersManager.getPeerId(update.from_id);
    const topMsgId = (update as Update.updateUserTyping | Update.updateChannelUserTyping).top_msg_id;
    let threadId = topMsgId ? this.appMessagesIdsManager.generateMessageId(
      topMsgId,
      update._ === 'updateChannelUserTyping' ? update.channel_id : undefined
    ) : 0;
    if(
      !threadId &&
      peerId.isAnyChat() &&
      this.appChatsManager.isForum(peerId.toChatId())
    ) {
      threadId = GENERAL_TOPIC_ID;
    }

    return {peerId, threadId, authorId};
  }

  private generateStreamedMessageTempId(peerId: PeerId) {
    const storage = this.getHistoryMessagesStorage(peerId);
    let tempId = this.generateTempMessageId(peerId);
    while(this.getMessageFromStorage(storage, tempId)) {
      tempId = this.generateTempMessageId(peerId, tempId);
    }

    return tempId;
  }

  private saveAndDispatchStreamedMessageDraft(draft: StreamedMessageDraft, initial: boolean) {
    const storage = this.getHistoryMessagesStorage(draft.peerId);
    const previousMessage = this.getMessageFromStorage(storage, draft.tempId) as Message.message;
    const generatedMessage = this.generateStreamedMessage(draft);
    if(previousMessage?.rich_message) {
      this.releaseRichMessage(
        previousMessage.rich_message,
        this.getRichMessageReferenceContext(draft.peerId, draft.tempId),
        false,
        generatedMessage.rich_message
      );
    }

    const [message] = this.saveMessages([generatedMessage]) as Message.message[];
    delete message.pFlags.unread;

    if(initial) {
      for(const historyStorage of this.getStreamedMessageHistoryStorages(draft, true)) {
        if(!historyStorage.history.findSlice(draft.tempId)) {
          historyStorage.history.unshift(draft.tempId);
        }
      }
    }

    this.rootScope.dispatchEvent('streamed_message_update', {draft, message, initial});
  }

  private generateStreamedMessage(draft: StreamedMessageDraft) {
    const text = draft.content.kind === 'text' ? copy(draft.content.text) : undefined;
    return {
      _: 'message',
      id: draft.tempId,
      from_id: this.appPeersManager.getOutputPeer(draft.authorId),
      peer_id: this.appPeersManager.getOutputPeer(draft.peerId),
      pFlags: {
        currentlyTyping: true
      },
      date: draft.date,
      message: text?.text || '',
      entities: text?.entities,
      rich_message: draft.content.kind === 'rich' ? copy(draft.content.richMessage) : undefined,
      random_id: draft.randomId,
      reply_to: draft.threadId ? {
        _: 'messageReplyHeader',
        pFlags: {
          forum_topic: true
        },
        reply_to_top_id: draft.threadId,
        reply_to_msg_id: draft.threadId
      } : undefined
    } satisfies Message.message;
  }

  private getStreamedMessageHistoryStorages(draft: StreamedMessageDraft, create = false) {
    const storages = new Set<HistoryStorage>();
    const historyStorage = create ?
      this.getHistoryStorage(draft.peerId) :
      this.historiesStorage?.[draft.peerId];
    if(historyStorage) {
      storages.add(historyStorage);
    }

    if(draft.threadId) {
      const threadStorage = create ?
        this.getHistoryStorage(draft.peerId, draft.threadId) :
        this.threadsStorage?.[draft.peerId]?.[draft.threadId];
      if(threadStorage) {
        storages.add(threadStorage);
      }
    }

    return storages;
  }

  private removeStreamedMessageDrafts(
    drafts: StreamedMessageDraft[],
    reason: StreamedMessageDraftRemovalReason,
    dispatch = true
  ) {
    for(const draft of drafts) {
      for(const historyStorage of this.getStreamedMessageHistoryStorages(draft)) {
        historyStorage.history?.delete(draft.tempId);
      }

      const storage = this.messagesStorageByPeerId?.[draft.peerId];
      if(storage) {
        this.releaseStreamedMessageMedia(draft, storage);
        this.deleteMessageFromStorage(storage, draft.tempId);
      }

      if(dispatch && this.rootScope) {
        this.rootScope.dispatchEvent('streamed_message_remove', {draft, reason});
      }

      this.notifyStreamedMessageStoppable(draft);
    }
  }

  private releaseStreamedMessageMedia(draft: StreamedMessageDraft, storage: MessagesStorage) {
    const message = this.getMessageFromStorage(storage, draft.tempId) as Message.message;
    if(message?.rich_message) {
      this.releaseRichMessage(
        message.rich_message,
        this.getRichMessageReferenceContext(draft.peerId, draft.tempId)
      );
    }
  }

  private adoptStreamedMessageDraft(message: MyMessage) {
    if(message._ !== 'message' || message.pFlags.out || message.pFlags.currentlyTyping) {
      return;
    }

    const peerId = message.peerId;
    const isForum = peerId.isAnyChat() && this.appChatsManager.isForum(peerId.toChatId());
    const isBotforum = this.appPeersManager.isBotforum(peerId);
    const isForumTopicReply = message.reply_to?._ === 'messageReplyHeader' &&
      !!message.reply_to.pFlags.forum_topic;
    // Outside forums a regular reply is not a streamed-draft scope: updateChatUserTyping cannot
    // carry a top_msg_id, and updateUserTyping only uses it for threaded bot chats. Using the
    // generic message thread helper unconditionally would make a final reply miss its scope=0 draft.
    // Trust the message's forum_topic bit as well, so a stale cached channel flag cannot lose identity.
    const threadId = isForum || isBotforum || isForumTopicReply ? getMessageThreadId(message, {
      isForum: isForum || isForumTopicReply,
      isBotforum
    }) : 0;
    // Desktop resolves an incoming message against two scopes (HistoryStreamedDrafts::ThreadRootIds):
    // the topic root above, then the plain reply target. The second one matters when the typing
    // updates carried a top_msg_id that the final message only reports as reply_to_msg_id — without
    // it that draft is never adopted and the bubble is duplicated until the draft expires.
    const replyTo = message.reply_to?._ === 'messageReplyHeader' ? message.reply_to : undefined;
    const secondaryThreadId = replyTo &&
      !replyTo.reply_to_peer_id &&
      !replyTo.pFlags.reply_to_scheduled &&
      !replyTo.pFlags.reply_to_ephemeral ?
      replyTo.reply_to_msg_id :
      undefined;
    const kind = message.rich_message ? 'rich' : 'text';
    const content: StreamedMessageDraftContent = kind === 'rich' ? {
      kind,
      richMessage: message.rich_message
    } : {
      kind,
      text: {
        _: 'textWithEntities',
        text: message.message || '',
        entities: message.entities || []
      }
    };
    const authorId = message.fromId || peerId;
    const matchText = getStreamedMessageContentMatchText(content);
    const scopes = [threadId || 0];
    if(secondaryThreadId && !scopes.includes(secondaryThreadId)) {
      scopes.push(secondaryThreadId);
    }

    // In a private chat with the bot each message of its answers the user, so its final text may
    // rewrite the draft entirely (Android adopts the newest draft there); not in a group.
    const canRewrite = this.appPeersManager.isBot(peerId);
    // Every scope is asked for a draft the final continues before any falls back to its newest
    // draft, or the topic root's stream would be taken for a reply whose own scope has the match.
    const adoptInScopes = (fallback: boolean) => {
      for(const scopeThreadId of scopes) {
        const draft = this.streamedMessageDrafts.adopt({
          peerId,
          threadId: scopeThreadId,
          authorId,
          kind,
          matchText,
          canRewrite
        }, fallback);
        if(draft) {
          return draft;
        }
      }
    };
    const draft = adoptInScopes(false) || adoptInScopes(true);

    if(!draft) {
      return;
    }

    this.streamedMessageDrafts.markFinalized(draft, Date.now() + this.streamedMessageDraftTtl);

    for(const historyStorage of this.getStreamedMessageHistoryStorages(draft)) {
      historyStorage.history?.delete(draft.tempId);
    }
    const storage = this.messagesStorageByPeerId?.[draft.peerId];
    if(storage) {
      this.releaseStreamedMessageMedia(draft, storage);
      this.deleteMessageFromStorage(storage, draft.tempId);
    }
    this.scheduleStreamedMessageDraftExpiration();

    this.notifyStreamedMessageStoppable(draft);
    this.rootScope.dispatchEvent('streamed_message_finalize', {
      draft,
      tempId: draft.tempId,
      finalMessage: message
    });
    this.rootScope.dispatchEvent('history_update', {
      storageKey: this.getHistoryMessagesStorage(peerId).key,
      message,
      tempId: draft.tempId
    });
    return draft;
  }

  private setStreamedMessageDraftTtl = (appConfig: MTAppConfig) => {
    const seconds = appConfig?.message_typing_draft_ttl;
    this.streamedMessageDraftTtl = Number.isFinite(seconds) && seconds > 0 ?
      seconds * 1000 :
      STREAMED_MESSAGE_DRAFT_TTL;
  };

  private scheduleStreamedMessageDraftExpiration() {
    if(this.streamedMessageDraftTimeout !== undefined) {
      clearTimeout(this.streamedMessageDraftTimeout);
      this.streamedMessageDraftTimeout = undefined;
    }

    const expiresAt = this.streamedMessageDrafts.getNextExpiration();
    if(expiresAt === undefined) {
      return;
    }

    this.streamedMessageDraftTimeout = ctx.setTimeout(() => {
      this.streamedMessageDraftTimeout = undefined;
      const drafts = this.streamedMessageDrafts.expire(Date.now());
      this.removeStreamedMessageDrafts(drafts, 'expired');
      this.scheduleStreamedMessageDraftExpiration();
    }, Math.max(0, expiresAt - Date.now()));
  }

  private clearStreamedMessageDrafts(init?: boolean) {
    // the per-scope memo is derived state; every removal path below refreshes it, but a reset
    // should not depend on that
    this.streamedMessageStoppableScopes.clear();
    if(this.streamedMessageDraftTimeout !== undefined) {
      clearTimeout(this.streamedMessageDraftTimeout);
      this.streamedMessageDraftTimeout = undefined;
    }

    this.removeStreamedMessageDrafts(this.streamedMessageDrafts.clear(), 'clear', !init);
  }

  private clearStreamedMessageDraftsForPeer(peerId: PeerId) {
    this.removeStreamedMessageDrafts(this.streamedMessageDrafts.removePeer(peerId), 'clear');
    this.scheduleStreamedMessageDraftExpiration();
  }

  // * the chat of the message a reply answers: the one it names (a reply in another chat), or the reply's own
  private getReplyToPeerId(replyTo: MessageReplyHeader.messageReplyHeader, peerId: PeerId) {
    return replyTo.reply_to_peer_id ? this.appPeersManager.getPeerId(replyTo.reply_to_peer_id) : peerId;
  }

  public saveLogsMessage(peerId: PeerId, message: MyMessage) {
    // * a copy the admin log shows is of no album (tdesktop's PrepareLogMessage drops grouped_id too): an album is kept
    // * by its id across every store, and the copy - an old version, a deleted one - would stand in the chat's album
    // * for the message it copies
    delete (message as Message.message)?.grouped_id;
    this.saveMessages([message], {storage: this.getLogsMessagesStorage(peerId)});
    return message;
  }
}

class Batcher<Key, Id, Result> {
  private batchMap: Map<Key, Map<Id, CancellablePromise<Result>>>;
  private delay: number;
  private debounce: boolean;
  private timeoutId: number;
  private processing: boolean;
  private _processBatch: (batch: Batcher<Key, Id, Result>['batchMap']) => Promise<any>;

  constructor(options: {
    delay?: number
    debounce?: boolean
    processBatch: (batch: Batcher<Key, Id, Result>['batchMap']) => Promise<any>
  }) {
    this.batchMap = new Map();
    this.delay = options.delay ?? 0;
    this.debounce = options.debounce ?? false;
    this._processBatch = options.processBatch;
  }

  private async processBatch() {
    this.processing = true;
    try {
      await this._processBatch(this.batchMap);
    } finally {
      this.processing = false;
      this.timeoutId = undefined;
      if(this.batchMap.size) {
        this.scheduleBatch();
      }
    }
  }

  private scheduleBatch() {
    // * what is added while a batch is on its way waits for it: one batch at a time, a debounced one too
    if(this.processing) {
      return;
    }

    if(this.debounce && this.timeoutId) {
      clearTimeout(this.timeoutId);
      this.timeoutId = undefined;
    }

    if(!this.timeoutId) {
      this.timeoutId = ctx.setTimeout(() => {
        this.processBatch();
      }, this.delay);
    }
  }

  public addToBatch(key: Key, id: Id): Promise<Result> {
    if(!this.batchMap.has(key)) {
      this.batchMap.set(key, new Map());
    }

    const idMap = this.batchMap.get(key)!;
    const existingPromise = idMap.get(id);

    if(existingPromise) {
      return existingPromise;
    } else {
      const promise = deferredPromise<Result>();
      idMap.set(id, promise);
      this.scheduleBatch();
      return promise;
    }
  }
}
