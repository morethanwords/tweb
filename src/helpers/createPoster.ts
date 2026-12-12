import {makeMediaSize} from '@helpers/mediaSize';
import scaleMediaElement from '@helpers/canvas/scaleMediaElement';
import setCurrentTime from '@helpers/dom/setCurrentTime';

// iOS fits the video thumb into a 320 square, Android keeps the frame size; 720 matches the media editor's thumbnail cap and stays sharp on retina bubbles
const POSTER_MAX_SIZE = 720;

export function createPosterFromMedia(
  media: HTMLVideoElement | HTMLImageElement,
  mimeType?: 'image/jpeg' | 'image/png',
  maxSize = POSTER_MAX_SIZE
) {
  let width: number, height: number;
  if(media instanceof HTMLVideoElement) {
    width = media.videoWidth;
    height = media.videoHeight;
  } else {
    width = media.naturalWidth;
    height = media.naturalHeight;
  }

  return scaleMediaElement({
    media,
    mediaSize: makeMediaSize(width, height),
    boxSize: makeMediaSize(Math.min(width, maxSize), Math.min(height, maxSize)),
    mimeType,
    quality: .9
  });
}

export function createPosterFromVideo(video: HTMLVideoElement): ReturnType<typeof createPosterFromMedia> {
  return new Promise((resolve, reject) => {
    video.onseeked = () => {
      video.onseeked = () => {
        // * a "video" with no picture (sound alone in an .mp4) cannot be drawn: that is the poster's answer too
        createPosterFromMedia(video).then(resolve, reject);

        video.onseeked = undefined;
      };

      setCurrentTime(video, 0);
    };

    video.onerror = reject;
    setCurrentTime(video, Math.min(video.duration, 1));
  });
}
