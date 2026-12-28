import {createEffect, createResource, createSignal, on, onCleanup, onMount, Show} from 'solid-js';
import {render} from 'solid-js/web';
import {averageColor} from '@helpers/averageColor';
import deferredPromise, {bindPromiseToDeferred, CancellablePromise} from '@helpers/cancellablePromise';
import {attachClickEvent, simulateClickEvent} from '@helpers/dom/clickEvent';
import Modes from '@config/modes';
import findUpClassName from '@helpers/dom/findUpClassName';
import markGridCornerItem, {GRID_CORNER_CLASSES} from '@helpers/dom/markGridCornerItem';
import highlightingColor from '@helpers/highlightingColor';
import ChatBackgroundGradientRenderer from '@components/chat/gradientRenderer';
import {ChatBackground as ChatBackgroundLayer} from '@components/chat/bubbles/chatBackground';
import {BaseTheme, Document, PhotoSize, WallPaper, WebDocument} from '@layer';
import getPreviewURLFromThumb from '@helpers/getPreviewURLFromThumb';
import {MyDocument} from '@appManagers/appDocsManager';
import appDownloadManager, {AppDownloadManager} from '@lib/appDownloadManager';
import I18n from '@lib/langPack';
import rootScope from '@lib/rootScope';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import type {AppManagers} from '@lib/managers';
import {i18n} from '@lib/langPack';
import {useAppSettings} from '@stores/appSettings';
import {unwrap} from 'solid-js/store';
import Section from '@components/section';
import Row from '@components/rowTsx';
import Button from '@components/buttonTsx';
import CheckboxFieldTsx from '@components/checkboxFieldTsx';
import ProgressivePreloader from '@components/preloader';
import {AppTheme, AppThemeSettings} from '@config/state';
import {blendWallpaperForTinted} from '@config/themePresets';
import themeController from '@helpers/themeController';
import requestFile from '@helpers/files/requestFile';
import prepareWallPaperImage from '@helpers/files/prepareWallPaperImage';
import {toastNew} from '@components/toast';
import {getColorsFromWallPaper} from '@helpers/color';
import ChatBackgroundStore from '@lib/chatBackgroundStore';
import ListenerSetter from '@helpers/listenerSetter';
import LazyLoadQueue from '@components/lazyLoadQueue';
import {subscribeOn} from '@helpers/solid/subscribeOn';
import {useSuperTab} from '@components/solidJsTabs/superTabProvider';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import noop from '@helpers/noop';

const needBlur = (wallPaper: WallPaper | undefined, respectPattern = true) => {
  const blur = wallPaper?.settings?.pFlags?.blur;
  return !!(blur && (!respectPattern || !(wallPaper as WallPaper.wallPaper).pFlags.pattern));
};

export const getWallPaperKey = (wallPaper: WallPaper) => '' + wallPaper.id;
export const WALLPAPER_FILE_TYPES = 'image/x-png,image/png,image/jpeg';
const getWallPaperKeyFromTheme = (theme: AppTheme) => {
  const wallPaper = themeController.getThemeSettings(theme)?.wallpaper;
  return wallPaper ? getWallPaperKey(wallPaper) : '';
};

// kept on `AppBackgroundTab`: callers reach it through `themeController.AppBackgroundTab`

export class AppBackgroundTab {
  public static tempId = 0;

  // `theme.name` is synthetic: it picks ChatBackground's style for the slot (`tinted` overlay, `night` mask).
  // With `lazyLoadQueue` the expensive `<ChatBackground>` mount (download + raster) waits until the tile is in view; callers with a few tiles omit it.
  public static addWallPaper(
    wallPaper: WallPaper,
    container = document.createElement('div'),
    forBaseTheme?: BaseTheme['_'],
    // Size the canvas to the preview tile. The viewport-sized default uses roughly 250 times as many pixels for the same thumbnail.
    size: {width: number, height: number} = {width: 72, height: 96},
    lazyLoadQueue?: LazyLoadQueue
  ) {
    const colors = getColorsFromWallPaper(wallPaper);
    const hasFile = wallPaper._ === 'wallPaper';
    const isPattern = hasFile && !!(wallPaper as WallPaper.wallPaper).pFlags.pattern;
    if((hasFile && isPattern && !colors)) {
      return;
    }

    container.classList.add('background-item');
    container.dataset.id = '' + wallPaper.id;

    const media = document.createElement('div');
    media.classList.add('background-item-media');
    const skeletonStops = colors ? colors.split(',') : undefined;
    const file = hasFile ? (wallPaper as WallPaper.wallPaper).document as Document.document : undefined;
    const strippedThumb = !skeletonStops && file?.thumbs?.find((thumb) => thumb._ === 'photoStrippedSize');
    media.style.background = skeletonStops ?
      (skeletonStops.length > 1 ? `linear-gradient(135deg, ${skeletonStops.join(', ')})` : skeletonStops[0]) :
      strippedThumb ?
        `center / cover url("${getPreviewURLFromThumb(file as MyDocument, strippedThumb as PhotoSize.photoStrippedSize)}")` :
        '#000';
    container.append(media);

    const themeName: AppTheme['name'] =
      forBaseTheme === 'baseThemeTinted' ? 'tinted' :
      forBaseTheme === 'baseThemeNight' ? 'night' :
      'day';
    const theme = {name: themeName} as AppTheme;

    const deferred = deferredPromise<void>();
    let disposeRoot: (() => void) | undefined;
    let disposed = false;
    const mount = () => {
      if(disposed) return deferred;
      disposeRoot = render(() => (
        <ChatBackgroundLayer
          theme={theme}
          wallPaper={wallPaper}
          transition="instant"
          colorsFirst
          width={size.width}
          height={size.height}
          onReady={() => deferred.resolve()}
        />
      ), media);
      return deferred;
    };
    const dispose = () => {
      disposed = true;
      disposeRoot?.();
    };

    if(lazyLoadQueue) {
      lazyLoadQueue.push({div: container, load: () => mount()});
    } else {
      mount();
    }

    return {
      container,
      media,
      loadPromise: deferred as Promise<void>,
      dispose
    };
  }

  /** Not uploaded yet: upload it with `appDocsManager.uploadWallPaper(wallPaper.id)`. */
  public static async prepareWallPaperFromFile(file: File, managers: AppManagers) {
    file = await prepareWallPaperImage(file);
    const wallPaper = await managers.appDocsManager.prepareWallPaperUpload(file);
    const uploadDoc = (wallPaper as WallPaper.wallPaper).document as Document.document;
    if(uploadDoc) {
      const cacheContext = await managers.thumbsStorage.getCacheContext(uploadDoc);
      ChatBackgroundStore.setBackgroundUrlToCache({
        slug: (wallPaper as WallPaper.wallPaper).slug,
        url: cacheContext.url
      });
    }

    return {wallPaper, file};
  }

  /** The managers are the session's of whoever asked, read before the file dialog opened. */
  public static async pickWallPaperFile(managers: AppManagers) {
    let file: File;
    try {
      file = await requestFile(WALLPAPER_FILE_TYPES);
    } catch(err) {
      return;
    }

    try {
      return await this.prepareWallPaperFromFile(file, managers);
    } catch(err) {
      console.error('wallpaper upload: cannot prepare the image', err);
      toastNew({langPackKey: 'Error.AnError'});
    }
  }

  public static setBackgroundDocument = (
    wallPaper: WallPaper,
    themeSettings?: AppThemeSettings,
    onBeforeApply?: () => void
  ) => {
    const managers = bindManagersToSession(rootScope.managers);
    const _tempId = ++AppBackgroundTab.tempId;
    let canceled = false;
    const middleware = () => !canceled && _tempId === AppBackgroundTab.tempId;

    const doc = (wallPaper as WallPaper.wallPaper).document as MyDocument;
    const deferred = deferredPromise<void>();
    // Cancel only this application locally: forwarding cancel into AppDownloadManager would also abort the shared wallpaper grid tile preview download.
    deferred.cancel = () => {
      if(canceled) return;
      canceled = true;
      deferred.reject({type: 'DOWNLOAD_CANCELED'});
    };
    let download: Promise<void> | ReturnType<AppDownloadManager['downloadMediaURL']>;
    const downloadWallPaper = () => appDownloadManager.downloadMediaURL({
      media: doc,
      wallPaper: true,
      queueId: hotReloadGuard.appImManager.chat.bubbles ? hotReloadGuard.appImManager.chat.bubbles.lazyLoadQueue.queueId : 0
    });
    if(doc) {
      download = downloadWallPaper();
      deferred.addNotifyListener = download.addNotifyListener.bind(download);
    } else {
      download = Promise.resolve();
    }

    download.then(async() => {
      if(!middleware()) {
        deferred.resolve();
        return;
      }

      const hadSettings = !!themeSettings;
      const resolvedThemeSettings = themeSettings ?? themeController.getThemeSettings(themeController.getTheme());
      // an explicit themeSettings comes only from applyNewTheme, already blended; direct calls on tinted base blend here
      if(!hadSettings && themeController.getTheme().name === 'tinted') {
        wallPaper = blendWallpaperForTinted(wallPaper, resolvedThemeSettings.accent_color);
      }
      const onReady = (url?: string) => {
        let getPixelPromise: Promise<Uint8ClampedArray>;
        const backgroundColor = getColorsFromWallPaper(wallPaper);
        if(url && !backgroundColor) {
          getPixelPromise = averageColor(url);
        } else {
          const {gradientRenderer} = ChatBackgroundGradientRenderer.create(backgroundColor);
          getPixelPromise = Promise.resolve(gradientRenderer.getAverageColor());
        }

        const slug = (wallPaper as WallPaper.wallPaper).slug;
        Promise.all([
          getPixelPromise,
          url ? ChatBackgroundStore.saveWallPaperToCache(slug, url) : undefined
        ]).then(([pixel]) => {
          if(!middleware()) {
            deferred.resolve();
            return;
          }

          const hsla = highlightingColor(Array.from(pixel) as any);

          if(hadSettings) {
            // applyNewTheme passes a mutable settings object; update it and install the theme synchronously before applyCurrentTheme reads it.
            resolvedThemeSettings.wallpaper = wallPaper;
            resolvedThemeSettings.highlightingColor = hsla;
            onBeforeApply?.();
          } else {
            // themeSettings is a readonly Solid store node: assigning to it is silently dropped, so persist through the store setter (it updates synchronously, which applyCurrentTheme below needs)
            themeController.setWallpaperForCurrentTheme(wallPaper, hsla);
          }

          return hotReloadGuard.appImManager.applyCurrentTheme({
            slug,
            backgroundUrl: url,
            broadcastEvent: true
          }).then(() => deferred.resolve());
        }).catch(deferred.reject.bind(deferred));
      };

      if(!doc) {
        onReady();
        return;
      }

      const cacheContext = await managers.thumbsStorage.getCacheContext(doc);
      if(needBlur(wallPaper)) {
        setTimeout(async() => {
          try {
            if(!middleware()) {
              deferred.resolve();
              return;
            }

            const currentCacheContext = await managers.thumbsStorage.getCacheContext(doc);
            const sourceUrl = currentCacheContext.url || await downloadWallPaper();
            if(!middleware()) {
              deferred.resolve();
              return;
            }

            const url = await ChatBackgroundStore.blurWallPaperImage(sourceUrl);
            if(!middleware()) {
              deferred.resolve();
              return;
            }

            onReady(url);
          } catch(error) {
            deferred.reject(error);
          }
        }, 200);
      } else if(middleware()) {
        onReady(cacheContext.url);
      } else {
        deferred.resolve();
      }
    }).catch(deferred.reject.bind(deferred));

    return deferred;
  };
}

export function buildFromWallPapers(build: (wallPapers: WallPaper[]) => void) {
  let built = false;
  const buildOnce = (wallPapers: WallPaper[]) => {
    if(built) return;
    built = true;
    build(wallPapers);
  };

  const cachedWallPapers = ChatBackgroundStore.getCachedWallPapers();
  if(cachedWallPapers) {
    buildOnce(cachedWallPapers);
  }

  // offline the list does not come: the grid keeps what the cache gave it, and a failed resource read in the effect below would throw
  const [wallPapersResource] = createResource(() => rootScope.managers.appThemesManager.getWallPapers().catch((err) => {
    console.error('wallpapers: cannot load the list', err);
    return undefined;
  }));
  createEffect(on(wallPapersResource, (wallPapers) => {
    if(!wallPapers) return;
    ChatBackgroundStore.setCachedWallPapers(wallPapers);
    buildOnce(wallPapers);
  }));
}

/** The container it sits in takes the `background-container` class for the tiles' styles. */
export function createWallPaperGrid(options: {
  listenerSetter: ListenerSetter,
  onClick: (wallPaper: WallPaper, tile: HTMLElement) => void
}) {
  const grid = document.createElement('div');
  grid.classList.add('search-super-content-media-grid');

  const wallPapersByElement = new Map<HTMLElement, WallPaper>();
  const elementsByKey = new Map<string, HTMLElement>();
  const disposers: (() => void)[] = [];

  // a thumbnail costs ~57 ms (file fetch + SVG raster): LazyLoadQueue builds only the tiles scrolled into view
  const lazyLoadQueue = new LazyLoadQueue();

  const add = (wallPaper: WallPaper, append = true, label = I18n.format('ChatBackground', true)) => {
    const result = AppBackgroundTab.addWallPaper(wallPaper, undefined, undefined, undefined, lazyLoadQueue);
    if(!result) {
      return;
    }

    const {container, media, dispose} = result;
    container.classList.add('grid-item');
    // here and not in the static builder: the theme picker nests the same element inside its own tiles
    container.setAttribute('role', 'button');
    if(Modes.a11y) container.setAttribute('tabindex', '0');
    container.setAttribute('aria-label', label);
    container.setAttribute('aria-pressed', 'false');
    media.classList.add('grid-item-media');
    disposers.push(dispose);

    wallPapersByElement.set(container, wallPaper);
    elementsByKey.set(getWallPaperKey(wallPaper), container);

    grid[append ? 'append' : 'prepend'](container);
    return result;
  };

  const setActive = (key: string) => {
    const active = grid.querySelector('.active');
    const target = elementsByKey.get(key);
    if(active === target) return;

    active?.classList.remove('active', ...GRID_CORNER_CLASSES);
    active?.setAttribute('aria-pressed', 'false');
    if(target) {
      target.classList.add('active');
      target.setAttribute('aria-pressed', 'true');
      markGridCornerItem(grid, target);
    }
  };

  const rekey = (tile: HTMLElement, wallPaper: WallPaper) => {
    const previous = wallPapersByElement.get(tile);
    if(previous) elementsByKey.delete(getWallPaperKey(previous));
    wallPapersByElement.set(tile, wallPaper);
    elementsByKey.set(getWallPaperKey(wallPaper), tile);
  };

  attachClickEvent(grid, (e) => {
    const tile = findUpClassName(e.target, 'grid-item') as HTMLElement;
    const wallPaper = tile && wallPapersByElement.get(tile);
    if(wallPaper) {
      options.onClick(wallPaper, tile);
    }
  }, {listenerSetter: options.listenerSetter});

  if(Modes.a11y) options.listenerSetter.add(grid)('keydown', (e: KeyboardEvent) => {
    if(e.key !== 'Enter' && e.key !== ' ') return;
    const tile = findUpClassName(e.target, 'grid-item') as HTMLElement;
    if(!tile) return;
    e.preventDefault();
    simulateClickEvent(tile);
  });

  const destroy = () => {
    disposers.forEach((dispose) => dispose());
    lazyLoadQueue.clear();
  };

  return {
    grid,
    add,
    setActive,
    rekey,
    getWallPaper: (tile: HTMLElement) => wallPapersByElement.get(tile),
    getTile: (wallPaper: WallPaper) => elementsByKey.get(getWallPaperKey(wallPaper)),
    destroy
  };
}

const ChatBackground = () => {
  const [tab] = useSuperTab();

  const clicked = new Set<DocId>();

  const getTheme = () => themeController.getTheme();

  const [loaded, setLoaded] = createSignal(false);

  const listenerSetter = new ListenerSetter();
  const wallPaperGrid = createWallPaperGrid({
    listenerSetter,
    onClick: (wallPaper, tile) => onGridClick(wallPaper, tile)
  });
  const {grid} = wallPaperGrid;

  const getActiveThemeSettings = () => themeController.getThemeSettings(getTheme());
  const getBlurDisabled = () => {
    const wallPaper = getActiveThemeSettings()?.wallpaper;
    return !wallPaper || wallPaper._ === 'wallPaperNoFile' || !!wallPaper.pFlags.pattern;
  };
  const blurSignal = createSignal(needBlur(getActiveThemeSettings()?.wallpaper, false));
  const [blur, setBlur] = blurSignal;
  const [blurDisabled, setBlurDisabled] = createSignal(getBlurDisabled());

  const syncBlurControl = () => {
    setBlur(needBlur(getActiveThemeSettings()?.wallpaper, false));
    setBlurDisabled(getBlurDisabled());
  };

  const changeWallPaperBlur = async(wallPaper: WallPaper, blur: boolean) => {
    (wallPaper.settings ??= {_: 'wallPaperSettings', pFlags: {}}).pFlags.blur = blur || undefined;
    const [appSettings, setAppSettings] = useAppSettings();
    // * the themes, which the wallpaper is in: what this tab has of the other settings may be older than what is stored
    await setAppSettings('themes', unwrap(appSettings).themes);
  };

  const setBackgroundDocument = (
    wallPaper: WallPaper,
    themeSettings?: AppThemeSettings
  ): CancellablePromise<void> => {
    if(blurDisabled()) {
      return AppBackgroundTab.setBackgroundDocument(wallPaper, themeSettings);
    }

    const deferred = deferredPromise<void>();
    let inner: CancellablePromise<void> | undefined;
    let canceled = false;
    deferred.cancel = () => {
      if(canceled) return;
      canceled = true;
      if(inner) {
        inner.cancel?.();
      } else {
        deferred.reject({type: 'DOWNLOAD_CANCELED'});
      }
    };

    changeWallPaperBlur(wallPaper, blur()).then(() => {
      if(canceled) {
        return;
      }

      inner = AppBackgroundTab.setBackgroundDocument(wallPaper, themeSettings);
      inner.addNotifyListener((...args) => deferred.notifyAll?.(...args));
      bindPromiseToDeferred(inner, deferred);
    }, (err) => {
      if(!canceled) deferred.reject(err);
    });

    return deferred;
  };

  const setActive = () => {
    syncBlurControl();
    wallPaperGrid.setActive(getWallPaperKeyFromTheme(getTheme()));
  };

  const addWallPaper = (wallPaper: WallPaper, append = true) => {
    const result = wallPaperGrid.add(wallPaper, append);
    if(result && getWallPaperKeyFromTheme(getTheme()) === getWallPaperKey(wallPaper)) {
      result.container.classList.add('active');
      result.container.setAttribute('aria-pressed', 'true');
    }

    return result;
  };

  onCleanup(() => {
    listenerSetter.removeAll();
    wallPaperGrid.destroy();
  });

  const onUploadClick = () => {
    const managers = bindManagersToSession(rootScope.managers);
    AppBackgroundTab.pickWallPaperFile(managers).then((picked) => {
      if(!picked) return;
      const {wallPaper, file} = picked;
      const added = addWallPaper(wallPaper, false);
      if(!added) return;
      const {container} = added;

      const uploadPromise = managers.appDocsManager.uploadWallPaper(wallPaper.id);
      const uploadDeferred: CancellablePromise<any> = appDownloadManager.getNewDeferredForUpload(file.name, uploadPromise);

      const deferred = deferredPromise<void>();
      deferred.addNotifyListener = uploadDeferred.addNotifyListener.bind(uploadDeferred);
      deferred.cancel = uploadDeferred.cancel;

      uploadDeferred.then((wallPaper) => {
        clicked.delete(key);
        wallPaperGrid.rekey(container, wallPaper);

        setBackgroundDocument(wallPaper).then(() => deferred.resolve(), deferred.reject.bind(deferred));
      }, deferred.reject.bind(deferred));

      const key = getWallPaperKey(wallPaper);
      const releaseUploadPreview = () => {
        ChatBackgroundStore.deleteBackgroundUrlFromCache({
          slug: (wallPaper as WallPaper.wallPaper).slug
        });
      };
      deferred.then(releaseUploadPreview, releaseUploadPreview);
      deferred.catch((error: ApiError) => {
        container.remove();
        if(error?.type !== 'DOWNLOAD_CANCELED' && error?.type !== 'UPLOAD_CANCELED') {
          toastNew({langPackKey: 'Error.AnError'});
        }
      });

      const preloader = new ProgressivePreloader({
        isUpload: true,
        cancelable: true,
        tryAgainOnFail: false
      });

      clicked.add(key);

      preloader.attach(container, false, deferred);
    });
  };

  const onResetClick = () => {
    // `theme.settings` is a readonly store node: resetActiveTheme() rebuilds through the setter and re-applies the background itself
    themeController.resetActiveTheme().then(() => {
      syncBlurControl();
    });
  };

  const onBlurChange = async(blur: boolean) => {
    const activeWallPaper = getActiveThemeSettings()?.wallpaper;
    if(!activeWallPaper) return;
    await changeWallPaperBlur(activeWallPaper, blur);

    setTimeout(() => {
      const active = grid.querySelector<HTMLElement>('.active');
      if(!active) return;

      const wallpaper = wallPaperGrid.getWallPaper(active);
      if(!wallpaper || wallpaper._ === 'wallPaperNoFile' || wallpaper.pFlags.pattern) {
        return;
      }

      setBackgroundDocument(wallpaper).catch(noop);
    }, 100);
  };

  const onGridClick = (wallPaper: WallPaper, target: HTMLElement) => {
    if(wallPaper._ === 'wallPaperNoFile') {
      setBackgroundDocument(wallPaper).catch(noop);
      return;
    }

    const key = getWallPaperKey(wallPaper);
    if(clicked.has(key)) return;
    clicked.add(key);

    const doc = wallPaper.document as MyDocument;
    const preloader = new ProgressivePreloader({
      cancelable: true,
      tryAgainOnFail: false
    });

    const load = async() => {
      const promise = setBackgroundDocument(wallPaper);
      promise.catch(noop);
      const cacheContext = await rootScope.managers.thumbsStorage.getCacheContext(doc);
      if(!cacheContext.url || needBlur(wallPaper)) {
        preloader.attach(target, true, promise);
      }
    };

    preloader.construct();

    attachClickEvent(target, (e) => {
      if(preloader.preloader.parentElement) {
        preloader.onClick(e);
        preloader.detach();
      } else {
        load();
      }
    }, {listenerSetter});

    load();
  };

  const buildGrid = (wallPapers: WallPaper[]) => {
    wallPapers.forEach((wallPaper) => addWallPaper(wallPaper));
    markGridCornerItem(grid, grid.querySelector('.active'));
    setLoaded(true);
  };

  buildFromWallPapers(buildGrid);

  onMount(() => {
    tab.container.classList.add('background-container', 'background-image-container');
  });

  subscribeOn(rootScope)('background_change', setActive);

  return (
    <>
      <Section>
        <Button
          class="btn-primary btn-transparent"
          icon="cameraadd"
          text="ChatBackground.UploadWallpaper"
          onClick={onUploadClick}
        />
        <Button
          class="btn-primary btn-transparent"
          icon="colorize"
          text="SetColor"
          onClick={() => tab.slider.createTab(hotReloadGuard.tabs.AppBackgroundColorTab).open()}
        />
        <Button
          class="btn-primary btn-transparent"
          icon="favourites"
          text="Appearance.Reset"
          onClick={onResetClick}
        />
        <Row disabled={blurDisabled()}>
          <Row.CheckboxFieldToggle>
            <CheckboxFieldTsx
              disabled={blurDisabled()}
              name="blur"
              signal={blurSignal}
              toggle
              onChange={onBlurChange}
            />
          </Row.CheckboxFieldToggle>
          <Row.Title>{i18n('ChatBackground.Blur')}</Row.Title>
        </Row>
      </Section>
      <Show when={loaded()}>
        <div>
          {grid}
        </div>
      </Show>
    </>
  );
};

export default ChatBackground;
