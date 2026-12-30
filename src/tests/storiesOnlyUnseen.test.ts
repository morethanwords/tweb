// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';

const mocks = vi.hoisted(() => ({
  getAllStories: vi.fn(),
  getPeersStoriesSegments: vi.fn(),
  createStoriesViewerWithProvider: vi.fn()
}));

vi.mock('@lib/solidjs/hotReloadGuard', () => ({
  useHotReloadGuard: () => ({
    rootScope,
    StoriesSegments: () => ({setStoriesSegments: vi.fn(), storyDimensions: vi.fn(), storiesCircle: vi.fn()})
  })
}));

vi.mock('@lib/solidjs/hotReloadGuardProvider', () => ({
  hotReloadGuard: {createStoriesViewerWithProvider: mocks.createStoriesViewerWithProvider}
}));

vi.mock('@lib/rootScope', async() => {
  const position = (index: number) => ({type: 'stories', index});
  const rootScope = (await import('@/tests/helpers/storiesRootScope')).default({
    acknowledged: {dialogsStorage: {
      getDialogs: async() => ({cached: true, result: {dialogs: [], isEnd: true}})
    }},
    dialogsStorage: {getFolderUnreadCount: async() => ({unreadCount: 0})},
    appStoriesManager: {
      getAllStories: mocks.getAllStories,
      getPeersStoriesSegments: mocks.getPeersStoriesSegments,
      getStoryById: vi.fn(),
      getListPositions: () => Promise.resolve({1: position(100), 2: position(90), 3: position(80), 4: position(70), 5: position(60)})
    }
  });
  rootScope.myId = 1;
  rootScope.dispatchEventSingle = vi.fn();
  return {default: rootScope};
});

import {createRoot} from 'solid-js';
import StoriesCacheType from '@appManagers/utils/stories/cacheType';
import rootScope from '@lib/rootScope';
import {createStoriesStore} from '@components/stories/store';
import ArchiveDialog, {createArchiveDialogState, useOpenArchiveStories} from '@components/archiveDialog';
import {setAppSettingsSilent} from '@stores/appSettings';
import {applyLocalLangPack} from '@/tests/helpers/localLangPack';

const story = (id: number) => ({_: 'storyItem', id, date: id, pFlags: {}} as any);
const peerStories = (userId: number, maxReadId: number) => ({
  _: 'peerStories',
  peer: {_: 'peerUser', user_id: userId},
  max_read_id: maxReadId,
  stories: [story(5)]
});

// * mine, seen, unseen, seen, unseen
const openList = async() => {
  mocks.getAllStories.mockResolvedValueOnce({
    pFlags: {},
    state: 'a',
    peer_stories: [peerStories(1, 0), peerStories(2, 5), peerStories(3, 0), peerStories(4, 5), peerStories(5, 0)]
  });

  const {store: [state, actions], dispose} = createRoot((dispose) => ({store: createStoriesStore({manualLoad: true}), dispose}));
  await actions.load();

  const open = (peerId: number) => {
    const peer = state.peers.find((peer) => peer.peerId === peerId)!;
    actions.resetIndexes();
    actions.setStartPeer(peer);
    actions.set({peer});
  };
  const nearest = (next: boolean) => state.getNearestStory(next)?.peer.peerId;
  const shown = () => state.shownPeers.map((peer) => peer.peerId);
  const read = (peerId: number) => rootScope.dispatchEvent('stories_read', {peerId: peerId as PeerId, maxReadId: 5});
  return {state, actions, dispose, open, nearest, shown, read};
};

describe('the viewer opened from the list of stories', () => {
  it('from unseen stories goes through the peers with unseen ones alone, and back to those seen on the way', async() => {
    const {actions, dispose, open, nearest, shown, read} = await openList();
    open(3);
    expect(shown()).toEqual([3, 5]);
    expect(nearest(false)).toBeUndefined();
    read(3);
    expect(nearest(true)).toBe(5);

    actions.next();
    read(5);
    expect(nearest(true)).toBeUndefined();
    expect(nearest(false)).toBe(3);
    dispose();
  });

  it.each([1, 4])('from my own or seen stories goes through all of them (%i)', async(peerId) => {
    const {dispose, open, shown} = await openList();
    open(peerId);
    expect(shown()).toEqual([1, 2, 3, 4, 5]);
    dispose();
  });

  it('goes to a peer that gets a new story meanwhile, at that story', async() => {
    const {state, dispose, open, nearest} = await openList();
    open(3);
    rootScope.dispatchEvent('story_new', {peerId: 4 as PeerId, story: story(6), cacheType: StoriesCacheType.Stories, maxReadId: 5});
    expect(nearest(true)).toBe(4);
    const {peer, index} = state.getNearestStory(true)!;
    expect(peer.stories[index!].id).toBe(6);
    dispose();
  });

  it('still shows the peer it came to by a deletion once their new story is read', async() => {
    const {state, dispose, open, shown, read} = await openList();
    open(5);
    rootScope.dispatchEvent('story_new', {peerId: 4 as PeerId, story: story(6), cacheType: StoriesCacheType.Stories, maxReadId: 5});
    rootScope.dispatchEvent('story_deleted', {peerId: 5 as PeerId, id: 5});
    const {peerId} = state.peer;
    read(peerId);
    expect(shown()).toContain(peerId);
    dispose();
  });

  it('goes to the next unseen ones once the story shown is deleted, and ends after the last', async() => {
    const {state, dispose, open} = await openList();
    open(3);
    rootScope.dispatchEvent('story_deleted', {peerId: 3 as PeerId, id: 5});
    expect(state.peer.peerId).toBe(5);
    expect(state.ended).toBe(false);

    rootScope.dispatchEvent('story_deleted', {peerId: 5 as PeerId, id: 5});
    expect(state.ended).toBe(true);
    dispose();
  });
});

it.each(['unread', 'read'])('shows the archive row with just one %s story until it expires', async(type) => {
  const peerId = 6;
  mocks.getAllStories.mockResolvedValueOnce({
    pFlags: {},
    state: 'a',
    peer_stories: [peerStories(peerId, type === 'read' ? 5 : 0)]
  });
  mocks.getPeersStoriesSegments.mockImplementation(async(ids: PeerId[]) => {
    return ids.map(peerId => ({peerId, segments: [{type, length: 1}]}));
  });
  setAppSettingsSilent('showArchiveInChatList', true);
  const onHasArchiveDialogChanged = vi.fn();
  const row = createArchiveDialogState({onHasArchiveDialogChanged});
  const element = new ArchiveDialog;
  try {
    await row.state.ensureHydrated();
    await vi.waitFor(() => {
      expect(row.state.isReady()).toBe(true);
      expect(row.state.segments()).toEqual([{type, length: 1}]);
    });
    expect(row.state.sortedDialogs()).toHaveLength(0);
    expect(row.hasArchiveDialog()).toBe(true);

    applyLocalLangPack();
    element.feedProps({state: row.state});
    document.body.append(element);
    expect(element.querySelector('.row-subtitle-row')?.textContent).toBe(type === 'read' ? '1 story' : '1 new story');

    setAppSettingsSilent('showArchiveInChatList', false);
    expect(row.hasArchiveDialog()).toBe(false);
    setAppSettingsSilent('showArchiveInChatList', true);
    expect(onHasArchiveDialogChanged).toHaveBeenLastCalledWith(true);

    rootScope.dispatchEvent('stories_position', {peerId, position: undefined});
    rootScope.dispatchEvent('story_expired', {peerId, id: 5});
    await vi.waitFor(() => expect(onHasArchiveDialogChanged).toHaveBeenLastCalledWith(false));
  } finally {
    element.remove();
    row.dispose();
  }
});

describe('the viewer opened from the row of the archive', () => {
  it.each([
    ['unseen stories first in it, goes through the unseen ones alone', [0, 5, 0, 5], [2, 4]],
    ['seen stories first in it, goes through all of them', [5, 0], [2, 3]]
  ])('with %s', async(_name, maxReadIds, shown) => {
    mocks.createStoriesViewerWithProvider.mockClear();
    mocks.getAllStories.mockResolvedValueOnce({
      pFlags: {},
      state: 'a',
      peer_stories: maxReadIds.map((maxReadId, idx) => peerStories(idx + 2, maxReadId))
    });
    const {store, open, dispose} = createRoot((dispose) => {
      const store = createStoriesStore({archive: true, manualLoad: true});
      return {store, open: useOpenArchiveStories(store), dispose};
    });
    await store[1].load();
    open(document.createElement('div'));
    const [, {peers}] = mocks.createStoriesViewerWithProvider.mock.calls[0];
    expect(peers.map(({peerId}: {peerId: PeerId}) => peerId)).toEqual(shown);
    dispose();
  });
});
