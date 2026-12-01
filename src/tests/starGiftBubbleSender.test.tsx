/*
 * The gift card under a gift notice names who sent the gift. A notice that names no sender (a channel's gift sent
 * with the name hidden) is from a hidden author - not from "no peer", which the title would draw as a deleted
 * account.
 */
import {beforeAll, describe, expect, it, vi} from 'vitest';
import {render} from 'solid-js/web';
import '@helpers/peerIdPolyfill';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import {applyLocalLangPack} from '@/tests/helpers/localLangPack';
import {HIDDEN_PEER_ID, NULL_PEER_ID} from '@appManagers/constants';

// * the title and the avatar show which peer they were asked to draw
vi.mock('@components/peerTitleTsx', () => ({
  PeerTitleTsx: (props: {peerId: PeerId}) => {
    const element = document.createElement('span');
    element.className = 'title';
    element.dataset.peerId = '' + props.peerId;
    return element;
  }
}));
vi.mock('@components/avatarNew', () => ({
  AvatarNewTsx: (props: {peerId: PeerId}) => {
    const element = document.createElement('span');
    element.className = 'avatar';
    element.dataset.peerId = '' + props.peerId;
    return element;
  }
}));
vi.mock('@components/wrappers/sticker', () => ({StickerTsx: (): null => null}));
vi.mock('@lib/apiManagerProxy', () => ({default: {getState: vi.fn(), getAppConfig: vi.fn(), getCacheContext: vi.fn()}}));

let StarGiftBubble: typeof import('@components/chat/bubbles/starGift').StarGiftBubble;

function drawCard(fromId: PeerId) {
  const container = document.createElement('div');
  const dispose = render(() => StarGiftBubble({
    gift: {
      type: 'stargift',
      raw: {_: 'starGift', pFlags: {}, id: '5', stars: 500},
      isIncoming: true
    } as any,
    fromId
  }), container);
  const peers = [...container.querySelectorAll<HTMLElement>('.title, .avatar')].map((element) => +element.dataset.peerId);
  dispose();
  return peers;
}

describe('a gift card\'s sender', () => {
  beforeAll(async() => {
    stubBrowserGlobals();
    applyLocalLangPack();
    ({StarGiftBubble} = await import('@components/chat/bubbles/starGift'));
  }, 120e3);

  it('is a hidden author when the notice names none', () => {
    expect(drawCard(NULL_PEER_ID)).toEqual([HIDDEN_PEER_ID, HIDDEN_PEER_ID]);
  });

  it('is the one the notice names', () => {
    const senderId = (777002 as UserId).toPeerId(false);
    expect(drawCard(senderId)).toEqual([senderId, senderId]);
  });
});
