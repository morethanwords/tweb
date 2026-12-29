import {expect, it, vi} from 'vitest';
import '@helpers/peerIdPolyfill';

const listeners = vi.hoisted(() => ({} as Record<string, (payload: any) => any>));
vi.mock('@lib/rootScope', () => ({
  default: {
    // * the loader itself subscribes before its other side's, which is not asked here
    addEventListener: (name: string, callback: (payload: any) => any) => listeners[name] ??= callback,
    removeEventListener: () => {}
  }
}));
vi.mock('@lib/apiManagerProxy', () => ({default: {isForum: () => false, isBotforum: () => false}}));

import SearchListLoader from '@helpers/searchListLoader';

type Item = {mid: number, peerId: PeerId};

const PEER_ID = 1000001 as PeerId;
const message = (mid: number) => ({_: 'message', mid, peerId: PEER_ID});
const mids = (items: Item[]) => items.map(({mid}) => mid);

it.each([
  {order: 'newer to older', reverse: false, previous: [9], next: [7], expected: {previous: [10, 9], next: [7]}},
  {order: 'older to newer', reverse: true, previous: [7], next: [9], expected: {previous: [7], next: [9, 10]}}
])('puts a new message at the newest end of a list going $order', async({reverse, previous, next, expected}) => {
  delete listeners.history_multiappend;
  const loader = new SearchListLoader<Item>({
    managers: {
      appMessagesManager: {
        filterMessagesByInputFilterFromStorage: async(_filter: string, mids: number[]) => mids.map(message)
      }
    } as any,
    processItem: (item) => ({mid: item.mid!, peerId: item.peerId!})
  });
  loader.setSearchContext({peerId: PEER_ID, inputFilter: {_: 'inputMessagesFilterPhotoVideo'}} as any);
  loader.setTargets(previous.map(message), next.map(message), reverse);
  loader.current = message(8);
  // * both its ends are read
  (loader as any).loadedAllUp = (loader as any).loadedAllDown = true;

  await listeners.history_multiappend(message(10));

  expect({previous: mids(loader.previous), next: mids(loader.next)}).toEqual(expected);
});
