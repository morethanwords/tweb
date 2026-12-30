import SlicedArray from '@helpers/slicedArray';
import {createDialogsStorage, DIALOG_DATE, makeDialog} from '@/tests/helpers/dialogsStorage';

test('a chat whose last message was deleted as the page closed takes the one the server names after a reload', () => {
  const historyStorage = {history: new SlicedArray<number>(), count: 0};
  const reloadConversation = vi.fn();
  const messages = new Map<number, object>();
  const storage = createDialogsStorage({
    appMessagesManager: {
      clearChannelTopMessageHint: () => {},
      getHistoryStorage: () => historyStorage,
      getMessageByPeer: (_: PeerId, mid: number) => messages.get(mid),
      reloadConversation
    }
  });

  (storage as any).setDialogsFromState([{...makeDialog(100, {top_message: 5}), peerId: 100 as PeerId}]);
  expect(reloadConversation).toHaveBeenCalledWith(100);

  messages.set(4, {_: 'message', mid: 4, date: DIALOG_DATE, pFlags: {}});
  storage.saveDialog({dialog: makeDialog(100, {top_message: 4}) as any});

  expect(storage.getDialogOnly(100 as PeerId)!.top_message).toBe(4);
  expect([...historyStorage.history.first]).toEqual([4]);
});
