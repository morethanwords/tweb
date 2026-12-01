import {describe, it, expect, vi} from 'vitest';
import noop from '@helpers/noop';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';

import '@helpers/peerIdPolyfill';

stubBrowserGlobals();
// * the app's modules ask the server for files while they load
globalThis.fetch = (() => new Promise(() => {})) as any;

vi.mock('@components/avatarNew', () => ({
  avatarNew: () => ({node: document.createElement('div'), readyThumbPromise: Promise.resolve()}),
  wrapPhotoToAvatar: noop
}));

const CHANNEL_ID = 555;
const PHOTOS = 120;

const photoMessage = (mid: number) => ({
  _: 'messageService',
  mid,
  id: mid,
  peerId: CHANNEL_ID.toPeerId(true),
  action: {_: 'messageActionChannelEditPhoto', photo: {_: 'photo', id: '' + mid}}
});

// * the chat's history of photo changes, the newest first, as the server pages it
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
  await listLoader.load(true); // * the first page, which setPeer already asked for
  await listLoader.load(true);
  return {listLoader, requests: getHistoryMock.mock.calls.map(([options]) => options.offsetId)};
}

describe('the profile photo carousel of a chat', () => {
  it('does not get the current photo again when it was the oldest of the first page', async() => {
    // * the first page is mids 120..70 and the current photo is 70: the next one starts below it, not at 71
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
    // * the first page held 50 photos besides the current one (mids 119..70): the second goes on from the oldest of them
    expect(requests[1]).toBe(70);
    expect(listLoader.next.length).toBe(100);
  }, 120000);
});
