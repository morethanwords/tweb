// @vitest-environment ./src/tests/domEnv.ts
vi.mock('@lib/rootScope', async() => ({default: (await import('@/tests/helpers/storiesRootScope')).default()}));

import {createRoot} from 'solid-js';
import '@helpers/peerIdPolyfill';
import rootScope from '@lib/rootScope';
import {createStoriesStore, StoriesContextValue} from '@components/stories/store';

const story = (id: number) => ({_: 'storyItem', id, date: id, pFlags: {}} as any);

test('a person whose last story is deleted while shown is left on the story before it', () => {
  const {store: [state], dispose} = createRoot((dispose) => {
    const store: StoriesContextValue = createStoriesStore({
      peers: [
        {peerId: 1 as PeerId, stories: [story(1), story(2)], index: 1, count: 2} as any,
        {peerId: 2 as PeerId, stories: [story(1)], index: 0, count: 1} as any
      ],
      index: 0,
      manualLoad: true
    });
    store[1].viewerReady(true);
    return {store, dispose};
  });
  expect(state.peer.peerId).toBe(1);

  rootScope.dispatchEvent('story_deleted', {peerId: 1 as PeerId, id: 2});

  expect(state.peer.peerId).toBe(2);
  expect(state.peers[0].index).toBe(0);
  dispose();
});
