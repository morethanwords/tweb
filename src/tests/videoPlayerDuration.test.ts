import type {VideoTimestamp} from '@components/mediaViewer/base';
import {IntersectionObserverMock} from '@/tests/mocks/intersectionObserver';

vi.mock('@environment/webpSupport', () => ({default: true}));

let VideoPlayer: typeof import('@lib/mediaPlayer')['default'];
let MediaProgressLine: typeof import('@components/mediaProgressLine')['default'];

beforeAll(async() => {
  vi.stubGlobal('IntersectionObserver', IntersectionObserverMock);
  // * what the player's imports load on their own (language data, emoji) is not this test's business
  vi.stubGlobal('fetch', vi.fn(async() => new Response('', {status: 404})));
  ({default: VideoPlayer} = await import('@lib/mediaPlayer'));
  ({default: MediaProgressLine} = await import('@components/mediaProgressLine'));
});

/**
 * A video whose element reports `duration` as given: a stream's is Infinity until its metadata says otherwise, and a
 * video without its metadata NaN
 */
function createPlayer(videoDuration: number, messageDuration?: number, videoTimestamps?: VideoTimestamp[]) {
  const video = document.createElement('video');
  let duration = videoDuration;
  Object.defineProperty(video, 'duration', {configurable: true, get: () => duration});
  // * the app's playback rate is not loaded here
  Object.defineProperty(video, 'playbackRate', {configurable: true, writable: true, value: 1});
  const parent = document.createElement('div');
  parent.append(video);

  const player = new VideoPlayer({video, duration: messageDuration, videoTimestamps}) as any;
  const label = parent.querySelector('.ckin__time-duration');
  const seek = parent.querySelector<HTMLInputElement>('input[type="range"]');
  return {
    video,
    label,
    seek,
    progress: player.progress,
    setVideoDuration: (value: number) => duration = value
  };
}

/** A paused media at `time`, as its `timeupdate` tells the bar */
function setPlayedTime(media: HTMLMediaElement, time: number) {
  Object.defineProperty(media, 'currentTime', {configurable: true, writable: true, value: time});
  media.dispatchEvent(new Event('timeupdate'));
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

test('a stream of unknown length moves the bar\'s thumb with its fill, and tells the time under the pointer', () => {
  const {video, seek, progress, setVideoDuration} = createPlayer(Infinity, 75);
  setPlayedTime(video, 30);
  expect(progress.container.style.getPropertyValue('--progress')).toBe('0.4');
  // * past the message's (rounded) length the thumb stays at the bar's end, with the fill
  setPlayedTime(video, 80);
  expect(progress.container.style.getPropertyValue('--progress')).toBe('1');

  // * the pointer at a fifth of the bar
  progress.updateTimeAndSegment(20, 100);
  expect(progress.currentTimeElement.textContent).toBe('0:15');

  // * its own length comes in later: the bar goes over it
  setVideoDuration(90);
  video.dispatchEvent(new Event('durationchange'));
  expect(seek.getAttribute('max')).toBe('90');
  progress.updateTimeAndSegment(20, 100);
  expect(progress.currentTimeElement.textContent).toBe('0:18');
});

test('a paused stream redraws its bar over its own length once that comes in', () => {
  const {video, progress, setVideoDuration} = createPlayer(Infinity, 75);
  setPlayedTime(video, 30);
  expect(parseFloat(progress.filled.style.width)).toBeCloseTo(40);

  // * nothing else comes while it is paused
  setVideoDuration(90);
  video.dispatchEvent(new Event('durationchange'));
  expect(parseFloat(progress.filled.style.width)).toBeCloseTo(100 / 3);
  expect(+progress.container.style.getPropertyValue('--progress')).toBeCloseTo(1 / 3);
});

test('a stream of unknown length puts its timestamps on the bar over the message\'s length', () => {
  const {progress} = createPlayer(Infinity, 75, [{time: 30, text: 'Chorus'}]);
  // * a bar 300 px wide: jsdom lays nothing out
  progress.filledContainer.getBoundingClientRect = () => ({left: 0, width: 300} as DOMRect);
  progress.setTimestampsClipPath();
  expect(progress.segments.map(({left, right, time}: any) => [left, right, time])).toEqual([[0, 120, 0], [120, 300, 30]]);

  // * a scrub next to the mark snaps to it, one elsewhere stays where it is
  expect(progress.snapScrubValue(30.2)).toBe(30);
  expect(progress.snapScrubValue(50)).toBe(50);
});

test('a voice message that knows its length keeps its bar over it, as before', () => {
  const audio = document.createElement('audio');
  Object.defineProperty(audio, 'duration', {configurable: true, get: () => 4.6});
  // * the pinned player's bar: the message's (whole seconds) handed in, no time under the pointer
  const progress = new MediaProgressLine({withTransition: true, useTransform: true}) as any;
  progress.setMedia({media: audio, duration: 5});
  expect(progress.seek.getAttribute('max')).toBe('4.6');
  setPlayedTime(audio, 2.3);
  expect(progress.filled.style.transform).toBe('scaleX(0.5)');
  expect(progress.container.style.getPropertyValue('--progress')).toBe('0.5');

  // * a duration change that brings the same length redraws nothing
  progress.filled.style.transform = '';
  audio.dispatchEvent(new Event('durationchange'));
  expect(progress.filled.style.transform).toBe('');
});
