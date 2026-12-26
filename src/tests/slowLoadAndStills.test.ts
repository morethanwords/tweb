// @vitest-environment ./src/tests/domEnv.ts
import ProgressivePreloader from '@components/preloader';
import playStillVideoOnce from '@helpers/dom/playStillVideoOnce';
import deferredPromise from '@helpers/cancellablePromise';

describe('a spinner over what loads by itself', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  const start = () => {
    const container = document.createElement('div');
    document.body.append(container);
    const preloader = new ProgressivePreloader(), loading = deferredPromise<void>();
    preloader.attachIfSlow(container, loading);
    return {preloader, loading, isShown: () => !!container.querySelector('.preloader-container')};
  };

  test('is not put up for a quick load', async() => {
    const {loading, isShown} = start();
    await vi.advanceTimersByTimeAsync(200);
    loading.resolve();
    await vi.advanceTimersByTimeAsync(2000);
    expect(isShown()).toBe(false);
  });

  test('is put up for a slow one', async() => {
    const {isShown} = start();
    await vi.advanceTimersByTimeAsync(400);
    expect(isShown()).toBe(false);
    await vi.advanceTimersByTimeAsync(200);
    expect(isShown()).toBe(true);
  });

  test('is put up at once by a failure, to offer another try', async() => {
    const {loading, isShown} = start();
    loading.reject(new Error('FAILED'));
    await vi.advanceTimersByTimeAsync(0);
    expect(isShown()).toBe(true);
  });

  test('does not come after it was taken off', async() => {
    const {preloader, isShown} = start();
    preloader.detach();
    await vi.advanceTimersByTimeAsync(2000);
    expect(isShown()).toBe(false);
  });
});

describe('a still made into a video', () => {
  const play = (duration: number) => {
    const video = document.createElement('video');
    video.loop = video._loop = video.autoplay = video._autoplay = true;
    Object.defineProperty(video, 'duration', {value: duration});
    playStillVideoOnce(video);
    video.dispatchEvent(new Event('ended'));
    return [video.loop, video._loop, video.autoplay, video._autoplay];
  };

  test.each([.04, .034])('of %s s is played once', (duration) => {
    expect(play(duration)).toEqual([false, false, false, false]);
  });

  // two frames at the 30 a second Telegram allows, a usual sticker, one whose length is not known
  test.each([.066, 3, NaN])('is not one of %s s', (duration) => {
    expect(play(duration)).toEqual([true, true, true, true]);
  });
});
