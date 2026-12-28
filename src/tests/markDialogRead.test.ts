import '@helpers/peerIdPolyfill';
import {AppMessagesManager} from '@appManagers/appMessagesManager';

const peerId = (77 as ChatId).toPeerId(true);

function setup(fields: Record<string, unknown> = {}) {
  const manager = new AppMessagesManager();
  const dialog = {_: 'dialog', peerId, pFlags: {unread_mark: true}, unread_count: 5, top_message: 10, ...fields} as any;
  const invokeApi = vi.fn().mockResolvedValue(true);
  Object.assign(manager as any, {
    apiManager: {invokeApi},
    appPeersManager: {
      isForum: () => false,
      getInputDialogPeerById: () => ({_: 'inputDialogPeer'}),
      getDialogPeer: () => ({_: 'dialogPeer', peer: {_: 'peerChannel', channel_id: 77}})
    }
  });
  vi.spyOn(manager, 'getDialogOnly').mockReturnValue(dialog);
  vi.spyOn(manager as any, 'onUpdateDialogUnreadMark').mockImplementation(() => {});
  const readHistory = vi.spyOn(manager, 'readHistory').mockResolvedValue(undefined as any);
  const readMentions = vi.spyOn(manager, 'readMentions').mockResolvedValue(true);
  const unmarked = () => invokeApi.mock.calls.map(([method]) => method);
  return {manager, readHistory, readMentions, unmarked};
}

describe('a chat marked as unread, with messages that came after', () => {
  test('opened, loses the mark and has nothing read', async() => {
    const {manager, readHistory, unmarked} = setup();
    await manager.markDialogUnread({peerId, read: true, markOnly: true});
    expect(unmarked()).toEqual(['messages.markDialogUnread']);
    expect(readHistory).not.toHaveBeenCalled();
  });

  test('marked as read, is read whole', async() => {
    const {manager, readHistory, unmarked} = setup();
    await manager.markDialogUnread({peerId, read: true});
    expect(unmarked()).toEqual(['messages.markDialogUnread']);
    expect(readHistory).toHaveBeenCalledWith(expect.objectContaining({peerId, maxId: 10}));
  });
});

describe('a chat with unread mentions, marked as read', () => {
  test('has them read too', async() => {
    const {manager, readMentions} = setup({unread_mentions_count: 2});
    await manager.markDialogUnread({peerId, read: true});
    expect(readMentions).toHaveBeenCalledWith(peerId);
  });

  test('has them read when the mark is all that is unread', async() => {
    const {manager, readHistory, readMentions, unmarked} = setup({unread_count: 0, unread_mentions_count: 2});
    await manager.markDialogUnread({peerId, read: true});
    expect(readMentions).toHaveBeenCalledWith(peerId);
    expect(readHistory).not.toHaveBeenCalled();
    expect(unmarked()).toEqual(['messages.markDialogUnread']);
  });

  test('has them left when it is only opened', async() => {
    const {manager, readMentions} = setup({unread_mentions_count: 2});
    await manager.markDialogUnread({peerId, read: true, markOnly: true});
    expect(readMentions).not.toHaveBeenCalled();
  });

  test('is not asked about when it has none', async() => {
    const {manager, readMentions} = setup({unread_mentions_count: 0});
    await manager.markDialogUnread({peerId, read: true});
    expect(readMentions).not.toHaveBeenCalled();
  });

  test('a topic has its own read', async() => {
    const {manager, readMentions} = setup();
    (manager as any).dialogsStorage = {getForumTopic: () => ({top_message: 20, unread_count: 3, unread_mentions_count: 1})};
    await manager.readTopics({peerId, topicIds: [15]});
    expect(readMentions).toHaveBeenCalledWith(peerId, 15);
  });

  test('a topic read already has them read too, and no history', async() => {
    const {manager, readHistory, readMentions} = setup();
    (manager as any).dialogsStorage = {getForumTopic: () => ({top_message: 20, unread_count: 0, unread_mentions_count: 1})};
    await manager.readTopics({peerId, topicIds: [15]});
    expect(readMentions).toHaveBeenCalledWith(peerId, 15);
    expect(readHistory).not.toHaveBeenCalled();
  });

  test('a forum has those of all its topics read at once', async() => {
    const {manager, readHistory, readMentions} = setup({unread_mentions_count: 2, pFlags: {}});
    (manager as any).appPeersManager.isForum = () => true;
    (manager as any).dialogsStorage = {
      getForumUnreadCount: async() => ({}),
      getFolder: () => ({unreadPeerIds: new Set([15, 16])}),
      getForumTopic: () => ({top_message: 20, unread_count: 3, unread_mentions_count: 1})
    };
    await manager.markDialogUnread({peerId, read: true});
    expect(readMentions.mock.calls).toEqual([[peerId]]);
    expect(readHistory).toHaveBeenCalledTimes(2);
  });
});
