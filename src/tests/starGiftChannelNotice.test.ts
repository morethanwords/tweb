/*
 * A gift to a channel is told to the channel's admin in the chat with Telegram. The gift card and its popup take the
 * gift from that notice: it is the channel's gift, sent by the one the notice names (as Telegram Desktop shows it, and
 * as the channel's profile lists the same gift) - never a gift from Telegram, nor the admin's own.
 */
import '@helpers/peerIdPolyfill';
import {makeGiftsManager} from '@/tests/helpers/giftsManager';
import {SERVICE_PEER_ID} from '@appManagers/constants';
import {inputStarGiftEquals} from '@appManagers/utils/gifts/inputStarGiftEquals';
import {Message, MessageAction, StarGift} from '@layer';

const MY_ID = 1 as PeerId;
const TELEGRAM_ID = SERVICE_PEER_ID.toUserId();
const SENDER_ID = 777002 as UserId;
const CHANNEL_ID = 888002 as ChatId;

const makeManager = () => makeGiftsManager(MY_ID, {
  appPeersManager: {
    getInputPeerById: (peerId: PeerId) => ({_: 'inputPeerChannel', channel_id: peerId.toChatId(), access_hash: '0'})
  }
});

const gift: StarGift.starGift = {
  _: 'starGift',
  pFlags: {},
  id: '5',
  sticker: {_: 'document', id: '1'} as any,
  stars: 500,
  convert_stars: 400
} as StarGift.starGift;

function makeNotice(chatUserId: UserId, action: Partial<MessageAction.messageActionStarGift>): Message.messageService {
  return {
    _: 'messageService',
    pFlags: {},
    id: 7002,
    peerId: chatUserId.toPeerId(false),
    peer_id: {_: 'peerUser', user_id: chatUserId},
    date: 1,
    action: {
      _: 'messageActionStarGift',
      pFlags: {saved: true},
      gift,
      message: {_: 'textWithEntities', text: 'a comment', entities: []},
      ...action
    } as MessageAction.messageActionStarGift
  } as Message.messageService;
}

describe('a gift notice', () => {
  it('of a gift to a channel names its sender and the channel as owner, and addresses it as the channel\'s', async() => {
    const wrapped = await makeManager().wrapGiftFromMessage(makeNotice(TELEGRAM_ID, {
      from_id: {_: 'peerUser', user_id: SENDER_ID},
      peer: {_: 'peerChannel', channel_id: CHANNEL_ID},
      saved_id: '555000111'
    }));

    expect(wrapped.saved.from_id).toEqual({_: 'peerUser', user_id: SENDER_ID});
    expect(wrapped.ownerId).toBe(CHANNEL_ID.toPeerId(true));
    expect(wrapped.isIncoming).toBe(false);
    expect(wrapped.input).toEqual({
      _: 'inputSavedStarGiftChat',
      peer: {_: 'inputPeerChannel', channel_id: CHANNEL_ID, access_hash: '0'},
      saved_id: '555000111'
    });
  });

  it('of a gift to a channel whose sender is hidden names nobody', async() => {
    const wrapped = await makeManager().wrapGiftFromMessage(makeNotice(TELEGRAM_ID, {
      peer: {_: 'peerChannel', channel_id: CHANNEL_ID},
      saved_id: '555000112'
    }));

    expect(wrapped.saved.from_id).toBeUndefined();
  });

  it('of a gift to a channel that names no place of it is matched by nothing but a slug', async() => {
    const wrapped = await makeManager().wrapGiftFromMessage(makeNotice(TELEGRAM_ID, {
      peer: {_: 'peerChannel', channel_id: CHANNEL_ID}
    }));

    expect(wrapped.input).toBeUndefined();
    // * an open popup of it hears of every gift's change: none of them is its
    let matches: boolean;
    expect(() => matches = inputStarGiftEquals(wrapped, {_: 'inputSavedStarGiftUser', msg_id: 7002})).not.toThrow();
    expect(matches).toBe(false);
  });

  it('of a gift in a private chat is from the other side, and the user\'s', async() => {
    const wrapped = await makeManager().wrapGiftFromMessage(makeNotice(SENDER_ID, {}));

    expect(wrapped.saved.from_id).toEqual({_: 'peerUser', user_id: SENDER_ID});
    expect(wrapped.ownerId).toBe(MY_ID);
    expect(wrapped.isIncoming).toBe(true);
    expect(wrapped.input).toEqual({_: 'inputSavedStarGiftUser', msg_id: 7002});
  });
});
