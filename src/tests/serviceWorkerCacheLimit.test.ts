import {HTTPHeaderNames, oneWeekInSeconds} from '@lib/constants';
import tsNow from '@helpers/tsNow';
import {onDisk, startSettingsThread, useSettingsDisk} from '@/tests/helpers/settingsThreads';

useSettingsDisk();

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test('the next cache cleanup uses the limit saved while the service worker was running', async() => {
  const mb = 1024 * 1024;
  const settings = {cacheTTL: oneWeekInSeconds, cacheSize: 0};
  await onDisk().save('settings', settings);
  await startSettingsThread();
  const {watchCacheStoragesLifetime} = await import('@lib/serviceWorker/clearOldCache');

  const parts = Array.from({length: 101}, (_, i) => new Request('https://web.telegram.org/1-42?offset=' + i * mb));
  const cachedTime = tsNow(true);
  const remove = vi.fn(async() => true);
  const open = vi.fn(async(name: string) => ({
    keys: async() => name === 'cachedStreamChunks' ? parts : [],
    match: async(request: Request) => new Response(null, {headers: {
      [HTTPHeaderNames.cachedTime]: String(cachedTime - (request === parts[0] ? 60 : 0)),
      [HTTPHeaderNames.contentLength]: String(mb)
    }}),
    delete: remove
  }));
  vi.stubGlobal('caches', {open});

  vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']});
  watchCacheStoragesLifetime({onStorageError: async() => {}});
  await vi.advanceTimersByTimeAsync(20_000);
  await vi.waitFor(() => expect(open).toHaveBeenLastCalledWith('cachedHlsQualityFiles'));
  expect(remove).not.toHaveBeenCalled();

  await onDisk().save('settings', {...settings, cacheSize: 100 * mb});
  await vi.advanceTimersByTimeAsync(10 * 60_000);
  await vi.waitFor(() => expect(remove).toHaveBeenCalledExactlyOnceWith(parts[0]));
});
