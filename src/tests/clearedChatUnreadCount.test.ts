// @vitest-environment ./src/tests/domEnv.ts
import {useOfflineTestClient} from './api/harness';

describe('the unread counters of a chat whose history is cleared', () => {
  const getClient = useOfflineTestClient();

  function setup(userId: number) {
    const managers: any = getClient().managers;
    const invokeApi = managers.apiManager.invokeApi = vi.fn((method: string) => {
      return method === 'messages.deleteHistory' ?
        Promise.resolve({_: 'messages.affectedHistory', pts: 0, pts_count: 0, offset: 0}) :
        new Promise<never>(() => {});
    });

    managers.appUsersManager.saveApiUsers([{
      _: 'user',
      id: userId,
      access_hash: '0',
      first_name: 'Cleared',
      pFlags: {}
    }]);
    managers.dialogsStorage.dialogs[userId] = {
      _: 'dialog',
      peer: {_: 'peerUser', user_id: userId},
      peerId: userId,
      top_message: 15,
      read_inbox_max_id: 10,
      read_outbox_max_id: 15,
      unread_count: 5,
      unread_mentions_count: 2,
      unread_reactions_count: 1,
      unread_poll_votes_count: 1,
      notify_settings: {_: 'peerNotifySettings'},
      index_0: 0,
      folder_id: 0,
      pFlags: {}
    };

    const getCounts = () => {
      const dialog = managers.dialogsStorage.getDialogOnly(userId);
      return [
        dialog.unread_count,
        dialog.unread_mentions_count,
        dialog.unread_reactions_count,
        dialog.unread_poll_votes_count
      ];
    };

    return {managers, messagesManager: managers.appMessagesManager, invokeApi, getCounts};
  }

  test('go to zero, for the chat stays in the list with nothing in it', async() => {
    const {messagesManager, invokeApi, getCounts} = setup(777161);

    await messagesManager.flushHistory({peerId: 777161, justClear: true});

    expect(invokeApi.mock.calls.map(([method]) => method)).toContain('messages.deleteHistory');
    expect(getCounts()).toEqual([0, 0, 0, 0]);
  });

  const makeMessage = (userId: number, id: number, date: number) => ({
    _: 'message',
    id,
    date,
    peer_id: {_: 'peerUser', user_id: userId},
    from_id: {_: 'peerUser', user_id: userId},
    message: 'text',
    pFlags: {}
  });

  test('go to zero without the chat going up the list, and its cleared message is not saved with it', async() => {
    const {managers, messagesManager} = setup(777163);
    const dialog = managers.dialogsStorage.getDialogOnly(777163);
    messagesManager.saveMessages([makeMessage(777163, 15, 1000)]);
    const message = messagesManager.getMessageByPeer(777163, 15);
    messagesManager.getHistoryStorage(777163).history.unshift(15);
    managers.dialogsStorage.processDialogForFilters(dialog);
    managers.dialogsStorage.setDialogToState(dialog);
    expect(dialog.topMessage).toBe(message);
    const index = dialog.index_0;
    expect(Math.floor(index / 0x10000)).toBe(1000);

    await messagesManager.flushHistory({peerId: 777163, justClear: true});

    expect(dialog.topMessage).toBeUndefined();
    expect(dialog.unread_count).toBe(0);
    expect(dialog.index_0).toBe(index);
  });

  test('are the server\'s to say when a message came while the chat was being cleared', async() => {
    const {managers, messagesManager, getCounts} = setup(777164);
    const reloadConversation = vi.spyOn(messagesManager, 'reloadConversation').mockResolvedValue(undefined);
    const clearing = messagesManager.flushHistory({peerId: 777164, justClear: true});
    Object.assign(managers.dialogsStorage.getDialogOnly(777164), {top_message: 16, unread_count: 6});
    await clearing;

    expect(getCounts()[0]).toBe(6);
    expect(reloadConversation).toHaveBeenCalledExactlyOnceWith(777164);
    reloadConversation.mockRestore();
  });

  test('leave the chat\'s row to the server, which keeps "history was cleared" in it', async() => {
    const {messagesManager} = setup(777165);
    const reloadConversation = vi.spyOn(messagesManager, 'reloadConversation').mockResolvedValue(undefined);
    await messagesManager.flushHistory({peerId: 777165, justClear: true});
    expect(reloadConversation).toHaveBeenCalledExactlyOnceWith(777165);
    reloadConversation.mockRestore();
  });

  test('stay when only some days of it are cleared', async() => {
    const {messagesManager, invokeApi, getCounts} = setup(777162);

    await messagesManager.flushHistory({peerId: 777162, justClear: true, minDate: 1000, maxDate: 2000});

    expect(invokeApi.mock.calls.map(([method]) => method)).toContain('messages.deleteHistory');
    expect(getCounts()).toEqual([5, 2, 1, 1]);
  });
});
