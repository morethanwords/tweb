import renderMediaWithFadeIn from '@helpers/dom/renderMediaWithFadeIn';
import {renderImageFromUrlPromise} from '@helpers/dom/renderImageFromUrl';
import mediaSizes from '@helpers/mediaSizes';
import {InputWebFileLocation, Message, PhotoSize, VideoSize, WebDocument} from '@layer';
import {MyDocument} from '@appManagers/appDocsManager';
import {MyPhoto} from '@appManagers/appPhotosManager';
import rootScope from '@lib/rootScope';
import LazyLoadQueue from '@components/lazyLoadQueue';
import ProgressivePreloader from '@components/preloader';
import blur from '@helpers/blur';
import {ReadingManagers} from '@lib/managers';
import getMediaThumbIfNeeded from '@helpers/getStrippedThumbIfNeeded';
import setAttachmentSize from '@helpers/setAttachmentSize';
import choosePhotoSize from '@appManagers/utils/photos/choosePhotoSize';
import type {ThumbCache} from '@lib/storages/thumbs';
import appDownloadManager from '@lib/appDownloadManager';
import isWebDocument from '@appManagers/utils/webDocs/isWebDocument';
import createVideo from '@helpers/dom/createVideo';
import noop from '@helpers/noop';
import {THUMB_TYPE_FULL} from '@appManagers/constants';
import {Middleware} from '@helpers/middleware';
import liteMode from '@helpers/liteMode';
import isWebFileLocation from '@appManagers/utils/webFiles/isWebFileLocation';
import apiManagerProxy from '@lib/apiManagerProxy';

export default async function wrapPhoto({photo, message, container, boxWidth, boxHeight, fillBox, withTail, isOut, lazyLoadQueue, middleware, size, withoutPreloader, loadPromises, autoDownloadSize, noBlur, noThumb, noFadeIn, blurAfter, managers = rootScope.managers, processUrl, fadeInElement, onRender, onRenderFinish, useBlur, useRenderCache, uploadingFileName}: {
  photo: MyPhoto | MyDocument | WebDocument | InputWebFileLocation,
  message?: Message.message | Message.messageService,
  container?: HTMLElement,
  boxWidth?: number,
  boxHeight?: number,
  fillBox?: boolean,
  withTail?: boolean,
  isOut?: boolean,
  lazyLoadQueue?: LazyLoadQueue | false,
  middleware?: Middleware,
  size?: PhotoSize | Extract<VideoSize, VideoSize.videoSize>,
  withoutPreloader?: boolean,
  loadPromises?: Promise<any>[],
  autoDownloadSize?: number,
  noBlur?: boolean,
  noThumb?: boolean,
  noFadeIn?: boolean,
  blurAfter?: boolean,
  managers?: ReadingManagers,
  processUrl?: (url: string) => Promise<string>,
  fadeInElement?: HTMLElement,
  onRender?: () => void,
  onRenderFinish?: () => void,
  useBlur?: boolean | number,
  useRenderCache?: boolean,
  uploadingFileName?: string
}) {
  const ret = {
    loadPromises: {
      thumb: Promise.resolve() as Promise<any>,
      full: Promise.resolve() as Promise<any>
    },
    images: {
      thumb: null as HTMLImageElement | HTMLCanvasElement | null,
      full: null as HTMLVideoElement | HTMLImageElement | null
    },
    preloader: null as ProgressivePreloader | null,
    aspecter: null as HTMLElement | null
  };

  if(!container) {
    withoutPreloader = true;
    lazyLoadQueue = undefined;
  }

  const isWebFile = isWebFileLocation(photo);
  const isDocument = photo._ === 'document';
  const isImageFromDocument = isDocument && !!photo.mime_type?.startsWith('image/') && !size;
  const isWebDoc = isWebDocument(photo);

  function keepAspectRatio(element: HTMLElement, {size, isFit}: ReturnType<typeof setAttachmentSize>) {
    if(!isFit || fillBox || message?._ !== 'message') return;
    const media = message.media;
    const isVideo = media?._ === 'messageMediaDocument' && photo._ === 'document' && (photo.type === 'video' || photo.type === 'gif');
    if(media?._ !== 'messageMediaPhoto' && !isVideo) return;

    element.classList.add('media-container-responsive');
    element.style.aspectRatio = `${size.width} / ${size.height}`;
  }

  if(
    !((photo as MyPhoto).sizes || (photo as MyDocument).thumbs) &&
    !isWebDoc &&
    !isImageFromDocument &&
    !isWebFile
  ) {
    if(boxWidth && boxHeight && !size && isDocument && container) {
      const set = setAttachmentSize({
        photo,
        element: container,
        boxWidth,
        boxHeight,
        message: message as Message.message
      });
      keepAspectRatio(container, set);
    }

    return ret;
  }

  let noAutoDownload: boolean | undefined = autoDownloadSize === 0;

  if(!size) {
    if(boxWidth === undefined) boxWidth = mediaSizes.active.regular.width;
    if(boxHeight === undefined) boxHeight = mediaSizes.active.regular.height;
  }

  container && container.classList.add('media-container');
  let aspecter = container;

  let isFit = true;
  let loadThumbPromise: Promise<any> = Promise.resolve();
  let thumbImage: HTMLImageElement | HTMLCanvasElement | undefined;
  let cacheContext: ThumbCache;

  if(boxWidth && boxHeight && !size && !isWebFile && container) {
    const set = setAttachmentSize({
      photo,
      element: container,
      boxWidth,
      boxHeight,
      message: message as Message.message,
      photoSize: isImageFromDocument ? {
        _: 'photoSize',
        w: photo.w ?? 0,
        h: photo.h ?? 0,
        size: photo.size ?? 0,
        type: THUMB_TYPE_FULL
      } : undefined
    });
    size = set.photoSize;
    isFit = set.isFit;
    if(fillBox) {
      container.style.width = boxWidth + 'px';
      container.style.height = boxHeight + 'px';
      isFit = false;
    }
    keepAspectRatio(container, set);
    cacheContext = apiManagerProxy.getCacheContext(photo, size?.type);

    if(!isFit && !isWebDoc) {
      aspecter = document.createElement('div');
      aspecter.classList.add('media-container-aspecter');
      aspecter.style.width = set.size.width + 'px';
      aspecter.style.height = set.size.height + 'px';

      const gotThumb = getMediaThumbIfNeeded({
        photo,
        cacheContext,
        useBlur: useBlur !== undefined ? useBlur : !noBlur,
        ignoreCache: true,
        onlyStripped: true
      });
      if(gotThumb) {
        loadThumbPromise = gotThumb.loadPromise;
        const thumbImage = gotThumb.image;
        thumbImage.classList.add('media-photo');
        thumbImage.setAttribute('alt', '');
        container.append(thumbImage);
      } else {
        const res = await wrapPhoto({
          container,
          message,
          photo,
          boxWidth: 0,
          boxHeight: 0,
          size,
          lazyLoadQueue,
          isOut,
          loadPromises,
          middleware,
          withoutPreloader: true,
          withTail,
          autoDownloadSize,
          noBlur,
          noThumb: true,
          blurAfter: true,
          managers
        });
        const thumbImage = res.images.full;
        if(thumbImage) {
          thumbImage.classList.add('media-photo', 'thumbnail');
          thumbImage.setAttribute('alt', '');
        }
      }

      container.classList.add('media-container-fitted');
      container.append(aspecter);
    }
  } else {
    if(!size && !isWebFile) {
      size = choosePhotoSize(photo, boxWidth, boxHeight, true);
    }

    cacheContext = apiManagerProxy.getCacheContext(photo, size?.type);
  }

  if(!noThumb && !isWebDoc && !isWebFile && aspecter) {
    const gotThumb = getMediaThumbIfNeeded({
      photo,
      cacheContext,
      useBlur: useBlur !== undefined ? useBlur : !noBlur
    });

    if(gotThumb) {
      loadThumbPromise = Promise.all([loadThumbPromise, gotThumb.loadPromise]);
      ret.loadPromises.thumb = ret.loadPromises.full = loadThumbPromise;
      thumbImage = ret.images.thumb = gotThumb.image;
      thumbImage.classList.add('media-photo');
      thumbImage.setAttribute('alt', '');
      aspecter.append(thumbImage);
    }
  }

  ret.aspecter = aspecter ?? null;

  if((size?._ === 'photoSizeEmpty' && isDocument) || (size as PhotoSize.photoStrippedSize)?.bytes) {
    return ret;
  }

  let media: HTMLVideoElement | HTMLImageElement;
  if(size?._ === 'videoSize') {
    media = ret.images.full = createVideo({middleware});
    media.autoplay = true;
    media.loop = true;
    media.muted = true;
    media.classList.add('media-photo');
  } else {
    media = ret.images.full = new Image();
    media.classList.add('media-photo');
    media.setAttribute('alt', '');
  }

  const needFadeIn = (!!thumbImage || !cacheContext.downloaded) && liteMode.isAvailable('animations') && !noFadeIn;

  let preloader: ProgressivePreloader | undefined;
  uploadingFileName ??= (message as Message.message)?.uploadingFileName?.[0];
  if(!withoutPreloader && container) {
    if(!cacheContext.downloaded || uploadingFileName) {
      preloader = new ProgressivePreloader({
        attachMethod: 'prepend',
        isUpload: !!uploadingFileName
      });
    }

    if(uploadingFileName && preloader) {
      preloader.attachPromise(appDownloadManager.getUpload(uploadingFileName));
      preloader.attach(container);
      noAutoDownload = undefined;
    }
  }

  const getDownloadPromise = () => {
    const haveToDownload = isImageFromDocument && !size;
    const promise = appDownloadManager.downloadMediaURL({
      media: photo,
      thumb: size,
      queueId: lazyLoadQueue ? lazyLoadQueue.queueId : undefined,
      onlyCache: haveToDownload ? undefined : noAutoDownload
    });

    return promise;
  };

  const renderOnLoad = (url: string) => {
    if(!container) {
      return renderImageFromUrlPromise(media, url, useRenderCache).then(() => {
        onRender?.();
        onRenderFinish?.();
      });
    }

    return renderMediaWithFadeIn({
      container,
      media,
      url,
      needFadeIn,
      aspecter,
      thumbImage,
      fadeInElement,
      onRender,
      onRenderFinish,
      useRenderCache
    });
  };

  const onLoad = async(url: string) => {
    if(middleware && !middleware()) return;

    if(processUrl) {
      url = await processUrl(url);
    }

    if(blurAfter) {
      // Downscale before blurring so the upscaled side fill has the strong blur used by the official clients.
      const result = blur(url, 10, 2, 48);
      return result.promise.then(() => {
        return renderOnLoad(result.canvas.toDataURL());
      });
    }

    return renderOnLoad(url);
  };

  let loadPromise: Promise<any> | undefined;
  const canAttachPreloader = (
    !isWebFile &&
    (size as PhotoSize.photoSize).w >= 150 &&
    (size as PhotoSize.photoSize).h >= 150
  ) || noAutoDownload;
  const load = async() => {
    if(noAutoDownload && !withoutPreloader && preloader) {
      preloader.construct();
      preloader.setManual();
    }

    const promise = getDownloadPromise();
    const cacheContext = apiManagerProxy.getCacheContext(photo, size?.type);
    if(
      preloader &&
      container &&
      !cacheContext.downloaded &&
      !withoutPreloader &&
      canAttachPreloader
    ) {
      preloader.attachIfSlow(container, middleware, promise, noAutoDownload);
    }

    noAutoDownload = undefined;

    const renderPromise = promise.then(onLoad);
    renderPromise.catch(noop);
    return {download: promise, render: renderPromise};
  };

  if(preloader) {
    preloader.setDownloadFunction(load);
  }

  if(cacheContext.downloaded) {
    loadThumbPromise = loadPromise = (await load()).render;
  } else {
    if(!lazyLoadQueue || !container) loadPromise = (await load()).render;
    else {
      const isPicture = !isDocument || (!!size && size.type !== THUMB_TYPE_FULL);
      lazyLoadQueue.push({div: container, middleware, isPicture, load: () => load().then(({download}) => download)});
    }
  }

  if(loadPromises && loadThumbPromise) {
    loadPromises.push(loadThumbPromise);
  }

  ret.loadPromises.thumb = loadThumbPromise;
  ret.loadPromises.full = loadPromise || Promise.resolve();
  ret.preloader = preloader ?? null;

  return ret;
}
