import safePlay from '@helpers/dom/safePlay';
import setCurrentTime from '@helpers/dom/setCurrentTime';
import {hlsInstancesByVideo} from '@lib/hls/hlsInstancesByVideo';

/**
 * Plays a media, one that failed too: `play()` does not clear its error (a part that did not come in time while there
 * was no connection), so it is loaded again and goes on from where it stopped. One load a call: for what a person
 * starts, not for what plays by itself, which would load a file that cannot be played over and over
 */
export default function playOrReload(media: HTMLMediaElement) {
  // * hls.js feeds its video itself: a load would take its source away
  if(media.error && !hlsInstancesByVideo.has(media as HTMLVideoElement)) {
    const {currentTime, playbackRate} = media;
    media.load();
    media.playbackRate = playbackRate;
    if(currentTime) setCurrentTime(media, currentTime);
  }

  safePlay(media);
}
