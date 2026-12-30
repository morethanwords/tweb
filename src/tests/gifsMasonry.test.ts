// @vitest-environment ./src/tests/domEnv.ts
import {compile} from 'sass';
import '@helpers/peerIdPolyfill';
import type {MyDocument} from '@appManagers/appDocsManager';
import deferredPromise from '@helpers/cancellablePromise';
import {attachClickEvent, simulateClickEvent} from '@helpers/dom/clickEvent';
import {doubleRaf} from '@helpers/schedulers';
import generateEmptyThumb from '@lib/storages/utils/thumbs/generateEmptyThumb';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import {ManualIntersectionObserverMock} from '@/tests/mocks/intersectionObserver';

vi.mock('@components/emoticonsDropdown/tabs/emoji', () => import('@/tests/mocks/stubModule'));
vi.mock('@components/emoticonsDropdown/tabs/gifs', () => import('@/tests/mocks/stubModule'));
vi.mock('@components/emoticonsDropdown/tabs/stickers', () => import('@/tests/mocks/stubModule'));

vi.mock('@lib/apiManagerProxy', async() => {
  const {createApiManagerProxyMock} = await import('@/tests/mocks/apiManagerProxy');
  return {default: createApiManagerProxyMock()};
});

const doc = {
  _: 'document', id: '1', type: 'gif', mime_type: 'video/mp4', w: 320, h: 240, size: 900000,
  thumbs: [{_: 'photoSize', type: 'm', w: 320, h: 240, size: 6400}]
} as MyDocument;

let GifsMasonry: typeof import('@components/gifsMasonry').default;

beforeAll(async() => {
  stubBrowserGlobals();
  ({default: GifsMasonry} = await import('@components/gifsMasonry'));
  const {default: rootScope} = await import('@lib/rootScope');
  rootScope.managers = {appDocsManager: {getDoc: async() => doc}} as any;
  vi.stubGlobal('IntersectionObserver', ManualIntersectionObserverMock);
  HTMLImageElement.prototype.decode = async() => {};
  vi.spyOn(HTMLMediaElement.prototype, 'readyState', 'get').mockReturnValue(HTMLMediaElement.HAVE_FUTURE_DATA);

  const style = document.createElement('style');
  style.textContent = compile('src/scss/partials/_gifsMasonry.scss').css;
  document.head.append(style);
}, 120e3);

async function visibleGif({autoplay = true} = {}) {
  const {default: Scrollable} = await import('@components/scrollable');
  const {default: apiManagerProxy} = await import('@lib/apiManagerProxy');
  const {default: downloads} = await import('@lib/appDownloadManager');
  const {setAppSettingsSilent} = await import('@stores/appSettings');
  setAppSettingsSilent({liteMode: {gif: !autoplay, animations: true}});
  const preview = deferredPromise<string>();
  const video = deferredPromise<string>();
  const cache = generateEmptyThumb('full');
  vi.mocked(apiManagerProxy.getCacheContext).mockImplementation((_, type) => type ? generateEmptyThumb(type) : cache);
  const download = vi.spyOn(downloads, 'downloadMediaURL').mockImplementation(({thumb}) => thumb ? preview : video);

  const grid = document.createElement('div');
  grid.className = 'gifs-masonry';
  const scrollable = new Scrollable();
  scrollable.append(grid);
  document.body.append(scrollable.container);
  const masonry = new GifsMasonry(grid, 'emoticons-dropdown', scrollable);
  onTestFinished(() => {
    masonry.detach();
    scrollable.destroy();
    scrollable.container.remove();
    download.mockRestore();
  });
  masonry.add(doc);
  const cell = grid.firstElementChild!;
  const observer = ManualIntersectionObserverMock.instances.find((it) => it.targets.has(cell))!;
  observer.trigger(cell, true);
  await vi.waitFor(() => expect(download).toHaveBeenCalledWith(expect.objectContaining({media: doc, thumb: undefined})));
  return {masonry, grid, cell, observer, preview, video, cache, download};
}

test('with autoplay turned off in chats a GIF still plays here while it is on the screen, and one click selects it', async() => {
  const {EmoticonsDropdown} = await import('@components/emoticonsDropdown');
  const dropdown = new EmoticonsDropdown();
  const send = vi.spyOn(dropdown, 'sendDocId').mockResolvedValue(true);
  const {grid, cell, observer, preview, video, cache} = await visibleGif({autoplay: false});
  onTestFinished(attachClickEvent(grid, dropdown.onMediaClick));
  onTestFinished(() => dropdown.destroy());
  preview.resolve('blob:preview');
  cache.url = 'blob:video';
  video.resolve(cache.url);
  const player = await vi.waitUntil(() => cell.querySelector('video'));
  expect(player.autoplay).toBe(true);

  simulateClickEvent(player);
  expect(send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({document: doc.id, target: cell}));

  observer.trigger(cell, false);
  await vi.waitFor(() => expect(cell.querySelector('video')).toBeNull());
});

test.each(['preview', 'video'])('a GIF hides its preview during playback when the %s loads first', async(first) => {
  const {cell, observer, preview, video, cache} = await visibleGif();
  if(first === 'preview') {
    preview.resolve('blob:preview');
    await doubleRaf();
    expect(cell.querySelector('video')).toBeNull();
    expect(cell.querySelector('img')?.src).toBe('blob:preview');
    expect(getComputedStyle(cell.querySelector('img')!).display).not.toBe('none');
  }

  cache.url = 'blob:video';
  video.resolve(cache.url);
  await vi.waitFor(() => expect(cell.querySelector('video')?.src).toBe(cache.url));
  if(first === 'video') {
    preview.resolve('blob:preview');
    await doubleRaf();
  }
  const image = cell.querySelector('img');
  expect(image?.src).toBe('blob:preview');
  expect(getComputedStyle(image!).display).toBe('none');

  observer.trigger(cell, false);
  await vi.waitFor(() => expect(cell.querySelector('video')).toBeNull());
  expect(cell.querySelector('img')).toBe(image);
  expect(getComputedStyle(image!).display).not.toBe('none');
});

test('removing a GIF cancels its pending preview and video', async() => {
  const {masonry, cell, preview, video, cache} = await visibleGif();
  masonry.delete(doc.id);
  cache.url = 'blob:video';
  video.resolve(cache.url);
  preview.resolve('blob:preview');
  await doubleRaf();
  expect(cell.querySelector('img, video')).toBeNull();
});

test('a failed download leaves the preview up until a manual retry can play', async() => {
  const {cell, preview, video, cache, download} = await visibleGif();
  preview.resolve('blob:preview');
  video.reject({type: 'STORAGE_OFFLINE'});
  const retryButton = await vi.waitUntil(() => cell.querySelector<HTMLElement>('.preloader-container.manual'));
  const image = cell.querySelector('img')!;
  expect(getComputedStyle(image).display).not.toBe('none');

  const retry = deferredPromise<string>();
  download.mockReturnValueOnce(retry);
  simulateClickEvent(retryButton);
  cache.url = 'blob:retry';
  retry.resolve(cache.url);
  await vi.waitFor(() => expect(cell.querySelector('video')?.src).toBe(cache.url));
  expect(getComputedStyle(image).display).toBe('none');
});
