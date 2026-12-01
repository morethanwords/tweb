import deferredPromise from '@helpers/cancellablePromise';

const mocks = vi.hoisted(() => ({
  addSharedObjectURLUpdateListener: vi.fn(),
  createSharedObjectURL: vi.fn(),
  getFile: vi.fn(),
  minimalBlockingIterateResponses: vi.fn(),
  pinObjectURL: vi.fn(() => vi.fn()),
  releaseSharedObjectURL: vi.fn(),
  save: vi.fn(),
  setSharedObjectURL: vi.fn(),
  currentAccount: 2
}));

vi.mock('@helpers/objectUrl', () => ({
  addSharedObjectURLUpdateListener: mocks.addSharedObjectURLUpdateListener,
  createSharedObjectURL: mocks.createSharedObjectURL,
  pinObjectURL: mocks.pinObjectURL,
  releaseSharedObjectURL: mocks.releaseSharedObjectURL,
  setSharedObjectURL: mocks.setSharedObjectURL
}));

vi.mock('@lib/accounts/getCurrentAccount', () => ({
  getCurrentAccount: () => mocks.currentAccount
}));

vi.mock('@lib/files/cacheStorage', () => ({
  default: class {
    constructor(public dbName: string) {}
    public getFile = mocks.getFile;
    public minimalBlockingIterateResponses = mocks.minimalBlockingIterateResponses;
    public save = mocks.save;
  }
}));

import ChatBackgroundStore from '@lib/chatBackgroundStore';
import {setAppSettingsSilent} from '@stores/appSettings';

function makeOwner(slug: string) {
  return `background:${JSON.stringify([2, `backgrounds/${slug}`])}`;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.currentAccount = 2;
});

describe('ChatBackgroundStore object URL ownership', () => {
  it('releases and forgets a temporary upload preview', () => {
    const slug = 'temporary-upload';
    const url = 'blob:temporary-background';
    const owner = makeOwner(slug);

    ChatBackgroundStore.setBackgroundUrlToCache({slug, url});
    ChatBackgroundStore.deleteBackgroundUrlFromCache({slug});
    ChatBackgroundStore.deleteBackgroundUrlFromCache({slug});

    expect(mocks.setSharedObjectURL).toHaveBeenCalledOnce();
    expect(mocks.setSharedObjectURL).toHaveBeenCalledWith(owner, url);
    expect(mocks.releaseSharedObjectURL).toHaveBeenCalledOnce();
    expect(mocks.releaseSharedObjectURL).toHaveBeenCalledWith(owner, url);
  });

  it('keeps a fresh URL when the entry was deleted mid-flight', async() => {
    const slug = 'deleted-mid-flight';
    const url = 'blob:background/fresh';
    const file = deferredPromise<Blob>();
    mocks.getFile.mockReturnValue(file);
    mocks.createSharedObjectURL.mockResolvedValue(url);

    const promise = ChatBackgroundStore.getBackground({slug});
    ChatBackgroundStore.deleteBackgroundUrlFromCache({slug});
    file.resolve(new Blob(['wallpaper']));

    await expect(promise).resolves.toBe(url);
    expect(mocks.releaseSharedObjectURL).not.toHaveBeenCalled();
    // * the resolved URL was re-cached despite the concurrent delete
    expect(ChatBackgroundStore.getBackground({slug})).toBe(url);

    ChatBackgroundStore.deleteBackgroundUrlFromCache({slug});
  });

  it('defers to a URL set concurrently while resolving from cache storage', async() => {
    const slug = 'superseded';
    const owner = makeOwner(slug);
    const file = deferredPromise<Blob>();
    mocks.getFile.mockReturnValue(file);
    mocks.createSharedObjectURL.mockResolvedValue('blob:background/stale');

    const promise = ChatBackgroundStore.getBackground({slug});
    ChatBackgroundStore.setBackgroundUrlToCache({slug, url: 'blob:background/concurrent'});
    file.resolve(new Blob(['wallpaper']));

    await expect(promise).resolves.toBe('blob:background/concurrent');
    expect(mocks.releaseSharedObjectURL).toHaveBeenCalledExactlyOnceWith(owner, 'blob:background/stale');
    expect(ChatBackgroundStore.getBackground({slug})).toBe('blob:background/concurrent');

    ChatBackgroundStore.deleteBackgroundUrlFromCache({slug});
  });

  it('pins the URL while persisting it to cache storage', async() => {
    const url = 'blob:background/pinned';
    const unpin = vi.fn();
    const blob = new Blob(['bytes']);
    const clonedResponse = {cloned: true};
    mocks.pinObjectURL.mockReturnValue(unpin);
    mocks.save.mockResolvedValue('saved');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      blob: () => Promise.resolve(blob),
      clone: () => clonedResponse
    }));

    try {
      await expect(ChatBackgroundStore.saveWallPaperToCache('pinned-slug', url)).resolves.toBe('saved');
    } finally {
      vi.unstubAllGlobals();
    }

    expect(mocks.pinObjectURL).toHaveBeenCalledExactlyOnceWith(url);
    expect(unpin).toHaveBeenCalledOnce();
    expect(mocks.save).toHaveBeenCalledWith({
      entryName: 'backgrounds/pinned-slug',
      response: clonedResponse,
      size: blob.size
    });
  });

  // * the cache of the themes' wallpapers is not encrypted with the passcode on, for the lock screen to draw one:
  // * a chat's wallpaper, which may be a photo the other side set, is kept apart from them
  describe('the cache the passcode does not cover', () => {
    const usedCaches = (mock: typeof mocks.getFile) => (mock.mock.contexts as {dbName: string}[]).map((storage) => storage.dbName);

    beforeEach(() => {
      setAppSettingsSilent({
        themes: [
          {name: 'day', settings: [{wallpaper: {_: 'wallPaper', slug: 'of-day-theme'}}]},
          {name: 'night', settings: {wallpaper: {_: 'wallPaper', slug: 'of-legacy-theme'}}}
        ]
      });
    });

    afterEach(() => {
      vi.unstubAllGlobals();
      setAppSettingsSilent({themes: undefined});
    });

    it('keeps only the wallpapers of the app\'s themes', async() => {
      const managers = {appThemesManager: {getWallPaperBySlug: vi.fn().mockResolvedValue({document: {}})}} as any;
      const appDownloadManager = {downloadMediaURL: vi.fn().mockResolvedValue('blob:background/downloaded')} as any;
      mocks.getFile.mockRejectedValue({type: 'NO_ENTRY_FOUND'});
      mocks.save.mockResolvedValue('saved');
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
        blob: () => Promise.resolve(new Blob(['bytes'])),
        clone: () => ({})
      }));

      const slugs = ['of-a-chat', 'of-day-theme', 'of-legacy-theme'];
      for(const slug of slugs) {
        await ChatBackgroundStore.getBackground({slug, canDownload: true, managers, appDownloadManager});
      }

      await vi.waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(slugs.length));
      expect(usedCaches(mocks.getFile)).toEqual(['cachedChatBackgrounds', 'cachedBackgrounds', 'cachedBackgrounds']);
      expect(usedCaches(mocks.save)).toEqual(['cachedChatBackgrounds', 'cachedBackgrounds', 'cachedBackgrounds']);

      // * picked for the theme in the settings: saved before the settings hold it
      await ChatBackgroundStore.saveWallPaperToCache('just-picked', 'blob:background/picked');
      expect(usedCaches(mocks.save).pop()).toBe('cachedBackgrounds');

      slugs.forEach((slug) => ChatBackgroundStore.deleteBackgroundUrlFromCache({slug}));
    });

    it('loses what an earlier version kept in it of chats', async() => {
      const cache = {delete: vi.fn().mockResolvedValue(true)};
      const requests = ['of-a-chat', 'of-a-chat?blur', 'of-day-theme', 'of-day-theme?blur', 'of-legacy-theme'].map((name) => {
        return {url: `https://web.telegram.org/backgrounds/${name}`};
      });
      mocks.minimalBlockingIterateResponses.mockImplementation(async(callback) => {
        for(const request of requests) {
          await callback({request, cache});
        }
      });

      await ChatBackgroundStore.deleteWallPapersNotOfAppThemes();

      expect(usedCaches(mocks.minimalBlockingIterateResponses)).toEqual(['cachedBackgrounds']);
      expect(cache.delete.mock.calls.map(([request]) => request)).toEqual(requests.slice(0, 2));
    });
  });

  it('preloads wallpapers in parallel without materializing URLs', async() => {
    const downloadMediaVoid = vi.fn(() => new Promise<void>(() => {}));
    const wallPapers = [
      {_: 'wallPaper', slug: 'first', document: {_: 'document', id: '1'}},
      {_: 'wallPaper', slug: 'second', document: {_: 'document', id: '2'}}
    ] as any[];
    const managers = {
      appThemesManager: {getWallPapers: vi.fn().mockResolvedValue(wallPapers)}
    } as any;

    await ChatBackgroundStore.preloadWallPapers(managers, {downloadMediaVoid} as any);

    expect(downloadMediaVoid).toHaveBeenCalledTimes(2);
    expect(ChatBackgroundStore.getCachedWallPapers()).toBe(wallPapers);
    expect(mocks.createSharedObjectURL).not.toHaveBeenCalled();
    expect(mocks.setSharedObjectURL).not.toHaveBeenCalled();
  });

  it('keeps the cached wallpaper list to the account it was loaded for', () => {
    const wallPapers = [{_: 'wallPaper', slug: 'uploaded', document: {_: 'document', id: '3'}}] as any[];
    ChatBackgroundStore.setCachedWallPapers(wallPapers);

    mocks.currentAccount = 1;
    expect(ChatBackgroundStore.getCachedWallPapers()).toBeUndefined();

    mocks.currentAccount = 2;
    expect(ChatBackgroundStore.getCachedWallPapers()).toBe(wallPapers);
  });
});

// * a wallpaper's pattern is unpacked into its picture only when the download says it is a wallpaper's, and the file
// * is kept by its document: every way a wallpaper is downloaded says so, or the first one keeps the raw file for all
describe('ChatBackgroundStore wallpaper downloads', () => {
  const document = {_: 'document', id: '7', mime_type: 'application/x-tgwallpattern'};
  const wallPaper = {_: 'wallPaper', id: '1', slug: 'pattern-slug', document, pFlags: {pattern: true}};

  it('asks for the picture of a wallpaper it draws', async() => {
    mocks.getFile.mockRejectedValue({type: 'NO_ENTRY_FOUND'});
    mocks.save.mockResolvedValue(undefined);
    const downloadMediaURL = vi.fn(async() => 'blob:pattern');
    const managers = {appThemesManager: {getWallPaperBySlug: async() => wallPaper}};
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('<svg/>'));

    await ChatBackgroundStore.getBackground({slug: 'pattern-slug', canDownload: true, managers, appDownloadManager: {downloadMediaURL}} as any);
    expect(downloadMediaURL).toHaveBeenCalledWith(expect.objectContaining({media: document, wallPaper: true}));
    ChatBackgroundStore.deleteBackgroundUrlFromCache({slug: 'pattern-slug'});
  });

  it('asks for the pictures of the wallpapers it fetches ahead', async() => {
    const downloadMediaVoid = vi.fn(async() => {});
    const managers = {appThemesManager: {getWallPapers: async() => [wallPaper]}};

    await ChatBackgroundStore.preloadWallPapers(managers as any, {downloadMediaVoid} as any);
    expect(downloadMediaVoid).toHaveBeenCalledWith(expect.objectContaining({media: document, wallPaper: true}));
  });
});
