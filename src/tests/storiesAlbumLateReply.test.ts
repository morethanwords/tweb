// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';

vi.mock('@lib/rootScope', async() => {
  const rootScope = (await import('@/tests/helpers/storiesRootScope')).default({
    appStoriesManager: {
      getPinnedStories: vi.fn(),
      getAlbumStories: vi.fn(),
      getAlbums: vi.fn(() => Promise.resolve([]))
    }
  });
  rootScope.myId = 1;
  return {default: rootScope};
});

import {createRoot} from 'solid-js';
import rootScope from '@lib/rootScope';
import {createStoriesStore} from '@components/stories/store';
import deferred from '@/tests/helpers/deferred';

const manager = rootScope.managers.appStoriesManager as any;
const story = (id: number) => ({_: 'storyItem', id, date: id, pFlags: {}} as any);
type Page = {count: number, stories: any[]};

describe('stories of a profile', () => {
  it('are shown when only the albums are refused', async() => {
    const onLoad = vi.fn();
    const {store: [state, actions], dispose} = createRoot((dispose) => ({store: createStoriesStore({peerId: 1 as PeerId, pinned: true, manualLoad: true, onLoad}), dispose}));

    manager.getPinnedStories.mockResolvedValueOnce({count: 1, stories: [story(1)]});
    manager.getAlbums.mockRejectedValueOnce({type: 'PEER_ID_INVALID'});
    await actions.load();

    expect(state.ready).toBe(true);
    expect(state.peers[0].stories).toHaveLength(1);
    expect(onLoad).toHaveBeenCalledWith(true);
    dispose();
  });
});

describe('stories of a profile album', () => {
  it('a late page of the album left does not land in the album shown', async() => {
    const {store: [state, actions], dispose} = createRoot((dispose) => ({store: createStoriesStore({peerId: 1 as PeerId, pinned: true, manualLoad: true}), dispose}));

    manager.getPinnedStories.mockResolvedValueOnce({count: 1, stories: [story(1)]});
    await actions.load();

    const first = deferred<Page>(), second = deferred<Page>();
    manager.getAlbumStories.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    actions.setAlbumId(10);
    actions.setAlbumId(20);

    second.resolve({count: 1, stories: [story(200)]});
    await new Promise((resolve) => setTimeout(resolve, 0));
    first.resolve({count: 1, stories: [story(100)]});
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(state.albumId).toBe(20);
    expect(state.peers[0].stories.map((item: any) => item.id)).toEqual([200]);
    dispose();
  });

  it('an album taken back from the cache tells the list whether it has more to load', async() => {
    const onLoad = vi.fn();
    const {store: [, actions], dispose} = createRoot((dispose) => ({store: createStoriesStore({peerId: 1 as PeerId, pinned: true, manualLoad: true, onLoad}), dispose}));

    manager.getPinnedStories.mockResolvedValueOnce({count: 100, stories: Array.from({length: 30}, (_, i) => story(100 - i))});
    await actions.load();
    manager.getAlbumStories.mockResolvedValueOnce({count: 1, stories: [story(1)]});
    actions.setAlbumId(10);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(onLoad).toHaveBeenLastCalledWith(true);

    actions.setAlbumId(undefined);
    expect(onLoad).toHaveBeenLastCalledWith(false);
    dispose();
  });
});
