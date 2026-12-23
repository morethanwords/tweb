import withTimeout from '@helpers/schedulers/withTimeout';

vi.mock('@helpers/canvas/scaleMediaElement', () => ({
  default: () => Promise.reject(new DOMException('The source has no frames', 'InvalidStateError'))
}));

import {createPosterFromVideo} from '@helpers/createPoster';

function makeSeekingVideo() {
  const video = document.createElement('video');
  Object.defineProperty(video, 'duration', {value: 3});
  Object.defineProperty(video, 'currentTime', {
    set: () => queueMicrotask(() => video.onseeked?.(new Event('seeked'))),
    get: () => 0
  });
  return video;
}

test('the poster of a video with no frames fails instead of never answering', async() => {
  const poster = createPosterFromVideo(makeSeekingVideo());
  const outcome = await withTimeout(poster.then(() => 'drawn', () => 'failed'), 100, 'still waiting');

  expect(outcome).toBe('failed');
});
