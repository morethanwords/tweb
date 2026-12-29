import filterUnique from '@helpers/array/filterUnique';
import lastItem from '@helpers/array/lastItem';
import {DraftMessage, MessagesGetSavedDialogs, MessagesSavedDialogs, SavedDialog, Update} from '@layer';
import {Pair} from '@types';
import {MyMessage, getSuggestedPostScheduleDate} from '@appManagers/appMessagesManager';
import {CHANNEL_CUTOFF_RETRY_LIMIT} from '@appManagers/constants';
import {AppManager} from '@appManagers/manager';
import getServerMessageId from '@appManagers/utils/messageId/getServerMessageId';
import getPeerId from '@appManagers/utils/peers/getPeerId';
import MTProtoMessagePort from '@lib/mainWorker/mainMessagePort';


export type MonoforumDialog = SavedDialog.monoForumDialog;

namespace MonoforumDialogsStorage {
  export type FetchDialogsArgs = {
    parentPeerId: PeerId;
    limit: number;
    offsetDialog?: MonoforumDialog;
  };

  export type FetchDialogsByIdArgs = {
    parentPeerId: PeerId;
    ids: PeerId[];
  };

  export type GetDialogsArgs = {
    parentPeerId: PeerId;
    limit: number;
    offsetIndex?: number;
  };

  export type ProcessGetDialogsResultArgs = {
    parentPeerId: PeerId;
    result: MessagesSavedDialogs;
    byId?: boolean;
  };

  export type SaveDialogsArgs = {
    parentPeerId: PeerId;
    dialogs: MonoforumDialog[];
    count?: number;
  };

  export type DialogCollection = {
    items: MonoforumDialog[];

    /** Known to be in the right order of top_message with NO gaps, sorted by its date, not the draft's: a top_message replaced by a very old one would throw the dialog to the end and make it a wrong offset. */
    stable: MonoforumDialog[];

    map: Map<PeerId, MonoforumDialog>;
    count: number;
  };

  export type UpdateDialogUnreadMarkArgs = {
    parentPeerId: PeerId;
    peerId: PeerId;
    unread: boolean;
  };

  export type ToggleSuggestedPostApprovalArgs = {
    parentPeerId: PeerId;
    messageId: number;
    reject?: boolean;
    rejectComment?: string;
    scheduleTimestamp?: number;
  };
}


type ActionOnBatchArgs = {
  parentPeerId: PeerId;
  ids: PeerId[];
};

class BatchQueue {
  private map = new Map<PeerId, PeerId[]>;
  private isProcessing = false;

  constructor(private actionOnBatch: (args: ActionOnBatchArgs) => Promise<void>) {}

  addToQueue(parentPeerId: PeerId, ids: PeerId[]) {
    const items = this.map.get(parentPeerId) || [];
    if(!this.map.has(parentPeerId)) this.map.set(parentPeerId, items);

    items.push(...ids);

    if(this.isProcessing) return;

    this.isProcessing = true;
    queueMicrotask(() => {
      this.processQueue();
    });
  }

  private async processQueue() {
    let entries: Pair<PeerId, PeerId[]>[];

    while((entries = Array.from(this.map.entries())).length) {
      this.map.clear();
      // a failing batch loses only its own refresh: one rejection here would leave `isProcessing` set for good and every later batch waiting forever
      await Promise.allSettled(
        entries.map(async([parentPeerId, ids]) => this.actionOnBatch({parentPeerId, ids: filterUnique(ids)}))
      );
    }

    this.isProcessing = false;
  }
}

const DEBUG = false;
const INDEX_TIE_RANGE = 2 ** 21;

class MonoforumDialogsStorage extends AppManager {
  private collectionsByPeerId: Record<PeerId, MonoforumDialogsStorage.DialogCollection> = {};
  private fetchByIdBatchQueue = new BatchQueue((args) => this.fetchAndSaveDialogsById(args));

  private queuedDraftDialogs: Record<PeerId, PeerId[]> = {};

  public clear = () => {
    this.collectionsByPeerId = {};
  }

  protected after() {
    this.apiUpdatesManager.addMultipleEventsListeners({
      updateMonoForumNoPaidException: this.onUpdateMonoForumNoPaidException
    });
  }

  public async getDialogs({parentPeerId, limit, offsetIndex}: MonoforumDialogsStorage.GetDialogsArgs) {
    const collection = this.getDialogCollection(parentPeerId);
    const checkIsCollectionIncomplete = () => !collection.count || collection.items.length < collection.count;

    let cachedOffsetPosition = this.getPositionForOffsetIndex(collection.items, offsetIndex);

    let previousStableLength = -1;

    // A server page can repeat dialogs already present through drafts, so use progress in the stable list to detect a stalled fetch.
    while(
      cachedOffsetPosition + limit > collection.stable.length &&
      checkIsCollectionIncomplete() &&
      previousStableLength !== collection.stable.length
    ) {
      previousStableLength = collection.stable.length;
      const toFetchOffsetDialog = lastItem(collection.stable);

      await this.fetchAndSaveDialogs({parentPeerId, limit, offsetDialog: toFetchOffsetDialog});
    }

    let promise: Promise<any> | undefined;

    promise = this.appDraftsManager.addMissedDialogsOrVoid();
    if(promise) await promise;

    promise = this.fetchQueuedDraftDialogs(parentPeerId);
    if(promise) await promise;

    cachedOffsetPosition = this.getPositionForOffsetIndex(collection.items, offsetIndex);

    const resultingDialogs = collection.items.slice(cachedOffsetPosition, cachedOffsetPosition + limit);

    const isEnd = cachedOffsetPosition + limit >= collection.items.length && collection.items.length === collection.count;

    if(DEBUG) MTProtoMessagePort.getInstance<false>().invoke('log', {m: '[my-debug] getDialogs', parentPeerId, limit, offsetIndex, resultingDialogs, isEnd, count: collection.count});

    return {
      dialogs: resultingDialogs,
      count: collection.count,
      isEnd
    };
  }

  public getDialogByParent(parentPeerId: PeerId, peerId: PeerId) {
    const collection = this.getDialogCollection(parentPeerId);
    return collection.map.get(peerId);
  }

  public getDialogsByParentIfExists(parentPeerId: PeerId) {
    return this.collectionsByPeerId[parentPeerId]?.map;
  }

  public getDialogByParentIfExists(parentPeerId: PeerId, peerId: PeerId) {
    return this.getDialogsByParentIfExists(parentPeerId)?.get(peerId);
  }

  public enqueDraftDialog(parentPeerId: PeerId, peerId: PeerId) {
    (this.queuedDraftDialogs[parentPeerId] ??= []).push(peerId);
  }

  public checkPreloadedDraft(parentPeerId: PeerId, draft: DraftMessage.draftMessage) {
    if(draft?.reply_to?._ !== 'inputReplyToMessage' && draft?.reply_to?._ !== 'inputReplyToMonoForum') return;
    if(!draft.reply_to.monoforum_peer_id) return;
    const peerId = getPeerId(draft.reply_to.monoforum_peer_id);
    if(!peerId) return;

    if(DEBUG) MTProtoMessagePort.getInstance<false>().invoke('log', {m: '[my-debug] enqueing draft', parentPeerId, peerId, draft});
    this.enqueDraftDialog(parentPeerId, peerId);
  }

  private fetchQueuedDraftDialogs(parentPeerId: PeerId) {
    let toFetch = this.queuedDraftDialogs[parentPeerId];
    delete this.queuedDraftDialogs[parentPeerId];
    if(!toFetch?.length) return;

    const collection = this.getDialogCollection(parentPeerId);
    toFetch = toFetch.filter(peerId => !collection.map.has(peerId));
    if(!toFetch.length) return;

    if(DEBUG) MTProtoMessagePort.getInstance<false>().invoke('log', {m: '[my-debug] fetching enqued draft dialogs', parentPeerId, toFetch});
    return this.fetchAndSaveDialogsById({parentPeerId, ids: filterUnique(toFetch)});
  }

  private fetchAndSaveDialogs(
    {parentPeerId, limit, offsetDialog}: MonoforumDialogsStorage.FetchDialogsArgs,
    overwrite = false,
    cutoffAttempt = 0
  ): Promise<void> {
    const parentPeer = this.appPeersManager.getInputPeerById(parentPeerId);

    const offsetPeer = this.appPeersManager.getInputPeerById(offsetDialog?.peerId);
    const offsetMessage = offsetDialog && this.appMessagesManager.getMessageByPeer(parentPeerId, offsetDialog.top_message);
    const offsetDate = offsetMessage ? this.timeManager.toServerTime(offsetMessage.date) : 0;
    const offsetId = offsetDialog ? (getServerMessageId(offsetDialog.top_message) ?? 0) : 0;

    const p: MessagesGetSavedDialogs = {
      hash: '0',
      limit,
      offset_date: offsetDate,
      offset_id: offsetId,
      offset_peer: offsetPeer,
      parent_peer: parentPeer
    };
    const cutoffGeneration = this.appMessagesManager.getChannelAvailableMinIdGeneration(parentPeerId);
    return this.apiManager.invokeApiSingleProcess({
      method: 'messages.getSavedDialogs',
      params: p,
      options: {overwrite},
      processResult: (result) => {
        if(
          cutoffGeneration !== this.appMessagesManager.getChannelAvailableMinIdGeneration(parentPeerId) &&
          cutoffAttempt < CHANNEL_CUTOFF_RETRY_LIMIT
        ) {
          return this.fetchAndSaveDialogs({parentPeerId, limit, offsetDialog}, true, cutoffAttempt + 1);
        }

        if(DEBUG) MTProtoMessagePort.getInstance<false>().invoke('log', {m: '[my-debug] fetching dialogs', parentPeerId, p, result});

        const processedResult = this.processGetDialogsResult({parentPeerId, result});
        if(!processedResult) return;
        const {dialogs} = processedResult;
        const newStableIds = new Set(dialogs.map(dialog => dialog.peerId));
        const collection = this.getDialogCollection(parentPeerId);
        collection.stable = collection.stable.filter(dialog => !newStableIds.has(dialog.peerId));
        collection.stable.push(...dialogs);
        collection.stable.sort(this.sortStableDialogsComparator);
      }
    });
  }

  private fetchAndSaveDialogsById(
    {parentPeerId, ids}: MonoforumDialogsStorage.FetchDialogsByIdArgs,
    overwrite = false,
    cutoffAttempt = 0
  ): Promise<void> {
    const collection = this.getDialogCollection(parentPeerId);

    const parentPeer = this.appPeersManager.getInputPeerById(parentPeerId);
    // * one not in the list is either new or old and not loaded yet: only the server knows how many there are then
    const ensureCountPromise = ids.some((id) => !collection.map.has(id)) && this.fetchAndSaveDialogs({parentPeerId, limit: 1});
    const cutoffGeneration = this.appMessagesManager.getChannelAvailableMinIdGeneration(parentPeerId);
    return this.apiManager.invokeApiSingleProcess({
      method: 'messages.getSavedDialogsByID',
      params: {
        ids: ids.map(id => this.appPeersManager.getInputPeerById(id)),
        parent_peer: parentPeer
      },
      options: {overwrite},
      processResult: async(result) => {
        await ensureCountPromise;
        if(
          cutoffGeneration !== this.appMessagesManager.getChannelAvailableMinIdGeneration(parentPeerId) &&
          cutoffAttempt < CHANNEL_CUTOFF_RETRY_LIMIT
        ) {
          return this.fetchAndSaveDialogsById({parentPeerId, ids}, true, cutoffAttempt + 1);
        }

        if(DEBUG) MTProtoMessagePort.getInstance<false>().invoke('log', {m: '[my-debug] by id', parentPeerId, ids, result});

        const processedResult = this.processGetDialogsResult({parentPeerId, result, byId: true});
        if(!processedResult) return;
        const {dialogs} = processedResult;
        const lastStableDialogIndex = lastItem(collection.stable)?.stableIndex || Infinity;
        const fetchedDialogsSet = new Set(dialogs.map(dialog => dialog.peerId));
        collection.stable = collection.stable.filter(dialog => !fetchedDialogsSet.has(dialog.peerId));
        collection.stable.push(...dialogs.filter(dialog => dialog.stableIndex !== undefined && dialog.stableIndex >= lastStableDialogIndex));
        collection.stable.sort(this.sortStableDialogsComparator);
        this.rootScope.dispatchEvent('monoforum_dialogs_update', {dialogs});

        const deletedDialogs = ids.filter(id => !fetchedDialogsSet.has(id));
        if(deletedDialogs.length) this.dropDeletedDialogs(parentPeerId, deletedDialogs);
      }
    });
  };

  private processGetDialogsResult({parentPeerId, result, byId}: MonoforumDialogsStorage.ProcessGetDialogsResultArgs) {
    if(result._ === 'messages.savedDialogsNotModified') return;

    this.appMessagesManager.saveApiResult(result);

    const dialogs = result.dialogs.filter(dialog => dialog._ === 'monoForumDialog');

    // threads asked for by id tell nothing of how many there are in all
    const count = byId ? undefined : result._ === 'messages.savedDialogsSlice' ? result.count : result.dialogs.length;
    this.saveDialogs({parentPeerId, dialogs, count});

    return {dialogs};
  }

  private saveDialogs({dialogs, parentPeerId, count}: MonoforumDialogsStorage.SaveDialogsArgs) {
    dialogs.forEach(dialog => this.setAdditionalProps(parentPeerId, dialog));

    const collection = this.getDialogCollection(parentPeerId);

    const dialogsSet = new Set(dialogs.map(dialog => dialog.peerId));

    collection.items = collection.items.filter(dialog => !dialogsSet.has(dialog.peerId));

    collection.items.push(...dialogs);
    collection.items.sort(this.sortDialogsComparator);
    dialogs.forEach(dialog => collection.map.set(dialog.peerId!, dialog));

    collection.count = Math.max(count ?? collection.count, collection.items.length);
  }

  private sortDialogsComparator = (a: MonoforumDialog, b: MonoforumDialog) => ((this.getDialogIndex(b) ?? 0) - (this.getDialogIndex(a) ?? 0)) || 0;

  // Keep missing stableIndex entries in place (tie 0) instead of sorting them to the tail, where `lastItem(collection.stable)` would reuse them as the pagination cursor.
  private sortStableDialogsComparator = (a: MonoforumDialog, b: MonoforumDialog) => {
    const aIndex = this.getStableDialogIndex(a), bIndex = this.getStableDialogIndex(b);
    return aIndex === undefined || bIndex === undefined ? 0 : bIndex - aIndex;
  };

  private setAdditionalProps(parentPeerId: PeerId, dialog: MonoforumDialog) {
    dialog.peerId = getPeerId(dialog.peer);
    dialog.parentPeerId = parentPeerId;
    dialog.top_message = this.appMessagesIdsManager.generateMessageId(dialog.top_message, this.appPeersManager.isChannel(parentPeerId) ? parentPeerId.toChatId() : undefined);
    this.updateDialogIndex(dialog, false);
  }

  public updateDialogIndex(dialog: MonoforumDialog, resort = true) {
    const {parentPeerId} = dialog;
    const message = parentPeerId !== undefined ? this.appMessagesManager.getMessageByPeer(parentPeerId, dialog.top_message) : undefined;

    let sortDate = message?.date;
    if(dialog.draft?._ !== 'draftMessageEmpty' && dialog.draft?.date) {
      sortDate = Math.max(dialog.draft.date - this.timeManager.getServerTimeOffset(), sortDate || 0); // the server's, unlike a kept message's
    }

    // a second does not tell threads apart: two of one second on one index made a page ending on one skip the other (`getPositionForOffsetIndex`). The top message's id breaks the tie, as the server orders them; its low 21 bits fit a double beside the date, so the order turns only when top messages stand across a multiple of 2^21 (as `generateDialogIndex`'s 16-bit counter)
    dialog.index_0 = sortDate && sortDate * INDEX_TIE_RANGE + (getServerMessageId(dialog.top_message) ?? 0) % INDEX_TIE_RANGE;
    dialog.stableIndex = message?.date;

    if(!resort || parentPeerId === undefined) return;

    // * a resort queued for each channel: one flag for them all left a second channel changed in the same tick unsorted
    if(this.resortQueued.has(parentPeerId)) return;

    this.resortQueued.add(parentPeerId);
    queueMicrotask(() => {
      this.resortQueued.delete(parentPeerId);
      this.resortDialogs(parentPeerId);
    });
  }

  private resortQueued = new Set<PeerId>();
  private resortDialogs(parentPeerId: PeerId) {
    const collection = this.getDialogCollection(parentPeerId);
    collection.items.sort(this.sortDialogsComparator);
    collection.stable.sort(this.sortStableDialogsComparator);
  }

  private getDialogIndex(dialog: MonoforumDialog) {
    return dialog.index_0;
  }

  private getStableDialogIndex(dialog: MonoforumDialog) {
    return dialog.stableIndex;
  }

  private getDialogCollection(parentPeerId: PeerId): MonoforumDialogsStorage.DialogCollection {
    return this.collectionsByPeerId[parentPeerId] ??= {
      items: [],
      stable: [],
      map: new Map,
      count: 0
    };
  }

  private getPositionForOffsetIndex(dialogs: MonoforumDialog[], offsetIndex?: number) {
    if(offsetIndex === undefined) {
      return 0;
    }

    let position = 0;

    while(position < dialogs.length) {
      const dialogIndex = this.getDialogIndex(dialogs[position]);
      if(dialogIndex === undefined || !(dialogIndex >= offsetIndex)) break;
      position++;
    }

    return position;
  }

  public dropDeletedDialogs(parentPeerId: PeerId, ids: PeerId[]) {
    const deletedSet = new Set(ids);
    const collection = this.getDialogCollection(parentPeerId);
    const wasLength = collection.items.length;

    collection.items = collection.items.filter(dialog => dialog.peerId === undefined || !deletedSet.has(dialog.peerId));
    collection.stable = collection.stable.filter(dialog => dialog.peerId === undefined || !deletedSet.has(dialog.peerId));

    ids.forEach(id => collection.map.delete(id));

    collection.count -= wasLength - collection.items.length;

    this.rootScope.dispatchEvent('monoforum_dialogs_drop', {parentPeerId, ids});
  }

  public checkLastMessageForExistingDialog(message: MyMessage) {
    const parentPeerId = message.peerId;
    if(!parentPeerId || !message.saved_peer_id) return;

    const peerId = getPeerId(message.saved_peer_id);
    if(!peerId) return;

    const collection = this.collectionsByPeerId[parentPeerId];
    if(!collection) return;

    const dialog = collection.map.get(peerId);
    if(!dialog) {
      this.updateDialogsByPeerId({parentPeerId, ids: [peerId]});
      return;
    }

    const {mid} = message;
    if(mid === undefined) return;

    const inboxUnread = !message.pFlags.out && message.pFlags.unread;
    if(inboxUnread && mid > dialog.top_message) {
      increment(dialog, 'unread_count');
    }

    if(dialog.top_message > mid) return;

    dialog.top_message = mid;
    this.updateDialogIndex(dialog);

    this.rootScope.dispatchEvent('monoforum_dialogs_update', {dialogs: [dialog]});
  }

  public updateDialogsByPeerId({parentPeerId, ids}: MonoforumDialogsStorage.FetchDialogsByIdArgs) {
    this.fetchByIdBatchQueue.addToQueue(parentPeerId, ids);
  }

  public updateDialogIfExists(parentPeerId: PeerId, peerId: PeerId) {
    const dialog = this.getDialogByParentIfExists(parentPeerId, peerId);
    if(!dialog) return;

    this.updateDialogsByPeerId({parentPeerId, ids: [peerId]});
  }

  /** Returns the threads that had some */
  public clearUnreadReactions(parentPeerId: PeerId) {
    const dialogs = [...this.getDialogsByParentIfExists(parentPeerId)?.values() ?? []].filter((dialog) => dialog.unread_reactions_count);
    if(dialogs.length) {
      dialogs.forEach((dialog) => dialog.unread_reactions_count = 0);
      this.rootScope.dispatchEvent('monoforum_dialogs_update', {dialogs});
    }

    return dialogs.map((dialog) => dialog.peerId!);
  }

  public async updateDialogUnreadMark({parentPeerId, peerId, unread}: MonoforumDialogsStorage.UpdateDialogUnreadMarkArgs) {
    // a list never opened stays without a collection: one made here would make every new message ask for its thread (checkLastMessageForExistingDialog)
    const dialog = this.getDialogByParentIfExists(parentPeerId, peerId);
    if(!dialog) return;

    if(!unread) {
      delete dialog.pFlags.unread_mark;
    } else {
      dialog.pFlags.unread_mark = true;
    }

    this.rootScope.dispatchEvent('monoforum_dialogs_update', {dialogs: [dialog]});
  }

  public async toggleSuggestedPostApproval({parentPeerId, messageId, reject, rejectComment, scheduleTimestamp}: MonoforumDialogsStorage.ToggleSuggestedPostApprovalArgs) {
    const updates = await this.apiManager.invokeApi('messages.toggleSuggestedPostApproval', {
      peer: this.appPeersManager.getInputPeerById(parentPeerId),
      msg_id: getServerMessageId(messageId) ?? 0,
      reject,
      reject_comment: rejectComment,
      schedule_date: scheduleTimestamp !== undefined ? getSuggestedPostScheduleDate(scheduleTimestamp, this.timeManager.getServerTime()) : undefined
    });

    this.apiUpdatesManager.processUpdateMessage(updates);
  }

  private onUpdateMonoForumNoPaidException = (update: Update.updateMonoForumNoPaidException) => {
    const parentPeerId = update.channel_id.toPeerId(true);
    const peerId = getPeerId(update.saved_peer_id);

    const dialog = this.getDialogByParent(parentPeerId, peerId);
    if(!dialog) return;

    if(!dialog.pFlags) dialog.pFlags = {};

    if(update.pFlags?.exception) {
      dialog.pFlags.nopaid_messages_exception = true;
    } else {
      delete dialog.pFlags.nopaid_messages_exception;
    }

    this.rootScope.dispatchEvent('monoforum_dialogs_update', {dialogs: [dialog]});
  }
}

export function increment<T extends object>(obj: T, key: keyof T, by = 1) {
  if(!obj) return;
  obj[key] = Math.max(((obj[key] as number) + by) || 0, 0) as any;
}

export default MonoforumDialogsStorage;
