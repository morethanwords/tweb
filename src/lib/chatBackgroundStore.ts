import {DEFAULT_BACKGROUND_SLUG} from '@config/app';
import toArray from '@helpers/array/toArray';
import readBlobAsDataURL from '@helpers/blob/readBlobAsDataURL';
import blur from '@helpers/blur';
import canvasToBlob from '@helpers/canvas/canvasToBlob';
import type {Document, WallPaper} from '@layer';
import type {AppThemeSettings} from '@config/state';

import type AppDownloadManagerInstance from '@lib/appDownloadManager';
import type {ReadingManagers} from '@lib/managers';
import CacheStorageController from '@lib/files/cacheStorage';
import StaticUtilityClass from '@lib/staticUtilityClass';
import {getCurrentAccount} from '@lib/accounts/getCurrentAccount';
import rootScope from '@lib/rootScope';
import type {ActiveAccountNumber} from '@lib/accounts/types';
import {
  addSharedObjectURLUpdateListener,
  createSharedObjectURL,
  pinObjectURL,
  releaseSharedObjectURL,
  setSharedObjectURL
} from '@helpers/objectUrl';
import {makeObjectUrlOwner, parseObjectUrlOwner} from '@helpers/objectUrlUtils';
import forgetFailedRequest from '@helpers/forgetFailedRequest';
import {appSettings} from '@stores/appSettings';
import {unwrap} from 'solid-js/store';

namespace ChatBackgroundStore {
  export type BackgroundPromises = {
    [owner: string]: MaybePromise<string>
  };

  export type GetBackgroundArgs = {
    slug: string;
    canDownload?: boolean;
    blur?: boolean;

    managers?: ReadingManagers;
    appDownloadManager?: typeof AppDownloadManagerInstance;
  };

  export type SetBackgroundUrlToCacheArgs = {
    slug: string;
    url: string;
    blur?: boolean;
  };
}

class ChatBackgroundStore extends StaticUtilityClass {
  // * the wallpapers of the app's themes, which the user picked: never encrypted, the lock screen draws the current
  // * one before the passcode is entered
  private static cacheStorage = new CacheStorageController('cachedBackgrounds');
  // * any other - a chat's, which the other side may have set to a photo of theirs, a tile's in a picker: these are
  // * covered by the passcode as the rest of the media is
  private static chatsCacheStorage = new CacheStorageController('cachedChatBackgrounds');
  private static backgroundPromises: ChatBackgroundStore.BackgroundPromises = {};
  private static isListeningForObjectURLUpdates = false;

  private static ensureObjectURLUpdates() {
    if(this.isListeningForObjectURLUpdates) {
      return;
    }

    this.isListeningForObjectURLUpdates = true;
    rootScope.addEventListener('worker_replaced', () => {
      this.backgroundPromises = {};
    });
    addSharedObjectURLUpdateListener(({owner, url, previousUrl}) => {
      const details = parseObjectUrlOwner(owner);
      if(details?.namespace !== 'background') {
        return;
      }

      if(url === undefined) {
        if(this.backgroundPromises[owner] === previousUrl) {
          delete this.backgroundPromises[owner];
        }
      } else {
        this.backgroundPromises[owner] = url;
      }
    });
  }

  /** Synchronously readable so the wallpaper picker builds its grid in the first frame of the tab-open slide. Read through `getCachedWallPapers`: the list is the account's own and the tab may have switched to another since. */
  private static cachedWallPapers: WallPaper[] | undefined;
  private static cachedWallPapersAccount: ActiveAccountNumber;

  public static getCachedWallPapers() {
    return this.cachedWallPapersAccount === getCurrentAccount() ? this.cachedWallPapers : undefined;
  }

  public static setCachedWallPapers(wallPapers: WallPaper[] | undefined) {
    this.cachedWallPapers = wallPapers;
    this.cachedWallPapersAccount = getCurrentAccount();
  }

  public static getWallPaperStorageUrl(slug: string, blur?: boolean) {
    return `backgrounds/${slug}${blur ? '?blur' : ''}`;
  }

  private static isWallPaperOfAppTheme(slug: string) {
    // * `unwrap`: not to be tracked by whoever draws the background; legacy state may hold a single settings object
    return !!unwrap(appSettings).themes?.some((theme) => {
      return toArray<AppThemeSettings>(theme.settings ?? []).some((settings) => {
        return (settings?.wallpaper as WallPaper.wallPaper)?.slug === slug;
      });
    });
  }

  private static getCacheStorage(slug: string) {
    return this.isWallPaperOfAppTheme(slug) ? this.cacheStorage : this.chatsCacheStorage;
  }

  public static hasWallPaperStorageUrl(slug: string, blur?: boolean) {
    const storageUrl = this.getWallPaperStorageUrl(slug, blur);
    return this.getCacheStorage(slug).has(storageUrl);
  }

  /** A theme's wallpaper stays cached after another is picked for it, and the passcode does not cover that cache: what is not of a theme now goes. */
  public static deleteWallPapersNotOfAppThemes() {
    return this.cacheStorage.minimalBlockingIterateResponses(async({request, cache}) => {
      const slug = new URL(request.url).pathname.split('/').pop();
      if(!slug || !this.isWallPaperOfAppTheme(slug)) {
        await cache.delete(request);
      }
    });
  }

  private static getBackgroundObjectUrlOwner(storageUrl: string) {
    return makeObjectUrlOwner('background', getCurrentAccount(), storageUrl);
  }

  public static getBackground({
    slug,
    canDownload,
    blur,

    managers,
    appDownloadManager
  }: ChatBackgroundStore.GetBackgroundArgs) {
    this.ensureObjectURLUpdates();
    const storageUrl = this.getWallPaperStorageUrl(slug, blur);
    const owner = this.getBackgroundObjectUrlOwner(storageUrl);
    const existing = this.backgroundPromises[owner];
    if(existing) {
      return existing;
    }

    const canReallyDownload = canDownload && !!managers && !!appDownloadManager;

    const cacheStorage = this.getCacheStorage(slug);
    const promise: Promise<string> = cacheStorage.getFile(storageUrl).then(async(blob) => {
      const url = await createSharedObjectURL(blob, owner);
      const current = this.backgroundPromises[owner];
      // * superseded by a concurrent setBackgroundUrlToCache — keep that value;
      // * a plain delete mid-flight keeps our fresh URL valid
      if(current !== promise && current !== undefined) {
        if(current !== url) {
          releaseSharedObjectURL(owner, url);
        }
        return current;
      }

      return this.backgroundPromises[owner] = url;
    }, canReallyDownload ? async(err) => {
      if((err as ApiError).type !== 'NO_ENTRY_FOUND') {
        throw err;
      }

      const wallPaper = await managers.appThemesManager.getWallPaperBySlug(slug);
      let url = await appDownloadManager.downloadMediaURL({
        media: (wallPaper as WallPaper.wallPaper).document as Document.document,
        wallPaper: true
      });

      if(blur) {
        url = await this.blurWallPaperImage(url);
      }

      this.saveWallPaperToCache(slug, url, blur, cacheStorage);
      const current = this.backgroundPromises[owner];
      if(current !== promise && current !== undefined) {
        return current;
      }

      setSharedObjectURL(owner, url);
      return this.backgroundPromises[owner] = url;
    } : undefined);
    forgetFailedRequest(promise, () => this.backgroundPromises[owner], () => delete this.backgroundPromises[owner]);
    this.backgroundPromises[owner] = promise;
    return promise;
  }

  public static blurWallPaperImage(url: string) {
    const {canvas, promise} = blur(url, 12, 4);
    // not `toDataURL`: it encodes a whole screen at once, over a second of a phone's main thread
    return promise.then(() => canvasToBlob(canvas, 'image/jpeg', .95)).then(readBlobAsDataURL);
  }

  /** Into the app themes' cache unless another is given; called for a wallpaper just picked, before the settings hold it. */
  public static async saveWallPaperToCache(slug: string, url: string, blur?: boolean, cacheStorage = this.cacheStorage) {
    if(!slug || slug === DEFAULT_BACKGROUND_SLUG) {
      return;
    }

    const release = pinObjectURL(url);
    try {
      const response = await fetch(url);
      const clonedResponse = response.clone();
      const blob = await response.blob();

      const result = await cacheStorage.save({
        entryName: this.getWallPaperStorageUrl(slug, blur),
        response: clonedResponse,
        size: blob.size
      });
      return result;
    } finally {
      release();
    }
  }

  public static setBackgroundUrlToCache({slug, url, blur}: ChatBackgroundStore.SetBackgroundUrlToCacheArgs) {
    this.ensureObjectURLUpdates();
    const storageUrl = this.getWallPaperStorageUrl(slug, blur);
    const owner = this.getBackgroundObjectUrlOwner(storageUrl);
    setSharedObjectURL(owner, url);
    this.backgroundPromises[owner] = url;
  }

  public static deleteBackgroundUrlFromCache({slug, blur}: Omit<ChatBackgroundStore.SetBackgroundUrlToCacheArgs, 'url'>) {
    const storageUrl = this.getWallPaperStorageUrl(slug, blur);
    const owner = this.getBackgroundObjectUrlOwner(storageUrl);
    const url = this.backgroundPromises[owner];
    delete this.backgroundPromises[owner];

    if(typeof(url) === 'string') {
      releaseSharedObjectURL(owner, url);
    }
  }

  public static async preloadWallPapers(
    managers: ReadingManagers,
    appDownloadManager: typeof AppDownloadManagerInstance
  ) {
    let wallPapers: WallPaper[];
    try {
      wallPapers = await managers.appThemesManager.getWallPapers();
    } catch(err) {
      return;
    }

    this.setCachedWallPapers(wallPapers);

    for(const wallPaper of wallPapers) {
      const {slug, document} = wallPaper as WallPaper.wallPaper;
      // Color-only wallpapers have no slug; the default pattern is bundled — neither downloads.
      if(!slug || slug === DEFAULT_BACKGROUND_SLUG || !document) {
        continue;
      }

      // `downloadMediaVoid` warms the persistent cache without retaining each Blob or creating object URLs in this tab.
      Promise.resolve(appDownloadManager.downloadMediaVoid({media: document as Document.document, wallPaper: true})).catch(() => {});
    }
  }
}

export default ChatBackgroundStore;
