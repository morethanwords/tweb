/*
 * Originally from:
 * https://github.com/zhukov/webogram
 * Copyright (C) 2014 Igor Zhukov <igor.beatle@gmail.com>
 * https://github.com/zhukov/webogram/blob/master/LICENSE
 */

import type {Chat, Dialog as MTDialog, ForumTopic as MTForumTopic, DialogPeer, Message, MessagesForumTopics, MessagesPeerDialogs, Update, Peer, MessagesMessages, MessagesSavedDialogs, DialogFilter} from '@layer';
import type {AppMessagesManager, Dialog, ForumTopic, MyMessage, SavedDialog} from '@appManagers/appMessagesManager';
import type {AccountDatabase} from '@config/databases/state';
import tsNow from '@helpers/tsNow';
import noop from '@helpers/noop';
import SearchIndex from '@lib/searchIndex';
import {SliceEnd} from '@helpers/slicedArray';
import {MyDialogFilter} from '@lib/storages/filters';
import {CAN_HIDE_TOPIC, CHANNEL_CUTOFF_RETRY_LIMIT, FOLDER_ID_ALL, FOLDER_ID_ARCHIVE, GENERAL_TOPIC_ID, NULL_PEER_ID, REAL_FOLDERS, REAL_FOLDER_ID, TEST_NO_SAVED} from '@appManagers/constants';
import {MaybePromise, Modify, NoneToVoidFunction} from '@types';
import ctx from '@environment/ctx';
import AppStorage from '@lib/storage';
import forEachReverse from '@helpers/array/forEachReverse';
import indexOfAndSplice from '@helpers/array/indexOfAndSplice';
import insertInDescendSortedArray from '@helpers/array/insertInDescendSortedArray';
import safeReplaceObject from '@helpers/object/safeReplaceObject';
import getServerMessageId from '@appManagers/utils/messageId/getServerMessageId';
import {AppManager} from '@appManagers/manager';
import getDialogIndexKey from '@appManagers/utils/dialogs/getDialogIndexKey';
import isObject from '@helpers/object/isObject';
import deepEqual from '@helpers/object/deepEqual';
import getDialogIndex from '@appManagers/utils/dialogs/getDialogIndex';
import getPeerIdsFromMessage from '@appManagers/utils/messages/getPeerIdsFromMessage';
import getMessageThreadId from '@appManagers/utils/messages/getMessageThreadId';
import {AppStoragesManager} from '@appManagers/appStoragesManager';
import defineNotNumerableProperties from '@helpers/object/defineNotNumerableProperties';
import setDialogIndex from '@appManagers/utils/dialogs/setDialogIndex';
import deferredPromise, {CancellablePromise} from '@helpers/cancellablePromise';
import pause from '@helpers/schedulers/pause';
import {BroadcastEvents} from '@lib/rootScope';
import assumeType from '@helpers/assumeType';
import makeError from '@helpers/makeError';
import callbackify from '@helpers/callbackify';
import hasOwnAdminRight from '@appManagers/utils/chats/hasOwnAdminRight';
import getPeerId from '@appManagers/utils/peers/getPeerId';
import {isDialog, isSavedDialog, isForumTopic, isTopicSkipped} from '@appManagers/utils/dialogs/isDialog';
import getDialogKey from '@appManagers/utils/dialogs/getDialogKey';
import getDialogThreadId from '@appManagers/utils/dialogs/getDialogThreadId';
import {isTempId} from '@appManagers/utils/messages/isTempId';
import type {DialogsPaginationOffsets} from '@appManagers/utils/dialogs/getDialogsPaginationOffsets';

export enum FilterType {
  Folder,
  Forum,
  Saved
}

export type FolderDialog = {
  dialog: Dialog,
  index: number
};

export type Folder = {
  dialogs: AnyDialog[],
  // the same dialogs by getDialogKey: every change of every chat asks every folder whether it holds the chat
  dialogsByKey: Map<number, AnyDialog>,
  id: number,
  count: number | null,
  unreadMessagesCount: number,
  unreadPeerIds: Set<PeerId>,
  unreadUnmutedPeerIds: Set<PeerId>,
  unreadMentionsPeerIds: Set<PeerId>,
  dispatchUnreadTimeout?: number
};

export type AnyDialog = Dialog | ForumTopic | SavedDialog;

export type DialogUnreadState = {
  count: number,
  messages: number,
  markOnly: boolean,
  unmuted: boolean
};

export type ForumTopicsPaginationOffsets = {
  date: number,
  id: number,
  topic: number
};

export const GLOBAL_FOLDER_ID: REAL_FOLDER_ID = undefined as unknown as REAL_FOLDER_ID;

const MAX_MESSAGES_TO_DELETE_MY_TOPIC = 10;

export default class DialogsStorage extends AppManager {
  private storage: AppStoragesManager['storages']['dialogs'];

  private dialogs: Partial<Record<PeerId, Dialog>>;
  private savedDialogs: Partial<Record<PeerId, SavedDialog>>;

  private folders: {[folderId: number]: Folder};

  private allDialogsLoaded: {[folder_id: number]: boolean};
  private dialogsOffsetDate: {[folder_id: number]: number};
  // the `messages.getDialogs` pagination frontier of a folder, from the LAST dialog of the previous server page in response order: unlike `dialogsOffsetDate`, one dialog out of date order cannot make the next page skip everything between
  private dialogsPaginationOffsets: {[folder_id: number]: DialogsPaginationOffsets};
  private pinnedOrders: {[folder_id: number]: PeerId[]};
  private dialogsNum: number;
  private dateIndexes: WeakMap<AnyDialog, {index: number, topMessage: number}>;

  private dialogsIndex: SearchIndex<PeerId>;

  private cachedResults: {
    query: string,
    count: number,
    dialogs: (Dialog | ForumTopic)[],
    folderId: number
  };

  private forumTopics: Map<PeerId, {
    topics: Map<number, ForumTopic>,
    temporaryTopics: Map<number, ForumTopic>,
    deletedTopics: Set<number>,
    getTopicPromises: Map<number, CancellablePromise<ForumTopic | undefined>>,
    index: SearchIndex<ForumTopic['id']>,
    getTopicsPromise?: Promise<any>,
    // advanced strictly in the server's response order, never derived from the locally sorted list: drafts and by-id-fetched topics make its tail point far below the real frontier
    paginationOffsets?: ForumTopicsPaginationOffsets
  }>;

  private savedDialogsPromises: Map<PeerId, Promise<SavedDialog | undefined>>;

  constructor() {
    super();
    this.name = 'DIALOGS';
  }

  protected after() {
    this.clear(true);

    const onFilterUpdate = (filter: MyDialogFilter) => {
      const dialogs = this.getCachedDialogs(false);
      for(let i = 0; i < dialogs.length; ++i) {
        this.processDialogForFilter(dialogs[i], filter);
      }
    };

    this.rootScope.addEventListener('filter_order', () => {
      const dialogs = this.getCachedDialogs(false);
      const counts = Array.from(REAL_FOLDERS, (folderId) => [folderId, this.folders[folderId]?.count ?? null] as const);
      for(const filterId in this.folders) {
        if(!this.isVirtualFilter(+filterId)) {
          delete this.folders[filterId];
        }
      }

      for(let i = 0; i < dialogs.length; ++i) {
        const dialog = dialogs[i];

        this.processDialogForFilters(dialog);
      }

      for(const [folderId, count] of counts) {
        if(count !== null) this.getFolder(folderId).count = count;
      }
    });

    this.rootScope.addEventListener('filter_update', onFilterUpdate);
    this.rootScope.addEventListener('filter_new', onFilterUpdate);

    this.rootScope.addEventListener('filter_delete', (filter) => {
      const dialogs = this.getCachedDialogs(false);

      const indexKey = filter.localId !== undefined ? getDialogIndexKey(filter.localId) : undefined;
      if(indexKey) {
        for(let i = 0; i < dialogs.length; ++i) {
          const dialog = dialogs[i];
          delete dialog[indexKey];
        }
      }

      delete this.folders[filter.id];
    });

    this.rootScope.addEventListener('dialog_notify_settings', (dialog) => {
      if(dialog.peerId) {
        this.processChangedUnreadOrUnmuted(dialog.peerId);
      }
    });

    this.rootScope.addEventListener('chat_update', (chatId) => {
      const peerId = chatId.toPeerId(true);
      const dialog = this.getDialogOnly(peerId);
      if(dialog && !this.canSaveDialog(peerId, dialog)) {
        this.dropDialogOutOfList(peerId);
      }
    });

    // folders can hold contacts, or the others
    this.rootScope.addEventListener('contacts_update', (userId) => {
      this.processChangedUnreadOrUnmuted(userId.toPeerId(false));
    });

    // a dialog is saved again only when the server sends it, not on a new message: a renamed group or user would be found by the old words for the rest of the session
    this.rootScope.addEventListener('peer_title_edit', ({peerId, threadId}) => {
      const dialog = !threadId && this.getDialogOnly(peerId);
      if(dialog && !dialog.migratedTo) {
        this.indexDialogPeer(peerId);
        this.cachedResults.query = '';
      }
    });

    this.rootScope.addEventListener('chat_toggle_forum', ({chatId, enabled}) => {
      const peerId = chatId.toPeerId(true);
      if(!enabled) {
        this.flushForumTopicsCache(peerId);
      }

      this.processChangedUnreadOrUnmuted(peerId);
    });

    this.rootScope.addEventListener('user_auth', () => {
      this.rootScope.addEventListener('premium_toggle', () => {
        [FOLDER_ID_ALL, FOLDER_ID_ARCHIVE].forEach((folderId) => {
          this.apiUpdatesManager.processLocalUpdate({_: 'updatePinnedDialogs', folder_id: folderId});
        });
      });
    });

    this.apiUpdatesManager.addMultipleEventsListeners({
      updateFolderPeers: this.onUpdateFolderPeers,

      updateDialogPinned: this.onUpdateDialogPinned,
      updateSavedDialogPinned: this.onUpdateDialogPinned,

      updatePinnedForumTopic: this.onUpdatePinnedForumTopic,

      updatePinnedDialogs: this.onUpdatePinnedDialogs,
      updatePinnedSavedDialogs: this.onUpdatePinnedDialogs,

      updatePinnedForumTopics: this.onUpdatePinnedForumTopics,

      updateChannelViewForumAsMessages: this.onUpdateChannelViewForumAsMessages
    });

    return Promise.all([
      this.appStateManager.getState(),
      this.appStoragesManager.loadStorage('dialogs'),
      // * the places of chats with drafts are counted by the server's clock
      this.apiManager.getServerTimeOffset()
    ]).then(([state, {results: dialogs, storage, unreadable}]) => {
      this.storage = storage;
      this.dialogs = this.storage.getCache();

      // repair orders persisted before saveDialog cleaned the folder a pinned dialog left: a foreign entry stays forever and eats the pin limit
      const cachedFolderIds: Map<PeerId, number> = new Map();
      for(const dialog of dialogs) {
        if(dialog?.peerId !== undefined) {
          cachedFolderIds.set(dialog.peerId, dialog.folder_id ?? FOLDER_ID_ALL);
        }
      }

      let hasForeignPinned = false;
      for(const folderId of REAL_FOLDERS) {
        const order = state.pinnedOrders[folderId];
        if(!order) {
          continue;
        }

        const filtered = order.filter((peerId) => {
          const cachedFolderId = cachedFolderIds.get(peerId);
          return cachedFolderId === undefined || cachedFolderId === folderId;
        });

        hasForeignPinned ||= filtered.length !== order.length;

        const _order = this.getPinnedOrders(folderId);
        _order.splice(0, _order.length, ...filtered);
      }

      if(hasForeignPinned) {
        this.savePinnedOrders();
      }

      if(dialogs.length) {
        AppStorage.freezeSaving<AccountDatabase>(this.setDialogsFromState.bind(this, dialogs), ['chats', 'dialogs', 'messages', 'users']);
      }

      // the state tells how far the kept list goes: one that could not be read is asked from the start
      this.allDialogsLoaded = !unreadable && state.allDialogsLoaded || {};
      this.dialogsPaginationOffsets = !unreadable && state.dialogsPaginationOffsets || {};
      if(unreadable) {
        // for the next start too, which may come before the first page does
        this.saveAllDialogsLoaded();
        this.saveDialogsPaginationOffsets();
      }

      // Request stored cursor peers before startup prunes peers that no storage has claimed.
      for(const key in this.dialogsPaginationOffsets) {
        this.requestPaginationOffsetsPeer(key, this.dialogsPaginationOffsets[key]);
      }

      if(dialogs.length) {
        this.appDraftsManager.addMissedDialogs();
      }
    });
  }

  public indexMyDialog() {
    const peerId = this.appUsersManager.getSelf().id.toPeerId(false);
    const dialog = this.getDialogOnly(peerId);
    if(dialog) {
      this.indexDialogPeer(peerId);
    }
  }

  private indexDialogPeer(peerId: PeerId) {
    this.dialogsIndex.indexObject(peerId, this.appPeersManager.getPeerSearchText(peerId));
  }

  private indexForumTopic(peerId: PeerId, topicId: number, title: string) {
    this.getForumTopicsCache(peerId).index.indexObject(topicId, title);
  }

  private setDialogsFromState(dialogs: Dialog[]) {
    for(let i = 0, length = dialogs.length; i < length; ++i) {
      const dialog = dialogs[i];
      if(!dialog) {
        continue;
      }

      dialog.top_message = getServerMessageId(dialog.top_message)!;
      // the message a hint named may never have come: a fresh session waits for the difference instead
      this.appMessagesManager.clearChannelTopMessageHint(dialog);

      const {topMessage, topAlbumCaptions} = dialog;
      if(topMessage) {
        // The caption may have been cached before the dialog's read cursor was known.
        topAlbumCaptions?.forEach((part) => this.appMessagesManager.setMessageUnreadByDialog(part, dialog));
        this.appMessagesManager.saveMessages(topAlbumCaptions ? [...topAlbumCaptions, topMessage] : [topMessage]);
      }

      // * the last message was deleted just before the page closed: kept as the newest of the history, it would win over the older one the reload below brings
      if(dialog.topMessage?.id !== dialog.top_message) {
        dialog.top_message = 0;
      }

      for(let i = 0; i <= 21; ++i) {
        const indexKey: ReturnType<typeof getDialogIndexKey> = `index_${i}` as any;
        delete dialog[indexKey];
      }

      this.saveDialog({
        dialog,
        ignoreOffsetDate: true
      });

      // ! WARNING: remove this once pending messages need to be saved
      if(dialog.peerId) {
        const message = this.appMessagesManager.getMessageByPeer(dialog.peerId, dialog.top_message);
        if(!message) {
          this.appMessagesManager.reloadConversation(dialog.peerId);
        }
      }
    }
  }

  public isDialogsLoaded(folderId: number) {
    return !!this.allDialogsLoaded[folderId];
  }

  public setDialogsLoaded(folderId: number, loaded: boolean) {
    const isVirtualFilter = this.isVirtualFilter(folderId);

    if(folderId === GLOBAL_FOLDER_ID && loaded) {
      this.allDialogsLoaded[FOLDER_ID_ALL] = loaded;
      this.allDialogsLoaded[FOLDER_ID_ARCHIVE] = loaded;
    } else {
      if(isVirtualFilter) {
        defineNotNumerableProperties(this.allDialogsLoaded, [folderId]);
      }

      this.allDialogsLoaded[folderId] = loaded;
    }

    if(isVirtualFilter) {
      return;
    }

    if(Array.from(REAL_FOLDERS).every((folderId) => this.allDialogsLoaded[folderId])) {
      this.allDialogsLoaded[GLOBAL_FOLDER_ID] = true;
    }

    this.saveAllDialogsLoaded();
  }

  private saveAllDialogsLoaded() {
    this.appStateManager.pushToState('allDialogsLoaded', this.allDialogsLoaded);
  }

  public clear = (init = false) => {
    if(!init) {
      this.storage.clear();

      this.allDialogsLoaded = {};
      this.saveAllDialogsLoaded();

      this.resetDialogsPaginationOffsets();
      this.saveDialogsPaginationOffsets();

      this.pinnedOrders = Object.assign({}, this.pinnedOrders);
      for(const folderId of REAL_FOLDERS) {
        this.resetPinnedOrder(folderId);
      }
      this.savePinnedOrders();
    } else {
      this.allDialogsLoaded = {};
      this.resetDialogsPaginationOffsets();
      this.pinnedOrders = {};
      for(const folderId of REAL_FOLDERS) {
        this.pinnedOrders[folderId] = [];
      }
    }

    this.forumTopics = new Map();
    this.savedDialogsPromises = new Map();
    this.folders = {};
    this.dialogsOffsetDate = {};
    this.dialogsNum = 0;
    this.dateIndexes = new WeakMap();
    this.dialogsIndex = this.createSearchIndex();
    this.cachedResults = {
      query: '',
      count: 0,
      dialogs: [],
      folderId: 0
    };
    this.savedDialogs = {};
  };

  private createSearchIndex<T>() {
    return new SearchIndex<T>({
      clearBadChars: true,
      ignoreCase: true,
      latinize: true,
      includeTag: true
    });
  }

  public handleDialogUnpinning(dialog: AnyDialog, folderId: number) {
    delete dialog.pFlags.pinned;
    indexOfAndSplice(this.getPinnedOrders(folderId), getDialogKey(dialog));
    this.savePinnedOrders();
    this.reindexPinnedDialogs(folderId);
  }

  /** A pinned dialog's index counts the pins below it: with one of them gone, the next pin would come out below those that still have the old count */
  public reindexPinnedDialogs(folderId: number) {
    const isVirtual = this.isVirtualFilter(folderId);
    this.getPinnedOrders(folderId).forEach((key) => {
      const dialog = isVirtual ? this.getAnyDialog(folderId, key) : this.getDialogOnly(key);
      dialog && this.appMessagesManager.scheduleHandleNewDialogs(dialog.peerId, dialog);
    });
    this.appCommunitiesManager.handlePinnedDialogsOrder(folderId as REAL_FOLDER_ID);
  }

  public savePinnedOrders() {
    this.appStateManager.pushToState('pinnedOrders', this.pinnedOrders);
  }

  public togglePinInOrder(folderId: number, key: PeerId, pinned: boolean) {
    const order = this.getPinnedOrders(folderId);
    if(!order) {
      return;
    }

    indexOfAndSplice(order, key);
    if(pinned) {
      order.unshift(key);
    }

    this.savePinnedOrders();
  }

  public resetPinnedOrder(folderId: number) {
    this.getPinnedOrders(folderId).length = 0;
  }

  public getPinnedOrderForFilter(filterId: number) {
    const filter = this.filtersStorage.getFilter(filterId);
    return ((filter ? filter.pinnedPeerIds : this.getPinnedOrders(filterId)) || []).slice();
  }

  public getPinnedOrders(folderId: number) {
    let orders = this.pinnedOrders[folderId];
    if(!orders && this.isVirtualFilter(folderId)) {
      defineNotNumerableProperties(this.pinnedOrders, [folderId]);
      orders = this.pinnedOrders[folderId] = [];
    }

    return orders;
  }

  /** A member chat of a folded Community is hidden from the real folders (AutonomousDialogList.testDialogForFilter), so its pin holds a slot that can be neither seen nor unpinned; tdesktop drops it from the folder's local pins when the Community folds (Entry::removeFromChatList), and so does this limit. */
  public getVisiblePinnedCount(folderId: number) {
    const orders = this.getPinnedOrders(folderId);
    if(!REAL_FOLDERS.has(folderId)) {
      return orders.length;
    }

    const hiddenPeerIds = new Set(
      this.appCommunitiesManager.getCollapsedCommunityPeerIds(folderId)
    );
    let count = 0;
    for(const peerId of orders) {
      if(!hiddenPeerIds.has(peerId)) {
        ++count;
      }
    }

    return count;
  }

  public isDialogPinned(peerId: PeerId, folderId: number) {
    const filter = this.filtersStorage.getFilter(folderId);
    let isPinned: boolean;
    if(filter) {
      isPinned = !!filter.pinnedPeerIds?.includes(peerId);
    } else {
      isPinned = !!this.getDialogOnly(peerId)?.pFlags.pinned;
    }

    return isPinned;
  }

  /** Ignored while no dialog of the folder is loaded (the dialogs storage was reset while the state kept the offsets): the list must start from the top again. For GLOBAL_FOLDER_ID a loaded dialog of any real folder counts, since only those are restored from the state. */
  public getDialogsPaginationOffsets(folderId: number): DialogsPaginationOffsets | undefined {
    const hasLoadedDialogs = folderId === GLOBAL_FOLDER_ID ?
      !!this.dialogsOffsetDate[GLOBAL_FOLDER_ID] || Array.from(REAL_FOLDERS).some((realFolderId) => !!this.dialogsOffsetDate[realFolderId]) :
      !!this.dialogsOffsetDate[folderId];
    if(!hasLoadedDialogs) {
      return;
    }

    return this.dialogsPaginationOffsets?.[folderId];
  }

  /** A dialog saved by itself sets the list's offset date too, which would make All paged by the global list, and a page of another folder (the archive's for All) tells nothing of its top. */
  private hasPagedDialogs(filterId: number) {
    const offsets = this.dialogsPaginationOffsets;
    const hasPage = (folderId: number) => this.isDialogsLoaded(folderId) || !!offsets?.[folderId];
    if(this.isDialogsLoaded(GLOBAL_FOLDER_ID)) {
      return true;
    }

    if(REAL_FOLDERS.has(filterId) || this.isVirtualFilter(filterId)) {
      return hasPage(filterId);
    }

    // the global pages go on from the folders' first ones (`getOffsetDate`), so one is no top of any list by itself; a pinned chat not known yet leaves the top unknown until `prepareFolderForFilter` reloads it
    return this.getChatFolderSources(filterId).every(hasPage) && !this.filtersStorage.hasUnresolvedPeerIds(filterId);
  }

  private getChatFolderSources(filterId: number): number[] {
    const filter = this.filtersStorage.getFilter(filterId) as DialogFilter.dialogFilter;
    return filter?.pFlags?.exclude_archived && !filter.include_peers?.length ? [FOLDER_ID_ALL] : Array.from(REAL_FOLDERS);
  }

  /** The lowest index above which every source folder's chats were received: below it a chat of a source whose page ends higher may be missing (a newer chat of All past its page above an old archived one). A real folder is its own source. */
  private getKnownTopIndex(filterId: number) {
    if(this.isDialogsLoaded(GLOBAL_FOLDER_ID)) {
      return 0;
    }

    let date = 0;
    for(const folderId of REAL_FOLDERS.has(filterId) ? [filterId] : this.getChatFolderSources(filterId)) {
      const offsetDate = !this.isDialogsLoaded(folderId) ? this.dialogsPaginationOffsets?.[folderId]?.date : undefined;
      if(offsetDate && offsetDate > date) {
        date = offsetDate;
      }
    }

    // the cursors' dates are the server's, the kept dialogs' local (`getTopMessages`); the cursor's own second is left out: the server orders a second's chats by the rest of its cursor, the kept list by when they were saved
    return date && (date + 1 - this.timeManager.getServerTimeOffset()) * 0x10000;
  }

  public setDialogsPaginationOffsets(folderId: number, offsets: DialogsPaginationOffsets) {
    (this.dialogsPaginationOffsets ??= {})[folderId] = offsets;
    this.requestPaginationOffsetsPeer(String(folderId), offsets);
    this.saveDialogsPaginationOffsets();
  }

  // Retain the cursor peer until its offsets are cleared so offset_peer can still be resolved after reload.
  private requestPaginationOffsetsPeer(folderKey: string, offsets?: DialogsPaginationOffsets) {
    const key = `paginationOffsets_${folderKey === String(GLOBAL_FOLDER_ID) ? 'all' : folderKey}` as const;
    this.peersStorage.requestPeersForKey(offsets?.peerId ? [offsets.peerId] : [], key);
  }

  private resetDialogsPaginationOffsets() {
    for(const key in this.dialogsPaginationOffsets) {
      this.requestPaginationOffsetsPeer(key, undefined);
    }

    this.dialogsPaginationOffsets = {};
  }

  private saveDialogsPaginationOffsets() {
    this.appStateManager.pushToState('dialogsPaginationOffsets', this.dialogsPaginationOffsets);
  }

  public getOffsetDate(folderId: number): number {
    const offsetDate = this.dialogsOffsetDate[folderId] || 0;
    if(folderId === GLOBAL_FOLDER_ID && !offsetDate) {
      return Math.min(...Array.from(REAL_FOLDERS).sort((a, b) => a - b));
    }

    return offsetDate;
  }

  private generateFolder(id: number) {
    const folder: Folder = {
      dialogs: [],
      dialogsByKey: new Map(),
      id,
      count: null,
      unreadMessagesCount: 0,
      unreadPeerIds: new Set(),
      unreadUnmutedPeerIds: new Set(),
      unreadMentionsPeerIds: new Set()
    };

    defineNotNumerableProperties(folder, ['dispatchUnreadTimeout']);

    return folder;
  }

  public getFolder(id: number) {
    return this.folders[id] ??= this.generateFolder(id);
  }

  public getFolderDialogsCount(id: number) {
    return this.getFolder(id).dialogs.length;
  }

  public isVirtualFilter(filterId: number) {
    return this.getFilterType(filterId) !== FilterType.Folder;
  }

  public getFilterType(filterId: number) {
    if(filterId && filterId < 0 || this.appPeersManager.isBotforum(filterId)) return FilterType.Forum;
    else if(filterId === this.appPeersManager.peerId) return FilterType.Saved;
    else return FilterType.Folder;
  }

  public isFilterIdForForum(filterId: number) {
    return filterId && filterId < 0;
  }

  public getFilterIdForForum(forumTopic: ForumTopic): PeerId {
    return forumTopic.peerId!;
  }

  public getFolderDialogs(id: number, skipMigrated = true): Folder['dialogs'] {
    if(id === GLOBAL_FOLDER_ID) {
      return this.getCachedDialogs(skipMigrated);
    }

    const folder = this.getFolder(id);
    const filterType = this.getFilterType(id);
    if(filterType === FilterType.Forum) {
      return skipMigrated ? folder.dialogs.filter((forumTopic) => !isTopicSkipped(forumTopic as ForumTopic, skipMigrated)) : folder.dialogs;
    } else if(filterType === FilterType.Saved) {
      return folder.dialogs;
    }

    return skipMigrated ? folder.dialogs.filter((dialog) => (dialog as Dialog).migratedTo === undefined) : folder.dialogs;
  }

  public getNextDialog(currentPeerId: PeerId, next: boolean, filterId: number, shownPeerIds?: PeerId[]) {
    let folder = this.getFolderDialogs(filterId, true);
    if(shownPeerIds) {
      const shown = new Set(shownPeerIds);
      folder = folder.filter(({peerId}) => peerId !== undefined && (peerId === currentPeerId || shown.has(peerId)));
    }

    let dialog: Folder['dialogs'][0] | undefined;
    if(!currentPeerId) {
      if(next) {
        dialog = folder[0];
      }
    } else {
      const idx = folder.findIndex((dialog) => dialog.peerId === currentPeerId);
      if(idx !== -1) {
        const nextIndex = next ? idx + 1 : idx - 1;
        dialog = folder[nextIndex];
      }
    }

    return dialog;
  }

  public getDialogIndexKeyByFilterId(filterId: number) {
    if(this.isVirtualFilter(filterId)) return getDialogIndexKey();
    if(REAL_FOLDERS.has(filterId)) return getDialogIndexKey(filterId as REAL_FOLDER_ID);
    const filter = this.filtersStorage.getFilter(filterId);
    return filter ? getDialogIndexKey(filter.localId) : undefined;
  }

  private isDialogUnmuted(dialog: Dialog | ForumTopic) {
    return !this.appNotificationsManager.isPeerLocalMuted({
      peerId: dialog.peerId!,
      respectType: true,
      threadId: isForumTopic(dialog) ? (dialog as ForumTopic).id : undefined
    });
  }

  public getFolderUnreadCount(
    filterId: number,
    excludeCollapsedCommunityPeers = false,
    exceptPeerId?: PeerId
  ) {
    const folder = this.getFolder(filterId);
    if(excludeCollapsedCommunityPeers) {
      const excludedPeerIds = new Set(
        this.appCommunitiesManager.getCollapsedCommunityPeerIds(filterId)
      );
      const getSize = (peerIds: Set<PeerId>) => {
        let count = 0;
        for(const peerId of peerIds) {
          if(!excludedPeerIds.has(peerId)) {
            ++count;
          }
        }

        return count;
      };
      return {
        unreadUnmutedCount: getSize(folder.unreadUnmutedPeerIds),
        unreadCount: getSize(folder.unreadPeerIds),
        unreadMentionsCount: getSize(folder.unreadMentionsPeerIds)
      };
    }

    return {
      unreadUnmutedCount: folder.unreadUnmutedPeerIds.size - +folder.unreadUnmutedPeerIds.has(exceptPeerId!),
      unreadCount: folder.unreadPeerIds.size - +folder.unreadPeerIds.has(exceptPeerId!),
      unreadMentionsCount: folder.unreadMentionsPeerIds.size
    };
  }

  /**
   * The folder's unread messages, a forum's those of its loaded topics. A chat with none, only marked as unread, counts
   * as one (`Folder.unreadMessagesCount` leaves the forums out and does not tell the muted chats apart)
   */
  public getFolderUnreadMessagesCount(filterId: number, includeMuted: boolean, exceptPeerId?: PeerId) {
    const {unreadPeerIds, unreadUnmutedPeerIds} = this.getFolder(filterId);
    let count = 0;
    for(const peerId of includeMuted ? unreadPeerIds : unreadUnmutedPeerIds) {
      if(peerId === exceptPeerId) continue;
      const dialog = this.getDialogOnly(peerId);
      const topics = this.appPeersManager.isForum(peerId) && !dialog?.pFlags.view_forum_as_messages ?
        this.getFolder(peerId).dialogs as ForumTopic[] :
        [];
      const messages = topics.length ?
        topics.reduce((acc, topic) => acc + (includeMuted || this.isDialogUnmuted(topic) ? topic.unread_count : 0), 0) :
        dialog?.unread_count;
      count += messages || 1;
    }

    return count;
  }

  public getCachedDialogs(skipMigrated?: boolean) {
    const arrays = Array.from(REAL_FOLDERS).map((folderId) => this.getFolderDialogs(folderId, skipMigrated));
    return ([] as AnyDialog[]).concat(...arrays) as Dialog[];
  }

  private setDialogIndexInFilter(
    dialog: AnyDialog,
    indexKey: ReturnType<typeof getDialogIndexKey>,
    filter?: MyDialogFilter
  ) {
    let index: number | undefined;

    const isVirtual = this.isVirtualFilter(this.getDialogFilterId(dialog));
    const isRealFolder = isVirtual || (filter !== undefined && REAL_FOLDERS.has(filter.id));
    if(this.filtersStorage.testDialogForFilter(dialog, filter)) {
      const pinnedIds = isVirtual ?
        this.getPinnedOrdersByDialog(dialog) :
        filter?.pinnedPeerIds;

      const pinnedKey = getDialogKey(dialog);
      const pinnedIndex = pinnedIds ? pinnedIds.indexOf(pinnedKey) : -1;

      if(pinnedIds && pinnedIndex !== -1) {
        index = this.generateDialogIndex(this.generateDialogPinnedDateByIndex(pinnedIds.length - 1 - pinnedIndex), true);
      } else if(dialog.pFlags?.pinned || isRealFolder) {
        index = this.generateIndexForDialog(dialog, true, undefined, !isRealFolder);
      } else {
        index = getDialogIndex(dialog) ?? this.generateIndexForDialog(dialog, true);
      }
    }

    if(index === undefined) {
      delete (dialog as Dialog)[indexKey];
      return undefined;
    }

    return setDialogIndex(dialog, indexKey, index);
  }

  public getDialog(peerId: PeerId, folderId?: number, topicOrSavedId?: number, skipMigrated = true): [Folder['dialogs'][0], number] | [] {
    const folders: Folder['dialogs'][] = [];

    if(topicOrSavedId) {
      folderId = peerId;
    }

    if(folderId === undefined) {
      folders.push(...Array.from(REAL_FOLDERS).map((folderId) => this.getFolder(folderId).dialogs));
    } else {
      folders.push(this.getFolderDialogs(folderId, false));
    }

    let verify: (d: Folder['dialogs'][0]) => boolean;
    if(topicOrSavedId) {
      if(this.isFilterIdForForum(peerId) || this.appPeersManager.isBotforum(peerId)) {
        verify = (dialog) => (dialog as ForumTopic).id === topicOrSavedId;
      } else {
        verify = (dialog) => (dialog as SavedDialog).savedPeerId === topicOrSavedId;
      }
    } else {
      verify = (dialog) => dialog.peerId === peerId;
    }

    for(const folder of folders) {
      let i = 0, skipped = 0;
      for(const length = folder.length; i < length; ++i) {
        const dialog = folder[i];
        if(verify(dialog)) {
          return [dialog, i - skipped];
        } else if(
          isTopicSkipped(dialog as ForumTopic, skipMigrated) ||
          (skipMigrated && (dialog as Dialog).migratedTo !== undefined)
        ) {
          ++skipped;
        }
      }
    }

    return [];
  }

  public getDialogOnly(peerId: PeerId) {
    return this.dialogs[peerId];
  }

  public getAnyDialog(peerId: PeerId, topicOrSavedId?: number) {
    if(topicOrSavedId) {
      return peerId.isUser() && !this.appPeersManager.isBotforum(peerId) ? this.savedDialogs[topicOrSavedId] : this.getForumTopic(peerId, topicOrSavedId);
    }

    return this.dialogs[peerId];
  }

  public getDialogIndex(
    peerId: PeerId | Parameters<typeof getDialogIndex>[0] | undefined,
    indexKey: ReturnType<typeof getDialogIndexKey> | undefined,
    topicOrSavedId?: number
  ) {
    if(!indexKey) return undefined;
    const dialog = isObject(peerId) ? peerId : (peerId !== undefined ? this.getAnyDialog(peerId, topicOrSavedId) : undefined);
    return dialog ? getDialogIndex(dialog, indexKey) : undefined;
  }

  public generateDialogIndex(date?: number, isPinned?: boolean) {
    date ??= this.timeManager.getServerTime();
    return (date * 0x10000) + (isPinned ? 0 : (++this.dialogsNum & 0xFFFF));
  }

  public getDialogFilterId(dialog: AnyDialog): number {
    if(isForumTopic(dialog)) {
      return this.getFilterIdForForum(dialog);
    } else if(isSavedDialog(dialog)) {
      return dialog.peerId!;
    } else {
      return dialog.folder_id ?? FOLDER_ID_ALL;
    }
  }

  public getPinnedOrdersByDialog(dialog: AnyDialog) {
    return this.getPinnedOrders(this.getDialogFilterId(dialog));
  }

  public processDialogForFilters(dialog: AnyDialog, noIndex?: boolean) {
    if(dialog?._ === 'forumTopic' && isTempId(dialog.id)) return;

    if(!isDialog(dialog)) {
      this.processDialogForFilter(dialog, undefined, noIndex);
      return;
    }

    const filters = this.filtersStorage.getFilters();
    for(const id in filters) {
      const filter = filters[id];
      this.processDialogForFilter(dialog, filter, noIndex);
    }
  }

  public processDialogForFilter(
    dialog: AnyDialog,
    filter?: MyDialogFilter,
    noIndex?: boolean
  ) {
    const folderId = filter?.id ?? this.getDialogFilterId(dialog);

    const indexKey = this.getDialogIndexKeyByFilterId(folderId);
    if(!indexKey) {
      return false;
    }
    const folder = this.getFolder(folderId);
    const dialogs = folder.dialogs;

    const key = getDialogKey(dialog);
    const wasDialog = folder.dialogsByKey.get(key);
    const wasIndex = wasDialog ? dialogs.indexOf(wasDialog) : -1;
    const wasDialogIndex = this.getDialogIndex(wasDialog, indexKey);

    const newDialogIndex = noIndex ? undefined : this.setDialogIndexInFilter(dialog, indexKey, filter);

    // membership is being in the list, not an entry having an index: a dialog saved anew has the new one's fields copied over the kept object, which wipes its indexes, and one that fits the folder no more has to leave it
    const wasInFolder = wasIndex !== -1;
    if(wasDialogIndex === newDialogIndex && wasInFolder === !!newDialogIndex) {
      // * a pinned chat's index has no date in it: another object of the chat comes with the same one, and the one left in the list would never be updated again
      if(wasInFolder) {
        dialogs[wasIndex] = dialog;
        folder.dialogsByKey.set(key, dialog);
      }

      return false;
    }

    if(wasInFolder !== !!newDialogIndex) {
      if(this.cachedResults.query && this.cachedResults.folderId === folderId && REAL_FOLDERS.has(folderId)) {
        this.cachedResults.query = '';
      }
      this.prepareFolderUnreadCountModifyingByDialog(folderId, dialog, !!newDialogIndex);
    }

    // a virtual folder's count is the server's total, which already includes entries never loaded: local membership changes must not touch it, or every topic from a page or by-id fetch would be counted twice
    const canAdjustCount = !this.isVirtualFilter(folderId);

    if(wasIndex !== -1) {
      dialogs.splice(wasIndex, 1);
      folder.dialogsByKey.delete(key);
      if(canAdjustCount && folder.count !== null && !newDialogIndex) {
        --folder.count;
      }
    }

    if(newDialogIndex) {
      insertInDescendSortedArray(dialogs, dialog, (dialog) => this.getDialogIndex(dialog, indexKey) ?? 0, -1);
      folder.dialogsByKey.set(key, dialog);

      if(wasIndex === -1 && canAdjustCount && folder.count !== null) {
        ++folder.count;
      }
    }

    return true;
  }

  public prepareDialogUnreadCountModifying(dialog: AnyDialog, toggle?: boolean) {
    if(isSavedDialog(dialog)) {
      return () => {};
    }

    const isTopic = isForumTopic(dialog);
    const callbacks: NoneToVoidFunction[] = [];

    const folderId = isTopic ? this.getFilterIdForForum(dialog) : (dialog.folder_id ?? FOLDER_ID_ALL);
    const folderCallback = this.prepareFolderUnreadCountModifyingByDialog(folderId, dialog, toggle);
    if(folderCallback) {
      callbacks.push(folderCallback);
    }

    if(!isTopic) {
      const filters = this.filtersStorage.getFilters();
      for(const id in filters) {
        const filter = filters[id];
        if(this.filtersStorage.testDialogForFilter(dialog, filter)) {
          const callback = this.prepareFolderUnreadCountModifyingByDialog(filter.id, dialog, toggle);
          if(callback) {
            callbacks.push(callback);
          }
        }
      }
    }

    return () => !toggle && callbacks.forEach((callback) => callback());
  }

  public prepareFolderUnreadCountModifyingByDialog(folderId: number, dialog: AnyDialog, toggle?: boolean) {
    if(isSavedDialog(dialog)) {
      if(toggle !== undefined) {
        return;
      }

      return () => {};
    }

    const wasUnreadCount = this.appMessagesManager.getDialogUnreadCount(dialog);
    const wasUnmuted = this.isDialogUnmuted(dialog);
    const wasUnreadMentionsCount = wasUnreadCount ? dialog.unread_mentions_count : 0;

    if(toggle !== undefined) {
      const addMessagesCount = toggle ? wasUnreadCount : -wasUnreadCount;
      this.modifyFolderUnreadCount(
        folderId,
        addMessagesCount,
        !!(toggle && wasUnreadCount),
        !!(toggle && wasUnreadCount && wasUnmuted),
        !!(toggle && wasUnreadMentionsCount),
        dialog,
        !toggle
      );
      return;
    }

    return () => {
      const newUnreadCount = this.appMessagesManager.getDialogUnreadCount(dialog);
      const newUnmuted = this.isDialogUnmuted(dialog);
      const newUnreadMentionsCount = newUnreadCount ? dialog.unread_mentions_count : 0;

      const addMessagesCount = newUnreadCount - wasUnreadCount;
      this.modifyFolderUnreadCount(
        folderId,
        addMessagesCount,
        !!newUnreadCount,
        !!(newUnreadCount && newUnmuted),
        !!newUnreadMentionsCount,
        dialog
      );
    };
  }

  public modifyFolderUnreadCount(
    folderId: number,
    addMessagesCount: number,
    toggleDialog: boolean,
    toggleUnmuted: boolean,
    toggleMentions: boolean,
    dialog: Dialog | ForumTopic,
    removing?: boolean
  ) {
    const peerId = dialog.peerId!;
    const isForum = this.appPeersManager.isForum(peerId);
    const isTopic = isForumTopic(dialog);
    const isForumAggregate = isForum && !isTopic && !(dialog as Dialog).pFlags.view_forum_as_messages;
    if(isForumAggregate && removing) {
      // the forum is leaving this folder: its topics are still cached and unread, so recomputing the aggregate would re-add the peer being removed; no messages were ever counted for a forum, hence the zero
      addMessagesCount = 0;
      toggleDialog = toggleUnmuted = toggleMentions = false;
    } else if(isForumAggregate) {
      const forumUnreadCount = this.getForumUnreadCount(peerId);
      if(forumUnreadCount instanceof Promise) {
        forumUnreadCount.then(({count, hasUnmuted}) => {
          const currentDialog = this.getDialogOnly(peerId);
          const folder = this.getFolder(folderId);
          // Switching to View as Messages recounts unread messages itself. Drop a topic count that resolves after that switch.
          if(
            !currentDialog ||
            !this.appPeersManager.isForum(peerId) ||
            currentDialog.pFlags.view_forum_as_messages ||
            !folder ||
            !folder.dialogs.some((dialog) => dialog.peerId === peerId)
          ) {
            return;
          }

          this.modifyFolderUnreadCount(
            folderId,
            0,
            false,
            false,
            false,
            currentDialog
          );
        });

        return;
      } else {
        const state = this.getDialogUnreadState(dialog as Dialog, !this.isDialogUnmuted(dialog));
        addMessagesCount = 0;
        toggleDialog = state.count > 0;
        toggleUnmuted = state.unmuted;
      }
    }

    const folder = this.getFolder(folderId);
    if(addMessagesCount) {
      folder.unreadMessagesCount = Math.max(0, folder.unreadMessagesCount + addMessagesCount);
    }

    const key = getDialogKey(dialog);
    if(toggleDialog) {
      folder.unreadPeerIds.add(key);
    } else {
      folder.unreadPeerIds.delete(key);
    }

    if(toggleUnmuted) {
      folder.unreadUnmutedPeerIds.add(key);
    } else {
      folder.unreadUnmutedPeerIds.delete(key);
    }

    if(toggleMentions) {
      folder.unreadMentionsPeerIds.add(key);
    } else {
      folder.unreadMentionsPeerIds.delete(key);
    }

    folder.dispatchUnreadTimeout ??= ctx.setTimeout(() => {
      folder.dispatchUnreadTimeout = undefined;
      const {dialogs: _dialogs, dialogsByKey: _dialogsByKey, dispatchUnreadTimeout: _timeout, ..._folder} = folder;
      this.rootScope.dispatchEvent('folder_unread', _folder);

      if(isTopic) {
        this.processChangedUnreadOrUnmuted(peerId);
      }
    }, 0);
  }

  public processChangedUnreadOrUnmuted(peerId: PeerId) {
    const dialog = this.getDialogOnly(peerId);
    if(!dialog) {
      return;
    }

    this.processDialogForFilters(dialog);
    this.prepareDialogUnreadCountModifying(dialog)(); // * because counter won't be changed if only changed muted status
    this.rootScope.dispatchEvent('dialog_unread', {
      peerId,
      dialog
    });
  }

  public generateIndexForDialog(dialog: AnyDialog, justReturn: true, message?: MyMessage, noPinnedOrderUpdate?: boolean): number;
  public generateIndexForDialog(dialog: AnyDialog, justReturn?: boolean, message?: MyMessage, noPinnedOrderUpdate?: boolean): number | undefined;
  public generateIndexForDialog(
    dialog: AnyDialog,
    justReturn?: boolean,
    message?: MyMessage,
    noPinnedOrderUpdate?: boolean
  ) {
    if(!justReturn) {
      return;
    }

    const isTopic = isForumTopic(dialog);
    const _isDialog = isDialog(dialog);
    let topDate = 0, isPinned = false;
    if(isTopic && dialog.pFlags.hidden && CAN_HIDE_TOPIC) {
      topDate = this.generateDialogPinnedDateByIndex(0xFFF);
      isPinned = true;
    } else if(dialog.pFlags.pinned && !noPinnedOrderUpdate) {
      topDate = this.generateDialogPinnedDate(dialog);
      isPinned = true;
    } else {
      topDate = this.getDialogActivityDate(dialog, message);
    }

    topDate ||= tsNow(true);

    // dialogs of one date keep the order they took their indexes in (as tdesktop): only a new date or top message takes a new one, a re-run for a read or a mute must not lift a dialog over its neighbours
    const was = !isPinned && this.dateIndexes.get(dialog);
    if(was && was.topMessage === dialog.top_message && Math.floor(was.index / 0x10000) === topDate) {
      return was.index;
    }

    const index = this.generateDialogIndex(topDate, isPinned);
    if(!isPinned) {
      this.dateIndexes.set(dialog, {index, topMessage: dialog.top_message});
    }

    if(justReturn) {
      return index;
    }

    const indexKey = getDialogIndexKey((dialog as Dialog).folder_id);
    setDialogIndex(dialog, indexKey, index);
  }

  /** By the device's clock, as the kept messages' dates; a channel's and a draft's own dates are the server's */
  public getDialogActivityDate(dialog: AnyDialog, message?: MyMessage) {
    const peerId = dialog.peerId!;
    const serverTimeOffset = this.timeManager.getServerTimeOffset();
    message ||= this.appMessagesManager.getMessageByPeer(peerId, dialog.top_message);

    let date = (message as Message.message | Message.messageService)?.date || 0;
    if(isDialog(dialog)) {
      const channelId = this.appPeersManager.isChannel(peerId) && peerId.toChatId();
      if(channelId) {
        const channel = this.appChatsManager.getChat(channelId) as Chat.channel;
        const joinDate = channel.date - serverTimeOffset;
        if(channel.date && joinDate > date) {
          date = joinDate;
        }
      }

      if(dialog.topMessageHintDate && dialog.topMessageHintDate > date) {
        date = dialog.topMessageHintDate;
      }
    }

    if(
      (isForumTopic(dialog) || isDialog(dialog)) &&
      dialog.draft?._ === 'draftMessage' &&
      dialog.draft.date - serverTimeOffset > date
    ) {
      date = dialog.draft.date - serverTimeOffset;
    }

    return date;
  }

  public getDialogUnreadState(dialog: Dialog, isMuted: boolean): DialogUnreadState {
    const count = this.appMessagesManager.getDialogUnreadCount(dialog);
    if(!count) {
      return {
        count: 0,
        messages: 0,
        markOnly: false,
        unmuted: false
      };
    }

    const forumUnread = this.getForumUnreadCount(dialog.peerId!, true);
    if(forumUnread && !(forumUnread instanceof Promise)) {
      const markOnly = !forumUnread.count && !!dialog.pFlags.unread_mark;
      return {
        count,
        messages: forumUnread.count,
        markOnly,
        unmuted: forumUnread.count ?
          forumUnread.hasUnmuted :
          markOnly && !isMuted
      };
    }

    return {
      count,
      messages: dialog.unread_count || 0,
      markOnly: !dialog.unread_count && !!dialog.pFlags.unread_mark,
      unmuted: !isMuted
    };
  }

  public generateDialogPinnedDateByIndex(pinnedIndex: number) {
    return 0x7fff0000 + (pinnedIndex & 0xFFFF);
  }

  public generateDialogPinnedDate(dialog: AnyDialog) {
    const order = this.getPinnedOrdersByDialog(dialog);

    const dialogKey = getDialogKey(dialog);
    let pinnedIndex = order.indexOf(dialogKey);
    if(pinnedIndex === -1) {
      order.unshift(dialogKey);
      pinnedIndex = 0;

      if(isDialog(dialog)) {
        this.savePinnedOrders();
      }
    }

    return this.generateDialogPinnedDateByIndex(order.length - 1 - pinnedIndex);
  }

  private getDialogMessageForState(dialog: AnyDialog) {
    const peerId = dialog.peerId!;
    const threadId = isSavedDialog(dialog) ? dialog.savedPeerId : undefined;
    const historyStorage = this.appMessagesManager.getHistoryStorage(peerId, threadId);
    const messagesStorage = this.appMessagesManager.getHistoryMessagesStorage(peerId);
    const history = historyStorage.history?.slice;
    if(!history) {
      return;
    }

    let incomingMessage: MyMessage | undefined;
    for(let i = 0, length = history.length; i < length; ++i) {
      const mid = history[i];
      const message = this.appMessagesManager.getMessageFromStorage(messagesStorage, mid);
      if(message && !message.pFlags.is_outgoing) {
        incomingMessage = message;
        break;
      }
    }

    return incomingMessage;
  }

  public setDialogToState(dialog?: AnyDialog) {
    if(!dialog || !isDialog(dialog) || dialog.peerId === undefined) {
      return;
    }

    const {peerId, pts} = dialog;
    const incomingMessage = this.getDialogMessageForState(dialog);
    if(dialog.topAlbumCaptions) delete dialog.topAlbumCaptions;
    if(incomingMessage) {
      const peerIds = getPeerIdsFromMessage(incomingMessage);
      // The row shows a caption only if it is the album's only one, even when it belongs to an earlier photo.
      if(incomingMessage._ === 'message' && incomingMessage.grouped_id) {
        const captions = this.appMessagesManager.getMessagesByGroupedId(incomingMessage.grouped_id).filter((part) =>
          part.mid !== incomingMessage.mid && part.message && part.peerId === peerId && !part.pFlags.is_outgoing && !part.pFlags.is_scheduled
        );
        if(captions.length) {
          dialog.topAlbumCaptions = captions;
          for(const part of captions) getPeerIdsFromMessage(part).forEach((id) => peerIds.add(id));
        }
      }
      this.peersStorage.requestPeersForKey(peerIds, `topMessage_${peerId}`);
    }

    dialog.topMessage = incomingMessage;

    if(peerId.isAnyChat() && pts) {
      const newPts = this.apiUpdatesManager.getChannelState(peerId.toChatId(), pts).pts;
      dialog.pts = newPts;
    }

    this.storage.set({
      [peerId]: dialog
    });

    this.peersStorage.requestPeer(peerId, 'dialog');
  }

  public pushDialog({dialog, offsetDate, ignoreOffsetDate, saveGlobalOffset}: {
    dialog: AnyDialog,
    offsetDate?: number,
    ignoreOffsetDate?: boolean,
    saveGlobalOffset?: boolean
  }) {
    const _isDialog = isDialog(dialog);
    const peerId = dialog.peerId!;
    const key = getDialogKey(dialog);

    if(_isDialog) {
      this.dialogs[key] = dialog;
    } else if(isForumTopic(dialog)) {
      const forumTopics = this.getForumTopicsCache(peerId);
      forumTopics.topics.set(key, dialog);
    } else if(isSavedDialog(dialog)) {
      this.savedDialogs[key] = dialog;
    }

    offsetDate ??= this.getDialogOffsetDate(dialog);

    this.processDialogForFilters(dialog);

    // ! a topic's offset date would come from the FORUM's history; forum topics are paginated by the last topic's offsets instead, so no global offset date is kept for them
    if(offsetDate && !dialog.pFlags.pinned && !isForumTopic(dialog)) {
      if(_isDialog && saveGlobalOffset) {
        const savedGlobalOffsetDate = this.dialogsOffsetDate[GLOBAL_FOLDER_ID];
        if(!savedGlobalOffsetDate || offsetDate < savedGlobalOffsetDate) {
          this.setDialogOffsetDate(GLOBAL_FOLDER_ID, offsetDate);
        }
      }

      const folderId = this.getDialogFilterId(dialog);
      const savedOffsetDate = this.dialogsOffsetDate[folderId];
      // * a channel's hint takes it into the part of the list loaded, by the date it sorts by; the pages go on from
      // * the messages' dates
      const hintDate = (dialog as Dialog).topMessageHintDate;
      const isHintedIn = savedOffsetDate && hintDate !== undefined && hintDate >= savedOffsetDate;
      if((!savedOffsetDate || offsetDate < savedOffsetDate) && !isHintedIn) {
        if(!ignoreOffsetDate && !this.isDialogsLoaded(folderId)) {
          this.dropDialog(peerId, getDialogThreadId(dialog), true);
          return;
        }

        this.setDialogOffsetDate(folderId, offsetDate);
      }
    }

    this.setDialogToState(dialog);
  }

  public dropDialogFromFolders(peerId: PeerId, topicOrSavedId?: number, keepLocal?: boolean) {
    const foundDialog = this.getDialog(peerId, undefined, topicOrSavedId, false);
    const [dialog, index] = foundDialog;
    if(dialog) {
      const filterId = this.getDialogFilterId(dialog);

      const wasPinned = indexOfAndSplice(this.getPinnedOrders(filterId), getDialogKey(dialog)) !== undefined;

      this.processDialogForFilters(dialog, true);

      if(!keepLocal) {
        if(isForumTopic(dialog)) {
          const cache = this.getForumTopicsCache(peerId);
          cache.index.indexObject(dialog.id, '');
        } else if(isSavedDialog(dialog)) {
        } else {
          this.dialogsIndex.indexObject(peerId, '');
        }
      }

      if(wasPinned) {
        this.savePinnedOrders();
        this.reindexPinnedDialogs(filterId);
      }
    }

    return foundDialog;
  }

  public dropDialog(peerId: PeerId, topicOrSavedId?: number, keepLocal?: boolean) {
    const dialog = this.getAnyDialog(peerId, topicOrSavedId);
    const foundDialog = this.dropDialogFromFolders(peerId, topicOrSavedId, keepLocal);
    if(dialog) {
      if(!keepLocal) {
        if(isForumTopic(dialog)) {
          this.getForumTopicsCache(peerId).topics.delete(dialog.id);
        } else if(isSavedDialog(dialog)) {
          if(topicOrSavedId !== undefined) {
            delete this.savedDialogs[topicOrSavedId];
          }
        } else {
          delete this.dialogs[peerId];
        }
      }

      this.clearDialogFromState(dialog, keepLocal);
    }

    return foundDialog;
  }

  public clearDialogFromState(dialog: AnyDialog, keepLocal?: boolean) {
    if(!isDialog(dialog) || dialog.peerId === undefined) {
      return;
    }

    const {peerId} = dialog;
    this.peersStorage.requestPeersForKey([], `topMessage_${peerId}`);
    this.peersStorage.releasePeer(peerId, 'dialog');
    this.storage.delete(peerId, keepLocal);
  }

  public dropDialogWithEvent(peerId: PeerId, topicOrSavedId?: number) {
    const dropped = this.dropDialog(peerId, topicOrSavedId);
    if(dropped.length) {
      this.rootScope.dispatchEvent('dialog_drop', dropped[0]);
    }

    return dropped;
  }

  /**
   * Moving a channel to News removes its dialog but must preserve widget storage for posts still accessible
   * there.
   */
  public dropDialogOutOfList(peerId: PeerId) {
    if(peerId.isAnyChat() && this.appChatsManager.isNewsOnly(peerId.toChatId())) {
      this.dropDialogWithEvent(peerId);
    } else {
      this.dropDialogOnDeletion(peerId);
    }
  }

  public dropDialogOnDeletion(peerId: PeerId, topicOrSavedId?: number) {
    this.dropDialogWithEvent(peerId, topicOrSavedId);
    const isChatGone = topicOrSavedId === undefined;
    if(isChatGone) {
      this.appMessagesManager.deleteKeptOfPeer(peerId);
    }

    if(this.appPeersManager.isBroadcast(peerId)) {
      const historyStorage = this.appMessagesManager.getHistoryStorage(peerId);
      const mid = historyStorage?.channelJoinedMid;
      if(mid) {
        historyStorage.channelJoinedMid = undefined;
        this.appMessagesManager.processLocalDeleteMessages(peerId, [mid]);
      }
    }

    if(isChatGone) {
      this.rootScope.dispatchEvent('peer_deleted', peerId);
    }
  }

  public applyDialogs(
    result: MessagesPeerDialogs | Modify<MessagesForumTopics, {pts?: number}> | ({_: 'messages.savedDialogs', dialogs: SavedDialog[]} & Parameters<AppMessagesManager['saveApiResult']>[0]),
    peerId?: PeerId,
    // * the notification settings clock's tick the result was asked for at (appNotificationsManager.getSettingsClock)
    settingsAskedAt?: number,
    // * the drafts clock's tick the result was asked for at (appDraftsManager.getDraftsClock)
    draftsAskedAt?: number
  ) {
    const isForum = result._ === 'messages.forumTopics';
    const isSaved = result._ === 'messages.savedDialogs';
    const isDialog = !isForum && !isSaved;
    const items = isForum ? result.topics : result.dialogs;
    if(isForum) {
      this.processTopics(peerId!, result);
    } else if(isDialog) {
      this.filterDialogsForStorage(result.dialogs, undefined, settingsAskedAt, draftsAskedAt);
    }

    this.appMessagesManager.saveApiResult(result);
    if(result._ === 'messages.peerDialogs') {
      this.applyResponseTopics(result.topics, result.messages);
    }

    const updatedDialogs: BroadcastEvents['dialogs_multiupdate'] = new Map();
    const getUpdateCache = (peerId: PeerId) => {
      let cache = updatedDialogs.get(peerId);
      if(!cache) {
        updatedDialogs.set(peerId, cache = {});
      }

      return cache;
    };

    items.forEach((dialog) => {
      assumeType<AnyDialog>(dialog);
      const peerId = this.getDialogPeerId(dialog);
      let topMid = dialog.top_message;

      const {pendingTopMsgs} = this.appMessagesManager;
      let pendingTopMsgKey: keyof typeof pendingTopMsgs, dialogKey: number | undefined;
      if(isDialog) {
        pendingTopMsgKey = peerId;
      } else if(isForum) {
        dialogKey = this.getForumTopicId(peerId, (dialog as ForumTopic).id);
        pendingTopMsgKey = `${peerId}_${dialogKey}`;
      } else {
        dialogKey = getPeerId((dialog as SavedDialog).peer);
        pendingTopMsgKey = `${peerId}_${dialogKey}`;
      }

      const topPendingMid = pendingTopMsgs[pendingTopMsgKey];
      if(topPendingMid) {
        const topPendingMessage = this.appMessagesManager.getMessageByPeer(peerId, topPendingMid) as MyMessage;
        const topMessage = this.appMessagesManager.getMessageByPeer(peerId, topMid) as MyMessage;
        if(!topMid || (topPendingMessage && (!topMessage || topPendingMessage?.date > topMessage?.date))) {
          dialog.top_message = topMid = topPendingMid;
          this.appMessagesManager.getHistoryStorage(peerId, dialogKey)._maxId = topPendingMid;
        }
      }

      if(topMid || (dialog as Dialog | ForumTopic).draft?._ === 'draftMessage') {
        if(this.saveDialog({dialog, keepPlace: true, settingsAskedAt, draftsAskedAt})) {
          const cache = getUpdateCache(peerId);

          if(isForum) {
            (cache.topics ??= new Map()).set(
              (dialog as ForumTopic).id,
              dialog as ForumTopic
            );
          } else if(isSaved) {
            (cache.saved ??= new Map()).set(
              (dialog as SavedDialog).savedPeerId,
              dialog as SavedDialog
            );
          } else {
            cache.dialog = dialog as Dialog;
          }
        }
      } else {
        this.dropDialogWithEvent(peerId, dialogKey);

        // the chat has no message: new ones that waited for it are gone, and replayed they would wait for it and ask for it again for ever; one that came after has asked again and a newer answer decides
        if(isDialog && !this.appMessagesManager.isReloadingConversation(peerId)) {
          delete this.appMessagesManager.newUpdatesAfterReloadToHandle[this.appMessagesManager.getUpdateAfterReloadKey(peerId)];
        }
      }

      const key = this.appMessagesManager.getUpdateAfterReloadKey(peerId, dialogKey);
      const updates = this.appMessagesManager.newUpdatesAfterReloadToHandle[key];
      if(updates !== undefined) {
        const slicedUpdates = [...updates]; // ! have to clone set, otherwise will have infinite loop if element is inserted again
        for(const update of slicedUpdates) {
          updates.delete(update);
          this.apiUpdatesManager.saveUpdate(update);
        }

        if(!updates.size) {
          delete this.appMessagesManager.newUpdatesAfterReloadToHandle[key];
        }
      }
    });

    if(updatedDialogs.size) {
      this.rootScope.dispatchEvent('dialogs_multiupdate', updatedDialogs);
    }
  }

  /** Takes the server's list of dialogs, never one from the cache: a dialog without a draft says its chat has no AI style */
  public filterDialogsForStorage(
    dialogs: MTDialog[],
    onPinnedOrder?: (order: PeerId[]) => void,
    settingsAskedAt?: number,
    draftsAskedAt?: number
  ): MTDialog.dialog[] {
    if(onPinnedOrder) {
      onPinnedOrder(dialogs.flatMap((dialog) => {
        if(!dialog.pFlags?.pinned) {
          return [];
        } else if(dialog._ === 'dialog') {
          return [this.appPeersManager.getPeerId(dialog.peer)];
        } else if(dialog._ === 'dialogCommunity') {
          return [(dialog.community_id as ChatId).toPeerId(true)];
        }

        return [];
      }));
    }

    // the server does not guarantee the relative order of pseudo-dialog settings, while callers iterate the rest in reverse
    forEachReverse(dialogs, (dialog, idx, arr) => {
      if(dialog._ === 'dialogCommunity') {
        this.saveDialog({dialog, settingsAskedAt});
        arr.splice(idx, 1);
      } else if(dialog._ === 'dialogFolder') {
        // The server can include a dialogFolder in messages.getPinnedDialogs for folder 0. Drop it before processing the list.
        arr.splice(idx, 1);
      } else {
        this.aiTonesManager.applyDraftChatStyle(getPeerId(dialog.peer), dialog.draft, true, draftsAskedAt);
      }
    });

    return dialogs as MTDialog.dialog[];
  }

  public applyLocalForumTopics(peerId: PeerId, topics: ForumTopic[]) {
    // `peerId` MUST be passed: `processTopics` re-encodes every topic id against the forum's channel, else the apply throws (swallowed by the update dispatcher) and the topic is lost. NO `pts` field: it makes `processTopics` call `addChannelState(pts)`, which throws on `pts: 0`
    this.dialogsStorage.applyDialogs({
      _: 'messages.forumTopics',
      topics: topics,
      count: 0,
      chats: [],
      messages: [],
      pFlags: {},
      users: []
    }, peerId);
  }

  // ! do not use draft here, empty dialogs with drafts are excluded from .getDialogs response
  private getDialogOffsetDate(dialog: AnyDialog) {
    const message = this.getDialogMessageForState(dialog);
    return message?.date || 0;
  }

  private setDialogOffsetDate(folderId: number, offsetDate: number) {
    this.log('setting offset date', folderId, offsetDate);
    return this.dialogsOffsetDate[folderId] = offsetDate;
  }

  public canSaveDialog(peerId: PeerId, dialog: Dialog) {
    if(peerId.isAnyChat()) {
      const chat: Chat = this.appChatsManager.getChat(peerId.toChatId());
      if(
        chat._ === 'channelForbidden' ||
        (chat as Chat.chat).pFlags.left
      ) {
        return false;
      }
    } else if(this.appUsersManager.isDeleted(peerId.toUserId()) && !getServerMessageId(dialog.top_message)) {
      return false;
    }

    return true;
  }

  public getDialogPeerId(dialog: AnyDialog) {
    const {peerId} = dialog;
    if(peerId) {
      return peerId;
    }

    if(isSavedDialog(dialog)) {
      return this.appPeersManager.peerId;
    }

    return dialog.peer ? this.appPeersManager.getPeerId(dialog.peer) : NULL_PEER_ID;
  }

  private saveDialogNotifySettings(
    dialog: AnyDialog | MTDialog.dialogCommunity,
    target: {peerId?: PeerId, threadId?: number, communityId?: ChatId},
    settingsAskedAt?: number
  ) {
    const dialogWithSettings = dialog as MTDialog.dialog;
    const kept = this.appNotificationsManager.savePeerSettings({
      ...target,
      settings: dialogWithSettings.notify_settings,
      askedAt: settingsAskedAt
    });
    if(kept && kept !== dialogWithSettings.notify_settings) {
      dialogWithSettings.notify_settings = kept;
    }
  }

  /** Won't save migrated from peer, forbidden peers, left and kicked */
  public saveDialog({
    dialog,
    ignoreOffsetDate,
    saveGlobalOffset,
    keepPlace,
    settingsAskedAt,
    draftsAskedAt
  }: {
    dialog: AnyDialog | MTDialog.dialogCommunity,
    ignoreOffsetDate?: boolean,
    saveGlobalOffset?: boolean,
    // a dialog refreshed on its own keeps its place among those of its date; a page of the list takes the server's order
    keepPlace?: boolean,
    settingsAskedAt?: number,
    draftsAskedAt?: number
  }) {
    if(dialog._ === 'dialogCommunity') {
      this.saveDialogNotifySettings(dialog, {communityId: dialog.community_id}, settingsAskedAt);
      this.appCommunitiesManager?.saveCommunityDialog(dialog);
      return false;
    }

    const isTopic = isForumTopic(dialog);
    const isSaved = isSavedDialog(dialog);
    const _isDialog = isDialog(dialog);

    const peerId = this.getDialogPeerId(dialog);
    const channelId = this.appPeersManager.isChannel(peerId) ? peerId.toChatId() : undefined;

    const savedPeerId = isSaved ? getPeerId(dialog.peer) : undefined;
    const topicId = isTopic ?
      dialog.id = this.appMessagesIdsManager.generateMessageId(dialog.id, channelId) :
      (isSaved ? savedPeerId : undefined);
    // the server stamps 'folder_id' on every dialog outside the main folder, in folder-scoped answers too, so its absence means the main folder
    const folderId: REAL_FOLDER_ID | undefined = _isDialog ? (dialog.folder_id ?? FOLDER_ID_ALL) : undefined;

    if(!peerId) {
      this.log.error('saveConversation no peerId???', dialog, folderId);
      return false;
    }

    if(_isDialog && !channelId && peerId.isAnyChat()) {
      const chat = this.appChatsManager.getChat(peerId.toChatId()) as Chat.chat;
      if(chat && chat.migrated_to && chat.pFlags.deactivated) {
        const migratedToPeer = this.appPeersManager.getPeerId(chat.migrated_to);
        this.appMessagesManager.migratedFromTo[peerId] = migratedToPeer;
        this.appMessagesManager.migratedToFrom[migratedToPeer] = peerId;
        dialog.migratedTo = migratedToPeer;
      }
    }

    if(_isDialog && !this.canSaveDialog(peerId, dialog)) {
      return false;
    }

    if(isTopic) {
      this.indexForumTopic(peerId, dialog.id, dialog.title);
    } else if(_isDialog && !dialog.migratedTo) {
      this.indexDialogPeer(peerId);
    }

    const wasDialogBefore = this.getAnyDialog(peerId, topicId);
    const wasDateIndex = keepPlace && wasDialogBefore && this.dateIndexes.get(wasDialogBefore);
    if(wasDateIndex) {
      this.dateIndexes.set(dialog, wasDateIndex);
    }

    let mid: number, message: MyMessage | undefined;
    if(dialog.top_message || true) {
      mid = this.appMessagesIdsManager.generateMessageId(dialog.top_message, channelId);

      const wasTopMessage = wasDialogBefore?.top_message ?
        this.appMessagesManager.getMessageByPeer(peerId, wasDialogBefore.top_message) :
        undefined;
      if(wasDialogBefore && wasTopMessage?.pFlags?.is_outgoing && wasDialogBefore.top_message >= mid) {
        mid = wasDialogBefore.top_message;
      }

      message = this.appMessagesManager.getMessageByPeer(peerId, mid);
    }

    dialog.top_message = mid;
    if(!isSaved) {
      dialog.read_inbox_max_id = this.appMessagesIdsManager.generateMessageId(wasDialogBefore && !dialog.read_inbox_max_id ? (wasDialogBefore as typeof dialog).read_inbox_max_id : dialog.read_inbox_max_id, channelId);
      dialog.read_outbox_max_id = this.appMessagesIdsManager.generateMessageId(wasDialogBefore && !dialog.read_outbox_max_id ? (wasDialogBefore as typeof dialog).read_outbox_max_id : dialog.read_outbox_max_id, channelId);

      // stale-snapshot guard: when local read state is ahead of the server snapshot (a delayed reloadConversation after a local read), keep the local read cursor and unread counts, or the counter jumps back up
      if(wasDialogBefore) {
        const wasReadInbox = (wasDialogBefore as typeof dialog).read_inbox_max_id;
        const wasReadOutbox = (wasDialogBefore as typeof dialog).read_outbox_max_id;
        const wasUnread = (wasDialogBefore as typeof dialog).unread_count;
        const wasUnreadMentions = (wasDialogBefore as typeof dialog).unread_mentions_count;
        const wasUnreadReactions = (wasDialogBefore as typeof dialog).unread_reactions_count;
        const wasUnreadPollVotes = (wasDialogBefore as typeof dialog).unread_poll_votes_count;

        if(wasReadInbox > dialog.read_inbox_max_id) {
          dialog.read_inbox_max_id = wasReadInbox;
          if(typeof wasUnread === 'number') {
            dialog.unread_count = Math.min(dialog.unread_count, wasUnread);
          }
          if(typeof wasUnreadMentions === 'number') {
            dialog.unread_mentions_count = Math.min(dialog.unread_mentions_count, wasUnreadMentions);
          }
          if(typeof wasUnreadReactions === 'number') {
            dialog.unread_reactions_count = Math.min(dialog.unread_reactions_count, wasUnreadReactions);
          }
          if(typeof wasUnreadPollVotes === 'number') {
            dialog.unread_poll_votes_count = Math.min(dialog.unread_poll_votes_count, wasUnreadPollVotes);
          }
        }

        if(wasReadOutbox > dialog.read_outbox_max_id) {
          dialog.read_outbox_max_id = wasReadOutbox;
        }
      }
    }

    if(_isDialog && dialog.folder_id === undefined) {
      if(dialog._ === 'dialog') {
        dialog.folder_id = folderId;
      }
    }

    // a dialog can only be pinned in the folder it lives in: when the move is learned from a dialogs answer instead of 'updateFolderPeers' nothing drops the peer from the old folder's persisted order, and the dead entry eats a slot of its pin limit forever
    const wasFolderId = _isDialog && wasDialogBefore ? (wasDialogBefore as typeof dialog).folder_id ?? FOLDER_ID_ALL : undefined;
    const hasMoved = wasFolderId !== undefined && wasFolderId !== folderId;
    if(hasMoved && indexOfAndSplice(this.getPinnedOrders(wasFolderId), peerId) !== undefined) {
      this.savePinnedOrders();
    }

    if(!isSaved) {
      dialog.draft = this.appDraftsManager.saveDraft({
        peerId,
        threadId: topicId,
        draft: dialog.draft,
        cloud: true,
        askedAt: draftsAskedAt
      });
    } else {
      dialog.savedPeerId = savedPeerId;
    }
    dialog.peerId = peerId;

    if(!isSaved && message && message.pFlags.is_outgoing) {
      const isOut = message.pFlags.out;
      const maxId = dialog[isOut ? 'read_outbox_max_id' : 'read_inbox_max_id'];
      if(mid > maxId) {
        message.pFlags.unread = true;

        if(!dialog.unread_count && !isOut) {
          ++dialog.unread_count;
        }
      } else {
        delete message.pFlags.unread;
      }
    } else if(isTopic && message) {
      this.appMessagesManager.setMessageUnreadByDialog(message, dialog);
    }

    const historyStorage = this.appMessagesManager.getHistoryStorage(peerId, topicId);
    const history = historyStorage.history!;
    const slice = history.slice;
    if(!mid) {
    } else if(!slice.length || !slice.isEnd(SliceEnd.Bottom)) {
      history.unshift(mid);
      historyStorage.count ||= history.length;
      if(message && this.appMessagesManager.mergeReplyKeyboard(historyStorage, message)) {
        this.rootScope.dispatchEvent('history_reply_markup', {peerId});
      }

      if(historyStorage.awaitsChannelJoined) {
        this.appMessagesManager.insertChannelJoinedService(peerId, historyStorage, history.slice);
      }
    } else if(_isDialog && !wasDialogBefore) {
      this.appMessagesManager.insertChannelJoinedService(peerId, historyStorage);
    }

    if(_isDialog && dialog.top_message < history.first[0]) {
      mid = dialog.top_message = history.first[0];
      dialog.topMessage = this.appMessagesManager.getMessageByPeer(peerId, dialog.top_message);
    }

    historyStorage._maxId = mid;
    if(!isSaved) {
      historyStorage.readMaxId = dialog.read_inbox_max_id;
      historyStorage.readOutboxMaxId = dialog.read_outbox_max_id;

      this.saveDialogNotifySettings(dialog, {peerId, threadId: isTopic ? dialog.id : undefined}, settingsAskedAt);
    }

    if(_isDialog && channelId && dialog.pts) {
      this.apiUpdatesManager.applyDialogPts(channelId, dialog.pts);
    }

    this.generateIndexForDialog(dialog);

    // * the topic here takes the new one's fields in place, below
    const wasTopicBefore = isTopic && wasDialogBefore ? {...wasDialogBefore as ForumTopic} : undefined;
    if(wasDialogBefore) {
      // * the server's dialog has the top message the hint stood for
      if(isDialog(wasDialogBefore) && wasDialogBefore.topMessageHint) {
        this.appMessagesManager.clearChannelTopMessageHint(wasDialogBefore);
      }

      const releaseUnreadCount = this.dialogsStorage.prepareDialogUnreadCountModifying(wasDialogBefore);
      safeReplaceObject(wasDialogBefore, dialog);
      releaseUnreadCount();

      // * a chat below the loaded part of a folder is not in its list, and leaving the list is what would take it off the folder's unread ones
      if(hasMoved) {
        const filters = this.filtersStorage.getFilters();
        for(const id in filters) {
          const {unreadPeerIds, unreadMentionsPeerIds} = this.getFolder(filters[id].id);
          const isCounted = unreadPeerIds.has(peerId) || unreadMentionsPeerIds.has(peerId);
          if(isCounted && !this.filtersStorage.testDialogForFilter(wasDialogBefore, filters[id])) {
            this.modifyFolderUnreadCount(filters[id].id, 0, false, false, false, wasDialogBefore as Dialog, true);
          }
        }
      }
    }

    this.pushDialog({
      dialog,
      ignoreOffsetDate,
      saveGlobalOffset
    });

    if(isTopic) {
      this.processTopicUpdate(dialog, wasTopicBefore);
    }

    return true;
  }

  public processTopicUpdate(topic: ForumTopic, oldTopic?: ForumTopic) {
    if(!oldTopic) {
      return;
    }

    const peerId = topic.peerId!;
    const {id: threadId} = topic;
    const isIconChanged = topic.icon_emoji_id !== (oldTopic as ForumTopic).icon_emoji_id;
    const isTitleChanged = topic.title !== (oldTopic as ForumTopic).title;
    const isChanged = isIconChanged || isTitleChanged;

    if(isIconChanged) {
      this.rootScope.dispatchEvent('avatar_update', {peerId, threadId});
    }

    // saveDialog indexes a topic it saves, but an edit changes the title in place (applyForumTopicEdit), and with every topic loaded the search asks nobody else
    if(isTitleChanged) {
      this.indexForumTopic(peerId, threadId, topic.title);
      if(this.cachedResults.folderId === this.getFilterIdForForum(topic)) {
        this.cachedResults.query = '';
      }
    }

    if(isChanged) {
      this.rootScope.dispatchEvent('peer_title_edit', {peerId, threadId});
    }

    if(!!topic.pFlags.closed !== !!oldTopic.pFlags.closed) {
      this.rootScope.dispatchEvent('topic_closed', {peerId, threadId});
    }
  }

  private prepareFolderForFilter(filterId: number) {
    if(this.isVirtualFilter(filterId) || REAL_FOLDERS.has(filterId)) {
      return;
    }

    const promises: Promise<any>[] = [];

    const fillContactsResult = this.appUsersManager.fillContacts();
    if(!fillContactsResult.cached) {
      promises.push(fillContactsResult.promise);
    }

    const reloadMissingDialogsPromise = this.filtersStorage.reloadMissingPeerIds(filterId);
    if(reloadMissingDialogsPromise) {
      promises.push(reloadMissingDialogsPromise);
    }

    return promises.length ? Promise.all(promises) : undefined;
  }

  private getOffsetByIndex(
    dialogs: Folder['dialogs'],
    offsetIndex: number | undefined,
    indexKey: ReturnType<typeof getDialogIndexKey> | undefined
  ) {
    if(!indexKey) {
      return 0;
    }

    let offset = 0;
    if(offsetIndex && offsetIndex > 0) {
      for(const length = dialogs.length; offset < length; ++offset) {
        const index = this.getDialogIndex(dialogs[offset], indexKey);
        if(index !== undefined && offsetIndex > index) {
          break;
        }
      }
    }

    return offset;
  }

  public getDialogs(options: {
    query?: string,
    offsetIndex?: number,
    limit?: number,
    filterId?: number,
    skipMigrated?: boolean,
    forceLocal?: boolean,
    recursion?: boolean,
    filterType?: FilterType,
    needsTop?: boolean
  }): MaybePromise<{
    dialogs: Folder['dialogs'],
    count: number | null,
    isTopEnd: boolean,
    isEnd: boolean
  }> {
    const {
      query = '',
      offsetIndex,
      limit = 20,
      filterId = FOLDER_ID_ALL,
      filterType = this.getFilterType(filterId),
      skipMigrated = filterType === FilterType.Forum,
      forceLocal,
      recursion,
      needsTop
    } = options;

    const isForum = this.isFilterIdForForum(filterId);
    const isBotforum = this.appPeersManager.isBotforum(filterId);
    const isVirtualFilter = this.isVirtualFilter(filterId);
    // the start's page of what the worker keeps (forceLocal) does not wait for what a chat folder needs of the server: the page asked for after it prepares it
    const isStartPage = forceLocal && !query;
    const preparePromise = isStartPage ? undefined : this.prepareFolderForFilter(filterId);
    if(preparePromise) {
      return preparePromise.then(() => {
        return this.getDialogs(options);
      });
    }

    const realFolderId =
      (!REAL_FOLDERS.has(filterId) || this.getOffsetDate(filterId)) && !isVirtualFilter ?
        GLOBAL_FOLDER_ID :
        filterId;
    let curDialogStorage = this.getFolderDialogs(filterId, skipMigrated);

    let indexKey = this.getDialogIndexKeyByFilterId(filterId);
    const isSearchSupported = filterType !== FilterType.Saved;
    const isServerSearchSupported = filterType === FilterType.Forum;

    if(TEST_NO_SAVED && filterType === FilterType.Saved) {
      throw makeError('SAVED_DIALOGS_UNSUPPORTED');
    }

    if(query && isSearchSupported) {
      if(!limit || this.cachedResults.query !== query || this.cachedResults.folderId !== filterId || recursion) {
        this.cachedResults.query = query;
        this.cachedResults.folderId = filterId;

        const index = (isForum || isBotforum) ? this.getForumTopicsCache(filterId).index : this.dialogsIndex;
        const results = index.search(query);

        const dialogs: DialogsStorage['cachedResults']['dialogs'] = [];
        if(isForum || isBotforum) for(const topicId of results) {
          const topic = this.getForumTopic(filterId, topicId);
          if(topic) {
            dialogs.push(topic);
          }
        } else for(const peerId of results) {
          const dialog = this.dialogs[peerId];
          if(dialog && dialog.folder_id === filterId) {
            dialogs.push(dialog);
          }
        }

        dialogs.sort((d1, d2) => (this.getDialogIndex(d2, indexKey) ?? 0) - (this.getDialogIndex(d1, indexKey) ?? 0));
        this.cachedResults.dialogs = dialogs;
        this.cachedResults.count = dialogs.length;
      }

      curDialogStorage = this.cachedResults.dialogs;
    } else {
      this.cachedResults.query = '';
    }

    let offset = this.getOffsetByIndex(curDialogStorage, offsetIndex, indexKey);

    const loadedAll = this.isDialogsLoaded(realFolderId) || (REAL_FOLDERS.has(filterId) && this.isDialogsLoaded(filterId));
    const hasTop = !!query || this.hasPagedDialogs(filterId);
    const isEnoughDialogs = (!(isStartPage || needsTop) || isVirtualFilter || hasTop) &&
      curDialogStorage.length >= (offset + limit);
    const isLocalList = forceLocal && hasTop;
    // An unresolved pin belongs at the top even if the source folders are fully loaded. Wait for folder preparation.
    const pinsUnknown = isStartPage && !isVirtualFilter && !REAL_FOLDERS.has(filterId) &&
      this.filtersStorage.hasUnresolvedPeerIds(filterId);
    let dialogs: Folder['dialogs'] | undefined;
    if(!pinsUnknown && ((isServerSearchSupported ? false : query) || loadedAll || isEnoughDialogs || isLocalList)) {
      dialogs = curDialogStorage.slice(offset, offset + limit);
      // a start page shows only what is known to be its top: its last row is the next page's cursor, which a chat fetched by itself below the pages received would put past chats not received yet
      const knownIndex = (isStartPage || needsTop) && !loadedAll && !isVirtualFilter && this.getKnownTopIndex(filterId);
      const knownLength = knownIndex ? dialogs.findIndex((dialog) => {
        const index = this.getDialogIndex(dialog, indexKey);
        return index !== undefined && index < knownIndex;
      }) : -1;
      if(knownLength !== -1) {
        dialogs = knownLength ? dialogs.slice(0, knownLength) : undefined;
      }
    }

    const isTopEnd = (curDialogs: Folder['dialogs'], pageDialogs: Folder['dialogs']) => {
      if(!curDialogs.length) {
        return false;
      }

      if(pageDialogs[0] && pageDialogs[0] === curDialogs[0]) {
        return true;
      }

      const firstIndex = this.getDialogIndex(curDialogs[0], indexKey);
      return firstIndex !== undefined && offsetIndex !== undefined && firstIndex < offsetIndex;
    };

    if(dialogs) {
      return {
        dialogs,
        count: loadedAll ? curDialogStorage.length : this.getFolder(filterId).count,
        isTopEnd: isTopEnd(curDialogStorage, dialogs),
        isEnd: !!((isServerSearchSupported ? false : query) || loadedAll) && (offset + limit) >= curDialogStorage.length
      };
    }

    if(isStartPage && !isVirtualFilter && !REAL_FOLDERS.has(filterId)) {
      return this.getDialogs({...options, forceLocal: false, needsTop: true});
    }

    const cursor = this.getDialogsPaginationOffsets(realFolderId);
    return this.appMessagesManager.getTopMessages({
      limit,
      folderId: realFolderId,
      query,
      // ! only server search pages by the local results, from the last one shown: those after it may be older than ones not loaded yet, and one raised by its draft stands above its place at the server. The regular topic list is paged by the stored pagination offsets (`updateForumTopicsPaginationOffsets`), the locally sorted list is poisoned by drafts and by-id-fetched topics
      offsetTopic: (isForum || isBotforum) && query ? (curDialogStorage.slice(0, offset) as ForumTopic[]).reverse().find((topic) => topic.draft?._ !== 'draftMessage') : undefined,
      excludeCommunityDialogs: filterType === FilterType.Folder && filterId === FOLDER_ID_ALL
    }).then((result) => {
      if(query) {
        return callbackify(this.getDialogs({
          ...options,
          forceLocal: true,
          recursion: true
        }), (page) => ({
          ...page,
          // the matches here do not know where the server's end; an empty page leaves no cursor, and the search would start over
          isEnd: page.isEnd || !page.dialogs.length || (!!result?.isEnd && page.dialogs.length < limit)
        }));
      }

      const folder = this.getFolder(filterId);
      if(result) {
        folder.count = result.count;
      }

      // the list as it is now: a reorder of the folders meanwhile (filter_order) builds every folder's list anew, unless the chat folder is gone
      curDialogStorage = this.getFolderDialogs(filterId, skipMigrated);
      indexKey = this.getDialogIndexKeyByFilterId(filterId) ?? indexKey;

      offset = this.getOffsetByIndex(curDialogStorage, offsetIndex, indexKey);

      const dialogs = curDialogStorage.slice(offset, offset + limit);
      // a page is of all the chats and may have none of this folder: an empty one that is not the end would stop the list (as TDLib, which goes on until the folder has chats to give). A page that moved no cursor would be asked for again
      if(!dialogs.length && result && !result.isEnd && !deepEqual(this.getDialogsPaginationOffsets(realFolderId), cursor)) {
        return this.getDialogs(options);
      }

      return {
        dialogs,
        count: result?.isEnd ? curDialogStorage.length : result?.count ?? curDialogStorage.length,
        isTopEnd: isTopEnd(curDialogStorage, dialogs),
        isEnd: !!result?.isEnd && (!dialogs.length || curDialogStorage[curDialogStorage.length - 1] === dialogs[dialogs.length - 1])
      };
    });
  }

  public async searchFolderDialogs(query: string, folderId: REAL_FOLDER_ID, limit = 20): Promise<PeerId[]> {
    const loadedAll = this.isDialogsLoaded(folderId);
    const [{dialogs}, serverPeerIds] = await Promise.all([
      this.getDialogs({query, filterId: folderId, limit}),
      loadedAll ? [] as PeerId[] : this.appUsersManager.searchContacts(query, limit).then(
        ({my_results}) => my_results,
        () => [] as PeerId[]
      )
    ]);

    const peerIds = new Set<PeerId>();
    for(const dialog of dialogs) {
      if(dialog.peerId !== undefined) {
        peerIds.add(dialog.peerId);
      }
    }
    const serverDialogs = await Promise.all(serverPeerIds.map((peerId) => {
      return this.getDialogOnly(peerId) ?? this.appMessagesManager.reloadConversation(peerId).catch(noop);
    }));

    for(const dialog of serverDialogs) {
      if(dialog && dialog.peerId !== undefined && (dialog.folder_id ?? FOLDER_ID_ALL) === folderId) {
        peerIds.add(dialog.peerId);
      }
    }

    return [...peerIds].slice(0, limit);
  }

  public async getUnreadDialogs({
    filterId,
    offsetIndex,
    limit = 20,
    skipMigrated = true,
    keepPeerIds
  }: {
    filterId: number,
    offsetIndex?: number,
    limit?: number,
    skipMigrated?: boolean,
    keepPeerIds?: PeerId[]
  }) {
    await Promise.all([
      this.prepareFolderForFilter(filterId),
      this.appMessagesManager.fillConversations()
    ]);

    const {unreadPeerIds} = this.getFolder(filterId);
    const kept = new Set(keepPeerIds);
    const unreadDialogs = this.getFolderDialogs(filterId, skipMigrated).filter((dialog) => {
      const key = getDialogKey(dialog);
      return unreadPeerIds.has(key) || kept.has(key);
    });

    const offset = this.getOffsetByIndex(unreadDialogs, offsetIndex, this.getDialogIndexKeyByFilterId(filterId));
    return {
      dialogs: unreadDialogs.slice(offset, offset + limit),
      count: unreadDialogs.length,
      isEnd: offset + limit >= unreadDialogs.length,
      unreadPeerIds: [...unreadPeerIds]
    };
  }

  public async markFolderAsRead(
    folderId: number,
    excludeCollapsedCommunityPeers = false
  ) {
    const folder = this.getFolder(folderId);
    const excludedPeerIds = excludeCollapsedCommunityPeers ?
      new Set(this.appCommunitiesManager.getCollapsedCommunityPeerIds(folderId)) :
      undefined;
    const peerIds = [...folder.unreadPeerIds].filter((peerId) => {
      return !excludedPeerIds?.has(peerId);
    });
    for(const peerId of peerIds) {
      await this.appMessagesManager.markDialogUnread({peerId, read: true}).catch(noop);
    }
  }

  public flushForumTopicsCache(peerId: PeerId) {
    const cache = this.forumTopics.get(peerId);
    if(!cache) {
      return;
    }

    const folder = this.folders[peerId];
    if(folder) {
      if(folder.dispatchUnreadTimeout) {
        clearTimeout(folder.dispatchUnreadTimeout);
      }

      delete this.allDialogsLoaded[peerId];
      delete this.pinnedOrders[peerId];
      delete this.dialogsOffsetDate[peerId];
      delete this.folders[peerId];
    }

    cache.topics.clear();
    cache.temporaryTopics.clear();
    delete cache.paginationOffsets;
  }

  public getForumTopicsPaginationOffsets(peerId: PeerId): ForumTopicsPaginationOffsets {
    return this.getForumTopicsCache(peerId).paginationOffsets ??= {date: 0, id: 0, topic: 0};
  }

  /** Only a SERVER top message can anchor the date/id offsets (`saveDialog` may have swapped `top_message` to a local pending mid); a topic without one advances only the topic offset. Mirrors tdesktop's `Data::Forum::applyReceivedTopics`. */
  public updateForumTopicsPaginationOffsets(peerId: PeerId, topics: ForumTopic[]) {
    const offsets = this.getForumTopicsPaginationOffsets(peerId);
    const messagesStorage = this.appMessagesManager.getHistoryMessagesStorage(peerId);
    topics.forEach((topic) => {
      const message = this.appMessagesManager.getMessageFromStorage(messagesStorage, topic.top_message);
      if(message && !message.pFlags.is_outgoing) {
        offsets.date = this.timeManager.toServerTime(message.date);
        offsets.id = getServerMessageId(topic.top_message)!;
      }

      offsets.topic = getServerMessageId(topic.id)!;
    });
  }

  public getForumTopicsCache(peerId: PeerId) {
    let forumTopics = this.forumTopics.get(peerId);
    if(!forumTopics) {
      forumTopics = {
        topics: new Map(),
        temporaryTopics: new Map(),
        deletedTopics: new Set(),
        getTopicPromises: new Map(),
        index: this.createSearchIndex()
      };

      this.forumTopics.set(peerId, forumTopics);
    }

    return forumTopics;
  }

  public getForumTopicsCacheIfExists(peerId: PeerId) {
    return this.forumTopics.get(peerId);
  }

  public getForumTopicById(peerId: PeerId, topicId?: number): Promise<ForumTopic | undefined> {
    if(!this.appPeersManager.isForum(peerId) && !this.appPeersManager.isBotforum(peerId)) {
      return Promise.reject(makeError('CHANNEL_FORUM_MISSING'));
    }

    const cache = this.getForumTopicsCache(peerId);
    let promise: CancellablePromise<ForumTopic | undefined> | undefined;
    if(topicId) {
      promise = cache.getTopicPromises.get(topicId);
      if(promise) {
        return promise;
      }

      if(cache.deletedTopics.has(topicId)) {
        return Promise.resolve(undefined);
      }

      cache.getTopicPromises.set(topicId, promise = deferredPromise());
    }

    const getTopicsPromise = cache.getTopicsPromise ??= pause(0).then(() => {
      const promises: {[topicId: number]: CancellablePromise<ForumTopic | undefined>} = {};
      const ids: number[] = [];
      for(const [topicId, promise] of cache.getTopicPromises) {
        promises[topicId] = promise;
        ids.push(getServerMessageId(topicId)!);
      }

      cache.getTopicPromises.clear();

      const resolveLeft = (isDeleted: (encodedTopicId: number) => boolean) => {
        const deleted: number[] = [];
        for(const topicId in promises) {
          promises[topicId].resolve(undefined);
          if(isDeleted(+topicId)) {
            deleted.push(+topicId);
          }
        }

        this.markForumTopicsDeleted(peerId, cache, deleted);
      };

      if(this.getForumTopicsCache(peerId) !== cache) {
        resolveLeft(() => false);
        return;
      }

      const topicsFolder = this.getFolder(peerId);

      const request = async() => {
        for(let attempt = 0; ; ++attempt) {
          const cutoffGeneration = this.appMessagesManager.getChannelAvailableMinIdGeneration(peerId);
          const cutoffChanged = () => attempt < CHANNEL_CUTOFF_RETRY_LIMIT &&
            cutoffGeneration !== this.appMessagesManager.getChannelAvailableMinIdGeneration(peerId);
          const settingsAskedAt = this.appNotificationsManager.getSettingsClock();
          const draftsAskedAt = this.appDraftsManager.getDraftsClock();
          const result = await Promise.all([
            this.apiManager.invokeApi('messages.getForumTopicsByID', {
              peer: this.appPeersManager.getInputPeerById(peerId),
              topics: ids
            }),
            topicsFolder.count === null ? this.apiManager.invokeApi('messages.getForumTopics', {
              peer: this.appPeersManager.getInputPeerById(peerId),
              offset_date: 0,
              offset_id: 0,
              limit: 1,
              offset_topic: 0
            }) : undefined
          ]);
          if(this.getForumTopicsCache(peerId) !== cache) {
            resolveLeft(() => false);
            return;
          }
          if(cutoffChanged()) {
            continue;
          }

          const [messagesForumTopics, allMessagesForumTopicsResult] = result;
          if(this.getForumTopicsCache(peerId) !== cache) {
            resolveLeft(() => false);
            return;
          }
          if(cutoffChanged()) {
            continue;
          }

          // Capture explicit deletions in server IDs before applyDialogs filters out forumTopicDeleted.
          const deletedServerIds = new Set<number>(
            (messagesForumTopics.topics || [])
            .filter((topic) => topic._ === 'forumTopicDeleted')
            .map((topic) => topic.id)
          );

          this.applyDialogs(messagesForumTopics, peerId, settingsAskedAt, draftsAskedAt);

          if(typeof allMessagesForumTopicsResult?.count === 'number') {
            topicsFolder.count = allMessagesForumTopicsResult.count;
          }

          messagesForumTopics.topics.forEach((forumTopic) => {
            if(isForumTopic(forumTopic as ForumTopic)) {
              promises[forumTopic.id]?.resolve(forumTopic as ForumTopic);
              delete promises[forumTopic.id];
            }
          });

          resolveLeft((encodedTopicId) => deletedServerIds.has(getServerMessageId(encodedTopicId)!));
          return;
        }
      };

      return request().catch((error) => {
        this.log.error('getForumTopicsByID failed, not marking topics deleted', peerId, ids, error);
        resolveLeft(() => false);
      }).then(() => {
        cache.getTopicsPromise = undefined;
        if(cache.getTopicPromises.size) {
          this.getForumTopicById(peerId);
        }
      });
    });

    return promise || getTopicsPromise;
  }

  public setTemporaryForumTopic(topic: ForumTopic) {
    const cache = this.getForumTopicsCache(topic.peerId!);
    cache.temporaryTopics.set(topic.id, topic);

    return () => {
      cache.temporaryTopics.delete(topic.id);
    };
  }

  /** A topic's id as the client keeps it, from the server's: a channel's ids are its own */
  private getForumTopicId(peerId: PeerId, serverTopicId: number) {
    return this.appMessagesIdsManager.generateMessageId(serverTopicId, peerId.isAnyChat() ? peerId.toChatId() : undefined);
  }

  public getForumTopic(peerId: PeerId, topicId: number) {
    const forumTopics = this.forumTopics.get(peerId);
    return forumTopics?.topics?.get(topicId) || forumTopics?.temporaryTopics?.get(topicId);
  }

  public getForumTopicOrReload(peerId: PeerId, topicId: number) {
    const forumTopic = this.getForumTopic(peerId, topicId);
    if(forumTopic) {
      return forumTopic;
    }

    const cache = this.getForumTopicsCache(peerId);
    return cache?.deletedTopics?.has(topicId) ? undefined : this.getForumTopicById(peerId, topicId);
  }

  public processTopics<T extends MaybePromise<{topics: MTForumTopic[], pts?: number}>>(peerId: PeerId, result: T) {
    return callbackify(result, (result) => {
      if('pts' in result && result.pts !== undefined && peerId.isAnyChat()) {
        this.apiUpdatesManager.addChannelState(peerId.toChatId(), result.pts);
      }

      const peer = this.appPeersManager.getOutputPeer(peerId);
      const topics: ForumTopic[] = [];
      for(const topic of result.topics) {
        if(!isForumTopic(topic as ForumTopic)) {
          continue;
        }

        (topic as ForumTopic).peer = peer;
        topic.id = this.appMessagesIdsManager.generateMessageId(topic.id, (peer as Peer.peerChannel).channel_id);
        topics.push(topic as ForumTopic);
      }
      result.topics = topics;

      return result;
    });
  }

  public processTopicsPromise<T extends Promise<Parameters<DialogsStorage['processTopics']>[1]>>(peerId: PeerId, promise: T): T {
    return promise.then((result) => {
      this.processTopics(peerId, result);
      return result;
    }) as any;
  }

  /**
   * The `topics` of a dialogs answer or of a difference: every topic the answer's messages are in, as the server has
   * it now — a short record (of which only the title, the icon, closed and hidden matter here) or `forumTopicDeleted`.
   * They put right a topic whose edit or deletion came by no service message the client saw, as tdesktop's
   * `ApplyResponseTopics` does. Applied once the answer's messages are saved, over any older edit they carried; a
   * topic not loaded here is fetched in full when it is needed. `channelId`: the forum a channel difference is of.
   */
  public applyResponseTopics(topics: MTForumTopic[] | undefined, messages: (Message | undefined)[], channelId?: ChatId) {
    const deletedByPeer: Map<PeerId, number[]> = new Map();
    topics?.forEach((topic) => {
      if(topic._ === 'forumTopic') {
        const peerId = topic.peer ? this.appPeersManager.getPeerId(topic.peer) : channelId?.toPeerId(true);
        if(!peerId) {
          return;
        }

        const topicId = this.getForumTopicId(peerId, topic.id);
        const cached = this.getForumTopic(peerId, topicId);
        if(!cached) {
          return;
        }

        const edit: Parameters<AppMessagesManager['applyForumTopicEdit']>[2] = {};
        if(cached.title !== topic.title) edit.title = topic.title;
        // 0 takes an icon off, as an edit's service message does
        if(String(cached.icon_emoji_id || 0) !== String(topic.icon_emoji_id || 0)) edit.icon_emoji_id = topic.icon_emoji_id || 0;
        if(!!cached.pFlags.closed !== !!topic.pFlags.closed) edit.closed = !!topic.pFlags.closed;
        if(!!cached.pFlags.hidden !== !!topic.pFlags.hidden) edit.hidden = !!topic.pFlags.hidden;
        if(Object.keys(edit).length) {
          this.appMessagesManager.applyForumTopicEdit(peerId, topicId, edit);
        }

        return;
      }

      // the General topic is never deleted: a bot forum's comes so all the same
      if(topic.id === getServerMessageId(GENERAL_TOPIC_ID)) {
        return;
      }

      const peerId = channelId ? channelId.toPeerId(true) : this.getPeerOfResponseTopic(topic.id, messages);
      if(!peerId) {
        return;
      }

      const topicId = this.getForumTopicId(peerId, topic.id);
      let deleted = deletedByPeer.get(peerId);
      if(!deleted) deletedByPeer.set(peerId, deleted = []);
      deleted.push(topicId);
    });

    // * what the topics kept goes in one pass per forum
    deletedByPeer.forEach((topicIds, peerId) => {
      this.markForumTopicsDeleted(peerId, this.getForumTopicsCache(peerId), topicIds);
    });
  }

  /** `deletedTopics` is a permanent in-memory blacklist: only a topic the server answered with as `forumTopicDeleted` goes in, never one an error or a missing record left unknown (a new one may not be queryable by id yet) */
  private markForumTopicsDeleted(peerId: PeerId, cache: ReturnType<DialogsStorage['getForumTopicsCache']>, topicIds: number[]) {
    topicIds.forEach((topicId) => {
      // * a forum not opened yet too: what the topic kept on disk goes, and nothing asks for it again (as tdesktop's
      // * Forum::applyTopicDeleted)
      cache.deletedTopics.add(topicId);
      if(topicId !== GENERAL_TOPIC_ID && cache.topics.has(topicId)) {
        this.dropDialogWithEvent(peerId, topicId);
      }
    });
    if(topicIds.length) {
      this.cachedResults.query = '';
      this.appMessagesManager.deleteKeptOfMessages(peerId, {topics: topicIds});
    }
  }

  /**
   * The forum a deleted topic of a dialogs answer or a difference is in: the one peer whose messages there are in it,
   * by tdesktop's `SinglePeerReferringTo`. A message is in the topic its reply header names when it is flagged as a
   * topic's (`forum_topic`), or when it is the topic's creation or edit, which may come without the flag; a creation
   * with no header is the topic's root itself (`TopicRootFromMessage`).
   */
  private getPeerOfResponseTopic(topicServerId: number, messages: (Message | undefined)[]) {
    let found: PeerId | undefined;
    for(const message of messages as (MyMessage | undefined)[]) {
      // * an empty message of the answer is gone from it once saved
      const peerId = message?.peerId;
      if(!peerId) {
        continue;
      }

      const action = (message as Message.messageService).action?._;
      const isTopicAction = action === 'messageActionTopicCreate' || action === 'messageActionTopicEdit';
      const replyTo = message.reply_to;
      const root = replyTo?._ === 'messageReplyHeader' && (isTopicAction || replyTo.pFlags.forum_topic) ?
        replyTo.reply_to_top_id || replyTo.reply_to_msg_id :
        undefined;
      const topicId = this.getForumTopicId(peerId, topicServerId);
      if((root || (action === 'messageActionTopicCreate' ? message.mid : undefined)) !== topicId) {
        continue;
      }

      if(found && found !== peerId) {
        return;
      }

      found = peerId;
    }

    return found;
  }

  public getForumUnreadCount(peerId: PeerId, ignoreIfAsMessages?: boolean) {
    if(!this.appPeersManager.isForum(peerId)) {
      return;
    }

    if(ignoreIfAsMessages) {
      const dialog = this.getDialogOnly(peerId);
      if(dialog && dialog.pFlags.view_forum_as_messages) {
        return;
      }
    }

    const folder = this.getFolder(peerId);

    const f = folder.dialogs.length >= 20 || this.isDialogsLoaded(peerId) ?
      folder.dialogs.slice(0, 20) :
      callbackify(this.getDialogs({filterId: peerId, limit: 20}), (result) => {
        return result.dialogs;
      });

    return callbackify(f, (dialogs) => {
      assumeType<ForumTopic[]>(dialogs);
      return {
        count: dialogs.reduce((acc, v) => acc + +!!v.unread_count, 0),
        hasUnmuted: dialogs.some((dialog) => dialog.unread_count && this.isDialogUnmuted(dialog))
      };
    });
  }

  public canManageTopic(forumTopic?: ForumTopic) {
    // A newly created topic can be opened before it is present in storage.
    if(!forumTopic) {
      return false;
    }

    if(forumTopic.pFlags.my) {
      return true;
    }

    const peerId = forumTopic.peerId;
    if(!peerId) {
      return false;
    }

    // Note: currently, it doesn't matter if the user can't create the topics inside the botforum. We allow the user to manage the topics anyway.
    if(this.appPeersManager.isBotforum(peerId)) return true;

    if(!peerId.isAnyChat()) return false;

    return this.canManageAllTopics(peerId.toChatId());
  }

  private canManageAllTopics(chatId: ChatId) {
    // * asked of admins only: a member's 'manage_topics' is the right to make topics
    return hasOwnAdminRight(this.appChatsManager.getChat(chatId), 'manage_topics');
  }

  /** One's own topic goes with everything in it: only while it is known whole, short, and holds nothing of others (desktop) */
  private canDeleteMyTopic({peerId, id}: ForumTopic) {
    const slice = this.appMessagesManager.getHistoryStorage(peerId!, id).history.first;
    if(!slice.isEnd(SliceEnd.Both)) {
      return false;
    }

    const mids = slice.filter((mid) => mid !== id);
    return mids.length <= MAX_MESSAGES_TO_DELETE_MY_TOPIC &&
      mids.every((mid) => this.appMessagesManager.getMessageByPeer(peerId!, mid)?.pFlags.out);
  }

  /** What a topic's menu may offer. Pinning takes the admin's right even for one's own topic, deleting takes the right to delete messages */
  public getTopicRights(topic: ForumTopic) {
    const canManage = this.canManageTopic(topic);
    const {peerId} = topic;
    const isChat = !!peerId?.isAnyChat();
    return {
      canManage,
      canPin: canManage && (!isChat || this.canManageAllTopics(peerId!.toChatId())),
      // * one still being made has no id at the server yet
      canDelete: topic.id !== GENERAL_TOPIC_ID && !isTempId(topic.id) && (isChat ?
        this.appChatsManager.hasRights(peerId!.toChatId(), 'delete_messages') || (!!topic.pFlags.my && this.canDeleteMyTopic(topic)) :
        canManage
      )
    };
  }

  public canReopenTopic(peerId: PeerId, threadId: number) {
    const forumTopic = this.getForumTopic(peerId, threadId);
    return !!forumTopic?.pFlags?.closed && this.canManageTopic(forumTopic);
  }

  public getSavedDialogById(peerId: PeerId) {
    let promise = this.savedDialogsPromises.get(peerId);
    if(promise) {
      return promise;
    }

    const myId = this.appPeersManager.peerId;
    promise = this.apiManager.invokeApi('messages.getSavedHistory', {
      peer: this.appPeersManager.getInputPeerById(peerId),
      add_offset: 0,
      hash: 0,
      limit: 1,
      max_id: 0,
      min_id: 0,
      offset_date: 0,
      offset_id: 0
    }).then((messagesMessages) => {
      assumeType<Exclude<MessagesMessages, MessagesMessages.messagesMessagesNotModified>>(messagesMessages);

      if(this.savedDialogsPromises.get(peerId) === promise) {
        this.savedDialogsPromises.delete(peerId);
      }

      this.appMessagesManager.saveApiResult(messagesMessages);

      const messages = messagesMessages.messages;
      const message = messages[0];
      if(!message) {
        this.log('reloaded saved dialog is empty', peerId);
        this.dropDialogOnDeletion(myId, peerId);
        return;
      }

      const pinnedOrder = this.getPinnedOrders(myId);
      const dialog: SavedDialog = {
        _: 'savedDialog',
        peer: this.appPeersManager.getOutputPeer(peerId),
        pFlags: {
          pinned: pinnedOrder.includes(peerId) || undefined
        },
        top_message: message.id || 0
      };

      this.log('saving reloaded saved dialog', peerId);
      this.applyDialogs({
        _: 'messages.savedDialogs',
        dialogs: [dialog]
      });

      return dialog.peerId ? dialog : undefined;
    });
  }

  private handleDialogTogglePinned(dialog: AnyDialog | undefined, pinned: boolean | undefined, folderId: number, peerId: PeerId, savedPeerId?: PeerId) {
    if(dialog) {
      if(!pinned) {
        this.handleDialogUnpinning(dialog, folderId);
      } else {
        dialog.pFlags.pinned = true;
      }

      this.generateIndexForDialog(dialog);
    }

    this.appMessagesManager.scheduleHandleNewDialogs(peerId, dialog ?? savedPeerId);
  }

  public handleDialogsPinned(folderId: number, order: NonNullable<Dialog['peerId'] | ForumTopic['id'] | SavedDialog['savedPeerId']>[]) {
    const isForum = this.isFilterIdForForum(folderId);
    const isSaved = folderId === this.appPeersManager.peerId;
    const isVirtualFolder = isForum || isSaved;
    order = folderId === FOLDER_ID_ALL ?
      this.appCommunitiesManager.sanitizePinnedDialogsOrder(order as PeerId[]) :
      order.slice();
    this.resetPinnedOrder(folderId);
    this.getPinnedOrders(folderId).push(...order);
    this.savePinnedOrders();
    order.reverse();
    const newPinned: {[id: typeof order[0]]: true} = {};
    order.forEach((id) => {
      newPinned[id] = true;

      if(!isVirtualFolder && this.appCommunitiesManager.isCommunity(id as PeerId)) {
        return;
      }

      const peerId = isVirtualFolder ? folderId : id;
      const topicOrSavedId = isVirtualFolder ? id : undefined;

      const dialog = this.getAnyDialog(peerId, topicOrSavedId);
      this.appMessagesManager.scheduleHandleNewDialogs(peerId, dialog);
      if(!dialog) {
        return;
      }

      dialog.pFlags.pinned = true;
      this.generateIndexForDialog(dialog);
    });

    const dialogs = this.getFolderDialogs(folderId, false);
    for(const dialog of dialogs) {
      if(!dialog.pFlags.pinned) {
        break;
      }

      if(!newPinned[getDialogKey(dialog)]) {
        delete dialog.pFlags.pinned;
        this.generateIndexForDialog(dialog);
        this.appMessagesManager.scheduleHandleNewDialogs(dialog.peerId, dialog);
      }
    }

    this.appCommunitiesManager.handlePinnedDialogsOrder(folderId as REAL_FOLDER_ID);
  }

  private onUpdateFolderPeers = (update: Update.updateFolderPeers) => {
    const peers = update.folder_peers;

    peers.forEach((folderPeer) => {
      const {folder_id, peer} = folderPeer;

      const peerId = this.appPeersManager.getPeerId(peer);
      const dialog = this.dropDialogFromFolders(peerId, undefined, true)[0] as Dialog;
      if(dialog) {
        if(dialog.pFlags?.pinned) {
          // Unpin before assigning the destination folder because the pin belongs to the old folder.
          this.handleDialogUnpinning(dialog, dialog.folder_id ?? FOLDER_ID_ALL);
        }

        (dialog as Dialog).folder_id = folder_id as REAL_FOLDER_ID;
        this.generateIndexForDialog(dialog);
        this.pushDialog({dialog});
      }

      this.appMessagesManager.scheduleHandleNewDialogs(peerId, dialog);
    });
  };

  private onUpdateDialogPinned = (update: Update.updateDialogPinned | Update.updateSavedDialogPinned) => {
    if(update._ === 'updateDialogPinned' && update.peer._ === 'dialogPeerCommunity') {
      this.appCommunitiesManager.handleCommunityDialogPinned(
        update.peer.community_id as ChatId,
        !!update.pFlags.pinned,
        (update.folder_id ?? FOLDER_ID_ALL) as REAL_FOLDER_ID
      );
      return;
    }

    if(update.peer._ !== 'dialogPeer') {
      return;
    }

    const peerId = this.appPeersManager.getPeerId(update.peer.peer);
    let dialog: AnyDialog | undefined, folderId: number;
    if(update._ === 'updateDialogPinned') {
      folderId = update.folder_id ?? FOLDER_ID_ALL;
      dialog = this.getDialogOnly(peerId);
    } else {
      folderId = this.appPeersManager.peerId;
      dialog = this.getAnyDialog(this.appPeersManager.peerId, peerId);
    }

    const isSaved = update._ === 'updateSavedDialogPinned';
    // the pin order takes the pin at once, in the order the pins come: a dialog takes its place from it only when indexed later or asked for (getSavedDialogById rebuilds a Saved Messages subdialog's pin from it), and pins of one batch must not swap places meanwhile
    this.togglePinInOrder(folderId, peerId, !!update.pFlags.pinned);

    this.handleDialogTogglePinned(
      dialog,
      update.pFlags.pinned,
      folderId,
      isSaved ? this.appPeersManager.peerId : peerId,
      isSaved ? peerId : undefined
    );
  };

  private onUpdatePinnedForumTopic = (update: Update.updatePinnedForumTopic) => {
    const peerId = this.appPeersManager.getPeerId(update.peer);
    const topic = this.getForumTopic(peerId, this.getForumTopicId(peerId, update.topic_id));
    if(!topic) {
      return;
    }

    this.handleDialogTogglePinned(topic, update.pFlags.pinned, this.getFilterIdForForum(topic), peerId);
  };

  private onUpdatePinnedDialogs = (update: Update.updatePinnedDialogs | Update.updatePinnedSavedDialogs) => {
    const isSaved = update._ === 'updatePinnedSavedDialogs';
    let folderId: number;
    if(isSaved) {
      folderId = this.appPeersManager.peerId;
    } else {
      folderId = update.folder_id ?? FOLDER_ID_ALL;
    }

    if(update.order) {
      const order = update.order.flatMap((peer) => {
        if(peer._ === 'dialogPeer') {
          return [this.appPeersManager.getPeerId(peer.peer)];
        } else if(peer._ === 'dialogPeerCommunity') {
          return [(peer.community_id as ChatId).toPeerId(true)];
        }

        return [];
      });
      this.handleDialogsPinned(folderId, order);
    } else {
      type S = Modify<MessagesSavedDialogs.messagesSavedDialogs, {dialogs: Array<SavedDialog>}>;
      let promise: Promise<{
        result: MessagesPeerDialogs | S,
        cutoffGeneration?: string | number,
        settingsAskedAt?: number,
        draftsAskedAt?: number
      }>;
      if(isSaved) {
        promise = (this.apiManager.invokeApi('messages.getPinnedSavedDialogs') as Promise<S>)
        .then((result) => ({result}));
      } else {
        promise = (async() => {
          for(let attempt = 0; ; ++attempt) {
            const cutoffGeneration = this.appMessagesManager.getChannelAvailableMinIdGeneration();
            const settingsAskedAt = this.appNotificationsManager.getSettingsClock();
            const draftsAskedAt = this.appDraftsManager.getDraftsClock();
            const result = await this.apiManager.invokeApi('messages.getPinnedDialogs', {
              folder_id: folderId
            });
            if(
              cutoffGeneration === this.appMessagesManager.getChannelAvailableMinIdGeneration() ||
              attempt >= CHANNEL_CUTOFF_RETRY_LIMIT
            ) {
              return {result, cutoffGeneration, settingsAskedAt, draftsAskedAt};
            }
          }
        })();
      }

      const communityPinStateTokens = isSaved ?
        undefined :
        this.appCommunitiesManager.captureCommunityPinState();
      promise.then(({result: _result, cutoffGeneration, settingsAskedAt, draftsAskedAt}) => {
        if(
          cutoffGeneration !== undefined &&
          cutoffGeneration !== this.appMessagesManager.getChannelAvailableMinIdGeneration()
        ) {
          this.onUpdatePinnedDialogs(update);
          return;
        }

        let result = _result;
        // a Community whose local pin state changed while this request was in flight outranks the server's view: drop it from the response, then put it back at its current local position
        const changedCommunityIds = communityPinStateTokens ?
          this.appCommunitiesManager.getChangedCommunityIds(
            communityPinStateTokens,
            folderId as REAL_FOLDER_ID
          ) :
          new Set<ChatId>();
        if(changedCommunityIds.size) {
          const peerResult = result as MessagesPeerDialogs;
          result = {
            ...peerResult,
            dialogs: peerResult.dialogs.filter((dialog) => {
              return dialog._ !== 'dialogCommunity' ||
                !changedCommunityIds.has(dialog.community_id.toChatId());
            }),
            chats: peerResult.chats.filter((chat) => {
              return (
                chat._ !== 'community' &&
                chat._ !== 'communityForbidden'
              ) || !changedCommunityIds.has(chat.id.toChatId());
            })
          };
        }

        let order = result.dialogs.flatMap((dialog) => {
          if(dialog._ === 'dialog' || dialog._ === 'savedDialog') {
            return [this.appPeersManager.getPeerId(dialog.peer)];
          } else if(dialog._ === 'dialogCommunity') {
            return [(dialog.community_id as ChatId).toPeerId(true)];
          }

          return [];
        });
        if(changedCommunityIds.size) {
          order = this.appCommunitiesManager.restoreCommunityPinPositions(
            order,
            changedCommunityIds
          );
        }
        this.applyDialogs(result, undefined, settingsAskedAt, draftsAskedAt);

        this.handleDialogsPinned(folderId, order);
      }).catch((err) => this.log.error('pinned dialogs error', err));
    }
  };

  private onUpdatePinnedForumTopics = async(update: Update.updatePinnedForumTopics) => {
    const peerId = this.appPeersManager.getPeerId(update.peer);
    const forumTopics = this.forumTopics.get(peerId);
    if(!forumTopics) {
      return;
    }

    const filterId = peerId;
    if(update.order) {
      const order = update.order.map((topicId) => this.getForumTopicId(peerId, topicId));
      this.handleDialogsPinned(filterId, order);
    } else {
      const limit = await this.apiManager.getLimit('topicPin', true);

      let result: MessagesForumTopics;
      for(let attempt = 0; ; ++attempt) {
        const cutoffGeneration = this.appMessagesManager.getChannelAvailableMinIdGeneration(peerId);
        result = await this.apiManager.invokeApi('messages.getForumTopics', {
          peer: this.appPeersManager.getInputPeerById(peerId),
          limit,
          offset_date: 0,
          offset_id: 0,
          offset_topic: 0
        });
        if(
          cutoffGeneration === this.appMessagesManager.getChannelAvailableMinIdGeneration(peerId) ||
          attempt >= CHANNEL_CUTOFF_RETRY_LIMIT
        ) {
          break;
        }
      }
      this.processTopics(peerId, result);

      const topics = result.topics as ForumTopic[];
      const pinned = topics.filter((topic) => topic.pFlags.pinned);
      this.handleDialogsPinned(filterId, pinned.map((topic) => topic.id));
    }
  };

  private onUpdateChannelViewForumAsMessages = (update: Update.updateChannelViewForumAsMessages) => {
    const peerId = update.channel_id.toPeerId(true);
    const dialog = this.getDialogOnly(peerId);
    if(!dialog) {
      return;
    }

    if(!!dialog.pFlags.view_forum_as_messages === update.enabled) {
      return;
    }

    if(update.enabled) dialog.pFlags.view_forum_as_messages = true;
    else delete dialog.pFlags.view_forum_as_messages;
    this.setDialogToState(dialog);
    this.processChangedUnreadOrUnmuted(peerId);
  };
}
