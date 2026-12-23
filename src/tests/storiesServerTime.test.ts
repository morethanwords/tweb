const WORKER_OFFSET = vi.hoisted(() => -3 * 3600);
vi.mock('@lib/rootScope', async() => ({
  default: (await import('@/tests/helpers/storiesRootScope')).default({
    apiManager: {getServerTimeOffset: () => Promise.resolve(WORKER_OFFSET)}
  })
}));

import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {createRoot} from 'solid-js';
import '@helpers/peerIdPolyfill';
import type {StoryItem} from '@layer';
import AppStoriesManager from '@appManagers/appStoriesManager';
import {makeTimeManager} from '@/tests/helpers/deviceClock';
import {createStoriesStore} from '@components/stories/store';
import rootScope from '@lib/rootScope';

const PEER_ID = 10 as PeerId;
const SERVER_NOW = 1_700_000_000;
const DEVICE_AHEAD = -WORKER_OFFSET;

function setup() {
  const timeManager = makeTimeManager(WORKER_OFFSET);
  const cache = {peerId: PEER_ID, stories: [] as number[]};
  const dispatchEvent = vi.fn();
  const manager = Object.assign(Object.create(AppStoriesManager.prototype), {
    expiring: [],
    timeManager,
    rootScope: {dispatchEvent},
    getPeerStoriesCache: () => cache,
    updateListCachePosition: vi.fn()
  }) as AppStoriesManager;

  const story = (id: number, leftByServer: number): StoryItem.storyItem => {
    const storyItem = {_: 'storyItem', id, date: SERVER_NOW - 3600, expire_date: SERVER_NOW + leftByServer, pFlags: {}} as StoryItem.storyItem;
    cache.stories.push(id);
    (manager as any).registerExpiring(PEER_ID, storyItem);
    return storyItem;
  };

  const checkExpired = () => (manager as any).checkExpired();
  return {manager, cache, dispatchEvent, story, checkExpired};
}

describe('a story with time left by the server\'s clock, on a device whose clock is ahead', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime((SERVER_NOW + DEVICE_AHEAD) * 1000);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('is not expired', () => {
    const {manager, story} = setup();
    expect(manager.isStoryExpired(story(1, 600))).toBe(false);
  });

  it('stays in the feed', () => {
    const {cache, dispatchEvent, story, checkExpired} = setup();
    story(1, 600);

    checkExpired();

    expect(cache.stories).toEqual([1]);
    expect(dispatchEvent).not.toHaveBeenCalled();
  });

  it('leaves the feed once its time is up by the server\'s clock, and not one that has time left', () => {
    const {manager, cache, dispatchEvent, story, checkExpired} = setup();
    const expired = story(1, -60);
    story(2, 600);

    checkExpired();

    expect(manager.isStoryExpired(expired)).toBe(true);
    expect(cache.stories).toEqual([2]);
    expect(dispatchEvent).toHaveBeenCalledWith('story_expired', {peerId: PEER_ID, id: 1});
  });

  const createFeedStore = () => {
    const story = {_: 'storyItem', id: 1, date: SERVER_NOW - 60, expire_date: SERVER_NOW + 600, pFlags: {}} as StoryItem.storyItem;
    return createStoriesStore({peers: [{peerId: PEER_ID, stories: [story], index: 0, count: 1} as any], manualLoad: true});
  };

  it('is now by the server\'s clock in the viewer', async() => {
    await createRoot(async(dispose) => {
      const [state] = createFeedStore();
      await vi.advanceTimersByTimeAsync(0);
      expect(state.serverNow).toBe(SERVER_NOW);
      dispose();
    });
  });

  it('follows the server\'s clock in the viewer as the worker sets the device\'s right', async() => {
    await createRoot(async(dispose) => {
      const [state, actions] = createFeedStore();
      actions.viewerReady(true);
      await vi.advanceTimersByTimeAsync(0);
      expect(state.serverNow).toBe(SERVER_NOW);

      vi.setSystemTime(SERVER_NOW * 1000);
      rootScope.dispatchEvent('server_time_offset', 0);
      expect(state.serverNow).toBe(SERVER_NOW);
      dispose();
    });
  });
});
