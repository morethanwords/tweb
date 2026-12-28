// @vitest-environment ./src/tests/domEnv.ts
import {describe, it, expect, vi} from 'vitest';
import {createSignal} from 'solid-js';
import noop from '@helpers/noop';
import deferredPromise from '@helpers/cancellablePromise';
import {getMiddleware} from '@helpers/middleware';
import {trackAvatarUpload} from '@stores/avatarUpload';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';

import '@helpers/peerIdPolyfill';

stubBrowserGlobals();
// * the app's modules ask the server for files while they load
globalThis.fetch = (() => new Promise(() => {})) as any;

vi.mock('@components/avatarNew', () => import('@/tests/mocks/avatarNew'));

const CHANNEL_ID = 555;
const PHOTOS = 120;

const photoMessage = (mid: number) => ({
  _: 'messageService',
  mid,
  id: mid,
  peerId: CHANNEL_ID.toPeerId(true),
  action: {_: 'messageActionChannelEditPhoto', photo: {_: 'photo', id: '' + mid}}
});

function getHistory({offsetId, limit}: {offsetId: number, limit: number}) {
  const messages = Array.from({length: PHOTOS}, (_, i) => PHOTOS - i)
  .filter((mid) => mid < offsetId)
  .slice(0, limit)
  .map(photoMessage);
  return Promise.resolve({count: PHOTOS, history: messages.map(({mid}) => mid), messages});
}

async function openCarousel(currentPhotoMid: number) {
  const {default: PeerProfileAvatars} = await import('@components/peerProfileAvatars');

  const getHistoryMock = vi.fn(getHistory);
  const self: any = {
    managers: {
      appPeersManager: {getPeerPhoto: async() => ({_: 'chatPhoto'})},
      appProfileManager: {getChatFull: async() => ({chat_photo: {id: '' + currentPhotoMid}})},
      appMessagesManager: {getHistory: getHistoryMock}
    },
    middlewareHelper: {clean: noop, get: () => () => true},
    avatars: document.createElement('div'),
    container: document.createElement('div'),
    applyAppearance: async() => {},
    processItem: async(item: any) => item,
    watchAvatarUpload: noop
  };
  document.body.append(self.container);
  self.container.append(self.avatars);

  await (PeerProfileAvatars.prototype as any).setPeer.call(self, CHANNEL_ID.toPeerId(true));
  const listLoader = self.listLoader;
  await listLoader.load(true);
  await listLoader.load(true);
  return {listLoader, requests: getHistoryMock.mock.calls.map(([options]) => options.offsetId)};
}

describe('the profile photo carousel of a chat', () => {
  it('does not get the current photo again when it was the oldest of the first page', async() => {
    const {listLoader, requests} = await openCarousel(70);
    expect(requests[1]).toBe(70);
    const mids = listLoader.next.map((item: any) => item.mid);
    expect(mids).not.toContain(70);
    expect(new Set(mids).size).toBe(mids.length);
  }, 120000);

  it('goes on to the next page when the chat has more photos than a page, the current one among the first', async() => {
    const {listLoader, requests} = await openCarousel(PHOTOS);
    expect(requests.length).toBe(2);
    expect(requests[0]).toBe(Number.MAX_SAFE_INTEGER);
    expect(requests[1]).toBe(70);
    expect(listLoader.next.length).toBe(100);
  }, 120000);
});

it('shows the progress of an upload once, whatever is read while the avatar folds for it', async() => {
  const {default: PeerProfileAvatars} = await import('@components/peerProfileAvatars');
  const [folding, setFolding] = createSignal(0);
  const middlewareHelper = getMiddleware();
  const upload = deferredPromise<any>();
  const self = {
    peerId: 1 as PeerId,
    middlewareHelper,
    showUploadProgress: vi.fn(() => folding()),
    hideUploadProgress: vi.fn()
  };
  (PeerProfileAvatars.prototype as any).watchAvatarUpload.call(self);

  trackAvatarUpload(self.peerId, {file: upload});
  setFolding(0.5);
  trackAvatarUpload(2 as PeerId, {file: deferredPromise<any>()});
  expect(self.showUploadProgress).toHaveBeenCalledTimes(1);
  expect(self.showUploadProgress).toHaveBeenCalledWith(upload);
  middlewareHelper.destroy();
}, 120000);
