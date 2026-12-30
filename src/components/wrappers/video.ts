import {IS_SAFARI} from '@environment/userAgent';
import {IS_H265_SUPPORTED} from '@environment/videoSupport';
import {animateSingle, cancelAnimationByKey} from '@helpers/animation';
import deferredPromise from '@helpers/cancellablePromise';
import cancelEvent from '@helpers/dom/cancelEvent';
import {attachClickEvent} from '@helpers/dom/clickEvent';
import makeMediaPreviewsAccessible, {makeGridMediaAccessible} from '@helpers/dom/mediaPreviewAccessibility';
import {canUseInlineVideo, hasMediaSpoiler} from '@components/wrappers/mediaSpoiler';
import createVideo from '@helpers/dom/createVideo';
import handleVideoLeak from '@helpers/dom/handleVideoLeak';
import isInDOM from '@helpers/dom/isInDOM';
import renderImageFromUrl from '@helpers/dom/renderImageFromUrl';
import safePlay from '@helpers/dom/safePlay';
import playOrReload from '@helpers/dom/playOrReload';
import setCurrentTime from '@helpers/dom/setCurrentTime';
import getMediaThumbIfNeeded from '@helpers/getStrippedThumbIfNeeded';
import liteMode from '@helpers/liteMode';
import makeError from '@helpers/makeError';
import mediaSizes, {ScreenSize} from '@helpers/mediaSizes';
import {Middleware} from '@helpers/middleware';
import noop from '@helpers/noop';
import onMediaLoad, {shouldIgnoreVideoError} from '@helpers/onMediaLoad';
import {pinObjectURL} from '@helpers/objectUrl';
import {fastRaf} from '@helpers/schedulers';
import throttle from '@helpers/schedulers/throttle';
import sequentialDom from '@helpers/sequentialDom';
import toHHMMSS from '@helpers/string/toHHMMSS';
import {Message, PhotoSize, VideoSize} from '@layer';
import {MyDocument} from '@appManagers/appDocsManager';
import appDownloadManager from '@lib/appDownloadManager';
import {ReadingManagers} from '@lib/managers';
import {NULL_PEER_ID} from '@appManagers/constants';
import apiManagerProxy from '@lib/apiManagerProxy';
import getDocumentURL from '@appManagers/utils/docs/getDocumentURL';
import rootScope from '@lib/rootScope';
import {ThumbCache} from '@lib/storages/thumbs';
import animationIntersector, {AnimationItemGroup} from '@components/animationIntersector';
import appMediaPlaybackController, {MediaSearchContext} from '@components/appMediaPlaybackController';
import {DeferredMediaElement, findMediaTargets} from '@components/audio';
import Button, {replaceButtonIcon} from '@components/button';
import Icon from '@components/icon';
import {createProgressRing, getProgressRingCircumference} from '@components/progressRing';
import LazyLoadQueue from '@components/lazyLoadQueue';
import ProgressivePreloader from '@components/preloader';
import wrapPhoto from '@components/wrappers/photo';
import attachInlineVideo, {clearPreviewButton, createInlineVideo} from '@components/wrappers/inlineVideo';
import {isInlineVideoEnabled} from '@config/inlineVideo';
import Modes from '@config/modes';
import {ChatAutoDownloadSettings} from '@hooks/useAutoDownloadSettings';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {hotListen} from '@helpers/hotModule';
import ListenerSetter from '@helpers/listenerSetter';
import onCanvasRestored from '@helpers/canvas/onCanvasRestored';

const MAX_VIDEO_AUTOPLAY_SIZE = 50 * 1024 * 1024;

export function canAutoplayDocument(doc: MyDocument) {
  return (doc.type !== 'video' || (doc.size !== undefined && doc.size <= MAX_VIDEO_AUTOPLAY_SIZE)) &&
    (doc.type === 'gif' ? liteMode.isAvailable('gif') : liteMode.isAvailable('video'));
}

const roundVideoProgressRingResizers = new Set<() => void>();
hotListen(import.meta.hot, mediaSizes, 'changeScreen', (from: ScreenSize, to: ScreenSize) => {
  if(to === ScreenSize.mobile || from === ScreenSize.mobile) {
    roundVideoProgressRingResizers.forEach((resize) => resize());
  }
});

export default async function wrapVideo({doc, altDoc, container, message, boxWidth, boxHeight, fillBox, withTail, isOut, middleware, lazyLoadQueue, noInfo, group, onlyPreview, noPreview, withoutPreloader, loadPromises, noPlayButton, playMarkOnly, photoSize, videoSize, searchContext, autoDownload, managers = rootScope.managers, noAutoplayAttribute, ignoreStreaming, canAutoplay, useBlur, inlinePlayer, uploadingFileName, onGlobalMedia, withPreview, hlsStreaming, streamablePreloader}: {
  doc: MyDocument,
  altDoc?: MyDocument,
  container?: HTMLElement,
  message?: Message.message,
  boxWidth?: number,
  boxHeight?: number,
  fillBox?: boolean,
  withTail?: boolean,
  isOut?: boolean,
  middleware: Middleware,
  lazyLoadQueue?: LazyLoadQueue,
  noInfo?: boolean,
  noPlayButton?: boolean,
  playMarkOnly?: boolean,
  group?: AnimationItemGroup,
  onlyPreview?: boolean,
  noPreview?: boolean,
  withPreview?: boolean,
  withoutPreloader?: boolean,
  loadPromises?: Promise<any>[],
  autoDownload?: ChatAutoDownloadSettings,
  photoSize?: PhotoSize,
  videoSize?: Extract<VideoSize, VideoSize.videoSize>,
  searchContext?: MediaSearchContext,
  managers?: ReadingManagers,
  noAutoplayAttribute?: boolean,
  ignoreStreaming?: boolean,
  canAutoplay?: boolean,
  useBlur?: boolean | number,
  inlinePlayer?: {host?: HTMLElement, news: boolean, getRichMessage?: () => Message.message},
  uploadingFileName?: string,
  onGlobalMedia?: (media: HTMLMediaElement) => void,
  hlsStreaming?: boolean,
  streamablePreloader?: boolean
}) {
  const supportsStreaming = doc.supportsStreaming && !ignoreStreaming;
  if(!supportsStreaming && altDoc && !onlyPreview && !IS_H265_SUPPORTED) {
    doc = altDoc;
    altDoc = undefined;
  }

  if(doc.type === 'gif' && container) {
    container.classList.add('media-gif-wrapper');
    container.dataset.docId = '' + doc.id;
  }

  const autoDownloadSize = autoDownload?.video;
  let noAutoDownload: boolean | undefined = autoDownloadSize === 0;
  const isGroupedItem = !(boxWidth && boxHeight);
  uploadingFileName ??= message?.uploadingFileName?.[0];
  // Round notes loop their muted preview during upload, as in the official clients. Regular videos wait for the transfer.
  const suppressAutoplayWhileUploading = !!uploadingFileName && doc.type !== 'round';
  canAutoplay ??= (doc.type !== 'video' || !isGroupedItem) && canAutoplayDocument(doc);
  let spanTime: HTMLElement | undefined, spanPlay: HTMLElement | undefined;
  let detachPlay: (() => void) | undefined;

  const inline = inlinePlayer && isInlineVideoEnabled(inlinePlayer.news) && doc.type === 'video' && !noInfo && !onlyPreview && !noPlayButton ?
    inlinePlayer.host || container : undefined;
  const manualInline = !!(inline && (!canAutoplay || noAutoDownload));
  const showMutedIcon = () => spanTime?.append(Icon('nosound_filled', 'video-time-icon'));
  if(!noInfo && container) {
    spanTime = document.createElement('span');
    spanTime.classList.add('video-time');
    container.append(spanTime);

    let needPlayButton = false;
    if(doc.type !== 'gif') {
      spanTime.innerText = toHHMMSS(doc.duration ?? 0, false);

      if(!noPlayButton && doc.type !== 'round') {
        if(canAutoplay && !noAutoDownload) {
          showMutedIcon();
        } else {
          needPlayButton = true;
        }
      }
    } else {
      spanTime.innerText = 'GIF';

      if(!canAutoplay && !noPlayButton) {
        needPlayButton = true;
        noAutoDownload = undefined;
      }
    }

    if(needPlayButton) {
      const className = 'btn-circle video-play position-center';
      if(playMarkOnly && !manualInline) {
        spanPlay = document.createElement('span');
        spanPlay.className = className + ' text-center';
        spanPlay.setAttribute('aria-hidden', 'true');
        replaceButtonIcon(spanPlay, 'largeplay_filled', false);
      } else {
        spanPlay = Button(className, {icon: 'largeplay_filled', noRipple: true, ariaLabel: 'Play'});
      }

      container.append(spanPlay);
    }
  }

  const res: {
    thumb?: typeof photoRes,
    video?: HTMLVideoElement,
    loadPromise: Promise<any>
  } = {} as any;

  if(doc.mime_type === 'image/gif') {
    const photoRes = await wrapPhoto({
      photo: doc,
      message,
      container,
      boxWidth,
      boxHeight,
      fillBox,
      withTail,
      isOut,
      lazyLoadQueue,
      middleware,
      withoutPreloader,
      loadPromises,
      autoDownloadSize,
      size: photoSize,
      managers,
      useBlur,
      uploadingFileName
    });

    res.thumb = photoRes;
    res.loadPromise = photoRes.loadPromises.full;
    return res;
  }

  let preloader: ProgressivePreloader | undefined; // it must be here, otherwise will get error before initialization in round onPlay

  const source = inline && createInlineVideo(middleware, doc);
  const video = source ? source.video : createVideo({middleware, pinSrc: true});
  video.classList.add('media-video');
  video.muted = true;
  if(doc.type === 'round' && message) {
    const divRound = document.createElement('div');
    divRound.classList.add('media-round', 'z-depth-1');
    divRound.dataset.mid = '' + message.mid;
    divRound.dataset.peerId = '' + message.peerId;
    (divRound as any).message = message;

    const strokeWidth = 3.5;
    const roundVideoSize = doc.w || mediaSizes.active.round.width;
    const getProgressRingSize = () => Math.min(roundVideoSize, mediaSizes.active.round.width);

    // Size the progress ring to the rendered video diameter because older round notes can be smaller than the current default.
    const progressRingSize = getProgressRingSize();
    const ring = createProgressRing({size: progressRingSize, strokeWidth, strokeOpacity: 0.3});
    let progress = 0;
    let circumference = getProgressRingCircumference(progressRingSize, strokeWidth);
    const setProgress = (value: number) => {
      progress = Math.max(0, Math.min(1, value || 0));
      ring.circle.style.strokeDashoffset = '' + circumference * (1 - progress);
    };
    const resizeProgressRing = () => {
      const size = getProgressRingSize();
      ring.setSize(size);
      circumference = getProgressRingCircumference(size, strokeWidth);
      setProgress(progress);
    };
    roundVideoProgressRingResizers.add(resizeProgressRing);
    middleware.onClean(() => {
      roundVideoProgressRingResizers.delete(resizeProgressRing);
      ring.destroy();
    });
    divRound.append(ring.element);

    const isUnread = message.pFlags.media_unread;
    if(isUnread) {
      divRound.classList.add('is-unread');
    }

    const canvas = document.createElement('canvas');
    canvas.classList.add('video-round-canvas');
    canvas.width = canvas.height = doc.w ?? 0;

    if(spanTime) divRound.prepend(canvas, spanTime);
    else divRound.prepend(canvas);
    divRound.append(video);
    container?.append(divRound);

    const ctx = canvas.getContext('2d');

    const onLoad = () => {
      const message: Message.message = (divRound as any).message;
      const globalVideo = appMediaPlaybackController.addMedia({
        message,
        autoload: !noAutoDownload,
        middleware
      }) as HTMLVideoElement;
      onGlobalMedia?.(globalVideo);
      const listenerSetter = new ListenerSetter();
      const clear = () => {
        (hotReloadGuard.appImManager.chat.setPeerPromise || Promise.resolve()).finally(() => {
          if(isInDOM(globalVideo)) {
            return;
          }

          listenerSetter.removeAll();
        });
      };

      const onFrame = () => {
        ctx?.drawImage(globalVideo, 0, 0);

        setProgress(globalVideo.currentTime / globalVideo.duration);

        return !globalVideo.paused;
      };

      const drawIfPaused = () => {
        if(globalVideo.paused) {
          onFrame();
        }
      };

      const onTimeUpdate = () => {
        if(!globalVideo.duration) {
          return;
        }

        if(!isInDOM(globalVideo)) {
          clear();
          return;
        }

        drawIfPaused();

        if(spanTime?.firstChild) {
          spanTime.firstChild.nodeValue = toHHMMSS(globalVideo.duration - globalVideo.currentTime, false);
        }
      };

      const throttledTimeUpdate = throttle(() => {
        fastRaf(onTimeUpdate);
      }, 1000, false);

      const noSoundIcon = Icon('nosound_filled', 'video-time-icon');
      const setIsPaused = (paused: boolean) => {
        divRound.classList.toggle('is-paused', paused);
        if(paused) {
          spanTime?.append(noSoundIcon);
        } else {
          noSoundIcon.remove();
        }
      };

      const onPlay = () => {
        video.classList.add('hide');
        setIsPaused(false);
        animateSingle(onFrame, canvas);

        if(preloader?.preloader && preloader.preloader.classList.contains('manual')) {
          preloader.onClick();
        }

        // * given up by a press on the ring, or failed: there is nothing to play
        preloader?.promise?.catch(() => globalVideo.pause());
      };

      const onPaused = () => {
        if(!isInDOM(globalVideo)) {
          clear();
          return;
        }

        setIsPaused(true);
      };

      const onEnded = () => {
        video.classList.remove('hide');
        setIsPaused(true);

        setCurrentTime(video, 0);
        if(spanTime?.firstChild) {
          spanTime.firstChild.nodeValue = toHHMMSS(globalVideo.duration, false);
        }

        if(globalVideo.currentTime) {
          setCurrentTime(globalVideo, 0);
        }
      };

      listenerSetter.add(globalVideo)('play', onPlay);
      listenerSetter.add(globalVideo)('timeupdate', throttledTimeUpdate);
      listenerSetter.add(globalVideo)('pause', onPaused);
      listenerSetter.add(globalVideo)('ended', onEnded);
      listenerSetter.addCleanup(() => cancelAnimationByKey(canvas));
      middleware.onClean(onCanvasRestored([canvas], drawIfPaused));
      // * the video is the player's and outlives this row while it plays (the chat opened again, the bubble
      // * scrolled out and back), in the player's container all the while: `clear` never sees it out of the
      // * page, so the row takes its listeners with it
      middleware.onClean(() => listenerSetter.removeAll());

      attachClickEvent(canvas, (e) => {
        cancelEvent(e);

        // * one on its way plays once it is here: a press on the ring itself is what gives it up
        if(preloader && !preloader.detached && !(preloader.isBusy() && preloader.promise)) {
          preloader.onClick();
        }

        // ! can't use it here. on Safari iOS video won't start.

        if(globalVideo.paused) {
          const hadSearchContext = !!searchContext;
          if(appMediaPlaybackController.setSearchContext(searchContext || {
            peerId: NULL_PEER_ID,
            inputFilter: {_: 'inputMessagesFilterEmpty'},
            useSearch: false
          })) {
            if(message.peerId !== undefined && message.mid !== undefined) {
              const [prev, next] = !hadSearchContext ? [] : findMediaTargets(divRound, message.mid);
              appMediaPlaybackController.setTargets({peerId: message.peerId, mid: message.mid}, prev, next);
            }
          }

          // With autoplay off there is no preview loader to release the player's deferred download.
          if(!preloader && !globalVideo.src && message.peerId !== undefined && message.mid !== undefined) {
            appMediaPlaybackController.resolveWaitingForLoadMedia(message.peerId, message.mid, message.pFlags.is_scheduled, undefined, globalVideo);
          }
          playOrReload(globalVideo);
        } else {
          globalVideo.pause();
        }
      });

      if(globalVideo.paused) {
        if(globalVideo.duration && globalVideo.currentTime !== globalVideo.duration && globalVideo.currentTime > 0) {
          onFrame();
          onTimeUpdate();
          video.classList.add('hide');
        } else {
          onPaused();
        }
      } else {
        onPlay();
      }
    };

    if(message.pFlags.is_outgoing) {
      // ! WARNING ! just to type-check
      (divRound as any as DeferredMediaElement).onLoad = onLoad;
      divRound.dataset.isOutgoing = '1';
    } else {
      onLoad();
    }
  } else if(!noAutoplayAttribute && !suppressAutoplayWhileUploading) {
    video.autoplay = true;
  }

  let photoRes: Awaited<ReturnType<typeof wrapPhoto>> | undefined;
  let picture: HTMLElement | undefined;
  if(message || onlyPreview || withPreview) {
    photoRes = await wrapPhoto({
      photo: doc,
      message,
      container,
      boxWidth,
      boxHeight,
      fillBox,
      withTail,
      isOut,
      lazyLoadQueue,
      middleware,
      withoutPreloader: true,
      loadPromises,
      autoDownloadSize: autoDownload?.photo,
      size: photoSize,
      onRenderFinish: inline && inline === container && !fillBox ? () => {
        if(!middleware()) return;
        // A fast stream may already have taken the viewer action before its poster arrived.
        if(video.getAttribute('role') === 'button') {
          photoRes?.images.full?.setAttribute('role', 'presentation');
          return;
        }
        if(hasMediaSpoiler(container)) return;
        makeMediaPreviewsAccessible(container);
        const poster = container.querySelector<HTMLImageElement>('img.media-photo[role="button"]');
        if(poster) poster.alt = poster.getAttribute('aria-label') ?? '';
      } : undefined,
      managers,
      useBlur,
      uploadingFileName
    });

    res.thumb = photoRes;

    if(inline && inlinePlayer) {
      inline.classList.add('media-video-mini');
      if(!inlinePlayer.news) inline.classList.add('media-video-compact');
      middleware.onClean(() => inline.classList.remove('media-video-mini', 'media-video-compact'));
      if(inline === container && !photoRes.images.thumb && !photoRes.images.full && (manualInline || fillBox)) {
        // A video without a thumbnail still needs a viewer target beside Play, before the video can be appended.
        picture = document.createElement('div');
        picture.className = 'media-poster';
        container.prepend(picture);
      } else if(fillBox && photoRes.aspecter) {
        // The fitted frame is one action. Its blurred background and the posters it swaps in aren't separate previews.
        container?.querySelectorAll('.media-photo').forEach((poster) => poster.setAttribute('role', 'presentation'));
        photoRes.images.full?.setAttribute('role', 'presentation');
        picture = photoRes.aspecter;
      }
      if(picture) {
        clearPreviewButton(inline);
        makeGridMediaAccessible(picture, doc);
      }
    }

    if((!canAutoplay || manualInline) && doc.type === 'video' && container && !photoRes.images.thumb && !photoRes.images.full) {
      container.classList.add('video-no-thumbnail');
    }

    if((!canAutoplay && doc.type !== 'gif' && !manualInline) || onlyPreview) {
      if(uploadingFileName && container && !onlyPreview) {
        preloader = new ProgressivePreloader({
          attachMethod: 'prepend',
          isUpload: true
        });
        preloader.attachPromise(appDownloadManager.getUpload(uploadingFileName));
        preloader.attach(container, false);
      }

      res.loadPromise = photoRes.loadPromises.full;
      return res;
    }

    if(withTail) {
      const foreignObject = (photoRes.images.thumb || photoRes.images.full)?.parentElement;
      if(foreignObject) {
        video.width = +(foreignObject.getAttributeNS(null, 'width') ?? 0);
        video.height = +(foreignObject.getAttributeNS(null, 'height') ?? 0);
        foreignObject.append(video);
      }
    }
  } else if(!noPreview) {
    const gotThumb = getMediaThumbIfNeeded({
      photo: doc,
      cacheContext: {} as ThumbCache,
      useBlur: useBlur || true
    });
    if(gotThumb) {
      const thumbImage = gotThumb.image;
      thumbImage.classList.add('media-poster');
      container?.append(thumbImage);
      res.thumb = {
        loadPromises: {
          thumb: gotThumb.loadPromise,
          full: Promise.resolve()
        },
        images: {
          thumb: thumbImage,
          full: null
        },
        preloader: null,
        aspecter: null
      };

      loadPromises?.push(gotThumb.loadPromise);
      res.loadPromise = gotThumb.loadPromise;
    }
  }

  if(onlyPreview) {
    return res;
  }

  // ! do not append before load or will get `URL safety check` error
  const appendVideo = () => {
    (photoRes?.aspecter || container)?.append(video);
  };

  if(!video.parentElement && container && video.poster) {
    appendVideo();
  }

  let cacheContext: ThumbCache = apiManagerProxy.getCacheContext(doc, videoSize?.type);
  let altCacheContext: ThumbCache | undefined = altDoc ? apiManagerProxy.getCacheContext(altDoc, videoSize?.type) : undefined;
  const getCacheContext = () => {
    cacheContext = apiManagerProxy.getCacheContext(doc, videoSize?.type);
    altDoc && (altCacheContext = apiManagerProxy.getCacheContext(altDoc, videoSize?.type));
  };

  if(uploadingFileName) {
    preloader = new ProgressivePreloader({
      attachMethod: 'prepend',
      isUpload: true
    });
    preloader.attachPromise(appDownloadManager.getUpload(uploadingFileName));
    if(container) preloader.attach(container, false);
    noAutoDownload = undefined;

    // The bubble survives send completion, so lift the temporary autoplay suppression when the upload finishes.
    if(!noAutoplayAttribute && suppressAutoplayWhileUploading && !manualInline) {
      appDownloadManager.getUpload(uploadingFileName).then(() => {
        if(middleware && !middleware()) return;
        video.autoplay = true;
        safePlay(video);
      }, noop);
    }
  } else if(!cacheContext.downloaded && !supportsStreaming && !withoutPreloader) {
    preloader = new ProgressivePreloader({
      tryAgainOnFail: !manualInline,
      attachMethod: 'prepend'
    });
  } else if(supportsStreaming && !withoutPreloader) {
    preloader = new ProgressivePreloader({
      cancelable: false,
      streamable: streamablePreloader,
      attachMethod: 'prepend'
    });
  }

  let renderDeferred = deferredPromise<void>();
  // A source let go of before it can play fires neither `canplay` nor `error`: its load would never end, and never give
  // its slot back to a queue that outlives it (the News feed's).
  middleware.onClean(() => renderDeferred.resolve());
  const postEvents = inline && new AbortController();
  if(postEvents) middleware.onClean(() => postEvents.abort());
  video.addEventListener('error', (e) => {
    if(shouldIgnoreVideoError(e)) {
      return;
    }

    controls?.onError();
    if(video.error && video.error.code !== 4) {
      console.error('Error ' + video.error.code + '; details: ' + video.error.message);
    }

    if(preloader && !uploadingFileName) {
      preloader.detach();
    }

    renderDeferred.resolve();
  }, {once: !inline, signal: postEvents?.signal});

  if(doc.type === 'video' && spanTime) {
    const _spanTime = spanTime;
    const onTimeUpdate = () => {
      if(!video.duration) {
        return;
      }

      if(_spanTime.firstChild) {
        _spanTime.firstChild.nodeValue = toHHMMSS(video.duration - video.currentTime, false);
      }
    };

    const throttledTimeUpdate = throttle(() => {
      fastRaf(onTimeUpdate);
    }, 1e3, false);

    video.addEventListener('timeupdate', throttledTimeUpdate, {signal: postEvents?.signal});

    if(spanPlay && !manualInline) {
      const _spanPlay = spanPlay;
      video.addEventListener('timeupdate', () => {
        sequentialDom.mutateElement(_spanPlay, () => {
          _spanPlay.remove();
        });
      }, {once: true});
    }
  }

  video.muted = true;
  video.loop = true;
  if(!noAutoplayAttribute && !suppressAutoplayWhileUploading) {
    video.autoplay = true;
  }

  const observeVideo = () => {
    if(group) animationIntersector.addAnimation({
      animation: video,
      group,
      observeElement: video,
      type: 'video',
      onHidden: controls?.onHidden
    });
  };
  const controls = inline && inlinePlayer && source && spanTime ? attachInlineVideo({
    video, host: inline, middleware, spanTime, doc, getMessage: inlinePlayer.getRichMessage ?? (() => message!), observeVideo,
    manual: manualInline,
    picture,
    silent: source.silent,
    toggleOnClick: inlinePlayer.news
  }) : undefined;
  let loadPhotoThumbFunc = noAutoDownload ? photoRes?.preloader?.loadFunc : undefined;
  const load = async(isAskedFor?: boolean | Event) => {
    if(preloader && noAutoDownload && !withoutPreloader) {
      preloader.construct();
      preloader.setManual();
    }

    getCacheContext();
    let loadPromise: Promise<any> = Promise.resolve();
    if(!uploadingFileName || withoutPreloader) {
      if(!cacheContext.downloaded && !supportsStreaming) {
        const promise = loadPromise = appDownloadManager.downloadMediaURL({
          media: doc,
          queueId: lazyLoadQueue?.queueId,
          onlyCache: noAutoDownload,
          thumb: videoSize
        });

        if(preloader && container) {
          preloader.attachIfSlow(container, middleware, promise, noAutoDownload || !!isAskedFor);
        }
      } else if(supportsStreaming) {
        if(noAutoDownload) {
          loadPromise = Promise.reject(makeError('NO_AUTO_DOWNLOAD'));
        } else if(!cacheContext.downloaded && preloader && container) {
          preloader.attachIfSlow(container, middleware, undefined, !!isAskedFor);
          video.addEventListener(IS_SAFARI ? 'timeupdate' : 'canplay', () => {
            preloader?.detach();
          }, {once: true, signal: postEvents?.signal});
        }
      }
    }

    if(!noAutoDownload && loadPhotoThumbFunc) {
      loadPhotoThumbFunc();
      loadPhotoThumbFunc = undefined;
    }

    noAutoDownload = undefined;

    loadPromise.then(async() => {
      if(middleware && !middleware()) {
        renderDeferred.resolve();
        return;
      }

      if(doc.type === 'round' && message && message.peerId !== undefined && message.mid !== undefined) {
        appMediaPlaybackController.resolveWaitingForLoadMedia(message.peerId, message.mid, message.pFlags.is_scheduled);
      }

      getCacheContext();

      const onError = (err: any) => {
        console.error('video load error', video, err);
        if(spanTime) {
          spanTime.classList.add('is-error');
          const previousIcon = spanTime.querySelector('.video-time-icon');
          const newIcon = Icon('sendingerror_filled', 'video-time-icon');
          if(previousIcon) previousIcon.replaceWith(newIcon);
          else spanTime.append(newIcon);
        }
        renderDeferred.reject(err);
      };
      const onMediaLoadPromise = onMediaLoad(video);
      const videoLeakPromise = handleVideoLeak(video, onMediaLoadPromise).catch(onError);
      onMediaLoadPromise.then(() => {
        if(!middleware()) {
          renderDeferred.resolve();
          return;
        }

        observeVideo();

        if(preloader && !uploadingFileName) {
          preloader.detach();
        }

        if(!video.parentElement && container && !video.poster) {
          appendVideo();
        }

        if(altDoc) {
          videoLeakPromise.then(() => {
            video.pause();
            renderDeferred.resolve();
          });
          setCurrentTime(video, 0.0001);
        } else {
          renderDeferred.resolve();
        }

        if(inline) {
          const restoreFocus = Modes.a11y && spanPlay?.matches(':focus-visible');
          if(manualInline) {
            detachPlay?.();
            spanPlay?.remove();
            if(spanTime) {
              spanTime.classList.remove('is-error');
              spanTime.querySelector('.video-time-icon')?.remove();
            }
            showMutedIcon();
          }
          controls?.onReady();
          if(restoreFocus) inline.querySelector<HTMLElement>('.toggle')?.focus({preventScroll: true});
        }
      }, noop);

      if(altDoc && altCacheContext) {
        const lifetime = source?.middleware || middleware;
        const sources = [
          {context: cacheContext, type: 'video/mp4; codecs="hev1"', width: doc.w},
          {context: altCacheContext, type: 'video/mp4; codecs="avc1.64001E"', width: altDoc.w}
        ].map(({context, type, width}) => {
          const source = document.createElement('source');
          lifetime.onClean(pinObjectURL(context.url));
          source.src = context.url;
          source.width = width ?? 0;
          return source;
        });

        video.append(...sources);
        video.load();
      } else {
        renderImageFromUrl(video, hlsStreaming && supportsStreaming ? getDocumentURL(doc, {supportsHlsStreaming: true}) : cacheContext.url);
      }
    }, controls?.onError ?? noop);

    return {download: loadPromise, render: Promise.all([loadPromise, renderDeferred])};
  };

  if(preloader && !uploadingFileName) {
    preloader.setDownloadFunction(load);
  }

  container && ((container as any).preloader = preloader);

  if(manualInline && inline && inlinePlayer && controls && spanPlay) {
    const _spanPlay = spanPlay;
    if(!picture) clearPreviewButton(inline);
    if(inline !== container) {
      inline.append(_spanPlay);
      middleware.onClean(() => _spanPlay.remove());
      if(container) makeGridMediaAccessible(container, doc);
    }
    _spanPlay.classList.add('inline-video-play');
    if(!Modes.a11y) _spanPlay.tabIndex = -1;
    const play = (e: MouseEvent) => {
      if(!canUseInlineVideo(inline)) return;
      cancelEvent(e);
      if(_spanPlay.ariaBusy === 'true') {
        if(inlinePlayer.news) controls.togglePending();
        return;
      }
      _spanPlay.ariaBusy = 'true';
      noAutoDownload = false;
      video.autoplay = true;
      if(renderDeferred.isFulfilled || renderDeferred.isRejected) renderDeferred = deferredPromise<void>();
      load(true).then(({render}) => render).finally(() => _spanPlay.ariaBusy = 'false').catch(noop);
    };
    const trigger = inlinePlayer.news ? inline : _spanPlay;
    trigger.addEventListener('click', play);
    detachPlay = () => trigger.removeEventListener('click', play);
    middleware.onClean(detachPlay);
    _spanPlay.addEventListener('mousedown', (e) => e.stopPropagation());
    res.loadPromise = photoRes?.loadPromises.full ?? Promise.resolve();
  } else if(doc.type === 'gif' && !canAutoplay) {
    if(!playMarkOnly && container) {
      const detach = attachClickEvent(container, (e) => {
        if(hasMediaSpoiler(container)) return;
        detach();
        cancelEvent(e);
        spanPlay?.remove();
        video.autoplay = true;
        load(true);
      }, {capture: true});
    }
  } else {
    res.loadPromise = !lazyLoadQueue || !container ?
      (await load()).render :
      (lazyLoadQueue.push({div: container, middleware, heavy: supportsStreaming || doc.type === 'video', load: () => load().then(({render}) => render)}), Promise.resolve());
  }

  if(res.thumb) {
    await res.thumb.loadPromises.thumb;
  }

  if(video) {
    res.video = video;
  }

  return res;
}
