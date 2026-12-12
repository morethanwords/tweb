import {bindActiveWindowListener, getAppWindow, onAppWindowChange} from '@helpers/appWindow';

const MAX_DELAY = 250;
const FRAME_DELAY = 34;

/**
 * Calls `update` while `media` plays, only as often as `bar` (as wide as the whole length) has a pixel to move or the
 * clock a second to turn: a frame loop would wake the main thread 60 times a second for a fraction of a pixel. The
 * width comes from a ResizeObserver, so a bar not yet in the document, or one that grows, is followed.
 */
export default function createMediaProgressTicker(media: HTMLMediaElement, bar: HTMLElement, update: () => void) {
  let timeout: number, frame: number, scheduledIn: Window, width = 0, resizeObserver: ResizeObserver;
  let unfollow: (() => void)[] = [];

  const cancel = () => {
    scheduledIn?.clearTimeout(timeout);
    scheduledIn?.cancelAnimationFrame(frame);
    timeout = frame = scheduledIn = undefined;
  };

  const stop = () => {
    cancel();
    resizeObserver?.disconnect();
    resizeObserver = undefined;
    unfollow.forEach((callback) => callback());
    unfollow = [];
    media.removeEventListener('seeked', tick);
    media.removeEventListener('ratechange', tick);
  };

  const tick = () => {
    cancel();
    update();
    const win = getAppWindow();
    if(media.paused || win.document.hidden) {
      return;
    }

    const rate = media.playbackRate || 1;
    const msPerPixel = media.duration * 1000 / Math.max(1, width) / rate;
    const msToSecond = (1000 - (media.currentTime * 1000) % 1000) / rate + 1;
    const delay = Math.min(Number.isFinite(msPerPixel) ? msPerPixel : MAX_DELAY, msToSecond, MAX_DELAY);
    scheduledIn = win;
    if(delay < FRAME_DELAY) {
      frame = win.requestAnimationFrame(tick);
    } else {
      timeout = win.setTimeout(tick, delay);
    }
  };

  return {
    start: () => {
      stop();
      media.addEventListener('seeked', tick);
      media.addEventListener('ratechange', tick);
      unfollow = [
        bindActiveWindowListener((win) => win.document, 'visibilitychange', tick),
        onAppWindowChange(tick)
      ];
      const RO = (getAppWindow() as Window & typeof globalThis).ResizeObserver;
      if(bar && RO) {
        resizeObserver = new RO((entries) => {
          const {width: newWidth} = entries[entries.length - 1].contentRect;
          if(newWidth !== width) {
            width = newWidth;
            tick();
          }
        });
        resizeObserver.observe(bar);
      }

      tick();
    },
    stop
  };
}
