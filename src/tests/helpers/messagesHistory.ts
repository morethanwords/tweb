import SlicedArray from '@helpers/slicedArray';
import {AppMessagesManager} from '@appManagers/appMessagesManager';
import type {Message} from '@layer';

/** A history as the manager keeps it, read to its end: these messages, the oldest first */
export function makeHistoryStorage(messages: {mid: number}[]) {
  const history = new SlicedArray<number>();
  history.unshift(...messages.map(({mid}) => mid).reverse());
  return {history};
}

/**
 * `AppMessagesManager` on its prototype with a peer's history of these messages (the oldest first) and the messages
 * to look up; `myId` is the account's
 */
export function makeHistoryManager(peerId: PeerId, messages: Message[], myId = (1000 as UserId).toPeerId(false)) {
  const manager = Object.create(AppMessagesManager.prototype) as any;
  manager.appPeersManager = {peerId: myId};
  manager.historiesStorage = {[peerId]: makeHistoryStorage(messages as {mid: number}[])};
  manager.getMessageByPeer = (_peerId: PeerId, mid: number) => messages.find((message) => (message as {mid: number}).mid === mid);
  return manager;
}
