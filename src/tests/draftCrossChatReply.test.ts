import '@helpers/peerIdPolyfill';
import {AppDraftsManager} from '@appManagers/appDraftsManager';
import {AppMessagesIdsManager} from '@appManagers/appMessagesIdsManager';
import type {DraftMessage, InputReplyTo} from '@layer';

// A draft that replies to a message of another chat names it by its id in the chat it is in (`reply_to_peer_id`);
// the draft's own chat gives only the id of the thread (`top_msg_id`) it is written in.

const CHANNEL_ID = 5 as ChatId;
const CHANNEL_PEER_ID = CHANNEL_ID.toPeerId(true);
const USER_ID = 42 as UserId;
const USER_PEER_ID = USER_ID.toPeerId(false);

function setup() {
  const drafts = new AppDraftsManager();
  const ids = new AppMessagesIdsManager();
  Object.assign(drafts, {
    appMessagesIdsManager: ids,
    appPeersManager: {
      isChannel: (peerId: PeerId) => peerId.isAnyChat() && peerId === CHANNEL_PEER_ID,
      getPeerId: (peer: any) => peer.channel_id ? peer.channel_id.toPeerId(true) : peer.user_id.toPeerId(false)
    }
  });

  const process = (peerId: PeerId, replyTo: Partial<InputReplyTo.inputReplyToMessage>) => {
    const draft: DraftMessage.draftMessage = {
      _: 'draftMessage', pFlags: {}, date: 0, message: 'text',
      reply_to: {_: 'inputReplyToMessage', reply_to_msg_id: 10, ...replyTo}
    };
    return ((drafts as any).processApiDraft(draft, peerId, {}) as DraftMessage.draftMessage).reply_to as InputReplyTo.inputReplyToMessage;
  };

  return {ids, process};
}

describe('a server draft replying to a message of another chat', () => {
  test('in a channel, to a message of a private chat, names that chat\'s message as it is', () => {
    const {process} = setup();
    const replyTo = process(CHANNEL_PEER_ID, {reply_to_peer_id: {_: 'inputPeerUser', user_id: USER_ID, access_hash: '1'}});
    expect(replyTo.reply_to_msg_id).toBe(10);
    expect(replyTo.reply_to_peer_id).toBe(USER_PEER_ID);
  });

  test('in a private chat, to a message of a channel, names the channel\'s message', () => {
    const {ids, process} = setup();
    const replyTo = process(USER_PEER_ID, {reply_to_peer_id: {_: 'inputPeerChannel', channel_id: CHANNEL_ID, access_hash: '1'}});
    expect(replyTo.reply_to_msg_id).toBe(ids.generateMessageId(10, CHANNEL_ID));
  });

  test('in a private chat, to a message of a channel not known here yet, names the channel\'s message', () => {
    const {ids, process} = setup();
    const unknown = {_: 'inputPeerChannel', channel_id: 99 as ChatId, access_hash: '1'} as const;
    expect(process(USER_PEER_ID, {reply_to_peer_id: unknown}).reply_to_msg_id).toBe(ids.generateMessageId(10, 99 as ChatId));
  });

  test('keeps the thread of the draft\'s own chat', () => {
    const {ids, process} = setup();
    const replyTo = process(CHANNEL_PEER_ID, {
      reply_to_peer_id: {_: 'inputPeerUser', user_id: USER_ID, access_hash: '1'},
      top_msg_id: 3
    });
    expect(replyTo.top_msg_id).toBe(ids.generateMessageId(3, CHANNEL_ID));
  });

  test('in the same chat names the message of that chat', () => {
    const {ids, process} = setup();
    expect(process(CHANNEL_PEER_ID, {}).reply_to_msg_id).toBe(ids.generateMessageId(10, CHANNEL_ID));
  });
});
