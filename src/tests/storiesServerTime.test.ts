const serverTimeOffset = vi.hoisted(() => ({value: 0}));
vi.mock('@lib/rootScope', async() => ({
  default: (await import('@/tests/helpers/storiesRootScope')).default({
    // * the worker's offset, as its last answer from the server set it
    timeManager: {getServerTimeOffset: () => Promise.resolve(serverTimeOffset.value)}
  })
}));

import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {createRoot} from 'solid-js';
import '@helpers/peerIdPolyfill';
import type {StoryItem} from '@layer';
import AppStoriesManager from '@appManagers/appStoriesManager';
import {TimeManager} from '@lib/mtproto/timeManager';
import {createStoriesStore} from '@components/stories/store';
import rootScope from '@lib/rootScope';

// A story's expire_date is the server's. The feed let a story go, and called it expired, by this device's clock: with
// the device three hours ahead of the server (a wrong time zone with the time set to match is common), a story with
// ten minutes left left the feed three hours early. Messages and statuses already go by the server's clock
// (timeManager's offset), and so does Telegram Desktop for stories (base::unixtime::now()).

const PEER_ID = 10 as PeerId;
const SERVER_NOW = 1_700_000_000;
const DEVICE_AHEAD = 3 * 3600;

function setup() {
  const timeManager = new TimeManager();
  // * what the server's answers taught it: the server's clock is three hours behind this device's
  timeManager.timeOffset = -DEVICE_AHEAD;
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

  // * the feed's store with a story of ten minutes left
  const createFeedStore = () => {
    const story = {_: 'storyItem', id: 1, date: SERVER_NOW - 60, expire_date: SERVER_NOW + 600, pFlags: {}} as StoryItem.storyItem;
    return createStoriesStore({peers: [{peerId: PEER_ID, stories: [story], index: 0, count: 1} as any], manualLoad: true});
  };

  it('is now by the server\'s clock in the viewer, and by the one set right once the viewer opens again', async() => {
    serverTimeOffset.value = -DEVICE_AHEAD;
    await createRoot(async(dispose) => {
      const [state, actions] = createFeedStore();
      await vi.advanceTimersByTimeAsync(0);
      expect(state.serverNow).toBe(SERVER_NOW);

      // * the device's clock is set right while the feed is open
      vi.setSystemTime(SERVER_NOW * 1000);
      serverTimeOffset.value = 0;
      actions.viewerReady(true);
      await vi.advanceTimersByTimeAsync(0);
      expect(state.serverNow).toBe(SERVER_NOW);
      dispose();
    });
  });

  it('follows the server\'s clock in the viewer as the worker sets the device\'s right', async() => {
    serverTimeOffset.value = -DEVICE_AHEAD;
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
