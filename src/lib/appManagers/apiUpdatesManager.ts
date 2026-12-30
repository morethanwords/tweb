/*
 * Originally from:
 * https://github.com/zhukov/webogram
 * Copyright (C) 2014 Igor Zhukov <igor.beatle@gmail.com>
 * https://github.com/zhukov/webogram/blob/master/LICENSE
 */

import partition from '@helpers/array/partition';
import {ConstructorDeclMap, Dialog, ForumTopic, Message, MessageFwdHeader, Peer, StarsAmount, Update, Updates, UpdatesChannelDifference, UpdatesDifference} from '@layer';
import {LogTypes} from '@lib/logger';
import assumeType from '@helpers/assumeType';
import App from '@config/app';
import indexOfAndSplice from '@helpers/array/indexOfAndSplice';
import filterUnique from '@helpers/array/filterUnique';
import {AppManager} from '@appManagers/manager';
import parseMarkdown from '@lib/richTextProcessor/parseMarkdown';
import ctx from '@environment/ctx';
import EventListenerBase from '@helpers/eventListenerBase';
import applyMixins from '@helpers/applyMixins';
import tsNow from '@helpers/tsNow';
import formatStarsAmount from '@appManagers/utils/payments/formatStarsAmount';
import debounce from '@helpers/schedulers/debounce';
import copy from '@helpers/object/copy';
import noop from '@helpers/noop';
import deferredPromise from '@helpers/cancellablePromise';
import pause from '@helpers/schedulers/pause';
import {getFloodWaitTime} from '@appManagers/utils/getFloodWaitTime';
import getServerMessageId from '@appManagers/utils/messageId/getServerMessageId';
import type {FulfilledReservedStars} from '@lib/rootScope';

type UpdatesState = {
  pendingPtsUpdates: (Update & {pts: number, pts_count?: number})[],
  pendingSeqUpdates?: {[seq: number]: {seq: number, date?: number, updates: any[]}},
  syncPending: {
    seqAwaiting?: number,
    ptsAwaiting?: boolean,
    timeout: number
  } | null,
  syncLoading: Promise<void> | null,
  initialSync?: boolean,
  syncProgressTime?: number,
  /** came while a difference was on its way, which may have been made before them */
  postponedUpdates?: Update[],

  seq?: number,
  pts?: number,
  date?: number,
  lastDifferenceTime?: number
};

type StreamedMessageDraftTypingUpdate =
  Update.updateUserTyping |
  Update.updateChatUserTyping |
  Update.updateChannelUserTyping;

type StreamedMessageDraftDifferenceState = {
  updates: StreamedMessageDraftTypingUpdate[],
  reconciled: boolean
};

const SYNC_DELAY = 6;
/** Have no pts of their own, and what waits for them waits for good: a call, its messages, a message just scheduled, an own vote */
const APPLIED_DURING_SYNC: Set<Update['_']> = new Set([
  'updateMessageID',
  'updatePhoneCall',
  'updatePhoneCallSignalingData',
  'updateGroupCallMessage',
  'updateGroupCallEncryptedMessage',
  'updateDeleteGroupCallMessages',
  'updateNewScheduledMessage',
  'updateDeleteScheduledMessages',
  'updateMessagePoll'
]);

/** Spent by silence, not by total time: a long catch-up that keeps delivering pages extends the wait, a request hanging on a dead connection runs it out */
const SYNC_MAX_SILENCE = 10e3;

const SYNC_RETRY_MIN = 1;
const SYNC_RETRY_MAX = 64;

/** The same request would be refused, or answered with what this client cannot read, on every try */
const isDifferenceUnusable = ({type}: ApiError) => type === 'NETWORK_RESULT_UNREADABLE' || type === 'PERSISTENT_TIMESTAMP_INVALID';

class ApiUpdatesManager {
  public updatesState: UpdatesState = {
    pendingPtsUpdates: [],
    pendingSeqUpdates: {},
    syncPending: null,
    syncLoading: null
  };

  private channelStates: {[channelId: ChatId]: UpdatesState} = {};
  private attached = false;
  private changelogReady = false;
  private changelogVersions: Set<string> = new Set();
  private initialSynced = deferredPromise<void>();
  private syncRetryDelay = SYNC_RETRY_MIN;
  private differenceRetry: number | undefined;

  private subscriptions: {[channelId: ChatId]: {tabIds: number[], interval?: number}} = {};

  private fulfilledReservedStars: FulfilledReservedStars = {};

  constructor() {
    this._constructor(false);
    this.name = 'UPDATES';
    this.logTypes = LogTypes.Error | LogTypes.Warn | LogTypes.Log;
  }

  private setProxy() {
    const self = this;
    this.updatesState = new Proxy(this.updatesState, {
      set: function(target: ApiUpdatesManager['updatesState'], key: keyof ApiUpdatesManager['updatesState'], value: ApiUpdatesManager['updatesState'][typeof key]) {
        // @ts-ignore
        target[key] = value;
        self.saveUpdatesState();
        return true;
      }
    });
  }

  public saveUpdatesState() {
    const us = this.updatesState;
    this.appStateManager.pushToState('updates', {
      seq: us.seq,
      pts: us.pts,
      date: us.date
    });
  }

  private popPendingSeqUpdate() {
    const state = this.updatesState;
    if(state.seq === undefined || !state.pendingSeqUpdates) {
      return false;
    }

    const nextSeq = state.seq + 1;
    const pendingUpdatesData = state.pendingSeqUpdates[nextSeq];
    if(!pendingUpdatesData) {
      return false;
    }

    const updates = pendingUpdatesData.updates;
    for(let i = 0, length = updates.length; i < length; ++i) {
      this.saveUpdate(updates[i]);
    }

    state.seq = pendingUpdatesData.seq;
    if(pendingUpdatesData.date && state.date !== undefined && state.date < pendingUpdatesData.date) {
      state.date = pendingUpdatesData.date;
    }
    if(state.pendingSeqUpdates) {
      delete state.pendingSeqUpdates[nextSeq];
    }

    if(!this.popPendingSeqUpdate() &&
      state.syncPending?.seqAwaiting &&
      state.seq >= state.syncPending.seqAwaiting) {
      if(!state.syncPending.ptsAwaiting) {
        this.clearStatePendingSync(state);
      } else {
        delete state.syncPending.seqAwaiting;
      }
    }

    return true;
  }

  private popPendingPtsUpdate(channelId?: ChatId) {
    const curState = channelId ? this.getChannelState(channelId) : this.updatesState;
    if(!curState.pendingPtsUpdates.length || curState.pts === undefined) {
      return false;
    }

    // one the state has passed meanwhile (a local update taken while a difference ran, or one a counted update of several
    // steps went past) goes as one coming now would (processUpdate; tdesktop's PtsWaiter::updated): a counted one has
    // nothing left to fill (taken as a step still to make, it took the state back to its own pts), one of no count (a read
    // marker) is applied with no step of its own
    const statePts = curState.pts;
    const passed: typeof curState.pendingPtsUpdates = [];
    curState.pendingPtsUpdates = curState.pendingPtsUpdates.filter((update) => {
      if(update.pts > statePts) {
        return true;
      }

      if(!update.pts_count) {
        passed.push(update);
      }

      return false;
    });
    passed.sort((a, b) => a.pts - b.pts).forEach((update) => this.saveUpdate(update));
    if(!curState.pendingPtsUpdates.length) {
      this.releasePtsAwaiting(curState);
      return !!passed.length;
    }

    curState.pendingPtsUpdates.sort((a, b) => {
      // The read's still_unread_count already includes new posts at the same pts.
      return a.pts - b.pts || Number(a._ === 'updateReadChannelInbox') - Number(b._ === 'updateReadChannelInbox');
    });

    let curPts = curState.pts;
    let goodPts = 0;
    let goodIndex = 0;
    let countedPts: number | undefined;
    let countedCounts: Set<number> | undefined;
    for(let i = 0, length = curState.pendingPtsUpdates.length; i < length; ++i) {
      const update = curState.pendingPtsUpdates[i];
      if(update.pts !== countedPts || !countedCounts) {
        countedPts = update.pts;
        countedCounts = new Set();
      }

      // a step already counted (its pts and count) come again (sent twice, or as a short and a full update) is counted
      // once, or it stood in for an update before it, which then never came. Applied all the same
      if(update.pts_count && !countedCounts.has(update.pts_count)) {
        curPts += update.pts_count;
        countedCounts.add(update.pts_count);
      }

      if(curPts >= update.pts) {
        goodPts = update.pts;
        goodIndex = i;
      }
    }

    if(!goodPts) {
      return false;
    }

    this.log('pop pending pts updates', goodPts, curState.pendingPtsUpdates.slice(0, goodIndex + 1));

    curState.pts = goodPts;
    for(let i = 0; i <= goodIndex; ++i) {
      const update = curState.pendingPtsUpdates[i];

      // @ts-ignore
      this.saveUpdate(update);
    }
    curState.pendingPtsUpdates.splice(0, goodIndex + 1);
    this.releasePtsAwaiting(curState);

    return true;
  }

  private releasePtsAwaiting(state: UpdatesState) {
    if(!state.pendingPtsUpdates.length && state.syncPending) {
      if(!state.syncPending.seqAwaiting) {
        this.clearStatePendingSync(state);
      } else {
        delete state.syncPending.ptsAwaiting;
      }
    }
  }

  public forceGetDifference() {
    if(!this.updatesState.syncLoading) {
      this.getDifference();
    }
  }

  public processLocalUpdate(update: Update) {
    this.processUpdateMessage({
      _: 'updateShort',
      update
    } as Updates, {
      local: true,
      ignoreSyncLoading: true
    });
  }

  public processUpdateMessage = (updateMessage: any, options: Partial<{
    override: boolean,
    ignoreSyncLoading: boolean,
    local: boolean
  }> = {}) => {
    const log = this.log.bindPrefix('processUpdateMessage');
    const processOpts = {
      date: updateMessage.date,
      seq: updateMessage.seq,
      seqStart: updateMessage.seq_start,
      ignoreSyncLoading: options.ignoreSyncLoading,
      local: options.local
    };

    log('processUpdateMessage', updateMessage, options);

    switch(updateMessage._) {
      case 'updatesTooLong':
      case 'new_session_created':
        this.forceGetDifference();
        break;

      case 'updateShort':
        this.processUpdate(updateMessage.update, processOpts);
        break;

      case 'updateShortMessage':
      case 'updateShortChatMessage': {
        assumeType<Updates.updateShortChatMessage | Updates.updateShortMessage>(updateMessage);
        log('updateShortMessage | updateShortChatMessage', {...updateMessage});
        const isOut = updateMessage.pFlags.out;
        const fromId = (updateMessage as Updates.updateShortChatMessage).from_id || (isOut ? this.appPeersManager.peerId : (updateMessage as Updates.updateShortMessage).user_id);
        const toId = (updateMessage as Updates.updateShortChatMessage).chat_id ?
          (updateMessage as Updates.updateShortChatMessage).chat_id.toPeerId(true) :
          ((updateMessage as Updates.updateShortMessage).user_id.toPeerId(false) || this.appPeersManager.peerId);

        this.processUpdate({
          _: 'updateNewMessage',
          message: {
            _: 'message',
            pFlags: updateMessage.pFlags,
            id: updateMessage.id,
            from_id: this.appPeersManager.getOutputPeer(fromId.toPeerId()),
            peer_id: this.appPeersManager.getOutputPeer(toId),
            date: updateMessage.date,
            message: updateMessage.message,
            fwd_from: updateMessage.fwd_from,
            via_bot_id: updateMessage.via_bot_id,
            reply_to: updateMessage.reply_to,
            entities: updateMessage.entities,
            ttl_period: updateMessage.ttl_period
          },
          pts: updateMessage.pts,
          pts_count: updateMessage.pts_count
        }, processOpts);
        break;
      }

      case 'updatesCombined':
      case 'updates':
        this.appUsersManager.saveApiUsers(updateMessage.users, options.override);
        this.appChatsManager.saveApiChatsOfUpdates(updateMessage.chats, options.override, updateMessage.date);

        updateMessage.updates.forEach((update: Update) => {
          this.processUpdate(update, processOpts);
        });
        break;

      default:
        log.warn('unknown update message', updateMessage);
    }
  };

  /** @param reservationId the stars held back for the payment in the tab that confirmed it: only that tab lets them go */
  public processPaidMessageUpdate(options: {paidStars?: number, reservationId?: string}) {
    this.settlePaidStars(options.paidStars ?? 0, options.reservationId, options.paidStars ?? 0);
  }

  public releaseReservedStars(reservationId: string, stars: number) {
    this.settlePaidStars(0, reservationId, stars);
  }

  private settlePaidStars(spentStars: number, reservationId: string | undefined, reservedStars: number) {
    if(!spentStars && !(reservationId && reservedStars)) {
      return;
    }

    const starsStatus = this.appPaymentsManager.getCachedStarsStatus();
    if(starsStatus) {
      const currentBalance = formatStarsAmount(starsStatus.balance);
      const newBalance = currentBalance - spentStars;

      this.appPaymentsManager.updateLocalStarsBalance(
        formatStarsAmount(newBalance),
        reservationId ? {[reservationId]: reservedStars} : undefined
      );
    } else if(reservationId) {
      this.addFulfilledReservedStars({[reservationId]: reservedStars});
    }

    this.debouncedUpdateStarsBalance();
  }

  private addFulfilledReservedStars(fulfilledReservedStars: FulfilledReservedStars) {
    for(const reservationId in fulfilledReservedStars) {
      this.fulfilledReservedStars[reservationId] = (this.fulfilledReservedStars[reservationId] || 0) + fulfilledReservedStars[reservationId];
    }
  }

  private debouncedUpdateStarsBalance = debounce(() => {
    // Snapshot reservations before requesting the balance. The response already accounts for these payments.
    const fulfilledReservedStars = this.fulfilledReservedStars;
    this.fulfilledReservedStars = {};

    const promise = this.appPaymentsManager.getStarsStatus(true);

    if(promise instanceof Promise) promise.then((newStarsStatus) => {
      this.appPaymentsManager.updateLocalStarsBalance(
        newStarsStatus.balance as StarsAmount.starsAmount,
        Object.keys(fulfilledReservedStars).length ? fulfilledReservedStars : undefined
      );
    }, () => {
      this.addFulfilledReservedStars(fulfilledReservedStars);
    });
  }, 1_000, false, true);

  private getDifference(
    first = false,
    streamedDraftState?: StreamedMessageDraftDifferenceState
  ): Promise<void> {
    const ownsStreamedDraftState = !streamedDraftState;
    streamedDraftState ??= {updates: [], reconciled: false};
    const log = this.log.bindPrefix('getDifference');
    log('get', first);

    const updatesState = this.updatesState;
    const wasSyncing = updatesState.syncLoading;
    if(!wasSyncing) {
      updatesState.pendingSeqUpdates = {};
      updatesState.pendingPtsUpdates = [];
    }

    this.clearStatePendingSync(updatesState);

    const promise = this.apiManager.invokeApi('updates.getDifference', {
      pts: updatesState.pts ?? 0,
      pts_total_limit: first ? 1200 : undefined,
      date: updatesState.date ?? 0,
      qts: -1
    }, {
      timeout: 0x7fffffff
    }).catch((err: ApiError): Promise<UpdatesDifference.updatesDifferenceTooLong> => {
      // a difference this client cannot read is the same one on every try, and the updates after it wait
      // for it for good: go on from where the server is now, as from a difference too long
      // (tdlib does the same for a pts the server says is not its own)
      if(!isDifferenceUnusable(err)) throw err;
      log.error('unusable difference, skipping to the current state', err.type);
      return this.apiManager.invokeApi('updates.getState', {}, {noErrorBox: true})
      .then((state) => ({_: 'updates.differenceTooLong', pts: state.pts}));
    }).then((differenceResult) => {
      log('result', differenceResult);
      updatesState.syncProgressTime = Date.now();

      if(differenceResult._ === 'updates.differenceEmpty') {
        log('apply empty diff', differenceResult.seq);
        updatesState.date = differenceResult.date;
        updatesState.seq = differenceResult.seq;
        this.reconcileStreamedMessageDraftState(streamedDraftState);
        return;
      }

      if(first) {
        this.rootScope.dispatchEvent('state_synchronizing');
      }

      if(differenceResult._ !== 'updates.differenceTooLong') {
        this.appUsersManager.saveApiUsers(differenceResult.users);
        this.appChatsManager.saveApiChatsOfUpdates(differenceResult.chats);

        // * a read's `still_unread_count` already includes the new messages: they go before it, after the ids of the sent ones
        const [messageIds, otherUpdates] = partition(differenceResult.other_updates, (update) => update._ === 'updateMessageID');
        messageIds.forEach((update) => this.saveUpdate(update, {fromDifference: true}));

        log('applying', differenceResult.new_messages.length, 'new messages');
        differenceResult.new_messages.forEach((apiMessage) => {
          this.saveUpdate({
            _: 'updateNewMessage',
            message: apiMessage,
            pts: updatesState.pts ?? 0,
            pts_count: 0
          });
        });

        log('applying', otherUpdates.length, 'other updates');
        otherUpdates.forEach((update) => {
          if(this.isStreamedMessageDraftTypingUpdate(update)) {
            streamedDraftState.updates.push(update);
            return;
          }

          switch(update._) {
            case 'updateChannelTooLong':
            case 'updateNewChannelMessage':
            case 'updateEditChannelMessage':
              this.processUpdate(update);
              return;
          }

          this.saveUpdate(update, {fromDifference: true});
        });
        this.dialogsStorage.applyResponseTopics(differenceResult.topics, differenceResult.new_messages);
        const nextState = differenceResult._ === 'updates.difference' ? differenceResult.state : differenceResult.intermediate_state;
        updatesState.seq = nextState.seq;
        updatesState.pts = nextState.pts;
        updatesState.date = nextState.date;
      } else {
        updatesState.pts = differenceResult.pts;
        updatesState.date = this.timeManager.getServerTime();
        delete updatesState.seq;

        this.channelStates = {};

        log.warn('result type', differenceResult._);
        this.onDifferenceTooLong();
      }

      log('apply diff', updatesState.seq, updatesState.pts);

      if(differenceResult._ === 'updates.differenceSlice') {
        const reads = differenceResult.other_updates.filter((update) => update._ === 'updateReadHistoryInbox');
        return this.getDifference(false, streamedDraftState).then(() => this.reloadUnreadAfterReads(reads));
      } else {
        this.reconcileStreamedMessageDraftState(streamedDraftState);
        log('finish');
      }
    });

    const guardedPromise = this.guardStreamedMessageDraftDifference(
      promise,
      streamedDraftState,
      ownsStreamedDraftState
    );

    if(!wasSyncing) {
      this.setDifferencePromise(updatesState, guardedPromise);
      guardedPromise.catch((error: ApiError) => this.retryDifference(error, first));
    }

    return guardedPromise;
  }

  /** The count of a read may or may not include messages of the parts after it (tdlib never takes it): the server is asked once all the parts are in */
  private reloadUnreadAfterReads(reads: Update.updateReadHistoryInbox[]) {
    reads.forEach(({peer, top_msg_id}) => {
      const peerId = this.appPeersManager.getPeerId(peer);
      const dialog = this.dialogsStorage.getAnyDialog(peerId, top_msg_id) as Dialog.dialog | ForumTopic.forumTopic | undefined;
      if(dialog && dialog.read_inbox_max_id < dialog.top_message) {
        this.appMessagesManager.reloadConversationOrTopic(peerId, top_msg_id);
      }
    });
  }

  private clearStatePendingSync(state: UpdatesState) {
    if(state.syncPending) {
      clearTimeout(state.syncPending.timeout);
      state.syncPending = null;
    }
  }

  private getChannelDifference(
    channelId: ChatId,
    streamedDraftState?: StreamedMessageDraftDifferenceState
  ): Promise<void> {
    const ownsStreamedDraftState = !streamedDraftState;
    streamedDraftState ??= {updates: [], reconciled: false};
    const channelState = this.getChannelState(channelId);
    const wasSyncing = channelState.syncLoading;
    // no difference brings a read again
    const reads = channelState.pendingPtsUpdates.filter((update) => update._ === 'updateReadChannelInbox');
    if(!wasSyncing) {
      // The account's first difference can finish before the channel differences it starts.
      channelState.initialSync = this.isInitialSync();
      channelState.pendingPtsUpdates = [];
    }

    const log = this.log.bindPrefix('getChannelDifference-' + channelId);

    this.clearStatePendingSync(channelState);

    // * the difference is all in: a hint at a post it did not bring goes (tdesktop's channelDifferenceDone)
    const clearTopMessageHint = () => {
      const dialog = this.appMessagesManager.getDialogOnly(channelId.toPeerId(true));
      if(dialog?.topMessageHint) {
        this.appMessagesManager.clearChannelTopMessageHint(dialog, true);
      }
    };

    log('get', channelState.pts);
    const promise = this.apiManager.invokeApi('updates.getChannelDifference', {
      channel: this.appChatsManager.getChannelInput(channelId),
      filter: {_: 'channelMessagesFilterEmpty'},
      pts: channelState.pts ?? 0,
      limit: 1000
    }, {timeout: 0x7fffffff}).catch((err: ApiError): Pick<UpdatesChannelDifference.updatesChannelDifferenceTooLong, '_'> => {
      if(!isDifferenceUnusable(err)) throw err;
      log.error('unusable channel difference, reloading the channel', err.type);
      return {_: 'updates.channelDifferenceTooLong'};
    }).then((differenceResult) => {
      log('diff result', differenceResult)
      channelState.pts = 'pts' in differenceResult ? differenceResult.pts : undefined;
      channelState.lastDifferenceTime = channelState.syncProgressTime = Date.now();

      if(differenceResult._ === 'updates.channelDifferenceEmpty') {
        log('apply channel empty diff', differenceResult);
        this.reconcileStreamedMessageDraftState(streamedDraftState);
        if(differenceResult.pFlags.final) {
          clearTopMessageHint();
        }

        return;
      }

      if(differenceResult._ === 'updates.channelDifferenceTooLong') {
        log('channel diff too long', differenceResult);
        this.reconcileStreamedMessageDraftState(streamedDraftState);
        delete this.channelStates[channelId];

        if('messages' in differenceResult) {
          this.dialogsStorage.applyResponseTopics(differenceResult.topics, differenceResult.messages, channelId);
        }

        this.saveUpdate({_: 'updateChannelReload', channel_id: channelId});
        return;
      }

      this.appUsersManager.saveApiUsers(differenceResult.users);
      this.appChatsManager.saveApiChatsOfUpdates(differenceResult.chats);

      // * in the order of the account's difference: what is said of a new message needs it to be there
      const [messageIds, otherUpdates] = partition(differenceResult.other_updates, (update) => update._ === 'updateMessageID');
      messageIds.forEach((update) => this.saveUpdate(update, {fromDifference: true}));

      log('applying', differenceResult.new_messages.length, 'channel new messages');
      differenceResult.new_messages.forEach((apiMessage) => {
        this.saveUpdate({
          _: 'updateNewChannelMessage',
          message: apiMessage,
          pts: channelState.pts ?? differenceResult.pts,
          pts_count: 0
        });
      });

      log('applying', otherUpdates.length, 'channel other updates');
      otherUpdates.forEach((update) => {
        if(this.isStreamedMessageDraftTypingUpdate(update)) {
          streamedDraftState.updates.push(update);
          return;
        }

        this.saveUpdate(update, {fromDifference: true});
      });
      this.dialogsStorage.applyResponseTopics(differenceResult.topics, differenceResult.new_messages, channelId);
      log('apply channel diff', channelState.pts);

      if(differenceResult._ === 'updates.channelDifference' &&
        !differenceResult.pFlags.final) {
        return this.getChannelDifference(channelId, streamedDraftState);
      } else {
        this.reconcileStreamedMessageDraftState(streamedDraftState);
        clearTopMessageHint();
        log('finished channel get diff');
      }
    });

    const guardedPromise = this.guardStreamedMessageDraftDifference(
      promise,
      streamedDraftState,
      ownsStreamedDraftState
    );

    if(!wasSyncing) {
      this.setDifferencePromise(channelState, guardedPromise.then(() => {
        // not before the messages it reads: their mentions would not be counted (tdlib's pending_read_channel_inbox_pts)
        // * and not through `processUpdate`: an answer still behind the read's pts would be asked for again without end
        if(this.channelStates[channelId] === channelState) {
          reads.forEach((update) => this.saveUpdate(update));
        }
      }), channelId);
    }

    return guardedPromise;
  }

  private onDifferenceTooLong() {
    for(const i in this) {
      const value = this[i];
      if(value instanceof AppManager) {
        value.clear?.();
      }
    }

    this.rootScope.dispatchEvent('state_cleared');
  }

  private setDifferencePromise(state: UpdatesState, promise: Promise<void>, channelId?: ChatId) {
    state.syncLoading = promise;
    state.syncProgressTime = Date.now();
    !channelId && this.rootScope.dispatchEvent('state_synchronizing');

    promise.then(() => {
      state.syncLoading = null;
      if(!channelId) {
        this.setInitialSynced();
        this.syncRetryDelay = SYNC_RETRY_MIN;
        this.clearDifferenceRetry();
        this.rootScope.dispatchEvent('state_synchronized');
      }

      this.applyPostponedUpdates(state, channelId);
    }, () => {
      state.syncLoading = null;
    });
  }

  /** As ones coming now: those the difference brought are duplicates by their pts, a gap asks for another difference (tdlib's postponed_pts_updates_) */
  private applyPostponedUpdates(state: UpdatesState, channelId?: ChatId) {
    // * local updates taken meanwhile wait among the pending ones
    const updates = [...state.pendingPtsUpdates, ...(state.postponedUpdates || [])];
    state.pendingPtsUpdates = [];
    state.postponedUpdates = undefined;

    // * a channel whose difference was too long is loaded anew, with a state of its own
    if(!channelId || this.channelStates[channelId] === state) {
      updates.forEach((update) => {
        // * the count left is that of its own pts (tdesktop's applyInboxReadUpdate)
        if(update._ === 'updateReadChannelInbox' && state.pts !== undefined && update.pts < state.pts) {
          delete (update as Partial<typeof update>).still_unread_count;
        }

        this.processUpdate(update);
      });
    }
  }

  /** A refused difference is asked for again rather than waiting for the next update to find the gap. The latest refusal decides when: a flood wait or sign out that came meanwhile replaces the retry already asked for, and a signed out account asks for nothing */
  private clearDifferenceRetry() {
    clearTimeout(this.differenceRetry);
    this.differenceRetry = undefined;
  }

  private retryDifference(error: ApiError, first: boolean) {
    this.clearDifferenceRetry();
    if(error?.code === 401) {
      return;
    }

    this.differenceRetry = ctx.setTimeout(() => {
      this.differenceRetry = undefined;
      if(!this.updatesState.syncLoading) {
        this.getDifference(first);
      }
    }, this.nextSyncRetryDelay(error));
  }

  private nextSyncRetryDelay(error: ApiError) {
    const delay = this.syncRetryDelay;
    this.syncRetryDelay = Math.min(delay * 2, SYNC_RETRY_MAX);
    const floodWait = getFloodWaitTime(error);
    return Math.max(delay, floodWait.hasWaitTime ? floodWait.waitTime : 0) * 1000;
  }

  public addChannelState(channelId: ChatId, pts: number) {
    if(!pts) {
      throw new Error('Add channel state without pts ' + channelId);
    }

    return this.channelStates[channelId] ??= {
      pts,
      pendingPtsUpdates: [],
      syncPending: null,
      syncLoading: null
    };
  }

  /** A channel looked at before it was joined is behind its dialog, and nothing else asks for the posts between (tdesktop's `channel->ptsReceived` of a dialog) */
  public applyDialogPts(channelId: ChatId, pts: number) {
    const state = this.addChannelState(channelId, pts);
    if(state.pts !== undefined && state.pts < pts && !state.syncLoading) {
      this.getChannelDifference(channelId);
    }
  }

  public getChannelState(channelId: ChatId, pts?: number) {
    if(this.channelStates[channelId] === undefined) {
      this.addChannelState(channelId, pts ?? 0);
    }

    return this.channelStates[channelId];
  }

  public getChannelPts(channelId: ChatId) {
    return this.channelStates[channelId]?.pts;
  }

  private getSyncingStates(peerId?: PeerId) {
    const states: UpdatesState[] = [];
    if(this.updatesState.syncLoading) {
      states.push(this.updatesState);
    }

    const channelId = peerId?.isAnyChat() && this.appPeersManager.isChannel(peerId) ? peerId.toChatId() : undefined;
    const channelState = channelId ? this.channelStates[channelId] : undefined;
    if(channelState?.syncLoading) {
      states.push(channelState);
    }

    return states;
  }

  /** 0 when there is nothing to wait for, and when a difference has gone silent for SYNC_MAX_SILENCE: a request hanging on a dead connection must not hold things back forever */
  private getSyncPatience(states: UpdatesState[], maxSilence: number) {
    if(!states.length) {
      return 0;
    }

    const quietest = Math.min(...states.map((state) => state.syncProgressTime || 0));
    return Math.max(0, maxSilence - (Date.now() - quietest));
  }

  /** Whether the difference this peer waits on can still cancel what is held back (a message read, deleted or muted by a later slice or the channel's own difference) */
  public shouldWaitForSync(peerId?: PeerId, maxSilence = SYNC_MAX_SILENCE) {
    return this.getSyncPatience(this.getSyncingStates(peerId), maxSilence) > 0;
  }

  /** Waits out the running difference and any that follows it. Gives up on a difference that went silent (getSyncPatience) */
  public async waitForSync(peerId?: PeerId, maxSilence = SYNC_MAX_SILENCE) {
    for(;;) {
      const states = this.getSyncingStates(peerId);
      const patience = this.getSyncPatience(states, maxSilence);
      if(!patience) {
        break;
      }

      const syncPromises = states.map((state) => state.syncLoading).filter((p): p is Promise<void> => !!p);
      if(!syncPromises.length) {
        break;
      }

      const syncPromise = syncPromises.length === 1 ?
        syncPromises[0] :
        Promise.all(syncPromises).then(noop);

      await Promise.race([syncPromise.catch(noop), pause(patience)]);
    }
  }

  public isInitialSync(channelId?: ChatId) {
    const channel = channelId ? this.channelStates[channelId] : undefined;
    return !this.initialSynced.isFulfilled || !!(channel?.syncLoading && channel.initialSync);
  }

  /** The server has taken requests sent by this device's clock, so the offset to the server's is its word now, not just the one kept on disk */
  public whenInitialSynced(): Promise<void> {
    return this.initialSynced;
  }

  private setInitialSynced() {
    this.initialSynced.resolve();
  }

  private processUpdate(update: Update, options: Partial<{
    date: number,
    seq: number,
    seqStart: number
  }> & Parameters<ApiUpdatesManager['processUpdateMessage']>[1] = {}) {
    let channelId: ChatId | undefined;
    switch(update._) {
      case 'updateNewChannelMessage':
      case 'updateEditChannelMessage':
        if(update.message.peer_id) {
          channelId = this.appPeersManager.getPeerId(update.message.peer_id).toChatId();
        }
        break;
      // a widget's state in a channel's pts sequence, if the server ever sends it there (it edits the post instead)
      case 'updateMessageWidgetData':
        channelId = (update.peer as Peer.peerChannel).channel_id;
        break;
      case 'updateChannelTooLong':
        channelId = update.channel_id;
        // before the state checks: the chat list takes it at once, whether the difference is asked for now or not
        this.appMessagesManager.applyChannelTopMessageHint(update);
        if(!(channelId in this.channelStates)) {
          return false;
        }
        break;
      default:
        if('channel_id' in update && 'pts' in update) {
          channelId = update.channel_id;
        }
        break;
    }

    const {pts, pts_count} = update as Update.updateNewMessage;
    // a channel with no state yet (its dialog is not loaded, or the states went with a difference too long)
    // starts right before this update, which is applied, as tdesktop's PtsWaiter starts on its first one:
    // a state started at the update's own pts took the update for a duplicate of itself
    const startPts = pts - (pts_count || 0);
    const curState = channelId ? this.getChannelState(channelId, startPts > 0 ? startPts : pts) : this.updatesState;

    const log = this.log.bindPrefix(`processUpdate${channelId ? `-${channelId}` : ''}`);
    log('process', curState.pts, copy(update));

    if(curState.syncLoading && !options.ignoreSyncLoading) {
      // a sent message's id has no pts or seq of its own and no difference brings it again, while the
      // message may come through its channel's state, which is not syncing: it is kept anyway (tdesktop's
      // feedMessageIds). The state is left for the difference to move
      if(APPLIED_DURING_SYNC.has(update._)) {
        this.saveUpdate(update);
      } else if(pts || (update._ === 'updateChannelTooLong' && !curState.postponedUpdates?.some((postponed) => postponed._ === update._ && !postponed.pts))) {
        (curState.postponedUpdates ??= []).push(update);
      }

      log('postponing update, sync loading');
      return false;
    } else if(curState.syncLoading) {
      log('ignoring syncLoading');

      // * a channel read further here meanwhile is not read back by what waits, which still tells of a gap by its pts
      if(update._ === 'updateReadChannelInbox') {
        curState.postponedUpdates?.forEach((postponed) => {
          if(postponed._ === update._ && getServerMessageId(postponed.max_id) < getServerMessageId(update.max_id)) {
            postponed.max_id = update.max_id;
            delete (postponed as Partial<typeof postponed>).still_unread_count;
          }
        });
      }
    }

    if(update._ === 'updateChannelTooLong') {
      if(!update.pts || curState.pts === undefined || curState.pts < update.pts) {
        log.warn('channel too long, get diff');
        this.getChannelDifference(update.channel_id);
      }
      return false;
    }

    if(update._ === 'updateNewMessage' ||
        update._ === 'updateEditMessage' ||
        update._ === 'updateNewChannelMessage' ||
        update._ === 'updateEditChannelMessage') {
      const message = update.message as Message.message;
      const toPeerId = this.appPeersManager.getPeerId(message.peer_id);
      const fwdHeader: MessageFwdHeader.messageFwdHeader = message.fwd_from || {} as any;
      const hasPeer = (peer: Peer, allowMinUser?: boolean) => {
        const peerId = this.appPeersManager.getPeerId(peer);
        return peerId.isUser() ?
          this.appUsersManager.hasUser(peerId.toUserId(), allowMinUser) :
          this.appChatsManager.hasChat(peerId.toChatId(), true);
      };
      let reason: string;
      if(message.from_id && !hasPeer(message.from_id, message.pFlags.post) && (reason = 'author') ||
          fwdHeader.from_id && !hasPeer(fwdHeader.from_id) && (reason = 'fwdAuthor') ||
          toPeerId.isUser() && !this.appUsersManager.hasUser(toPeerId) && (reason = 'toPeer User') ||
          toPeerId.isAnyChat() && !this.appChatsManager.hasChat(toPeerId.toChatId()) && (reason = 'toPeer Chat') ||
          message.via_bot_id && !this.appUsersManager.hasUser(message.via_bot_id, true) && (reason = 'viaBot') ||
          message.entities?.some((entity) => entity._ === 'messageEntityMentionName' && !this.appUsersManager.hasUser(entity.user_id, true)) && (reason = 'mention')) {
        log.warn('not enough data for message update', toPeerId, reason, message);
        if(channelId && this.appChatsManager.hasChat(channelId)) {
          this.getChannelDifference(channelId);
        } else {
          this.forceGetDifference();
        }
        return false;
      }
    } else if(channelId && !this.appChatsManager.hasChat(channelId)) {
      log('skipping update, missing channel');
      return false;
    }

    let popPts: boolean | undefined;
    let popSeq: boolean | undefined;

    if(pts) {
      if(curState.pts !== undefined) {
        const newPts = curState.pts + (pts_count || 0);
        if(newPts < pts) {
          log.warn('pts hole', curState, update, channelId && this.appChatsManager.getChat(channelId));
          curState.pendingPtsUpdates.push(update as Update.updateNewMessage);
          if(!curState.syncPending && !curState.syncLoading) {
            curState.syncPending = {
              timeout: ctx.setTimeout(() => {
                curState.syncPending = null;

                if(curState.syncLoading) {
                  return;
                }

                if(channelId) {
                  this.getChannelDifference(channelId);
                } else {
                  this.getDifference();
                }
              }, SYNC_DELAY)
            };
          }

          if(curState.syncPending) {
            curState.syncPending.ptsAwaiting = true;
          }

          return false;
        }

        if(pts > curState.pts) {
          curState.pts = pts;
          popPts = true;
        } else if(pts_count) {
          log.warn('duplicate update', update);
          return false;
        }
      } else if(pts_count) {
        log.warn('duplicate update', update);
        return false;
      }

      if(channelId && options.date && this.updatesState.date !== undefined && this.updatesState.date < options.date) {
        this.updatesState.date = options.date;
      }
    } else if(!channelId && options.seq && options.seq > 0) {
      const seq = options.seq;
      const seqStart = options.seqStart || seq;

      if(curState.seq !== undefined && seqStart !== curState.seq + 1) {
        if(seqStart > curState.seq) {
          log.warn('seq hole', curState, curState.syncPending?.seqAwaiting);

          const pendingSeqUpdates = curState.pendingSeqUpdates ??= {};
          pendingSeqUpdates[seqStart] ??= {seq, date: options.date, updates: []};
          pendingSeqUpdates[seqStart].updates.push(update);

          if(!curState.syncPending) {
            curState.syncPending = {
              timeout: ctx.setTimeout(() => {
                curState.syncPending = null;

                if(curState.syncLoading) {
                  return;
                }

                this.getDifference();
              }, SYNC_DELAY)
            };
          }

          if(!curState.syncPending.seqAwaiting ||
            curState.syncPending.seqAwaiting < seqStart) {
            curState.syncPending.seqAwaiting = seqStart;
          }
          return false;
        }
      }

      if(curState.seq !== seq) {
        curState.seq = seq;
        if(options.date && curState.date !== undefined && curState.date < options.date) {
          curState.date = options.date;
        }

        popSeq = true;
      }
    }

    this.saveUpdate(update);

    if(popPts) {
      this.popPendingPtsUpdate(channelId);
    } else if(popSeq) {
      this.popPendingSeqUpdate();
    }
  }

  public saveUpdate(update: Update, options?: {fromDifference?: boolean}) {
    this.log('saveUpdate', update);
    if(
      options?.fromDifference &&
      (
        update._ === 'updateUserTyping' ||
        update._ === 'updateChatUserTyping' ||
        update._ === 'updateChannelUserTyping'
      ) &&
      (
        update.action._ === 'sendMessageTextDraftAction' ||
        update.action._ === 'sendMessageRichMessageDraftAction'
      )
    ) {
      this.appMessagesManager.handleStreamedMessageTypingUpdate(update, true);
      return;
    }
    this.dispatchEvent(update._, update as any);
  }

  private isStreamedMessageDraftTypingUpdate(
    update: Update
  ): update is StreamedMessageDraftTypingUpdate {
    return (
      update._ === 'updateUserTyping' ||
      update._ === 'updateChatUserTyping' ||
      update._ === 'updateChannelUserTyping'
    ) && (
      update.action._ === 'sendMessageTextDraftAction' ||
      update.action._ === 'sendMessageRichMessageDraftAction' ||
      update.action._ === 'sendMessageStopDraftAction'
    );
  }

  private reconcileStreamedMessageDraftUpdates(updates: StreamedMessageDraftTypingUpdate[]) {
    updates.forEach((update) => {
      this.saveUpdate(update, {fromDifference: true});
    });
    updates.length = 0;
  }

  private reconcileStreamedMessageDraftState(state: StreamedMessageDraftDifferenceState) {
    if(state.reconciled) return;
    state.reconciled = true;
    this.reconcileStreamedMessageDraftUpdates(state.updates);
  }

  private guardStreamedMessageDraftDifference(
    promise: Promise<void>,
    state: StreamedMessageDraftDifferenceState,
    ownsState: boolean
  ) {
    if(!ownsState) return promise;
    return promise.catch((error) => {
      this.reconcileStreamedMessageDraftState(state);
      throw error;
    });
  }

  /** A tab closed or reloaded with the chat open never unsubscribes: `unsubscribeTab` does it for it */
  public subscribeToChannelUpdates(channelId: ChatId, tabId: number) {
    const subscription = this.subscriptions[channelId] ??= {tabIds: []};
    subscription.tabIds.push(tabId);

    const cb = () => {
      // a channel's difference starts from its pts: one not known yet (the dialog or the history is still on its
      // way) is polled once it is, and a basic group, which has no channel difference, never
      const state = this.channelStates[channelId];
      if(state && !state.syncLoading && (!state.lastDifferenceTime || (Date.now() - state.lastDifferenceTime) > 2500)) {
        this.getChannelDifference(channelId);
      }
    };

    subscription.interval ??= ctx.setInterval(cb, 3000);
    cb();
  }

  public unsubscribeFromChannelUpdates(channelId: ChatId, tabId: number) {
    const subscription = this.subscriptions[channelId];
    if(!subscription) {
      return;
    }

    indexOfAndSplice(subscription.tabIds, tabId);
    if(!subscription.tabIds.length) {
      clearInterval(subscription.interval);
      delete this.subscriptions[channelId];
    }
  }

  public unsubscribeTab(tabId: number) {
    for(const channelId in this.subscriptions) {
      const held = this.subscriptions[channelId].tabIds.filter((id) => id === tabId);
      held.forEach(() => this.unsubscribeFromChannelUpdates(channelId as any as ChatId, tabId));
    }
  }

  /** The version is kept as seen only when the message is there, or when the version has none (no file for it in any language): a start that stops on the way leaves the message for the next one. A tab may bring the version after the updates have started (the tabs share this worker), so this is asked again whenever one does (index.worker's `state`) */
  public deliverChangelog() {
    const newVersion = this.appStateManager.newVersion;
    if(!newVersion || !this.changelogReady || this.changelogVersions.has(newVersion)) {
      return;
    }

    this.changelogVersions.add(newVersion);
    return Promise.resolve(this.updatesState.syncLoading).then(async() => {
      const strs: Record<string, string> = {
        en: 'was updated to version',
        ru: 'обновлён до версии'
      };

      const getChangelog = async(lang: string) => {
        const res = await fetch(`changelogs/${lang}_${newVersion.split(' ')[0]}.md`);
        if(res.status === 404) {
          return false;
        }

        if(!res.ok) {
          throw new Error('CHANGELOG_' + res.status);
        }

        let text = await res.text();
        // a server that answers every address with the app's page (the dev server) has no file for it either
        if(/^\s*</.test(text)) {
          return false;
        }

        const langStr = strs[lang] || strs.en;
        const pre = `**Telegram Web${App.suffix} ${langStr} ${newVersion}**\n\n`;
        text = pre + text;

        const [message, entities] = parseMarkdown(text, []);
        const update: Update.updateServiceNotification = {
          _: 'updateServiceNotification',
          entities,
          message,
          type: 'local',
          pFlags: {},
          inbox_date: tsNow(true),
          media: {_: 'messageMediaEmpty'}
        };

        this.processLocalUpdate(update);
        return true;
      };

      let delivered = false, failed = false;
      const languages = filterUnique([this.networkerFactory.language, 'en']);
      for(const language of languages) {
        try {
          if(await getChangelog(language)) {
            delivered = true;
            break;
          }
        } catch(err) {
          this.log.warn('the version\'s message could not be fetched', language, err);
          failed = true;
        }
      }

      if(delivered || !failed) {
        this.appStateManager.pushToState('version', newVersion);
      } else {
        this.changelogVersions.delete(newVersion);
      }
    });
  }

  public attach() {
    if(this.attached) return;

    this.log('attach');

    this.attached = true;

    this.appStateManager.getState().then(({updates: state}) => {
      this.log('got state', state);

      if(!state || !state.pts || !state.date) { // seq can be undefined because of updates.differenceTooLong
        this.log('will get new state');

        // no update can be checked without a state, and every one waits for it: a refused one is asked for
        // again until it comes (tdlib's on_failed_get_updates_state), but for a signed out account
        const getState = (): Promise<void> => this.apiManager.invokeApi('updates.getState', {}, {noErrorBox: true}).then((stateResult) => {
          this.syncRetryDelay = SYNC_RETRY_MIN;
          this.updatesState.seq = stateResult.seq;
          this.updatesState.pts = stateResult.pts;
          this.updatesState.date = stateResult.date;
          this.saveUpdatesState();
        }, (error: ApiError) => {
          if(error?.code !== 401) {
            return pause(this.nextSyncRetryDelay(error)).then(getState);
          }
        });

        this.updatesState.syncLoading = getState().then(() => {
          this.updatesState.syncLoading = null;
          this.applyPostponedUpdates(this.updatesState);
        });
      } else {
        Object.assign(this.updatesState, state);

        this.log('will get difference', Object.assign({}, state));

        this.getDifference(true);
      }

      // the first difference replays everything that piled up since the last session,
      // which notifications treat differently (see appNotificationsManager.routeNotification);
      // a refused one leaves it so for the one asked for again (setDifferencePromise)
      Promise.resolve(this.updatesState.syncLoading).then(() => {
        this.setInitialSynced();
      }, noop);

      this.apiManager.setUpdatesProcessor(this.processUpdateMessage);

      this.setProxy();

      this.changelogReady = true;
      this.deliverChangelog();
    });
  }
}

interface ApiUpdatesManager extends EventListenerBase<{
  [name in Update['_']]: (update: ConstructorDeclMap[name]) => void
}>, AppManager {}
applyMixins(ApiUpdatesManager, [EventListenerBase, AppManager]);

export {ApiUpdatesManager};
