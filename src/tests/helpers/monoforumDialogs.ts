import type {MessagesSavedDialogs, SavedDialog} from '@layer';
import outputPeer from '@/tests/helpers/outputPeer';
import MonoforumDialogsStorage from '@lib/storages/monoforumDialogs';

export function makeMonoforumDialog(childPeerId: PeerId, topMessage: number): SavedDialog.monoForumDialog {
  return {
    _: 'monoForumDialog',
    pFlags: {},
    peer: outputPeer(childPeerId),
    top_message: topMessage,
    read_inbox_max_id: 0,
    read_outbox_max_id: 0,
    unread_count: 0,
    unread_reactions_count: 0
  };
}

export function makeSavedDialogsResult(dialogs: SavedDialog[], count?: number): MessagesSavedDialogs {
  const rest: Omit<MessagesSavedDialogs.messagesSavedDialogs, '_'> = {dialogs, messages: [], chats: [], users: []};
  return count === undefined ?
    {_: 'messages.savedDialogs', ...rest} :
    {_: 'messages.savedDialogsSlice', count, ...rest};
}

const storageManagers = () => ({
  appPeersManager: {isChannel: () => true},
  appMessagesManager: {
    getChannelAvailableMinIdGeneration: () => 0,
    getMessageByPeer: (): any => undefined,
    saveApiResult: () => {}
  },
  appMessagesIdsManager: {generateMessageId: (id: number) => id},
  timeManager: {getServerTimeOffset: () => 0, toServerTime: (time: number) => time},
  rootScope: {dispatchEvent: vi.fn()}
});

export function makeMonoforumDialogsStorage(managers: Record<string, object> = {}) {
  const storage = new MonoforumDialogsStorage();
  const all: Record<string, object> = storageManagers();
  for(const key in managers) {
    all[key] = {...all[key], ...managers[key]};
  }

  Object.assign(storage as any, all);
  return storage;
}
