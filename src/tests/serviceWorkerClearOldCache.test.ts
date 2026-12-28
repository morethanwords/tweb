import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';

const state = vi.hoisted(() => ({
  settings: {cacheTTL: 1000, cacheSize: 100} as any,
  failSettingsOnce: false,
  getCalls: 0,
  storages: {} as Record<string, {entries: {url: string, time: number, size: number}[], fail?: {error: unknown}}>,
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

      if(storage.fail) throw storage.fail.error;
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

/** A round in which the files' storage fails once its old entry is seen */
async function cleanWithFailedFiles(size: number, error: unknown) {
  state.storages = {
    cachedFiles: {entries: [{url: 'old-file', time: now() - 10, size}], fail: {error}},
    cachedStreamChunks: {entries: [{url: 'new-chunk', time: now(), size: 30}]}
  };
  const onStorageError = vi.fn(async() => {});

  watchCacheStoragesLifetime({onStorageError});
  await runRound(20_000);
  return onStorageError;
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

  // `timeoutOperation` rejects with nothing when the time is up
  it('makes room by the oldest entries seen when a storage takes too long even for the time given here', async() => {
    const onStorageError = await cleanWithFailedFiles(200, undefined);

    expect(state.deleted).toEqual(['old-file']);
    expect(onStorageError).not.toHaveBeenCalled();
  });

  it('deletes nothing when what was seen in time is within the limit', async() => {
    const onStorageError = await cleanWithFailedFiles(60, undefined);

    expect(state.deleted).toEqual([]);
    expect(onStorageError).not.toHaveBeenCalled();
  });

  it('does not make the other storages pay for one that cannot be read', async() => {
    const error = new Error('too many entries');
    const onStorageError = await cleanWithFailedFiles(200, error);

    expect(state.deleted).toEqual([]);
    expect(onStorageError.mock.calls).toEqual([[{storageName: 'cachedFiles', error}]]);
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
