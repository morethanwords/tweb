import '@helpers/peerIdPolyfill';
import MTProtoMessagePort from '@lib/mainWorker/mainMessagePort';
import makeChannelHistoryManager from '@/tests/helpers/channelHistoryManager';
import sliceValues from '@/tests/helpers/sliceValues';
import {makeChannelIds} from '@/tests/helpers/channelIds';
import {Message} from '@layer';
import SlicedArray from '@helpers/slicedArray';
import {splitDeepPath} from '@helpers/object/setDeepProperty';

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

  vi.spyOn(manager, 'requestHistory').mockImplementation(async({limit}) => {
    const messages = server.slice(0, limit).map((id) => store(id));
    return {_: 'messages.channelMessages', messages, count: server.length, chats: [], users: [], topics: [], pts: 1, pFlags: {}} as any;
  });

  const historyStorage = manager.getHistoryStorage(peerId);
  const send = (afterId: number, ephemeral?: boolean) => {
    const tempId = manager.generateTempMessageId(peerId, afterId);
    const message = store(tempId, {out: true, is_outgoing: true, ...(ephemeral && {ephemeral: true})});
    historyStorage.history.unshift(tempId);
    if(ephemeral) {
      Object.assign(message, {ephemeral_id: 0});
    } else {
      historyStorage._maxId = tempId;
    }
    return tempId;
  };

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
    expect(historyStorage.maxId).toBe(tempId);
  });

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
