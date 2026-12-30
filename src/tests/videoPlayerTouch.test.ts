// @vitest-environment ./src/tests/domEnv.ts
import {mobileEnv} from '@/tests/mocks/userAgent';
import {stubComponentGlobals} from '@/tests/helpers/browserGlobals';
import pressKey from '@/tests/helpers/pressKey';
import {mountVideo} from '@/tests/helpers/videoPlayer';

vi.mock('@environment/touchSupport', () => ({default: true}));
vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));

async function mountTouchPlayer(subtitleSource?: string) {
  stubComponentGlobals();
  const {default: VideoPlayer} = await import('@lib/mediaPlayer');
  const {container, video} = mountVideo();
  // The app's playback rate is not loaded here.
  Object.defineProperty(video, 'playbackRate', {writable: true, value: 1});
  const paused = vi.spyOn(video, 'paused', 'get').mockReturnValue(true);
  const play = vi.spyOn(video, 'play').mockImplementation(async() => {
    paused.mockReturnValue(false);
    video.dispatchEvent(new Event('play'));
  });
  const player = new VideoPlayer({video, container, duration: 60, listenKeyboardEvents: 'always', subtitleSource});
  onTestFinished(() => {
    player.cleanup();
    container.remove();
  });

  return {container, video, play, paused};
}

test('tapping the big play button resumes a paused video on a touch screen', async() => {
  const {container, video, play} = await mountTouchPlayer();
  video.dispatchEvent(new Event('play'));
  video.currentTime = 12;
  video.dispatchEvent(new Event('pause'));
  vi.useFakeTimers();
  onTestFinished(() => {vi.useRealTimers();});
  const button = container.querySelector<HTMLElement>('.default__button--big')!;
  button.dispatchEvent(new MouseEvent('mousedown', {bubbles: true}));
  button.click();
  expect(play).toHaveBeenCalledOnce();
  expect(video.currentTime).toBe(12);
  expect(container.classList.contains('show-controls')).toBe(true);
  vi.advanceTimersByTime(2999);
  expect(container.classList.contains('show-controls')).toBe(true);
  vi.advanceTimersByTime(1);
  expect(container.classList.contains('show-controls')).toBe(false);
}, 120_000);

test.each([
  [false, undefined],
  [false, 'blob:video'],
  [true, undefined]
] as const)('a keyboard on a touch screen pauses and resumes video (iPad %s, subtitles %s)', async(ipad, subtitleSource) => {
  mobileEnv.isAppleMobile = ipad;
  onTestFinished(() => {mobileEnv.isAppleMobile = false;});
  const {video, play, paused} = await mountTouchPlayer(subtitleSource);
  paused.mockReturnValue(false);
  const pause = vi.spyOn(video, 'pause').mockImplementation(() => {});
  pressKey(document.body, ' ', {code: 'Space'});
  expect.soft(pause).toHaveBeenCalledOnce();

  paused.mockReturnValue(true);
  pressKey(document.body, ' ', {code: 'Space'});
  expect(play).toHaveBeenCalledOnce();
}, 120_000);
