import type {DialogFilter, InputChatlist, InputPeer, MessagesDialogFilters, Update, Updates} from '@layer';
import type {Dialog} from '@appManagers/appMessagesManager';
import type {AnyDialog} from '@lib/storages/dialogs';
import forEachReverse from '@helpers/array/forEachReverse';
import copy from '@helpers/object/copy';
import {AppManager} from '@appManagers/manager';
import findAndSplice from '@helpers/array/findAndSplice';
import assumeType from '@helpers/assumeType';
import getFolderTabsOrder, {sortFoldersByPlace} from '@appManagers/utils/dialogs/getFolderTabsOrder';
import {FOLDER_ID_ALL, FOLDER_ID_ARCHIVE, REAL_FOLDERS, REAL_FOLDER_ID, START_LOCAL_ID} from '@appManagers/constants';
import noop from '@helpers/noop';
import makeError from '@helpers/makeError';
import indexOfAndSplice from '@helpers/array/indexOfAndSplice';
import {isDialog} from '@appManagers/utils/dialogs/isDialog';
import isFolderListKnown from '@appManagers/utils/dialogs/isFolderListKnown';

export type MyDialogFilter = Exclude<DialogFilter, DialogFilter.dialogFilterDefault>;

const convertment = [
  ['pinned_peers', 'pinnedPeerIds'],
  ['exclude_peers', 'excludePeerIds'],
  ['include_peers', 'includePeerIds']
] as ['pinned_peers' | 'exclude_peers' | 'include_peers', 'pinnedPeerIds' | 'excludePeerIds' | 'includePeerIds'][];

const PREPENDED_FILTERS = REAL_FOLDERS.size;

// * a shared folder has no excluded chats at all
const OPTIONAL_FILTER_FIELDS = ['color', 'emoticon', 'exclude_peers', 'excludePeerIds'] as const;

const LOCAL_FILTER: DialogFilter.dialogFilter = {
  _: 'dialogFilter',
  pFlags: {},
  id: 0,
  title: {_: 'textWithEntities', text: '', entities: []},
  exclude_peers: [],
  include_peers: [],
  pinned_peers: [],
  excludePeerIds: [],
  includePeerIds: [],
  pinnedPeerIds: []
};

export default class FiltersStorage extends AppManager {
  private filters: {[filterId: string]: MyDialogFilter};
  private filtersArr: Array<MyDialogFilter>;
  private localFilters: {[filterId: string]: MyDialogFilter};
  private localId: number;
  private reloadedPeerIds: Set<PeerId>;
  /** `messages.dialogFilters.tags_enabled`, kept in the state; `undefined` until the server has been asked once. */
  private tagsEnabled: boolean | undefined;
  private filtersSynced: boolean;
  // the folders the state keeps: what the server answers goes over them, never under
  private stateLoaded: Promise<void>;
  // edits of folders on their way, and every change of what the server answers that has been seen: an answer asked for before one may carry the folders as they were, and is not taken
  private editsInFlight = 0;
  private changesSeen = 0;
  private syncAfterEdits: boolean;
  // a folder made while another is on its way would take the same id and overwrite it
  private creatingFilterIds = new Set<number>();
  // whether each was unread as it was opened
  private openedPeerIds: Map<PeerId, boolean> = new Map();

  protected after() {
    this.clear(true);

    this.apiUpdatesManager.addMultipleEventsListeners({
      updateDialogFilter: this.onUpdateDialogFilter,

      updateDialogFilters: this.onUpdateDialogFilters,

      updateDialogFilterOrder: this.onUpdateDialogFilterOrder
    });

    this.rootScope.addEventListener('premium_toggle', () => {
      this.onUpdateDialogFilters({_: 'updateDialogFilters'});
    });

    return this.stateLoaded = this.appStateManager.getState().then((state) => {
      this.tagsEnabled = state.filtersTagsEnabled;
      const stateFiltersArr = state.filtersArr || [];
      if(isFolderListKnown(stateFiltersArr)) {
        this.markServerListKnown();
      }

      const filtersArr = this.prependFilters(stateFiltersArr);
      filtersArr.map((filter) => {
        this.saveDialogFilter(filter, false, true);
      });
    });
  }

  /** ! use it only with saving */
  private prependFilters(filters: DialogFilter[]) {
    filters = filters.slice();

    const allChatsFilter = this.localFilters[FOLDER_ID_ALL];
    const archiveFilter = this.localFilters[FOLDER_ID_ARCHIVE];

    const allChatsFilterIndex = filters.findIndex((filter) => filter._ === 'dialogFilterDefault' || filter.id === FOLDER_ID_ALL);
    if(allChatsFilterIndex !== -1) filters[allChatsFilterIndex] = allChatsFilter;
    else filters.unshift(allChatsFilter);

    findAndSplice(filters, (filter) => (filter as MyDialogFilter).id === FOLDER_ID_ARCHIVE);
    filters.splice(filters[0] === allChatsFilter ? 1 : 0, 0, archiveFilter);

    this.localId = START_LOCAL_ID!;
    filters.forEach((filter) => {
      delete filter.localId;
    });

    return filters;
  }

  private generateLocalFilter(id: REAL_FOLDER_ID) {
    const filter: MyDialogFilter = {...copy(LOCAL_FILTER), id};
    if(id === FOLDER_ID_ALL) {
      filter.pFlags.exclude_archived = true;
    } else if(id === FOLDER_ID_ARCHIVE) {
      filter.pFlags.exclude_unarchived = true;
    }

    if(REAL_FOLDERS.has(id)) {
      filter.pinnedPeerIds = this.dialogsStorage.getPinnedOrders(id);
    }

    return filter;
  }

  public clear = (init?: boolean) => {
    if(!init) {
      this.reloadedPeerIds.clear();
      this.clearFilters();
    } else {
      this.filters = {};
      this.filtersArr = [];
      this.reloadedPeerIds = new Set();
      this.tagsEnabled = undefined;
      this.filtersSynced = false;

      this.localFilters = {};
      for(const filterId of REAL_FOLDERS) {
        this.localFilters[filterId] = this.generateLocalFilter(filterId as REAL_FOLDER_ID);
      }
    }

    this.localId = START_LOCAL_ID!;
  };

  private onUpdateDialogFilter = (update: Update.updateDialogFilter) => {
    ++this.changesSeen;
    if(update.filter) {
      this.saveDialogFilter(update.filter as any);
    } else if(this.filters[update.id]) {
      this.rootScope.dispatchEvent('filter_delete', this.filters[update.id]);
      delete this.filters[update.id];
      findAndSplice(this.filtersArr, (filter) => (filter as DialogFilter.dialogFilter).id === update.id);
    }

    this.pushToState();
  };

  private onUpdateDialogFilters = (update: Update.updateDialogFilters) => {
    ++this.changesSeen;
    this.reloadDialogFilters();
  };

  private reloadDialogFilters(fetched?: MessagesDialogFilters) {
    const oldFilters = copy(this.filters);

    return this.getDialogFilters(true, fetched).then((filters) => {
      for(const _filterId in oldFilters) {
        const filterId = +_filterId;
        if(!filters.find((filter) => filter.id === filterId)) {
          this.onUpdateDialogFilter({_: 'updateDialogFilter', id: filterId});
        }
      }

      this.onUpdateDialogFilterOrder({_: 'updateDialogFilterOrder', order: filters.map((filter) => filter.id)});
    });
  }

  private onUpdateDialogFilterOrder = (update: Update.updateDialogFilterOrder) => {
    ++this.changesSeen;

    // an order naming a folder this client does not have (an updateDialogFilter missed, it has no pts) is not its list any more: the folders are asked for again, as tdesktop does (applyOrder -> load)
    if(update.order.some((filterId) => !this.filters[filterId])) {
      this.onUpdateDialogFilters({_: 'updateDialogFilters'});
      return;
    }

    const order = update.order.slice();
    if(!this.rootScope.premium && indexOfAndSplice(order, FOLDER_ID_ALL) !== undefined) {
      order.unshift(FOLDER_ID_ALL);
    }

    if(!order.includes(FOLDER_ID_ARCHIVE)) {
      order.splice(order[0] === FOLDER_ID_ALL ? 1 : 0, 0, FOLDER_ID_ARCHIVE);
    }

    this.localId = START_LOCAL_ID!;
    order.forEach((filterId) => {
      const filter = this.filters[filterId];
      delete filter.localId;
      this.setLocalId(filter);
    });

    this.rootScope.dispatchEvent('filter_order', order);

    this.pushToState();
  };

  private pushToState() {
    this.appStateManager.pushToState('filtersArr', this.filtersArr);
  }

  public testDialogForFilter(dialog: AnyDialog, filter?: MyDialogFilter) {
    if(!filter || !isDialog(dialog)) {
      return true;
    }

    const {peerId} = dialog;
    if(peerId === undefined) {
      return false;
    }

    if(REAL_FOLDERS.has(filter.id)) {
      return dialog.folder_id === filter.id && this.dialogsStorage.canSaveDialog(peerId, dialog);
    }

    if(!this.appMessagesManager.getDialogOnly(peerId)) {
      return false;
    }

    if((filter as DialogFilter.dialogFilter).excludePeerIds?.includes(peerId)) {
      return false;
    }

    if((filter as DialogFilter.dialogFilter).includePeerIds?.includes(peerId)) {
      return true;
    }

    const pFlags = (filter as DialogFilter.dialogFilter).pFlags;

    if(!pFlags) {
      return true;
    }

    if(pFlags.exclude_archived && dialog.folder_id === FOLDER_ID_ARCHIVE) {
      return false;
    }

    if(pFlags.exclude_read && !this.openedPeerIds.get(peerId) && !this.isUnreadOrMentioned(dialog)) {
      return false;
    }

    if(pFlags.exclude_muted && this.appNotificationsManager.isPeerLocalMuted({peerId}) && !dialog.unread_mentions_count) {
      return false;
    }

    if(this.appPeersManager.isAnyChat(peerId)) {
      if(pFlags.broadcasts && this.appPeersManager.isBroadcast(peerId)) {
        return true;
      }

      if(pFlags.groups && this.appPeersManager.isAnyGroup(peerId)) {
        return true;
      }
    } else {
      const userId = peerId.toUserId();

      if(this.appUsersManager.isBot(userId)) {
        return !!pFlags.bots;
      }

      if(pFlags.non_contacts && !this.appUsersManager.isContact(userId)) {
        return true;
      }

      if(pFlags.contacts && this.appUsersManager.isContact(userId)) {
        return true;
      }
    }

    return false;
  }

  private isUnreadOrMentioned(dialog: Dialog) {
    return !!dialog.unread_mentions_count || this.appMessagesManager.isDialogUnread(dialog);
  }

  /** The chats shown in the tabs of the account: one that was unread stays in the folders without read chats till it is closed (tdesktop's `History::setFakeUnreadWhileOpened`) */
  public setOpenedPeerIds(peerIds: PeerId[]) {
    const was = this.openedPeerIds;
    this.openedPeerIds = new Map(peerIds.map((peerId) => {
      const dialog = this.appMessagesManager.getDialogOnly(peerId);
      return [peerId, was.get(peerId) ?? (!!dialog && this.isUnreadOrMentioned(dialog))];
    }));
    was.forEach((wasUnread, peerId) => {
      if(wasUnread && !this.openedPeerIds.has(peerId)) this.dialogsStorage.processChangedUnreadOrUnmuted(peerId);
    });
  }

  public testDialogForFilterId(dialog: Dialog, filterId: number) {
    return this.testDialogForFilter(dialog, this.filters[filterId]);
  }

  public getFilter(filterId: number) {
    return this.filters[filterId];
  }

  public getFilters() {
    return this.filters;
  }

  public clearFilters() {
    // * the folders kept are the server's word no more: All alone is not, until they come again (`markServerListKnown`)
    delete (this.localFilters[FOLDER_ID_ALL] as DialogFilter.dialogFilter).serverListKnown;
    const allChatsFilter = this.filters[FOLDER_ID_ALL] as DialogFilter.dialogFilter;
    if(allChatsFilter) {
      delete allChatsFilter.serverListKnown;
      this.pushToState();
    }

    const filters = this.getFilters();
    for(const filterId in filters) {
      if(REAL_FOLDERS.has(+filterId)) {
        continue;
      }

      this.onUpdateDialogFilter({
        _: 'updateDialogFilter',
        id: +filterId
      });
    }
  }

  public toggleDialogPin(peerId: PeerId, filterId: number) {
    const pinned = !this.filters[filterId]?.pinnedPeerIds?.includes(peerId);
    return this.toggleDialogsPin(filterId, [peerId], pinned);
  }

  /** Both halves are rewritten (`pinned_peers` and the `pinnedPeerIds` the dialog indexes come from); the local `filter_update` goes out before the request and goes back if the folder does not take the edit. */
  private setFilterPinnedPeers(filter: MyDialogFilter, peerIds: PeerId[]) {
    const previous = (filter.pinnedPeerIds ?? []).slice();
    const inputPeers = new Map(previous.map((peerId, idx) => [peerId, filter.pinned_peers[idx]]));

    const apply = (peerIds: PeerId[]) => {
      // * in place: `pinnedPeerIds` is a non numerable property of the stored filter
      const currentPinnedPeerIds = filter.pinnedPeerIds ??= [];
      currentPinnedPeerIds.splice(0, currentPinnedPeerIds.length, ...peerIds);
      filter.pinned_peers.splice(
        0,
        filter.pinned_peers.length,
        ...peerIds.map((peerId) => inputPeers.get(peerId) ?? this.appPeersManager.getInputPeerById(peerId))
      );

      this.rootScope.dispatchEvent('filter_update', filter);
    };

    apply(peerIds);

    return this.updateDialogFilter(filter).then(noop, (err) => {
      if(this.filters[filter.id] === filter) {
        apply(previous);
      }
      throw err;
    });
  }

  /** `order` has to be exactly the set the folder holds: a reorder computed against another set is not about this folder (tdesktop drops the save too). */
  public reorderPinnedDialogs(filterId: number, order: PeerId[]) {
    const filter = this.filters[filterId];
    if(!filter) {
      return Promise.reject(makeError('PINNED_DIALOGS_CHANGED'));
    }

    const pinned = new Set(filter.pinnedPeerIds);
    const reordered = order.filter((peerId) => pinned.has(peerId));
    if(reordered.length !== pinned.size) {
      return Promise.reject(makeError('PINNED_DIALOGS_CHANGED'));
    }

    return this.setFilterPinnedPeers(filter, reordered);
  }

  /** One edit instead of a round trip and a full rewrite per chat. `peerIds` in visual order, topmost first: new pins go above the folder's own, in the order selected. */
  public async toggleDialogsPin(filterId: number, peerIds: PeerId[], pinned: boolean) {
    const folder = this.filters[filterId];
    if(!folder) {
      throw makeError('PINNED_DIALOGS_CHANGED');
    }

    const limit = pinned ? await this.apiManager.getLimit('folderPeers') : 0;
    // after the limit is known: the folder may have been edited while the app config was loading
    const filter = this.filters[filterId];
    if(filter !== folder) {
      throw makeError('PINNED_DIALOGS_CHANGED');
    }

    const changing = new Set(peerIds);
    const currentPinnedPeerIds = filter.pinnedPeerIds || [];
    const rest = currentPinnedPeerIds.filter((peerId) => !changing.has(peerId));
    const pinnedPeerIds = pinned ? [...peerIds, ...rest] : rest;
    // the limit is of the chats the folder would end up with (tdesktop's `pinnedChatsLimit`), so the change is whole or not at all; a folder already over it (it was lowered) still takes a pin of a chat it holds
    if(pinned) {
      const held = new Set([...(filter.includePeerIds || []), ...currentPinnedPeerIds]);
      const total = new Set([...held, ...peerIds]).size;
      if(total > held.size && total > limit) {
        throw makeError('PINNED_DIALOGS_TOO_MUCH');
      }
    }

    return this.setFilterPinnedPeers(filter, pinnedPeerIds);
  }

  public createDialogFilter(filter: MyDialogFilter, prepend?: boolean) {
    const maxId = Math.max(1, ...Object.keys(this.filters).map((i) => +i), ...this.creatingFilterIds);
    filter = copy(filter);
    const id = filter.id = maxId + 1;
    this.creatingFilterIds.add(id);
    const promise = this.updateDialogFilter(filter, undefined, prepend);
    const release = () => this.creatingFilterIds.delete(id);
    promise.then(release, release);
    return promise;
  }

  public updateDialogFilter(filter: MyDialogFilter, remove = false, prepend = false) {
    return this.trackEdit(this.apiManager.invokeApi('messages.updateDialogFilter', {
      id: filter.id,
      filter: remove ? undefined : this.getOutputDialogFilter(filter)
    }).then(() => {
      this.onUpdateDialogFilter({
        _: 'updateDialogFilter',
        id: filter.id,
        filter: remove ? undefined : filter as any
      });

      if(prepend) {
        const order = this.getOrderedFolderTabIds();
        indexOfAndSplice(order, filter.id);
        order.splice(order[0] === FOLDER_ID_ALL ? 1 : 0, 0, filter.id);
        this.onUpdateDialogFilterOrder({
          _: 'updateDialogFilterOrder',
          order
        });

        // * and on the server, which puts a new folder last, as Android sends it (FilterCreateActivity, atBegin)
        this.sendDialogFiltersOrder(this.getServerFiltersOrder(order)).catch(noop);
      }

      return filter;
    }));
  }

  public updateDialogFiltersOrder(order: number[]) {
    order = this.getServerFiltersOrder(order);
    return this.sendDialogFiltersOrder(order).then(() => {
      this.onUpdateDialogFilterOrder({
        _: 'updateDialogFilterOrder',
        order
      });
    });
  }

  private getServerFiltersOrder(order: number[]) {
    return this.rootScope.premium ? order : order.filter((filterId) => filterId !== FOLDER_ID_ALL);
  }

  private sendDialogFiltersOrder(order: number[]) {
    return this.trackEdit(this.apiManager.invokeApi('messages.updateDialogFiltersOrder', {order}));
  }

  private trackEdit<T>(promise: Promise<T>) {
    ++this.editsInFlight;
    ++this.changesSeen;
    const settle = () => {
      ++this.changesSeen;
      if(--this.editsInFlight || !this.syncAfterEdits) {
        return;
      }

      this.syncAfterEdits = false;
      this.syncWithServer().catch(this.onSyncFailed);
    };

    promise.then(settle, settle);
    return promise;
  }

  /** The folder as the server takes it (as tdesktop's ChatFilter::tl): the pinned chats in `pinned_peers` only, out of a copy: the kept folder keeps including them, which is how its chat list finds them. */
  public getOutputDialogFilter(filter: MyDialogFilter) {
    const c = copy(filter);
    this.filterIncludedPinnedPeers(c);
    return c;
  }

  private filterIncludedPinnedPeers(filter: MyDialogFilter) {
    const {includePeerIds, pinnedPeerIds} = filter;
    if(!includePeerIds || !pinnedPeerIds) {
      return;
    }

    forEachReverse(includePeerIds, (peerId, idx) => {
      if(pinnedPeerIds.includes(peerId)) {
        filter.include_peers.splice(idx, 1);
        includePeerIds.splice(idx, 1);
      }
    });
  }

  private isPeerUnresolved(inputPeer: InputPeer) {
    const peerId = this.appPeersManager.getPeerId(inputPeer);
    return !this.reloadedPeerIds.has(peerId) && !this.appMessagesManager.getDialogOnly(peerId);
  }

  public hasUnresolvedPeerIds(
    filterId: number,
    type: 'pinned_peers' | 'include_peers' | 'exclude_peers' = 'pinned_peers'
  ) {
    const peers = (this.getFilter(filterId) as DialogFilter.dialogFilter)?.[type];
    return !!peers?.some((inputPeer) => this.isPeerUnresolved(inputPeer));
  }

  public reloadMissingPeerIds(
    filterId: number,
    type: 'pinned_peers' | 'include_peers' | 'exclude_peers' = 'pinned_peers'
  ) {
    const filter = this.getFilter(filterId);
    const peers = (filter as DialogFilter.dialogFilter)?.[type];
    if(!peers?.length) {
      return;
    }

    const reloadDialogs = peers.filter((inputPeer) => this.isPeerUnresolved(inputPeer));

    if(!reloadDialogs.length) {
      return;
    }

    const reloadPromises = reloadDialogs.map((inputPeer) => {
      const peerId = this.appPeersManager.getPeerId(inputPeer);
      const promise = this.appMessagesManager.reloadConversation(inputPeer)
      .then((dialog) => {
        this.reloadedPeerIds.add(peerId);

        return dialog ? undefined : peerId;
      });

      return promise;
    });

    const reloadPromise = Promise.all(reloadPromises).then((missingPeerIds) => {
      missingPeerIds = missingPeerIds.filter(Boolean);
      if(!missingPeerIds.length) {
        return;
      }
    });

    return reloadPromise;
  }

  private getKeptFilters() {
    return sortFoldersByPlace(Object.values(this.filters));
  }

  private getOrderedFolderTabIds() {
    return getFolderTabsOrder(Object.values(this.filters)).map((filter) => filter.id);
  }

  public async getDialogFilters(overwrite = false, fetched?: MessagesDialogFilters): Promise<MyDialogFilter[]> {
    if(Object.keys(this.filters).length > PREPENDED_FILTERS && !overwrite) {
      return this.getKeptFilters();
    }

    const messagesDialogFilters = fetched ?? await this.fetchDialogFilters();
    const prepended = this.prependFilters(messagesDialogFilters.filters);
    return prepended.map((filter) => this.saveDialogFilter(filter, overwrite)).filter(Boolean);
  }

  /** `getDialogFilters()`, and the kept ones when the server refuses (as tdesktop's load): only for the start, a list taken for the server's elsewhere could lack folders and a folder made then could take one's id. */
  public getDialogFiltersToStart() {
    return this.getDialogFilters().catch(() => this.getKeptFilters());
  }

  private fetchDialogFilters() {
    return this.apiManager.invokeApiSingle('messages.getDialogFilters').then((dialogFilters) => {
      this.applyServerFiltersMeta(dialogFilters);
      return dialogFilters;
    });
  }

  private applyServerFiltersMeta(dialogFilters: MessagesDialogFilters) {
    // * the server may name All chats at the place it was given with Premium: without it that can no longer be changed, and All chats is first (as in TDLib and tdesktop)
    if(!this.rootScope.premium) {
      const {filters} = dialogFilters;
      const allChats = findAndSplice(filters, (filter) => filter._ === 'dialogFilterDefault');
      if(allChats) filters.unshift(allChats);
    }

    this.setTagsEnabled(!!dialogFilters.pFlags?.tags_enabled);
    this.markServerListKnown();
  }

  /** The list kept is the server's word now, not what a start puts in (All and the archive); marked on All's folder so the mark goes with the list. */
  private markServerListKnown() {
    const allChatsFilter = this.localFilters[FOLDER_ID_ALL] as DialogFilter.dialogFilter;
    if(allChatsFilter.serverListKnown) {
      return;
    }

    allChatsFilter.serverListKnown = true;
    if(this.filters[FOLDER_ID_ALL]) {
      (this.filters[FOLDER_ID_ALL] as DialogFilter.dialogFilter).serverListKnown = true;
      this.pushToState();
    }
  }

  /** Asked for once a session, as every other client does on start: changes made on another device while this was closed reach it only so, with whether the tags are on. The chat list asks once it listens to the folders' events, through which the answer reaches the screen. */
  public syncDialogFilters() {
    if(this.filtersSynced) {
      return;
    }

    this.filtersSynced = true;
    this.stateLoaded.then(() => this.syncWithServer()).catch(this.onSyncFailed);
  }

  private onSyncFailed = () => {
    this.filtersSynced = false;
  };

  /** An answer that crossed an edit of a folder may have it as it was before: it is asked for again once the edits are done. */
  private async syncWithServer(): Promise<void> {
    const changesSeen = this.changesSeen;
    const fetched = await this.apiManager.invokeApiSingle('messages.getDialogFilters');
    if(this.editsInFlight) {
      this.syncAfterEdits = true;
      return;
    }

    if(this.changesSeen !== changesSeen) {
      return this.syncWithServer();
    }

    this.applyServerFiltersMeta(fetched);
    if(!this.isKeptAsServer(fetched.filters)) {
      return this.reloadDialogFilters(fetched);
    }
  }

  private isKeptAsServer(serverFilters: DialogFilter[]) {
    const keptIds = this.getOrderedFolderTabIds();
    const serverIds = serverFilters.map((filter) => filter._ === 'dialogFilterDefault' ? FOLDER_ID_ALL : filter.id);
    if(!serverIds.includes(FOLDER_ID_ALL)) {
      serverIds.unshift(FOLDER_ID_ALL);
    }

    if(keptIds.join() !== serverIds.join()) {
      return false;
    }

    const peerIds = (peers: InputPeer[]) => (peers || []).map((peer) => this.appPeersManager.getPeerId(peer)).join();
    const flags = (pFlags: object) => Object.keys(pFlags || {}).filter((key) => (pFlags as any)[key]).sort().join();
    return serverFilters.every((server) => {
      if(server._ === 'dialogFilterDefault') {
        return true;
      }

      const kept = this.getOutputDialogFilter(this.filters[server.id]) as DialogFilter.dialogFilter;
      return kept._ === server._ &&
        JSON.stringify(kept.title) === JSON.stringify(server.title) &&
        kept.emoticon === server.emoticon &&
        kept.color === server.color &&
        flags(kept.pFlags) === flags(server.pFlags) &&
        (kept.pinnedPeerIds || []).join() === peerIds(server.pinned_peers) &&
        (kept.includePeerIds || []).join() === peerIds(server.include_peers) &&
        (kept.excludePeerIds || []).join() === peerIds((server as DialogFilter.dialogFilter).exclude_peers);
    });
  }

  private setTagsEnabled(enabled: boolean) {
    if(this.tagsEnabled === enabled) {
      return;
    }

    ++this.changesSeen;
    this.tagsEnabled = enabled;
    this.appStateManager.pushToState('filtersTagsEnabled', enabled);
  }

  /** The switch is Premium's: the server takes it from a Premium account only, and tags of an account without it stay hidden whatever the flag says (`useFolderTagsShown`). */
  public async toggleDialogFilterTags(enabled: boolean) {
    await this.apiManager.invokeApi('messages.toggleDialogFilterTags', {enabled});
    this.setTagsEnabled(enabled);

    // asked for again once the tags are on, as Android does: the colours may have come with the switch
    if(enabled) {
      this.onUpdateDialogFilters({_: 'updateDialogFilters'});
    }
  }

  public getSuggestedDialogsFilters() {
    return this.apiManager.invokeApi('messages.getSuggestedDialogFilters');
  }

  public saveDialogFilter(filter: DialogFilter, update = true, silent?: boolean) {
    if(filter._ === 'dialogFilterDefault') {
      filter = this.localFilters[FOLDER_ID_ALL];
    }

    assumeType<MyDialogFilter>(filter);
    if(!REAL_FOLDERS.has(filter.id)) {
      convertment.forEach(([from, to]) => {
        const arrayFrom = (filter as DialogFilter.dialogFilter)[from];
        if(!arrayFrom) return;
        (filter as DialogFilter.dialogFilter)[to] = arrayFrom.map((peer) => this.appPeersManager.getPeerId(peer));
      });

      this.filterIncludedPinnedPeers(filter);

      filter.include_peers = filter.pinned_peers.concat(filter.include_peers);
      filter.includePeerIds = (filter.pinnedPeerIds || []).concat(filter.includePeerIds || []);
    }

    const oldFilter = this.filters[filter.id];
    if(oldFilter) {
      // a flag the folder no longer has is a field the new one leaves out, and merging would keep the old value: a colour taken off would go on tagging its chats
      for(const key of OPTIONAL_FILTER_FIELDS) {
        if(!(key in filter)) {
          delete (oldFilter as Partial<DialogFilter.dialogFilter>)[key];
        }
      }

      // the folder's place is this storage's own: a copy read earlier (an edit screen's) may hold a place a reorder since gave another folder, and two folders of one place share the index of their chats
      const {localId} = oldFilter;
      filter = Object.assign(oldFilter, filter);
      filter.localId = localId;
    } else {
      this.filters[filter.id] = filter;
    }

    this.setLocalId(filter);

    if(!silent) {
      ++this.changesSeen;
      if(update) {
        this.rootScope.dispatchEvent('filter_update', filter);
      } else if(!oldFilter) {
        this.rootScope.dispatchEvent('filter_new', filter);
      }
    }

    return filter;
  }

  private setLocalId(filter: MyDialogFilter) {
    if(filter.localId !== undefined) {
      if(filter.localId >= this.localId) {
        this.localId = filter.localId + 1;
      }
    } else {
      filter.localId = this.localId++ as MyDialogFilter['localId'];
      findAndSplice(this.filtersArr, (_filter) => _filter.id === filter.id);
      this.filtersArr.push(filter);
      this.pushToState();
    }
  }

  public async isFilterIdAvailable(filterId: number): Promise<boolean | undefined> {
    if(REAL_FOLDERS.has(filterId)) {
      return true;
    }

    await this.getDialogFilters();
    if(!this.filtersArr.some((filter) => filter.id === filterId)) {
      return;
    }

    const limit = await this.apiManager.getLimit('folders');
    const isFolderAvailable = this.filtersArr
    .filter((filter) => !REAL_FOLDERS.has(filter.id))
    .slice(0, limit)
    .some((filter) => filter.id === filterId);

    return isFolderAvailable;
  }

  public getChatlistInput(id: number): InputChatlist {
    return {
      _: 'inputChatlistDialogFilter',
      filter_id: id
    };
  }

  /** @param filter should be client-generated */
  public exportChatlistInvite(filter: DialogFilter.dialogFilterChatlist) {
    return this.apiManager.invokeApiSingleProcess({
      method: 'chatlists.exportChatlistInvite',
      params: {
        chatlist: this.getChatlistInput(filter.id),
        title: filter.title.text,
        peers: filter.include_peers
      },
      processResult: (exportedChatlistInvite) => {
        this.saveDialogFilter(exportedChatlistInvite.filter);
        return exportedChatlistInvite;
      }
    });
  }

  public deleteExportedInvite(id: number, slug: string) {
    return this.apiManager.invokeApiSingleProcess({
      method: 'chatlists.deleteExportedInvite',
      params: {
        chatlist: this.getChatlistInput(id),
        slug
      }
    });
  }

  /** The link's chats only: its name stays what it is, as tdesktop edits them (edit_filter_links.cpp, `f_peers` alone). */
  public editExportedInvite(id: number, slug: string, peerIds: PeerId[]) {
    // * as the folder names them: the id alone does not tell a channel not loaded here from a basic group
    const inputPeers = new Map(this.getFilter(id).include_peers.map((inputPeer) => [this.appPeersManager.getPeerId(inputPeer), inputPeer]));
    return this.apiManager.invokeApi('chatlists.editExportedInvite', {
      chatlist: this.getChatlistInput(id),
      slug,
      peers: peerIds.map((peerId) => inputPeers.get(peerId) ?? this.appPeersManager.getInputPeerById(peerId))
    });
  }

  public getExportedInvites(id: number) {
    const filter = this.getFilter(id);
    if(filter?._ === 'dialogFilter') {
      return Promise.reject(makeError('FILTER_NOT_SUPPORTED'));
    }

    return this.apiManager.invokeApiSingleProcess({
      method: 'chatlists.getExportedInvites',
      params: {
        chatlist: this.getChatlistInput(id)
      },
      processResult: (exportedInvites) => {
        this.appUsersManager.saveApiUsers(exportedInvites.users);
        this.appChatsManager.saveApiChats(exportedInvites.chats);
        return exportedInvites.invites;
      }
    });
  }

  public checkChatlistInvite(slug: string) {
    return this.apiManager.invokeApiSingleProcess({
      method: 'chatlists.checkChatlistInvite',
      params: {slug},
      processResult: (chatlistInvite) => {
        this.appUsersManager.saveApiUsers(chatlistInvite.users);
        this.appChatsManager.saveApiChats(chatlistInvite.chats);
        return chatlistInvite;
      }
    });
  }

  public joinChatlistInvite(slug: string, peerIds: PeerId[]) {
    return this.apiManager.invokeApiSingleProcess({
      method: 'chatlists.joinChatlistInvite',
      params: {
        slug,
        peers: peerIds.map((peerId) => this.appPeersManager.getInputPeerById(peerId))
      },
      processResult: (updates) => {
        this.apiUpdatesManager.processUpdateMessage(updates);
        const update = (updates as Updates.updates).updates.find((update) => update._ === 'updateDialogFilter') as Update.updateDialogFilter;
        return update.id;
      }
    });
  }

  public getChatlistUpdates(id: number) {
    const filter = this.getFilter(id);
    if(filter?._ !== 'dialogFilterChatlist') {
      return Promise.reject(makeError('FILTER_NOT_SUPPORTED'));
    }

    const time = Date.now();
    return this.apiManager.invokeApiSingleProcess({
      method: 'chatlists.getChatlistUpdates',
      params: {
        chatlist: this.getChatlistInput(id)
      },
      processResult: (chatlistUpdates) => {
        this.appUsersManager.saveApiUsers(chatlistUpdates.users);
        this.appChatsManager.saveApiChats(chatlistUpdates.chats);

        const filter = this.getFilter(id);
        if(filter?._ === 'dialogFilterChatlist') {
          filter.updatedTime = time;
          this.pushToState();
        }

        return chatlistUpdates;
      }
    });
  }

  public joinChatlistUpdates(id: number, peerIds: PeerId[]) {
    return this.apiManager.invokeApiSingleProcess({
      method: 'chatlists.joinChatlistUpdates',
      params: {
        chatlist: this.getChatlistInput(id),
        peers: peerIds.map((peerId) => this.appPeersManager.getInputPeerById(peerId))
      },
      processResult: (updates) => {
        this.apiUpdatesManager.processUpdateMessage(updates);
      }
    });
  }

  public hideChatlistUpdates(id: number) {
    return this.apiManager.invokeApiSingle('chatlists.hideChatlistUpdates', {
      chatlist: this.getChatlistInput(id)
    });
  }

  public getLeaveChatlistSuggestions(id: number) {
    return this.apiManager.invokeApiSingle('chatlists.getLeaveChatlistSuggestions', {
      chatlist: this.getChatlistInput(id)
    });
  }

  public leaveChatlist(id: number, peerIds: PeerId[]) {
    return this.apiManager.invokeApiSingleProcess({
      method: 'chatlists.leaveChatlist',
      params: {
        chatlist: this.getChatlistInput(id),
        peers: peerIds.map((peerId) => this.appPeersManager.getInputPeerById(peerId))
      },
      processResult: (updates) => {
        this.apiUpdatesManager.processUpdateMessage(updates);
      }
    });
  }
}
