import SlicedArray from '@helpers/slicedArray';
import {AppMessagesManager} from '@appManagers/appMessagesManager';
import type {Message} from '@layer';

export function makeHistoryStorage(messages: {mid: number}[]) {
  const history = new SlicedArray<number>();
  history.unshift(...messages.map(({mid}) => mid).reverse());
  return {history};
}

export function makeHistoryManager(peerId: PeerId, messages: Message[], myId = (1000 as UserId).toPeerId(false)) {
  const manager = Object.create(AppMessagesManager.prototype) as any;
  manager.appPeersManager = {peerId: myId};
  manager.historiesStorage = {[peerId]: makeHistoryStorage(messages as {mid: number}[])};
  manager.getMessageByPeer = (_peerId: PeerId, mid: number) => messages.find((message) => (message as {mid: number}).mid === mid);
  return manager;
}
