// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import {stubComponentGlobals} from '@/tests/helpers/browserGlobals';
import rootScope from '@lib/rootScope';

let AppMediaViewer: typeof import('@components/mediaViewer').default;

beforeAll(async() => {
  stubComponentGlobals();
  // * the viewer's module graph is large: transforming it the first time takes a while
  ({default: AppMediaViewer} = await import('@components/mediaViewer'));
}, 120_000);

function openPip() {
  const viewer = new AppMediaViewer();
  const close = vi.spyOn(viewer, 'close').mockResolvedValue(undefined as any);
  const video = document.createElement('video');
  const exit = vi.fn(async() => {});
  Object.defineProperties(document, {
    pictureInPictureElement: {configurable: true, value: video},
    exitPictureInPicture: {configurable: true, value: exit}
  });
  (viewer as any).watchPip(video);
  // * another viewer was opened over the page meanwhile, and closed
  (window as any).appMediaViewer = undefined;
  return {close, exit, video};
}

test.each([
  ['the client is locked', () => rootScope.dispatchEventSingle('app_locked')],
  ['the account is switched', () => rootScope.dispatchEventSingle('account_switched', {from: 1, to: 2})]
])('a video in picture-in-picture is closed as %s', async(_when, leave) => {
  const {close, exit} = openPip();
  leave();
  expect(exit).toHaveBeenCalledTimes(1);
  await vi.waitFor(() => expect(close).toHaveBeenCalledTimes(1));
});

test('a video back from picture-in-picture is no longer watched', async() => {
  const {close, video} = openPip();
  video.dispatchEvent(new Event('leavepictureinpicture'));
  rootScope.dispatchEventSingle('app_locked');
  await new Promise((resolve) => setTimeout(resolve));
  expect(close).not.toHaveBeenCalled();
});
