// @vitest-environment ./src/tests/domEnv.ts
import {describe, it, expect, vi} from 'vitest';
import {IntersectionObserverMock} from '@/tests/mocks/intersectionObserver';

vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));
vi.mock('@lib/appDownloadManager', () => import('@/tests/mocks/stubModule'));
vi.mock('@components/animationIntersector', () => import('@/tests/mocks/stubModule'));
vi.mock('@lib/mainWorker/mainMessagePort', () => ({default: {getInstance: () => ({invokeVoid: vi.fn()})}}));

vi.stubGlobal('IntersectionObserver', IntersectionObserverMock);

describe('AppMediaPlaybackController.setSingleMedia', () => {
  async function setup() {
    const {AppMediaPlaybackController} = await import('@components/appMediaPlaybackController');
    const controller: any = new AppMediaPlaybackController();
    const media = document.createElement('audio');
    let paused = true;
    Object.defineProperty(media, 'paused', {get: () => paused});
    media.play = vi.fn(async() => {
      paused = false;
    });
    media.pause = vi.fn(() => {
      paused = true;
    });
    controller.playingMedia = media;
    controller.playingMediaType = 'audio';
    controller.go = vi.fn(() => true);
    return {controller, media};
  }

  it('pauses inline picture-in-picture when recording takes the sound without a player', async() => {
    const {controller} = await setup();
    const video = document.createElement('video');
    video.pause = vi.fn();
    video.play = vi.fn(async() => {});
    controller.setPictureInPicture(video, true);
    const release = controller.setSingleMedia();
    expect(video.pause).toHaveBeenCalledOnce();
    controller.browserPlay({action: 'play'});
    expect(video.play).not.toHaveBeenCalled();
    release();
    controller.browserPlay({action: 'play'});
    expect(video.play).toHaveBeenCalledOnce();
    video.dispatchEvent(new Event('leavepictureinpicture'));
  });

  it('routes Play to a new muted PiP over a paused song, then back to the song when PiP closes', async() => {
    const {controller, media} = await setup();
    const video = document.createElement('video');
    video.muted = true;
    video.play = vi.fn(async() => {});
    controller.setPictureInPicture(video, true);
    controller.browserPlay({action: 'play'});
    expect(video.play).toHaveBeenCalledOnce();
    expect(media.play).not.toHaveBeenCalled();
    video.dispatchEvent(new Event('leavepictureinpicture'));
    controller.browserPlay({action: 'play'});
    expect(media.play).toHaveBeenCalledOnce();
  });

  it.each(['before', 'after'])('cancels pending sound when volumechange arrives %s recording starts', async(order) => {
    const {controller} = await setup();
    const {getMiddleware} = await import('@helpers/middleware');
    const source = getMiddleware();
    const video = document.createElement('video');
    Object.defineProperty(video, 'paused', {value: false});
    controller.watchInlineVideo(video, source.get());
    if(order === 'before') video.dispatchEvent(new Event('volumechange'));
    const release = controller.setSingleMedia();
    if(order === 'after') video.dispatchEvent(new Event('volumechange'));
    expect(video.muted).toBe(true);
    release();
    source.destroy();
  });

  it('leaves the Stop key to the viewer the video is open in', async() => {
    const {controller} = await setup();
    const video = document.createElement('video');
    video.currentTime = 42;
    const onStop = vi.fn();
    controller.setMedia = vi.fn(() => controller.playingMedia = video);
    controller.setSingleMedia({media: video, message: {}, onStop});
    controller.browserStop({action: 'stop'});
    expect(onStop).toHaveBeenCalledOnce();
    expect(video.currentTime).toBe(42);
  });

  it('does not start another track when the one that was paused is gone', async() => {
    const {controller} = await setup();
    const release = controller.setSingleMedia();
    const onStop = vi.fn();
    controller.addEventListener('stop', onStop);
    release();
    expect(controller.go).not.toHaveBeenCalled();
    expect(onStop).toHaveBeenCalled();
  });

  it('keeps the player of a track that took over while the paused one was gone', async() => {
    const {controller} = await setup();
    const release = controller.setSingleMedia();
    const onStop = vi.fn();
    controller.addEventListener('stop', onStop);
    controller.playingMedia = document.createElement('audio');
    release();
    expect(controller.go).not.toHaveBeenCalled();
    expect(onStop).not.toHaveBeenCalled();
  });

  it('moves on to another track when the one that was playing is gone', async() => {
    const {controller, media} = await setup();
    await media.play();
    const release = controller.setSingleMedia();
    release();
    expect(controller.go).toHaveBeenCalledWith(1);
  });
});

test('a change of the playback params names what was changed', async() => {
  const {AppMediaPlaybackController} = await import('@components/appMediaPlaybackController');
  const controller: any = new AppMediaPlaybackController();
  controller.construct({});
  const onChange = vi.fn();
  controller.addEventListener('playbackParams', onChange);
  controller.volume = 0.5;
  controller.loop = true;
  expect(onChange.mock.calls.map(([, changed]: any[]) => changed)).toEqual(['volume', 'loop']);
});
