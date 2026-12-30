// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import {createRoot, createSignal} from 'solid-js';
import {createStoriesViewerWithStory} from '@components/stories/viewer';
import * as preview from '@components/stories/preview';
import styles from '@components/stories/viewer.module.scss';
import liteMode from '@helpers/liteMode';
import apiManagerProxy from '@lib/apiManagerProxy';
import rootScope from '@lib/rootScope';
import {setAppSettingsSilent} from '@stores/appSettings';
import makePhoto from '@/tests/mocks/photo';
import {video} from '@/tests/helpers/richMessages';
import {makeAnsweringManagers} from '@/tests/helpers/answeringManagers';

vi.hoisted(() => {
  vi.stubGlobal('fetch', () => new Promise(() => {}));
  window.matchMedia = () => ({matches: false, addEventListener() {}, addListener() {}}) as any;
  document.hasFocus = () => true;
});

vi.mock('@components/avatarNew', async(importOriginal) => ({
  ...await importOriginal<object>(),
  AvatarNew: () => {
    const node = document.createElement('div');
    return {element: node, node};
  }
}));
vi.mock('@components/peerTitle', () => ({
  default: class {
    element = document.createElement('div');
    update() {}
  }
}));

async function openStory(isVideo = false) {
  vi.useFakeTimers({toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval']});
  const animate = Element.prototype.animate;
  Element.prototype.animate = () => ({cancel: vi.fn(), pause: vi.fn()} as unknown as Animation);
  onTestFinished(() => {
    Element.prototype.animate = animate;
    vi.useRealTimers();
    vi.restoreAllMocks();
  });
  const author = {_: 'channel', id: 123, title: 'News', pFlags: {broadcast: true}} as const;
  const peerId = (author.id as ChatId).toPeerId(true);
  vi.spyOn(apiManagerProxy, 'getPeer').mockReturnValue(author as any);
  vi.spyOn(apiManagerProxy, 'getChat').mockReturnValue(author as any);
  vi.spyOn(liteMode, 'isAvailable').mockReturnValue(false);
  const read = vi.fn();
  const getStoriesViews = vi.fn();
  const onGone = vi.fn();
  rootScope.managers = makeAnsweringManagers({
    'appStoriesManager.getStealthMode': () => ({_: 'storiesStealthMode'}),
    'appStoriesManager.getPeer': () => author,
    'appStoriesManager.getStoriesViews': getStoriesViews,
    'appStoriesManager.readStories': read,
    'apiManager.getServerTimeOffset': () => 0
  }) as any;
  setAppSettingsSilent({seenTooltips: {storyReactions: true}});
  const [media, setMedia] = createSignal<HTMLImageElement | HTMLVideoElement>();
  const [ready, setReady] = createSignal(false);
  const container = document.createElement('div');
  vi.spyOn(preview, 'wrapStoryMedia').mockReturnValue({
    container, div: container, ready, media, thumb: () => undefined, unsupported: false
  } as any);
  const date = Math.floor(Date.now() / 1000);
  const dispose = createRoot((dispose) => {
    createStoriesViewerWithStory({
      onGone,
      peerId,
      storyItem: {
        _: 'storyItem', id: 7, pFlags: {public: true}, date, expire_date: date + 86400,
        media: isVideo ? {
          _: 'messageMediaDocument', pFlags: {},
          document: {...video, attributes: [{_: 'documentAttributeVideo', pFlags: {nosound: true}, duration: 10, w: 360, h: 640}]}
        } : {_: 'messageMediaPhoto', pFlags: {}, photo: makePhoto(456)}
      }
    });
    return dispose;
  });
  setReady(true);
  await vi.advanceTimersByTimeAsync(3000);
  const close = () => container.closest('.' + styles.Viewer)!.querySelector<HTMLElement>('.' + styles.ViewerClose)!.click();
  onTestFinished(() => {
    if(!onGone.mock.calls.length) close();
    dispose();
  });
  return {read, getStoriesViews, close, onGone, peerId, load: (element: HTMLImageElement | HTMLVideoElement = new Image()) => setMedia(element)};
}

test('closing a story on its thumbnail leaves it unread even when the photo arrives later', async() => {
  const {read, close, onGone, load} = await openStory();
  close();
  expect(onGone).toHaveBeenCalledOnce();
  load();
  await vi.advanceTimersByTimeAsync(1000);
  expect(read).not.toHaveBeenCalled();
});

test('refreshes channel counts on opening and every ten seconds until the story closes', async() => {
  const {getStoriesViews, peerId, close, onGone} = await openStory();
  expect(getStoriesViews.mock.calls).toEqual([[peerId, [7]]]);
  await vi.advanceTimersByTimeAsync(10_000);
  expect(getStoriesViews).toHaveBeenCalledTimes(2);
  close();
  expect(onGone).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(getStoriesViews).toHaveBeenCalledTimes(2);
});

test('the active story is read when its photo arrives', async() => {
  const {read, load, peerId} = await openStory();
  load();
  await vi.advanceTimersByTimeAsync(0);
  expect(read.mock.calls).toEqual([[peerId, 7]]);
});

test('a loaded video is unread until it plays', async() => {
  const {read, load, peerId} = await openStory(true);
  const player = document.createElement('video');
  vi.spyOn(player, 'play').mockResolvedValue(undefined);
  vi.spyOn(player, 'pause').mockImplementation(() => {});
  load(player);
  player.dispatchEvent(new Event('canplay'));
  await vi.advanceTimersByTimeAsync(500);
  expect(read).not.toHaveBeenCalled();
  player.dispatchEvent(new Event('playing'));
  await vi.advanceTimersByTimeAsync(0);
  expect(read.mock.calls).toEqual([[peerId, 7]]);
});

test('stepping forward counts the skipped story even on its thumbnail', async() => {
  const {read, peerId, onGone} = await openStory();
  document.body.dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowRight', bubbles: true}));
  expect(onGone).toHaveBeenCalledOnce();
  expect(read).toHaveBeenCalledWith(peerId, 7);
});
