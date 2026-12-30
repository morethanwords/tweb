import DialogsStorage from '@lib/storages/dialogs';
import {Dialog as MTDialog} from '@layer';
import {FOLDER_ID_ALL} from '@appManagers/constants';
import makeDialogFilter from '@/tests/helpers/dialogFilter';
import '@helpers/peerIdPolyfill';

export const DIALOG_DATE = 1770733527;

const makeHistoryStorage = () => ({
  history: {
    slice: Object.assign([] as number[], {isEnd: () => false}),
    first: [] as number[],
    unshift: () => {}
  },
  count: 0
});

export function createDialogsStorage(managers: Record<string, Record<string, any>> = {}) {
  const storage = new DialogsStorage();
  const stubs: Record<string, Record<string, any>> = {
    appPeersManager: {
      isChannel: () => false,
      isBotforum: () => false,
      getPeerId: (peer: any) => peer.user_id ?? -peer.channel_id,
      getPeerSearchText: () => ''
    },
    appUsersManager: {
      isDeleted: () => false
    },
    appChatsManager: {
      getChat: () => ({})
    },
    appMessagesIdsManager: {
      generateMessageId: (id: number) => id
    },
    appMessagesManager: {
      getMessageByPeer: (): any => undefined,
      getHistoryStorage: makeHistoryStorage,
      getHistoryMessagesStorage: () => ({}),
      getMessageFromStorage: (): any => undefined,
      mergeReplyKeyboard: () => false,
      insertChannelJoinedService: () => {},
      scheduleHandleNewDialogs: () => {},
      saveMessages: () => {}
    },
    appCommunitiesManager: {
      handlePinnedDialogsOrder: () => {}
    },
    appDraftsManager: {
      saveDraft: (): any => undefined,
      addMissedDialogs: () => {}
    },
    aiTonesManager: {
      applyDraftChatStyle: () => {}
    },
    appNotificationsManager: {
      savePeerSettings: () => {}
    },
    appStateManager: {
      pushToState: () => {}
    },
    apiUpdatesManager: {
      addChannelState: () => {},
      applyDialogPts: () => {},
      addMultipleEventsListeners: () => {}
    },
    filtersStorage: {
      getFilters: () => ({}),
      testDialogForFilter: () => true
    },
    peersStorage: {
      requestPeer: () => {},
      requestPeersForKey: () => {}
    },
    rootScope: {
      addEventListener: () => {},
      dispatchEvent: () => {}
    },
    timeManager: {
      getServerTimeOffset: () => 0,
      toServerTime: (time: number) => time
    },
    apiManager: {
      getServerTimeOffset: () => Promise.resolve(0)
    },
    storage: {
      set: () => {},
      delete: () => {},
      getCache: () => ({})
    }
  };

  for(const name in managers) {
    stubs[name] = {...stubs[name], ...managers[name]};
  }

  Object.assign(storage as any, stubs);

  (storage as any).clear(true);
  (storage as any).dialogs = {};
  (storage as any).dialogsStorage = {
    prepareDialogUnreadCountModifying: () => () => {}
  };
  return storage;
}

export function makeDialog(userId: number, fields?: Partial<MTDialog.dialog>): MTDialog.dialog {
  return {
    _: 'dialog',
    pFlags: {},
    peer: {_: 'peerUser', user_id: userId},
    top_message: 0,
    read_inbox_max_id: 0,
    read_outbox_max_id: 0,
    unread_count: 0,
    unread_mentions_count: 0,
    unread_reactions_count: 0,
    notify_settings: {_: 'peerNotifySettings'},
    ...fields
  } as any;
}

export function createAllChatsStorage() {
  const dates = new Map<string, number>();
  const storage = createDialogsStorage({
    appMessagesManager: {
      getMessageByPeer: (peerId: PeerId, mid: number) => dates.has(`${peerId}_${mid}`) ?
        {_: 'message', mid, date: dates.get(`${peerId}_${mid}`), pFlags: {}} :
        undefined,
      getDialogUnreadCount: () => 0
    },
    appNotificationsManager: {
      isPeerLocalMuted: () => false
    },
    appPeersManager: {
      isForum: () => false
    },
    filtersStorage: {
      getFilters: () => ({[FOLDER_ID_ALL]: makeDialogFilter(FOLDER_ID_ALL, FOLDER_ID_ALL)}),
      testDialogForFilter: (dialog: any, filter: any) => !filter || dialog.folder_id === filter.id
    }
  });

  const save = (userId: number, topMessage: number, date: number, options: {keepPlace?: boolean, fields?: Partial<MTDialog.dialog>} = {}) => {
    dates.set(`${userId}_${topMessage}`, date);
    const dialog = makeDialog(userId, {top_message: topMessage, ...options.fields});
    storage.saveDialog({dialog: dialog as any, keepPlace: options.keepPlace});
    return dialog;
  };
  const order = (folderId: number = FOLDER_ID_ALL) => storage.getFolderDialogs(folderId, false).map((dialog) => +dialog.peerId!);

  return {storage, dates, save, order};
}

export async function createListeningAllChatsStorage() {
  const chats = createAllChatsStorage();
  const {storage} = chats;
  const listeners = new Map<string, (payload?: any) => void>();
  Object.assign(storage as any, {
    rootScope: {addEventListener: (name: string, listener: () => void) => listeners.set(name, listener), dispatchEvent: () => {}},
    appStateManager: {getState: () => Promise.resolve({pinnedOrders: {}}), pushToState: () => {}},
    appStoragesManager: {loadStorage: () => Promise.resolve({results: [], storage: (storage as any).storage})}
  });
  await (storage as any).after();

  return {...chats, listeners};
}
