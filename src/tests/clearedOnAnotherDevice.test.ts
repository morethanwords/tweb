import '@helpers/peerIdPolyfill';
import {AppMessagesManager} from '@appManagers/appMessagesManager';
import {AppMessagesIdsManager} from '@appManagers/appMessagesIdsManager';
import {Message} from '@layer';
import noop from '@helpers/noop';

const peerId = (3 as UserId).toPeerId(false);

const last = (fields: object) => ({
  id: 5,
  pFlags: {},
  peer_id: {_: 'peerUser', user_id: 3},
  date: 1000,
  ...fields
}) as any;

test('a chat cleared on another device is kept with its last message gone and nothing unread: neither comes back after a reload', () => {
  const manager = new AppMessagesManager();
  const dialog = {_: 'dialog', peerId, top_message: 5, unread_count: 2};
  let kept: object | undefined;
  Object.assign(manager as any, {
    messagesStorageByPeerId: {},
    pendingEditingMessages: new Map(),
    rootScope: {dispatchEvent: noop, myId: 1},
    appMessagesIdsManager: new AppMessagesIdsManager(),
    appPeersManager: {isChannel: () => false, isForum: () => false, isBotforum: () => false},
    appGroupCallsManager: {onConferenceInviteMessageEdit: noop},
    dialogsStorage: {
      setDialogToState: () => {
        const message = manager.getHistoryMessagesStorage(peerId).get(5)!;
        kept = {last: message._ === 'message' ? message.message : message.action!._, unread: dialog.unread_count};
      },
      prepareDialogUnreadCountModifying: () => noop,
      processDialogForFilters: noop
    }
  });

  for(const method of [
    'dispatchTonConnectRequest',
    'invalidateRichMessage',
    'forgetAnchoredEphemeralsAtMids',
    'releaseEditedMessageRichMedia',
    'onMessageModification',
    'updateMessageContext',
    'handleEditedMessage',
    'clearSearchCountersCache',
    'modifyCachedMentions'
  ]) {
    vi.spyOn(manager as any, method).mockImplementation(noop);
  }

  vi.spyOn(manager as any, 'getMessagePeer').mockReturnValue(peerId);
  vi.spyOn(manager, 'getDialogOnly').mockReturnValue(dialog as any);
  const storage = manager.getHistoryMessagesStorage(peerId);
  vi.spyOn(manager, 'saveMessages').mockImplementation(((messages: Message.messageService[]) => {
    for(const message of messages) storage.set(5, Object.assign(message, {peerId, mid: 5, clear_history: true as const}));
    return messages;
  }) as any);
  storage.set(5, last({_: 'message', message: 'A secret', peerId, mid: 5}));

  (manager as any).onUpdateEditMessage({
    _: 'updateEditMessage',
    message: last({_: 'messageService', action: {_: 'messageActionHistoryClear'}}),
    pts: 1,
    pts_count: 1
  });

  expect(kept).toEqual({last: 'messageActionHistoryClear', unread: 0});
});
