// Telegram's video stickers and emoji have 30 frames a second at most: what is shorter than two of them is a still.
const TWO_FRAMES = .06;

/**
 * Looped, a still made into a video ends and seeks back some two hundred times a second, with all the media events of it on the main thread.
 * Its data must be loaded; it stays on its only frame, played once more at most each time it is brought back into sight.
 */
export default function playStillVideoOnce(video: HTMLVideoElement) {
  if(!video.loop || !(video.duration < TWO_FRAMES)) {
    return;
  }

  video.loop = video._loop = false;
  video.addEventListener('ended', () => {
    video.autoplay = video._autoplay = false;
  }, {once: true});
}
