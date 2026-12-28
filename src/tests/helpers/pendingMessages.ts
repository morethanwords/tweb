import {vi} from 'vitest';
import type {AppMessagesManager} from '@appManagers/appMessagesManager';
import MTProtoMessagePort from '@lib/mainWorker/mainMessagePort';
import type {Message} from '@layer';
import {peerId} from '@/tests/helpers/messageSending';

type Storage = ReturnType<AppMessagesManager['getHistoryMessagesStorage']>;

/**
 * Real storages for the messages a manager of `makeMessagesManager` is sending: each has a temporary id and a random id
 * of its own (`r1`, `r2`, …) and is pending in its storage until the server's answer, as the app keeps it
 */
export function keepPendingMessages(manager: AppMessagesManager) {
  vi.spyOn(MTProtoMessagePort, 'getInstance').mockReturnValue({invokeVoid: vi.fn()} as any);
  manager.clear(true);
  vi.spyOn(manager, 'getDialogOnly').mockReturnValue(undefined as any);

  const pending: Message.message[] = [];

  const makePending = () => {
    const number = pending.length + 1;
    const id = +(100 + number / 10000).toFixed(4);
    const message = {
      _: 'message',
      id,
      mid: id,
      peerId,
      pFlags: {is_outgoing: true},
      date: 1,
      message: '',
      random_id: 'r' + number,
      pending: true
    } as any as Message.message;
    pending.push(message);
    return message;
  };

  const putPending = (message: Message.message, storage: Storage) => {
    message.storageKey = storage.key;
    manager.setMessageToStorage(storage, message);
    (manager as any).pendingByRandomId[message.random_id!] = {peerId, tempId: message.mid, storage};
    return message;
  };

  vi.spyOn(manager, 'generateOutgoingMessage').mockImplementation(makePending);
  vi.spyOn(manager, 'beforeMessageSending').mockImplementation((message) => {
    putPending(message, manager.getHistoryMessagesStorage(peerId));
    return undefined;
  });

  return {pending, makePending, putPending};
}
