import cancelEvent from '@helpers/dom/cancelEvent';
import contextMenuController from '@helpers/contextMenuController';
import {isFocusWithinOrLost} from '@helpers/dom/focusTrap';
import {cancelFullScreen, exitNativeVideoFullscreen, getFullScreenElement} from '@helpers/dom/fullScreen';
import safePlay from '@helpers/dom/safePlay';
import {renderImageFromUrlPromise} from '@helpers/dom/renderImageFromUrl';
import getImageFromStrippedThumb from '@helpers/getImageFromStrippedThumb';
import withTimeout from '@helpers/schedulers/withTimeout';
import {Document, Photo, PhotoSize} from '@layer';
import {i18n} from '@lib/langPack';
import DotRenderer from '@components/dotRenderer';
import Icon from '@components/icon';
import SetTransition from '@components/singleTransition';
import Button from '@components/button';
import Modes from '@config/modes';
import {attachClickEvent} from '@helpers/dom/clickEvent';
import makeMediaPreviewsAccessible, {getSpoilerMediaPreview} from '@helpers/dom/mediaPreviewAccessibility';
import {doubleRaf} from '@helpers/schedulers';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import {getAccountSession} from '@lib/accounts/getCurrentAccount';
import {Middleware} from '@helpers/middleware';
import noop from '@helpers/noop';
import getRectMiddle from '@helpers/dom/getRectMiddle';
import animationIntersector from '@components/animationIntersector';
import {KEPT_IN_MEMORY} from '@helpers/canvas/onCanvasRestored';
import {MEDIA_SPOILER_CLASS} from '@components/wrappers/mediaSpoilerClass';

// * the dot canvas is decoration on top of an already-covering blurred thumbnail; never let it
// * hold up the message batch for longer than this
const SPOILER_READY_TIMEOUT = 2000;

const SPOILER_FALLBACK_COLOR = '#4b4f55';

const sensitiveSpoilers = new Set<HTMLElement>();
const revealCallbacks = new WeakMap<HTMLElement, () => void>();
const spoilerVideos = new WeakMap<HTMLElement, HTMLVideoElement>();
export const inlineVideoUnmount = new WeakMap<HTMLElement, VoidFunction>();
const linkRevealButtons = new WeakMap<HTMLElement, HTMLElement>();

export function destroyMediaSpoiler(mediaSpoiler: HTMLElement) {
  mediaSpoiler.remove();
  mediaSpoiler.middlewareHelper?.destroy();
}

export function removeSpoiler(mediaSpoiler: HTMLElement) {
  const restoreFocus = Modes.a11y && mediaSpoiler.contains(mediaSpoiler.ownerDocument.activeElement);
  const preview = mediaSpoiler.closest<HTMLElement>('.media-video-mini') || getSpoilerMediaPreview(mediaSpoiler);
  const link = mediaSpoiler.closest<HTMLElement>('a');
  if(link) linkRevealButtons.get(link)?.remove();
  destroyMediaSpoiler(mediaSpoiler);
  if(preview) {
    makeMediaPreviewsAccessible(preview);
    if(restoreFocus) {
      (preview.matches('button, [role="button"]') ? preview : preview.querySelector<HTMLElement>('button, [role="button"]'))?.focus();
    }
  }
}

function onSpoilerReveal(mediaSpoiler: HTMLElement, clicked?: boolean) {
  const callback = revealCallbacks.get(mediaSpoiler);
  if(callback) {
    revealCallbacks.delete(mediaSpoiler);
    callback();
    return;
  }

  const parent = mediaSpoiler.parentElement;
  const video = spoilerVideos.get(mediaSpoiler) || parent?.querySelector('video');
  resumeSpoilerVideo(video, parent, clicked);
}

export function resumeSpoilerVideo(video: HTMLVideoElement | null | undefined, parent: HTMLElement | null | undefined, clicked?: boolean) {
  if(!video || parent?.querySelector('.video-play')) {
    return;
  }

  video.autoplay = true;
  const animation = animationIntersector.getAnimations(video)[0];
  if(animation) animationIntersector.checkAnimation(animation);
  else if(clicked && video.isConnected) safePlay(video);
}

export function clearSensitiveSpoilers() {
  for(const spoiler of sensitiveSpoilers) {
    onSpoilerReveal(spoiler);
    toggleMediaSpoiler({
      mediaSpoiler: spoiler,
      reveal: true,
      destroyAfter: true
    });
  }
  sensitiveSpoilers.clear();
}

export function toggleMediaSpoiler(options: {
  mediaSpoiler: HTMLElement,
  reveal: boolean,
  destroyAfter?: boolean
}) {
  const {mediaSpoiler, reveal, destroyAfter} = options;
  SetTransition({
    element: mediaSpoiler,
    forwards: reveal,
    className: 'is-revealing',
    duration: 250,
    onTransitionEnd: () => {
      if(reveal && destroyAfter) {
        removeSpoiler(mediaSpoiler);
      }
    }
  });
}

export function isMediaSpoilerRevealed(mediaSpoiler: HTMLElement) {
  return !mediaSpoiler.isConnected ||
    !!mediaSpoiler.dataset.isRevealing ||
    mediaSpoiler.matches('.is-revealing.forwards.animating');
}

export async function concealMediaSpoilerWithAnimation(options: {
  mediaSpoiler: HTMLElement,
  canAnimate?: () => boolean
}) {
  const {mediaSpoiler, canAnimate} = options;
  mediaSpoiler.classList.add('is-revealing', 'forwards');
  await doubleRaf();
  if(
    !mediaSpoiler.isConnected ||
    canAnimate && !canAnimate()
  ) return;
  toggleMediaSpoiler({
    mediaSpoiler,
    reveal: false
  });
}

function getRevealSource(mediaSpoiler: HTMLElement): CanvasImageSource | undefined {
  const parent = mediaSpoiler.parentElement;
  if(!parent) return;

  let source: CanvasImageSource | undefined, sourceArea = 0;
  for(const element of parent.querySelectorAll<HTMLElement>('img, video, canvas')) {
    if(mediaSpoiler.contains(element)) continue;
    let area = 0;
    if(element instanceof HTMLImageElement && element.complete) area = element.naturalWidth * element.naturalHeight;
    else if(element instanceof HTMLVideoElement && element.readyState >= 2) area = element.videoWidth * element.videoHeight;
    else if(element instanceof HTMLCanvasElement) area = element.width * element.height;
    if(area > sourceArea) {
      source = element as HTMLImageElement | HTMLVideoElement | HTMLCanvasElement;
      sourceArea = area;
    }
  }

  return source;
}

function revealSpoilerWithAnimation(options: {
  mediaSpoiler: HTMLElement,
  event: Event
}) {
  const {mediaSpoiler, event} = options;

  const thumbnailCanvas = mediaSpoiler.querySelector('canvas.media-spoiler-thumbnail') as HTMLCanvasElement;
  const canvas = mediaSpoiler.querySelector('canvas.canvas-dots') as HTMLElement;

  const controls = DotRenderer.getImageSpoilerByElement(canvas);

  if(!controls || !thumbnailCanvas || !('clientX' in event)) return false;

  // * from where it was clicked; a keyboard's click comes at no point of it (at 0, 0, from which the reveal never
  // * ended), and the reveal starts at its middle
  const {clientX, clientY} = event as MouseEvent;
  const rect = canvas.getBoundingClientRect();
  const isInside = clientX >= rect.left && clientX <= rect.right && clientY >= rect.top && clientY <= rect.bottom;
  const from = isInside ? event : getRectMiddle(rect) as MouseEvent;
  const result = controls.revealWithAnimation(from, thumbnailCanvas, getRevealSource(mediaSpoiler));
  if(!result) return false;

  return result.then(() => {
    removeSpoiler(mediaSpoiler);
  });
}

export function onMediaSpoilerClick(options: {
  mediaSpoiler: HTMLElement,
  event: Event
}) {
  const {mediaSpoiler, event} = options;
  cancelEvent(event);

  if(mediaSpoiler.classList.contains('is-revealing') || mediaSpoiler.dataset.isRevealing) {
    return;
  }

  if(mediaSpoiler.dataset.isSensitive) {
    void onSensitiveMediaSpoilerClick(options).catch((error) => {
      console.error('sensitive media spoiler error', error);
    });
    return;
  }

  onSpoilerReveal(mediaSpoiler, true);

  if(revealSpoilerWithAnimation({mediaSpoiler, event})) {
    mediaSpoiler.dataset.isRevealing = 'true';
    return;
  }

  toggleMediaSpoiler({
    mediaSpoiler,
    reveal: true,
    destroyAfter: true
  });
}

async function onSensitiveMediaSpoilerClick(options: {
  mediaSpoiler: HTMLElement,
  event: Event
}) {
  const session = getAccountSession();
  const {mediaSpoiler} = options;
  const [
    {default: useContentSettings},
    {default: confirmationPopup},
    {showAgeVerificationPopup},
    {toastNew},
    {default: rootScope}
  ] = await Promise.all([
    import('@stores/contentSettings'),
    import('@components/confirmationPopup'),
    import('@components/popups/ageVerification'),
    import('@components/toast'),
    import('@lib/rootScope')
  ]);
  if(session.ended || !mediaSpoiler.isConnected || !mediaSpoiler.dataset.isSensitive) return;
  // oxlint-disable-next-line tweb/managers-before-await -- read in the session the click was made in, just checked
  const managers = bindManagersToSession(rootScope.managers);
  const contentSettings = useContentSettings();

  if(contentSettings.sensitiveEnabled()) {
    clearSensitiveSpoilers();
    return;
  }

  const canChange = contentSettings.sensitiveCanChange();
  // Age eligibility comes from the server. A remembered browser choice must never substitute for verification.
  if(contentSettings.needAgeVerification()) {
    if(!canChange) {
      toastNew({langPackKey: 'SensitiveContentUnavailable'});
      return;
    }

    showAgeVerificationPopup({onVerify: clearSensitiveSpoilers});
    return;
  }

  const baseOptions = {
    titleLangKey: '18Plus' as const,
    descriptionLangKey: 'SensitiveContentDesc' as const,
    button: {
      langKey: 'SensitiveContentConfirm' as const
    }
  };
  const confirmPromise = canChange ?
    confirmationPopup({
      ...baseOptions,
      checkbox: {
        text: 'SensitiveContentRemember' as const
      }
    }) :
    confirmationPopup(baseOptions).then(() => false);

  confirmPromise.then(async(remember) => {
    if(remember) {
      try {
        await managers.appPrivacyManager.setContentSettings({sensitive_enabled: true});
        clearSensitiveSpoilers();
        return;
      } catch(err) {
        toastNew({langPackKey: 'Error.AnError'});
      }
    }

    delete mediaSpoiler.dataset.isSensitive;
    onMediaSpoilerClick(options);
  });
}

function wrapMediaSpoilerWithImage(options: {
  image: Awaited<ReturnType<typeof getImageFromStrippedThumb>>['image'],
  decorative?: boolean,
  inLink?: boolean
} & Parameters<typeof DotRenderer['create']>[0]) {
  const {middleware, image, decorative, inLink} = options;
  if(!middleware()) {
    return;
  }

  image.classList.add('media-spoiler-thumbnail');

  const container = createSpoilerContainer(middleware, decorative || inLink);
  const {canvas, readyResult} = DotRenderer.create({
    ...options,
    thumbnail: image,
    middleware: container.middlewareHelper!.get()
  });

  container.append(image, canvas);

  return {container, readyResult};
}

function createSpoilerContainer(middleware: Middleware, plain?: boolean) {
  let container: HTMLElement;
  if(plain || !Modes.a11y) {
    container = document.createElement('div');
    container.classList.add(MEDIA_SPOILER_CLASS);
    container.middlewareHelper = middleware.create();
  } else {
    container = Button(MEDIA_SPOILER_CLASS, {noRipple: true, ariaLabel: 'AccDescr.RevealMedia'});
    container.middlewareHelper = middleware.create();
    container.middlewareHelper.get().onClean(attachClickEvent(container, (event) => {
      onMediaSpoilerClick({mediaSpoiler: container, event});
    }));
  }

  return container;
}

function markSensitive(container: HTMLElement, middleware: Middleware) {
  const div = document.createElement('div');
  div.classList.add('sensitive-content-warning');
  div.replaceChildren(Icon('eyecross'), i18n('18Plus'));
  container.prepend(div);
  container.dataset.isSensitive = 'true';
  sensitiveSpoilers.add(container);
  middleware.onClean(() => {
    sensitiveSpoilers.delete(container);
  });
}

export function wrapSensitiveStickerSpoiler(options: {
  middleware: Middleware,
  onReveal: () => void
}) {
  const container = createSpoilerContainer(options.middleware);
  container.classList.add('is-sticker');
  markSensitive(container, options.middleware);
  revealCallbacks.set(container, options.onReveal);
  return container;
}

export function attachLinkSpoilerRevealButton(link: HTMLElement, middleware: Middleware) {
  if(!Modes.a11y) {
    return;
  }

  const button = document.createElement('button');
  button.type = 'button';
  button.classList.add('sr-only', 'sr-only-focusable');
  button.append(i18n('AccDescr.RevealMedia'));
  middleware.onClean(attachClickEvent(button, (event) => {
    const mediaSpoiler = link.querySelector<HTMLElement>('.' + MEDIA_SPOILER_CLASS);
    if(!mediaSpoiler) {
      return;
    }

    link.focus({preventScroll: true});
    onMediaSpoilerClick({mediaSpoiler, event});
  }));
  middleware.onClean(() => button.remove());
  linkRevealButtons.set(link, button);
  link.after(button);
}

export function getLinkSpoilerRevealButton(link: HTMLElement) {
  return linkRevealButtons.get(link);
}

export function hasMediaSpoiler(container: HTMLElement) {
  return container.querySelector('.' + MEDIA_SPOILER_CLASS) != null;
}

export function canUseInlineVideo(host: HTMLElement) {
  return !hasMediaSpoiler(host) && !host.closest('.is-selecting, .is-spoiler-pending, .bubble.is-outgoing, .is-news-peek');
}

export function getVideoFocus(host: HTMLElement) {
  if(!Modes.a11y) return;
  const active = host.ownerDocument.activeElement;
  if(!active) return;
  if(host.contains(active) || contextMenuController.isInMenuOpenedFrom(active, host)) return active;
}

// The pending cover hides the controls before the reveal button is ready.
export function captureVideoFocus(host: HTMLElement) {
  if(!host.classList.contains('media-video-mini')) return;
  const focused = getVideoFocus(host);
  // A hidden slider would keep its document drag listeners until the pointer is released.
  inlineVideoUnmount.get(host)?.();
  if(!focused) return;
  return (cover: HTMLElement) => {
    if(isFocusWithinOrLost(host)) cover.focus({preventScroll: true});
  };
}

export function coverVideoButton(host: HTMLElement, spoiler: HTMLElement) {
  if(!Modes.a11y || !host.classList.contains('media-video-mini')) return;
  const picture = host.querySelector<HTMLElement>(':scope > [role="button"]:not(.media-spoiler-container)');
  if(!picture || picture.inert || !spoiler.middlewareHelper) return;
  picture.inert = true;
  spoiler.middlewareHelper.get().onClean(() => picture.inert = false);
}

export function hasSensitiveSpoiler(container: HTMLElement) {
  return container.querySelector(`.${MEDIA_SPOILER_CLASS}[data-is-sensitive]`) != null;
}

export function concealVideo(video: HTMLVideoElement) {
  video.autoplay = false;
  if(!video.paused) video.pause();
  video.muted = true;
  // Neither a spoiler nor the passcode screen covers a browser fullscreen layer.
  const fullscreen = getFullScreenElement();
  if(fullscreen?.classList.contains('media-video-mini') && fullscreen.contains(video)) cancelFullScreen();
  exitNativeVideoFullscreen(video);
  if(video.ownerDocument.pictureInPictureElement === video) {
    void video.ownerDocument.exitPictureInPicture().catch(noop);
  }
}

export default async function wrapMediaSpoiler(
  options: Omit<Parameters<typeof wrapMediaSpoilerWithImage>[0], 'image'> & {
    media?: Document.document | Photo.photo,
    previewUrl?: string,
    sensitive?: boolean,
    waitForReady?: boolean,
    video?: HTMLVideoElement
  }
) {
  const {media, previewUrl, sensitive, waitForReady = true, video} = options;
  // An edit can cover a video that is already playing without replacing its element.
  if(video) concealVideo(video);
  const sizes = media && (
    (media as Photo.photo).sizes ||
    (media as Document.document).thumbs
  );
  const thumb = (
    sizes?.find((size) => size._ === 'photoStrippedSize') ||
    sizes?.find((size) => size._ === 'photoCachedSize')
  ) as PhotoSize.photoStrippedSize | PhotoSize.photoCachedSize;
  let image: HTMLCanvasElement | HTMLImageElement | undefined;
  try {
    if(media && thumb) {
      const result = getImageFromStrippedThumb(media, thumb, true);
      image = result.image;
      await result.loadPromise;
    } else if(previewUrl) {
      image = new Image();
      image.classList.add('thumbnail', 'media-spoiler-thumbnail-preview');
      await renderImageFromUrlPromise(image, previewUrl);
    }
  } catch(err) {
    image = undefined;
  }

  if(!image) {
    image = document.createElement('canvas');
    image.width = image.height = 1;
    // * a lost GPU (a laptop put to sleep) or null 2D context would leave nothing over the media
    const context = image.getContext('2d', KEPT_IN_MEMORY);
    if(context) {
      context.fillStyle = SPOILER_FALLBACK_COLOR;
      context.fillRect(0, 0, 1, 1);
    } else {
      image.style.backgroundColor = SPOILER_FALLBACK_COLOR;
    }
  }

  const result = wrapMediaSpoilerWithImage({
    ...options,
    image
  });
  if(!result) return;
  const {container, readyResult} = result;

  if(sensitive) {
    markSensitive(container, options.middleware);
  }

  if(video) {
    spoilerVideos.set(container, video);
  }

  if(waitForReady && readyResult instanceof Promise) {
    // Waiting here only avoids a blank first frame of the dot canvas — the media is already covered
    // by the blurred thumbnail underneath. The bubble's render promise is awaited by the message
    // batch processor, so blocking on this indefinitely stalls the whole chat: bail out after a
    // deadline and let the dots appear late if the renderer wakes up later.
    // * and the thumbnail covers it whether the dots come or fail
    await withTimeout<unknown>(readyResult, SPOILER_READY_TIMEOUT).catch(noop);
  }

  return container;
}
