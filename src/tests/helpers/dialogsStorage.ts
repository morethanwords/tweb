import DialogsStorage from '@lib/storages/dialogs';
import {Dialog as MTDialog} from '@layer';
import {FOLDER_ID_ALL} from '@appManagers/constants';
import makeDialogFilter from '@/tests/helpers/dialogFilter';
import '@helpers/peerIdPolyfill';

/** The date the dialogs storage tests give their chats' top messages, give or take */
export const DIALOG_DATE = 1770733527;

const makeHistoryStorage = () => ({
  history: {
    slice: Object.assign([] as number[], {isEnd: () => false}),
    first: [] as number[],
    unshift: () => {}
  },
  count: 0
});

/** A dialogs storage with the managers it reads stubbed out; `managers` adds methods to them or replaces some */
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
      saveMessages: () => {}
    },
    appDraftsManager: {
      saveDraft: (): any => undefined,
      addMissedDialogs: () => {}
    },
    appNotificationsManager: {
      savePeerSettings: () => {}
    },
    appStateManager: {
      pushToState: () => {}
    },
    apiUpdatesManager: {
      addChannelState: () => {},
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
      getServerTimeOffset: () => 0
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

/** A user's dialog as the server sends it */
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

/**
 * A storage of All Chats whose chats' top messages are of the dates a test gives them (`dates`, by `peerId_mid`):
 * `save` puts a chat in it as a page of the list does, `order` reads its chats from the top
 */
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

  // * `fields`: the rest of the dialog the server sends
  const save = (userId: number, topMessage: number, date: number, options: {keepPlace?: boolean, fields?: Partial<MTDialog.dialog>} = {}) => {
    dates.set(`${userId}_${topMessage}`, date);
    const dialog = makeDialog(userId, {top_message: topMessage, ...options.fields});
    storage.saveDialog({dialog: dialog as any, keepPlace: options.keepPlace});
    return dialog;
  };
  const order = (folderId: number = FOLDER_ID_ALL) => storage.getFolderDialogs(folderId, false).map((dialog) => +dialog.peerId);

  return {storage, dates, save, order};
}

/**
 * `createAllChatsStorage` with the storage's own listeners of the app's events, as it is made (`after`): `listeners`
 * keeps the last one given for each event, for the test to fire
 */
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
