import {createEffect, createMemo, createRoot, createSignal, untrack} from 'solid-js';
import {createStore, reconcile} from 'solid-js/store';
import indexOfAndSplice from '@helpers/array/indexOfAndSplice';
import rootScope from '@lib/rootScope';
import {FOLDER_ID_ALL, FOLDER_ID_ARCHIVE, REAL_FOLDERS} from '@appManagers/constants';
import type {MyDialogFilter} from '@lib/storages/filters';
import getFolderTabsOrder from '@appManagers/utils/dialogs/getFolderTabsOrder';
import type {ReadingManagers} from '@lib/managers';
import {appSettings} from '@stores/appSettings';

export type StoredFolder = {
  id: number,
  notifications?: {
    count: number,
    muted: boolean
  },
  chatsCount: number | null,
  filter: MyDialogFilter
};

async function getNotificationCountForFilter(filterId: number, managers: ReadingManagers) {
  const {
    unreadUnmutedCount,
    unreadCount,
    unreadMentionsCount
  } = await managers.dialogsStorage.getFolderUnreadCount(filterId);

  const {includeMuted, includeMutedFolders} = appSettings.badgeCounter;
  return {
    // * always in chats, as tdesktop's and Android's tabs: a sum of messages is for the main counter only
    count: (filterId === FOLDER_ID_ALL ? includeMuted : includeMutedFolders) ? unreadCount : unreadUnmutedCount,
    muted: !unreadUnmutedCount && !!unreadCount && !unreadMentionsCount
  };
}

const useFoldersStore = createRoot(() => {
  const [selectedFolderId, _setSelectedFolderId] = createSignal<number>(FOLDER_ID_ALL);
  const [folderItems, setFolderItems] = createStore<StoredFolder[]>([]);
  const getFolderIndex = (folderId: number) => folderItems.findIndex((item) => item.id === folderId);
  const selectedFolderIndex = createMemo(() => getFolderIndex(selectedFolderId()));

  type FolderClickHandler = (index: number, dontAnimate?: boolean) => any;
  let setSelectedFolderId: FolderClickHandler | undefined;
  const [onClick, setOnClick] = createSignal<FolderClickHandler>();

  createEffect(() => {
    setSelectedFolderId = onClick();
  });

  const [joinedFolderId, setJoinedFolderId] = createSignal<number>();
  createEffect(() => {
    const folderId = joinedFolderId();
    const index = folderId === undefined ? -1 : getFolderIndex(folderId);
    if(index === -1) {
      return;
    }

    setJoinedFolderId(undefined);
    untrack(() => setSelectedFolderId?.(index));
  });

  const forgetJoinedFolder = (folderId: number) => {
    if(untrack(joinedFolderId) === folderId) {
      setJoinedFolderId(undefined);
    }
  };

  // events come in bursts while a tab's folder is read from the worker in between: write what comes back onto the tabs as they are then, and only while it is the latest word on its folder (every event and hydration marks it)
  let lastMark = 0;
  const marks = new Map<number, number>();
  const markFolder = (folderId: number) => {
    const mark = ++lastMark;
    marks.set(folderId, mark);
    return mark;
  };

  const isLatestMark = (folderId: number, mark: number | undefined) => marks.get(folderId) === mark;

  // Keep slots for folders whose reads are pending so the server's order survives out-of-order replies.
  let order: number[] = [];
  const sortByOrder = (items: StoredFolder[]) => {
    return items.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
  };

  function updateFolderItem(folderId: number, payload: Partial<StoredFolder>) {
    const idx = getFolderIndex(folderId);
    if(idx === -1) {
      return;
    }

    const folderItem = folderItems[idx];
    setFolderItems(idx, reconcile({...folderItem, ...payload}));
  }

  async function updateFolderNotifications(folderId: number) {
    const mark = marks.get(folderId);
    const notifications = await getNotificationCountForFilter(folderId, rootScope.managers);
    if(isLatestMark(folderId, mark)) {
      updateFolderItem(folderId, {notifications});
    }
  }

  function updateAllFolderNotifications() {
    for(const folderItem of folderItems) {
      if(!folderItem.id) continue;
      updateFolderNotifications(folderItem.id);
    }
  }

  async function makeFolderItemPayload(filter: MyDialogFilter): Promise<StoredFolder> {
    const [notifications, chatsCount] = await Promise.all([
      getNotificationCountForFilter(filter.id, rootScope.managers),
      rootScope.managers.dialogsStorage.getFolderDialogsCount(filter.id)
    ]);

    return {
      id: filter.id,
      notifications: notifications,
      chatsCount: chatsCount || 0,
      filter
    };
  }

  async function updateOrAddFolder(filter: MyDialogFilter) {
    const mark = markFolder(filter.id);
    if(!order.includes(filter.id)) {
      order.push(filter.id);
    }

    const payload = await makeFolderItemPayload(filter);
    if(!isLatestMark(filter.id, mark)) {
      return;
    }

    if(folderItems.some((item) => item.id === filter.id)) {
      updateFolderItem(filter.id, payload);
    } else {
      setFolderItems(sortByOrder([...folderItems, payload]));
    }
  }

  function deleteFolder(filterId: number) {
    // * before anything else: the folder may be on its way in still, and is not to come
    markFolder(filterId);
    indexOfAndSplice(order, filterId);
    forgetJoinedFolder(filterId);

    const items = [...folderItems];
    const existingItemIndex = getFolderIndex(filterId);

    if(existingItemIndex === -1) return;

    items.splice(existingItemIndex, 1);
    setFolderItems(items);

    if(untrack(selectedFolderId) === filterId) {
      setSelectedFolderId?.(0);
    }
  }

  function updateItemsOrder(newOrder: number[]) {
    order = newOrder.filter((folderId) => folderId !== FOLDER_ID_ARCHIVE);
    setFolderItems(sortByOrder([...folderItems]));
  }

  let lastHydrationId = 0;
  let listenersInited = false;
  // the counts a hydration reads are as of its start: folders whose count changed meanwhile are read again once it has written
  let changedWhileReading = new Set<number>();
  let allChangedWhileReading = false;
  async function hydrateFilters(filters: MyDialogFilter[]) {
    const hydrationId = ++lastHydrationId;
    changedWhileReading = new Set();
    allChangedWhileReading = false;
    initNotificationListeners();
    // before the reads start: a folder's event during them marks it, and the hydration's copy is dropped
    if(!listenersInited) {
      listenersInited = true;
      initListeners();
    }

    const folderFilters = getFolderTabsOrder(filters);

    const marked = folderFilters.map((filter) => markFolder(filter.id));
    const hydratedIds = folderFilters.map((filter) => filter.id);
    const leaving = new Map<number, number>();
    for(const folderId of [...order, ...folderItems.map((item) => item.id)]) {
      if(!hydratedIds.includes(folderId) && !leaving.has(folderId)) {
        leaving.set(folderId, markFolder(folderId));
      }
    }

    order = [...hydratedIds, ...leaving.keys()];

    const items = await Promise.all(folderFilters.map(makeFolderItemPayload));
    if(hydrationId !== lastHydrationId) {
      return;
    }

    const gone = new Set<number>();
    leaving.forEach((mark, folderId) => {
      if(isLatestMark(folderId, mark)) {
        gone.add(folderId);
        indexOfAndSplice(order, folderId);
        forgetJoinedFolder(folderId);
      }
    });

    const nextItems = folderItems.filter((item) => !gone.has(item.id));
    items.forEach((item, idx) => {
      if(!isLatestMark(item.id, marked[idx])) {
        return;
      }

      const existingIdx = nextItems.findIndex((nextItem) => nextItem.id === item.id);
      if(existingIdx === -1) {
        nextItems.push(item);
      } else {
        nextItems[existingIdx] = item;
      }
    });

    setFolderItems(sortByOrder(nextItems));

    if(allChangedWhileReading) {
      folderItems.forEach((item) => updateFolderNotifications(item.id));
    } else {
      changedWhileReading.forEach((folderId) => {
        if(getFolderIndex(folderId) !== -1) updateFolderNotifications(folderId);
      });
    }
  }

  // the tab went to another account: whatever is still being read, a hydration included, is for the previous one
  function resetForAccountSwitch() {
    ++lastHydrationId;
    marks.clear();
    order = [];
    setJoinedFolderId(undefined);
    setFolderItems([]);
    _setSelectedFolderId(FOLDER_ID_ALL);
  }

  let notificationListenersInited = false;
  function initNotificationListeners() {
    if(notificationListenersInited) return;
    notificationListenersInited = true;

    rootScope.addEventListener('dialog_flush', ({dialog}) => {
      if(!dialog) return;
      allChangedWhileReading = true;
      updateAllFolderNotifications();
    });

    rootScope.addEventListener('folder_unread', (filter) => {
      if(filter.id < 0) return;
      changedWhileReading.add(filter.id);
      updateFolderNotifications(filter.id);
    });
  }

  function initListeners() {
    const onFilterUpsert = (filter: MyDialogFilter) => {
      if(REAL_FOLDERS.has(filter.id)) return;
      return updateOrAddFolder(filter);
    };

    rootScope.addEventListener('filter_update', onFilterUpsert);
    rootScope.addEventListener('filter_new', onFilterUpsert);

    rootScope.addEventListener('filter_delete', (filter) => {
      deleteFolder(filter.id);
    });

    rootScope.addEventListener('filter_order', (order) => {
      updateItemsOrder(order);
    });

    rootScope.addEventListener('filter_joined', (filter) => {
      if(filter) {
        setJoinedFolderId(filter.id);
      }
    });

    rootScope.addEventListener('premium_toggle', async(isPremium) => {
      if(isPremium) {
        return;
      }

      const folderId = untrack(selectedFolderId);
      const isFolderAvailable = await rootScope.managers.filtersStorage.isFilterIdAvailable(folderId);
      if(!isFolderAvailable && untrack(selectedFolderId) === folderId) {
        setSelectedFolderId?.(FOLDER_ID_ALL);
      }
    });
  }

  return {
    selectedFolderId,
    setSelectedFolderId: _setSelectedFolderId,
    selectedFolderIndex,
    folderItems,
    getFolderIndex,
    hydrateFilters,
    resetForAccountSwitch,
    onClick,
    setOnClick
  };
});

export default function useFolders() {
  return useFoldersStore;
}
