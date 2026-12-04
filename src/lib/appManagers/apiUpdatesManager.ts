/*
 * Originally from:
 * https://github.com/zhukov/webogram
 * Copyright (C) 2014 Igor Zhukov <igor.beatle@gmail.com>
 * https://github.com/zhukov/webogram/blob/master/LICENSE
 */

import {ConstructorDeclMap, Message, MessageFwdHeader, Peer, StarsAmount, Update, Updates, UpdatesChannelDifference, UpdatesDifference} from '@layer';
import {LogTypes} from '@lib/logger';
import assumeType from '@helpers/assumeType';
import App from '@config/app';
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
import type {FulfilledReservedStars} from '@lib/rootScope';

type UpdatesState = {
  pendingPtsUpdates: (Update & {pts: number, pts_count: number})[],
  pendingSeqUpdates?: {[seq: number]: {seq: number, date: number, updates: any[]}},
  syncPending: {
    seqAwaiting?: number,
    ptsAwaiting?: boolean,
    timeout: number
  },
  syncLoading: Promise<void>,
  /** when the running difference last showed a sign of life: it started, or a page of it arrived */
  syncProgressTime?: number,

  seq?: number,
  pts?: number,
  date?: number,
  lastPtsUpdateTime?: number,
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

/**
 * How long a difference may stay SILENT before whatever waits for it gives up. Spent by silence,
 * not by total time: a long catch-up that keeps delivering pages keeps extending the wait, while
 * a request hanging on a dead connection runs the budget out and stops holding anything back.
 */
const SYNC_MAX_SILENCE = 10e3;

/**
 * Seconds before the account's state or difference, refused, is asked for again: doubled each time up to a
 * minute, and back to the first after one comes (tdesktop's failDifferenceStartTimerFor, tdlib's
 * schedule_get_difference)
 */
const SYNC_RETRY_MIN = 1;
const SYNC_RETRY_MAX = 64;

class ApiUpdatesManager {
  public updatesState: UpdatesState = {
    pendingPtsUpdates: [],
    pendingSeqUpdates: {},
    syncPending: null,
    syncLoading: null
  };

  private channelStates: {[channelId: ChatId]: UpdatesState} = {};
  private attached = false;
  // * the first difference is asked for: the version's message can go in once it is in
  private changelogReady = false;
  // * the versions whose message this worker has put in the "Telegram" chat, or is putting there
  private changelogVersions: Set<string> = new Set();
  // * settles with the first difference after the app start (see `whenInitialSynced`)
  private initialSynced = deferredPromise<void>();
  private syncRetryDelay = SYNC_RETRY_MIN;
  private differenceRetry: number;

  private subscriptions: {[channelId: ChatId]: {count: number, interval?: number}} = {};

  // * stars held back for paid sends that went through while the balance was not known, by reservation
  private fulfilledReservedStars: FulfilledReservedStars = {};

  constructor() {
    this._constructor(false);
    this.name = 'UPDATES';
    this.logTypes = LogTypes.Error | LogTypes.Warn | LogTypes.Log/*  | LogTypes.Debug */;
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
    if(pendingUpdatesData.date && state.date < pendingUpdatesData.date) {
      state.date = pendingUpdatesData.date;
    }
    delete state.pendingSeqUpdates[nextSeq];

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

  private popPendingPtsUpdate(channelId: ChatId) {
    const curState = channelId ? this.getChannelState(channelId) : this.updatesState;
    if(!curState.pendingPtsUpdates.length) {
      return false;
    }

    // * one the state has passed meanwhile — a local update taken while a difference ran, which brought it, or one a
    // * counted update of several steps went past — goes as one coming now would (processUpdate; tdesktop's
    // * PtsWaiter::updated): a counted one has nothing left to fill - taken as a step still to make, it took the state
    // * back to its own pts, and could take a gap that is still there for filled; one of no count (a read marker) still
    // * has its effect, and is applied with no step of its own
    const passed: typeof curState.pendingPtsUpdates = [];
    curState.pendingPtsUpdates = curState.pendingPtsUpdates.filter((update) => {
      if(update.pts > curState.pts) {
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
      return a.pts - b.pts;
    });
    // this.log('pop update', channelId, curState.pendingPtsUpdates)

    let curPts = curState.pts;
    let goodPts = 0;
    let goodIndex = 0;
    // * the counts already taken at the pts the sorted list is at
    let countedPts: number, countedCounts: Set<number>;
    for(let i = 0, length = curState.pendingPtsUpdates.length; i < length; ++i) {
      const update = curState.pendingPtsUpdates[i];
      if(update.pts !== countedPts) {
        countedPts = update.pts;
        countedCounts = new Set();
      }

      // * an update of a step already counted - its pts and its count - is that step come again (sent twice, or the
      // * same message as a short and a full update): counted once, or it stood in for an update before it, which then
      // * never came. Applied all the same, as any update come twice
      if(!countedCounts.has(update.pts_count)) {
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

  /** with no update waiting for a pts gap any more, the gap's difference is not needed, but for a seq gap's */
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
    // return forceGetDifference()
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
        this.appChatsManager.saveApiChats(updateMessage.chats, options.override);

        updateMessage.updates.forEach((update: Update) => {
          this.processUpdate(update, processOpts);
        });
        break;

      default:
        log.warn('unknown update message', updateMessage);
    }
  };

  /**
   * @param reservationId the stars held back for the payment in the tab that confirmed it (ConfirmedPaymentResult): only
   * that tab lets them go, the account's other tabs hear of the payment too
   */
  public processPaidMessageUpdate(options: {paidStars: number, reservationId: string}) {
    this.settlePaidStars(options.paidStars, options.reservationId, options.paidStars);
  }

  /**
   * Stars a paid send held back under `reservationId` that it never spent - the server turned it away: they are the
   * user's again, in the tab that held them back
   */
  public releaseReservedStars(reservationId: string, stars: number) {
    this.settlePaidStars(0, reservationId, stars);
  }

  private settlePaidStars(spentStars: number, reservationId: string, reservedStars: number) {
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
      // * the balance is not known yet: the stars held back for this payment are let go with the one the refresh brings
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
    // * taken as the request goes out: its answer already counts these payments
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
      pts: updatesState.pts,
      pts_total_limit: first /* && false  */? /* 50 */1200 : undefined,
      date: updatesState.date,
      qts: -1
    }, {
      timeout: 0x7fffffff
    }).catch((err: ApiError): Promise<UpdatesDifference.updatesDifferenceTooLong> => {
      // * a difference this client cannot read is the same one on every try, and the updates after it wait
      // * for it for good: go on from where the server is now, as from a difference too long
      if(err.type !== 'NETWORK_RESULT_UNREADABLE') throw err;
      log.error('unreadable difference, skipping to the current state');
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

      // ! SORRY I'M SORRY I'M SORRY
      if(first) {
        this.rootScope.dispatchEvent('state_synchronizing');
      }

      if(differenceResult._ !== 'updates.differenceTooLong') {
        this.appUsersManager.saveApiUsers(differenceResult.users);
        this.appChatsManager.saveApiChats(differenceResult.chats);

        // Should be first because of updateMessageID
        log('applying', differenceResult.other_updates.length, 'other updates');

        differenceResult.other_updates.forEach((update) => {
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

        log('applying', differenceResult.new_messages.length, 'new messages');
        differenceResult.new_messages.forEach((apiMessage) => {
          this.saveUpdate({
            _: 'updateNewMessage',
            message: apiMessage,
            pts: updatesState.pts,
            pts_count: 0
          });
        });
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
        return this.getDifference(false, streamedDraftState);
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
    if(!wasSyncing) {
      channelState.pendingPtsUpdates = [];
    }

    const log = this.log.bindPrefix('getChannelDifference-' + channelId);

    this.clearStatePendingSync(channelState);

    log('get', channelState.pts);
    const promise = this.apiManager.invokeApi('updates.getChannelDifference', {
      channel: this.appChatsManager.getChannelInput(channelId),
      filter: {_: 'channelMessagesFilterEmpty'},
      pts: channelState.pts,
      limit: 1000
    }, {timeout: 0x7fffffff}).catch((err: ApiError): UpdatesChannelDifference.updatesChannelDifferenceTooLong => {
      // * as for the account's difference: a channel's this client cannot read reloads the channel
      if(err.type !== 'NETWORK_RESULT_UNREADABLE') throw err;
      log.error('unreadable channel difference, reloading the channel');
      return {_: 'updates.channelDifferenceTooLong', pFlags: {}, dialog: undefined, messages: [], chats: [], users: []};
    }).then((differenceResult) => {
      log('diff result', differenceResult)
      channelState.pts = 'pts' in differenceResult ? differenceResult.pts : undefined;
      channelState.lastDifferenceTime = channelState.syncProgressTime = Date.now();

      if(differenceResult._ === 'updates.channelDifferenceEmpty') {
        log('apply channel empty diff', differenceResult);
        this.reconcileStreamedMessageDraftState(streamedDraftState);
        return;
      }

      if(differenceResult._ === 'updates.channelDifferenceTooLong') {
        log('channel diff too long', differenceResult);
        this.reconcileStreamedMessageDraftState(streamedDraftState);
        delete this.channelStates[channelId];

        this.saveUpdate({_: 'updateChannelReload', channel_id: channelId});
        return;
      }

      this.appUsersManager.saveApiUsers(differenceResult.users);
      this.appChatsManager.saveApiChats(differenceResult.chats);

      // Should be first because of updateMessageID
      log('applying', differenceResult.other_updates.length, 'channel other updates');
      differenceResult.other_updates.forEach((update) => {
        if(this.isStreamedMessageDraftTypingUpdate(update)) {
          streamedDraftState.updates.push(update);
          return;
        }

        this.saveUpdate(update, {fromDifference: true});
      });

      log('applying', differenceResult.new_messages.length, 'channel new messages');
      differenceResult.new_messages.forEach((apiMessage) => {
        this.saveUpdate({
          _: 'updateNewChannelMessage',
          message: apiMessage,
          pts: channelState.pts,
          pts_count: 0
        });
      });
      log('apply channel diff', channelState.pts);

      if(differenceResult._ === 'updates.channelDifference' &&
        !differenceResult.pFlags.final) {
        return this.getChannelDifference(channelId, streamedDraftState);
      } else {
        this.reconcileStreamedMessageDraftState(streamedDraftState);
        log('finished channel get diff');
      }
    });

    const guardedPromise = this.guardStreamedMessageDraftDifference(
      promise,
      streamedDraftState,
      ownsStreamedDraftState
    );

    if(!wasSyncing) {
      this.setDifferencePromise(channelState, guardedPromise, channelId);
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

  private setDifferencePromise(state: UpdatesState, promise: UpdatesState['syncLoading'], channelId?: ChatId) {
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
    }, () => {
      state.syncLoading = null;
    });
  }

  /**
   * The account stays behind, and shows it, until a difference comes: a refused one is asked for again rather
   * than waiting for the next update to find the gap, as it was asked (the first after the start keeps its limit).
   * The latest refusal decides when: a flood wait or a sign out that came meanwhile replaces the retry already
   * asked for, and a signed out account asks for nothing
   */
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
    // * a flood wait is the server's own word on when to ask again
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

  public getChannelState(channelId: ChatId, pts?: number) {
    if(this.channelStates[channelId] === undefined) {
      this.addChannelState(channelId, pts);
    }

    return this.channelStates[channelId];
  }

  /** the states whose difference this peer's updates arrive in and can be cancelled by */
  private getSyncingStates(peerId?: PeerId) {
    const states: UpdatesState[] = [];
    if(this.updatesState.syncLoading) {
      states.push(this.updatesState);
    }

    const channelId = peerId?.isAnyChat() && this.appPeersManager.isChannel(peerId) ? peerId.toChatId() : undefined;
    const channelState = channelId && this.channelStates[channelId];
    if(channelState?.syncLoading) {
      states.push(channelState);
    }

    return states;
  }

  /**
   * How much longer we're willing to wait for these states to catch up, by the quietest of them.
   * 0 when there is nothing to wait for, and when a difference has gone silent for
   * {@link SYNC_MAX_SILENCE} — a request hanging on a dead connection must not hold things back
   * forever, while a difference that keeps delivering pages gets the budget back every time.
   */
  private getSyncPatience(states: UpdatesState[], maxSilence: number) {
    if(!states.length) {
      return 0;
    }

    const quietest = Math.min(...states.map((state) => state.syncProgressTime || 0));
    return Math.max(0, maxSilence - (Date.now() - quietest));
  }

  /**
   * Whether it's worth holding something back for the difference this peer is waiting on — that
   * difference can still cancel it (a message that turns out to be read, deleted or muted by an
   * update from a later `updates.differenceSlice`, or from the channel's own difference).
   */
  public shouldWaitForSync(peerId?: PeerId, maxSilence = SYNC_MAX_SILENCE) {
    return this.getSyncPatience(this.getSyncingStates(peerId), maxSilence) > 0;
  }

  /**
   * Resolves once this peer has caught up: waits out the running difference AND any that follows
   * it, since the app is still behind while they keep coming. Gives up on a difference that went
   * silent (see {@link getSyncPatience}).
   */
  public async waitForSync(peerId?: PeerId, maxSilence = SYNC_MAX_SILENCE) {
    for(;;) {
      const states = this.getSyncingStates(peerId);
      const patience = this.getSyncPatience(states, maxSilence);
      if(!patience) {
        break;
      }

      const syncPromise = states.length === 1 ?
        states[0].syncLoading :
        Promise.all(states.map((state) => state.syncLoading)).then(noop);

      await Promise.race([syncPromise.catch(noop), pause(patience)]);
    }
  }

  /** whether the first difference after the app start is still being applied */
  public isInitialSync() {
    return !this.initialSynced.isFulfilled;
  }

  /**
   * Settles once the first difference after the app start is applied: the server has taken requests sent by this
   * device's clock, so the offset to the server's is the server's word now (it corrects one that is far off), not just
   * the one kept on disk
   */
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
    let channelId: ChatId;
    switch(update._) {
      case 'updateNewChannelMessage':
      case 'updateEditChannelMessage':
        channelId = this.appPeersManager.getPeerId(update.message.peer_id).toChatId();
        break;
      /* case 'updateDeleteChannelMessages':
        channelId = update.channel_id;
        break; */
      // a widget's state in a channel's pts sequence, if the server ever sends it there (it edits the post instead)
      case 'updateMessageWidgetData':
        channelId = (update.peer as Peer.peerChannel).channel_id;
        break;
      case 'updateChannelTooLong':
        channelId = update.channel_id;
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
    // * a channel with no state yet (its dialog is not loaded, or the states went with a difference too long)
    // * starts right before this update, which is applied, as tdesktop's PtsWaiter starts on its first one:
    // * a state started at the update's own pts took the update for a duplicate of itself
    const startPts = pts - (pts_count || 0);
    const curState = channelId ? this.getChannelState(channelId, startPts > 0 ? startPts : pts) : this.updatesState;

    const log = this.log.bindPrefix(`processUpdate${channelId ? `-${channelId}` : ''}`);
    log('process', curState.pts, copy(update));

    if(curState.syncLoading && !options.ignoreSyncLoading) {
      // * a sent message's id has no pts or seq of its own and no difference brings it again, while the
      // * message may come through its channel's state, which is not syncing: it is kept anyway (tdesktop's
      // * feedMessageIds). The state is left for the difference to move
      if(update._ === 'updateMessageID') {
        this.saveUpdate(update);
      }

      log('ignoring update, sync loading');
      return false;
    } else if(curState.syncLoading) {
      log('ignoring syncLoading');
    }

    if(update._ === 'updateChannelTooLong') {
      if(!curState.lastPtsUpdateTime ||
          curState.lastPtsUpdateTime < (Date.now() - SYNC_DELAY)) {
        log.warn('channel too long, get diff');
        this.getChannelDifference(channelId);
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
      // * an author or a forward's origin may be a channel as well as a user (tdesktop's peerLoaded)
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
          message.via_bot_id && !this.appUsersManager.hasUser(message.via_bot_id, true) && (reason = 'viaBot')) {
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

    let popPts: boolean;
    let popSeq: boolean;

    if(pts) {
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

        curState.lastPtsUpdateTime = Date.now();
      } else if(pts_count) {
        log.warn('duplicate update', update);
        return false;
      }

      if(channelId && options.date && this.updatesState.date < options.date) {
        this.updatesState.date = options.date;
      }
    } else if(!channelId && options.seq > 0) {
      const seq = options.seq;
      const seqStart = options.seqStart || seq;

      if(seqStart !== curState.seq + 1) {
        if(seqStart > curState.seq) {
          log.warn('seq hole', curState, curState.syncPending?.seqAwaiting);

          curState.pendingSeqUpdates[seqStart] ??= {seq, date: options.date, updates: []};
          curState.pendingSeqUpdates[seqStart].updates.push(update);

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
        if(options.date && curState.date < options.date) {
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

  public subscribeToChannelUpdates(channelId: ChatId) {
    const subscription = this.subscriptions[channelId] ??= {count: 0};
    ++subscription.count;

    const cb = () => {
      // * a channel's difference starts from its pts: one not known yet (the dialog or the history is still on its
      // * way) is polled once it is, and a basic group, which has no channel difference, never
      const state = this.channelStates[channelId];
      if(state && !state.syncLoading && (!state.lastDifferenceTime || (Date.now() - state.lastDifferenceTime) > 2500)) {
        this.getChannelDifference(channelId);
      }
    };

    subscription.interval ??= ctx.setInterval(cb, 3000);
    cb();
  }

  public unsubscribeFromChannelUpdates(channelId: ChatId, force?: boolean) {
    const subscription = this.subscriptions[channelId];
    if(!subscription?.interval || (--subscription.count && !force)) {
      return;
    }

    clearInterval(subscription.interval);
    subscription.interval = undefined;
    delete this.subscriptions[channelId];
  }

  /**
   * The message about the version the app was updated to, put in the account's "Telegram" chat once the first
   * difference is in, once per version. The version is kept as seen only when the message is there, or when the
   * version has none (no file for it in any language): a start that stops on the way — a reload, a database an
   * older version's tab kept closed — leaves the message for the next one. A tab may bring the version after the
   * account's updates have started (the tabs share this worker, and the first one to start may not have known it),
   * so this is asked again whenever one does (index.worker's `state`).
   */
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

      // * true: put in the chat; false: the version has none in this language; a throw: it could not be asked for
      const getChangelog = async(lang: string) => {
        const res = await fetch(`changelogs/${lang}_${newVersion.split(' ')[0]}.md`);
        if(res.status === 404) {
          return false;
        }

        if(!res.ok) {
          throw new Error('CHANGELOG_' + res.status);
        }

        let text = await res.text();
        // * a server that answers every address with the app's page (the dev server) has no file for it either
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
          media: undefined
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
        // * asked again by the next tab that brings the version, or by the next start
        this.changelogVersions.delete(newVersion);
      }
    });
  }

  public attach() {
    if(this.attached) return;

    // return;

    this.log('attach');

    this.attached = true;

    this.appStateManager.getState().then(({updates: state}) => {
      this.log('got state', state);

      // rootScope.broadcast('state_synchronizing');
      if(!state || !state.pts || !state.date/*  || !state.seq */) { // seq can be undefined because of updates.differenceTooLong
        this.log('will get new state');

        // * no update can be checked without a state, and every one waits for it: a refused one is asked for
        // * again until it comes (tdlib's on_failed_get_updates_state), but for a signed out account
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
        });
      } else {
        // ! for testing
        /* state.seq = 1;
        state.pts = state.pts - 15;
        state.date = 1; */
        // state.pts -= 100;

        // state.date = 1628623682;
        // state.pts = 2007500;
        // state.seq = 503;

        Object.assign(this.updatesState, state);

        this.log('will get difference', Object.assign({}, state));

        this.getDifference(true)/* .finally(() => {
          if(this.updatesState.syncLoading) {
            rootScope.broadcast('state_synchronizing');
          }
        }) */;
      }

      // * the first difference replays everything that piled up since the last session,
      // * which notifications treat differently (see appNotificationsManager.routeNotification);
      // * a refused one leaves it so for the one asked for again (setDifferencePromise)
      Promise.resolve(this.updatesState.syncLoading).then(() => {
        this.setInitialSynced();
      }, noop);

      this.apiManager.setUpdatesProcessor(this.processUpdateMessage);

      // this.updatesState.syncLoading.then(() => {
      this.setProxy();
      // });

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
