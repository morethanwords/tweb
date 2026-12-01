import {describe, it, expect, vi} from 'vitest';
import {IntersectionObserverMock} from '@/tests/mocks/intersectionObserver';

vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));
vi.mock('@lib/appDownloadManager', () => import('@/tests/mocks/stubModule'));
vi.mock('@components/animationIntersector', () => import('@/tests/mocks/stubModule'));
vi.mock('@lib/mainWorker/mainMessagePort', () => ({default: {getInstance: () => ({invokeVoid: vi.fn()})}}));
vi.mock('@environment/webpSupport', () => ({default: true}));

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
    // a playlist track that has gone from the controller's registry by the time the recording ends
    controller.playingMedia = media;
    controller.playingMediaType = 'audio';
    controller.go = vi.fn(() => true);
    return {controller, media};
  }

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
