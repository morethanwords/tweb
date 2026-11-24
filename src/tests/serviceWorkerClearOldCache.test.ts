import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';

/**
 * The service worker's cache cleaner, every 10 minutes: entries past the cache's lifetime go, then the oldest ones
 * until the caches fit the size limit. A round that failed must not be the last one.
 */
const state = vi.hoisted(() => ({
  settings: {cacheTTL: 1000, cacheSize: 100} as any,
  failSettingsOnce: false,
  getCalls: 0,
  // * per storage: the entries it has
  storages: {} as Record<string, {entries: {url: string, time: number, size: number}[]}>,
  deleted: [] as string[]
}));

vi.mock('@lib/commonStateStorage', () => ({
  default: {
    get: async() => {
      ++state.getCalls;
      if(state.failSettingsOnce) {
        state.failSettingsOnce = false;
        throw new Error('no settings');
      }

      return state.settings;
    }
  }
}));

vi.mock('@lib/files/cacheStorage', () => ({
  default: class {
    constructor(private name: string) {}

    private cache() {
      return {delete: async(request: {url: string}): Promise<void> => void state.deleted.push(request.url)};
    }

    async minimalBlockingIterateResponses(callback: (args: any) => Promise<void>) {
      const storage = state.storages[this.name] || {entries: []};
      for(const entry of storage.entries) {
        await callback({
          request: {url: entry.url},
          response: {headers: new Map([
            [HTTPHeaderNames.cachedTime, '' + entry.time],
            [HTTPHeaderNames.contentLength, '' + entry.size]
          ])},
          cache: this.cache()
        });
      }
    }

    async timeoutOperation(callback: (cache: any) => Promise<void>) {
      return callback(this.cache());
    }

    forget() {}
  }
}));

import {watchCacheStoragesLifetime} from '@lib/serviceWorker/clearOldCache';
import {HTTPHeaderNames} from '@lib/constants';
import tsNow from '@helpers/tsNow';

const now = () => tsNow(true);

async function runRound(advanceMs: number) {
  await vi.advanceTimersByTimeAsync(advanceMs);
}

describe('the service worker\'s cache cleaner', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    state.failSettingsOnce = false;
    state.getCalls = 0;
    state.deleted.length = 0;
    state.storages = {};
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('still makes room by the oldest entries', async() => {
    state.storages = {
      cachedStreamChunks: {entries: [
        {url: 'old-chunk', time: now() - 10, size: 80},
        {url: 'new-chunk', time: now(), size: 30}
      ]}
    };

    watchCacheStoragesLifetime({onStorageError: async() => {}});
    await runRound(20_000);

    expect(state.deleted).toEqual(['old-chunk']);
  });

  it('runs again after a round that failed', async() => {
    state.failSettingsOnce = true;

    watchCacheStoragesLifetime({onStorageError: async() => {}});
    await runRound(20_000);
    expect(state.getCalls).toBe(1);

    await runRound(10 * 60_000);
    expect(state.getCalls).toBe(2);
  });
});
