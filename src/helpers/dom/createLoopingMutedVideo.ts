import type {Middleware} from '@helpers/middleware';
import {pinObjectURL} from '@helpers/objectUrl';

// Every autoplay-relevant attribute is set BEFORE `src`: Chrome evaluates the autoplay policy as loading starts, and muted autoplay is blocked if `muted` is not yet true.
// `startTime` is the animated profile photo's video_start_ts: playback begins at that frame so the clip continues the static cover (tdesktop, iOS), then loops back to 0.
// Pass autoplay=false when an external controller owns playback.
export default function createLoopingMutedVideo(
  url: string,
  className?: string,
  startTime?: number,
  middleware?: Middleware,
  autoplay = true
) {
  const v = document.createElement('video');
  if(className) v.className = className;

  v.muted = true;
  v.loop = true;
  v.playsInline = true;
  v.preload = 'auto';
  v.setAttribute('muted', '');
  v.setAttribute('playsinline', '');
  v.setAttribute('disableremoteplayback', '');

  const tryPlay = () => {
    if(autoplay && (!middleware || middleware())) {
      v.play().catch(() => {});
    }
  };

  const seekTo = startTime > 0 ? startTime : 0;

  if(seekTo) {
    v.addEventListener('loadedmetadata', () => {
      try {
        v.currentTime = Math.min(seekTo, v.duration || seekTo);
      } catch{}
      tryPlay();
      // Flag it as autoplay only AFTER the seek — setting it before src (like the
      // no-seek branch) would make the browser start at frame 0 and flash it
      // before the cover frame. Externally controlled videos keep it disabled.
      v.autoplay = autoplay;
    }, {once: true});
    v.addEventListener('canplay', tryPlay, {once: true});
  } else {
    v.autoplay = autoplay;
    v.addEventListener('loadeddata', tryPlay, {once: true});
    v.addEventListener('canplay', tryPlay, {once: true});
  }

  // * a looping video needs its blob URL alive across loops/seeks — pin it
  // * for as long as the consumer lives
  if(middleware) {
    middleware.onClean(pinObjectURL(url));
  }
  v.src = url;
  if(!seekTo) tryPlay();

  return v;
}
