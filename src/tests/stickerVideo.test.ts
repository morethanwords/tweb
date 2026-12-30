// @vitest-environment ./src/tests/domEnv.ts
import {beforeAll, expect, it, vi} from 'vitest';
import '@/tests/mocks/customEmojiRenderer';
import {stubComponentGlobals} from '@/tests/helpers/browserGlobals';
import {ManualIntersectionObserverMock} from '@/tests/mocks/intersectionObserver';
import type {MyDocument} from '@appManagers/appDocsManager';
import StickerType from '@config/stickerType';
import deferredPromise from '@helpers/cancellablePromise';
import onMediaLoad from '@helpers/onMediaLoad';

vi.mock('@lib/appDownloadManager', () => ({default: {}}));
vi.mock('@helpers/onMediaLoad', () => ({default: vi.fn(async() => {})}));

let wrapSticker: typeof import('@components/wrappers/sticker').default;

beforeAll(async() => {
  stubComponentGlobals();
  vi.stubGlobal('IntersectionObserver', ManualIntersectionObserverMock);
  vi.spyOn(HTMLMediaElement.prototype, 'canPlayType').mockReturnValue('probably');
  vi.spyOn(HTMLMediaElement.prototype, 'duration', 'get').mockReturnValue(2);
  const proxy = (await import('@lib/apiManagerProxy')).default;
  proxy.getCacheContext = () => ({url: 'blob:sticker', type: '', downloaded: 1});
  proxy.getStickerCachedThumb = () => ({url: 'blob:preview', w: 68, h: 68});
  wrapSticker = (await import('@components/wrappers/sticker')).default;
  const {setAppSettingsSilent} = await import('@stores/appSettings');
  setAppSettingsSilent({liteMode: {all: false}, stickers: {loop: false}});
});

const doc: MyDocument = {
  _: 'document', id: '415', access_hash: '1', file_reference: [], date: 0, dc_id: 2, pFlags: {},
  type: 'sticker', sticker: StickerType.WebM, mime_type: 'video/webm', w: 512, h: 512, animated: true, attributes: []
};

const render = (div: HTMLElement, loadPromises?: Promise<void>[]) => wrapSticker({
  doc, div, width: 180, height: 180, play: true, loop: true, group: 'chat-1',
  liteModeKey: 'stickers_chat', withThumb: !!loadPromises, loadPromises
});

it.each(['before', 'after'])('shows only the video when its preview decodes %s the first frame', async(order) => {
  const decoded = deferredPromise<void>();
  const ready = deferredPromise<void>();
  vi.mocked(onMediaLoad).mockReturnValueOnce(ready);
  Object.defineProperty(HTMLImageElement.prototype, 'decode', {configurable: true, value: () => decoded});
  const div = document.createElement('div');
  const loadPromises: Promise<void>[] = [];
  const wrapped = await render(div, loadPromises);

  if(order === 'before') {
    decoded.resolve();
    await Promise.all(loadPromises);
    expect(div.querySelector('img')).toBeTruthy();
  }

  ready.resolve();
  await wrapped.render;
  const video = div.querySelector('video')!;
  video.dispatchEvent(new Event('animationend'));
  if(order === 'after') {
    decoded.resolve();
    await Promise.all(loadPromises);
  }
  expect([...div.children]).toEqual([video]);
});

it('applies the loop setting to new chat videos and lets them loop again when enabled', async() => {
  const div = document.createElement('div');
  const wrapped = await render(div);
  await wrapped.render;
  const video = div.querySelector('video')!;
  expect(video.autoplay).toBe(true);
  expect(video.loop).toBe(false);

  const {default: intersector} = await import('@components/animationIntersector');
  intersector.setLoop(true);
  expect(video.loop).toBe(true);
});

it('does not replay a finished chat sticker on return to the tab with looping off', async() => {
  const div = document.createElement('div');
  const wrapped = await render(div);
  await wrapped.render;
  document.body.append(div);
  const video = div.querySelector('video')!;
  const play = vi.spyOn(video, 'play').mockResolvedValue();
  const observer = ManualIntersectionObserverMock.instances.find((it) => it.targets.has(div))!;
  window.dispatchEvent(new Event('focus'));
  observer.trigger(div, true);
  expect(play).toHaveBeenCalledOnce();

  observer.trigger(div, false);
  observer.trigger(div, true);
  expect(play).toHaveBeenCalledTimes(2);
  play.mockClear();
  vi.spyOn(video, 'ended', 'get').mockReturnValue(true);
  video.dispatchEvent(new Event('ended'));
  window.dispatchEvent(new Event('blur'));
  window.dispatchEvent(new Event('focus'));
  observer.trigger(div, false);
  observer.trigger(div, true);
  expect(play).not.toHaveBeenCalled();

  const {default: intersector} = await import('@components/animationIntersector');
  intersector.setLoop(true);
  intersector.checkAnimations2(false);
  expect(play).toHaveBeenCalledOnce();
  intersector.removeAnimationByPlayer(video);
  div.remove();
});
