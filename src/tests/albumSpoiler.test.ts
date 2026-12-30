// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import deferredPromise from '@helpers/cancellablePromise';
import {getMiddleware} from '@helpers/middleware';
import type {Photo} from '@layer';

const mocks = vi.hoisted(() => ({
  wrapPhoto: vi.fn(),
  wrapMediaSpoiler: vi.fn()
}));

vi.mock('@components/wrappers/photo', () => ({default: mocks.wrapPhoto}));
vi.mock('@components/wrappers/video', () => ({default: vi.fn()}));
vi.mock('@components/wrappers/mediaSpoiler', () => ({
  default: mocks.wrapMediaSpoiler,
  captureVideoFocus: vi.fn(),
  coverVideoButton: vi.fn()
}));

import wrapAlbum from '@components/wrappers/album';

const makePhoto = (id: number) => ({
  _: 'photo',
  id,
  sizes: [{_: 'photoSize', type: 'x', w: 600, h: 400, size: 1024}]
}) as unknown as Photo.photo;

describe('a photo of an album under a spoiler', () => {
  const wrap = (loadPromises?: Promise<any>[]) => {
    const cover = deferredPromise<HTMLElement>();
    mocks.wrapMediaSpoiler.mockReset().mockReturnValue(cover);
    const attachmentDiv = document.createElement('div');
    wrapAlbum({
      media: [makePhoto(1), makePhoto(2)],
      attachmentDiv,
      middleware: getMiddleware().get(),
      isOut: false,
      chat: undefined!,
      spoilered: true,
      loadPromises
    });
    const tiles = [...attachmentDiv.children].map((tile) => tile.firstElementChild!);
    const isHidden = () => tiles.map((tile) => tile.classList.contains('is-spoiler-pending'));
    return {cover, tiles, isHidden};
  };

  test('is not seen until its cover is there', async() => {
    mocks.wrapPhoto.mockResolvedValue({});
    const loadPromises: Promise<any>[] = [];
    const {cover, tiles, isHidden} = wrap(loadPromises);
    expect(isHidden()).toEqual([true, true]);

    await vi.waitFor(() => expect(mocks.wrapMediaSpoiler).toHaveBeenCalledTimes(2));
    expect(mocks.wrapMediaSpoiler.mock.calls[0][0]).toMatchObject({width: expect.any(Number), height: expect.any(Number)});
    expect(isHidden()).toEqual([true, true]);

    const element = document.createElement('div');
    cover.resolve(element);
    await Promise.all(loadPromises);
    expect(isHidden()).toEqual([false, false]);
    expect(tiles.some((tile) => tile.contains(element))).toBe(true);
  });

  test('is covered though the photo has failed, and nobody waits for it', async() => {
    mocks.wrapPhoto.mockRejectedValue(new Error('no photo'));
    const {cover, isHidden} = wrap();
    cover.resolve(document.createElement('div'));
    await vi.waitFor(() => expect(isHidden()).toEqual([false, false]));
    expect(mocks.wrapMediaSpoiler).toHaveBeenCalledTimes(2);
  });
});
