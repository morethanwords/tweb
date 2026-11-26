import {IntersectionObserverMock} from '@/tests/mocks/intersectionObserver';

vi.mock('@environment/webpSupport', () => ({default: true}));

let VideoPlayer: typeof import('@lib/mediaPlayer')['default'];

beforeAll(async() => {
  vi.stubGlobal('IntersectionObserver', IntersectionObserverMock);
  // * what the player's imports load on their own (language data, emoji) is not this test's business
  vi.stubGlobal('fetch', vi.fn(async() => new Response('', {status: 404})));
  ({default: VideoPlayer} = await import('@lib/mediaPlayer'));
});

/**
 * A video whose element reports `duration` as given: a stream's is Infinity until its metadata says otherwise, and a
 * video without its metadata NaN
 */
function createPlayer(videoDuration: number, messageDuration?: number) {
  const video = document.createElement('video');
  let duration = videoDuration;
  Object.defineProperty(video, 'duration', {configurable: true, get: () => duration});
  // * the app's playback rate is not loaded here
  Object.defineProperty(video, 'playbackRate', {configurable: true, writable: true, value: 1});
  const parent = document.createElement('div');
  parent.append(video);

  new VideoPlayer({video, duration: messageDuration});
  const label = parent.querySelector('.ckin__time-duration');
  const seek = parent.querySelector<HTMLInputElement>('input[type="range"]');
  return {
    video,
    label,
    seek,
    setVideoDuration: (value: number) => duration = value
  };
}

test('a stream of unknown length shows the message\'s duration, and seeks over it', () => {
  const {label, seek} = createPlayer(Infinity, 75);
  expect(label.textContent).toBe('1:15');
  expect(seek.getAttribute('max')).toBe('75');
});

test('a video that knows its duration shows its own', () => {
  const {label, seek} = createPlayer(83.4, 75);
  expect(label.textContent).toBe('1:23');
  expect(seek.getAttribute('max')).toBe('83.4');
});

test('a stream\'s Infinity handed on as the caller\'s own shows no NaN, and the seek bar waits for the real length', async() => {
  const {video, label, seek, setVideoDuration} = createPlayer(Infinity, Infinity);
  expect(label.textContent).toBe('0:00');
  expect(seek.getAttribute('max')).not.toBe('Infinity');

  setVideoDuration(90);
  video.dispatchEvent(new Event('canplay'));
  video.dispatchEvent(new Event('loadeddata'));
  await Promise.resolve();
  expect(label.textContent).toBe('1:30');
  expect(seek.getAttribute('max')).toBe('90');
});

test('without the message\'s duration, a stream still of unknown length once loaded shows no NaN', async() => {
  const {video, label, setVideoDuration} = createPlayer(NaN);
  setVideoDuration(Infinity);
  video.dispatchEvent(new Event('canplay'));
  video.dispatchEvent(new Event('loadeddata'));
  await Promise.resolve();
  expect(label.textContent).toBe('0:00');
});
