// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import {loadChatBubbles, LOAD_CHAT_BUBBLES_TIMEOUT, makeSenderFilterOff} from '@/tests/helpers/chatBubbles';
import {makeFullMid} from '@appManagers/utils/messages/fullMid';

const PEER_ID = -5 as PeerId;

let ChatBubbles: typeof import('@components/chat/bubbles').default;
beforeAll(async() => {
  ChatBubbles = (await loadChatBubbles()).bubbles.default;
}, LOAD_CHAT_BUBBLES_TIMEOUT);

function setup(selected: number[], rendered: number[]) {
  const set = new Set(selected);
  const release = vi.fn();
  const bubbles = new Map(rendered.map((mid) => [makeFullMid(PEER_ID, mid), document.createElement('div')]));
  const host = Object.assign(Object.create(ChatBubbles.prototype), {
    chat: {
      senderFilter: makeSenderFilterOff(),
      selection: {
        isSelecting: true,
        // as `AppSelection.deleteSelectedMids`: nothing to release once nothing of the peer is selected
        deleteSelectedMids: (_peerId: PeerId, mids: number[]) => {
          if(!set.size) return;
          mids.forEach((mid) => set.delete(mid));
          return release;
        }
      }
    },
    getBubble: (fullMid: string) => bubbles.get(fullMid as any),
    getRenderedHistory: () => [...bubbles.keys()],
    captureRegroup: (): undefined => undefined,
    destroyBubble: vi.fn(),
    deleteEmptyDateGroups: vi.fn(),
    bubbleGroups: {mountUnmountGroups: vi.fn()},
    scrollable: {ignoreNextScrollEvent: vi.fn(), onScroll: vi.fn()}
  });
  return {host, set, release};
}

test('selection ends when its only message is deleted along with others', () => {
  const {host, set, release} = setup([1], [1, 2, 3]);

  host.deleteMessagesByIds([1, 2, 3].map((mid) => makeFullMid(PEER_ID, mid)));

  expect(set.size).toBe(0);
  expect(release).toHaveBeenCalledTimes(1);
});

test('a selected message deleted out of view leaves the selection', () => {
  const {host, set, release} = setup([1, 2], [2]);

  host.deleteMessagesByIds([makeFullMid(PEER_ID, 1)]);

  expect([...set]).toEqual([2]);
  expect(release).toHaveBeenCalledTimes(1);
});
