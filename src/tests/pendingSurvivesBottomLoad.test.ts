import '@helpers/peerIdPolyfill';
import MTProtoMessagePort from '@lib/mainWorker/mainMessagePort';
import makeChannelHistoryManager from '@/tests/helpers/channelHistoryManager';
import sliceValues from '@/tests/helpers/sliceValues';
import {makeChannelIds} from '@/tests/helpers/channelIds';
import {Message} from '@layer';
import SlicedArray from '@helpers/slicedArray';
import {splitDeepPath} from '@helpers/object/setDeepProperty';

// A message sent to a chat whose history is not loaded yet (forwarded there, a file shared into it) is put into a
// slice of its own at the chat's newest end. When the chat's newest page comes from the server it replaces that
// slice - what the slice held of the server's is stale - but a message still being sent is the client's own: it
// stays, at its place by id, until the server has it.

const {peerId, idsManager, mid} = makeChannelIds();

function setup(server: number[]) {
  const invokeVoid = vi.fn();
  vi.spyOn(MTProtoMessagePort, 'getInstance').mockReturnValue({invokeVoid} as any);

  const manager = makeChannelHistoryManager(idsManager);
  vi.spyOn(manager, 'reloadConversation').mockReturnValue(undefined);
  vi.spyOn(manager, 'getDialogOnly').mockReturnValue(undefined);

  const storage = manager.getHistoryMessagesStorage(peerId);
  const store = (id: number, pFlags: Message.message['pFlags'] = {}) => {
    const message = {_: 'message', id, mid: id, peerId, date: 0, message: '', pFlags} as any as Message.message;
    manager.setMessageToStorage(storage, message);
    return message;
  };

  // * the chat's newest messages as the server has them
  vi.spyOn(manager, 'requestHistory').mockImplementation(async({limit}) => {
    const messages = server.slice(0, limit).map((id) => store(id));
    return {_: 'messages.channelMessages', messages, count: server.length, chats: [], users: [], topics: [], pts: 1, pFlags: {}} as any;
  });

  // * as beforeMessageSending puts a message being sent into a chat whose history is not loaded
  const historyStorage = manager.getHistoryStorage(peerId);
  const send = (afterId: number, ephemeral?: boolean) => {
    const tempId = manager.generateTempMessageId(peerId, afterId);
    const message = store(tempId, {out: true, is_outgoing: true, ...(ephemeral && {ephemeral: true})});
    historyStorage.history.unshift(tempId);
    if(ephemeral) {
      // * an ephemeral media's placeholder, which it keeps out of the chat's last message
      Object.assign(message, {ephemeral_id: 0});
    } else {
      // * the chat's newest message now (setDialogTopMessage, for a chat in the list)
      historyStorage._maxId = tempId;
    }
    return tempId;
  };

  // * the tab's copy of the chat's history, made as the tab makes it (apiManagerProxy's historyStorage mirror): the
  // * worker's calls repeated on it, their arguments cloned on the way
  const tab = () => {
    const sliced = new SlicedArray<number>();
    for(const [name, payload] of invokeVoid.mock.calls) {
      if(name !== 'mirror' || payload.name !== 'historyStorage') continue;
      const [, property, method, sliceMethod] = splitDeepPath(payload.key);
      const args = structuredClone(payload.value);
      if(property === 'history') (sliced as any)[method](...args);
      else if(property === 'slices') (sliced.slices[+method] as any)[sliceMethod](...args);
    }

    return sliced;
  };

  return {manager, historyStorage, send, tab};
}


describe('a message being sent to a chat whose history is not loaded', () => {
  test('stays when the chat\'s newest page comes', async() => {
    const {manager, historyStorage, send} = setup([mid(100), mid(99), mid(98)]);
    const tempId = send(mid(100));

    const {history} = await manager.getHistory({peerId, limit: 20});

    expect(history).toEqual([tempId, mid(100), mid(99), mid(98)]);
    // * the chat opens at its newest message: the one being sent
    expect(historyStorage.maxId).toBe(tempId);
  });

  // * the slice it went into held the chat's newest message, deleted since
  async function sentAfterDeleted() {
    const context = setup([mid(100), mid(99), mid(98)]);
    context.historyStorage.history.unshift(mid(101));
    const tempId = context.send(mid(101));
    const {history} = await context.manager.getHistory({peerId, limit: 20});
    return {...context, tempId, history};
  }

  test('stays, while the stale messages of its slice go', async() => {
    const {tempId, history} = await sentAfterDeleted();
    expect(history).toEqual([tempId, mid(100), mid(99), mid(98)]);
  });

  test('does not make an ephemeral media\'s placeholder the chat\'s newest message', async() => {
    const {manager, historyStorage, send} = setup([mid(100), mid(99), mid(98)]);
    send(mid(100), true);

    await manager.getHistory({peerId, limit: 20});

    expect(historyStorage.maxId).toBe(mid(100));
  });

  test('stays in the tab\'s copy of the history as in the worker\'s', async() => {
    const {tempId, historyStorage, tab} = await sentAfterDeleted();
    expect(sliceValues(historyStorage.history)).toEqual([[tempId, mid(100), mid(99), mid(98)]]);
    expect(sliceValues(tab())).toEqual(sliceValues(historyStorage.history));
  });
});
