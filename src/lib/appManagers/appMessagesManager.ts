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
import bigInt from 'big-integer';
import {nextRandomUint, randomBytes, randomLong} from '@helpers/random';
import {BotCommand, Chat, ChatFull, Dialog as MTDialog, DocumentAttribute, EphemeralMessage, EphemeralSendMessage, InputMedia, InputMessage, InputMessageReadMetric, InputSingleMedia, Message, MessageAction, MessageEntity, MessageFwdHeader, MessageMedia, MessageReplies, MessageReplyHeader, MessagesBotCallbackAnswer, MessagesDialogs, MessagesFilter, MessagesMessages, MethodDeclMap, PageBlock, PeerNotifySettings, PhotoSize, SendMessageAction, Update, Photo, Updates, ReplyMarkup, InputPeer, InputPhoto, InputDocument, WebPage, GeoPoint, InputChannel, InputDialogPeer, ReactionCount, MessagePeerReaction, MessagesSearchCounter, Peer, MessageReactions, Document, InputFile, Reaction, ForumTopic as MTForumTopic, MessagesForumTopics, MessagesGetReplies, MessagesGetHistory, MessagesAffectedHistory, MessagesAffectedMessages, MessagesTranscribedAudio, ReadParticipantDate, WebDocument, MessagesSearch, MessagesSearchGlobal, InputReplyTo, MessagesSendMessage, MessagesSendMedia, MessagesGetSavedHistory, MessagesSavedDialogs, SavedDialog as MTSavedDialog, User, MissingInvitee, TextWithEntities, ChannelsSearchPosts, FactCheck, SponsoredMessage, MessagesSponsoredMessages, InputGroupCall, TodoItem, TodoCompletion, SearchPostsFlood, MessagesDeleteSavedHistory, ChannelsDeleteParticipantHistory, MessagesDeleteHistory, MessagesDeleteTopicHistory, RichMessage, RichText} from '@layer';
import type {InputRichMessage, StarsAmount} from '@layer';
import {ArgumentTypes, InvokeApiOptions, Modify} from '@types';
import {LogTypes} from '@lib/logger';
import {ReferenceBytes, ReferenceContext} from '@lib/storages/references';
import {AnyDialog, FilterType, GLOBAL_FOLDER_ID} from '@lib/storages/dialogs';
import {ChatRights} from '@appManagers/appChatsManager';
import {MyDocument} from '@appManagers/appDocsManager';
import {MyPhoto} from '@appManagers/appPhotosManager';
import DEBUG from '@config/debug';
import SlicedArray, {Slice, SliceEnd} from '@helpers/slicedArray';
import {BROADCAST_HISTORY_PAGE, CHANNEL_CUTOFF_RETRY_LIMIT, EPHEMERAL_MESSAGE_ID_OFFSET, FOLDER_ID_ALL, FOLDER_ID_ARCHIVE, GENERAL_TOPIC_ID, HIDDEN_PEER_ID, MESSAGES_ALBUM_MAX_SIZE, MUTE_UNTIL, NULL_PEER_ID, REAL_FOLDERS, REAL_FOLDER_ID, REPLIES_HIDDEN_CHANNEL_ID, REPLIES_PEER_ID, SEND_WHEN_ONLINE_TIMESTAMP, SERVICE_PEER_ID, STAKE_DICE_EMOTICON, TEST_NO_SAVED, THUMB_TYPE_FULL, TOPIC_COLORS} from '@appManagers/constants';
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
import isNonSupportBot from '@appManagers/utils/bots/isNonSupportBot';
import parseMarkdown from '@lib/richTextProcessor/parseMarkdown';
import getServerMessageId from '@appManagers/utils/messageId/getServerMessageId';
import getDialogsPaginationOffsets from '@appManagers/utils/dialogs/getDialogsPaginationOffsets';
import getReadMaxIdIfUnread from '@appManagers/utils/messages/getReadMaxIdIfUnread';
import isOwnMessage from '@appManagers/utils/messages/isOwnMessage';
import isEphemeralMessageId from '@appManagers/utils/messageId/isEphemeralMessageId';
import isEphemeralMessage from '@appManagers/utils/messages/isEphemeralMessage';
import isAnchoredEphemeralMessage from '@appManagers/utils/messages/isAnchoredEphemeralMessage';
import getPaidSuggestedPostType from '@appManagers/utils/messages/getPaidSuggestedPostType';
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
import withTimeout from '@helpers/schedulers/withTimeout';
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
import getRichMessageSerializedSize from '@appManagers/utils/richMessage/getRichMessageSerializedSize';
import resolveRichMessageMapAvailability from '@appManagers/utils/richMessage/resolveMapAvailability';
import reactionsEqual from '@appManagers/utils/reactions/reactionsEqual';
import getPeerActiveUsernames from '@appManagers/utils/peers/getPeerActiveUsernames';
import {BroadcastEvents} from '@lib/rootScope';
import setBooleanFlag from '@helpers/object/setBooleanFlag';
import getMessageThreadId from '@appManagers/utils/messages/getMessageThreadId';
import {isInMessageScope, type MessageScope, type MessageScopeFilter} from '@appManagers/utils/messages/messageDeletions';
import getPeerThreadKey from '@appManagers/utils/messages/getPeerThreadKey';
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
import {mergeSortedArrays} from '@helpers/array/mergeSortedArrays';
import getSearchType from '@appManagers/utils/messages/getSearchType';
import getMainGroupedMessage from '@appManagers/utils/messages/getMainGroupedMessage';
import getUnreadReactions from '@appManagers/utils/messages/getUnreadReactions';
import hasUnreadPollVotes from '@appManagers/utils/messages/hasUnreadPollVotes';
import isChannelPostDiscussion from '@appManagers/utils/messages/isChannelPostDiscussion';
import isMentionUnread from '@appManagers/utils/messages/isMentionUnread';
import isOwnScheduledMessage from '@appManagers/utils/messages/isOwnScheduledMessage';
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
import getMessageTextVersion from '@appManagers/utils/messages/getMessageTextVersion';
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
import LocalTranscriptions, {LocalTranscription, LocalTranscriptionsRecords} from '@appManagers/utils/messages/localTranscriptions';

const DO_NOT_READ_HISTORY = false;
const DO_NOT_SEND_MESSAGES = false;
const SEND_MESSAGES_TO_PAID_QUEUE = false;
const DO_NOT_DELETE_MESSAGES = false;
const FETCH_TARGETED_MESSAGE = false;

const GLOBAL_HISTORY_PEER_ID = NULL_PEER_ID;
const TOPIC_TITLE_MAX_LENGTH = 16;
const TOPIC_TITLE_DEFAULT = 'New Chat';
/** The server's limit for messages.getPeerDialogs. */
const PEER_DIALOGS_PER_REQUEST = 100;
const EPHEMERAL_MESSAGE_KEEP_DURATION = 2 * 86400;
const EPHEMERAL_MESSAGE_PRUNE_INTERVAL = 3600e3;
const FINISHED_TRANSCRIPTIONS_MAX = 16;
const FINISHED_TRANSCRIPTION_KEEP_TIME = 60e3;
const SCHEDULED_TRANSCRIPTIONS_MAX = 32;
const EPHEMERAL_REPLY_RESOLVE_DELAY = 2e3;
const EPHEMERAL_RETRY_KEEP_DURATION = 15 * 60e3;
const EPHEMERAL_RETRY_MAX_COUNT = 20;
const STREAMED_MESSAGE_DRAFT_TTL = 30_000;
// at most as many ids per request as tdesktop sends (kReportDeliveriesPerRequest)
const DELIVERY_REPORT_DELAY = 100;
const DELIVERY_REPORTS_PER_REQUEST = 50;

const SUGGESTED_POST_MIN_THRESHOLD_SECONDS = 60;
// * tdesktop's kRequestTimeLimit of its scheduled messages
const SCHEDULED_MESSAGES_FRESH_FOR = 60e3;

export function getSuggestedPostScheduleDate(timestamp: number | undefined, serverTime: number) {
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
  isAnimated: boolean,
  audioTitle: string,
  audioPerformer: string
}>;

export type UploadedRichMessageMedia = {
  document?: Document.document,
  photo?: Photo.photo,
  spoiler?: boolean,
  type: 'audio' | 'document' | 'photo' | 'video'
};

export type PreparedRichMessageMedia = {
  document?: MyDocument,
  photo?: MyPhoto
};

export type HistoryStorageKey = `${HistoryStorage['type']}_${PeerId}` | `replies_${PeerId}_${number}` | `search_${PeerId}_${SearchStorageFilterKey}_${number}`;
export type HistoryStorage = {
  _maxId?: number,
  count: number | null,
  history: SlicedArray<number>,
  searchHistory?: SlicedArray<`${PeerId}_${number}`>,

  readonly maxId?: number,
  readPromise?: Promise<void>,
  readMaxId?: number,
  readOutboxMaxId?: number,
  triedToReadMaxId?: number,
  /** of comments only: a chat and a topic keep it in their dialog */
  unreadCount?: number,
  /** read past messages that are not loaded: how many of them were unread is for the server to say */
  isUnreadCountInexact?: boolean,

  maxOutId?: number,
  replyMarkup?: ReplyMarkup,

  readonly type: 'history' | 'replies' | 'search',
  key: HistoryStorageKey,
  wasFetched?: boolean;

  channelJoinedMid?: number,
  awaitsChannelJoined?: boolean,

  filterMessages?: (messages: MyMessage[]) => MyMessage[],
  filterMessage?: (message: MyMessage) => boolean,
  onMidInsertion?: (mid: number) => void,
  nextRate?: number,
};

export type HistoryResult = {
  count: number | null,
  history: number[],
  isEnd: ReturnType<Slice<number>['getEnds']>,
  offsetIdOffset?: number,
  nextRate?: number,
  messages?: MyMessage[],
  flood?: SearchPostsFlood
};

export type Dialog = MTDialog.dialog & {topAlbumCaptions?: Message.message[]};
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
type EphemeralMessageContent = Pick<Message.message,
  'message' | 'entities' | 'media' | 'reply_markup' | 'rich_message' | 'edit_date'
> & {invert_media?: true};

type AnchoredEphemeral = {
  ephemeralId: number,
  mid: number,
  receiverId: UserId,
  backup: EphemeralMessageContent,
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
  count: number | null,
  maxId: number
}>;
export type MessagesStorage = Map<number, Message.message | Message.messageService> & {
  peerId: PeerId,
  type: MessagesStorageType,
  key: MessagesStorageKey,
  sentFromTempId?: Map<number, number>
};
export type MessagesStorageType = 'scheduled' | 'history' | 'grouped' | 'logs' | 'welcome' | 'hint';
export type MessagesStorageKey = `${PeerId}_${MessagesStorageType}`;

const STAKE_DICE_SEED_LENGTH = 32;

type PendingAfterMsg = Partial<InvokeApiOptions & {
  afterMessageId: string,
  messageId: string
}>;

type MapValueType<A> = A extends Map<any, infer V> ? V : never;

export type BatchUpdates = {
  'messages_reactions': AppMessagesManager['batchUpdateReactions'],
  'messages_views': AppMessagesManager['batchUpdateViews']
};

type PendingSendKey = PeerId | `${PeerId}_${number}`;

function pendingSendKey(peerId: PeerId, threadId?: number): PendingSendKey {
  return threadId ? `${peerId}_${threadId}` : peerId;
}

type PendingMessageDetails = {
  peerId: PeerId,
  tempId: number,
  threadId?: number,
  storage: MessagesStorage,
  sequential?: boolean,
};

const processAfter = (cb: () => void) => {
  cb();
};

const isDialogToReload = (scheduled?: {dialog?: Dialog}) => !!scheduled && 'dialog' in scheduled && !scheduled.dialog;

const passHistoryStorageProperties: Set<keyof HistoryStorage> = new Set([
  '_maxId',
  'count',
  'readMaxId',
  'readOutboxMaxId',
  'unreadCount',
  'maxOutId',
  'replyMarkup',
  'key',
  'wasFetched'
]);

export type SuggestedPostPayload = {
  stars?: number,
  /** the price of the post being changed when it is in TON, which only its `stars` can replace */
  tonPrice?: StarsAmount.starsTonAmount,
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
  clearServerDraft: boolean,         // ! FOR INNER USE ONLY
  ephemeral: boolean,                // ! FOR INNER USE ONLY
  ephemeralReceiverId: UserId,       // ! FOR INNER USE ONLY
  forceOrdinary: boolean,             // ! FOR INNER USE ONLY
  /** layer 229: a chat's welcome message — an ephemeral template new members are sent. INNER USE ONLY */
  welcome: boolean,
  /** the topic being made for these messages. INNER USE ONLY */
  newBotforumTopic: NewBotforumTopic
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
  videoTimestamp: number
}>;

export type RequestHistoryOptions = {
  peerId?: PeerId,
  offsetId?: number,
  offsetPeerId?: PeerId,
  limit?: number,
  addOffset?: number,
  offsetDate?: number,
  threadId?: number,
  monoforumThreadId?: PeerId,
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
  // a page may leave out an album its edge cuts (it comes whole with the next page): readers tell the end by `isEnd`, not a short page
  leaveOutEdgeAlbums?: boolean,
  previewOnly?: boolean,                  // ! FOR INNER USE ONLY
  recursion?: boolean,                  // ! FOR INNER USE ONLY
  // migrationJoinMid: for a group page, the supergroup's oldest message in the list; for the supergroup's oldest page, the group's newest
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

type LocalUpdateDeleteMessages = Update.updateDeleteMessages & {peerId?: PeerId};
type ReadMessagesContents = (Update.updateChannelReadMessagesContents | Update.updateReadMessagesContents) & {local?: boolean};

type GetUnreadMentionsOptions = {
  peerId: PeerId,
  threadId?: number,
  monoforumThreadId?: PeerId,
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
  /** Takes the mark off and reads nothing: an opened chat's messages are read as they are seen */
  markOnly?: boolean,
  monoforumThreadId?: PeerId
};

type FlushHistoryArgs = {
  peerId: PeerId,
  justClear?: boolean,
  revoke?: boolean,
  threadOrSavedId?: number,
  monoforumThreadId?: PeerId,
  // date-range bounds apply only to the user-peer `messages.deleteHistory`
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

export type SendContactArgs = MessageSendingParams & {
  peerId: PeerId,
  monoforumThreadId?: PeerId,
  contactPeerId: PeerId
};

type GenerateTopicCreatedServiceMessageArgs = {
  peerId: PeerId,
  title: string
};

type NewBotforumTopic = {
  newId?: number,
  tempId: number,
  beforeMessageSendCallbacks: Array<() => void>,
  queuedMessages: Message.message[],
  /** Resolves once the messages queued for the topic have gone, also when it could not be made: they go without `newId` then */
  made: CancellablePromise<void>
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
  sendOrder: {sent?: Promise<unknown>},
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
  // ids of a paid album's files follow each other: finalizing reads them so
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
  forceFile?: boolean;
};

type EditMessageMediaArgs = {
  message: Message.message;
  text: string;
  sendFileDetails: SendFileDetails;
  options?: Partial<{
    newMedia: InputMedia;
    scheduleDate: number;
    scheduleRepeatPeriod: number;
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
    isGroupedItem?: boolean;

    onUploadDeferred?: (deferred: CancellablePromise<any>) => void;
    onThumbnailUploadDeferred?: (deferred: CancellablePromise<any>) => void;
  };

type InvokeEditMessageMediaArgs = {
  message: Message.message;
  inputMedia: InputMedia;
  entities?: MessageEntity[];
  scheduleDate?: number;
  scheduleRepeatPeriod?: number;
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
  receiverId?: UserId,
  replyTo?: InputReplyTo.inputReplyToEphemeralMessage,
  welcome?: true
};

type SendEphemeralMessageArgs = Omit<EphemeralSendMessage, 'peer' | 'receiver_id' | 'random_id'> & {
  peerId: PeerId,
  receiverId?: UserId,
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
  private groupedMessagesStorage: {[groupId: string]: MessagesStorage};
  private scheduledMessagesStorage: {[peerId: PeerId]: MessagesStorage};
  // A scheduled send can populate the storage before the server list arrives, so storage presence alone cannot mark it loaded.
  private scheduledMessagesLoaded = new WeakMap<MessagesStorage, number>();
  private welcomeMessagesStorage: {[peerId: PeerId]: MessagesStorage};
  private welcomeMessagesHashes: Map<PeerId, Long>;
  private logsMessagesStorage: {[peerId: PeerId]: MessagesStorage};
  private hintMessagesStorage: {[peerId: PeerId]: MessagesStorage};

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
  private preparingText = new Map<PendingSendKey, Promise<unknown>>();
  public pendingTopMsgs: Partial<Record<PendingSendKey, number>> = {};
  private fillConversationsPromises: {[folderId: string]: Promise<void>} = {};
  // * by the chat too, not by the temporary id alone: two empty chats both start at 0.0001
  private tempFinalizeCallbacks: {
    [fullMid: FullMid]: {
      [callbackName: string]: {
        deferred: CancellablePromise<any>,
        callback: (message: MyMessage) => Promise<any>
      }
    }
  } = {};

  private pendingNewBotforumTopics: Record<PeerId, NewBotforumTopic> = {};

  public sendSmthLazyLoadQueue = new LazyLoadQueueBase(10);
  private conversationPreviewLoadQueue = new LazyLoadQueueBase(4);
  private conversationPreviewPromises = new Map<
    PeerId,
    Promise<ConversationPreview>
  >();

  private needSingleMessages: Map<PeerId, Map<number, CancellablePromise<Message.message | Message.messageService | undefined>>> = new Map();
  private inFlightSingleMessages: Map<PeerId, Set<Map<number, CancellablePromise<Message.message | Message.messageService | undefined>>>> = new Map();
  private fetchSingleMessagesPromise: Promise<void> | undefined;
  private extendedMedia: Map<PeerId, Map<number, CancellablePromise<void>>> = new Map();
  private richMessages: Map<string, Promise<RichMessage | undefined>> = new Map();
  private richMessageRefreshes: Map<string, Promise<RichMessage | undefined>> = new Map();
  private channelAvailableMinIds: Map<PeerId, number> = new Map();
  private channelAvailableMinIdsGeneration = 0;
  private channelAvailableMinIdGenerations: Map<PeerId, number> = new Map();
  private channelAvailableMinIdRequestGenerations: Map<PeerId, number> = new Map();
  private channelAvailableMinIdsEpoch = 0;
  private richMessageChecklistEdits: Map<string, RichMessageChecklistEdit> = new Map();
  private todoChecklistBases: Map<string, Map<number, TodoCompletion | undefined>> = new Map();

  private deletedMessages: Set<string> = new Set();
  private missingMessages: Set<string> = new Set();

  private maxSeenId = 0;

  public migratedFromTo: {[peerId: PeerId]: PeerId} = {};
  public migratedToFrom: {[peerId: PeerId]: PeerId} = {};

  private newDialogsHandlePromise: Promise<any> | undefined;
  public newDialogsToHandle: Map<PeerId, {dialog?: Dialog, topics?: Map<number, ForumTopic | undefined>, saved?: Map<number, SavedDialog | undefined>}> = new Map();
  public newUpdatesAfterReloadToHandle: {[key: string]: Set<Update>} = {};

  private notificationsHandlePromise: number | undefined;
  private notificationsSyncPromise: Promise<void> | undefined;
  private notificationsToHandle: {[key: string]: {
    fwdCount: number,
    fromId: PeerId,
    topMessage?: MyMessage,
    /** Kept apart: an ordinary message that comes after it takes its place in `topMessage` */
    topMention?: MyMessage,
    /** Our own, sent at the time picked for it: apart, not to take the place of an incoming one */
    scheduledMessage?: MyMessage,
    /** A live message can replace the last missed one in the same batch, which can still hold an older mention. */
    initialSyncMaxId?: number
  }} = {};

  private reloadConversationsPromise: Promise<void> | null | undefined;
  private reloadConversationsPeers: Map<PeerId, {inputDialogPeer: InputDialogPeer, promise: CancellablePromise<Dialog | undefined>, sentRequest?: boolean}> = new Map();

  private groupedTempId = 0;
  private mediaTempId = 0;
  private mediaTempMap: {[tempId: number]: number} = {};

  private typings: {[key: string]: {action: SendMessageAction, timeout?: number}} = {};
  private uploadActionsSentAt: Map<string, number> = new Map();

  private middleware: ReturnType<typeof getMiddleware>;

  private unreadMentions: {[key: string]: SlicedArray<number>} = {};
  private goToNextMentionPromises: {[key: string]: Promise<number | undefined>} = {};

  private batchUpdates: {
    [k in keyof BatchUpdates]?: {
      callback: BatchUpdates[k],
      batch: ArgumentTypes<BatchUpdates[k]>[0]
    }
  } = {};
  private batchUpdatesDebounced: () => Promise<void>;

  private uploadFilePromises: {[fileName: string]: CancellablePromise<any>};
  private queuedFileSends: Map<string, () => void> = new Map();
  private preparedRichMessageMedia: Map<string, {
    metadata: ReturnType<AppMessagesManager['makeDocumentAndMetaForSendingFile']>,
    deferred: CancellablePromise<void>
  }> = new Map();

  private tempMids: {[peerId: PeerId]: number} = {};

  private historyMaxIdSubscribed: Map<HistoryStorageKey, number> = new Map();

  private factCheckBatcher: Batcher<PeerId, number, FactCheck>;
  private reportedDeliveries: Set<string> = new Set();
  private pendingDeliveryReports: Map<PeerId, Set<number>> = new Map();
  private deliveryReportsSending: Set<PeerId> = new Set();
  private deliveryReportsTimeout: number | undefined;
  private checklistBatcher: Batcher<string, TodoToggle, void>;

  private waitingTranscriptions: Map<string, {
    promise: CancellablePromise<MessagesTranscribedAudio>,
    peerId: PeerId,
    mid: number,
    scheduled: boolean
  }>;
  private finishedTranscriptions: Map<string, {result: MessagesTranscribedAudio, time: number}>;
  private transcriptionIds: Map<string, MessagesTranscribedAudio['transcription_id']>;
  private ratedTranscriptionIds: Set<string> = new Set();
  // Scheduled and history messages can share an id, and server transcription updates omit the scope. Keep the scope of each pending transcription by its id.
  private scheduledTranscriptionIds: Set<string>;
  private historyTranscriptionIds: Set<string>;
  private pendingTranscriptionScopes: Map<string, boolean>;
  private _localTranscriptions: LocalTranscriptions;
  private paidMessagesQueue = new PaidMessagesQueue;

  public repayRequestHandler: RepayRequestHandler;

  private streamedMessageDrafts = new StreamedMessageDrafts();
  private streamedMessageStoppableScopes = new Set<string>();
  private streamedMessageDraftTtl = STREAMED_MESSAGE_DRAFT_TTL;
  private streamedMessageDraftTimeout: number | undefined;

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
  private pendingEphemeralMessagesTimeout: number | undefined;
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
      updateReadMonoForumInbox: this.onUpdateReadMonoForumInbox,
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
      updateChannelMessageForwards: this.onUpdateChannelMessageViews,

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

    this.rootScope.addEventListener('notify_peer_type_settings', ({key, settings}) => {
      const dialogs = this.dialogsStorage.getFolderDialogs(0).concat(this.dialogsStorage.getFolderDialogs(1)) as Dialog[];
      let filterFunc: (dialog: typeof dialogs[0]) => boolean;
      if(key === 'notifyUsers') filterFunc = (dialog) => !!dialog.peerId && dialog.peerId.isUser();
      else if(key === 'notifyBroadcasts') filterFunc = (dialog) => !!dialog.peerId && this.appPeersManager.isBroadcast(dialog.peerId);
      else filterFunc = (dialog) => !!dialog.peerId && this.appPeersManager.isAnyGroup(dialog.peerId);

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
        if(!message || (message.media && message.media._ !== 'messageMediaWebPage')) {
          return;
        }

        this.modifyMessage(message, (message) => {
          const prevMedia = message.media as MessageMedia.messageMediaWebPage | undefined;
          message.media = {
            ...prevMedia,
            _: 'messageMediaWebPage',
            pFlags: prevMedia?.pFlags || {},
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
        // * a message on its way has no server id yet, and its chat stays listed
        if(!draft && !dialog.top_message) {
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
            isScheduled ? this.getScheduledMessagesStorage(message.peerId!) : undefined
          );
          if(!isScheduled) this.setDialogToStateIfMessageIsTop(message);
        }
      }
    });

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
      if(isDialog(dialog) && dialog.peerId && !(dialog.peerId.isAnyChat() && this.appChatsManager.isNewsOnly(dialog.peerId.toChatId()))) {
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

  // Keep transcription scopes through a history reset so later updates for scheduled messages still reach the right scope.
  private resetTranscriptions(keepScopes?: boolean) {
    this.waitingTranscriptions = new Map();
    this.finishedTranscriptions = new Map();
    this.transcriptionIds = new Map();
    if(keepScopes && this.pendingTranscriptionScopes) return;
    this.scheduledTranscriptionIds = new Set();
    this.historyTranscriptionIds = new Set();
    this.pendingTranscriptionScopes = new Map();
  }

  public clear = (init?: boolean) => {
    this.clearStreamedMessageDrafts(init);
    this.gramTransferDrafts.clear();

    if(this.middleware) {
      this.middleware.clean();
      this.waitingTranscriptions.forEach(({promise}) => promise.reject());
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
    this.hintMessagesStorage = {};
    this.historiesStorage = {};
    this.threadsStorage = {};
    this.searchesStorage = {};
    this.pinnedMessages = {};
    this.threadsServiceMessagesIdsStorage = {};
    this.threadsToReplies = {};
    this.references = {};
    this.resetTranscriptions(!init);
    this.pendingNewBotforumTopics = {};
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

  public getInputEntities(entities?: MessageEntity[]) {
    if(!entities?.length) {
      return;
    }

    const sendEntities = copy(entities);
    forEachReverse(sendEntities, (entity, idx, arr) => {
      if(LOCAL_ENTITIES.has(entity._)) {
        arr.splice(idx, 1);
      } else if(entity._ === 'messageEntityMentionName') {
        // * pasted from another account: with no access hash to name the person by, only the text can go
        if(!this.appUsersManager.getUser(entity.user_id) && entity.user_id !== this.appUsersManager.userId) {
          arr.splice(idx, 1);
          return;
        }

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

  /** Lives by its ephemeral id apart from the global storage; our own ephemeral media placeholder is a pending message until its echo replaces it. */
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
        peerId: message.peerId!,
        mid: message.mid!,
        message
      });
      return;
    }

    this.rootScope.dispatchEvent('message_edit', {
      storageKey,
      peerId: message.peerId!,
      mid: message.mid!,
      message
    });
  }

  public getEphemeralMessage(peerId: PeerId, ephemeralId: number) {
    const mids = this.ephemeralMidsByPeerId.get(peerId);
    const mid = mids?.get(ephemeralId);
    if(mid === undefined || !mids) {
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
      canReplyToEphemeralMessage(message) ? message.fromId?.toUserId() : undefined;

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
    const addCandidate = (botId: UserId | undefined, commands: BotCommand[] | undefined) => {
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
      addCandidate(botInfo.user_id ? +botInfo.user_id as UserId : undefined, botInfo.commands);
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
  ): EphemeralSendContext | undefined {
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
    // in a bot chat only a reply to the bot's ephemeral message reaches it (a bare command is accepted yet never delivered), so `resolveEphemeralCommand` stays with groups
    const isBotChat = peerId.isUser() && this.appUsersManager.isBot(peerId.toUserId());
    if(!this.appPeersManager.isAnyGroup(peerId) && !isBotChat) {
      return ephemeral || hasEphemeralReply ?
        this.blockEphemeralSend(peerId, 'unavailable') :
        undefined;
    }

    let replyMessage: Message | undefined;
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
    // a welcome template answers nothing: a reply the composer still holds must not ride along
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
      const firstKey = this.pendingEphemeralRetries.keys().next().value;
      if(firstKey !== undefined) {
        this.pendingEphemeralRetries.delete(firstKey);
      }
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
    if((message as Message.message)?.pFlags?.is_outgoing) {
      this.cancelUploadingEphemeralSend(message as Message.message);
      return Promise.resolve();
    }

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
    // `peer_id` only identifies a non-user chat: in a bot chat the chat is the bot (`receiver_id` out, `from_id` in; desktop PeerIdFromEphemeral)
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
    if(botId === undefined) {
      return;
    }
    const hints = this.ephemeralCallbackTopicHints.get(peerId);
    const threadId = hints?.get(botId);
    if(threadId !== undefined && hints) {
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

  private cancelUploadingEphemeralSend(message: Message.message) {
    message.uploadingFileName?.forEach((fileName) => this.apiFileManager.cancelDownload(fileName));
    if(message.random_id) {
      this.cancelPendingMessage(message.random_id);
    }
  }

  private makeLocalEphemeralMessage(message: EphemeralMessage, peerId: PeerId, id: number): Message.message {
    return {
      _: 'message',
      pFlags: {
        ...(message.pFlags.out ? {out: true} : {}),
        ...(message.pFlags.invert_media ? {invert_media: true} : {}),
        ...(message.pFlags.noforwards ? {noforwards: true} : {})
      },
      id,
      from_id: message.from_id,
      // the chat the message was put into, not the server's peer_id (in a bot chat that names the reader)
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
    let ephemeralReplyTarget: Message.message | undefined;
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
      edit_date: undefined,
      invert_media: message.pFlags.invert_media
    };
  }

  private replaceMessageContentInPlace(
    oldMessage: Message.message,
    content: EphemeralMessageContent,
    decorate?: (newMessage: Message.message) => void
  ) {
    const storage = this.getHistoryMessagesStorage(oldMessage.peerId!);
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

  /** An anchored ephemeral message stands in for an ordinary message that only this reader sees, so it must not be forwarded, quoted or linked (`isAnchoredEphemeralMessage` gates that). Returns the anchor, or undefined when it cannot take it. */
  private applyAnchoredEphemeralMessage(peerId: PeerId, message: EphemeralMessage) {
    const mid = this.getAnchoredEphemeralMid(peerId, message);
    if(mid === undefined) {
      return;
    }

    const target = this.getMessageByPeer(peerId, mid);
    // Desktop only anchors delivered single messages. Fractional mids can be pending sends or streamed drafts.
    if(
      target?._ !== 'message' ||
      target.mid === undefined ||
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

  /** A re-sent anchor (history reload): its fresh copy becomes what Revert restores, the stand-in stays on top (replacing it would lose the bot's content). */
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

  private revertAnchoredEphemeral(peerId: PeerId, ephemeralId: number) {
    const byId = this.anchoredEphemerals?.get(peerId);
    const anchored = byId?.get(ephemeralId);
    if(!anchored || !byId) {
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

  private forgetAnchoredEphemeralsForPeer(peerId: PeerId) {
    this.anchoredEphemerals?.delete(peerId);
  }

  // The caller is removing or replacing the real message, so restoring the backup here would write stale content over it.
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

    // Desktop falls back to a standalone ephemeral message when the specified anchor cannot take the substitution.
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
    mids.set(message.id, storedMessage.mid!);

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

    // an ephemeral message's keyboard becomes the chat's, and the topic's now: loading the topic's history will not bring it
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

  /** `keepPlace`: a hide stands in its message's place, so an older keyboard a history load brings is not the chat's again (an ephemeral one's place is its date, which a hide cannot keep). */
  private forgetDeletedReplyMarkup(
    peerId: PeerId,
    historyStorages: HistoryStorage[],
    deletedMids: Set<number>,
    keepPlace?: boolean
  ) {
    let replyMarkupChanged = false;
    for(const historyStorage of historyStorages) {
      const {replyMarkup} = historyStorage;
      if(replyMarkup && replyMarkup.mid !== undefined && deletedMids.has(replyMarkup.mid) && !(keepPlace && replyMarkup._ === 'replyKeyboardHide')) {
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

  /** Puts the freshest reference known here into the media of an existing file; returns what renews it once the server refuses it */
  private prepareFileReference(
    media: Parameters<AppMessagesManager['sendOther']>[0]['inputMedia']
  ): PendingAfterMsg['renewFileReference'] {
    const inputFile = media?._ === 'inputMediaDocument' || media?._ === 'inputMediaPhoto' ? media.id : undefined;
    if(inputFile?._ !== 'inputDocument' && inputFile?._ !== 'inputPhoto') {
      return;
    }

    // Use the worker's file-reference bytes. Refreshes update them in place, while the tab's copy can stay stale.
    const kept = inputFile._ === 'inputDocument' ?
      this.appDocsManager.getDoc(inputFile.id) :
      this.appPhotosManager.getPhoto(inputFile.id);
    if(kept?.file_reference) {
      inputFile.file_reference = kept.file_reference;
    }

    const usedHex = bytesToHex(inputFile.file_reference);
    return () => this.apiFileManager.renewReference(inputFile, usedHex);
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
    return validateRichMessageStructure(input, resolveRichMessageLimits(appConfig), options, getRichMessageSerializedSize(input.blocks));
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

  public invokeAfterMessageIsSent<T>(peerId: PeerId, tempId: number, callbackName: string, callback: (message: MyMessage) => Promise<T>): CancellablePromise<T> {
    const finalize = this.tempFinalizeCallbacks[makeFullMid(peerId, tempId)] ??= {};
    let obj = finalize[callbackName];
    if(!obj) {
      obj = finalize[callbackName] = {deferred: deferredPromise<T>(), callback};
      void obj.deferred.catch(noop);
    } else {
      obj.callback = callback;
    }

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
    text: string | undefined,
    options: Partial<{
      newMedia: InputMedia,
      scheduleDate: number,
      scheduleRepeatPeriod: number,
      entities: MessageEntity[],
      richMessage: RichMessagePayload
    }> & Partial<Pick<Parameters<AppMessagesManager['sendText']>[0], 'webPage' | 'webPageOptions' | 'noWebPage' | 'invertMedia' | 'noMarkdown'>> = {}
  ): Promise<void> {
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

    const mid = message.mid!;
    const peerId = message.peerId!;

    if(message.pFlags.is_outgoing) {
      return this.invokeAfterMessageIsSent(peerId, mid, 'edit', (message) => {
        return this.editMessage(message, text, options);
      });
    }

    let entities = richMessage ? [] : options.entities || [];
    if(text && !richMessage && !options.noMarkdown) {
      [text, entities] = parseMarkdown(text, entities);
    }

    const sendEntities = richMessage ? undefined : this.getInputEntities(entities);

    const inputMediaWebPage = richMessage ? undefined : this.getInputMediaWebPage(options);

    const schedule = this.getEditSchedule(message as Message.message, options);
    const invoke = () => this.apiManager.invokeApi('messages.editMessage', {
      peer: this.appPeersManager.getInputPeerById(peerId),
      id: message.id,
      message: richMessage ? undefined : text,
      media: richMessage ? undefined : options.newMedia,
      entities: sendEntities,
      rich_message: inputRichMessage,
      no_webpage: richMessage ? true : options.noWebPage,
      ...schedule,
      invert_media: richMessage ? undefined : options.invertMedia,
      ...(inputMediaWebPage ? {media: inputMediaWebPage} : {})
    });
    return this.invokeWithRichMessageReferenceRetry(inputRichMessage, invoke).then((updates) => {
      this.invalidateRichMessage(peerId, mid);
      this.apiUpdatesManager.processUpdateMessage(updates);
    }, this.onEditMessageError);
  }

  /** What an edit began with may have been moved to another time since */
  private getScheduledMessageAsKept(message: Message.message) {
    return (this.getScheduledMessageByPeer(message.peerId!, message.mid!) ?? message) as Message.message;
  }

  /**
   * An edit names the time and the period of a scheduled message again, changed or not. They are picked together, so a
   * picked time with no period stops the repeating. By the server's clock, as every `schedule_date`
   */
  private getEditSchedule(message: Message.message, picked: Pick<MessageSendingParams, 'scheduleDate' | 'scheduleRepeatPeriod'>) {
    let {scheduleDate, scheduleRepeatPeriod} = picked;
    if(!scheduleDate && message.pFlags.is_scheduled) {
      const {date, schedule_repeat_period} = this.getScheduledMessageAsKept(message);
      scheduleDate = date === SEND_WHEN_ONLINE_TIMESTAMP ? date : this.timeManager.toServerTime(date);
      scheduleRepeatPeriod ??= schedule_repeat_period;
    }

    return {
      schedule_date: scheduleDate || undefined,
      schedule_repeat_period: scheduleRepeatPeriod || undefined
    };
  }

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
    const peerId = message.peerId!;

    if(message.pFlags.is_scheduled) {
      // * the placeholder below takes the message's place in the storage, its time included
      const {date, schedule_repeat_period} = this.getScheduledMessageAsKept(message);
      Object.assign(message, {date, schedule_repeat_period});
    }

    const originalMessage = structuredClone(message);

    const isDocument = !(file instanceof File) && !(file instanceof Blob);
    if(isDocument) {
      file = this.appDocsManager.getDoc((file as MyDocument).id) || file;
    }

    let caption = text || '';

    let entities = options.entities || [];
    // * a template's caption is parsed when it is sent, and the parser moves the entities it is given
    const templateEntities = message.pFlags.welcome_template && structuredClone(entities);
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

    const mediaFlags: MessageMedia.messageMediaDocument['pFlags'] = sendFileDetails.spoiler ? {spoiler: true} : {};
    const media: MessageMedia | undefined = isDocument ? undefined : {
      _: photo ? 'messageMediaPhoto' : 'messageMediaDocument',
      pFlags: mediaFlags,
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
      pFlags: mediaFlags,
      document: file
    } as MessageMedia.messageMediaDocument : media;
    message.uploadingFileName = uploadingFileName ? [uploadingFileName] : undefined;

    const upload = () => {
      if(isDocument) {
        const inputMedia: InputMedia = {
          _: 'inputMediaDocument',
          id: getDocumentInput(file as MyDocument),
          pFlags: {...mediaFlags}
        };

        sentDeferred.resolve(inputMedia);
      } else if(file instanceof File || file instanceof Blob) {
        try {
          const uploadMediaPromise = this.uploadMediaFile({
            peerId,
            ...pickKeys(sendFileDetails, ['thumb', 'spoiler']),
            file,
            isGroupedItem: !!message.grouped_id,
            uploadingFileName: uploadingFileName!,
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

    // * templates are numbered apart from the chat's messages, one of which may have the same id
    if(message.pFlags.welcome_template) {
      try {
        return await this.editWelcomeMessage(message, text, {
          newMedia: await sentDeferred,
          entities: templateEntities,
          invertMedia: options.invertMedia
        });
      } finally {
        this.releaseTemporaryMediaCache(media);
      }
    }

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
      scheduleRepeatPeriod: options.scheduleRepeatPeriod,
      invertMedia: options.invertMedia
    });

    if(!message.pFlags.is_outgoing) {
      return callInvoke(message);
    }

    return this.invokeAfterMessageIsSent(peerId, message.mid!, 'edit', (message) => {
      if(message?._ !== 'message') return Promise.resolve();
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
    uploadFileDeferred.addNotifyListener?.((progress: Progress) => {
      sentDeferred.notifyAll?.(progress);
    });

    sentDeferred.notifyAll?.({done: 0, total: file.size});
  }

  public async uploadMediaFile({peerId, file, uploadingFileName, fileType, apiFileName, attachType, attributes, thumb, spoiler, isGroupedItem, actionName, onUploadDeferred, onThumbnailUploadDeferred}: UploadMediaFileArgs) {
    const uploadPromise = this.apiFileManager.upload({file, fileName: uploadingFileName});
    onUploadDeferred?.(uploadPromise);

    let thumbUploadPromise: ReturnType<typeof this.uploadThumbAndCover> | undefined;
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
            spoiler: spoiler || undefined,
            nosound_video: (isGroupedItem && attachType === 'video') || undefined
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

  public prepareRichMessageMedia(options: {
    sendFileDetails: SendFileDetails,
    uploadingFileName: string,
    // a file block is sent as a file (force_file); music stays an audio block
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

  public cancelRichMessageMedia(uploadingFileName: string) {
    this.apiFileManager.cancelDownload(uploadingFileName);
  }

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
    if(!uploadingFileName) {
      throw makeError('UNKNOWN', 'RICH_MESSAGE_MEDIA_FILE_REQUIRED');
    }
    if(!this.preparedRichMessageMedia.has(uploadingFileName)) {
      this.prepareRichMessageMedia({sendFileDetails, uploadingFileName, asFile});
    }

    const {metadata, deferred} = this.preparedRichMessageMedia.get(uploadingFileName)!;
    const isCurrent = () => this.preparedRichMessageMedia.get(uploadingFileName)?.deferred === deferred;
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
        photo: uploaded.photo ? this.appPhotosManager.savePhoto(uploaded.photo) : undefined,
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

  private invokeEditMessageMedia({message, inputMedia, entities, scheduleDate, scheduleRepeatPeriod, invertMedia}: InvokeEditMessageMediaArgs) {
    const sendEntities = this.getInputEntities(entities);

    return this.apiManager.invokeApi('messages.editMessage', {
      peer: this.appPeersManager.getInputPeerById(message.peerId!),
      id: message.id,
      message: message.message,
      entities: sendEntities,
      media: inputMedia,
      ...this.getEditSchedule(message, {scheduleDate, scheduleRepeatPeriod}),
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
    // * a scheduled message can have the id of one in the history
    const pendingMessage = message.pFlags.is_scheduled ?
      this.getScheduledMessageByPeer(message.peerId!, message.mid!) :
      this.getMessageByPeer(message.peerId!, message.mid!);
    this.pendingEditingMessages.delete(key);
    // * deleted meanwhile, or a scheduled one has gone: it is not to come back
    if(pendingMessage?._ !== 'message') return;

    this.releaseTemporaryMediaCache(pendingMessage.media);
    // * edited elsewhere meanwhile: that is what it is now
    if(pendingMessage.edit_date !== pending.originalMessage.edit_date) return;

    // * only what the edit changed goes back: the reactions and views that came meanwhile stay
    const restored: Message.message = {...pendingMessage, pFlags: {...pendingMessage.pFlags}};
    this.applyMessageContent(restored, this.captureMessageContent(pending.originalMessage));
    delete restored.uploadingFileName;
    this.runTempUpdateForMessageEdit(restored);
  }

  // With noPending, a terminal transcription failure resolves to empty text. Transport and flood-wait errors still reject.
  public async transcribeAudio(message: Message.message, noPending?: boolean): Promise<MessagesTranscribedAudio> {
    if(this.isEphemeralMessage(message)) {
      throw makeError('MESSAGE_ID_INVALID');
    }

    const {id} = message;
    const peerId = message.peerId!;
    const mid = message.mid!;
    const scheduled = !!message.pFlags.is_scheduled;

    const process = (result: MessagesTranscribedAudio): MessagesTranscribedAudio => {
      if(this.isOtherScopeTranscription(result.transcription_id, scheduled)) {
        return process({_: 'messages.transcribedAudio', transcription_id: 0, text: '', pFlags: {}});
      }

      // The final update can precede a pending API response. Publishing that response would leave the UI waiting for an update already received.
      const finished = result.pFlags.pending && result.transcription_id ?
        this.finishedTranscriptions.get('' + result.transcription_id) :
        undefined;
      if(finished) {
        result = finished.result;
      }

      if(scheduled) {
        this.noteTranscription(true, result.transcription_id, !!result.pFlags.pending);
        this.onTranscribedAudio(peerId, mid, result.text, !!result.pFlags.pending, result.transcription_id, true);
        return result;
      }

      this.noteTranscription(false, result.transcription_id, !!result.pFlags.pending);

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

    const params = {
      peer: this.appPeersManager.getInputPeerById(peerId),
      msg_id: id
    };
    const ret = this.apiManager.invokeApiSingleProcess({
      method: 'messages.transcribeAudio',
      params,
      // Scheduled and history messages can produce identical request parameters, so they need distinct deduplication keys.
      options: {cacheKey: (scheduled ? 'scheduled_' : '') + JSON.stringify(params)},
      processResult: process,
      processError: (error) => {
        if(error.type === 'TRANSCRIPTION_FAILED' || error.type === 'MSG_VOICE_MISSING') {
          const result = process({
            _: 'messages.transcribedAudio',
            transcription_id: 0,
            text: '',
            pFlags: {}
          });
          // A terminal error on a later request can be the last word for earlier pending requests of the same message.
          this.waitingTranscriptions.forEach((waiting) => {
            if(waiting.peerId === peerId && waiting.mid === mid && waiting.scheduled === scheduled) {
              waiting.promise.resolve(result);
            }
          });
        }

        throw error;
      }
    });

    if(!noPending) {
      return ret;
    }

    return ret.then((result) => {
      if(!result.pFlags.pending) return result;
      const transcriptionId = '' + result.transcription_id;
      const finished = this.finishedTranscriptions.get(transcriptionId);
      if(finished) {
        return finished.result;
      }

      let waiting = this.waitingTranscriptions.get(transcriptionId);
      if(!waiting) {
        const promise = deferredPromise<MessagesTranscribedAudio>();
        waiting = {promise, peerId, mid, scheduled};
        this.waitingTranscriptions.set(transcriptionId, waiting);
        promise.finally(() => {
          this.waitingTranscriptions.delete(transcriptionId);
        }).catch(noop);
      }

      return waiting.promise;
    }, (error: ApiError) => {
      if(error?.type === 'TRANSCRIPTION_FAILED' || error?.type === 'MSG_VOICE_MISSING') {
        return {_: 'messages.transcribedAudio', transcription_id: 0, text: '', pFlags: {}} as MessagesTranscribedAudio;
      }

      throw error;
    });
  }

  public getLocalTranscriptionsStore() {
    return this._localTranscriptions ??= new LocalTranscriptions(
      this.appStoragesManager.getBotStore<LocalTranscriptionsRecords>('transcriptions'),
      {
        isChannel: (peerId) => this.appPeersManager.isChannel(peerId),
        getMessage: (peerId, mid) => this.getMessageByPeer(peerId, mid),
        getLegacyMessage: (mid) => this.getMessageById(mid),
        getUser: () => this.appStoragesManager.getBotStoresUser(),
        settle: (userId) => this.appStoragesManager.settleBotStore('transcriptions', userId, true),
        whileStoreStays: (task) => this.appStoragesManager.whileBotStoreStays(task),
        isCutOff: (peerId, mid) => this.isMessageIdUnavailableByChannelCutoff(peerId, mid),
        lockName: `tweb-transcriptions-${this.getAccountNumber()}`
      }
    );
  }

  public getLocalTranscription(peerId: PeerId, mid: number) {
    return this.getLocalTranscriptionsStore().get(peerId, mid);
  }

  public saveLocalTranscription(peerId: PeerId, mid: number, transcription: LocalTranscription, startedAt: number, scope?: MessageScope) {
    return this.getLocalTranscriptionsStore().set(peerId, mid, transcription, startedAt, scope);
  }

  public deleteKeptOfPeer(peerId: PeerId, maxId?: number) {
    this.appWidgetsManager.deletePeerWidgetStorage(peerId, maxId);
    this.getLocalTranscriptionsStore().deletePeer(peerId, maxId);
  }

  public deleteKeptOfMessages(peerId: PeerId, scope: MessageScopeFilter) {
    this.appWidgetsManager.deleteWidgetStorageOf(peerId, (message) => isInMessageScope(message, scope));
    this.getLocalTranscriptionsStore().deleteOf(peerId, scope);
  }

  public clearLocalTranscriptions() {
    return this.getLocalTranscriptionsStore().clear();
  }

  public canRateTranscription(peerId: PeerId, mid: number) {
    const transcriptionId = this.transcriptionIds.get(`${peerId}_${mid}`);
    return !!transcriptionId && !this.ratedTranscriptionIds.has('' + transcriptionId);
  }

  public rateTranscribedAudio(peerId: PeerId, mid: number, good: boolean) {
    const transcriptionId = this.transcriptionIds.get(`${peerId}_${mid}`);
    if(!transcriptionId || !this.canRateTranscription(peerId, mid)) {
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

  /** A refused send left its draft on the server; one kept here by the time it is repeated is the next message's */
  private clearRefusedDraft(options: MessageSendingParams) {
    if(!options.clearServerDraft) {
      return;
    }

    options.clearServerDraft = undefined; // the options go on to the other sending methods
    const {peerId, threadId, replyToMonoforumPeerId: monoforumThreadId} = options;
    if(!this.appDraftsManager.getDraft(peerId!, monoforumThreadId || threadId)) {
      // * at once: the dialog reloaded without the refused message would bring the draft back
      Promise.resolve(this.appDraftsManager.syncDraft({
        peerId: peerId!,
        threadId,
        monoforumThreadId,
        localDraft: {_: 'draftMessageEmpty'}
      })).catch(noop);
    }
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
      splitPart: boolean,
      // * text the user did not type is sent as it is, its Markdown unread
      noMarkdown: boolean
    }>
  ): Promise<void> {
    let peerId = options.peerId!;
    let {text} = options;
    text ||= '';
    const richMessage = options.richMessage;
    const inputRichMessage = richMessage && this.resolveInputRichMessage(richMessage.input);
    const outputRichMessage = richMessage && inputRichMessage ? this.resolveRichMessageOutput(inputRichMessage, richMessage.output) : undefined;
    // * Markdown is read only in a text the user typed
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

    const preparation = this.checkSendOptions(options);
    if(!options.scheduleDate && !ephemeralContext) {
      const keep = (key: PendingSendKey) => {
        this.preparingText.set(key, preparation);
        forgetSettledRequest(this.preparingText, key, preparation);
      };
      keep(peerId);
      const thread = options.threadId || options.replyToMonoforumPeerId;
      if(thread) keep(pendingSendKey(peerId, thread));
      const topic = this.pendingNewBotforumTopics[peerId];
      if(topic && options.replyToMsgId === topic.tempId) {
        topic.beforeMessageSendCallbacks.push(() => {
          if(this.preparingText.get(peerId) === preparation) keep(pendingSendKey(peerId, topic.newId));
        });
      }
    }
    const {config, appConfig} = await preparation;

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
        message: richMessage ? '' : text,
        entities: richMessage ? undefined : this.getInputEntities(entities),
        media: richMessage ? undefined : this.getInputMediaWebPage(options),
        rich_message: inputRichMessage,
        invert_media: richMessage ? undefined : options.invertMedia || undefined,
        query_id: options.queryId,
        reply_markup: options.replyMarkup,
        reply_to: ephemeralReplyTo || options.replyTo
      }).then(noop);
    }

    if(
      !richMessage &&
      !options.splitPart &&
      // * in a suggested post it stays text: the terms of a dice could not be changed later
      !options.suggestedPost &&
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
    const clearsDraft = this.makeDraftClearing(options);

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
          random_id: message.random_id!,
          reply_to: replyTo,
          query_id: options.queryId!,
          id: options.resultId!,
          clear_draft: clearsDraft(),
          schedule_date: options.scheduleDate || undefined,
          silent: options.silent,
          send_as: sendAs,
          allow_paid_stars: paidStars
        }, sentRequestOptions);
      } else {
        let media: InputMedia | undefined;
        if(options.suggestedPost?.changeMid) {
          const changingMessage = this.getMessageByPeer(peerId, options.suggestedPost.changeMid);
          if(changingMessage?._ === 'message' && changingMessage.media)
            media = makeMessageMediaInputForSuggestedPost(changingMessage.media);
        }

        const commonOptions: Partial<MessagesSendMessage | MessagesSendMedia> = {
          peer: inputPeer,
          message: richMessage ? '' : text,
          random_id: message.random_id,
          reply_to: replyTo,
          entities: sendEntities,
          clear_draft: clearsDraft(),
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

        // * an expired file reference is renewed and the send goes once more within the same request, which a later send in the chat waits for
        sentRequestOptions.renewFileReference = inputRichMessage?._ === 'inputRichMessage' ?
          () => this.refreshInputRichMessageReferences(inputRichMessage) :
          this.prepareFileReference(media);

        apiPromise = this.apiManager.invokeApiAfter(
          richMessage || (!options.webPage && !media) ? 'messages.sendMessage' : 'messages.sendMedia',
          mergedOptions,
          sentRequestOptions
        );
      }

      this.pendingAfterMsgs[peerId] = sentRequestOptions;

      return apiPromise.then((updates: Updates | undefined) => {
        if(updates?._ === 'updateShortSentMessage') {
          // * fix copying object with promise
          const promise = message.promise;
          delete message.promise;
          const newMessage = copy(message);
          defineNotNumerableProperties(message, ['promise']);
          message.promise = promise;

          // * the copy is of a message saved already, whose date saveMessage leaves as it is
          newMessage.date = updates.date - this.timeManager.getServerTimeOffset();
          newMessage.id = updates.id;
          newMessage.media = updates.media;
          newMessage.entities = updates.entities;
          newMessage.ttl_period = updates.ttl_period;
          this.wrapMessageEntities(newMessage);
          if(updates.pFlags.out) {
            newMessage.pFlags.out = true;
          }

          // * only a sent message is answered so: a scheduled one went at once (the person it waited for is online)
          if(options.scheduleDate) {
            delete newMessage.pFlags.is_scheduled;
            delete newMessage.schedule_repeat_period;
            delete newMessage.storageKey;
          }

          const {pts, pts_count} = updates;

          this.apiUpdatesManager.processLocalUpdate({
            _: 'updateMessageID',
            random_id: message.random_id!,
            id: newMessage.id
          });

          this.apiUpdatesManager.processLocalUpdate({
            _: isChannel ? 'updateNewChannelMessage' : 'updateNewMessage',
            message: newMessage,
            pts,
            pts_count
          });

          updates = undefined;
        } else if((updates as Updates.updates)?.updates) {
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
          clearDraft: options.clearDraft,
          messageCount: 1,
          repayCallback: (override) => {
            this.cancelPendingMessage(message.random_id);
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
      // * paid media takes only photos and plain videos: the server rejects animated documents (EXTENDED_MEDIA_TYPE_INVALID), so a GIF goes as a silent video
      options = {...options, isAnimated: false};
    }

    let file = options.file;
    let peerId = options.peerId!;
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
    const ephemeralPlaceholder = !!activeEphemeralContext && !hadMessageBefore;
    const isWelcome = !!activeEphemeralContext?.welcome;
    if(ephemeralPlaceholder && isWelcome) {
      message.pFlags.welcome_template = true;
      message.from_id = message.peer_id;
    } else if(ephemeralPlaceholder) {
      message.pFlags.ephemeral = true;
      (message as MyEphemeralMessage).ephemeral_id = 0;
      (message as MyEphemeralMessage).ephemeral_receiver_id = activeEphemeralContext.receiverId!;
    }

    let caption = options.caption || '';

    let entities = options.entities || [];
    if(caption) {
      // * a copy: they are sent with the caption again as they came, and parseMarkdown moves the ones it is given
      [caption, entities] = parseMarkdown(caption, copy(entities));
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

    // The next message can already have a different sender while this file is still uploading.
    const announceUpload = !activeEphemeralContext && !options.sendAsPeerId?.isAnyChat();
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

              // a file that did not upload (changed on disk meanwhile, refused by the server) leaves its message with the caption, marked failed below.
              // One failed file of a paid album cancels the others, whose message is the same
              const isCanceledByFailure = !!message?.error && (message.uploadingFileName?.length ?? 0) > 1;
              if(message && (activeEphemeralContext || (err as ApiError)?.type === 'UPLOAD_CANCELED' && !isCanceledByFailure)) {
                this.cancelPendingMessage(message.random_id);
              }
              if(announceUpload) {
                this.setTyping(peerId, {_: 'sendMessageCancelAction'}, undefined, options.threadId).catch(noop);
              }
              sentDeferred.reject(err);
            });

            uploadPromise.addNotifyListener((progress: Progress) => {
              const percents = Math.max(1, Math.floor(100 * progress.done / progress.total));
              if(actionName && announceUpload) {
                this.sendUploadAction(peerId, options.threadId, {_: actionName, progress: percents | 0});
              }
              sentDeferred.notifyAll?.(progress);
            });

            sentDeferred.notifyAll?.({done: 0, total: file.size});
          }

          let thumbUploadPromise: ReturnType<typeof this.uploadThumbAndCover>;
          if(this.canUploadThumb(attachType) && options.thumb?.blob) {
            thumbUploadPromise = this.uploadThumbAndCover({
              blob: options.thumb.blob,
              isCover: !!options.thumb.isCover,
              peer: this.appPeersManager.getInputPeerById(peerId),
              onUploadPromise: (promise) => thumbUpload = promise
            });
            // The thumbnail may reject before the file upload finishes. If the file fails, nothing awaits the thumbnail.
            thumbUploadPromise.catch(noop);
          }

          uploadPromise && uploadPromise.then(async(inputFile) => {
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
                    // * without this flag the server takes a silent video for a GIF, which neither paid media nor an album can hold
                    nosound_video: ((options.stars || options.isGroupedItem) && attachType === 'video') || undefined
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

            if(options.stars && !options.isGroupedItem) {
              inputMedia = {
                _: 'inputMediaPaidMedia',
                extended_media: [inputMedia],
                stars_amount: '' + options.stars
              };
            }

            sentDeferred.resolve(inputMedia);
          }, (error: ApiError) => {
            thumbUpload?.cancel?.();

            if(activeEphemeralContext && error?.type !== 'UPLOAD_CANCELED') {
              this.registerEphemeralRetry(peerId, {
                type: 'file',
                options
              });
            }

            // * marking it failed now would bring back a message the upload's catch took away
            if(message && (!message.random_id || !this.pendingByRandomId[message.random_id])) {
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
            if(uploadingFileName) {
              this.queuedFileSends.delete(uploadingFileName);
            }
            message && this.cancelPendingMessage(message.random_id);
            sentDeferred.reject(makeError('UPLOAD_CANCELED'));
          };

          if(uploadingFileName) {
            this.queuedFileSends.set(uploadingFileName, cancelQueued);
          }

          this.sendSmthLazyLoadQueue.push({
            load: () => {
              if(uploadingFileName && this.queuedFileSends.get(uploadingFileName) === cancelQueued) {
                this.queuedFileSends.delete(uploadingFileName);
              }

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
      clearDraft: options.clearDraft,
      processAfter: options.processAfter,
      noOutgoingMessage: !!activeEphemeralContext && !ephemeralPlaceholder,
      keepOutOfDialog: ephemeralPlaceholder,
      isWelcome: ephemeralPlaceholder && isWelcome
    });

    if(!options.isGroupedItem) {
      const paidStars = options.confirmedPaymentResult?.starsAmount || undefined;

      const clearsDraft = this.makeDraftClearing(options);
      const invokeSend = (inputMedia: Awaited<typeof sentDeferred>) => {
        if(activeEphemeralContext) {
          if(ephemeralPlaceholder && (!message.random_id || !this.pendingByRandomId[message.random_id])) {
            return Promise.resolve();
          }

          return this.sendEphemeralMessage({
            peerId,
            receiverId: activeEphemeralContext.receiverId,
            welcome: activeEphemeralContext.welcome,
            message: caption,
            entities: sendEntities,
            media: inputMedia,
            invert_media: options.invertMedia || undefined,
            reply_to: activeEphemeralContext.replyTo || options.replyTo,
            randomId: message.random_id
          }).then(noop).finally(() => {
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
          random_id: message.random_id!,
          reply_to: options.replyTo,
          schedule_date: options.scheduleDate,
          schedule_repeat_period: options.scheduleRepeatPeriod || undefined,
          silent: options.silent,
          entities: sendEntities,
          clear_draft: clearsDraft(),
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
        const {sendOrder} = options;
        const previous = sendOrder?.sent;
        const sent = sentDeferred.then(async(inputMedia) => {
          if(previous) {
            await previous;
            if(!this.pendingByRandomId[message.random_id!]) {
              this.releaseUnsentStars(options.confirmedPaymentResult, 1);
              return;
            }
          }
          if(announceUpload) {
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
            // an ephemeral send already said it failed: a rethrow would only be an unhandled rejection
            if(activeEphemeralContext) {
              toggleError(error);
              return;
            }

            if(attachType === 'photo' &&
              (error.type === 'PHOTO_INVALID_DIMENSIONS' ||
              error.type === 'PHOTO_SAVE_FILE_INVALID')) {
              // the server rejected the photo (e.g. oversized after editing): surface it on the bubble, nothing re-sends
              error.handled = true;
              this.releaseUnsentStars(options.confirmedPaymentResult, 1);
              toggleError(error);
              throw error;
            }

            const repayRequest = this.repayRequestHandler.tryRegisterRequest({
              error,
              clearDraft: options.clearDraft,
              messageCount: 1,
              paidStars,
              repayCallback: (override) => {
                this.cancelPendingMessage(message.random_id, true);
                this.sendFile({...options, ...override}).finally(() => {
                  this.releaseTemporaryMediaCache(message.media);
                });
              },
              reservationId: options.confirmedPaymentResult?.reservationId
            });

            toggleError(error, repayRequest);
            throw error;
          });
        }, () => { // * an upload that failed or was canceled has called the send off itself
          this.releaseUnsentStars(options.confirmedPaymentResult, 1);
          return previous;
        });
        if(sendOrder) sendOrder.sent = sent.catch(noop);

        const messagePromise = message.promise as CancellablePromise<void>;
        sentDeferred.then(
          () => messagePromise.resolve(),
          (err) => messagePromise.reject(err)
        );
      };

      if(options.confirmedPaymentResult?.canUndo) {
        if(options.clearDraft) {
          this.appDraftsManager.clearDraft({peerId, threadId: options.threadId, monoforumThreadId: options.replyToMonoforumPeerId});
        }

        upload();

        this.paidMessagesQueue.add(peerId, {
          send,
          cancel: () => {
            this.cancelPendingMessage(message.random_id);
            (message.promise as CancellablePromise<void>)?.reject();
            // * the file goes nowhere now: its upload and thumbnail stop (or never start), so the chat is not told a file is sent and later files are not held back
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
    let mediaUnread: boolean | undefined;

    const fileType = (file as Document.document).mime_type || file.type || '';
    const fileName = file instanceof File ? file.name : '';

    const attributes: DocumentAttribute[] = [];

    const isPhoto = getEnvironment().IMAGE_MIME_TYPES_SUPPORTED.has(fileType);

    const strippedPhotoSize: PhotoSize.photoStrippedSize | undefined = args.strippedBytes && {
      _: 'photoStrippedSize',
      bytes: args.strippedBytes,
      type: 'i'
    };

    let photo: MyPhoto | undefined, document: MyDocument | undefined;

    let actionName: Extract<SendMessageAction['_'], 'sendMessageUploadAudioAction' | 'sendMessageUploadDocumentAction' | 'sendMessageUploadPhotoAction' | 'sendMessageUploadRoundAction' | 'sendMessageUploadVideoAction'> | undefined;

    if(isDocument) {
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

      const tempPhoto: MyPhoto = {
        _: 'photo',
        id: mediaTempId,
        sizes: [photoSize],
        w: args.width,
        h: args.height
      } as any;

      if(strippedPhotoSize) {
        tempPhoto.sizes.unshift(strippedPhotoSize);
      }

      this.thumbsStorage.setCacheContextBlob(
        tempPhoto,
        photoSize.type,
        file as Blob,
        file.size,
        undefined,
        true
      );

      photo = this.appPhotosManager.savePhoto(tempPhoto);
    } else if(getEnvironment().VIDEO_MIME_TYPES_SUPPORTED.has(fileType as VIDEO_MIME_TYPE)) {
      attachType = 'video';
      apiFileName = 'video.mp4';
      actionName = args.isRoundMessage ? 'sendMessageUploadRoundAction' : 'sendMessageUploadVideoAction';

      const videoAttribute: DocumentAttribute.documentAttributeVideo = {
        _: 'documentAttributeVideo',
        pFlags: {
          round_message: args.isRoundMessage || undefined,
          supports_streaming: true
        },
        duration: args.duration ?? 0,
        w: args.width ?? 0,
        h: args.height ?? 0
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
      const tempDocument: MyDocument = {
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
          tempDocument,
          undefined,
          objectURLBlob,
          objectURLBlob.size,
          undefined,
          true
        );
      }

      let thumb: PhotoSize.photoSize | undefined;
      if(isPhoto) {
        attributes.push({
          _: 'documentAttributeImageSize',
          w: args.width ?? 0,
          h: args.height ?? 0
        });

        thumb = {
          _: 'photoSize',
          w: args.width ?? 0,
          h: args.height ?? 0,
          type: THUMB_TYPE_FULL,
          size: (file as Blob).size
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
            tempDocument,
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

      document = this.appDocsManager.saveDoc(tempDocument);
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

    if(messageMedia._ !== 'messageMediaPhoto' || !messageMedia.photo) throw new Error('Uploaded video cover is not a photo');

    const photo = this.appPhotosManager.savePhoto(messageMedia.photo);
    if(!photo) throw new Error('Uploaded video cover is not a photo');

    return getPhotoInput(photo);
  }

  public async sendGrouped(options: MessageSendingParams & {
    groupSizes?: number[],
    isMedia?: boolean,
    entities?: MessageEntity[],
    caption?: string,
    sendFileDetails: SendFileDetails[],
    clearDraft?: boolean,
    stars?: number
  }, sendOrder?: SendFileArgs['sendOrder']) {
    const {groupSizes} = options;
    if(groupSizes && groupSizes.length > 1) {
      // Only wait for each part to start its uploads. The sends share the order of this one selection.
      const order = {};
      let offset = 0;
      for(const size of groupSizes) {
        await this.sendGrouped({
          ...options,
          groupSizes: undefined,
          sendFileDetails: options.sendFileDetails.slice(offset, offset + size),
          effect: offset ? undefined : options.effect
        }, order);
        offset += size;
      }
      return;
    }

    let peerId = options.peerId!;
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
      return this.sendFile({...options, ...options.sendFileDetails[0], sendOrder});
    }

    let caption = options.caption || '';
    let entities = options.entities || [];
    if(caption) {
      // * a copy: they are sent with the caption again as they came, and parseMarkdown moves the ones it is given
      [caption, entities] = parseMarkdown(caption, copy(entities));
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
      this.mediaTempId += options.sendFileDetails.length;
    }

    const _results = options.sendFileDetails.map(async(details, idx) => {
      // * a paid album is one message, made by the first file: the others are its media and go into it,
      // * so they wait for it (sendFile awaits before it makes a message)
      const groupedMessage = isSingleMessageForAlbum && idx ? (await firstResult)!.message : undefined;
      const o: Parameters<AppMessagesManager['sendFile']>[0] = {
        peerId,
        forceOrdinary: true,
        isGroupedItem: true,
        isMedia: options.isMedia,
        scheduleDate: options.scheduleDate,
        silent: options.silent,
        replyToMsgId: options.replyToMsgId,
        replyTo: options.replyTo,
        replyToStoryId: options.replyToStoryId,
        replyToQuote: options.replyToQuote,
        replyToMonoforumPeerId: options.replyToMonoforumPeerId,
        threadId: options.threadId,
        newBotforumTopic: options.newBotforumTopic,
        sendAsPeerId: options.sendAsPeerId,
        invertMedia: options.invertMedia,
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

      const result = (await promise)!;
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
      message.uploadingFileName = results.map(({uploadingFileName}) => uploadingFileName).filter((name): name is string => !!name);
    }

    if(options.clearDraft) {
      callbacks.push(() => {
        this.appDraftsManager.clearDraft({peerId, threadId: options.threadId, monoforumThreadId: options.replyToMonoforumPeerId});
      });
    }

    callbacks.forEach((callback) => {
      callback();
    });

    if(DO_NOT_SEND_MESSAGES) {
      return;
    }

    const toggleError = (message: Message.message, error?: ApiError, repayRequest?: RepayRequest) => {
      if(message.error === error) {
        return;
      }

      // * a send called off meanwhile has taken its messages away: marking them failed would bring them back
      if(!message.random_id || !this.pendingByRandomId[message.random_id]) {
        return;
      }

      this.onMessagesSendError([message], error, repayRequest);
      this.rootScope.dispatchEvent('messages_pending');
    };

    const inputPeer = this.appPeersManager.getInputPeerById(peerId);
    const clearsDraft = this.makeDraftClearing(options);
    const invoke = (multiMedia: InputSingleMedia[]) => {
      if(!options.sendAsPeerId?.isAnyChat()) {
        this.setTyping(peerId, {_: 'sendMessageCancelAction'}, undefined, options.threadId);
      }

      const deferred = deferredPromise<void>();
      this.sendSmthLazyLoadQueue.push({
        load: () => {
          const paidStars = (options.confirmedPaymentResult?.starsAmount || 0) * multiMedia.length || undefined;

          return this.apiManager.invokeApi(options.stars ? 'messages.sendMedia' : 'messages.sendMultiMedia', {
            peer: inputPeer,
            reply_to: options.replyTo,
            schedule_date: options.scheduleDate,
            schedule_repeat_period: options.scheduleRepeatPeriod || undefined,
            silent: options.silent,
            clear_draft: clearsDraft(),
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
            this.failUnsentMessages(results.map(({message}) => message), updates);
            this.apiUpdatesManager.processPaidMessageUpdate({
              paidStars,
              reservationId: options.confirmedPaymentResult?.reservationId
            });

            deferred.resolve();
          }, (error: ApiError) => {
            const repayRequest = this.repayRequestHandler.tryRegisterRequest({
              error,
              clearDraft: options.clearDraft,
              paidStars,
              messageCount: multiMedia.length,
              repayCallback: (override) => {
                const messages = results.map(({message}) => message);
                // * the caption was deleted with the message that showed it
                const captioned = messages.some(({message, random_id}) => message && this.pendingByRandomId[random_id!]);
                const sendFileDetails = this.takeRefusedBack(messages, options.sendFileDetails, true);
                this.sendGrouped({
                  ...options,
                  ...override,
                  ...(!captioned && {caption: undefined, entities: undefined}),
                  sendFileDetails
                }).finally(() => {
                  results.forEach(({message}) => this.releaseTemporaryMediaCache(message.media));
                });
                return sendFileDetails.length;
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

    const promises: Promise<InputSingleMedia | undefined>[] = results.map(async({message, send}) => {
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
      if(messageMedia._ === 'messageMediaPhoto' && messageMedia.photo) {
        const photo = this.appPhotosManager.savePhoto(messageMedia.photo);
        if(photo) {
          inputMedia = getPhotoMediaInput(photo);
        }
      } else if(messageMedia._ === 'messageMediaDocument' && messageMedia.document) {
        const doc = this.appDocsManager.saveDoc(messageMedia.document);
        if(doc) {
          inputMedia = getDocumentMediaInput(doc);
        }
      }

      const copyProperties: (keyof InputMedia.inputMediaPhoto | keyof InputMedia.inputMediaDocument)[] = [
        'pFlags',
        'ttl_seconds',
        'video_cover'
      ];

      copyProperties.forEach((property) => {
        // @ts-ignore
        inputMedia[property] = originalInputMedia[property] ?? inputMedia[property];
      });

      const inputSingleMedia: InputSingleMedia = {
        _: 'inputSingleMedia',
        media: inputMedia,
        random_id: message.random_id!,
        message: ''
      };

      return inputSingleMedia;
    });

    // * the album waits for the topic being made for it: until then `replyTo` names a temporary message
    const inputsPromise = Promise.all([Promise.all(promises), options.newBotforumTopic?.made]).then(([rawInputs]) => {
      const inputs = rawInputs.filter((input): input is InputSingleMedia => !!input);
      if(!inputs.length) {
        return;
      }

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
      // * the album goes whole or not at all: a file that cannot be sent fails the others too
      results.forEach(({message}) => message.error || toggleError(message, error));
      throw error;
    });

    // * the stars were held for every file, and those left out of the album are not paid for
    const paidMessages = isSingleMessageForAlbum ? 1 : results.length;
    inputsPromise.then(
      (inputs) => this.releaseUnsentStars(options.confirmedPaymentResult, paidMessages - (inputs?.length ?? 0)),
      () => this.releaseUnsentStars(options.confirmedPaymentResult, paidMessages)
    );

    const send = () => {
      const previous = sendOrder?.sent;
      const sent = inputsPromise.then(async(inputs) => {
        if(previous) {
          await previous;
          if(inputs) {
            const remaining = inputs.filter(({random_id}) => this.pendingByRandomId[random_id]);
            this.releaseUnsentStars(options.confirmedPaymentResult, inputs.length - remaining.length);
            if(!remaining.length) return;
            inputs = remaining;
          }
        }
        return inputs && invoke(inputs);
      });
      if(!sendOrder) return sent;
      // A failed upload can finish before the preceding part has even reached the server.
      sendOrder.sent = sent.catch(() => previous);
    };
    if(options.confirmedPaymentResult?.canUndo) {
      // * queued at once, as a single file is: the time to undo runs from the confirmation
      this.paidMessagesQueue.add(peerId, {
        send: () => void send()?.catch(noop),
        // * the files' uploads stop with it, as a single file's does
        cancel: () => results.forEach(({message, uploadingFileName}) => {
          this.cancelPendingMessage(message.random_id);
          uploadingFileName && this.apiFileManager.cancelDownload(uploadingFileName);
        })
      });
      return sendOrder ? undefined : inputsPromise.then(noop);
    }

    return send();
  }

  private releaseUnsentStars(payment: MessageSendingParams['confirmedPaymentResult'], messageCount: number) {
    if(payment?.reservationId && payment.starsAmount && messageCount) {
      this.apiUpdatesManager.releaseReservedStars(payment.reservationId, payment.starsAmount * messageCount);
    }
  }

  public sendContact({contactPeerId, monoforumThreadId, ...options}: SendContactArgs) {
    return this.sendOther({
      replyToMonoforumPeerId: monoforumThreadId,
      ...options,
      inputMedia: this.appUsersManager.getContactMediaInput(contactPeerId)
    });
  }

  public getEmojiGameInfo() {
    return this.apiManager.invokeApiSingle('messages.getEmojiGameInfo');
  }

  /** `stake` is in nanotons; with none at stake it is an ordinary throw. */
  public sendStakeDice({stake, gameHash, ...options}: MessageSendingParams & {stake: string, gameHash: string}) {
    return this.sendOther({
      ...options,
      inputMedia: bigInt(stake).isZero() ? {
        _: 'inputMediaDice',
        emoticon: STAKE_DICE_EMOTICON
      } : {
        _: 'inputMediaStakeDice',
        game_hash: gameHash,
        ton_amount: stake,
        client_seed: randomBytes(STAKE_DICE_SEED_LENGTH)
      }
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
      caption: {message: string, entities?: MessageEntity[]}
    }>
  ) {
    let peerId = options.peerId!;
    const {inputMedia} = options;
    peerId = this.appPeersManager.getPeerMigratedTo(peerId) || peerId;
    options.peerId = peerId;

    // The server supplies the renderable message for games sent by short name and inline results without local media.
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
        inputMedia?._ === 'messageMediaPending' ||
        inputMedia?._ === 'inputMediaTodo' ||
        inputMedia?._ === 'inputMediaPoll' ||
        inputMedia?._ === 'inputMediaStakeDice'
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

    let media: MessageMedia | undefined;
    switch(inputMedia?._) {
      case 'inputMediaPoll': {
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
          geo: options.geoPoint!
        };
        break;
      }

      case 'inputMediaVenue': {
        media = {
          _: 'messageMediaVenue',
          geo: options.geoPoint!,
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

      case 'inputMediaDice':
      case 'inputMediaStakeDice': {
        // * no `game_outcome` until the server gives one: a stake with nothing won yet is drawn as a lost one
        media = {
          _: 'messageMediaDice',
          emoticon: inputMedia._ === 'inputMediaDice' ? inputMedia.emoticon : STAKE_DICE_EMOTICON,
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

    const clearsDraft = this.makeDraftClearing(options);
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
          random_id: message.random_id!,
          reply_to: options.replyTo,
          query_id: options.queryId!,
          id: options.resultId!,
          clear_draft: clearsDraft(),
          schedule_date: options.scheduleDate,
          silent: options.silent,
          send_as: sendAs,
          allow_paid_stars: paidStars
        }, sentRequestOptions);
      } else {
        // * an expired reference is renewed and the media sent once more within the same request, which a later send in the chat waits for
        sentRequestOptions.renewFileReference = this.prepareFileReference(inputMedia);

        const sendMedia = (media: InputMedia) => this.apiManager.invokeApiAfter('messages.sendMedia', {
          peer: this.appPeersManager.getInputPeerById(peerId),
          media,
          random_id: message.random_id!,
          reply_to: options.replyTo,
          message: message.message,
          entities: undefined,
          clear_draft: clearsDraft(),
          schedule_date: options.scheduleDate,
          schedule_repeat_period: options.scheduleRepeatPeriod || undefined,
          silent: options.silent,
          send_as: sendAs,
          update_stickersets_order: options.updateStickersetOrder,
          allow_paid_stars: paidStars,
          suggested_post: message.suggested_post
        }, sentRequestOptions);

        apiPromise = sendMedia(inputMedia as InputMedia);
        if(inputMedia?._ === 'inputMediaStakeDice') {
          apiPromise = apiPromise.catch(async(error: ApiError) => {
            if(error.type !== 'GAME_HASH_INVALID') throw error;

            const info = await this.getEmojiGameInfo().catch(noop);
            // * deleted meanwhile: the Grams are not spent on a message its sender took back
            const isPending = !!this.pendingByRandomId[message.random_id!];
            if(info?._ !== 'messages.emojiGameDiceInfo' || !isPending) throw error;

            delete sentRequestOptions.afterMessageId;
            // * the seed goes with the hash it was made for: the server must not know it before it commits to a new one
            return sendMedia({
              ...inputMedia,
              game_hash: info.game_hash,
              client_seed: randomBytes(STAKE_DICE_SEED_LENGTH)
            });
          });
        }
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
        if(inputMedia?._ === 'inputMediaStakeDice') {
          // * never offered to be sent again: that button would not name the stake, and the first one may have been taken
          this.releaseUnsentStars(options.confirmedPaymentResult, 1);
          // * unpaid, it is not kept as failed: the tab says what it lacked
          if(error.type === 'BALANCE_TOO_LOW' || RepayRequestHandler.canHandleError(error)) this.cancelPendingMessage(message.random_id);
          else toggleError(error);
          promise.reject(error);
          throw error;
        }

        const repayRequest = this.repayRequestHandler.tryRegisterRequest({
          error,
          clearDraft: options.clearDraft,
          paidStars,
          messageCount: 1,
          repayCallback: (override) => {
            this.cancelPendingMessage(message.random_id);
            this.sendOther({...options, ...override});
          },
          canResend: !noOutgoingMessage,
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

  public getMonoforumThreadId(peerId: PeerId, savedPeerId?: Peer) {
    return savedPeerId && this.appPeersManager.isMonoforum(peerId) ? this.appPeersManager.getPeerId(savedPeerId) : undefined;
  }

  public getInputReplyTo(options: MessageSendingParams): InputReplyTo | undefined {
    if(options.replyToStoryId) {
      return {
        _: 'inputReplyToStory',
        story_id: options.replyToStoryId,
        peer: this.appPeersManager.getInputPeerById(options.peerId!)
      };
    } else if(options.replyToMsgId) {
      const replyMessage = this.getMessageByPeer(options.peerId ?? NULL_PEER_ID, options.replyToMsgId);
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
          this.isEphemeralMessage(this.getMessageByPeer(options.peerId ?? NULL_PEER_ID, options.replyToMsgId))
        )
      );
    if(!isEphemeralReply) {
      return false;
    }

    this.clearReply(options);
    return true;
  }

  private clearReply(options: MessageSendingParams) {
    options.replyToMsgId = undefined;
    options.replyTo = undefined;
    options.replyToQuote = undefined;
    options.replyToPollOption = undefined;
    options.replyToPeerId = undefined;
  }

  private stripStaleEphemeralReply(options: MessageSendingParams) {
    const replyTo = options.replyTo;
    const message = options.replyToMsgId ?
      this.getMessageByPeer(options.peerId ?? NULL_PEER_ID, options.replyToMsgId) :
      replyTo?._ === 'inputReplyToEphemeralMessage' && options.peerId ?
        this.getEphemeralMessage(options.peerId, replyTo.id) :
        undefined;
    if(
      (
        (!!options.replyToMsgId && this.isEphemeralMessageId(options.replyToMsgId)) ||
        replyTo?._ === 'inputReplyToEphemeralMessage'
      ) &&
      !this.isEphemeralMessage(message)
    ) {
      return this.stripEphemeralReply(options);
    }

    return false;
  }

  private getThreadRootMsgId({peerId, threadId}: Pick<MessageSendingParams, 'peerId' | 'threadId'>) {
    return threadId && !(peerId && this.appPeersManager.isSavedDialog(peerId, threadId)) ? threadId : undefined;
  }

  public getThreadReplyToMsgId({peerId, threadId, replyToMsgId}: Pick<MessageSendingParams, 'peerId' | 'threadId' | 'replyToMsgId'>) {
    return replyToMsgId || this.getThreadRootMsgId({peerId, threadId});
  }

  public checkSendOptions(options: MessageSendingParams & Partial<{text: string}>) {
    this.stripStaleEphemeralReply(options);
    this.clearRefusedDraft(options);

    // * deleted while the reply to it was being typed in another chat: the text goes without it (as TDLib)
    if(options.replyToPeerId && options.replyToMsgId && this.isMessageDeleted(options.replyToPeerId, options.replyToMsgId)) {
      this.clearReply(options);
    }

    const {peerId} = options;
    if(peerId && this.appNotificationsManager.isSilentPosting(peerId)) {
      options.silent = true;
    }

    if(
      peerId &&
      this.appPeersManager.isBotforum(peerId) &&
      this.appPeersManager.canManageBotforumTopics(peerId) &&
      // * a part of what is being sent (a file of it, the rest of a long text) goes where the whole does, and asks for no topic again after a refusal
      (options.newBotforumTopic ? options.newBotforumTopic === this.pendingNewBotforumTopics[peerId] : !options.replyToMsgId) &&
      (!options.threadId || isTempId(options.threadId))
    ) {
      options.threadId = undefined;
      const pendingTopic = this.getPendingOrCreateBotforumTopic({peerId, title: fitSymbols(options.text || TOPIC_TITLE_DEFAULT, TOPIC_TITLE_MAX_LENGTH)});

      options.newBotforumTopic = pendingTopic;
      options.replyToMsgId = pendingTopic.tempId;
      pendingTopic.beforeMessageSendCallbacks.push(() => {
        options.threadId = pendingTopic.newId;
        options.replyToMsgId = pendingTopic.newId;
        if(options.replyTo?._ === 'inputReplyToMessage') {
          if(pendingTopic.newId) options.replyTo.reply_to_msg_id = pendingTopic.newId;
          else options.replyTo = undefined;
        }
      });
    }

    options.replyToMsgId = this.getThreadReplyToMsgId(options);
    options.replyTo ??= this.getInputReplyTo(options);

    // * make sure every sending method is awaiting the same promises
    return this.getCommonThingsForSending();
  }

  public beforeMessageSending(message: Message.message, options: Pick<MessageSendingParams, 'threadId' | 'savedReaction' | 'confirmedPaymentResult'> & Partial<{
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
      this.saveMessages([message], {storage, isScheduled: true, isOutgoing: true});
      callbacks.push(() => {
        this.rootScope.dispatchEvent('scheduled_new', message);
      });
    } else if(!options.noOutgoingMessage) {
      const storages = [
        this.getHistoryStorage(peerId),
        options.threadId ? this.getHistoryStorage(peerId, options.threadId) : undefined
      ].filter((storage): storage is HistoryStorage => !!storage);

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
      });
    }

    let pending: PendingMessageDetails | undefined;
    if(!options.noOutgoingMessage) {
      pending = this.pendingByRandomId[message.random_id!] = {
        peerId,
        tempId: messageId,
        threadId: options.threadId,
        storage,
        sequential: options.sequential
      };

      if(!options.isScheduled && !options.keepOutOfDialog) {
        this.pendingTopMsgs[peerId] = messageId;

        if(options.threadId) this.pendingTopMsgs[pendingSendKey(peerId, options.threadId)] = messageId;
      }
    }

    if(!options.isScheduled && !options.isWelcome && peerId.isUser() && peerId !== this.appPeersManager.peerId) {
      const endSuspiciousPeer = async() => this.appProfileManager.endSuspiciousPeer(peerId);
      if(pending) {
        this.invokeAfterMessageIsSent(peerId, messageId, 'endSuspiciousPeer', endSuspiciousPeer);
      } else {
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

        if(this.pendingNewBotforumTopics[peerId] && !options.threadId) {
          this.pendingNewBotforumTopics[peerId].queuedMessages.push(message);
        } else if(SEND_MESSAGES_TO_PAID_QUEUE || options.confirmedPaymentResult?.canUndo) {
          this.paidMessagesQueue.add(peerId, {
            send: () => void message?.send?.(),
            cancel: () => void this.cancelPendingMessage(message?.random_id)
          });
        } else {
          message.send?.();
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
    let postAuthor: string | undefined;
    const isBroadcast = this.appPeersManager.isBroadcast(peerId);
    if(isBroadcast) {
      const chat = this.appPeersManager.getPeer(peerId) as Chat.channel;
      const {sendAsPeerId} = options;
      if(chat.pFlags.signatures && sendAsPeerId !== peerId) {
        if(sendAsPeerId?.isAnyChat()) {
          postAuthor = (this.appPeersManager.getPeer(sendAsPeerId) as Chat.channel).title;
        } else {
          const user = this.appUsersManager.getSelf();
          postAuthor = user.first_name + (user.last_name ? ' ' + user.last_name : '');
        }
      }
    }

    let topMessage: number | undefined;
    if(options.threadId && !this.appPeersManager.isForum(peerId) && !this.appPeersManager.isBotforum(peerId)) {
      const historyStorage = this.getHistoryStorage(peerId, options.threadId);
      topMessage = historyStorage.history.first[0];
    }

    let media: MessageMedia | undefined;
    if(options.suggestedPost?.changeMid) {
      const changingMessage = this.getMessageByPeer(peerId, options.suggestedPost.changeMid);

      if(changingMessage?._ === 'message' && changingMessage.media && makeMessageMediaInputForSuggestedPost(changingMessage.media)) {
        media = changingMessage.media;
      }
    }

    let fromId: Peer | undefined;
    if(this.appPeersManager.isMonoforum(peerId) && this.appPeersManager.canManageDirectMessages(peerId)) {
      const chat = this.appChatsManager.getChat(peerId.toChatId());
      const linkedChannelId = chat?._ === 'channel' && chat?.pFlags?.monoforum && chat?.linked_monoforum_id?.toPeerId?.(true) || undefined;
      fromId = linkedChannelId ? this.appPeersManager.getOutputPeer(linkedChannelId) : undefined;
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
      views: isBroadcast ? 1 : undefined,
      pending: true,
      effect: options.effect,
      paid_message_stars: options.confirmedPaymentResult?.starsAmount || undefined,
      schedule_repeat_period: options.scheduleRepeatPeriod || undefined,
      saved_peer_id: options.replyToMonoforumPeerId ? this.appPeersManager.getOutputPeer(options.replyToMonoforumPeerId) : (peerId === this.appPeersManager.peerId ? this.appPeersManager.getOutputPeer(this.appPeersManager.peerId) : undefined),
      media,
      suggested_post: options.suggestedPost ? {
        _: 'suggestedPost',
        pFlags: {},
        price: options.suggestedPost.stars ? formatStarsAmount(options.suggestedPost.stars) : options.suggestedPost.tonPrice,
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

  private generateReplyHeader(peerId: PeerId, replyTo?: InputReplyTo): MessageReplyHeader | undefined {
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
    const replyToPeerId = replyTo.reply_to_peer_id ? this.appPeersManager.getPeerId(replyTo.reply_to_peer_id) : undefined;
    if(replyToPeerId) {
      peerId = replyToPeerId;
    }

    const channelId = this.appPeersManager.isChannel(peerId) ? peerId.toChatId() : undefined;
    // the topic is of the chat the answer goes to, whatever chat the message it answers is in
    const targetChannelId = this.appPeersManager.isChannel(replyWillBeInPeerId) ? replyWillBeInPeerId.toChatId() : undefined;
    const isSameChat = peerId === replyWillBeInPeerId;
    const isForum = this.appPeersManager.isForum(replyWillBeInPeerId);
    const isBotforum = this.appPeersManager.isBotforum(replyWillBeInPeerId);
    const replyToMsgId = this.appMessagesIdsManager.generateMessageId(replyTo.reply_to_msg_id, channelId);
    let replyToTopId = replyTo.top_msg_id ? this.appMessagesIdsManager.generateMessageId(replyTo.top_msg_id, targetChannelId) : undefined;
    const originalMessage = this.getMessageByPeer(peerId, replyToMsgId);

    if((isForum || isBotforum) && !replyToTopId && originalMessage && isSameChat) {
      replyToTopId = getMessageThreadId(originalMessage, {isForum, isBotforum});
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

    if(replyToTopId && (!isSameChat || header.reply_to_msg_id !== replyToTopId)) {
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
        if(!header.quote_rich) header.quote_text ??= (originalMessage as Message.message)?.message;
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
    let replies: MessageReplies.messageReplies | undefined;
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
    const fromPeerId = originalMessage.peerId!;
    const isBroadcast = this.appPeersManager.isBroadcast(fromPeerId);
    // * a signed channel post belongs to the channel, not to the user who signed it
    const fromId = isBroadcast && originalMessage.fromId?.isUser() ? fromPeerId : originalMessage.fromId!;
    const originalFwdFrom = originalMessage.fwd_from;
    if(
      fromId === myId &&
      fromPeerId === myId &&
      !originalFwdFrom &&
      !isReply
    ) {
      return;
    }

    // * saveMessage subtracts the server time offset from a forward header's dates, so the date copied here is compensated first; a reply header is not normalized there
    const dateOffset = isReply ? 0 : this.timeManager.getServerTimeOffset();

    const fwdHeader: MessageFwdHeader.messageFwdHeader = {
      _: 'messageFwdHeader',
      date: originalMessage.date + dateOffset,
      pFlags: {}
    };

    let privateForwardName: string | undefined;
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

  private getInputMediaWebPage(options: Parameters<AppMessagesManager['sendText']>[0]): InputMedia.inputMediaWebPage | undefined {
    if(!options.webPage) {
      return;
    }

    return {
      _: 'inputMediaWebPage',
      url: (options.webPage as WebPage.webPage).url,
      pFlags: {
        force_large_media: options.webPageOptions?.largeMedia || undefined,
        force_small_media: options.webPageOptions?.smallMedia || undefined,
        optional: options.webPageOptions?.optional || undefined
      }
    };
  }

  private generateOutgoingWebPage(
    message: Message.message,
    options: Parameters<AppMessagesManager['sendText']>[0]
  ): {media: InputMedia.inputMediaWebPage} | {no_webpage?: boolean} | {} {
    if(message._ !== 'message') {
      return {};
    }

    if(!options.webPage) {
      return {no_webpage: options.noWebPage};
    }

    message.media = {
      _: 'messageMediaWebPage',
      pFlags: {
        force_large_media: options.webPageOptions?.largeMedia || undefined,
        force_small_media: options.webPageOptions?.smallMedia || undefined
      },
      webpage: options.webPage
    };

    if(options.invertMedia) {
      message.pFlags.invert_media = true;
    }

    return {
      media: this.getInputMediaWebPage(options)!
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
      extended_media: messages.map(({media}) => ({_: 'messageExtendedMedia', media: media!})),
      stars_amount: '' + stars
    };
  }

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
    return !!(chat as Chat.channel).admin_rights?.pFlags?.anonymous;
  }

  public setDialogTopMessage(
    message: MyMessage,
    dialog?: AnyDialog
  ) {
    const peerId = message.peerId!;
    dialog ??= this.getDialogOnly(peerId);
    if(!dialog) {
      return;
    }

    const mid = message.mid!;
    dialog.top_message = mid;
    if(isDialog(dialog) && dialog.topMessageHint !== undefined && dialog.topMessageHint <= mid) {
      this.clearChannelTopMessageHint(dialog);
    }

    const historyStorage = this.getHistoryStorage(
      peerId,
      isDialog(dialog) ? undefined : getDialogKey(dialog)
    );
    historyStorage._maxId = mid;

    this.dialogsStorage.generateIndexForDialog(dialog, false, message);

    this.scheduleHandleNewDialogs(peerId, dialog);
  }

  /**
   * `updateChannelTooLong` names the channel's last message when it comes in place of a new message too big to send:
   * the chat list takes its date at once, and its preview once it is fetched, while the history, the unread count
   * and the top message wait for the channel's difference (tdesktop's `HistoryTopMessageHint`). The hint goes when
   * the top message reaches it, when it is deleted, and with the dialog reloaded.
   */
  public applyChannelTopMessageHint({channel_id: channelId, last_msg_id, last_msg_date}: Update.updateChannelTooLong) {
    if(!last_msg_id || last_msg_date === undefined || !(last_msg_date > 0) || !this.appChatsManager.isInChat(channelId)) {
      return;
    }

    const peerId = channelId.toPeerId(true);
    const dialog = this.getDialogOnly(peerId);
    const mid = this.appMessagesIdsManager.generateMessageId(last_msg_id, channelId);
    if(
      !dialog ||
      mid <= dialog.top_message ||
      mid <= (dialog.topMessageHint || 0) ||
      this.isMessageIdUnavailableByChannelCutoff(peerId, mid) ||
      this.isMessageDeleted(peerId, mid)
    ) {
      return;
    }

    this.forgetChannelTopMessagePreview(peerId);
    dialog.topMessageHint = mid;
    dialog.topMessageHintDate = last_msg_date - this.timeManager.getServerTimeOffset();
    this.scheduleHandleNewDialogs(peerId, dialog);

    // * one a history load brought is shown as it is
    if(this.getMessageByPeer(peerId, mid)) {
      return;
    }

    this.apiManager.invokeApi('channels.getMessages', {
      channel: this.appChatsManager.getChannelInput(channelId),
      id: [{_: 'inputMessageID', id: last_msg_id}]
    }).catch(noop).then((result) => {
      if(result) {
        this.appPeersManager.saveApiPeers(result as MessagesMessages.messagesChannelMessages);
      }

      // * after the peers: saving them may have reloaded or dropped the channel
      const dialog = this.getDialogOnly(peerId);
      if(dialog?.topMessageHint !== mid) {
        return;
      }

      const message = (result as MessagesMessages.messagesChannelMessages)?.messages.find((message) => {
        return message.id === last_msg_id && message._ !== 'messageEmpty';
      });
      if(!message) {
        this.clearChannelTopMessageHint(dialog, true);
        return;
      }

      // * the preview is kept apart from the history, as tdesktop's is: the post is in no history and no count until
      // * the difference brings it, and its deletion goes as that of a message never loaded
      this.saveMessageApart(message, this.getHintMessagesStorage(peerId));
      // * a new preview at the same place in the list
      this.rootScope.dispatchEvent('dialogs_multiupdate', new Map([[peerId, {dialog}]]));
    });
  }

  public clearChannelTopMessageHint(dialog: Dialog, reindex?: boolean) {
    if(dialog.peerId) {
      this.forgetChannelTopMessagePreview(dialog.peerId);
    }

    delete dialog.topMessageHint;
    delete dialog.topMessageHintDate;
    if(reindex && dialog.peerId) {
      this.scheduleHandleNewDialogs(dialog.peerId, dialog);
    }
  }

  private getHintMessagesStorage(peerId: PeerId) {
    return this.hintMessagesStorage[peerId] ??= this.createMessageStorage(peerId, 'hint');
  }

  private forgetChannelTopMessagePreview(peerId: PeerId) {
    const storage = this.hintMessagesStorage?.[peerId];
    if(!storage) {
      return;
    }

    for(const mid of [...storage.keys()]) {
      this.deleteMessageFromStorage(storage, mid);
    }

    delete this.hintMessagesStorage[peerId];
  }

  /** The chat is named, not looked up by ids: a temporary id belongs to its chat only. `peerId` is left out only for server ids that find their chat themselves. */
  public processLocalDeleteMessages(peerId: PeerId | undefined, mids: number[], affected?: Pick<MessagesAffectedMessages, 'pts' | 'pts_count'>) {
    if(peerId && this.appPeersManager.isChannel(peerId)) {
      this.apiUpdatesManager.processLocalUpdate({
        _: 'updateDeleteChannelMessages',
        channel_id: peerId.toChatId(),
        messages: mids,
        pts: affected?.pts ?? 0,
        pts_count: affected?.pts_count ?? 0
      });
      return;
    }

    const update: LocalUpdateDeleteMessages = {
      _: 'updateDeleteMessages',
      messages: mids,
      pts: affected?.pts ?? 0,
      pts_count: affected?.pts_count ?? 0,
      peerId
    };
    this.apiUpdatesManager.processLocalUpdate(update);
  }

  /**
   * Takes messages refused together off the screen to be sent again. Returns the `items` (one per message) of those
   * not deleted since
   */
  private takeRefusedBack<T>(messages: Message.message[], items: T[], preserveMedia?: boolean) {
    const left = new Set(messages.map(({random_id}) => random_id!).filter((randomId) => this.pendingByRandomId[randomId]));
    const leftItems = items.filter((_, idx) => left.has(messages[idx].random_id!));
    left.forEach((randomId) => this.cancelPendingMessage(randomId, preserveMedia));
    return leftItems;
  }

  public cancelPendingMessage(randomId: string | undefined, preserveMedia = false) {
    const pendingData = randomId ? this.pendingByRandomId[randomId] : undefined;

    if(pendingData && randomId) {
      const {peerId, tempId, storage} = pendingData;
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


  public createGramTransferDraft(options: GramTransferDraftContent & {peerId: PeerId, randomId: string}) {
    const {peerId, randomId} = options;
    if(this.pendingByRandomId[randomId]) {
      return;
    }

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
    // The send path must accept a Gram draft as a service message without a `send` callback. The wallet sends the transfer.
    this.beforeMessageSending(message as MyMessage as Message.message);
    return message.mid;
  }

  public failGramTransferDraft(randomId: string, reason: ErrorType) {
    const message = this.gramTransferDrafts.forget(randomId) && this.getSendingGramTransferDraft(randomId);
    if(!message) {
      return false;
    }

    // Keep the pending random ID so a late server message can still replace the failed draft.
    this.onMessagesSendError([message as MyMessage as Message.message], makeError(reason));
    this.rootScope.dispatchEvent('messages_pending');
    return true;
  }

  public dropGramTransferDraft(randomId: string) {
    const message = this.gramTransferDrafts.forget(randomId) && this.getSendingGramTransferDraft(randomId);
    return !!message && this.cancelPendingMessage(randomId);
  }

  private getSendingGramTransferDraft(randomId: string) {
    const pending = this.pendingByRandomId[randomId];
    const message = pending && this.getMessageFromStorage(pending.storage, pending.tempId);
    if(message?.pFlags.is_outgoing && !message.error) {
      return message;
    }
  }

  private adoptGramTransferDraft(message: MyMessage) {
    if(message._ !== 'messageService' || !this.gramTransferDrafts.size) {
      return;
    }

    const peerId = message.peerId!;
    const mid = message.mid!;
    const draft = this.gramTransferDrafts.adopt({
      peerId,
      mid,
      out: !!message.pFlags.out,
      action: message.action,
      held: !!this.getHistoryStorage(peerId).history.findSlice(mid),
      isSending: (draft) => !!this.getSendingGramTransferDraft(draft.randomId)
    });

    return draft?.randomId;
  }

  private deletePendingTopMsg(peerId: PeerId, id: number) {
    if(this.pendingTopMsgs[peerId] === id) {
      delete this.pendingTopMsgs[peerId];
    }
  }

  // * a second caller waits for the loading in progress; one cut short by `clear` is not waited for (the reset starts the map anew)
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

  // forum and botforum topics have their own historyStorage.readMaxId; only legacy reply-thread discussions merge the parent chat's cursor
  private isMergedReadCursorThread(peerId: PeerId, threadId?: number) {
    if(!threadId) {
      return false;
    }

    return !this.appChatsManager.isForum(peerId.toChatId()) && !this.appPeersManager.isBotforum(peerId);
  }

  /** Unlike {@link getReadMaxIdIfUnread} it does not collapse to 0 when nothing is unread: deciding a single message is unread with that would mark EVERY message of a read chat unread. */
  public getInboxReadMaxId(peerId: PeerId, threadId?: number) {
    const historyStorage = this.getHistoryStorage(peerId, threadId);
    if(this.isMergedReadCursorThread(peerId, threadId)) {
      if(historyStorage.readMaxId === undefined) {
        return undefined;
      }

      const chatHistoryStorage = this.getHistoryStorage(peerId);
      return Math.max(chatHistoryStorage.readMaxId ?? 0, historyStorage.readMaxId);
    }

    return historyStorage.readMaxId;
  }

  public getReadMaxIdIfUnread(peerId: PeerId, threadId?: number) {
    const historyStorage = this.getHistoryStorage(peerId, threadId);
    const readMaxId = this.getInboxReadMaxId(peerId, threadId);
    const maxId = historyStorage.maxId;
    if(readMaxId === undefined || maxId === undefined) {
      return 0;
    }

    const message = this.getMessageByPeer(peerId, maxId);
    const dialog = threadId && this.appPeersManager.isMonoforum(peerId) ?
      this.monoforumDialogsStorage.getDialogByParentIfExists(peerId, threadId) :
      this.dialogsStorage.getAnyDialog(peerId, threadId) as Dialog | ForumTopic | undefined;
    // Android opens a never-read topic at its root. Zero here would send the reader to the end.
    const fromStart = dialog?.unread_count && !getServerMessageId(readMaxId) && (!threadId || isForumTopic(dialog));
    return getReadMaxIdIfUnread({
      readMaxId: fromStart ? threadId || readMaxId + 1 : readMaxId,
      maxId,
      // * forwarded here without opening the chat, it reads none of the messages above it; one being sent is what the chat goes to
      topMessageOut: message?.pFlags?.out && (isTempId(maxId) || !dialog?.unread_count),
      mergedThread: this.isMergedReadCursorThread(peerId, threadId)
    });
  }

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
  } | null> {
    const log = this.log.bindPrefix('getTopMessages-' + nextRandomUint(16));
    let offsetId = 0;
    let offsetPeerId: PeerId | undefined;
    let offsetIndex = 0;
    query ||= undefined;

    const isSearch = !!query;
    const peerId = this.dialogsStorage.isVirtualFilter(folderId) ? folderId : undefined;
    // * the main list is paged by the date, id and peer of the LAST dialog of the previous page (as tdesktop): the oldest date seen would skip dialogs when one comes out of order
    const isDialogsList = !peerId && !isSearch && filterType !== FilterType.Forum && filterType !== FilterType.Saved;
    const paginationOffsets = isDialogsList ? this.dialogsStorage.getDialogsPaginationOffsets(folderId) : undefined;

    let offsetDate: number;
    if(paginationOffsets) {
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
        result = this.dialogsStorage.processTopics(peerId!, result) as MessagesForumTopics;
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
      if(result._ === 'messages.dialogs' || result._ === 'messages.dialogsSlice') {
        this.dialogsStorage.applyResponseTopics(result.topics, result.messages);
      }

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
          settingsAskedAt,
          draftsAskedAt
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
          return;
        }

        if(
          !maxSeenIdIncremented &&
          !this.appPeersManager.isChannel(dialog.peerId || this.dialogsStorage.getDialogPeerId(dialog))
        ) {
          this.incrementMaxSeenId(dialog.top_message);
          maxSeenIdIncremented = true;
        }

        const dialogIndex = getDialogIndex(dialog);
        if(offsetIndex && dialogIndex !== undefined && dialogIndex > offsetIndex) {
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
        } else if(isDialog(dialog) && dialog.top_message) {
          const topMessage = this.getMessageByPeer(dialog.peerId, dialog.top_message);
          if(topMessage) {
            this.setMessageUnreadByDialog(topMessage, dialog);
            this.dialogsStorage.setDialogToState(dialog);
          }
        }
      });

      if(noIdsDialogs.size) {
        const peerIds = [...noIdsDialogs.keys()];
        const promises = peerIds.map((peerId) => this.reloadConversation(peerId));
        Promise.all(promises).then(() => {
          this.rootScope.dispatchEvent('dialogs_multiupdate', noIdsDialogs);

          for(let i = 0; i < peerIds.length; ++i) {
            const peerId = peerIds[i];
            const dialog = this.getDialogOnly(peerId);
            if(dialog) {
              this.rootScope.dispatchEvent('dialog_unread', {
                peerId,
                dialog
              });
            }
          }
        });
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

      if(result._ === 'messages.forumTopics' && !isSearch && peerId) {
        this.dialogsStorage.updateForumTopicsPaginationOffsets(peerId, result.topics as ForumTopic[]);
      }

      return {
        isEnd: isEnd && slicedDialogs[slicedDialogs.length - 1] === dialogs[dialogs.length - 1],
        count: Math.max(count || 0, items.length),
        dialogs: slicedDialogs
      };
    };

    const requestOptions: InvokeApiOptions & {overwrite?: boolean} = {
      noErrorBox: true,
      overwrite
    };

    let promise: Promise<Awaited<ReturnType<typeof processResult>>>, method: string, params: any;
    if(filterType === FilterType.Forum) {
      // ! topics page by the offsets of the LAST topic of the previous page, in the server's response order: the folder's global offset date is never filled for forums (the list freezes after ~100 topics) and the tail of the locally sorted list can sit far below the loaded frontier. Server search pages by its results' tail; the top message is read from the peer's own storage (a botforum peer is a user, so a by-id lookup could pick another chat's message)
      const paginationOffsets = !isSearch && this.dialogsStorage.getForumTopicsPaginationOffsets(peerId!);
      const offsetTopicMessage = offsetTopic &&
        this.getMessageFromStorage(this.getHistoryMessagesStorage(peerId!), offsetTopic.top_message);
      promise = this.apiManager.invokeApiSingleProcess({
        method: method = 'messages.getForumTopics',
        params: params = {
          peer: this.appPeersManager.getInputPeerById(peerId!),
          limit: useLimit,
          ...(paginationOffsets ? {
            offset_date: paginationOffsets.date,
            offset_id: paginationOffsets.id,
            offset_topic: paginationOffsets.topic
          } : {
            // a kept message's date is the device's, a topic's own still the server's
            offset_date: offsetTopicMessage ? this.timeManager.toServerTime(offsetTopicMessage.date) : offsetTopic?.date || 0,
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
    let peerId = options.peerId!;
    let {fromPeerId, mids} = options;

    peerId = this.appPeersManager.getPeerMigratedTo(peerId) || peerId;
    mids = mids.slice().sort((a, b) => a - b);

    for(let i = 0, length = mids.length; i < length; ++i) {
      const mid = mids[i];
      const originalMessage = this.getMessageByPeer(fromPeerId, mid) as Message.message;
      if(originalMessage.pFlags.is_outgoing && !originalMessage.rich_message) {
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
      ];

      const flags: Array<keyof Message.message['pFlags']> = [
        'invert_media'
      ];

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
      const replyToMessageIdx = replyToMid !== undefined ? mids.indexOf(replyToMid) : -1;
      if(replyToMid && replyToMessageIdx !== -1) {
        const newReplyToMid = newMids[replyToMessageIdx];
        const topicHeader = message.reply_to as MessageReplyHeader.messageReplyHeader | undefined;
        message.reply_to = {
          _: 'messageReplyHeader',
          reply_to_msg_id: newReplyToMid,
          pFlags: {}
        };

        if(topicHeader?.pFlags?.forum_topic) {
          message.reply_to.pFlags.forum_topic = true;
          message.reply_to.reply_to_top_id = topicHeader.reply_to_top_id ?? topicHeader.reply_to_msg_id;
        }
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
      // * bailing out halfway would strand the registered messages as pending: drop them all and let the caller see the failure
      newMessages.forEach((message) => this.cancelPendingMessage(message.random_id));
      this.log.error('forwardMessages: failed to prepare messages', err, fromPeerId, mids);
      throw err;
    }

    // Resolved now, not inside `send()`: a forward waits for its topic, and a paid one for the user
    // to confirm it, by which time an ephemeral message may already be gone from the storage.
    const forwardIds = mids.map((mid) => (options.fromEphemeral ?
      (this.getMessageByPeer(fromPeerId, mid) as MyEphemeralMessage).ephemeral_id :
      getServerMessageId(mid)
    ));

    if(options.newBotforumTopic) {
      await options.newBotforumTopic.made;
      options.threadId = options.replyToMsgId = options.newBotforumTopic.newId;
    }

    const sentRequestOptions: PendingAfterMsg = {};
    if(this.pendingAfterMsgs[peerId]) {
      sentRequestOptions.afterMessageId = this.pendingAfterMsgs[peerId].messageId;
    }

    const paidStars = options.confirmedPaymentResult ? options.confirmedPaymentResult?.starsAmount * mids.length : undefined;

    const send = () => this.apiManager.invokeApiAfter('messages.forwardMessages', {
      from_peer: this.appPeersManager.getInputPeerById(fromPeerId),
      from_ephemeral: options.fromEphemeral || undefined,
      id: forwardIds,
      random_id: newMessages.map((message) => message.random_id!),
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
      this.failUnsentMessages(newMessages, updates);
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
          // * what was deleted since from the chat it is forwarded from cannot go
          const refusedMids = this.takeRefusedBack(newMessages, mids).filter((mid) => this.getMessageByPeer(fromPeerId, mid));
          this.forwardMessagesInner({...options, ...override, mids: refusedMids});
          return refusedMids.length;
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
      // deleted since it was chosen
      if(!message || isAnchoredEphemeralMessage(message)) {
        continue;
      }

      // layer 229 forwards an ephemeral message by its ephemeral id (`from_ephemeral`); the two id spaces cannot share one request
      if(this.isEphemeralMessage(message)) {
        ephemeralMids.push(mid);
      } else if(!this.isEphemeralMessageId(mid)) {
        regularMids.push(mid);
      }
    }

    const {confirmedPaymentResult} = options;
    const skippedCount = options.mids.length - regularMids.length - ephemeralMids.length;
    if(skippedCount && confirmedPaymentResult?.reservationId) {
      this.apiUpdatesManager.releaseReservedStars(confirmedPaymentResult.reservationId, skippedCount * confirmedPaymentResult.starsAmount);
    }

    options = {...options, mids: [...regularMids, ...ephemeralMids]};
    if(!options.mids.length) {
      return;
    }

    if(
      options.replyToMsgId &&
      (
        this.isEphemeralMessageId(options.replyToMsgId) ||
        this.isEphemeralMessage(this.getMessageByPeer(options.peerId ?? NULL_PEER_ID, options.replyToMsgId))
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
          fromPeerId: _channelId ? _channelId.toPeerId(true) : this.getMessageByPeer(fromPeerId, mids[0])?.peerId ?? (channelId ? this.getMigration(fromPeerId)?.prev : undefined) ?? fromPeerId,
          mids,
          fromEphemeral: false
        });
      }));
    }

    return Promise.all(promises).then(noop);
  }

  public generateEmptyMessage(mid: number): Message.message | Message.messageService | undefined {
    return undefined;
  }

  private onMessagesSendError(messages: Message.message[], error?: ApiError, repayRequest?: RepayRequest) {
    messages.forEach((message) => {
      if(message.error === error) {
        return;
      }

      const {uploadingFileName} = message;
      if(uploadingFileName && uploadingFileName.length > 1) {
        uploadingFileName.forEach((name) => {
          this.apiFileManager.cancelDownload(name);
        });
      }

      const peerId = message.peerId!;
      const mid = message.mid!;
      // * in the storage the send put it into; one no longer there (its send called off) is not put back
      const storage = this.getMessagesStorage(message.storageKey ?? this.getHistoryMessagesStorage(peerId));
      if(storage.has(mid)) this.modifyMessage(message, (message) => {
        if(error) {
          message.error = error;
          message.repayRequest = repayRequest;
        } else {
          delete message.error;
          delete message.repayRequest;
        }
      }, storage, true);

      if(error) {
        this.rootScope.dispatchEvent('message_error', {storageKey: message.storageKey, peerId, tempId: mid, error});

        const dialog = this.getDialogOnly(peerId);
        if(dialog) {
          this.rootScope.dispatchEvent('dialog_unread', {peerId, dialog});
        }
      }
    });
  }

  /** The server names the messages it did send and gives no error for the others (as tdlib's ForwardMessagesQuery) */
  private failUnsentMessages(messages: Message.message[], updates: Updates) {
    if(updates._ !== 'updates' && updates._ !== 'updatesCombined') {
      return;
    }

    const sent = new Set<string>();
    for(const update of updates.updates) {
      if(update._ === 'updateMessageID') sent.add('' + update.random_id);
    }

    const unsent = messages.filter(({random_id}) => random_id && this.pendingByRandomId[random_id] && !sent.has('' + random_id));
    if(unsent.length) {
      this.onMessagesSendError(unsent, makeError('MESSAGE_ID_INVALID'));
      this.rootScope.dispatchEvent('messages_pending');
    }
  }

  private onMessageModification(message: MyMessage, storage?: MessagesStorage | MessagesStorageKey) {
    this.setMessageToStorage(storage ?? this.getHistoryMessagesStorage(message.peerId!), message);
  }

  public updateMessageContextForDeletion(message: MyMessage, deletion?: boolean, newMid?: number) {
    // * its number may be that of a message found in the history
    if((message as Message.message).pFlags?.is_scheduled) {
      return;
    }

    const context = this.getReferenceContextByMessage(message, true);
    if(!context) {
      return;
    }

    const mid = message.mid!;
    let deleted = false;
    const {searchStorages} = context;
    searchStorages?.forEach((searchStorage) => {
      if(!deletion && searchStorage.filterMessage?.(message)) {
        return;
      }

      deleted = true;

      searchStorage.history.delete(mid);
      if(searchStorage.count) {
        searchStorage.count = Math.max(0, searchStorage.count - 1);
      }

      searchStorages.delete(searchStorage);

      if(this.historyMaxIdSubscribed.has(searchStorage.key) && !newMid) {
        this.rootScope.dispatchEvent('history_delete_key', {historyKey: searchStorage.key, mid});
      }
    });

    if(!deleted) {
      return;
    }

    if(searchStorages && !searchStorages.size) {
      delete context.searchStorages;
    }

    if(!Object.keys(context).length) {
      delete this.references[message.peerId + '_' + mid];
    }
  }

  public updateMessageContextForInserting(message: MyMessage) {
    if((message as Message.message).pFlags?.is_scheduled) {
      return;
    }

    const peerId = message.peerId!;
    const searchStorages = this.searchesStorage[peerId];
    if(!searchStorages) {
      return;
    }

    const threadId = getMessageThreadId(message, {
      isForum: this.appPeersManager.isForum(peerId),
      isBotforum: this.appPeersManager.isBotforum(peerId)
    });

    const context = this.getReferenceContextByMessage(message, true);
    const contextSearchStorages = context?.searchStorages;

    const searchStorages2 = filterUnique([searchStorages['undefined'], searchStorages[String(threadId)]].filter(Boolean));
    searchStorages2.forEach((searchStorages) => {
      for(const key in searchStorages) {
        const searchStorage = searchStorages[key];
        if(!searchStorage || contextSearchStorages?.has(searchStorage)) {
          continue;
        }

        if(!searchStorage.filterMessage?.(message)) {
          continue;
        }

        const {first, last} = searchStorage.history;
        const mid = message.mid!;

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
          const lowerIndex = slice.findIndex((_mid: number) => mid > _mid);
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
          searchStorage.onMidInsertion?.(mid);
          searchStorage.count = (searchStorage.count ?? 0) + 1;
        }

        this.log('inserting message for search filter', mid, key);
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
      this.welcomeMessagesStorage,
      this.hintMessagesStorage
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
    if(type === 'hint') return this.getHintMessagesStorage(peerId);
    return type === 'scheduled' ? this.getScheduledMessagesStorage(peerId) : this.getHistoryMessagesStorage(peerId);
  }

  public getMessageFromStorage(storage: MessagesStorage | MessagesStorageKey, mid: number) {
    storage = this.getMessagesStorage(storage);

    const localMessage = storage?.get(mid);
    if(this.isEphemeralMessage(localMessage)) {
      return localMessage;
    }

    if(storage?.type === 'history' && isGlobalHistoryMessageId(mid)) {
      storage = this.getGlobalHistoryMessagesStorage();
    }

    return storage?.get(mid)/*  || this.generateEmptyMessage(mid) */;
  }

  public setMessageToStorage(storage: MessagesStorage | MessagesStorageKey, message: MyMessage) {
    storage = this.getMessagesStorage(storage);

    const mid = message.mid!;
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
      !(message && this.isDeliveredEphemeralMessage(message))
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

    storage?.sentFromTempId?.delete(mid);
    return storage?.delete(mid);
  }

  private createMessageStorage(peerId: PeerId, type: MessagesStorageType) {
    const storage: MessagesStorage = new Map() as any;
    storage.peerId = peerId;
    storage.type = type;
    storage.key = `${peerId}_${type}`;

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
  }

  /** A server id of a basic group is account-wide, so it goes under the global history's; a temporary id stays its chat's. */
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
    let cantForward = !mids.length, cantDelete = !mids.length, cantSend = !mids.length;
    for(const mid of mids) {
      const message = this.getMessageFromStorage(storage, mid);
      if(!cantForward) {
        cantForward = !this.canForward(message);
      }

      if(!cantDelete) {
        cantDelete = !this.canDeleteMessage(message);
      }

      cantSend ||= !!getPaidSuggestedPostType(message);

      if(cantForward && cantDelete && cantSend) break;
    }

    return {cantForward, cantDelete, cantSend};
  }

  public reloadConversationOrTopic(peerId: PeerId, threadId?: number) {
    const topicId = this.getForumThreadId(peerId, threadId);
    return Promise.all([
      topicId ? this.dialogsStorage.getForumTopicById(peerId, topicId).catch(noop) : undefined,
      this.reloadConversation(peerId)
    ]);
  }

  private getThreadCountsDialog(peerId: PeerId, threadId?: number) {
    return (this.dialogsStorage.getAnyDialog(peerId, threadId) ?? this.dialogsStorage.getAnyDialog(peerId)) as Dialog | ForumTopic;
  }

  public isReloadingConversation(peerId: PeerId) {
    return this.reloadConversationsPeers.has(peerId) || isDialogToReload(this.newDialogsToHandle.get(peerId));
  }

  public reloadConversation(): Promise<void>;
  public reloadConversation(inputPeer: PeerId | InputPeer, useThrottled?: boolean): CancellablePromise<Dialog | undefined>;
  public reloadConversation(inputPeer?: PeerId | InputPeer, useThrottled?: boolean): Promise<any> {
    const log = this.log.bindPrefix('reloadConversation');
    let promise: CancellablePromise<Dialog | undefined> | undefined;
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
      // the rest is asked for once these are answered
      const reloadConversationsPeers = new Map([...this.reloadConversationsPeers].slice(0, PEER_DIALOGS_PER_REQUEST));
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
            obj?.promise.resolve(dialog as Dialog);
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

      let scope: MessageScopeFilter | undefined;
      const deletedMids: number[] = [];
      if(!affectedHistory.offset) {
        if(monoforumThreadId) {
          scope = {savedPeerId: monoforumThreadId};
        } else if(participantPeerId) {
          scope = {fromId: participantPeerId};
        } else if(isSavedDialog) {
          scope = {savedPeerId: threadOrSavedId, orFromId: this.appPeersManager.peerId};
        } else if(this.appPeersManager.isBotforum(peerId) && threadOrSavedId) {
          scope = {topics: [threadOrSavedId], isBotforum: true};
        } else if(this.appPeersManager.isForum(peerId) && threadOrSavedId) {
          scope = {topics: [threadOrSavedId]};
        }
      }

      if(minDate !== undefined || maxDate !== undefined) {
        scope = {...scope, minDate, maxDate};
      }

      const currentScope = scope;
      const filterMessage = currentScope && ((message: MyMessage) => isInMessageScope(message, currentScope));
      if(filterMessage && currentScope) {
        this.deleteKeptOfMessages(peerId, currentScope);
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
    // the days are this device's, as the dates of the kept messages (`processResult`)
    // up to the next midnight, as every client asks: only tdesktop also starts a second earlier, which might take the last message of the day before
    const min_date = minDate && this.timeManager.toServerTime(minDate);
    const max_date = maxDate && this.timeManager.toServerTime(maxDate) + 1;
    if(monoforumThreadId) {
      method = 'messages.deleteSavedHistory';
      params = {
        parent_peer: this.appPeersManager.getInputPeerById(peerId),
        peer: this.appPeersManager.getInputPeerById(monoforumThreadId),
        max_id: 0,
        min_date,
        max_date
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
        min_date,
        max_date
      };
    } else if(isSavedDialog) {
      method = 'messages.deleteSavedHistory';
      params = {
        peer: this.appPeersManager.getInputPeerById(threadOrSavedId),
        max_id: 0,
        min_date,
        max_date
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
    // channels.deleteHistory has no min_date/max_date and would wipe the whole channel: a date range goes through doFlushHistory (messages.deleteHistory)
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
      // take the highest id of the three places the top message can be read from (they drift apart); overshooting is free, the server clamps `max_id`; `getServerMessageId` maps ephemeral ids to 0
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
        // apply the `Updates` naming the ids the server actually removed (a channel keeps its creation service message; a history too big comes back as `updateChannelTooLong`)
        this.apiUpdatesManager.processUpdateMessage(updates);
        this.deleteKeptOfPeer(peerId, maxId);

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
    const clearedTopMessage = this.getDialogOnly(peerId)?.top_message;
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
        this.cancelRepayRequestsOfPeer(peerId);
        const dialog = justClear ? this.getDialogOnly(peerId) : undefined;
        // * one that came while the history was being cleared stays, and so does its count: the server knows what is left
        const hasNewMessage = !!dialog && dialog.top_message !== clearedTopMessage;
        if(dialog && !hasNewMessage) {
          // before the messages go: with no date of the last one the chat would go up the list
          this.resetUnreadCounts(peerId, dialog);
        }

        this.flushStoragesByPeerId(peerId);
        if(!hasNewMessage) {
          // after the messages went: it saves the last one with the dialog
          this.dialogsStorage.setDialogToState(dialog);
        }

        if(dialog) {
          // the last message is kept as "history was cleared", which the answer does not say
          this.reloadConversation(peerId);
        }

        // here, not in flushStoragesByPeerId: that one also runs when a channel only reloads (a deleted chat's go with
        // its dialog, dropDialogOnDeletion)
        if(justClear) {
          this.deleteKeptOfPeer(peerId);
        }
      }

      if(justClear) {
        this.clearSearchCountersCache(peerId);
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

  private resetUnreadCounts(peerId: PeerId, dialog: Dialog) {
    const releaseUnreadCount = this.dialogsStorage.prepareDialogUnreadCountModifying(dialog);
    dialog.unread_count = dialog.unread_mentions_count = dialog.unread_reactions_count = dialog.unread_poll_votes_count = 0;
    releaseUnreadCount();
    this.modifyCachedMentions({peerId, add: false});
    this.modifyCachedMentions({peerId, isReaction: true, add: false});
    this.modifyCachedMentions({peerId, isPollVote: true, add: false});
    this.dialogsStorage.processDialogForFilters(dialog);
    this.rootScope.dispatchEvent('dialog_unread', {peerId, dialog});
  }

  /** `isReloading`: `history_reload` follows once the chat is read anew */
  public flushStoragesByPeerId(peerId: PeerId, isReloading?: boolean) {
    this.forgetChannelTopMessagePreview(peerId);
    this.invalidateRichMessagesByPeerId(peerId);
    this.appTranslationsManager.resetPeerTranslations(peerId);
    this.clearStreamedMessageDraftsForPeer(peerId);
    this.rootScope.dispatchEvent('peer_history_flush', {peerId, isReloading});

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
      if(pinned.maxId !== undefined) {
        state.hiddenPinnedMessages[getPinnedMessagesKey(peerId, threadId)] = pinned.maxId;
        this.appStateManager.pushToState('hiddenPinnedMessages', state.hiddenPinnedMessages);
        this.rootScope.dispatchEvent('peer_pinned_hidden', {peerId, threadId, maxId: pinned.maxId});
      }
    });
  }

  // every cached pin of the peer, thread-scoped included: `getPinnedMessage` short-circuits on a cached `maxId` forever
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
    else if(p.maxId || p.count !== undefined) return Promise.resolve(p);

    const isMonoforumThread = !!threadId && this.appPeersManager.isMonoforum(peerId);
    return p.promise = Promise.resolve(this.getHistory({
      peerId,
      inputFilter: {_: 'inputMessagesFilterPinned'},
      offsetId: 0,
      limit: 1,
      threadId: isMonoforumThread ? undefined : threadId,
      monoforumThreadId: isMonoforumThread ? threadId : undefined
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
      this.apiUpdatesManager.processUpdateMessage(updates);
    });
  }

  public unpinAllMessages(peerId: PeerId, threadId?: number): Promise<boolean> {
    const isMonoforumThread = !!threadId && this.appPeersManager.isMonoforum(peerId);
    return this.apiManager.invokeApiSingle('messages.unpinAllMessages', {
      peer: this.appPeersManager.getInputPeerById(peerId),
      top_msg_id: threadId && !isMonoforumThread ? getServerMessageId(threadId) : undefined,
      saved_peer_id: isMonoforumThread ? this.appPeersManager.getInputPeerById(threadId) : undefined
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
      if(message.mid !== undefined && message.mid < minMid) {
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
    const groupedId = (message as Message.message).grouped_id;
    if(groupedId) return this.getMidsByGroupedId(groupedId);
    return message.mid !== undefined ? [message.mid] : [];
  }

  public filterMessages(message: MyMessage, verify: (message: MyMessage) => boolean) {
    const out: MyMessage[] = [];
    const groupedId = (message as Message.message).grouped_id;
    if(groupedId) {
      const storage = this.groupedMessagesStorage[groupedId];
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

    const channelId = this.appPeersManager.isChannel(peerId) ? peerId.toChatId() : 0;
    const newMid = this.appMessagesIdsManager.generateTempMessageId(topMessage, channelId);
    if(!tempMid || newMid > tempMid) {
      this.tempMids[peerId] = newMid;
    }

    return newMid;
  }

  public setMessageUnreadByDialog(
    message: MyMessage,
    dialog?: AnyDialog
  ) {
    const peerId = message.peerId!;
    if(!dialog || isDialog(dialog)) {
      const topicId = this.getMessageForumThreadId(peerId, message);
      if(topicId) dialog = this.getThreadCountsDialog(peerId, topicId);
    }

    dialog ??= this.getDialogOnly(peerId);
    if(!dialog || isSavedDialog(dialog)) {
      return;
    }

    if(dialog && message.mid) {
      // a thread of a channel's direct messages is read apart from its dialog
      const monoforumThreadId = message.pFlags.out ? undefined : this.getMonoforumThreadId(peerId, message.saved_peer_id);
      const threadReadMaxId = monoforumThreadId && this.threadsStorage[peerId]?.[monoforumThreadId]?.readMaxId;
      if(threadReadMaxId && message.mid <= threadReadMaxId) {
        return;
      }

      if(message.mid > dialog[message.pFlags.out ?
        'read_outbox_max_id' :
        'read_inbox_max_id']) {
        message.pFlags.unread = true;
      } else if(isForumTopic(dialog)) {
        // The top message is saved before its topic, initially with the forum's read position.
        delete message.pFlags.unread;
      }
    }
  }

  /** Every id in the header is generated against its channel; a `channel_post` that resolves to no channel is malformed (it would never match a stored mid). */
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
  }> = {}) {
    if(!message || message._ === 'messageEmpty') {
      return;
    }

    message.pFlags ??= {};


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

    const replyTo = message.reply_to;
    if(replyTo) {
      if(replyTo._ === 'messageReplyHeader') {
        const replyToPeer = replyTo.reply_to_peer_id;
        const replyToChannelId = replyToPeer ? getPeerChannelId(replyToPeer) : channelId;

        if(replyTo.reply_to_msg_id) {
          replyTo.reply_to_msg_id = message.reply_to_mid = this.appMessagesIdsManager.generateMessageId(replyTo.reply_to_msg_id, replyToChannelId);
          const key = `${this.getMessageIdPeerId(this.getReplyToPeerId(replyTo, peerId), replyTo.reply_to_msg_id)}_${replyTo.reply_to_msg_id}`;
          if(this.deletedMessages.has(key) || this.missingMessages.has(key)) {
            replyTo.reply_to_msg_deleted = true;
          }
        }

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

    // * "when online" is a mark, not a time: moved by a second, it would read as a day in 2038
    if(!overwriting && message.date !== SEND_WHEN_ONLINE_TIMESTAMP) {
      message.date -= this.timeManager.getServerTimeOffset();
    }

    const myId = this.appPeersManager.peerId;

    const fwdHeader = isMessage ? (message as Message.message).fwd_from : undefined;

    message.peerId = peerId;
    if(peerId === myId/*  && !message.from_id && !message.fwd_from */) {
      // * nobody else is to play what is in Saved Messages
      delete message.pFlags.media_unread;

      if(isMessage && !message.saved_peer_id) {
        let savedPeerId: PeerId | undefined;
        if(!fwdHeader) {
          savedPeerId = myId;
        } else if(fwdHeader.saved_from_peer) {
          message.saved_peer_id = fwdHeader.saved_from_peer;
        } else if(fwdHeader.from_id) {
          savedPeerId = myId;
        } else if(fwdHeader.from_name) {
          savedPeerId = HIDDEN_PEER_ID;
        } else {
          savedPeerId = myId;
        }

        if(!message.saved_peer_id && savedPeerId !== undefined) {
          message.saved_peer_id = this.appPeersManager.getOutputPeer(savedPeerId);
        }
      }

      const fromId = (fwdHeader?.saved_from_id/*  && (this.appPeersManager.getPeerId(fwdHeader.saved_from_id) !== myId && fwdHeader.saved_from_id) */) || fwdHeader?.from_id;
      message.fromId = fwdHeader ? (fromId && !getFwdFromName(fwdHeader) ? this.appPeersManager.getPeerId(fromId) : NULL_PEER_ID) : myId;
    } else if(message.from_id) {
      message.fromId = this.appPeersManager.getPeerId(message.from_id);
    } else {
      message.fromId = peerId;
    }

    this.setMessageUnreadByDialog(message);

    if(message._ === 'message' && fwdHeader) {
      this.normalizeForwardHeaderMessageIds(fwdHeader);

      const peer = fwdHeader.saved_from_peer || fwdHeader.from_id;
      const msgId = fwdHeader.saved_from_msg_id || fwdHeader.channel_post;
      if(peer && msgId) {
        const savedFromPeerId = this.appPeersManager.getPeerId(peer);
        const savedFromMid = this.appMessagesIdsManager.generateMessageId(msgId, getPeerChannelId(peer));
        message.savedFrom = savedFromPeerId + '_' + savedFromMid;
      }

      message.fwdFromId = fwdHeader.from_id ? this.appPeersManager.getPeerId(fwdHeader.from_id) : NULL_PEER_ID;

      if(!overwriting) {
        const offset = this.timeManager.getServerTimeOffset();
        fwdHeader.date -= offset;
        // * it is rendered instead of `date` when present, so it has to live in the same clock
        if(fwdHeader.saved_date) fwdHeader.saved_date -= offset;
      }
    }

    const unsupported = this.saveMessageMedia(message, 'media', mediaContext, options.isScheduled);

    if(isMessage && unsupported) {
      message.media = {_: 'messageMediaUnsupported'};
      message.message = '';
      delete message.entities;
      delete message.totalEntities;
    }

    if(!isMessage && message.action) {
      const action = message.action as MessageAction;
      const suffix = message.fromId === this.appUsersManager.getSelf().id ? 'You' : '';
      let migrateFrom: PeerId | undefined, migrateTo: PeerId | undefined;

      if((action as MessageAction.messageActionChatEditPhoto).photo) {
        (action as MessageAction.messageActionChatEditPhoto).photo =
          this.appPhotosManager.savePhoto((action as MessageAction.messageActionChatEditPhoto).photo, mediaContext)!;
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

        case 'messageActionChatEditPhoto':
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
                action.reason?._ === 'phoneCallDiscardReasonMissed' ?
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

    if(isMessage && storage.type === 'history') {
      this.keepAnchoredEphemeralOverRefetch(peerId, message);
    }

    if(isMessage && message.message.length && !message.totalEntities) {
      this.wrapMessageEntities(message);
    }

    if(storage.type === 'history') {
      this.appPeersManager.registerMessagePeers(message);
    }

    // Report delivery on the common save path because a history page can deliver a message that never arrived as an update.
    if(isMessage && message.report_delivery_until_date && storage.type === 'history') {
      this.reportMessageDelivery(message);
    }

    this.setMessageToStorage(storage, message);

    return message;
  }

  private reportMessageDelivery(message: Message.message) {
    const peerId = message.peerId!;
    const mid = message.mid!;
    const key = `${peerId}_${mid}`;
    if(
      this.reportedDeliveries.has(key) ||
      !message.report_delivery_until_date ||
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
        if(media.photo) {
          media.photo = this.appPhotosManager.savePhoto(media.photo, mediaContext);
        }
        break;
      }

      case 'messageMediaPoll': {
        const result = this.appPollsManager.savePoll(media.poll, media.results, message.peerId ? message as Message.message : undefined);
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
        if(media.video_cover) {
          media.video_cover = this.appPhotosManager.savePhoto(media.video_cover, mediaContext);
        }
        break;
      }

      case 'messageMediaWebPage': {
        const messageKey = message.peerId && message.mid !== undefined ?
          this.appWebPagesManager.getMessageKeyForPendingWebPage(message.peerId, message.mid, isScheduled) :
          undefined;
        const webPage = this.appWebPagesManager.saveWebPage(media.webpage, messageKey, mediaContext);

        if(!webPage) {
          delete message[key];
        } else {
          media.webpage = webPage;
        }

        break;
      }

      case 'messageMediaGame': {
        media.game = this.appGamesManager.saveGame(media.game, mediaContext);
        break;
      }

      case 'messageMediaInvoice': {
        if(media.photo) {
          media.photo = this.appWebDocsManager.saveWebDocument(media.photo);
        }
        const extendedMedia = media.extended_media;
        if(extendedMedia?._ === 'messageExtendedMedia') {
          const extendedMediaMedia = extendedMedia.media;
          if((extendedMediaMedia as MessageMedia.messageMediaPhoto).photo) {
            (extendedMediaMedia as MessageMedia.messageMediaPhoto).photo = this.appPhotosManager.savePhoto((extendedMediaMedia as MessageMedia.messageMediaPhoto).photo!, mediaContext);
          }
          (extendedMediaMedia as MessageMedia.messageMediaDocument).document = this.appDocsManager.saveDoc((extendedMediaMedia as MessageMedia.messageMediaDocument).document, mediaContext);
        }
        break;
      }

      case 'messageMediaStory': {
        const cache = this.appStoriesManager.getPeerStoriesCache(this.appPeersManager.getPeerId(media.peer));
        if(media.story) {
          media.story = this.appStoriesManager.saveStoryItems([media.story], cache)[0];
        }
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
      // remove inaccessible channel messages before saveMessages mutates the result: an old response can resurrect purged data
      forEachReverse(result.messages, (message, index, messages) => {
        if(this.isMessageUnavailableByChannelCutoff(message)) {
          messages.splice(index, 1);
        }
      });
      this.saveMessages(result.messages);
    }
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
    .filter((photo): photo is MyPhoto => !!photo);
    richMessage.documents = (richMessage.documents || [])
    .map((document) => this.appDocsManager.saveDoc(document, mediaContext))
    .filter((document): document is MyDocument => !!document);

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
    richMessage: RichMessage | undefined,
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

  /** A scheduled message is asked for by its own method: its id means another message, or none, to `messages.getMessages`. */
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
    const timeout = 2000;
    const deadline = Date.now() + timeout;
    // The composer clears before sendText has put the temporary message in history.
    const key = pendingSendKey(peerId, threadId || monoforumThreadId);
    const preparation = !forReply && this.preparingText.get(key);
    if(preparation && !await withTimeout(preparation, timeout).catch(noop)) return;
    const historyStorage = this.getHistoryStorage(peerId, threadId || monoforumThreadId);
    const slice = historyStorage.history.slice;
    if(!slice.isEnd(SliceEnd.Bottom)) {
      return;
    }

    let mids = [...slice.slice()];
    if(!forReply) {
      const positions = new Map<number, number>();
      for(const randomId in this.pendingByRandomId) {
        const {peerId: peer, tempId, threadId: pendingThread, storage} = this.pendingByRandomId[randomId];
        if(peer !== peerId || storage.type !== 'history') continue;
        const message = this.getMessageByPeer(peerId, tempId);
        if(!message?.pending) continue;
        // Channel DMs and the first send in a new bot topic enter their thread only on confirmation.
        if(monoforumThreadId && !threadId) {
          if(this.getMonoforumThreadId(peerId, message.saved_peer_id) !== monoforumThreadId) continue;
        } else if(threadId ? pendingThread !== threadId : !mids.includes(tempId)) continue;
        // As in BubbleGroups.getLateSendPosition, rank after the newest earlier send in this history.
        let position = tempId;
        for(const id of mids) {
          if(id <= tempId) break;
          const sentFromTemp = storage.sentFromTempId?.get(id);
          if(sentFromTemp !== undefined && sentFromTemp < tempId) {
            position = id;
            break;
          }
        }
        positions.set(tempId, position);
      }
      if(positions.size) {
        const compare = (a: number, b: number) => (positions.get(b) ?? b) - (positions.get(a) ?? a) ||
          Number(positions.has(b)) - Number(positions.has(a)) || b - a;
        mids = mergeSortedArrays(mids.filter((id) => !positions.has(id)), [...positions.keys()].sort(compare), compare);
      }
    }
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

    let goodMessage: Message.message | Message.messageService | undefined;
    const myPeerId = this.appPeersManager.peerId;
    for(const mid of mids) {
      let message = this.getMessageByPeer(peerId, mid);
      if(!message) {
        continue;
      }
      const good = forReply ?
        canReplyToMessage(message) :
        (myPeerId === peerId ? message.fromId === myPeerId : message.pFlags.out);

      if(good) {
        // A quick ↑ can beat the server id. Don't edit an older message or open an editor long after the keypress.
        if(!forReply && message.pending && !message.error && message.random_id && this.pendingByRandomId[message.random_id] &&
          this.canMessageBeEdited(message, 'text')) {
          const confirmed = await withTimeout(this.invokeAfterMessageIsSent(peerId, mid, 'arrowEdit', async(sent) => sent), deadline - Date.now()).catch(noop);
          if(!confirmed) return;
          message = confirmed;
        }

        // * the caption of an album can be under any of its messages: editing the first one would give it a second
        const {grouped_id: groupedId} = message as Message.message;
        const captioned = !forReply && groupedId ? this.getMessagesByGroupedId(groupedId).find(({message}) => message) : undefined;
        const target = captioned || this.getGroupsFirstMessage(message as Message.message);
        if(
          forReply ||
          // * the message an album is edited by can have its media being replaced on its own
          (await this.canEditMessage(message, 'text') && (target === message || await this.canEditMessage(target, 'text')))
        ) {
          goodMessage = target;
          break;
        }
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

  // The server interprets an empty `mids` array as a report of the peer itself.
  public reportMessages(peerId: PeerId, mids: number[], option: Uint8Array, message = '') {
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
      return !this.isEphemeralMessage(message) && !(message && isLocalMessage(message));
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

    return this.apiManager.invokeApi('folders.editPeerFolders', {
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

      this.apiUpdatesManager.processUpdateMessage(updates); // WARNING! возможно тут нужно добавлять channelId, и вызывать апдейт для каждого канала отдельно
    });
  }

  public getFilter(filterId: number) {
    return this.filtersStorage.getFilter(filterId);
  }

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
      return this.updatePinnedForumTopic(peerId, topicOrSavedId!, !!pinned);
    }

    if(isSaved) {
      return this.apiManager.invokeApi('messages.toggleSavedDialogPin', {
        peer: this.appPeersManager.getInputDialogPeerById(topicOrSavedId!),
        pinned
      }).then(() => {
        this.apiUpdatesManager.saveUpdate({
          _: 'updateSavedDialogPinned',
          peer: this.appPeersManager.getDialogPeer(topicOrSavedId!),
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

  /** Applied locally first: the server echoes the same thing back as `updatePinnedDialogs`. `order` is the pinned keys in visual order (peer ids for a folder, topic ids for a forum, saved-peer ids for Saved Messages). */
  public reorderPinnedDialogs({filterId, order}: {
    filterId: number,
    order: (PeerId | number)[]
  }) {
    const filterType = this.dialogsStorage.getFilterType(filterId);
    if(filterType !== FilterType.Forum && filterType !== FilterType.Saved && !REAL_FOLDERS.has(filterId)) {
      return this.filtersStorage.reorderPinnedDialogs(filterId, order as PeerId[]);
    }

    this.dialogsStorage.handleDialogsPinned(filterId, order);
    // * refused: the server's order is asked for again, as TDLib does
    const onRefused = (update: Update) => (err: ApiError) => {
      this.apiUpdatesManager.processLocalUpdate(update);
      throw err;
    };

    switch(filterType) {
      case FilterType.Forum: {
        return this.apiManager.invokeApi('messages.reorderPinnedForumTopics', {
          force: true,
          peer: this.appPeersManager.getInputPeerById(filterId),
          order: order.map((topicId) => getServerMessageId(topicId as number))
        }).then((updates) => {
          this.apiUpdatesManager.processUpdateMessage(updates);
        }, onRefused({_: 'updatePinnedForumTopics', peer: this.appPeersManager.getOutputPeer(filterId)}));
      }

      case FilterType.Saved: {
        return this.apiManager.invokeApi('messages.reorderPinnedSavedDialogs', {
          force: true,
          order: order.map((savedPeerId) => this.appPeersManager.getInputDialogPeerById(savedPeerId as PeerId))
        }).then(noop, onRefused({_: 'updatePinnedSavedDialogs'}));
      }

      default: {
        return this.apiManager.invokeApi('messages.reorderPinnedDialogs', {
          force: true,
          folder_id: filterId,
          order: order.map((peerId) => this.appPeersManager.getInputDialogPeerById(peerId as PeerId))
        }).then(noop, onRefused({_: 'updatePinnedDialogs', folder_id: filterId}));
      }
    }
  }

  public async markDialogUnread({peerId, read, markOnly, monoforumThreadId}: MarkDialogUnreadArgs) {
    const dialog = monoforumThreadId ?
      this.monoforumDialogsStorage.getDialogByParent(peerId, monoforumThreadId) :
      this.getDialogOnly(peerId);

    if(markOnly && read && !dialog?.pFlags.unread_mark) return;
    if(!dialog) return Promise.reject();

    if(
      !markOnly &&
      this.appPeersManager.isForum(peerId) &&
      dialog._ === 'dialog' &&
      !dialog.pFlags.view_forum_as_messages
    ) {
      await this.dialogsStorage.getForumUnreadCount(peerId);
      const folder = this.dialogsStorage.getFolder(peerId);
      // a forum shown as topics is never marked unread: only an unread mark set elsewhere on one with no unread topic left goes on, to be cleared
      if(folder.unreadPeerIds.size || !dialog.pFlags.unread_mark) {
        // of all the topics at once: the forum has a count of its own, which the topics' reads take down for messages in memory only
        if(dialog.unread_mentions_count) {
          this.readMentions(peerId).catch(noop);
        }

        for(const topicId of folder.unreadPeerIds) {
          this.readForumTopic(peerId, topicId);
        }
        return;
      }
    }

    const unread = read || dialog.pFlags?.unread_mark ? undefined : true;

    // the server keeps the mentions unread until they are read by themselves
    if(!markOnly && !unread && !monoforumThreadId && (dialog as Dialog).unread_mentions_count) {
      this.readMentions(peerId).catch(noop);
    }

    if(!markOnly && !unread && dialog.unread_count) {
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

  /** A chat gone from under the selection leaves nothing offered for all of them, so nothing is. `filterId` is the list the selection was made in. */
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
        self: peerId === this.appPeersManager.peerId,
        service: peerId === SERVICE_PEER_ID
      });
    }

    return getSelectionActions(states);
  }

  /** The limit is checked once against the pins the list would end up with. `peerIds` topmost first: a pin goes to the top, so they go in as one block (chat folder) or bottom up (real folder) to keep the order. */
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

    // * a chat folder carries its pins itself: one edit of the folder (it checks its own limit), not a round trip per chat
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

  public getDialogsRevokable(peerIds: PeerId[]) {
    return peerIds.filter((peerId) => {
      return peerId.isUser() &&
        this.canRevokeMessages(peerId) &&
        !this.appUsersManager.isDeleted(peerId.toUserId());
    });
  }

  public toggleDialogsMute({dialogs, mute}: {dialogs: {peerId: PeerId, threadId?: number}[], mute: boolean}) {
    return Promise.all(dialogs.map(({peerId, threadId}) => this.togglePeerMute({peerId, mute, threadId}))).then(noop);
  }

  public markDialogsUnread({peerIds, read}: {peerIds: PeerId[], read?: boolean}) {
    return Promise.all(peerIds.map((peerId) => this.markDialogUnread({peerId, read}).catch(noop))).then(noop);
  }

  public getTopicsSelectionActions(peerId: PeerId, topicIds: number[]): TopicsSelectionActions {
    const states: TopicSelectionState[] = [];
    for(const topicId of topicIds) {
      const topic = this.dialogsStorage.getForumTopic(peerId, topicId);
      if(!topic) {
        return {};
      }

      states.push({
        unread: !!topic.unread_count,
        muted: this.appNotificationsManager.isPeerLocalMuted({peerId, threadId: topicId, respectType: true}),
        pinned: !!topic.pFlags.pinned,
        closed: !!topic.pFlags.closed,
        hidden: !!topic.pFlags.hidden,
        general: topicId === GENERAL_TOPIC_ID,
        ...this.dialogsStorage.getTopicRights(topic)
      });
    }

    return getTopicsActions(states);
  }

  private readForumTopic(peerId: PeerId, topicId: number) {
    const topic = this.dialogsStorage.getForumTopic(peerId, topicId);
    if(!topic) {
      return Promise.resolve();
    }
    return this.readHistory({peerId, maxId: topic.top_message, threadId: topicId, force: true});
  }

  public readTopics({peerId, topicIds}: {peerId: PeerId, topicIds: number[]}) {
    return Promise.all(topicIds.map((topicId) => {
      const topic = this.dialogsStorage.getForumTopic(peerId, topicId);
      // * a topic read already may still have a mention nobody has seen
      if(topic?.unread_mentions_count) {
        this.readMentions(peerId, topicId).catch(noop);
      }

      if(!topic?.unread_count) {
        return;
      }

      return this.readForumTopic(peerId, topicId).catch(noop);
    })).then(noop);
  }

  public toggleTopicsClosed({peerId, topicIds, closed}: {peerId: PeerId, topicIds: number[], closed: boolean}) {
    return Promise.all(topicIds.map((topicId) => {
      return this.editForumTopic({peerId, topicId, closed}).catch(noop);
    })).then(noop);
  }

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
    // An anchored message shows the bot's content, not its own.
    if(this.isEphemeralMessage(message) || isAnchoredEphemeralMessage(message)) return false;

    // The advertiser paid for the post as it is.
    if(getPaidSuggestedPostType(message)) return false;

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
    if(message?.pFlags?.is_outgoing) return false;
    // a welcome message stays editable while it exists, a rich one too unless only part of it came (its id is no message's, so the rest cannot be fetched)
    if(message?._ === 'message' && message.pFlags.welcome_template) {
      return kind === 'text' &&
        !message.rich_message?.pFlags.part &&
        this.canMessageBeEdited(message, kind) &&
        this.canManageWelcomeMessages(message.peerId!);
    }

    if(!message || !this.canMessageBeEdited(message, kind)) {
      return false;
    }

    // * its media is being replaced: the upload ends with the caption it began with, over any edit made meanwhile (tdesktop: isEditingMedia).
    // * A scheduled message can have the id of one in the history
    const pendingEdit = this.pendingEditingMessages.get(makeFullMid(message));
    if(pendingEdit && !!pendingEdit.originalMessage.pFlags.is_scheduled === !!(message as Message.message).pFlags.is_scheduled) {
      return false;
    }

    // * second rule for saved messages, because there is no 'out' flag
    if(/* message.pFlags.out ||  */this.getMessagePeer(message) === this.appUsersManager.getSelf().id) {
      return true;
    }

    const peerId = message.peerId!;

    const canEditMessageInPeer = this.appPeersManager.isBroadcast(peerId) ?
      this.appChatsManager.hasRights(peerId.toChatId(), 'edit_messages') :
      (
        peerId.isAnyChat() && kind === 'text' ?
          !this.getMigration(peerId)?.next && (this.appChatsManager.hasRights(peerId.toChatId(), 'send_plain') || this.appChatsManager.hasRights(peerId.toChatId(), 'send_media')) :
          true
      ) && message.pFlags.out;

    const cannotManageDirectMessages = this.appPeersManager.isMonoforum(peerId) && !this.appPeersManager.canManageDirectMessages(peerId);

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

  public canDeleteMessage(message: MyMessage | undefined) {
    if(message?._ === 'message' && message.pFlags.welcome_template) {
      return this.canManageWelcomeMessages(message.peerId!);
    }

    return this.isEphemeralMessage(message) || !!message && (
      message.peerId!.isUser() ||
      message.pFlags.out ||
      this.appChatsManager.getChat(message.peerId!.toChatId())._ === 'chat' ||
      this.appChatsManager.hasRights(message.peerId!.toChatId(), 'delete_messages')
    ) && (
      !message.pFlags.is_outgoing ||
      !!message.error ||
      // * never sent and no send of it waits: the changelog put into the service chat on an update is the client's alone
      (message._ === 'message' && !message.random_id)
    );
  }

  public getReplyKeyboard(peerId: PeerId) {
    return this.getHistoryStorage(peerId).replyMarkup;
  }

  private isAfterReplyMarkup(message: Message.messageService | Message.message, replyMarkup: ReplyMarkup) {
    const mid = message.mid!;
    const replyMarkupMid = replyMarkup.mid!;
    if(mid === replyMarkupMid) {
      return false;
    }

    // Ephemeral mids are allocated above the history IDs, so compare dates whenever either message is ephemeral.
    if(!isEphemeralMessageId(mid) && !isEphemeralMessageId(replyMarkupMid)) {
      return mid > replyMarkupMid;
    }

    // strictly later: our own ephemeral command comes back after the bot's answer to it, dated the same second; a tie keeps the keyboard for incoming ones too (a history load merges that second again)
    const keyboardMessage = this.getMessageByPeer(message.peerId!, replyMarkupMid);
    return !keyboardMessage || message.date > keyboardMessage.date;
  }

  private updateMaxOutId(historyStorage: HistoryStorage, mid: number) {
    // ephemeral mids are random and above the history's: they would make every later single-use keyboard look answered
    if(!isEphemeralMessageId(mid) && (!historyStorage.maxOutId || mid > historyStorage.maxOutId)) {
      historyStorage.maxOutId = mid;
    }
  }

  public mergeReplyKeyboard(historyStorage: HistoryStorage, message: Message.messageService | Message.message) {
    if(!message) {
      return false;
    }

    const mid = message.mid!;
    const messageReplyMarkup = (message as Message.message).reply_markup;
    if(!messageReplyMarkup &&
      !message.pFlags?.out &&
      !(message as Message.messageService).action) {
      return false;
    }

    // Inline markup can also request a forced reply. Include it in keyboard tracking so the composer can pick it up.
    if(messageReplyMarkup?._ === 'replyInlineMarkup' && !messageReplyMarkup.pFlags.force_reply) {
      return false;
    }

    const lastReplyMarkup = historyStorage.replyMarkup;
    if(messageReplyMarkup) {
      if(lastReplyMarkup && !this.isAfterReplyMarkup(message, lastReplyMarkup)) {
        return false;
      }

      // For a selective keyboard the server sets `mentioned` for explicit mentions and for the author of the message it replies to.
      if(
        (messageReplyMarkup as ReplyMarkup.replyKeyboardMarkup).pFlags.selective &&
        !(message as Message.message).pFlags.mentioned
      ) {
        return false;
      }

      // * a bot takes off its own keyboard only (TDLib, tdesktop)
      const fromId = this.appPeersManager.getPeerId(message.from_id || message.peer_id);
      if(
        messageReplyMarkup._ === 'replyKeyboardHide' &&
        lastReplyMarkup &&
        lastReplyMarkup._ !== 'replyKeyboardHide' &&
        lastReplyMarkup.fromId !== fromId
      ) {
        return false;
      }

      if(historyStorage.maxOutId &&
        mid < historyStorage.maxOutId &&
        (messageReplyMarkup as ReplyMarkup.replyKeyboardMarkup | ReplyMarkup.replyKeyboardForceReply).pFlags.single_use) {
        (messageReplyMarkup as ReplyMarkup.replyKeyboardMarkup | ReplyMarkup.replyKeyboardForceReply).pFlags.hidden = true;
      }

      messageReplyMarkup.mid = mid;
      if(messageReplyMarkup._ !== 'replyKeyboardHide') {
        messageReplyMarkup.fromId = fromId;
      }

      historyStorage.replyMarkup = messageReplyMarkup;
      return true;
    }

    if(message.pFlags.out) {
      if(lastReplyMarkup) {
        assumeType<ReplyMarkup.replyKeyboardMarkup>(lastReplyMarkup);
        // a single-use keyboard is spent by the next message of ours (not a service one), a force-reply by the answer to it (desktop lastKeyboardUsed)
        const answersForceReply = isForceReplyMarkup(lastReplyMarkup) &&
          message._ === 'message' &&
          message.reply_to_mid === lastReplyMarkup.mid;
        // * a single-use one by a text, a force-reply by any answer (tdesktop lastForceReplyReplied)
        if((lastReplyMarkup.pFlags.single_use || answersForceReply) &&
          !lastReplyMarkup.pFlags.hidden &&
          (answersForceReply || this.isAfterReplyMarkup(message, lastReplyMarkup) || message.pFlags.is_outgoing) &&
          (answersForceReply || (message as Message.message).message)) {
          // a new object: only top-level writes of the history storage reach the tab's mirror
          historyStorage.replyMarkup = {
            ...lastReplyMarkup,
            pFlags: {...lastReplyMarkup.pFlags, hidden: true}
          };
          return true;
        }
      } else {
        this.updateMaxOutId(historyStorage, mid);
      }
    }

    assumeType<Message.messageService>(message);
    const {action} = message;
    // * a bot that left by itself is the same to the server: `messageActionChatLeave` is our own name for it (saveMessage)
    if((action?._ === 'messageActionChatDeleteUser' || action?._ === 'messageActionChatLeave') &&
      (lastReplyMarkup ?
        action.user_id === (lastReplyMarkup as ReplyMarkup.replyKeyboardMarkup).fromId &&
          this.isAfterReplyMarkup(message, lastReplyMarkup) :
        this.appUsersManager.isBot(action.user_id!)
      )
    ) {
      historyStorage.replyMarkup = {
        _: 'replyKeyboardHide',
        mid,
        pFlags: {}
      };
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
    return this.getReferenceContext(message.peerId!, message.mid!, onlyCached);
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
      searchStorage = ((this.searchesStorage[options.peerId!] ??= {})[String(options.threadId || options.monoforumThreadId)] ??= {})[filter] ??= this.createHistoryStorage(o);
    }

    if(options.isCacheableSearch) {

    } else if(!searchStorage.onMidInsertion) {
      // * overriding history.insertSlice does nothing: the mirroring proxy keeps the method it first handed out
      searchStorage.filterMessages = (messages) => {
        return filterMessagesByInputFilter({
          inputFilter: options.inputFilter!._,
          limit: messages.length,
          messages,
          savedReaction: options.savedReaction
        });
      };

      searchStorage.filterMessage = (message) => {
        return !!searchStorage.filterMessages!([message]).length;
      };

      searchStorage.onMidInsertion = (mid) => {
        const context = this.getReferenceContext(options.peerId!, mid);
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
      saved_peer_id: historyType === HistoryType.Saved && threadId ? this.appPeersManager.getInputPeerById(threadId) : undefined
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

  /** `inexact` Saved Messages counters are plainly wrong (5 pinned vs 17 real): re-read from the very search the tab lists, which supersedes the sum above; exact counters pass through, a failed re-read keeps the server's guess. */
  private makeSearchCountersExact(
    peerId: PeerId,
    threadId: number | undefined,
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
    const messages = history.map((mid) => _storage.get(mid)).filter((message): message is MyMessage => !!message);
    return filterMessagesByInputFilter({inputFilter, messages, limit});
  }

  public subscribeRepliesThread(peerId: PeerId, mid: number) {
    const repliesKey = peerId + '_' + mid;
    for(const threadKey in this.threadsToReplies) {
      if(this.threadsToReplies[threadKey] === repliesKey) return;
    }

    this.getDiscussionMessage(peerId, mid);
  }

  public generateThreadServiceStartMessage(message: Message.message | Message.messageService) {
    const peerId = message.peerId!;
    const mid = message.mid!;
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
    return this.threadsServiceMessagesIdsStorage[threadKey] = serviceStartMessage.mid!;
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
        const messagePeerId = message.peerId!;
        const messageMid = message.mid!;
        const threadKey = messagePeerId + '_' + messageMid;
        const channelId = messagePeerId.toChatId();

        this.log('got discussion message', peerId, mid, result, messagePeerId, messageMid);

        const historyStorage = this.getHistoryStorage(messagePeerId, messageMid);
        const newMaxId = result.max_id = result.max_id ? this.appMessagesIdsManager.generateMessageId(result.max_id, channelId) : 0;
        result.read_inbox_max_id = historyStorage.readMaxId = this.appMessagesIdsManager.generateMessageId(result.read_inbox_max_id ?? messageMid, channelId);
        result.read_outbox_max_id = historyStorage.readOutboxMaxId = result.read_outbox_max_id ? this.appMessagesIdsManager.generateMessageId(result.read_outbox_max_id, channelId) : 0;

        const first = historyStorage.history.first;
        if(historyStorage.maxId && historyStorage.maxId < newMaxId && first.isEnd(SliceEnd.Bottom)) {
          first.unsetEnd(SliceEnd.Bottom);
        }
        historyStorage._maxId = newMaxId;
        historyStorage.unreadCount = result.unread_count;

        this.threadsToReplies[threadKey] = peerId + '_' + mid;

        return message;
      }
    });
  }

  // * shared media counters are cached for long: any non-service message that can land in a filter invalidates them
  private clearSearchCountersCache(peerId: PeerId) {
    this.apiManager.clearCache('messages.getSearchCounters', (params) => {
      return this.appPeersManager.getPeerId(params.peer) === peerId;
    });
  }

  private handleNewMessage(message: MyMessage) {
    if(message._ === 'message') {
      this.clearSearchCountersCache(message.peerId!);
    }

    this.rootScope.dispatchEvent('history_multiappend', message);
  }

  private handleNewDialogs = () => {
    let newMaxSeenId = 0;
    const updateMap: BroadcastEvents['dialogs_multiupdate']= new Map();

    const processDialog = (dialog: AnyDialog) => {
      const peerId = dialog.peerId!;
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
      } else if(dialog && this.dialogsStorage.getDialogOnly(peerId)) {
        processDialog(dialog);
      }

      topics?.forEach((topic, id) => {
        if(!topic) {
          this.dialogsStorage.getForumTopicById(peerId, id);
        } else if(this.dialogsStorage.getForumTopic(peerId, id)) {
          processDialog(topic);
        }
      });

      saved?.forEach((savedDialog, savedPeerId) => {
        if(!savedDialog) {
          this.dialogsStorage.getSavedDialogById(savedPeerId);
        } else if(this.dialogsStorage.getAnyDialog(peerId, savedPeerId)) {
          processDialog(savedDialog);
        }
      });
    }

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
        const map: Map<number, ForumTopic | SavedDialog | undefined> = this.getHistoryType(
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
  private async deleteMessagesInner(peerId: PeerId | undefined, mids: number[], revoke?: boolean, isRecursion?: boolean) {
    const channelId = peerId && this.appPeersManager.isChannel(peerId) ? peerId.toChatId() : undefined;
    let promise: Promise<any>;

    if(channelId && !isRecursion) {
      const channel = this.appChatsManager.getChat(channelId) as Chat.channel;
      if(!channel.pFlags.creator && !channel.admin_rights?.pFlags?.delete_messages) {
        mids = mids.filter((mid) => {
          const message = this.getMessageByPeer(channelId.toPeerId(true), mid);
          return !!message?.pFlags.out;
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
      return this.appMessagesIdsManager.generateMessageId(messageId, channelId) === mid ? messageId : undefined;
    }).filter((id): id is number => !!id);

    if(DO_NOT_DELETE_MESSAGES) {
      this.processLocalDeleteMessages(peerId, mids, {pts: 0, pts_count: 0});
      return;
    }

    if(!serverMessageIds.length) {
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

  /** A failed send the server knows nothing of is called off, else it is still waited for */
  private cancelFailedSend(message: MyMessage | undefined) {
    const {pFlags, error, random_id} = (message ?? {}) as Partial<Message.message>;
    return !!pFlags?.is_outgoing && !!error && this.cancelPendingMessage(random_id);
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

      return !this.cancelFailedSend(message);
    });

    const isChannel = this.appPeersManager.isChannel(peerId);
    const splitted = this.appMessagesIdsManager.splitMessageIdsByChannels(mids, isChannel ? peerId.toChatId() : undefined);
    const promises: Promise<void>[] = ephemeralMids.map((mid) => this.deleteEphemeralMessage(peerId, mid));
    promises.push(...splitted.map(([channelId, {mids}]) => {
      return this.deleteMessagesInner(channelId ? channelId.toPeerId(true) : (isChannel ? undefined : peerId), mids, revoke);
    }));

    return Promise.all(promises).then(noop);
  }

  public async deletePhoneCallHistory(revoke?: boolean): Promise<void> {
    for(;;) {
      const result = await this.apiManager.invokeApi('messages.deletePhoneCallHistory', {revoke});

      this.processLocalDeleteMessages(undefined, result.messages, result);

      // `offset` drives the loop; stop on no progress, or a page that deleted nothing would spin it forever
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

    this.log('readHistory:', peerId, maxId, threadId);

    // a maxId from a foreign mid namespace leaked from another chat: `triedToReadMaxId` is monotonic, storing it would latch `skipServerCall` for the peer until the worker dies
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
        // * a group left unread is no reason to read its comments again
        const dialog = threadId ?
          (isAnyForum ? this.dialogsStorage.getForumTopic(peerId, threadId) : undefined) :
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

    // only the server call may be redundant when `triedToReadMaxId >= maxId`: the local apply must always run, or the unread counter freezes mid-scroll
    const skipServerCall = (historyStorage.triedToReadMaxId !== undefined && historyStorage.triedToReadMaxId >= maxId) || !!historyStorage.readPromise;

    let apiPromise: Promise<any> | undefined;
    if(monoforumThreadId) {
      if(!skipServerCall) {
        apiPromise = this.apiManager.invokeApi('messages.readSavedHistory', {
          parent_peer: this.appPeersManager.getInputPeerById(peerId),
          peer: this.appPeersManager.getInputPeerById(monoforumThreadId),
          max_id: getServerMessageId(maxId)
        }).then(() => this.refreshMonoforumUnreadCount(peerId));
      }

      this.onUpdateReadHistory({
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
      }

      if(peerId.isAnyChat()) {
        this.apiUpdatesManager.processLocalUpdate({
          _: 'updateReadChannelDiscussionInbox',
          channel_id: peerId.toChatId(),
          top_msg_id: threadId,
          read_max_id: maxId,
          local: true
        });
      } else {
        this.apiUpdatesManager.processLocalUpdate({
          _: 'updateReadHistoryInbox',
          peer: this.appPeersManager.getOutputPeer(peerId),
          top_msg_id: threadId,
          max_id: maxId,
          still_unread_count: 0,
          pts: 0,
          pts_count: 0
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
        still_unread_count: undefined as unknown as number,
        pts: 0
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
        still_unread_count: undefined as unknown as number,
        pts: 0,
        pts_count: 0
      });
    }

    this.rootScope.dispatchEvent('notification_reset', this.appPeersManager.getPeerString(peerId));

    // a read only applied here while another is in flight is not counted: the `finally` below sends it
    const triedBefore = historyStorage.triedToReadMaxId;
    if(apiPromise && !(historyStorage.triedToReadMaxId !== undefined && historyStorage.triedToReadMaxId >= maxId)) {
      historyStorage.triedToReadMaxId = maxId;
    }

    if(historyStorage.readPromise) {
      return historyStorage.readPromise;
    }

    if(!apiPromise) {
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

      if(readMaxId !== undefined && readMaxId > maxId) {
        this.readHistory({peerId, maxId: readMaxId, threadId, monoforumThreadId, force: true});
      } else if(historyStorage.isUnreadCountInexact) {
        // * not before the server has the read: it would answer with the old cursor
        this.reloadConversationOrTopic(peerId, threadId).then(() => {
          // * read further meanwhile: the answer does not count that, and the end of that read asks again
          if(historyStorage.readMaxId === readMaxId) {
            delete historyStorage.isUnreadCountInexact;
          }
        });
      }
    });

    return historyStorage.readPromise = apiPromise;
  }

  public readAllHistory({peerId, threadId, monoforumThreadId, force}: Omit<ReadHistoryArgs, 'maxId'>) {
    const historyStorage = this.getHistoryStorage(peerId, threadId || monoforumThreadId);
    if(historyStorage.maxId) {
      this.readHistory({peerId, maxId: historyStorage.maxId, threadId, monoforumThreadId, force});
    }
  }

  private getUnreadMentionsKey({peerId, threadId, monoforumThreadId, isReaction, isPollVote}: GetUnreadMentionsOptions) {
    return getPeerThreadKey(peerId, threadId || monoforumThreadId) +
      (isReaction ? '_reaction' : '') +
      (isPollVote ? '_pollvote' : '');
  }

  private getDialogUnreadMentions(dialog: Dialog | ForumTopic, isReaction?: boolean, isPollVote?: boolean) {
    if(!dialog) return undefined;
    if(isPollVote) return dialog.unread_poll_votes_count;
    if(isReaction) return dialog.unread_reactions_count;
    return dialog.unread_mentions_count;
  }

  /** For a message that is not here: a list read whole is not asked for again, and this message is not in it */
  public forgetUnreadMentions({peerId, threadId, monoforumThreadId, isReaction, isPollVote}: GetUnreadMentionsOptions) {
    [{}, {threadId}, {monoforumThreadId}].forEach((scope) => {
      delete this.unreadMentions[this.getUnreadMentionsKey({peerId, ...scope, isReaction, isPollVote})];
    });
  }

  public fixDialogUnreadMentionsIfNoMessage({peerId, threadId, isReaction, isPollVote, force}: GetUnreadMentionsOptions & {force?: boolean}) {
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
      if(mid !== undefined && slicedArray.first.isEnd(SliceEnd.Top)) {
        slicedArray.insertSlice([mid]);
      }
    } else if(mid) {
      slicedArray.delete(mid);
    } else {
      slicedArray.slices.splice(1, Infinity);
      slicedArray.first.length = 0;
      slicedArray.first.setEnd(SliceEnd.Both);
    }
  }

  public modifyCachedMentionsAndSave(options: GetUnreadMentionsOptions & {mid?: number, addMention?: boolean | number, addReaction?: boolean | number, addPollVote?: boolean | number}) {
    const dialog = this.dialogsStorage.getAnyDialog(options.peerId, options.threadId) as Dialog | ForumTopic;
    if(!dialog) {
      return;
    }

    const releaseUnreadCount = this.dialogsStorage.prepareDialogUnreadCountModifying(dialog);

    const a: [boolean | number | undefined, 'unread_reactions_count' | 'unread_mentions_count' | 'unread_poll_votes_count'][] = [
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
    // * a folder without read or muted chats keeps one for its mentions
    if(options.addMention !== undefined) this.dialogsStorage.processDialogForFilters(dialog);

    this.rootScope.dispatchEvent('dialog_unread', {peerId: options.peerId, dialog});
    this.dialogsStorage.setDialogToState(dialog);
  }

  /**
   * The forum counts those of all its topics. What a topic counts no longer (all of it was read at once) is off its forum too,
   * though the messages still have the mark
   */
  public modifyCachedMentionsOfThread(options: Parameters<AppMessagesManager['modifyCachedMentionsAndSave']>[0]) {
    const {peerId, mid, threadId, addMention, addReaction, addPollVote} = options;
    const isInForum = !!this.getForumThreadId(peerId, threadId);
    const topic = isInForum ? this.dialogsStorage.getAnyDialog(peerId, threadId) as ForumTopic : undefined;
    const isReaction = addReaction !== undefined;
    const isPollVote = addPollVote !== undefined;
    const isCounted = !topic || !!(addMention || addReaction || addPollVote) || !!this.getDialogUnreadMentions(topic, isReaction, isPollVote);

    this.modifyCachedMentionsAndSave(options);
    if(!isInForum) {
      return;
    }

    if(isCounted) this.modifyCachedMentionsAndSave({...options, threadId: undefined});
    else this.modifyCachedMentions({peerId, mid, isReaction, isPollVote, add: false});
  }

  private fixUnreadMentionsCountIfNeeded({peerId, threadId, monoforumThreadId, slicedArray, isReaction, isPollVote}: GetUnreadMentionsOptions & {slicedArray: SlicedArray<number>}) {
    if(monoforumThreadId) {
      if(!slicedArray.length) this.monoforumDialogsStorage.updateDialogIfExists(peerId, monoforumThreadId);
      return;
    }

    const dialog = this.getThreadCountsDialog(peerId, threadId);
    if(!slicedArray.length && this.getDialogUnreadMentions(dialog, isReaction, isPollVote)) {
      this.reloadConversationOrTopic(peerId, threadId);
    }
  }

  public goToNextMention(options: GetUnreadMentionsOptions) {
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

  // seeing a poll reads its votes, but one already on the screen whose votes came only with the list jumped through is not watched: the last jump reads them all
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
    monoforumThreadId,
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
        top_msg_id: threadId ? getServerMessageId(threadId) : undefined,
        // of the three methods only the reactions' one takes a thread of a channel's direct messages
        saved_peer_id: isReaction && monoforumThreadId ? this.appPeersManager.getInputPeerById(monoforumThreadId) : undefined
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
            monoforumThreadId,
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

    // * `messages.readMessageContents` reads the mention or reactions of each message seen; `readMentions` / `readReactions` read EVERY one of the chat on every device, so only when the last unread is read (core.telegram.org/api/mentions)
    const isForum = this.appPeersManager.isForum(peerId);
    const isBotforum = this.appPeersManager.isBotforum(peerId);
    let mentionsRead = 0;
    let reactionsRead = 0;
    let threadId: number | undefined;
    let monoforumThreadId: PeerId | undefined;
    for(const mid of msgIds) {
      const message = this.getMessageByPeer(peerId, mid) as MyMessage;
      if(!message) continue;
      if(isMentionUnread(message)) ++mentionsRead;
      if(getUnreadReactions(message)) {
        const savedThreadId = this.getMonoforumThreadId(peerId, message.saved_peer_id);
        monoforumThreadId ??= savedThreadId;
        if(savedThreadId === monoforumThreadId) ++reactionsRead;
      }
      if((isForum || isBotforum) && !threadId) {
        threadId = getMessageThreadId(message as Message.message, {isForum, isBotforum});
      }
    }

    // capture the badge state BEFORE processLocalUpdate zeroes the counters (in a forum, from the TOPIC dialog); the chat's all are read only once these messages are all the badge has left (as Android)
    const dialog = this.dialogsStorage.getAnyDialog(peerId, threadId) as Dialog | ForumTopic | undefined;
    const readsAll = (read: number, unread?: number) => !!read && !!unread && read >= unread;
    const readsAllMentions = readsAll(mentionsRead, dialog?.unread_mentions_count);
    // an admin's thread of a channel's direct messages goes by its own count: the channel's would take the other threads along
    if(monoforumThreadId && !this.appChatsManager.canManageDirectMessages(peerId.toChatId())) monoforumThreadId = undefined;
    const reactionsDialog = monoforumThreadId ?
      this.monoforumDialogsStorage.getDialogByParentIfExists(peerId, monoforumThreadId) :
      dialog;
    const readsAllReactions = readsAll(reactionsRead, reactionsDialog?.unread_reactions_count);

    msgIds = msgIds.map((mid) => getServerMessageId(mid));
    let promise: Promise<any>, update: ReadMessagesContents;
    if(peerId.isAnyChat() && this.appPeersManager.isChannel(peerId)) {
      const channelId = peerId.toChatId();

      update = {
        _: 'updateChannelReadMessagesContents',
        local: true,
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
        local: true,
        messages: msgIds,
        pts: 0,
        pts_count: 0
      };

      promise = this.apiManager.invokeApi('messages.readMessageContents', {
        id: msgIds
      }).then(({pts, pts_count}) => {
        this.apiUpdatesManager.processLocalUpdate({_: 'updatePts', pts, pts_count});
      });
    }

    this.apiUpdatesManager.processLocalUpdate(update);

    if(readsAllMentions || readsAllReactions) {
      const followUps: Promise<any>[] = [promise];
      if(readsAllMentions) {
        followUps.push(promise.then(() => this.readLastMentions(peerId, threadId, msgIds)).catch(noop));
      }
      if(readsAllReactions) {
        followUps.push(this.readMentions(peerId, threadId, true, undefined, monoforumThreadId).catch(noop));
      }
      promise = Promise.all(followUps).then(() => {});
    }

    return promise;
  }

  // The local mention count can drift. Check the server before clearing all mentions so unseen ones stay unread.
  private async readLastMentions(peerId: PeerId, threadId: number | undefined, readIds: number[]) {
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

  public async readMentions(peerId: PeerId, threadId?: number, isReaction?: boolean, isPollVote?: boolean, monoforumThreadId?: PeerId): Promise<boolean> {
    if(DO_NOT_READ_HISTORY) {
      return false;
    }

    const method = isPollVote ?
      'messages.readPollVotes' :
      isReaction ? 'messages.readReactions' : 'messages.readMentions';
    return this.apiManager.invokeApi(method, {
      peer: this.appPeersManager.getInputPeerById(peerId),
      top_msg_id: threadId ? getServerMessageId(threadId) : undefined,
      saved_peer_id: isReaction && monoforumThreadId ? this.appPeersManager.getInputPeerById(monoforumThreadId) : undefined
    }).then((affectedHistory) => {
      this.apiUpdatesManager.processLocalUpdate({
        _: 'updatePts',
        pts: affectedHistory.pts,
        pts_count: affectedHistory.pts_count
      });

      if(!affectedHistory.offset && isReaction && monoforumThreadId) {
        this.modifyCachedMentions({peerId, monoforumThreadId, isReaction, add: false});
        // the channel's own list holds this thread's messages among the others': it is asked for anew
        delete this.unreadMentions[this.getUnreadMentionsKey({peerId, isReaction})];
        this.monoforumDialogsStorage.updateDialogIfExists(peerId, monoforumThreadId);
        this.reloadConversation(peerId);
        return true;
      }

      if(!affectedHistory.offset) {
        // * before the rest of the count goes: each of these takes one off
        if(isPollVote) this.appPollsManager.onAllUnreadPollVotesRead(peerId, threadId);

        const dialog = this.dialogsStorage.getAnyDialog(peerId, threadId) as Dialog | ForumTopic;
        if(!dialog) {
          return true;
        }

        const hadUnread = !!this.getDialogUnreadMentions(dialog, isReaction, isPollVote);
        const modifyOptions: Parameters<AppMessagesManager['modifyCachedMentionsAndSave']>[0] = {
          peerId,
          threadId,
          mid: undefined
        };
        if(isPollVote) modifyOptions.addPollVote = -dialog.unread_poll_votes_count;
        else if(isReaction) modifyOptions.addReaction = -dialog.unread_reactions_count;
        else modifyOptions.addMention = -dialog.unread_mentions_count;

        this.modifyCachedMentionsAndSave(modifyOptions);
        if(!threadId && this.appPeersManager.isForum(peerId)) {
          // * its topics count what is read now too, and a read of their history does not take it off; their own lists are asked for anew
          for(const topic of this.dialogsStorage.getFolder(peerId).dialogs as ForumTopic[]) {
            const count = this.getDialogUnreadMentions(topic, isReaction, isPollVote);
            if(count) {
              this.modifyCachedMentionsAndSave({
                peerId,
                threadId: topic.id,
                [isPollVote ? 'addPollVote' : isReaction ? 'addReaction' : 'addMention']: -count
              });
            }

            delete this.unreadMentions[this.getUnreadMentionsKey({peerId, threadId: topic.id, isReaction, isPollVote})];
          }
        }
        if(isReaction && !threadId) {
          this.monoforumDialogsStorage.clearUnreadReactions(peerId).forEach((monoforumThreadId) => {
            this.modifyCachedMentions({peerId, monoforumThreadId, isReaction, add: false});
          });
        }
        // * the forum counts those of its other topics too: what is left of them only the server knows
        if(hadUnread && this.getForumThreadId(peerId, threadId)) {
          delete this.unreadMentions[this.getUnreadMentionsKey({peerId, isReaction, isPollVote})];
          this.reloadConversationOrTopic(peerId);
        }
        return true;
      }

      return this.readMentions(peerId, threadId, isReaction, isPollVote, monoforumThreadId);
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
    // * its creator never joined it (as Android's checkChatInviter)
    if(!date || !this.appChatsManager.isInChat(chatId) || !(chat as Chat.channel).pFlags.broadcast || (chat as Chat.channel).pFlags.creator) {
      return;
    }

    // * kept messages are dated by the device's clock
    const localDate = date - this.timeManager.getServerTimeOffset();
    const slices = slice ? [slice] : historyStorage.history.slices;
    for(const slice of slices) {
      let newerMessage: Message | undefined, olderMessage: Message | undefined;

      for(const mid of slice) {
        const message = this.getMessageByPeer(peerId, mid);
        if(!message) {
          this.log.error('no message from historyStorage?', peerId, historyStorage, slice, mid);
          debugger;
          continue;
        }

        if(message.date >= localDate) {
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

    // * at its place in the history, however far below an outgoing temporary id that is
    let mid = this.generateTempMessageId(peerId, olderMessage?.mid || (newerMessage?.mid ? newerMessage.mid - 1 : undefined), true);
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

    const index = slice.findIndex((value) => value < mid);
    // Only `splice` is mirrored to the tab for an individual history slice.
    slice.splice(index === -1 ? slice.length : index, 0, mid);

    const messageMid = message.mid!;
    if(historyStorage.maxId !== undefined) {
      historyStorage._maxId = Math.max(historyStorage.maxId, messageMid);
    }
    historyStorage.channelJoinedMid = messageMid;
    delete historyStorage.awaitsChannelJoined;

    const dialog = this.getDialogOnly(peerId);
    if(dialog && dialog.top_message < messageMid) {
      this.setDialogTopMessage(message, dialog);
    }

    this.handleNewMessage(message);

    return true;
  }

  private processNewHistoryStorage(peerId: PeerId, historyStorage: HistoryStorage) {
    // * not by overriding history.insertSlice: the mirror's proxy keeps the method it first handed out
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

    // * can't listen as a proxy: it would not call from inside SlicedArray, so only outside calls are heard; make sure the slice is in the history
    const slicedArrayToObserve = observed[observeKey]!;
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
            return;
          }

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
      history: undefined,
      historySerialized: history.toJSON(),
      searchHistory: undefined,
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

  private async getNotifyPeerSettings(
    peerId: PeerId,
    threadId?: number,
    ignoreErrors?: boolean
  ) {
    const inputNotifyPeer = this.appPeersManager.getInputNotifyPeerById({peerId, ignorePeerId: true, threadId});
    let isUnknown = false;
    try {
      await this.appNotificationsManager.ensurePeerNotifySettings({peerId, threadId});
      await this.appNotificationsManager.getNotifySettings(inputNotifyPeer);
    } catch(err) {
      if(!ignoreErrors) throw err;
      isUnknown = true;
    }
    const sound = this.appNotificationsManager.getPeerLocalSound({peerId, threadId});
    return {
      /** Not all could be loaded: the rest goes by what is known here, and the text stays hidden */
      isUnknown,
      muted: this.appNotificationsManager.isPeerLocalMuted({peerId, respectType: true, threadId}),
      soundOff: sound?._ === 'notificationSoundNone',
      ringtoneId: sound?._ === 'notificationSoundRingtone' ? '' + sound.id : undefined,
      showPreview: !isUnknown && this.appNotificationsManager.isPeerLocalPreviewShown({peerId, threadId})
    };
  }

  public getMessageForumThreadId(peerId: PeerId, message: MyMessage, threadId?: number) {
    const isForum = this.appPeersManager.isForum(peerId);
    const isBotforum = this.appPeersManager.isBotforum(peerId);
    if(!isForum && !isBotforum) {
      return undefined;
    }

    return threadId || getMessageThreadId(message as Message.message, {isForum, isBotforum});
  }

  private skipServiceNotification(message: MyMessage) {
    if(message._ !== 'messageService') return false;
    if(message.action._ === 'messageActionContactSignUp') return !!message.pFlags.silent;
    return message.action._ === 'messageActionPinMessage' &&
      this.appStateManager.getLoadedSettings()?.notifications.pinnedMessages === false;
  }

  private handleNotifications = () => {
    ctx.clearTimeout(this.notificationsHandlePromise);
    this.notificationsHandlePromise = undefined;

    const notificationsToHandle = this.notificationsToHandle;
    this.notificationsToHandle = {};

    for(const key in notificationsToHandle) {
      const [peerId, threadId] = key.split('_');

      const notifyPeerToHandle = notificationsToHandle[key];
      const notifyPeerId = peerId.toPeerId();

      // * hold it back while a difference is being applied: the read, deletion or mute that cancels it can still be in a later slice
      if(this.apiUpdatesManager.shouldWaitForSync(notifyPeerId)) {
        this.notificationsToHandle[key] = notifyPeerToHandle;
        this.handleNotificationsAfterSync(notifyPeerId);
        continue;
      }

      const {topMessage, topMention, scheduledMessage} = notifyPeerToHandle;
      if(!topMessage && !scheduledMessage) {
        continue;
      }

      // * the settings are asked for once: two requests could answer in either order
      this.getNotifyPeerSettings(notifyPeerId, threadId ? +threadId : undefined, !!scheduledMessage || !!topMention)
      .then(async(notifySettings) => {
        // * a chat that may be muted is taken for a muted one
        const isMuted = notifySettings.muted || notifySettings.isUnknown;
        let incoming = isMuted ? topMention : topMessage;
        // * a muted chat still tells of a mention, unless its sender is muted too
        if(isMuted && incoming?.fromId && (await this.getNotifyPeerSettings(incoming.fromId, undefined, true)).muted) {
          incoming = undefined;
        }

        // * both replace the chat's notification: the incoming one goes last, to be the one that stays
        [scheduledMessage, incoming].forEach((message) => {
          if(!message) {
            return;
          }

          const isScheduled = message === scheduledMessage;
          // * the unread flag of our own message tells whether the other side has read it
          const isRead = isScheduled ?
            message.mid! <= (this.getInboxReadMaxId(notifyPeerId, this.getMessageForumThreadId(notifyPeerId, message)) ?? 0) :
            !message.pFlags.unread;
          if(isRead || this.isMessageDeleted(notifyPeerId, message.mid!)) {
            return;
          }

          this.notifyAboutMessage(message, {
            fwdCount: message === topMessage ? notifyPeerToHandle.fwdCount : 0,
            notifySettings: isScheduled && notifySettings.muted ? {...notifySettings, soundOff: true} : notifySettings,
            isInitialSync: message.mid! <= (notifyPeerToHandle.initialSyncMaxId ?? 0)
          });
        });
      }).catch(noop);
    }
  };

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

  /** The queues, of chats and of topics, these new messages wait in; without `channelPeerId` they are of private chats and basic groups, whose ids are shared */
  private findQueuesAfterReload(mids: number[], channelPeerId?: PeerId) {
    return Object.entries(this.newUpdatesAfterReloadToHandle).flatMap(([key, queue]) => {
      const peerId = key.split('_')[0].toPeerId();
      if(channelPeerId ? peerId !== channelPeerId : this.appPeersManager.isChannel(peerId)) return [];
      const isWaiting = [...queue].some((update) => update._.startsWith('updateNew') && mids.includes(
        this.appMessagesIdsManager.generateMessageId((update as Update.updateNewMessage).message.id, channelPeerId?.toChatId())
      ));
      return isWaiting ? [{peerId, queue}] : [];
    });
  }

  private updateSlowModeOnNewMessage(message: MyMessage) {
    const peerId = message.peerId!;
    if(message.pFlags.out && !peerId.isUser()) {
      const chatId = peerId.toChatId();
      this.appProfileManager.modifyCachedFullChat<ChatFull.channelFull>(chatId, (chatFull) => {
        const chat = this.appChatsManager.getChat(chatId) as Chat.channel;
        if(!(chatFull.slowmode_seconds && !chat.admin_rights) || this.appChatsManager.isRestrictionLiftedByBoosts(chatId)) {
          return false;
        }
        chatFull.slowmode_next_send_date = this.timeManager.toServerTime(message.date) + chatFull.slowmode_seconds;
      });
    }
  }

  private updateNoForwardsOnNewMessage(message: MyMessage) {
    const action = (message as Message.messageService).action;
    if(action?._ !== 'messageActionNoForwardsToggle') {
      return;
    }

    this.appProfileManager.modifyCachedFullUser(message.peerId!.toUserId(), (userFull) => {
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
    const peerId = message.peerId!;
    if(!peerId.isUser()) {
      return;
    }

    if(action?._ === 'messageActionSetChatTheme') {
      const theme = action.theme;
      this.appProfileManager.modifyCachedFullUser(peerId.toUserId(), (userFull) => {
        if(theme._ === 'chatThemeUniqueGift' || theme.emoticon) {
          userFull.theme = theme;
        } else {
          delete userFull.theme;
        }
      });
    } else if(action?._ === 'messageActionSetChatWallPaper') {
      const isOwn = isOwnMessage(message, this.rootScope.myId);
      if(!isOwn && !action.pFlags.for_both) {
        return;
      }

      this.appProfileManager.setCachedChatWallPaper(peerId, action.wallpaper, !isOwn);
    }
  }

  /** Whether a send clears the draft, asked as it goes: a draft typed since, while a file uploaded or an Undo ran, is not the one it clears */
  private makeDraftClearing(options: Pick<MessageSendingParams, 'peerId' | 'threadId' | 'replyToMonoforumPeerId'> & {clearDraft?: boolean}) {
    const askedAt = options.clearDraft ? this.timeManager.getServerTime() : 0;
    // * the thread too is read as it goes: that of a topic made for the message is known only by then
    return () => options.clearDraft && (this.appDraftsManager.getDraft(options.peerId!, options.threadId || options.replyToMonoforumPeerId)?.date ?? 0) < askedAt;
  }

  /** Settles once the server has answered for every message and star on its way */
  public async whenSent() {
    while(
      this.hasOutgoingMessage() ||
      // * nothing is shown of some till the server answers: a game, an inline result
      Object.values(this.pendingAfterMsgs).some(({messageId}) => messageId) ||
      this.appReactionsManager.paidReactionsUnanswered
    ) {
      await pause(50);
    }
  }

  public hasOutgoingMessage(peerId?: PeerId) {
    for(const randomId in this.pendingByRandomId) {
      const pending = this.pendingByRandomId[randomId];
      if(peerId !== undefined && pending.peerId !== peerId) {
        continue;
      }

      // * by the key: a difference too long replaces the chat's storage and may drop the update that would confirm what was in the old one
      const message = this.getMessageFromStorage(pending.storage.key, pending.tempId) as Message.message;
      // * a failed one stays until it is deleted, and is on its way no more
      if(message && !message.error) {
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
      // * the General topic has no icon of its own: renamed, it is sent without one (an icon of 0 is still an icon to change)
      icon_emoji_id: topicId === GENERAL_TOPIC_ID ? undefined : iconEmojiId,
      closed,
      hidden
    }).then((updates) => {
      this.apiUpdatesManager.processUpdateMessage(updates);
    });
  }

  public createForumTopic(options: {
    peerId: PeerId,
    title: string,
    iconColor: number,
    iconEmojiId?: DocId
  }) {
    const {peerId, title, iconColor, iconEmojiId} = options;

    const channelId = peerId.isUser() ? undefined : peerId.toChatId();

    return this.apiManager.invokeApi('messages.createForumTopic', {
      peer: this.appPeersManager.getInputPeerById(peerId),
      title,
      icon_color: iconColor,
      icon_emoji_id: iconEmojiId,
      random_id: randomLong()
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
      queuedMessages,
      made: deferredPromise()
    };

    const temporaryTopic = this.generateTemporaryTopic(message);
    const dumpTemporaryTopic = this.dialogsStorage.setTemporaryForumTopic(temporaryTopic);

    this.rootScope.dispatchEvent('botforum_pending_topic_created', {peerId, tempId});

    const pendingTopic = this.pendingNewBotforumTopics[peerId];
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

    try {
      const updates = await this.apiManager.invokeApi('messages.createForumTopic', {
        peer: this.appPeersManager.getInputPeerById(peerId),
        title,
        icon_color: iconColor,
        random_id: randomId,
        title_missing: true
      });

      const messageIdUpdate = 'updates' in updates && updates.updates.find((update) => update._ === 'updateMessageID');
      if(!messageIdUpdate) {
        throw makeError('CHANNEL_FORUM_MISSING');
      }

      pendingTopic.newId = this.appMessagesIdsManager.generateMessageId(messageIdUpdate.id);
      this.apiUpdatesManager.processUpdateMessage(updates);
      // * the updates have built it already, and asked for by id a topic this new can come as a deleted one
      if(!this.dialogsStorage.getForumTopic(peerId, pendingTopic.newId)) {
        await this.dialogsStorage.getForumTopicById(peerId, pendingTopic.newId);
      }
    } catch(error) {
      this.log.error('botforum topic error:', error);
    }

    if(pendingTopic.newId) {
      this.rootScope.dispatchEvent('botforum_pending_topic_created', {peerId, tempId, newId: pendingTopic.newId});
      finish();
    } else {
      // * what waited for the topic goes without one, as in Android's BotForumHelper, and the next send asks for a topic anew
      finish();
      this.cancelPendingMessage(randomId);
      this.rootScope.dispatchEvent('botforum_pending_topic_failed', {peerId, tempId});
    }

    beforeMessageSendCallbacks.forEach((callback) => callback());
    queuedMessages.forEach((message) => {
      const pending = message.random_id ? this.pendingByRandomId[message.random_id] : undefined;
      if(pending) pending.threadId = pendingTopic.newId;
      message.send?.();
    });
    pendingTopic.made.resolve();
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

    // * flushed with the history while it was being sent, and already back with the reloaded one: its update is an old one
    // * by then and is skipped (tdesktop checks for `existing` here too)
    const {storage, tempId} = pendingData;
    const sent = storage.type === 'history' && !this.getMessageFromStorage(storage, tempId) && this.getMessageByPeer(peerId, mid);
    if(sent) {
      this.finalizePendingMessage(randomId, sent);
      return;
    }

    this.pendingByMessageId[makeFullMid(peerId, mid)] = randomId;
  };

  private onUpdateNewMessage = (update: Update.updateNewDiscussionMessage | Update.updateNewMessage | Update.updateNewChannelMessage) => {
    const message = update.message as MyMessage;
    if(this.isMessageUnavailableByChannelCutoff(message)) return;
    const peerId = this.getMessagePeer(message);
    const storage = this.getHistoryMessagesStorage(peerId);

    const isLocalThreadUpdate = update._ === 'updateNewDiscussionMessage';

    this.saveMessages([message], {storage: this.createMessageStorage(peerId, 'history')});

    const isForum = this.appPeersManager.isForum(peerId);
    const threadKey = this.getThreadKey(message);
    let threadId = threadKey ? +threadKey.split('_')[1] : undefined;

    // a `messageActionTopicCreate` only exists inside a forum: its arrival proves the channel is one even when the cached flag is stale (else `threadId` stays undefined and the topic is dropped until reload)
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
          // build the topic from the service message: `messages.getForumTopicsByID` can report a brand-new topic as deleted, which would blacklist it in `deletedTopics`
          this.dialogsStorage.applyLocalForumTopics(peerId, [
            createBotforumTopicFromAction({message: message as Message.messageService, action: topicCreateAction})
          ]);
        } else {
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
          peerId: this.getReplyToPeerId(replyTo, message.peerId!),
          mid: message.reply_to_mid!,
          receiptMessage: message
        });
      }

      // * the server adds the "first Grams" suggestion with the first transfer and pushes nothing
      if(action._ === 'messageActionGramTransfer' && !isLocalThreadUpdate) {
        this.appPromoManager.invalidateSuggestion(WALLET_FIRST_GRAMS_SUGGESTION);
      }

      if(!isLocalThreadUpdate) {
        this.dispatchTonConnectRequest(message);
        if(!('participantsApplied' in update)) this.appChatsManager.applyMembersMessage(message);
      }

      if(action._ === 'messageActionTopicEdit' && !isLocalThreadUpdate && threadId && !this.applyForumTopicEdit(peerId, threadId, action)) {
        this.dialogsStorage.getForumTopicById(peerId, threadId);
      }

      if(action._ === 'messageActionPaidMessagesPrice' && message.peerId && this.appPeersManager.isBroadcast(message.peerId)) {
        const chat = this.appChatsManager.getChat(message.peerId.toChatId());
        const linkedChatId = chat?._ === 'channel' && !chat?.pFlags?.monoforum && chat?.linked_monoforum_id;

        if(linkedChatId) this.reloadConversation(linkedChatId.toPeerId(true));
      }
    }

    this.saveMessages([message], {storage});

    const ignoreExisting: boolean = (update as any).ignoreExisting;
    // * offered to its bot's stream once: by its topic copy handled above, else by itself (offered again it could take another of the bot's streams)
    this.checkPendingMessage(message, isHandledByTopicCopy || (isLocalThreadUpdate && ignoreExisting));
    const historyStorage = this.getHistoryStorage(peerId, isLocalThreadUpdate ? threadId : undefined);

    if(!isLocalThreadUpdate) {
      this.updateMessageRepliesIfNeeded(message, true);
      // * before the check below: a history loaded meanwhile may have the message already, and the chat its old background
      this.updateChatBackgroundOnNewMessage(message);
      if(message.pFlags.out) {
        this.appUsersManager.raiseTopPeer(peerId, message.date);
      }
    }

    const mid = message.mid!;
    const isExisting = !!historyStorage.history.findSlice(mid);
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
          if(mid > firstSlice[i]) {
            break;
          }
        }

        if(i > 0) {
          firstSlice.splice(i, 0, mid);
          inserted = true;
        }
      }

      if(!inserted) {
        historyStorage.history.unshift(mid);
      }

      if(historyStorage.count !== null) {
        ++historyStorage.count;
      }
    }

    if(!historyStorage.maxId || mid > historyStorage.maxId) {
      if(historyStorage.unreadCount !== undefined && !message.pFlags.out) {
        ++historyStorage.unreadCount;
      }

      historyStorage._maxId = mid;
    }

    if(this.mergeReplyKeyboard(historyStorage, message)) {
      this.rootScope.dispatchEvent('history_reply_markup', {peerId});
    }

    const fromId = message.fromId;
    // * a private chat's message names no sender, and neither does one in Saved Messages, whose `fromId` is the forwarded author
    if(fromId && fromId.isUser() && !message.pFlags.out && (message.from_id || fromId === peerId)) {
      if(!(message as Message.message).pFlags.offline) {
        this.appUsersManager.forceUserOnline(fromId, message.date);
      }

      const action: SendMessageAction = {
        _: 'sendMessageCancelAction'
      };

      // * a reply in an ordinary group is of a thread, which the typing of it did not name
      const topMsgId = threadId && this.appProfileManager.getPeerTypings(peerId, threadId)?.some(({userId}) => userId === fromId) ?
        getServerMessageId(threadId) :
        undefined;

      let update: Update.updateUserTyping | Update.updateChatUserTyping | Update.updateChannelUserTyping;
      if(peerId.isUser()) {
        update = {
          _: 'updateUserTyping',
          action,
          user_id: fromId,
          top_msg_id: topMsgId
        };
      } else if(this.appPeersManager.isChannel(peerId)) {
        update = {
          _: 'updateChannelUserTyping',
          action,
          channel_id: peerId.toChatId(),
          from_id: this.appPeersManager.getOutputPeer(fromId),
          top_msg_id: topMsgId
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

    if(!isLocalThreadUpdate) {
      this.handleNewMessage(message);
    }

    if(!dialog) {
      return;
    }

    const isTopic = isForumTopic(dialog);
    const isSaved = isSavedDialog(dialog);
    if(isLocalThreadUpdate && !isTopic && !isSaved) {
      return;
    }

    const inboxUnread = !message.pFlags.out && message.pFlags.unread;

    {
      const readInboxMaxId = (dialog as MTDialog.dialog).read_inbox_max_id;
      const isPastReadCursor = readInboxMaxId !== undefined && mid <= readInboxMaxId;
      if(inboxUnread && mid > dialog.top_message && !isSaved && !isPastReadCursor) {
        const releaseUnreadCount = this.dialogsStorage.prepareDialogUnreadCountModifying(dialog);

        ++dialog.unread_count;
        if(isMentionUnread(message)) {
          ++dialog.unread_mentions_count;
          this.modifyCachedMentions({peerId, mid, add: true, threadId: isTopic ? threadId : undefined});
        }

        releaseUnreadCount();
      }

      // * sent on another device and reacted to before it came here
      if(message.pFlags.out && mid > dialog.top_message && !isSaved && getUnreadReactions(message)) {
        this.modifyCachedMentionsAndSave({peerId, mid, addReaction: true, threadId: isTopic ? threadId : undefined});
      }

      if(mid >= dialog.top_message) {
        this.setDialogTopMessage(message, dialog);
      }
    }

    const isScheduled = isOwnScheduledMessage(message, this.appPeersManager.peerId);
    // * an answer on behalf of the channel is no news to those who answer there (desktop, TDLib)
    const isAnswerOfChannel = message._ === 'message' && !!fromId && !fromId.isUser() &&
      this.appPeersManager.isMonoforum(peerId) && this.appPeersManager.canManageDirectMessages(peerId);
    // * not queued at all: the queue keeps a chat's last message only, and a pin would take the place of the post it pins
    if(((!isLocalThreadUpdate && !isForum) || isTopic) && (inboxUnread || isScheduled) && !isAnswerOfChannel && !this.skipServiceNotification(message)) {
      const notifyPeer = threadKey || peerId;
      const notifyPeerToHandle = this.notificationsToHandle[notifyPeer] ??= {
        fwdCount: 0,
        fromId: NULL_PEER_ID
      };

      if(this.apiUpdatesManager.isInitialSync(getPeerChannelId(message.peer_id))) {
        notifyPeerToHandle.initialSyncMaxId = Math.max(notifyPeerToHandle.initialSyncMaxId ?? 0, mid);
      }

      if(isScheduled) {
        notifyPeerToHandle.scheduledMessage = message;
      } else {
        if(fromId !== undefined && notifyPeerToHandle.fromId !== fromId) {
          notifyPeerToHandle.fromId = fromId;
          notifyPeerToHandle.fwdCount = 0;
        }

        if((message as Message.message).fwd_from) {
          ++notifyPeerToHandle.fwdCount;
        }

        notifyPeerToHandle.topMessage = message;
        if(message.pFlags.mentioned) {
          notifyPeerToHandle.topMention = message;
        }
      }

      this.notificationsHandlePromise ??= ctx.setTimeout(this.handleNotifications, 0);
    }

    const isMonoforumMessage = message.peerId !== this.rootScope.myId && message.saved_peer_id;

    if(isMonoforumMessage) {
      this.monoforumDialogsStorage.checkLastMessageForExistingDialog(message);
    }
  };

  private onUpdateMessageReactions = (update: Update.updateMessageReactions) => {
    const {peer, msg_id, top_msg_id, saved_peer_id} = update;
    let reactions: MessageReactions.messageReactions | undefined = update.reactions;
    let {local} = update;
    const channelId = (peer as Peer.peerChannel).channel_id;
    const mid = this.appMessagesIdsManager.generateMessageId(msg_id, channelId);
    const threadId = top_msg_id ? this.appMessagesIdsManager.generateMessageId(top_msg_id, channelId) : undefined;
    const peerId = this.appPeersManager.getPeerId(peer);
    const message = this.getMessageByPeer(peerId, mid);
    const monoforumThreadId = this.getMonoforumThreadId(peerId, saved_peer_id || message?.saved_peer_id);

    // TODO: Check if we can avoid refetching the dialog in case we have enough messages to measure the changes ourselves
    // * a read of ours, which comes without the thread, is counted below: the server may not have taken it yet and would answer with the old count
    if(saved_peer_id && monoforumThreadId) this.monoforumDialogsStorage.updateDialogIfExists(peerId, monoforumThreadId);

    if(!message) {
      this.forgetUnreadMentions({peerId, threadId, monoforumThreadId, isReaction: true});
      this.fixDialogUnreadMentionsIfNoMessage({peerId, threadId, force: true});
      return;
    }

    if(!local) {
      const taken = this.appReactionsManager.takeServerReactions(message as Message.message, reactions);
      reactions = taken.reactions;
      local = taken.own;
    }

    // * channel posts on screen have their reactions polled every 10 s and most come back unchanged: dispatching each re-rendered them for nothing. The answer still saves what a local update only showed
    if(deepEqual(message.reactions, reactions)) {
      if(!local) this.setDialogToStateIfMessageIsTop(message);
      return;
    }

    const messageMid = message.mid!;
    const modifyUnreadReactions = (add: boolean) => {
      this.modifyCachedMentionsOfThread({
        peerId,
        mid: messageMid,
        threadId,
        addReaction: add
      });

      if(monoforumThreadId) {
        this.modifyCachedMentions({peerId, monoforumThreadId, mid: messageMid, isReaction: true, add});
        const monoforumDialog = this.monoforumDialogsStorage.getDialogByParentIfExists(peerId, monoforumThreadId);
        if(monoforumDialog) {
          increment(monoforumDialog, 'unread_reactions_count', add ? 1 : -1);
          this.rootScope.dispatchEvent('monoforum_dialogs_update', {dialogs: [monoforumDialog]});
        }
      }
    };

    const recentReactions = reactions?.recent_reactions;
    const previousReactions = message.reactions;
    const previousRecentReactions = previousReactions?.recent_reactions;
    const wasUnread = !!previousRecentReactions?.some((reaction) => reaction.pFlags.unread);
    // * a `min` object says nothing of the unread ones: `takeServerReactions` has put those known back
    const isUnread = !!recentReactions?.some((reaction) => reaction.pFlags.unread);
    const unreadReactions = message.pFlags.out && !wasUnread && recentReactions?.filter((reaction) => {
      return reaction.pFlags.unread &&
        !reaction.pFlags.my &&
        this.appPeersManager.getPeerId(reaction.peer_id) !== this.appPeersManager.peerId;
    });

    if(message.pFlags.out && isUnread !== wasUnread) {
      modifyUnreadReactions(isUnread);
    }

    const key = message.peerId + '_' + message.mid;
    this.pushBatchUpdate('messages_reactions', this.batchUpdateReactions, key, () => copy(message.reactions));

    this.modifyMessage(message, (message) => {
      message.reactions = reactions;
    }, undefined, local);

    if(unreadReactions && unreadReactions.length) {
      this.notifyAboutMessageReaction(
        peerId,
        messageMid,
        unreadReactions,
        threadId,
        this.apiUpdatesManager.isInitialSync()
      );
    }
  };

  private async notifyAboutMessageReaction(
    peerId: PeerId,
    mid: number,
    unreadReactions: MessagePeerReaction[],
    explicitThreadId?: number,
    isInitialSync?: boolean
  ) {
    if(this.apiUpdatesManager.shouldWaitForSync(peerId)) {
      await this.apiUpdatesManager.waitForSync(peerId);
    }

    const findStillUnread = () => {
      const currentMessage = this.getMessageByPeer(peerId, mid);
      const currentRecent = currentMessage?.pFlags.out ? currentMessage.reactions?.recent_reactions : undefined;
      if(!currentMessage || !currentRecent?.length) {
        return;
      }

      const reactions = unreadReactions.filter((candidate) => {
        const candidatePeerId = this.appPeersManager.getPeerId(candidate.peer_id);
        return currentRecent.some((reaction) => (
          reaction.pFlags.unread &&
          this.appPeersManager.getPeerId(reaction.peer_id) === candidatePeerId &&
          reactionsEqual(reaction.reaction, candidate.reaction)
        ));
      });
      return reactions.length ? {message: currentMessage, reactions} : undefined;
    };

    const initial = findStillUnread();
    if(!initial) {
      return;
    }

    const threadId = this.getMessageForumThreadId(peerId, initial.message, explicitThreadId);
    const notifySettings = await this.getNotifyPeerSettings(peerId, threadId).catch(noop);
    if(!notifySettings || notifySettings.muted) {
      return;
    }

    const reactionNotify = await this.appNotificationsManager.getMessageReactionNotifySettings(
      initial.reactions.map((reaction) => this.appPeersManager.getPeerId(reaction.peer_id))
    ).catch(noop);
    if(!reactionNotify) {
      return;
    }

    const latest = findStillUnread();
    if(!latest) {
      return;
    }

    if(this.appNotificationsManager.isPeerLocalMuted({peerId, respectType: true, threadId})) {
      return;
    }

    const peerReaction = latest.reactions.find((reaction) => (
      this.appPeersManager.getPeerId(reaction.peer_id) === reactionNotify.fromPeerId
    ));
    if(!peerReaction) {
      return;
    }

    const soundOff = this.appNotificationsManager.getPeerLocalSound({peerId, threadId})?._ === 'notificationSoundNone' || reactionNotify.soundOff;
    return this.notifyAboutMessage(latest.message, {
      peerReaction,
      hideReactionSender: reactionNotify.hideSender,
      notifySettings: {
        ...notifySettings,
        soundOff
      },
      isInitialSync
    });
  }

  private onUpdateDialogUnreadMark = (update: Update.updateDialogUnreadMark) => {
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
      // * refresh chat-folder membership: toggling unread_mark can move the dialog in/out of exclude_read folders, which the counter modify does not touch in the filter index
      this.dialogsStorage.processDialogForFilters(dialog);
      this.dialogsStorage.setDialogToState(dialog);
      this.rootScope.dispatchEvent('dialogs_multiupdate', new Map([[peerId, {dialog}]]));
    }
  };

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
    const channelId = this.appPeersManager.isChannel(peerId) ? peerId.toChatId() : undefined;
    const mid = this.appMessagesIdsManager.generateMessageId(message.id, channelId);
    const storage = this.getHistoryMessagesStorage(peerId);
    this.appGroupCallsManager.onConferenceInviteMessageEdit(message);

    // * a new message that waits for its chat or topic is saved as it came once that has loaded, over whatever is kept by then: its edit comes after it
    const waiting = this.findQueuesAfterReload([mid], channelId ? peerId : undefined);
    waiting.forEach(({queue}) => queue.add(update));
    // * with the request for the chat failed, this one asks for it again below
    if(waiting.length && !storage.has(mid) && this.isReloadingConversation(peerId)) return;

    this.dispatchTonConnectRequest(message);
    this.invalidateRichMessage(peerId, mid);
    if(!storage.has(mid)) {
      this.fixDialogUnreadMentionsIfNoMessage({peerId, threadId: getMessageThreadId(message, {isForum: this.appPeersManager.isForum(peerId), isBotforum: this.appPeersManager.isBotforum(peerId)}), force: true});
      return;
    }

    this.forgetAnchoredEphemeralsAtMids(peerId, [mid]);

    const oldMessage = this.getMessageFromStorage(storage, mid)!;
    const richMessageChanged = this.releaseEditedMessageRichMedia(oldMessage, message);
    const newMessage = this.modifyMessage(oldMessage, () => {
      this.saveMessages([message], {storage});
      return this.getMessageFromStorage(storage, mid)!;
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

    const isTopMessage = dialog?.top_message === mid;
    if((message as Message.messageService).clear_history) {
      if(isTopMessage) {
        this.resetUnreadCounts(peerId, dialog);
        this.dialogsStorage.setDialogToState(dialog);
        this.clearSearchCountersCache(peerId);
        this.rootScope.dispatchEvent('dialog_flush', {peerId, dialog});
      }

      return;
    }

    let dispatchEditEvent = true;
    if(oldMessage && !deepEqual(oldMessage.reactions, (newMessage as Message.message | Message.messageService).reactions)) {
      // * no message_edit when only reactions changed (with an edit date hidden from view); a rich message that came in part is drawn anew: the rest, fetched apart, may have changed
      dispatchEditEvent = !!(newMessage as Message.message).rich_message?.pFlags.part || !deepEqual<any>(
        oldMessage,
        newMessage,
        (newMessage as Message.message).pFlags?.edit_hide ? ['reactions', 'edit_date'] : ['reactions']
      );

      const newReactions = newMessage.reactions;
      newMessage.reactions = oldMessage.reactions;
      this.apiUpdatesManager.processLocalUpdate({
        _: 'updateMessageReactions',
        peer: this.appPeersManager.getOutputPeer(peerId),
        msg_id: message.id,
        reactions: newReactions!
      });
    }

    dispatchEditEvent && this.rootScope.dispatchEvent('message_edit', {
      storageKey: storage.key,
      peerId,
      mid,
      message
    });

    if(isTopMessage || (message._ === 'message' && message.grouped_id && message.grouped_id === dialog?.topMessage?.grouped_id)) {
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

    const topMessage = dialog && dispatchEditEvent && !isTopMessage ?
      this.getMessageFromStorage(storage, dialog.top_message) :
      undefined;
    const editsPin = topMessage?._ === 'messageService' &&
      topMessage.action._ === 'messageActionPinMessage' && topMessage.reply_to_mid === mid;
    if((isTopMessage || editsPin || (message as Message.message).grouped_id) && dialog) {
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
      const monoforumDialog = monoforumThreadId ? this.monoforumDialogsStorage.getDialogByParent(peerId, monoforumThreadId) : undefined;

      if(monoforumDialog?.top_message === mid)
        this.rootScope.dispatchEvent('monoforum_dialogs_update', {dialogs: [monoforumDialog]})
    }
  };

  private onUpdateReadMonoForumInbox = (update: Update.updateReadMonoForumInbox) => {
    this.onUpdateReadHistory(update);
    this.refreshMonoforumUnreadCount(update.channel_id.toPeerId(true));
  };

  /** A thread's read takes only the messages in memory off the dialog's count: the server knows what is left. */
  private refreshMonoforumUnreadCount(peerId: PeerId) {
    if(this.getDialogOnly(peerId)) this.reloadConversation(peerId);
  }

  private isReadRangeLoaded({history}: HistoryStorage, readMaxId: number, maxId: number) {
    const slice = history.findSlice(maxId)?.slice;
    return !!slice && (slice[slice.length - 1] <= readMaxId || slice.isEnd(SliceEnd.Top));
  }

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
    // * comments and replies are no dialog of their own, and a read of them is no read of their group (tdesktop moves their cursor alone)
    const foundDialog = threadId ?
      (isForum || isBotforum ? this.dialogsStorage.getForumTopic(peerId, threadId) : undefined) :
      this.getDialogOnly(peerId);
    const channelPts = update._ === 'updateReadChannelInbox' && update.pts ? this.apiUpdatesManager.getChannelPts(update.channel_id) : undefined;
    // * the count already includes posts the channel's own difference has yet to bring, and each of them would be counted again (tdesktop applyInboxReadUpdate)
    const isCountOfOtherPts = channelPts !== undefined && channelPts !== (update as Update.updateReadChannelInbox).pts;
    const stillUnreadCount = isCountOfOtherPts ? undefined : (update as Update.updateReadChannelInbox).still_unread_count;
    let newUnreadCount = 0;
    let readCount = 0;
    let foundAffected = false;

    const historyStorage = this.getHistoryStorage(peerId, threadId || monoforumThreadId);

    // * a read is never undone: an update that reads less than the chat is read already (an echo overtaken by a later read, another client's late read) takes the unread flag off but leaves cursors and counters (tdesktop applyInboxReadUpdate). A thread's cursor is its storage's
    const ownDialog = (!threadId && !monoforumThreadId) || (foundDialog && isForumTopic(foundDialog)) ? foundDialog : undefined;
    const isStale = maxId < Math.max(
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

    for(let i = 0, length = history.length; i < length; i++) {
      const mid = history[i];
      if(mid > maxId) {
        continue;
      }

      const message = storage.get(mid);

      if(!message || message.pFlags.out !== isOut) {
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

      this.modifyMessage(message, (message) => {
        delete message.pFlags.unread;
      }, storage, true);
      foundAffected ||= true;

      ++readCount;

      if(!message.pFlags.out && foundDialog && !isStale) {
        // Messages loaded before the topic can still carry the forum's unread flag.
        if(stillUnreadCount === undefined && (!threadId || mid > foundDialog.read_inbox_max_id)) {
          newUnreadCount = --foundDialog.unread_count;
        }
      }

      if(isMonoforum && !isStale) {
        const monoforumDialog = messageThreadId ? this.monoforumDialogsStorage.getDialogByParentIfExists(peerId, messageThreadId) : undefined;
        if(!message.pFlags.out && monoforumDialog && monoforumDialog.peerId !== undefined) {
          monoforumDialogsTouched[monoforumDialog.peerId] = monoforumDialog;
          increment(monoforumDialog, 'unread_count', -1);
        }
      }

      // * the other side reading our scheduled message does not take back the notification that it was sent
      if(!isOut) {
        this.rootScope.dispatchEvent('notification_cancel', `msg_${this.getAccountNumber()}_${peerId}_${mid}`);
      }
    }

    // * the loop above reaches only messages in memory: a read from another client for an unloaded history is applied as a range, for a whole peer only (a thread shares the id space and would cancel notifications of unread threads)
    if(!isOut && !threadId && !monoforumThreadId) {
      this.rootScope.dispatchEvent('notification_cancel_up_to', {
        accountNumber: this.getAccountNumber(),
        peerId,
        maxId
      });
    }

    const isCountInexact = !isOut &&
      !isStale &&
      !monoforumThreadId &&
      foundAffected &&
      !!foundDialog &&
      maxId < foundDialog.top_message &&
      (!!readMaxId || !!ownDialog?.unread_count) &&
      stillUnreadCount === undefined &&
      !this.isReadRangeLoaded(historyStorage, readMaxId, maxId);
    // * a read made on another device the server has already: it is asked below
    const isReadByServer = update._ === 'updateReadChannelDiscussionInbox' && !update.local;
    if(isCountInexact && !isReadByServer) {
      historyStorage.isUnreadCountInexact = true;
    }

    if(!isStale) {
      if(isOut) historyStorage.readOutboxMaxId = maxId;
      else historyStorage.readMaxId = maxId;

      if(!isOut && historyStorage.unreadCount) {
        historyStorage.unreadCount = maxId >= (historyStorage.maxId || 0) ? 0 : Math.max(historyStorage.unreadCount - readCount, 0);
      }
    }

    if(foundDialog) {
      if(!isStale) {
        if(isOut) foundDialog.read_outbox_max_id = maxId;
        else if(!monoforumThreadId) foundDialog.read_inbox_max_id = maxId;
      }

      if(!isOut && !isStale) {
        let setCount: number | undefined;
        if(stillUnreadCount !== undefined) {
          setCount = stillUnreadCount;
        } else if(monoforumThreadId) {
          // the dialog counts all of its threads
          setCount = Math.max(foundDialog.unread_count, 0);
        } else if(newUnreadCount < 0 || maxId >= foundDialog.top_message) {
          // * no cursor (`readMaxId`) does not say all of it is read: a chat never read before has none either
          setCount = 0;
        } else if(newUnreadCount && foundDialog.top_message > maxId) {
          setCount = newUnreadCount;
        }

        if(setCount !== undefined) {
          foundDialog.unread_count = setCount;
        }
      }

      releaseUnreadCount?.();

      this.dialogsStorage.processDialogForFilters(foundDialog);

      this.rootScope.dispatchEvent('dialog_unread', {peerId, dialog: foundDialog});
      this.dialogsStorage.setDialogToState(foundDialog);

      const isCountUnknown = isCountOfOtherPts ?
        maxId < foundDialog.top_message || !!(update as Update.updateReadChannelInbox).still_unread_count :
        (!foundAffected || (isCountInexact && isReadByServer)) && stillUnreadCount === undefined && !!foundDialog.unread_count;
      if(isCountUnknown && !isStale && !isOut && !monoforumThreadId) {
        if(isForumTopic(foundDialog)) {
          this.dialogsStorage.getForumTopicById(peerId, threadId);
        } else  {
          this.reloadConversation(peerId);
        }
      }
    } else if(threadId) {
      // * nothing of the group changed, but its open comments take their read marks by this event
      const dialog = this.getDialogOnly(peerId);
      dialog && this.rootScope.dispatchEvent('dialog_unread', {peerId, dialog});
    }

    if(foundAffected) {
      this.rootScope.dispatchEvent('messages_read');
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

  private onUpdateReadMessagesContents = (update: ReadMessagesContents) => {
    const channelId = (update as Update.updateChannelReadMessagesContents).channel_id;
    const topMsgId = (update as Update.updateChannelReadMessagesContents).top_msg_id;
    const threadId = topMsgId ? this.appMessagesIdsManager.generateMessageId(topMsgId, channelId) : undefined;
    const mids = update.messages.map((id) => this.appMessagesIdsManager.generateMessageId(id, channelId));
    const peerId = channelId ? channelId.toPeerId(true) : this.findPeerIdByMids(mids);
    if(!peerId) {
      if(update.local) return;
      // A reply read elsewhere still has `mentioned` when fetched, but no longer has `media_unread`.
      callbackify(this.reloadMessages(GLOBAL_HISTORY_PEER_ID, mids), (messages) => {
        for(const message of messages) {
          if(message?.peerId && message.pFlags.mentioned && !message.pFlags.out) {
            this.fixDialogUnreadMentionsIfNoMessage({peerId: message.peerId});
          }
        }
      });
      return;
    }
    const mediaRead: number[] = [];
    for(let i = 0, length = mids.length; i < length; ++i) {
      const mid = mids[i];
      let message = this.getMessageByPeer(peerId, mid);
      if(message) {
        // Seeing a reaction on our voice message and the recipient playing it are independent reads.
        const readMedia = !message.pFlags.out || !update.local;
        const playbackReceipt = message.pFlags.out && message.pFlags.media_unread && !update.local;
        if(readMedia && message.pFlags.media_unread) {
          mediaRead.push(mid);
          // capture the mention-unread state BEFORE clearing media_unread (`isMentionUnread` needs it)
          const wasMentionUnread = !message.pFlags.out && isMentionUnread(message);

          message = this.modifyMessage(message, (message) => {
            delete message.pFlags.media_unread;
          });

          if(wasMentionUnread) {
            // * a read made here (readMessages) names no topic: the mention comes off the message's own, or the topic's count stays up
            const mentionThreadId = this.getMessageForumThreadId(peerId, message, threadId);
            this.modifyCachedMentionsOfThread({peerId, mid, threadId: mentionThreadId, addMention: false});
          }
        }

        if(readMedia && ((message as Message.message).media as MessageMedia.messageMediaPhoto)?.ttl_seconds) {
          message = this.modifyMessage(message, (message) => {
            delete ((message as Message.message).media as MessageMedia.messageMediaPhoto).photo;
            delete ((message as Message.message).media as MessageMedia.messageMediaDocument).document;
          });

          this.rootScope.dispatchEvent('message_edit', {
            message,
            storageKey: this.getHistoryMessagesStorage(message.peerId!).key,
            peerId,
            mid: message.mid!
          });
        }

        if(!playbackReceipt && getUnreadReactions(message)) {
          const {reactions: newReactions, local} = this.appReactionsManager.readReactions(message);

          // scope the re-dispatched reaction update to the message's topic: without top_msg_id it lands on the parent dialog and the TOPIC's unread_reactions_count never decrements
          const reactionThreadId = this.getMessageForumThreadId(peerId, message, threadId);
          this.apiUpdatesManager.processLocalUpdate({
            _: 'updateMessageReactions',
            peer: this.appPeersManager.getOutputPeer(peerId),
            msg_id: message.id,
            top_msg_id: reactionThreadId ? getServerMessageId(reactionThreadId) : undefined,
            reactions: newReactions!,
            local
          });
        }

        if(hasUnreadPollVotes(message)) {
          this.appPollsManager.onUnreadPollVotesRead(message as Message.message);
        }
      } else {
        this.fixDialogUnreadMentionsIfNoMessage({peerId, threadId});
        this.fixDialogUnreadMentionsIfNoMessage({peerId, threadId, isReaction: true});
        this.fixDialogUnreadMentionsIfNoMessage({peerId, threadId, isPollVote: true});

        const monoforumThreadId = this.getMonoforumThreadId(peerId, (update as Update.updateChannelReadMessagesContents).saved_peer_id);
        if(monoforumThreadId) this.monoforumDialogsStorage.updateDialogIfExists(peerId, monoforumThreadId);
      }
    }

    if(mediaRead.length) this.rootScope.dispatchEvent('messages_media_read', {peerId, mids: mediaRead});
  };

  private isChannelServerMidAtOrBefore(mid: number | undefined, maxMid: number) {
    return mid !== undefined &&
      Number.isInteger(mid) &&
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

  /** A thread rooted above the cutoff that lost nothing keeps its count (every reply is newer than its root); making it unknown left "0 Comments" and endless loading. A monoforum's threads are keyed by peers. */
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
          if(map === this.richMessages) {
            const p = map.get(key);
            if(p) cached.set(mid, p);
          }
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
        const replyToPeerId = this.getReplyToPeerId(replyTo, message.peerId!);
        const replyToMid = message.reply_to_mid;
        if(
          replyToPeerId !== peerId ||
          replyToMid === undefined ||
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
      // Even if this worker's cutoff is unchanged, reconcile the disk cutoff because another worker may have lowered it.
      if(authoritative) this.getLocalTranscriptionsStore().setAuthoritativeChannelCutoff(peerId, getServerMessageId(availableMinId));
      if(fullChatChanged) this.rootScope.dispatchEvent('chat_full_update', channelId);
      return;
    }

    this.clearSearchCountersCache(peerId);
    this.resetUnreadMentionsAfterChannelCutoffChanged(peerId);

    if(availableMinId < previousMinId) {
      this.reopenChannelCachesAfterCutoffLowered(peerId, availableMinId, previousMinId);
      this.getLocalTranscriptionsStore().setAuthoritativeChannelCutoff(peerId, getServerMessageId(availableMinId));
      if(fullChatChanged) this.rootScope.dispatchEvent('chat_full_update', channelId);
      return;
    }

    this.clearChannelCutoffMissingMessages(peerId, availableMinId);
    // * a hint at a post the history was cleared past goes (tdesktop's clearedUpTill)
    const hintedDialog = this.getDialogOnly(peerId);
    if(hintedDialog?.topMessageHint && this.isChannelServerMidAtOrBefore(hintedDialog.topMessageHint, availableMinId)) {
      this.clearChannelTopMessageHint(hintedDialog, true);
    }

    const loadedMids = [...(this.messagesStorageByPeerId[peerId]?.keys() || [])]
    .filter((mid) => this.isChannelServerMidAtOrBefore(mid, availableMinId));
    const deleteUpdate: Update.updateDeleteChannelMessages = {
      _: 'updateDeleteChannelMessages',
      // these ids are already generated (unlike every other producer): safe only because generateMessageId strips the offset before re-adding it
      messages: loadedMids,
      channel_id: channelId,
      pts: 0,
      pts_count: 0
    };
    // Channel cutoffs can be lowered, so expiring their messages must leave them eligible for transcription storage again.
    const alreadyReconciledMids = this.onUpdateDeleteMessages(
      deleteUpdate,
      {dispatchHistoryDelete: false, markAsDeleted: false, clearSearchCounters: false, deleteLocalTranscriptions: false}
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
    this.appNewsManager?.dropForYouByChannelCutoff(peerId, availableMinId);
    this.getLocalTranscriptionsStore().cutOffChannel(peerId, getServerMessageId(availableMinId), authoritative);

    const pendingSingles = this.needSingleMessages.get(peerId);
    const singleMessageMaps = [
      pendingSingles,
      ...(this.inFlightSingleMessages.get(peerId) || [])
    ].filter((m): m is Map<number, CancellablePromise<MyMessage | undefined>> => !!m);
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
      if(maxId !== undefined && this.isChannelServerMidAtOrBefore(maxId, availableMinId)) deletedMids.add(maxId);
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
      deleteWidgetStorage?: boolean,
      deleteLocalTranscriptions?: boolean
    } = {}
  ) => {
    const channelId = (update as Update.updateDeleteChannelMessages).channel_id;
    let mids = (update as any as Update.updateDeleteChannelMessages).messages.map((id) => this.appMessagesIdsManager.generateMessageId(id, channelId));
    const channelPeerId = channelId ? channelId.toPeerId(true) : undefined;
    const peerId: PeerId | undefined = channelPeerId ?? (update as LocalUpdateDeleteMessages).peerId ?? this.findPeerIdByMids(mids);

    // Delete widget storage before looking for a loaded message. Legacy batches can cover several chats or entirely unloaded messages.
    if(options.deleteWidgetStorage !== false) {
      const transcriptions = options.deleteLocalTranscriptions !== false;
      if(channelPeerId) {
        this.appWidgetsManager.deleteWidgetStorage(channelPeerId, mids);
        if(transcriptions) this.getLocalTranscriptionsStore().deleteMessages(channelPeerId, mids);
      } else {
        this.appWidgetsManager.deleteWidgetStorageByLegacyMids(mids, peerId);
        if(transcriptions) this.getLocalTranscriptionsStore().deleteLegacyMids(mids);
      }
    }

    if(!channelId) {
      this.appGroupCallsManager.onMessagesDeleted(mids);
    }

    // * new ones that wait for their chat are saved once it has loaded, and deleted after that: one of ours still settles its bubble. The answer on its way may have them too
    this.findQueuesAfterReload(mids, channelPeerId).forEach(({peerId, queue}) => {
      queue.add(update);
      this.reloadConversation(peerId);
    });

    if(!peerId) {
      return new Set<number>();
    }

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
      if(!message || !this.isDeliveredEphemeralMessage(message)) {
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

    const deletesChatPhoto = peerId.isAnyChat() &&
      mids.some((mid) => {
        const message = this.getMessageByPeer(peerId, mid);
        return !!message && isChatPhotoMessage(message);
      });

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
      const historyStorage = this.getHistoryStorage(threadPeerId, threadId);
      if(historyStorage.unreadCount) {
        historyStorage.unreadCount = Math.max(historyStorage.unreadCount - counts.unread, 0);
      }

      return [{historyStorage, deletedCount: counts.count}];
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
      // * what a topic counts no longer is off its forum too (modifyCachedMentionsOfThread)
      const counts: DeletedMessageCounts = {...historyUpdated};
      for(const {dialog: topic, counts: {unreadMentions, unreadReactions}} of virtual.values()) {
        if(!isForumTopic(topic)) continue;
        counts.unreadMentions -= Math.max(0, unreadMentions - topic.unread_mentions_count);
        counts.unreadReactions -= Math.max(0, unreadReactions - topic.unread_reactions_count);
      }

      dialogs.unshift({dialog, counts});
      if(dialog.topMessageHint && mids.includes(dialog.topMessageHint)) {
        this.clearChannelTopMessageHint(dialog, true);
      }
    }

    dialogs.forEach(({dialog, counts}) => {
      const isTopic = isForumTopic(dialog);
      const isSaved = isSavedDialog(dialog);
      const _isDialog = isDialog(dialog);
      const affected = !!(counts.unreadMentions || counts.unread || counts.unreadReactions);
      const releaseUnreadCount = affected ? this.dialogsStorage.prepareDialogUnreadCountModifying(dialog) : undefined;

      if(!isSaved && counts.unread) {
        dialog.unread_count = Math.max(0, dialog.unread_count - counts.unread);
      }

      if(!isSaved && counts.unreadMentions) {
        dialog.unread_mentions_count = Math.max(0, dialog.unread_mentions_count - counts.unreadMentions);
      }

      if(!isSaved && counts.unreadReactions) {
        dialog.unread_reactions_count = Math.max(0, dialog.unread_reactions_count - counts.unreadReactions);
      }

      if(affected) {
        releaseUnreadCount?.();
        // * refresh chat-folder membership: deleting unread messages can drop unread_count to 0, which must remove the dialog from exclude_read folders
        this.dialogsStorage.processDialogForFilters(dialog);

        if(!isSaved) { // ! WARNING, was `!isTopic` here
          this.rootScope.dispatchEvent('dialog_unread', {peerId, dialog});
        }
      }

      if(historyUpdated.msgs.has(dialog.top_message)) {
        const historyStorage = this.getHistoryStorage(dialog.peerId!, _isDialog ? undefined : getDialogKey(dialog));
        const slice = historyStorage.history.first;

        // If there are some temporary messages in the history, we still want to reload the dialog in case it was fully deleted (e.g. from other client)
        const hasMessages = !!slice.filter(id => !isTempId(id)).length;

        if(slice.isEnd(SliceEnd.Bottom) && hasMessages) {
          const mid = slice[0];
          const message = this.getMessageByPeer(peerId, mid);
          if(message) {
            this.setDialogTopMessage(message, dialog);
          }
        } else if(isTopic) {
          this.dialogsStorage.getForumTopicById(peerId, dialog.id);
        } else if(isSaved && dialog.savedPeerId !== undefined) {
          this.dialogsStorage.getSavedDialogById(dialog.savedPeerId);
        } else {
          this.reloadConversation(peerId);
        }
      }

      this.dialogsStorage.setDialogToState(dialog);
    });

    for(const {parentPeerId, peerId} of monoforumDialogs) {
      // TODO: Do not refetch if the top_message was not deleted or the new top_message is cached
      if(parentPeerId !== undefined && peerId !== undefined) {
        this.monoforumDialogsStorage.updateDialogsByPeerId({parentPeerId, ids: [peerId]});
      }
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

    const needDialog = this.appChatsManager.isInChat(channelId) && !this.appChatsManager.isNewsOnly(channelId);
    if(this.appChatsManager.isNewsOnly(channelId) && this.appChatsManager.isJustSeen(channelId)) {
      this.rootScope.dispatchEvent('news_channel_added', channelId);
    }

    // News-only channels remain readable even when private and marked `left`.
    const canViewHistory = !!getPeerActiveUsernames(channel)[0] || !channel.pFlags.left || this.appChatsManager.isNewsOnly(channelId);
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
        if(channel.pFlags.broadcast) this.rootScope.dispatchEvent('news_channel_added', channelId);
      } else {
        this.dialogsStorage.dropDialogOutOfList(peerId);
      }
    }

    this.rootScope.dispatchEvent('channel_update', channelId);
  };

  private onUpdateChannelReload = (update: Update.updateChannelReload) => {
    if(!update.channel_id) return;
    const peerId = update.channel_id.toPeerId(true);

    this.flushStoragesByPeerId(peerId, true);
    Promise.all([
      this.reloadConversation(peerId)
    ]).then(() => {
      this.rootScope.dispatchEvent('history_reload', peerId);
    });
  };

  private onUpdateChannelMessageViews = (update: Update.updateChannelMessageViews | Update.updateChannelMessageForwards) => {
    const peerId = update.channel_id.toPeerId(true);
    const mid = this.appMessagesIdsManager.generateMessageId(update.id, update.channel_id);
    this.applyMessageViews(peerId, mid, update);
  };

  private applyMessageViews(peerId: PeerId, mid: number, {views, forwards}: Pick<Message.message, 'views' | 'forwards'>) {
    const message = this.getMessageByPeer(peerId, mid) as Message.message;
    if(message?.views === undefined) return;
    const moreViews = views !== undefined && views > message.views;
    const moreForwards = forwards !== undefined && forwards > (message.forwards ?? 0);
    if(!moreViews && !moreForwards) return;

    this.modifyMessage(message, (message) => {
      if(moreViews) message.views = views;
      if(moreForwards) message.forwards = forwards;
    });
    this.pushBatchUpdate('messages_views', this.batchUpdateViews, makeFullMid(message));
  }

  private onUpdateServiceNotification = (update: Update.updateServiceNotification) => {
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
        pts: 0,
        pts_count: 0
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
        if(!message) {
          continue;
        }

        this.modifyMessage(message, (message) => {
          processMessage(message);
        }, storage);
      }

      this.resetPinnedMessagesCache(peerId, mids, !!pinned);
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
    const channelId = this.appPeersManager.isChannel(peerId) ? peerId.toChatId() : undefined;
    const mid = this.appMessagesIdsManager.generateMessageId(message.id, channelId);

    // * a video sent to a big channel at once: the server schedules it itself till it is processed (tdesktop applyConvertToScheduledOnSend)
    const fullMid = makeFullMid(peerId, mid);
    const randomId = this.pendingByMessageId[fullMid];
    const pending = randomId ? this.pendingByRandomId[randomId] : undefined;
    if(pending?.storage.type === 'history') {
      delete this.pendingByMessageId[fullMid];
      this.cancelPendingMessage(String(randomId), true);
      this.rootScope.dispatchEvent('sent_to_scheduled', {peerId, threadId: pending.threadId, isVideoProcessing: !!(message as Message.message).pFlags.video_processing_pending});
    }

    const storage = this.scheduledMessagesStorage[peerId];
    if(!storage) {
      return;
    }

    const oldMessage = this.getMessageFromStorage(storage, mid);
    let richMessageChanged = false;
    if(oldMessage) {
      richMessageChanged = this.releaseEditedMessageRichMedia(oldMessage, message);
    }
    this.saveMessages([message], {storage, isScheduled: true});
    const newMessage = this.getMessageFromStorage(storage, mid)!;

    // * a send's own message may come before its update: it is still the send's to finish (onUpdateNewMessage asks checkPendingMessage either way)
    const pendingMessage = this.checkPendingMessage(message);
    if(pendingMessage) {
      return;
    }

    if(oldMessage) {
      this.handleEditedMessage(oldMessage, newMessage, storage, richMessageChanged);
      this.rootScope.dispatchEvent('message_edit', {storageKey: storage.key, peerId, mid: message.mid!, message});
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

  public applyForumTopicEdit(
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

  private onUpdateEditForumTopic = (update: Update.updateEditForumTopic) => {
    const peerId = this.appPeersManager.getPeerId(update.peer);
    const channelId = peerId.isAnyChat() ? peerId.toChatId() : undefined;
    this.applyForumTopicEdit(peerId, this.appMessagesIdsManager.generateMessageId(update.topic_id, channelId), update);
  };

  private onUpdateMessageWidgetData = (update: Update.updateMessageWidgetData) => {
    const channelId = (update.peer as Peer.peerChannel).channel_id;
    const peerId = this.appPeersManager.getPeerId(update.peer);
    const mid = this.appMessagesIdsManager.generateMessageId(update.msg_id, channelId);
    this.setMessagesWidgetData([{peerId, mid}], update);
  };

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
        // Keep the hash even when shared data is cleared. The next poll sends it back to the server.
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

  private keepFinishedTranscription(transcriptionId: string, result: MessagesTranscribedAudio) {
    const now = Date.now();
    this.finishedTranscriptions.delete(transcriptionId);
    for(const [id, {time}] of this.finishedTranscriptions) {
      if(now - time < FINISHED_TRANSCRIPTION_KEEP_TIME && this.finishedTranscriptions.size < FINISHED_TRANSCRIPTIONS_MAX) {
        break;
      }

      this.finishedTranscriptions.delete(id);
    }

    this.finishedTranscriptions.set(transcriptionId, {result, time: now});
  }

  private noteTranscription(scheduled: boolean, transcriptionId: MessagesTranscribedAudio['transcription_id'], pending: boolean) {
    if(!transcriptionId) return;
    const id = '' + transcriptionId;
    const ids = scheduled ? this.scheduledTranscriptionIds : this.historyTranscriptionIds;
    ids.delete(id);
    if(pending) {
      this.pendingTranscriptionScopes.set(id, scheduled);
      return;
    }

    this.pendingTranscriptionScopes.delete(id);
    ids.add(id);
    if(ids.size > SCHEDULED_TRANSCRIPTIONS_MAX) {
      const firstId = ids.values().next().value;
      if(firstId !== undefined) ids.delete(firstId);
    }
  }

  private isScopeTranscription(id: string, scheduled: boolean) {
    return this.pendingTranscriptionScopes.get(id) === scheduled ||
      (scheduled ? this.scheduledTranscriptionIds : this.historyTranscriptionIds).has(id);
  }

  private isOtherScopeTranscription(transcriptionId: MessagesTranscribedAudio['transcription_id'], scheduled: boolean) {
    if(!transcriptionId) return false;
    const id = '' + transcriptionId;
    if(!scheduled) return this.isScopeTranscription(id, true);
    if(this.isScopeTranscription(id, false)) return true;
    for(const historyId of this.transcriptionIds.values()) {
      if('' + historyId === id) return true;
    }

    return false;
  }

  private onUpdateTranscribedAudio = (update: Update.updateTranscribedAudio) => {
    const channelId = (update.peer as Peer.peerChannel).channel_id;
    const peerId = this.appPeersManager.getPeerId(update.peer);
    const mid = this.appMessagesIdsManager.generateMessageId(update.msg_id, channelId);
    const scheduled = !!update.transcription_id && this.isScopeTranscription('' + update.transcription_id, true);
    this.onTranscribedAudio(peerId, mid, update.text, !!update.pFlags.pending, update.transcription_id, scheduled);
  };

  private onTranscribedAudio(
    peerId: PeerId,
    mid: number,
    text: string,
    pending: boolean,
    transcriptionId: MessagesTranscribedAudio['transcription_id'],
    scheduled: boolean
  ) {
    if(!scheduled) {
      const key = `${peerId}_${mid}`;
      if(!pending && text && transcriptionId) {
        this.transcriptionIds.set(key, transcriptionId);
      } else {
        this.transcriptionIds.delete(key);
      }
    }

    if(!pending && transcriptionId) {
      const id = '' + transcriptionId;
      const pendingScope = this.pendingTranscriptionScopes.get(id);
      if(pendingScope !== undefined) this.noteTranscription(pendingScope, transcriptionId, false);
      const result: MessagesTranscribedAudio = {
        _: 'messages.transcribedAudio',
        pFlags: {},
        text,
        transcription_id: transcriptionId
      };

      this.keepFinishedTranscription(id, result);
      this.waitingTranscriptions.get(id)?.promise.resolve(result);
    }

    this.rootScope.dispatchEvent('message_transcribed', {peerId, mid, text, pending, ...(scheduled && {scheduled})});
  }

  public setDialogToStateIfMessageIsTop(message: MyMessage) {
    if(this.isMessageIsTopMessage(message)) {
      const dialog = this.getDialogOnly(message.peerId!);
      if(dialog) {
        this.dialogsStorage.setDialogToState(dialog);
      }
    }
  }

  public isMessageIsTopMessage(message: MyMessage) {
    if(!message.peerId) return false;
    const dialog = this.getDialogOnly(message.peerId);
    return !!dialog && dialog.top_message === message.mid;
  }

  private updateMessageRepliesIfNeeded(threadMessage: MyMessage, add: boolean) {
    // * never counted: one not sent yet goes without a trace when its sending is cancelled
    if(isTempId(threadMessage.mid!)) return;

    // * a quote from another chat is in no thread here, and its message's id can be that of one here
    const replyTo = threadMessage.reply_to;
    if(
      replyTo?._ === 'messageReplyHeader' &&
      !replyTo.reply_to_top_id &&
      this.getReplyToPeerId(replyTo, threadMessage.peerId!) !== threadMessage.peerId
    ) {
      return;
    }

    try {
      const threadKey = this.getThreadKey(threadMessage);
      if(threadKey) {
        const threadId = +threadKey.split('_').pop()!;
        const originalMessage = this.getMessageByPeer(threadMessage.peerId!, threadId) as Message.message;
        const changeCount = (message: Message.message | undefined, event: 'replies_updated' | 'replies_short_update') => {
          if(!message?.replies) return;
          this.modifyMessage(message, (message) => {
            const replies = message.replies;
            if(replies) {
              replies.replies = Math.max(0, replies.replies + (add ? 1 : -1));
              this.rootScope.dispatchEvent(event, message);
            }
          });
        };

        if(threadMessage.reply_to) {
          changeCount(originalMessage, 'replies_short_update');
        }

        const repliesKey = this.threadsToReplies[threadKey];
        if(repliesKey) {
          const [peerId, mid] = repliesKey.split('_');

          this.updateMessage(peerId.toPeerId(), +mid, 'replies_updated');
        } else if(threadMessage.reply_to && isChannelPostDiscussion(originalMessage)) {
          // * the server's answer that links the two is asked for once, and can come before the copy is there: the copy
          // * names the post itself
          const {saved_from_peer, saved_from_msg_id} = originalMessage.fwd_from!;
          const post = this.getMessageByPeer(this.appPeersManager.getPeerId(saved_from_peer!), saved_from_msg_id!);
          changeCount(post as Message.message | undefined, 'replies_updated');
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

  public updateMessage(peerId: PeerId, mid: number, broadcastEventName?: 'replies_updated'): Promise<Message.message | undefined> {
    const promise: Promise<Message.message | undefined> = Promise.resolve(this.reloadMessage(peerId, mid, true)).then(() => {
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

      this.gramTransferDrafts.settle(randomId, message.mid!);
      delete this.pendingByMessageId[fullMid];
    }

    if(!isRepeatedDelivery) {
      this.adoptStreamedMessageDraft(message);
    }
    return pendingMessage;
  }

  public mutePeer(options: {peerId: PeerId, muteUntil: number, threadId?: number}) {
    const validated = this.appNotificationsManager.validatePeerSettings(options);
    if(!validated) {
      return;
    }

    const {peerId, muteUntil, threadId} = validated;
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
      mute = !this.appNotificationsManager.isPeerLocalMuted({peerId, threadId});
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
    // * a chat can be opened before the peers kept on disk are in: a peer not there yet answered that nothing could be sent, and the field stayed locked
    await (peerId.isUser() ? this.appUsersManager.loaded : this.appChatsManager.loaded)?.catch(noop);
    if(await this.appPeersManager.isPeerRestricted(peerId)) {
      return false;
    }

    const appConfig = await this.apiManager.getAppConfig();
    if(appConfig.freeze_since_date) {
      const username = appConfig.freeze_appeal_url?.split('/').pop();
      if(!username) {
        return false;
      }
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
    .filter((s): s is HistoryStorage => !!s)
    .forEach((storage) => {
      storage.history.delete(tempId);
    });

    const tempMessage = this.getMessageFromStorage(storage, tempId);
    if(tempMessage) {
      this.updateMessageContextForDeletion(tempMessage, true, finalMessage.mid);
    }

    // * after a short confirmation it is a copy of the temporary one, which can be flushed by now
    delete finalMessage.pFlags.is_outgoing;
    delete finalMessage.pending;
    delete finalMessage.error;
    delete finalMessage.random_id;
    delete finalMessage.send;
    if(finalMessage._ === 'message') {
      delete finalMessage.pFlags.currentlyTyping;
    }

    this.rootScope.dispatchEvent('messages_pending');

    delete this.pendingByRandomId[randomId];
    this.deletePendingTopMsg(peerId, tempId);
    const finalMid = finalMessage.mid!;
    if(storage.type === 'history') (storage.sentFromTempId ??= new Map()).set(finalMid, tempId);

    // Move widget storage to the server ID even if the temporary message was flushed before the send completed.
    if((finalMessage as Message.message).media?._ === 'messageMediaWidget') {
      this.appWidgetsManager.onWidgetMessageSent(peerId, tempId, finalMid);
    }

    this.finalizePendingMessageCallbacks(storage, tempId, finalMessage);

    return tempMessage;
  }

  public finalizePendingMessageCallbacks(storage: MessagesStorage, tempId: number, message: MyMessage) {
    const callbacks = this.takeTempFinalizeCallbacks(storage.peerId, tempId);
    if(callbacks !== undefined) {
      for(const name in callbacks) {
        const {deferred, callback} = callbacks[name];
        Promise.resolve()
        .then(() => callback(message))
        .then(deferred.resolve.bind(deferred), deferred.reject.bind(deferred));
      }
    }

    const tempMessage = this.getMessageFromStorage(storage, tempId);

    if((message as Message.message).media) {
      assumeType<Message.message>(message);
      const {photo: newPhoto, document: newDoc} = message.media as any;

      if(newPhoto) {
        this.updatePhoto(newPhoto, '' + tempId);
      } else if(newDoc) {
        this.updateDocument(newDoc, '' + tempId);
      } else if(message.media?._ === 'messageMediaPaidMedia') {
        const mediaTempId = this.mediaTempMap[tempId];
        message.media.extended_media.forEach((extendedMedia, idx) => {
          // * paid media forwarded without being bought comes back as a preview, with no media in it
          if(extendedMedia._ !== 'messageExtendedMedia') {
            return;
          }

          const {photo} = extendedMedia.media as MessageMedia.messageMediaPhoto;
          const {document} = extendedMedia.media as MessageMedia.messageMediaDocument;
          const id = '' + (mediaTempId + idx);
          if(photo) this.updatePhoto(photo as Photo.photo, id);
          else if(document) this.updateDocument(document as Document.document, id);
        });
      } else if(message.media?._ === 'messageMediaPoll' && tempMessage?._ === 'message' && tempMessage.media?._ === 'messageMediaPoll') {
        const updateMedia = (prevMedia?: MessageMedia | InputMedia, newMedia?: MessageMedia | InputMedia) => {
          if(prevMedia?._ === 'messageMediaPhoto' && prevMedia.photo?._ === 'photo' && newMedia?._ === 'messageMediaPhoto' && newMedia.photo?._ === 'photo') {
            this.updatePhoto(newMedia.photo, '' + prevMedia.photo.id);
          }
          if(prevMedia?._ === 'messageMediaDocument' && prevMedia.document?._ === 'document' && newMedia?._ === 'messageMediaDocument' && newMedia.document?._ === 'document') {
            this.updateDocument(newMedia.document, '' + prevMedia.document.id);
          }
        };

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

    // * the history was flushed while it was being sent: its temp message went with it, but an open chat still shows its bubble,
    // * and the sent one comes with a bubble of its own
    if(!tempMessage) {
      if(storage.type === 'history') {
        this.rootScope.dispatchEvent('history_delete', {peerId: storage.peerId, msgs: new Set([tempId])});
      }

      return;
    }

    const messageMid = message.mid!;
    if(!(tempMessage as Message.message).reply_markup && (message as Message.message).reply_markup) {
      setTimeout(() => { // TODO: refactor it to normal buttons adding
        if(!this.getMessageFromStorage(storage, messageMid)) {
          return;
        }

        this.rootScope.dispatchEvent('message_edit', {storageKey: storage.key, peerId: message.peerId!, mid: messageMid, message});
      }, 0);
    }

    this.handleReleasingMessage(tempMessage, storage);
    if(storage.type === 'scheduled' && !(message as Message.message).pFlags.is_scheduled) {
      // * it went to the chat at once. Not by its new id: scheduled ids are numbered apart, and another one may have it
      this.rootScope.dispatchEvent('scheduled_delete', {peerId: storage.peerId, mids: [tempId]});
    } else {
      this.onMessageModification(message, storage);
    }

    this.rootScope.dispatchEvent('message_sent', {storageKey: storage.key, tempId, tempMessage, mid: messageMid, message});
  }

  private updatePhoto(newPhoto: Photo.photo, photoId: string) {
    const photo = this.appPhotosManager.getPhoto(photoId);
    if(!photo) {
      return;
    }

    const newPhotoSize = newPhoto.sizes[newPhoto.sizes.length - 1];
    this.thumbsStorage.moveCacheContext(photo, newPhoto, THUMB_TYPE_FULL, newPhotoSize.type);
  };

  private updateDocument(newDoc: Document.document, docId: DocId) {
    const oldDoc = this.appDocsManager.getDoc(docId);
    if(!oldDoc) {
      return;
    }

    const oldCacheContext = this.thumbsStorage.getCacheContext(oldDoc);
    let movedCacheContext = false;
    if(
      oldDoc.type &&
      oldDoc.type !== 'sticker' &&
      oldDoc.mime_type !== 'image/gif' &&
      oldCacheContext.url
    ) {
      this.thumbsStorage.moveCacheContext(oldDoc, newDoc);
      movedCacheContext = true;
    }
    if(!movedCacheContext) {
      this.thumbsStorage.deleteCacheContext(oldDoc);
    }

    // The optimistic poster is keyed by the temporary document. After replacement no renderer can use that key again.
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
      next_offset: undefined as string | undefined
    };

    if(
      (message?.mid !== undefined && isEphemeralMessageId(message.mid)) ||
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
      canViewMessageReadParticipants && !reaction && !skipReadParticipants ? this.getMessageReadParticipants(message.peerId!, message.mid!).catch(() => [] as ReadParticipantDate[]) : [] as ReadParticipantDate[],

      !skipReactionsList ? this.appReactionsManager.getMessageReactionsList(message.peerId!, message.mid!, limit, reaction, offset).catch((err) => emptyMessageReactionsList) : emptyMessageReactionsList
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
    const peerId = message?.peerId;
    if(
      !message ||
      !peerId ||
      this.isEphemeralMessage(message) ||
      message.pFlags.is_outgoing ||
      !message.pFlags.out ||
      message.pFlags.unread ||
      peerId === this.appPeersManager.peerId ||
      this.appPeersManager.isBroadcast(peerId) ||
      this.appPeersManager.isMonoforum(peerId) ||
      this.appPeersManager.isBot(peerId) ||
      (message as Message.message).pFlags.is_scheduled
    ) {
      return false;
    }

    if(message.pFlags.media_unread && message._ === 'message' && message.media?._ === 'messageMediaDocument') {
      const type = (message.media.document as MyDocument | undefined)?.type;
      if(type === 'voice' || type === 'round') return false;
    }

    const appConfig = await this.apiManager.getAppConfig();
    const diff = tsNow(true) - message.date;
    if(peerId.isUser()) {
      return appConfig.pm_read_date_expire_period !== undefined &&
        diff < appConfig.pm_read_date_expire_period &&
        !this.appProfileManager.getCachedFullUser(peerId.toUserId())?.pFlags.read_dates_private;
    }

    const chat = this.appChatsManager.getChat(peerId.toChatId()) as Chat.chat | Chat.channel;
    return chat.participants_count !== undefined &&
      appConfig.chat_read_mark_size_threshold !== undefined &&
      appConfig.chat_read_mark_expire_period !== undefined &&
      chat.participants_count <= appConfig.chat_read_mark_size_threshold &&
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
        const counts = views.views[i];
        if(counts) this.applyMessageViews(peerId, mids[i], counts);
      }
    });
  }

  private async notifyAboutMessage(message: MyMessage, options: Partial<{
    fwdCount: number,
    peerReaction: MessagePeerReaction,
    hideReactionSender: boolean,
    notifySettings: Awaited<ReturnType<AppMessagesManager['getNotifyPeerSettings']>>,
    // Capture this flag when the notification is queued because the initial sync may be over by the time it is routed.
    isInitialSync: boolean
  }> = {}) {
    const peerId = this.getMessagePeer(message);

    return this.appNotificationsManager.routeNotification(peerId, {
      message,
      fwdCount: options.fwdCount,
      peerReaction: options.peerReaction,
      hideReactionSender: options.hideReactionSender,
      showPreview: options.notifySettings?.showPreview,
      noSound: options.notifySettings?.soundOff,
      ringtoneId: options.notifySettings?.ringtoneId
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
    const loadedAt = this.scheduledMessagesLoaded.get(storage);
    if(storage.size && loadedAt !== undefined) {
      if(Date.now() - loadedAt >= SCHEDULED_MESSAGES_FRESH_FOR) {
        this.refreshScheduledMessages(peerId, storage).catch(noop);
      }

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
        this.scheduledMessagesLoaded.set(storage, Date.now());
        return [...storage.keys()];
      }

      return [];
    });
  }

  public async getScheduledMessagesOfThread(peerId: PeerId, threadId?: number) {
    const mids = await this.getScheduledMessages(peerId);
    if(!threadId) return mids;

    return mids?.filter((mid) => {
      const message = this.getScheduledMessageByPeer(peerId, mid);
      return !!message && this.getMessageForumThreadId(peerId, message) === threadId;
    });
  }

  // * updates of scheduled messages have no pts: the ones missed while offline are not in the difference
  private async refreshScheduledMessages(peerId: PeerId, storage: MessagesStorage) {
    const known = new Map([...storage].filter(([mid]) => !isTempId(mid)));
    const historyResult = await this.apiManager.invokeApiSingle('messages.getScheduledHistory', {
      peer: this.appPeersManager.getInputPeerById(peerId),
      hash: ''
    });
    if(this.scheduledMessagesStorage[peerId] !== storage) {
      return;
    }

    this.scheduledMessagesLoaded.set(storage, Date.now());
    // * no hash was sent: only an empty list is "not modified" then
    const messages = historyResult._ === 'messages.messagesNotModified' ? [] : historyResult.messages as Message.message[];
    if(historyResult._ !== 'messages.messagesNotModified') this.appPeersManager.saveApiPeers(historyResult);

    const received = new Set<number>();
    const channelId = this.appPeersManager.isChannel(peerId) ? peerId.toChatId() : undefined;
    messages.forEach((message) => {
      const mid = this.appMessagesIdsManager.generateMessageId(message.id, channelId);
      received.add(mid);

      const old = known.get(mid) as Message.message | undefined;
      // * sent, deleted or edited while the request was on its way, or an edit still uploading: newer than the answer
      if(storage.get(mid) !== old || this.pendingEditingMessages.has(makeFullMid(peerId, mid))) {
        return;
      }

      // * the official clients tell the server the same two dates of each to learn whether the list has changed. A stored
      // * date is off by the clock difference measured when it was saved, which drifts: times are set to the minute
      if(
        !old ||
        old.edit_date !== message.edit_date ||
        (old.date !== message.date && Math.abs(this.timeManager.toServerTime(old.date) - message.date) >= 30)
      ) {
        this.onUpdateNewScheduledMessage({_: 'updateNewScheduledMessage', message});
      }
    });

    const gone = [...known.keys()].filter((mid) => storage.has(mid) && !received.has(mid));
    if(gone.length) {
      this.onUpdateDeleteScheduledMessages({
        _: 'updateDeleteScheduledMessages',
        peer: this.appPeersManager.getOutputPeer(peerId),
        messages: gone.map((mid) => getServerMessageId(mid)!)
      });
    }
  }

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

  /**
   * The time alone, as Android: the server keeps what an edit does not name, while a text sent again would empty a rich
   * message. But only an edit with the content, a text or a rich message, stops the repeating (tdesktop sends either again)
   */
  public rescheduleMessage(message: Message.message, scheduleDate: number, scheduleRepeatPeriod?: number) {
    const richMessage = message.rich_message;
    // * a rich message known only in part would lose the rest of it
    const isRepeatStopped = !!message.schedule_repeat_period && !scheduleRepeatPeriod && !richMessage?.pFlags.part;
    return this.editMessage(message, isRepeatStopped ? message.message : undefined, {
      scheduleDate,
      scheduleRepeatPeriod,
      ...(isRepeatStopped && {
        richMessage: richMessage && {input: toInputRichMessage(richMessage), output: richMessage},
        entities: message.entities,
        noMarkdown: true,
        noWebPage: !message.media,
        invertMedia: message.pFlags.invert_media
      })
    });
  }

  public sendScheduledMessages(peerId: PeerId, mids: number[]) {
    return this.apiManager.invokeApi('messages.sendScheduledMessages', {
      peer: this.appPeersManager.getInputPeerById(peerId),
      id: mids.map((mid) => getServerMessageId(mid))
    }).then((updates) => {
      this.apiUpdatesManager.processUpdateMessage(updates);
    });
  }


  public getWelcomeMessagesStorage(peerId: PeerId) {
    return this.welcomeMessagesStorage[peerId] ??= this.createMessageStorage(peerId, 'welcome');
  }

  public getWelcomeMessage(peerId: PeerId, mid: number) {
    return this.getMessageFromStorage(this.getWelcomeMessagesStorage(peerId), mid);
  }

  public getWelcomeMessagesCount(peerId: PeerId, load?: boolean): MaybePromise<number> {
    return load ?
      this.getWelcomeMessages(peerId).then((mids) => mids.length) :
      this.getWelcomeMessagesStorage(peerId).size;
  }

  public async getWelcomeMessagesLimit() {
    const appConfig = await this.apiManager.getAppConfig();
    return appConfig.ephemeral_welcome_messages_max ?? 5;
  }

  private getWelcomeMessageMid(peerId: PeerId, ephemeralId: number) {
    const channelId = this.appPeersManager.isChannel(peerId) ? peerId.toChatId() : undefined;
    return this.appMessagesIdsManager.generateMessageId(ephemeralId, channelId);
  }

  public getWelcomeMessagesMids(peerId: PeerId) {
    const storage = this.getWelcomeMessagesStorage(peerId);
    return [...storage.values()]
    .sort((a, b) => (a.date - b.date) || (a.mid! - b.mid!))
    .map((message) => message.mid!);
  }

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
    // new members get it from the chat itself (desktop displayFrom, Android from_id): a template a bot admin wrote stays editable by the other admins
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
    text: string | undefined,
    options: Parameters<AppMessagesManager['editMessage']>[2] = {},
    inputRichMessage?: InputRichMessage
  ) {
    let entities = options.entities || [];
    if(text && !inputRichMessage) {
      [text, entities] = parseMarkdown(text, entities);
    }

    const invoke = () => this.apiManager.invokeApi('ephemeral.editMessage', {
      welcome: true,
      peer: this.appPeersManager.getInputPeerById(message.peerId!),
      receiver_id: {_: 'inputUserEmpty'},
      id: getServerMessageId(message.mid!),
      invert_media: inputRichMessage ? undefined : options.invertMedia,
      message: inputRichMessage ? undefined : text,
      entities: inputRichMessage ? undefined : this.getInputEntities(entities),
      // no `no_webpage`: the link preview picked in the composer rides as media, as when the template is sent
      media: inputRichMessage ? undefined : this.getInputMediaWebPage(options) ?? options.newMedia,
      rich_message: inputRichMessage
    });
    return this.invokeWithRichMessageReferenceRetry(inputRichMessage, invoke).then((updates) => {
      this.apiUpdatesManager.processUpdateMessage(updates);
    }, this.onEditMessageError);
  }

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

  public async deleteScheduledMessages(peerId: PeerId, mids: number[]) {
    mids = mids.filter((mid) => !this.cancelFailedSend(this.getScheduledMessageByPeer(peerId, mid)) && !isTempId(mid));
    if(!mids.length) return;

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

  // The server can omit `replies` on a valid discussion root, so keep the album fallback as tdesktop does.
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
      if(!(replies && replies.pFlags.comments && replies.channel_id && replies.channel_id.toChatId() !== REPLIES_HIDDEN_CHANNEL_ID)) {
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
      } else if(peerId && peerId.isUser()) {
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
    options.historyType ??= this.getHistoryType(options.peerId ?? NULL_PEER_ID, {threadId: options.threadId, monoforumPeerId: options.monoforumThreadId});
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
        options.limit = (options.limit ?? 0) + options.backLimit;
      }
    }

    if(TEST_NO_SAVED && options.historyType === HistoryType.Saved) {
      throw makeError('SAVED_DIALOGS_UNSUPPORTED');
    }

    options.historyStorage ??= options.searchType ?
      this.getSearchStorage(options) :
      this.getHistoryStorage(options.peerId!, options.monoforumThreadId || options.threadId);

    return options;
  }

  public getHistory(options: RequestHistoryOptions & {
    backLimit?: number,
    historyStorage?: HistoryStorage,
    fetchIfWasNotFetched?: boolean
  }): Promise<HistoryResult> | HistoryResult {
    this.processRequestHistoryOptions(options);

    const historyStorage = options.historyStorage!;
    const {limit, addOffset, offsetId, offsetPeerId, needRealOffsetIdOffset} = options;

    const isPeerRestrictedPromise = (options.peerId ?
      this.appPeersManager.isPeerRestricted(options.peerId) :
      false) as MaybePromise<boolean>;
    if(isPeerRestrictedPromise instanceof Promise) {
      return isPeerRestrictedPromise.then(() => this.getHistory(options));
    } else if(isPeerRestrictedPromise) {
      // * nothing to show: not marked as all of the history, or the first page loaded once the chat can be shown (sensitive content allowed, age confirmed) would stand for all of it
      return {
        count: 0,
        history: [],
        isEnd: {top: true, bottom: true, both: true},
        offsetIdOffset: 0
      };
    }

    const getPossibleSlice = () => {
      if(limit === undefined) {
        return;
      }

      let haveSlice: ReturnType<SlicedArray<any>['sliceMe']>;
      if(historyStorage.searchHistory) {
        haveSlice = historyStorage.searchHistory.sliceMe(
          (offsetId ? `${offsetPeerId ?? 0}_${offsetId}` : '') as `${PeerId}_${number}`,
          addOffset ?? 0,
          limit
        );
      } else {
        haveSlice = historyStorage.history.sliceMe(offsetId ?? 0, addOffset ?? 0, limit);
      }

      return haveSlice;
    };

    const isThreadTemporary = options.threadId && isTempId(options.threadId);

    const willFill = options.fetchIfWasNotFetched && !historyStorage.wasFetched && !isThreadTemporary;

    // * an offset newer than the newest of its slice, which does not reach the newest of all: what lies between is unknown and loaded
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
        messages: options.isCacheableSearch ? haveSlice.slice.map((str) => this.getMessageByPeer(+str.split('_')[0], +str.split('_')[1])).filter((m): m is MyMessage => !!m) : undefined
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
      if(!historyResult) {
        throw makeError('MIDDLEWARE');
      }

      if(options.searchType === 'uncached') {
        const mids = historyResult.messages.map((message) => message.mid!);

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
        offsetIdOffset = slice?.offsetIdOffset || historyStorage.count || 0;
      }

      return {
        count: historyStorage.count,
        history: Array.from(f),
        isEnd,
        offsetIdOffset,
        messages: options.isCacheableSearch ? f.map((v) => this.getMessageByPeer(v.split('_')[0].toPeerId(), +v.split('_')[1])).filter((m): m is MyMessage => !!m) : undefined
      };
    });
  }

  private getHistoryResultCount(historyResult: Exclude<MessagesMessages, MessagesMessages.messagesMessagesNotModified>) {
    return (historyResult as MessagesMessages.messagesMessagesSlice).count ?? historyResult.messages.length;
  }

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
    // A full page from the newest message can look like both ends when the server omits the count, even if older pages exist.
    if(reachesBothEnds && (!fromNewest || (options.limit !== undefined && length < options.limit))) {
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

    const mids = messages.map(({mid}) => mid!);

    const count = (historyResult as MessagesMessages.messagesMessagesSlice).count || messages.length;

    const _addOffset = addOffset ?? 0;
    const _limit = limit ?? 0;
    const topWasMeantToLoad = _addOffset < 0 ? _limit + _addOffset : _limit;
    const bottomWasMeantToLoad = Math.abs(_addOffset);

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
    if(serverOffsetId && offsetId !== undefined) {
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

    if(offsetIdOffset !== undefined) {
      isTopEnd = offsetIdOffset >= (count - topWasMeantToLoad) || count < topWasMeantToLoad;
      isBottomEnd = !offsetIdOffset || (_addOffset < 0 && (offsetIdOffset + _addOffset) <= 0);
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
    const migration = peerId ? this.getMigration(peerId) : undefined;

    let unjoinedMigrationMid: number | undefined;
    if(migration && historyStorage && historyStorage.type !== 'replies') {
      if(migration.prev) {
        if(options.migrationJoinMid && mids.length) {
          mids.push(options.migrationJoinMid);
        }

        isEnd.isTopEnd = false;
      } else if(migration.next) {
        if(isEnd.isBottomEnd) {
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

    // * offset_id will be inclusive only if there is 'add_offset' <= -1 (-1 - will only include the 'offset_id')
    if(
      !FETCH_TARGETED_MESSAGE &&
      offsetId &&
      getServerMessageId(offsetId) &&
      !mids.includes(offsetId) &&
      offsetIdOffset <= count &&
      (addOffset || 0) >= 0 && // ! warning
      !searchSlicedArray &&
      !!historyStorage?.history.findSlice(offsetId)
    ) {
      let i = 0;
      for(const length = mids.length; i < length; ++i) {
        if(offsetId > mids[i]) {
          break;
        }
      }

      mids.splice(i, 0, offsetId);
    }

    let slice: Slice<any> | undefined, hadSlice: boolean;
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

      // * a search storage tracks its messages: without the mark an edited message would be inserted a second time
      if(hadSlice && historyStorage?.onMidInsertion) {
        mids.forEach(historyStorage.onMidInsertion);
      }
    }

    if(hadSlice && slice) {
      if(isEnd.isTopEnd) {
        slice.setEnd(SliceEnd.Top);
      }

      if(isEnd.isBottomEnd) {
        slice.setEnd(SliceEnd.Bottom);
      }

      if(historyStorage?.awaitsChannelJoined && slice.length && peerId) {
        this.insertChannelJoinedService(peerId, historyStorage, slice);
      }
    }

    return {...isEnd, slice: slice!, mids, messages, unjoinedMigrationMid};
  }

  private async fillHistoryStorage(options: RequestHistoryOptions & {
    historyStorage: HistoryStorage,
    recursion?: boolean,
    cutoffAttempt?: number
  }): Promise<Exclude<MessagesMessages, MessagesMessages.messagesMessagesNotModified> | undefined> {
    const {
      offsetId,
      historyStorage,
      inputFilter,
      recursion
    } = options;

    options.recursion = true;

    let {peerId} = options;

    const wasMaxId = historyStorage.maxId;
    const middleware = this.middleware.get();
    let migration = peerId ? this.getMigration(peerId) : undefined;

    let requestPeerId = peerId;
    if(offsetId && migration?.prev && getServerMessageId(offsetId) === offsetId) {
      requestPeerId = migration.prev;
    }

    if(peerId) {
      peerId = options.peerId = this.appPeersManager.getPeerMigratedTo(peerId) || peerId;
    }

    const isRequestingLegacy = requestPeerId !== peerId;
    const isRequestingGlobalCacheable = options.searchType === 'cached' && options.isCacheableSearch;
    if(isRequestingGlobalCacheable && historyStorage.nextRate && historyStorage.searchHistory) {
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

    const pageCount = this.getHistoryResultCount(historyResult);
    const pageOffsetIdOffset = (historyResult as MessagesMessages.messagesMessagesSlice).offset_id_offset ??
      (offsetId && (historyResult as MessagesMessages.messagesMessagesSlice).count === undefined ?
        messages.filter((message) => message.mid! >= offsetId).length :
        0);

    if(!isRequestingLegacy) {
      historyStorage.count = this.getHistoryStorageCountFromResult(historyStorage, historyResult, options, isTopEnd && isBottomEnd);
    }

    if(!inputFilter && peerId) {
      // * the last message is merged with its dialog, before the page: its hide is judged anew, after the keyboards older than it
      const {replyMarkup} = historyStorage;
      if(replyMarkup?._ === 'replyKeyboardHide' && messages.some((message) => message.mid === replyMarkup.mid)) {
        historyStorage.replyMarkup = undefined;
      }

      // * known before the keyboard is met: one for a single use is spent by a phone number shared with its button, too
      if(!historyStorage.replyMarkup) for(const message of messages as MyMessage[]) {
        if(message.pFlags?.out) this.updateMaxOutId(historyStorage, message.mid!);
      }

      // * from the oldest, as they came: a hide met before the keyboards older than it would not tell whose it takes off
      let replyMarkupChanged = false;
      for(let i = messages.length - 1; i >= 0; --i) {
        replyMarkupChanged = this.mergeReplyKeyboard(historyStorage, messages[i] as MyMessage) || replyMarkupChanged;
      }

      if(replyMarkupChanged) {
        this.rootScope.dispatchEvent('history_reply_markup', {peerId});
      }
    }

    if(!inputFilter && isBottomEnd) {
      const newMaxId = slice[0];

      if(historyStorage.maxId === wasMaxId) {
        const first = historyStorage.history.first;
        if(first !== slice) {
          // * a message still being sent in the slice is newer than the page: it stays at the page's newest end, as on a send into the loaded chat; an ephemeral media placeholder never becomes the last message (keepOutOfDialog), so it goes with the slice
          const messagesStorage = this.getHistoryMessagesStorage(peerId!);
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

          if(!options.previewOnly && peerId) {
            // when top_message is deleted but cached
            this.reloadConversation(peerId);
          }
        }
      }
    }

    // Even a page that stops short of the newest end can overlap and extend the slice that already reaches it.
    const first = historyStorage.history?.first;
    if(!inputFilter && first?.isEnd(SliceEnd.Bottom) && historyStorage.maxId !== undefined && first[0] > historyStorage.maxId) {
      historyStorage._maxId = first[0];

      if(!options.previewOnly && peerId) {
        this.reloadConversation(peerId);
      }
    }

    if(!inputFilter && !recursion) {
      const firstMessage = messages[0] as Message.message;
      const lastMessage = messages[messages.length - 1] as Message.message;

      const eraseUnfilledGroupedMessages = (bottom: boolean, messages: Message.message[]) => {
        const messagesSlice = (bottom ? messages : messages.slice().reverse()).slice(0, MESSAGES_ALBUM_MAX_SIZE);
        const groupedIds = messagesSlice.map((message) => message.grouped_id);
        const slice = messagesSlice[0]?.mid !== undefined && historyStorage.history.findSlice(messagesSlice[0].mid);
        if(
          groupedIds[0] &&
          groupedIds[0] !== groupedIds[MESSAGES_ALBUM_MAX_SIZE - 1] &&
          slice &&
          slice.index === (bottom ? 0 : slice.slice.length - 1) &&
          !slice.slice.isEnd(bottom ? SliceEnd.Bottom : SliceEnd.Top)
        ) {
          messagesSlice.forEach((message) => {
            if(message.grouped_id === groupedIds[0] && message.mid !== undefined) {
              historyStorage.history.delete(message.mid);
            }
          });
        }
      };

      const fillBottom = !isBottomEnd && !!firstMessage?.grouped_id;
      const fillTop = !isTopEnd && !!lastMessage?.grouped_id && lastMessage.grouped_id !== firstMessage?.grouped_id;

      // * the albums at the page's edges are left out (`leaveOutEdgeAlbums`) rather than loaded whole by second requests; when one holds the message asked for, or they are all of the page, both are loaded whole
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
          messages = history.map((mid) => this.getMessageByPeer(peerId!, mid))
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

    if(options.threadId) {
      if(isTopEnd && options.historyType === HistoryType.Thread) {
        // * the start goes under the page that reached it: the oldest slice can be the start alone, kept from when there were
        // * no comments, and the two would never join. An empty page reached it from its offset
        const reached = messages.length ? slice : offsetId && historyStorage.history.findSlice(offsetId)?.slice;
        const last = reached || historyStorage.history.last;
        const firstMessage = this.getMessageByPeer(peerId!, options.threadId/* last[last.length - 1] */) as Message.message;
        const message = this.getDiscussionRootMessage(firstMessage);
        if(!message) {
          return historyResult;
        }

        const threadServiceMid = this.generateThreadServiceStartMessage(message);
        const mids = this.getMidsByMessage(message);
        const addSlice = [
          threadServiceMid,
          ...mids.sort((a, b) => b - a)
        ];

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

    migration ??= peerId ? this.getMigration(peerId) : undefined;

    // * only a page that came short of the older side ran out of the supergroup's: one given more of the older ones
    // * than asked (nothing newer to give) holds none of its oldest, and has nothing to take from the group's
    if(migration?.prev && topLoaded < topWasMeantToLoad && !isTopEnd) {
      const toLoad = topWasMeantToLoad - topLoaded;
      let migrationJoinMid: number | undefined;
      if(inputFilter) {
        const supergroupSlice = messages.length ?
          slice :
          (offsetId ? historyStorage.history.findSlice(offsetId)?.slice : undefined);
        if(supergroupSlice) {
          for(let i = supergroupSlice.length - 1; i >= 0 && migrationJoinMid === undefined; --i) {
            if(!isLegacyMessageId(supergroupSlice[i])) migrationJoinMid = supergroupSlice[i];
          }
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
      if(!migratedResult) {
        return;
      }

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
        offsetId: this.appMessagesIdsManager.generateMessageId(1, peerId!.toChatId()),
        limit: toLoad,
        addOffset: -toLoad,
        migrationJoinMid: unjoinedMigrationMid
      });
      if(!migratedResult) {
        return;
      }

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

      if(isRequestingLegacy) {
        (historyResult as MessagesMessages.messagesMessagesSlice).offset_id_offset = pageOffsetIdOffset + migratedResultCount;
      }
    }

    if(!middleware()) {
      return;
    }

    if(migration && inputFilter && !recursion) {
      historyStorage.count = (historyResult as MessagesMessages.messagesMessagesSlice).count;
    }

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

  public checkSearchPostsFlood(query: string) {
    return this.apiManager.invokeApi('channels.checkSearchPostsFlood', {query});
  }

  public preloadChannelHistoryAround(peerId: PeerId, mid: number) {
    return this.getHistory({
      peerId,
      offsetId: mid,
      limit: BROADCAST_HISTORY_PAGE,
      backLimit: BROADCAST_HISTORY_PAGE,
      leaveOutEdgeAlbums: true
    });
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
      historyType = this.getHistoryType(peerId ?? NULL_PEER_ID, {threadId, monoforumPeerId: monoforumThreadId}),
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

    const offsetMessage = offsetId ? this.getMessageByPeer(offsetPeerId || peerId || NULL_PEER_ID, offsetId) : undefined;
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
        offset_rate: nextRate ?? 0,
        offset_peer: this.appPeersManager.getInputPeerById(offsetPeerId)
      };
      if(isPublicHashtag) {
        searchOptions.hashtag = (query || '').slice(1);
      } else {
        searchOptions.query = query;
        searchOptions.allow_paid_stars = allowStars;
      }

      method = 'channels.searchPosts';
      options = searchOptions;
    // the call log is the one peerless `messages.search`: `inputMessagesFilterPhoneCalls` over `inputPeerEmpty` (`messages.searchGlobal` has no such index)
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
        offset_rate: nextRate ?? 0,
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
        parent_peer: this.appPeersManager.getInputPeerById(peerId!),
        peer: this.appPeersManager.getInputPeerById(monoforumThreadId!)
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

      // mirror `pFlags.pinned` onto messages of a pinned-filter query: `onUpdatePinnedMessages` only fires for changes pushed this session
        if(inputFilter?._ === 'inputMessagesFilterPinned' && messages.length && peerId) {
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

        if('pts' in historyResult && peerId) {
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

            if(peerId) {
              this.appChatsManager.forbidChannel(peerId.toChatId());
            }
            break;
        }

        throw error;
      }
    });
  }

  private settleSingleMessageRequests(
    requests: Map<number, CancellablePromise<Message.message | Message.messageService | undefined>>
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
    requests: Map<number, CancellablePromise<Message.message | Message.messageService | undefined>>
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

  public reloadMessage(peerId: PeerId, mid: number, overwrite?: boolean): MaybePromise<MyMessage | undefined> {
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

  public reloadMessages(peerId: PeerId, mid: number[], overwrite?: boolean): MaybePromise<(MyMessage | undefined)[]> {
    return callbackifyAll(mid.map((mid) => {
      return this.reloadMessage(peerId, mid, overwrite);
    }), (messages) => messages);
  }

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

  /** Scheduled messages are numbered apart: one's id may be that of another message in the history */
  private getReplyingMessage(message: MyMessage) {
    return (message as Message.message).pFlags.is_scheduled ?
      this.getScheduledMessageByPeer(message.peerId!, message.mid!) :
      this.getMessageByPeerOrFromLogs(message.peerId!, message.mid!);
  }

  private clearMessageReplyTo(message: MyMessage) {
    let cleared = false;
    if(!message) return cleared;
    const found = this.getReplyingMessage(message);
    if(!found || (found.reply_to as MessageReplyHeader.messageReplyHeader).reply_to_msg_deleted) return cleared;
    this.modifyMessage(found, (message) => {
      (message.reply_to as MessageReplyHeader.messageReplyHeader).reply_to_msg_deleted = true;
    }, this.getHistoryOrScheduledStorage(found.peerId!, (found as Message.message).pFlags.is_scheduled), true);
    cleared = true;
    return cleared;
  }

  public fetchMessageReplyTo(message: MyMessage) {
    if(!message) return this.generateEmptyMessage(0);
    const found = this.getReplyingMessage(message);
    if(!found?.reply_to) return this.generateEmptyMessage(0);
    message = found;
    const peerId = message.peerId!;
    const replyTo = found.reply_to;
    if(replyTo._ === 'messageReplyStoryHeader') {
      const result = this.appStoriesManager.getStoryById(this.appPeersManager.getPeerId(replyTo.peer), replyTo.story_id);
      return callbackify(result, (story) => {
        return story;
      });
    }

    if(replyTo.pFlags.reply_to_ephemeral || replyTo.pFlags.reply_to_scheduled) {
      const originalMessage = message.reply_to_mid === undefined ? undefined : replyTo.pFlags.reply_to_scheduled ?
        this.getScheduledMessageByPeer(peerId, message.reply_to_mid) :
        this.getMessageByPeer(peerId, message.reply_to_mid);
      if(!originalMessage && this.clearMessageReplyTo(message)) {
        this.dispatchMessageEditEvent(
          message,
          this.getHistoryOrScheduledStorage(peerId, (message as Message.message).pFlags.is_scheduled).key
        );
      }

      return originalMessage;
    }

    if(message.reply_to_mid === undefined) {
      return this.generateEmptyMessage(0);
    }

    const replyToPeerId = this.getReplyToPeerId(replyTo, peerId);
    const replyToMid = message.reply_to_mid;
    const result = this.reloadMessage(replyToPeerId, replyToMid);
    return callbackify(result, (originalMessage) => {
      if(
        !originalMessage &&
        !this.isMessageIdUnavailableByChannelCutoff(replyToPeerId, replyToMid)
      ) { // ! break the infinite loop
        this.clearMessageReplyTo(message);
      }

      if(message._ === 'messageService' && result instanceof Promise) {
        this.rootScope.dispatchEvent('message_edit', {
          storageKey: `${peerId}_history`,
          peerId: peerId,
          mid: message.mid!,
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

  private getForumThreadId(peerId: PeerId, threadId?: number) {
    return threadId && (this.appPeersManager.isForum(peerId) || this.appPeersManager.isBotforum(peerId)) ?
      threadId :
      undefined;
  }

  // * at most once in 5 s per kind of file (as tdesktop SendProgressManager), then for sure: the other side shows it for 6 s, past setTyping's own wait
  private sendUploadAction(peerId: PeerId, threadId: number | undefined, action: SendMessageAction) {
    threadId = this.getForumThreadId(peerId, threadId);
    const key = this.getTypingKey(peerId, threadId) + '_' + action._;
    const now = Date.now();
    if(now - (this.uploadActionsSentAt.get(key) ?? -Infinity) < 5000) {
      return;
    }

    this.uploadActionsSentAt.set(key, now);
    this.setTyping(peerId, action, true, threadId).catch(noop);
  }

  // As in Android's ChatObject.getSendAsPeerId, an explicit sender takes precedence over anonymous admin rights.
  private isActivityUnneeded(peerId: PeerId) {
    if(peerId.isUser()) return isNonSupportBot(this.appPeersManager.getPeer(peerId) as User.user);
    const sendAs = (this.appProfileManager.getCachedFullChat(peerId.toChatId()) as ChatFull.channelFull | undefined)?.default_send_as;
    return this.appPeersManager.isBroadcast(peerId) ||
      (sendAs ? this.appPeersManager.getPeerId(sendAs) !== this.appPeersManager.peerId : this.isAnonymousSending(peerId));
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
      this.appPeersManager.isMonoforum(peerId) ||
      (!isDraftAction && action._ !== 'sendMessageStopDraftAction' && this.isActivityUnneeded(peerId))
    ) {
      return Promise.resolve(false);
    }

    let inputRichMessage: InputRichMessage.inputRichMessage | undefined;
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
    const peerId = message.peerId!;
    const mid = message.mid!;
    const mediaContext = this.getMessageReferenceContext(peerId, mid, isScheduled);
    if(media) {
      const c = media._ === 'messageMediaWebPage' && media.webpage._ === 'webPage' ? media.webpage : media;
      const smth = ('photo' in c && c.photo?._ === 'photo' ? c.photo : undefined) || ('document' in c && c.document?._ === 'document' ? c.document : undefined);

      if(smth) {
        this.releaseMediaResource(smth, mediaContext, true);
      }
      if('video_cover' in media && media.video_cover?._ === 'photo') {
        this.releaseMediaResource(media.video_cover, mediaContext, true);
      }
      if(!preserveMedia) {
        this.releaseTemporaryMediaCache(media);
      }

      if('webpage' in media && media.webpage) {
        const messageKey = this.appWebPagesManager.getMessageKeyForPendingWebPage(peerId, mid, isScheduled);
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
        this.getRichMessageReferenceContext(peerId, mid),
        preserveMedia
      );
    }

    this.invalidateRichMessage(peerId, mid);

    if((message as Message.message).summary_from_language) {
      this.appTranslationsManager.clearSummaries(peerId, mid);
    }
  }

  private handleDeletedMessages(
    peerId: PeerId,
    storage: MessagesStorage,
    messages: number[],
    markAsDeleted = true,
    preserveMedia = false
  ) {
    const history: DeletedMessageCounts & {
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

    // A deleted message that was never loaded may still have counted as unread if its ID is above the read cursor.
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

      const message = this.getMessageFromStorage(storage, mid);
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
      let threadCounts: DeletedMessageCounts | undefined;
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

      // * a message not sent yet is put here uncounted: only one the server has takes from the counts
      const isCounted = !isTempId(mid);
      if(shouldClearContexts && isCounted) {
        this.updateMessageRepliesIfNeeded(message, false);
      }

      const isUnread = !message.pFlags.out && !message.pFlags.is_outgoing && message.pFlags.unread;
      if(isUnread || isOwnScheduledMessage(message, this.appPeersManager.peerId)) {
        this.rootScope.dispatchEvent('notification_cancel', `msg_${this.getAccountNumber()}_${peerId}_${mid}`);
      }

      // * a comment read in its thread has no mark any more, but its group counts it until the group itself is read
      const isUnreadInGroup = isUnread || (
        !!threadCounts &&
        isCounted &&
        !message.pFlags.out &&
        this.appPeersManager.isMegagroup(peerId) &&
        !this.appPeersManager.isForum(peerId) &&
        !this.appPeersManager.isMonoforum(peerId) && // a thread's read is off its count already, with no cursor moved
        mid > (this.getDialogOnly(peerId)?.read_inbox_max_id ?? Infinity)
      );
      if(isUnreadInGroup) {
        ++history.unread;
      }

      if(isUnread && threadCounts) {
        ++threadCounts.unread;
      }

      // * a message read already may still have its mention unread
      if(!message.pFlags.out && !message.pFlags.is_outgoing && isMentionUnread(message)) {
        ++history.unreadMentions;
        if(threadCounts) ++threadCounts.unreadMentions;
        this.modifyCachedMentions({peerId, mid, add: false});
      }

      if(isCounted) {
        ++history.count;
        if(threadCounts) ++threadCounts.count;
      }
      history.msgs.add(mid/* , details */);

      const groupedId = (message as Message.message).grouped_id;
      if(groupedId) {
        const groupedStorage = this.groupedMessagesStorage[groupedId];
        if(groupedStorage) {
          this.deleteMessageFromStorage(groupedStorage, mid);

          if(!history.grouped) history.grouped = {};
          (history.grouped[groupedId] || (history.grouped[groupedId] = new Set())).add(mid);

          if(!groupedStorage.size) {
            delete history.grouped[groupedId];
            delete this.groupedMessagesStorage[groupedId];
          }
        }
      }

      if(shouldClearContexts) {
        this.updateMessageContextForDeletion(message, true);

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

          const monoforumThreadId = this.getMonoforumThreadId(peerId, message.saved_peer_id);
          if(monoforumThreadId) {
            this.modifyCachedMentions({peerId, monoforumThreadId, mid, isReaction: true, add: false});
          }
        }
      }

      this.deleteMessageFromStorage(storage, mid);

      // * messages refused together (an album, a forward) are paid for together: the request lasts while one of them does
      const repayRequestId = message?._ === 'message' ? message.repayRequest?.id : undefined;
      if(repayRequestId && !this.getRefusedTogether(repayRequestId).length) {
        this.cancelRepayRequest(repayRequestId);
      }
    }

    if(history.grouped) {
      for(const groupedId in history.grouped) {
        this.dispatchGroupedEdit(groupedId, storage, [...history.grouped[groupedId]]);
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
    // * a reaction brings the part alone again, while the whole that was asked for stays on the screen with its media
    const isWholeKept = newRichMessage?.pFlags.part && !oldMessage.rich_message?.pFlags.part &&
      getMessageTextVersion(oldMessage) === getMessageTextVersion(newMessage as Message.message);
    if(changed && !isWholeKept) {
      this.releaseRichMessage(
        oldMessage.rich_message,
        this.getRichMessageReferenceContext(oldMessage.peerId!, oldMessage.mid!),
        false,
        newRichMessage
      );
    }

    return changed;
  }

  /**
   * Unjoined channels don't push edits. An edit discovered in a response needs the same invalidation and
   * notification as a pushed edit.
   */
  public takeMessageEditedAnew(oldMessage: Message.message, newMessage: Message.message) {
    const richMessageChanged = this.releaseEditedMessageRichMedia(oldMessage, newMessage);
    const storage = this.getHistoryMessagesStorage(newMessage.peerId!);
    this.handleEditedMessage(oldMessage, newMessage, storage, richMessageChanged);
    this.dispatchMessageEditEvent(newMessage, storage.key);
  }

  private handleEditedMessage(
    oldMessage: Message,
    newMessage: Message,
    storage: MessagesStorage,
    richMessageChanged: boolean
  ) {
    if(oldMessage._ === 'message') {
      const peerId = oldMessage.peerId!;
      const mid = oldMessage.mid!;
      const oldWebPage = (oldMessage.media as MessageMedia.messageMediaWebPage)?.webpage as WebPage.webPage;
      const newWebPage = ((newMessage as Message.message).media as MessageMedia.messageMediaWebPage)?.webpage as WebPage.webPage;
      // the new version is saved by now and waits for the same page under the same key
      if(oldWebPage && oldWebPage.id !== newWebPage?.id) {
        const messageKey = this.appWebPagesManager.getMessageKeyForPendingWebPage(peerId, mid, !!oldMessage.pFlags.is_scheduled);
        this.appWebPagesManager.deleteWebPageFromPending(oldWebPage, messageKey);
      }

      const groupedId = oldMessage.grouped_id;
      if(groupedId) {
        this.dispatchGroupedEdit(groupedId, storage, []);
      }

      const isTranslated = this.appTranslationsManager.hasTriedToTranslateMessage(peerId, mid);
      const hasRichSource = !!oldMessage.rich_message ||
        !!(newMessage as Message.message).rich_message ||
        this.richMessages.has(`${peerId}_${mid}`);
      if(isTranslated && (
        oldMessage.message !== (newMessage as Message.message).message ||
        !deepEqual(oldMessage.entities, (newMessage as Message.message).entities) ||
        richMessageChanged ||
        hasRichSource
      )) {
        this.appTranslationsManager.resetMessageTranslations(peerId, mid);
      }

      if(oldMessage.summary_from_language) {
        this.appTranslationsManager.clearSummaries(peerId, mid);
      }

      this.invalidateRichMessage(peerId, mid);
    }
  }

  private dispatchGroupedEdit(groupedId: string, storage: MessagesStorage, deletedMids?: number[]) {
    const mids = this.getMidsByGroupedId(groupedId);
    // * those of an album being sent that have been confirmed are kept by their new ids
    const messages = mids.map((mid) => this.getMessageFromStorage(storage, mid) as Message.message).filter(Boolean);
    if(!messages.length) {
      return;
    }

    this.rootScope.dispatchEvent('grouped_edit', {
      peerId: messages[0].peerId!,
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
      dialog.peerId &&
      this.appPeersManager.isForum(dialog.peerId) &&
      !dialog.pFlags.view_forum_as_messages
    ) {
      const forumUnreadCount = this.dialogsStorage.getForumUnreadCount(dialog.peerId);
      if(forumUnreadCount instanceof Promise) {
        unreadCount = 0;
      } else {
        unreadCount = forumUnreadCount?.count ?? 0;
      }
    }

    return unreadCount || +!!(dialog as Dialog).pFlags?.unread_mark;
  }

  public isDialogUnread(dialog: AnyDialog | MonoforumDialog) {
    return !isSavedDialog(dialog) && !!this.getDialogUnreadCount(dialog);
  }

  public canForward(message: Message.message | Message.messageService | undefined) {
    return message?._ === 'message' &&
      !isAnchoredEphemeralMessage(message) &&
      !(message as Message.message).pFlags.noforwards &&
      !(message.media as MessageMedia.messageMediaPhoto)?.ttl_seconds &&
      !this.appPeersManager.noForwards(message.peerId!);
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

  /** A pin made or taken off while the updates were skipped (`channelDifferenceTooLong`) is known only from the full chat */
  public showChangedPinnedMessage(peerId: PeerId, mid: number) {
    this.appStateManager.getState().then((state) => {
      const hiddenMid = state.hiddenPinnedMessages[getPinnedMessagesKey(peerId)];
      if(hiddenMid && hiddenMid !== mid) {
        this.resetPinnedMessagesCache(peerId, [mid], true);
      }
    });
  }

  private resetPinnedMessagesCache(peerId: PeerId, mids: number[], pinned: boolean) {
    this.flushPinnedMessagesCache(peerId);
    // also drop the cached `inputMessagesFilterPinned` search storages of the peer, or the plate shows a now-unpinned message
    const peerSearches = this.searchesStorage[peerId];
    if(peerSearches) {
      for(const threadKey in peerSearches) {
        delete peerSearches[threadKey]?.inputMessagesFilterPinned;
      }
    }
    this.appStateManager.getState().then((state) => {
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
    const toDispatch: BroadcastEvents['messages_views'] = [];

    const map = this.getMessagesFromMap(batch);
    for(const [message] of map) {
      toDispatch.push({
        peerId: message.peerId!,
        mid: message.mid!,
        views: message.views!,
        forwards: message.forwards
      });
    }

    return toDispatch;
  };

  private batchUpdateReactions = (batch: Map<string, MessageReactions | undefined>) => {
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
  private readMetricsFlushTimeout: number | undefined;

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
          promise?.resolve(factCheck);
          midsMap.delete(mid);
        });
      } catch(err) {
        mids.forEach((mid) => {
          const promise = midsMap.get(mid);
          promise?.reject(err);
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
    if(!message || !canMessageHaveFactCheck(message)) {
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
    }).then((result) => {
      // * the ad reported or hidden is not shown again from the cache
      if(result._ !== 'channels.sponsoredMessageReportResultChooseOption') {
        this.apiManager.clearCache('messages.getSponsoredMessages', () => true);
      }

      return result;
    });
  }

  public async getSponsoredMessage(peerId: PeerId): Promise<MessagesSponsoredMessages> {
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

      const sponsoredMessage = sponsoredMessages.messages.shift();
      if(sponsoredMessage) {
        sponsoredMessages.messages.push(sponsoredMessage);
      }

      return this.saveSponsoredMessages(sponsoredMessages);
    });
  }

  public saveSponsoredMessages(sponsoredMessages: MessagesSponsoredMessages) {
    if(sponsoredMessages._ !== 'messages.sponsoredMessages') {
      return sponsoredMessages;
    }

    this.appPeersManager.saveApiPeers(sponsoredMessages);
    sponsoredMessages.messages.forEach((sponsoredMessage) => {
      if(sponsoredMessage.photo) {
        sponsoredMessage.photo = this.appPhotosManager.savePhoto(sponsoredMessage.photo);
      }

      if(sponsoredMessage.media) {
        this.saveMessageMedia(sponsoredMessage, 'media', undefined);
      }
    });

    return sponsoredMessages;
  }

  private isSponsoredHidden() {
    if(!this.rootScope.premium) {
      return false;
    }

    const userFull = this.appProfileManager.getCachedFullUser(this.rootScope.myId.toUserId());
    return !!userFull && !userFull.pFlags.sponsored_enabled;
  }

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

  public clickSponsoredMessage(randomId: SponsoredMessage['random_id'], media?: boolean) {
    return this.apiManager.invokeApiSingle('messages.clickSponsoredMessage', {
      random_id: randomId,
      media: media || undefined
    });
  }

  public sendQueuedPaidMessages(peerId: PeerId) {
    this.paidMessagesQueue.sendFor(peerId);
  }

  public cancelQueuedPaidMessages(peerId: PeerId) {
    this.paidMessagesQueue.cancelFor(peerId);
  }

  private getHistoryOrScheduledStorage(peerId: PeerId, scheduled?: boolean) {
    return scheduled ?
      this.getScheduledMessagesStorage(peerId) :
      this.getHistoryMessagesStorage(peerId);
  }

  private applyRichMessageChecklistUpdate(state: RichMessageChecklistEdit, richMessage: RichMessage.richMessage) {
    const storage = this.getHistoryOrScheduledStorage(state.peerId, state.scheduled);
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

    const storage = this.getHistoryOrScheduledStorage(state.peerId, state.scheduled);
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

    // the first edit completed while another checkbox was toggled: keep the newer local page, then send the accumulated follow-up edit (this payload is the rollback base if it fails)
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
    const storage = this.getHistoryOrScheduledStorage(params.peerId, scheduled);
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

  public confirmRepayRequest(requestId: number, confirmedPaymentResult: ConfirmedPaymentResult | undefined) {
    return this.repayRequestHandler.confirmRepayRequest(requestId, confirmedPaymentResult);
  }

  private getRefusedTogether(repayRequestId: number) {
    return Object.values(this.pendingByRandomId).filter(({storage, tempId}) => {
      const message = this.getMessageFromStorage(storage, tempId);
      return message?._ === 'message' && message.repayRequest?.id === repayRequestId;
    });
  }

  /** Messages cleared with the history are gone from the screen, though they still wait here */
  private cancelRepayRequestsOfPeer(peerId: PeerId) {
    Object.values(this.pendingByRandomId).forEach((pending) => {
      const message = pending.peerId === peerId ? this.getMessageFromStorage(pending.storage, pending.tempId) : undefined;
      if(message?._ === 'message' && message.repayRequest) this.cancelRepayRequest(message.repayRequest.id);
    });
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
    const storage = this.getHistoryMessagesStorage(params.peerId);
    const message = this.getMessageFromStorage(storage, params.mid) as Message.message;
    if(!message || this.isEphemeralMessage(message) || isLocalMessage(message)) {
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
    const storage = this.getHistoryMessagesStorage(params.peerId);
    const message = this.getMessageFromStorage(storage, params.mid) as Message.message;
    if(!message || this.isEphemeralMessage(message)) {
      return;
    }

    // * nothing is shown before the answer, as in tdesktop: the popup waits for it, and refused tasks are nowhere to be seen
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
    });
  }

  public handleStreamedMessageTypingUpdate(
    update: Update.updateUserTyping | Update.updateChatUserTyping | Update.updateChannelUserTyping,
    fromDifference = false
  ) {
    const {action} = update;
    const scope = this.getStreamedMessageDraftScope(update);

    if(action._ === 'sendMessageCancelAction') {
      // this action cancels the ordinary typing indicator; it has no random id, so it cannot identify a streamed draft
      return false;
    }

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
      // matching the content too is stricter than desktop (clearByRandomId): a difference can replay a revision older than the one applied live, and killing the draft over that would tear the bubble down mid-stream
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

    const peerId = message.peerId!;
    const isForum = peerId.isAnyChat() && this.appChatsManager.isForum(peerId.toChatId());
    const isBotforum = this.appPeersManager.isBotforum(peerId);
    const isForumTopicReply = message.reply_to?._ === 'messageReplyHeader' &&
      !!message.reply_to.pFlags.forum_topic;
    // outside forums a regular reply is not a streamed-draft scope (updateChatUserTyping carries no top_msg_id); trust the message's forum_topic bit too, since the cached channel flag may be stale
    const threadId = isForum || isBotforum || isForumTopicReply ? getMessageThreadId(message, {
      isForum: isForum || isForumTopicReply,
      isBotforum
    }) : 0;
    // desktop resolves a message against two scopes: the topic root, then the plain reply target (typing updates may carry a top_msg_id the final message only reports as reply_to_msg_id)
    const replyTo = message.reply_to?._ === 'messageReplyHeader' ? message.reply_to : undefined;
    const secondaryThreadId = replyTo &&
      !replyTo.reply_to_peer_id &&
      !replyTo.pFlags.reply_to_scheduled &&
      !replyTo.pFlags.reply_to_ephemeral ?
      replyTo.reply_to_msg_id :
      undefined;
    const content: StreamedMessageDraftContent = message.rich_message ? {
      kind: 'rich',
      richMessage: message.rich_message
    } : {
      kind: 'text',
      text: {
        _: 'textWithEntities',
        text: message.message || '',
        entities: message.entities || []
      }
    };
    const kind = content.kind;
    const authorId = message.fromId || peerId;
    const matchText = getStreamedMessageContentMatchText(content);
    const scopes = [threadId || 0];
    if(secondaryThreadId && !scopes.includes(secondaryThreadId)) {
      scopes.push(secondaryThreadId);
    }

    // In a private chat with the bot each message of its answers the user, so its final text may
    // rewrite the draft entirely (Android adopts the newest draft there); not in a group.
    const canRewrite = this.appPeersManager.isBot(peerId);
    // every scope is asked for a draft the final continues before any falls back to its newest draft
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
    this.streamedMessageDraftTtl = seconds !== undefined && Number.isFinite(seconds) && seconds > 0 ?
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

  private getReplyToPeerId(replyTo: MessageReplyHeader.messageReplyHeader, peerId: PeerId) {
    return replyTo.reply_to_peer_id ? this.appPeersManager.getPeerId(replyTo.reply_to_peer_id) : peerId;
  }

  public saveLogsMessage(peerId: PeerId, message: MyMessage) {
    this.saveMessageApart(message, this.getLogsMessagesStorage(peerId));
    return message;
  }

  /** A copy shown outside the history (the admin log's, a channel hint's preview) is of no album (tdesktop drops grouped_id too): the album kept by its id would take the copy for the message */
  private saveMessageApart(message: Message | MyMessage, storage: MessagesStorage) {
    delete (message as Message.message)?.grouped_id;
    this.saveMessages([message], {storage});
  }
}

class Batcher<Key, Id, Result> {
  private batchMap: Map<Key, Map<Id, CancellablePromise<Result>>>;
  private delay: number;
  private debounce: boolean;
  private timeoutId: number | undefined;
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
