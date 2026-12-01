/*
 * Whom a paid reaction is sent as when nothing else is said: as the user's own reaction on the post is, else by
 * the choice the account remembers - the user's own account included, which the server names as inputPeerSelf.
 */
import '@helpers/peerIdPolyfill';
import getPaidReactionSendAsPeerId from '@appManagers/utils/reactions/getPaidReactionSendAsPeerId';
import {SEND_PAID_REACTION_ANONYMOUS_PEER_ID} from '@appManagers/constants';
import {MessageReactor, PaidReactionPrivacy} from '@layer';

const ME = (5 as UserId).toPeerId(false);
const CHANNEL_ID = 900 as ChatId;
const CHANNEL = CHANNEL_ID.toPeerId(true);

const reactor = (pFlags: MessageReactor['pFlags'], peer?: MessageReactor['peer_id']): MessageReactor => ({
  _: 'messageReactor',
  pFlags: {my: true, ...pFlags},
  peer_id: peer,
  count: 1
});
const remembered: Record<string, PaidReactionPrivacy> = {
  byName: {_: 'paidReactionPrivacyDefault'},
  anonymous: {_: 'paidReactionPrivacyAnonymous'},
  channel: {_: 'paidReactionPrivacyPeer', peer: {_: 'inputPeerChannel', channel_id: CHANNEL_ID, access_hash: '0'}},
  self: {_: 'paidReactionPrivacyPeer', peer: {_: 'inputPeerSelf'}}
};

describe('whom a paid reaction is sent as', () => {
  it('follows the user\'s own reaction on the post, whatever the account remembers', () => {
    for(const privacy of Object.values(remembered)) {
      expect(getPaidReactionSendAsPeerId(reactor({anonymous: true}, {_: 'peerUser', user_id: ME.toUserId()}), privacy, ME))
      .toBe(SEND_PAID_REACTION_ANONYMOUS_PEER_ID);
      expect(getPaidReactionSendAsPeerId(reactor({}, {_: 'peerChannel', channel_id: CHANNEL_ID}), privacy, ME)).toBe(CHANNEL);
    }
  });

  it('follows what the account remembers on a post without the user\'s reaction', () => {
    expect(getPaidReactionSendAsPeerId(undefined, remembered.byName, ME)).toBe(ME);
    expect(getPaidReactionSendAsPeerId(undefined, remembered.anonymous, ME)).toBe(SEND_PAID_REACTION_ANONYMOUS_PEER_ID);
    expect(getPaidReactionSendAsPeerId(undefined, remembered.channel, ME)).toBe(CHANNEL);
    expect(getPaidReactionSendAsPeerId(undefined, remembered.self, ME)).toBe(ME);
    expect(getPaidReactionSendAsPeerId(undefined, undefined, ME)).toBe(ME);
  });
});
