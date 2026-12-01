/*
 * Picture-in-picture asked for before a video has loaded (a live stream starting) opens a stand-in first: a
 * hidden <video> on the overlay root showing a still of the video through a canvas stream. It stayed there
 * after the player went - with its live track and a canvas of the video's size - one more for every such player.
 */
import '@/tests/mocks/chatInputIntegrationUi';
import {afterEach, beforeEach, expect, test, vi} from 'vitest';

vi.mock('@components/appMediaPlaybackController', () => import('@/tests/mocks/appMediaPlaybackController'));

import VideoPlayer from '@lib/mediaPlayer';
import {makeStream} from '@/tests/helpers/callMedia';
import {mountVideo} from '@/tests/helpers/videoPlayer';

let track: EventTarget & {kind: string, stop: ReturnType<typeof vi.fn>};

beforeEach(() => {
  track = Object.assign(new EventTarget(), {kind: 'video', stop: vi.fn()});
  const stream = makeStream(track);
  Object.defineProperty(HTMLCanvasElement.prototype, 'captureStream', {configurable: true, value: () => stream});
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({drawImage: vi.fn(), fillRect: vi.fn()} as any);
});

afterEach(() => {
  vi.restoreAllMocks();
  delete (HTMLCanvasElement.prototype as any).captureStream;
  document.body.textContent = '';
});

// * a player of a video with no duration yet, asked for picture-in-picture: the stand-in is made and waits to load
function requestBeforeLoad() {
  const {container, video} = mountVideo();
  const player = new VideoPlayer({video, container, width: 320, height: 180});

  const request = player.requestPictureInPicture();
  const standIn = Array.from(document.querySelectorAll('video')).find((element) => element !== video);
  return {player, request, standIn};
}

test('the picture-in-picture stand-in goes with its player', () => {
  const {player, standIn} = requestBeforeLoad();
  expect(standIn?.isConnected).toBe(true);

  player.cleanup();

  expect(standIn.isConnected).toBe(false);
  expect(track.stop).toHaveBeenCalled();
});

test('a stand-in that loads after its player went is not shown', async() => {
  const {player, request, standIn} = requestBeforeLoad();
  const showStandIn = standIn.requestPictureInPicture = vi.fn();

  player.cleanup();
  standIn.dispatchEvent(new Event('canplay'));

  await expect(request).resolves.toBeUndefined();
  expect(showStandIn).not.toHaveBeenCalled();
});
