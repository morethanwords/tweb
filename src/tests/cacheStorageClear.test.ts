import CacheStorageController from '@lib/files/cacheStorage';
import withTimeout from '@helpers/schedulers/withTimeout';
import createFakeCacheStorage from '@/tests/helpers/fakeCacheStorage';

// * The browser's CacheStorage as it treats a deleted cache: the name goes at once, while the cache itself - and every
// * file of it on disk - stays for as long as anything holds it (a handle, a Blob read from it). Entries deleted through
// * a handle go, deleted cache or not. Turning the passcode on clears the caches of what was stored in the clear: the
// * files of the entries have to go then, not only the name.
const {stores, getStore, caches} = createFakeCacheStorage();
const listing = {hangs: false, opens: true};
vi.stubGlobal('caches', {
  ...caches,
  open: async(name: string) => {
    if(!listing.opens) throw new DOMException('Unexpected internal error.', 'UnknownError');
    const cache = await caches.open(name);
    // * a cache too large to be listed
    if(listing.hangs) cache.keys = () => new Promise<never>(() => {});
    return cache;
  }
});

beforeEach(() => {
  stores.clear();
  listing.hangs = false;
  listing.opens = true;
});

async function storeInTheClear(paths: string[]) {
  const cache = await caches.open('cachedFiles');
  for(const path of paths) await cache.put(path, new Response('photo ' + path));
  return getStore('cachedFiles');
}

test('clearing a cache removes its entries, not only its name', async() => {
  const entries = await storeInTheClear(['/photo_1', '/photo_2', '/document_3']);

  await CacheStorageController.clearStoragesByNames(['cachedFiles']);

  expect(stores.has('cachedFiles')).toBe(false);
  await vi.waitFor(() => expect([...entries.keys()]).toEqual([]));
});

test('a cache too large to be listed does not hold the clearing up', async() => {
  await storeInTheClear(['/photo_1']);
  listing.hangs = true;

  expect(await withTimeout(CacheStorageController.clearStoragesByNames(['cachedFiles']).then(() => 'cleared'), 1000, 'still clearing')).toBe('cleared');
  expect(stores.has('cachedFiles')).toBe(false);
});

test('a cache that cannot be opened is still deleted', async() => {
  await storeInTheClear(['/photo_1']);
  listing.opens = false;

  await CacheStorageController.clearStoragesByNames(['cachedFiles']);
  expect(stores.has('cachedFiles')).toBe(false);
});
