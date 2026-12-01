import '@helpers/peerIdPolyfill';
import {AppReactionsManager} from '@appManagers/appReactionsManager';
import getPeerId from '@appManagers/utils/peers/getPeerId';
import {Message, Peer, ReactionCount} from '@layer';

/**
 * A post of a channel with `results` among its reactions, and the reactions manager that sends the user's, which may
 * choose `limit` of them (one without Premium); nothing but the post to look at
 */
export default function makeChannelPostReactions(limit: number, results: ReactionCount[]) {
  const peerId = (60 as ChatId).toPeerId(true);
  const message = {
    _: 'message',
    id: 7,
    mid: 7,
    peerId,
    peer_id: {_: 'peerChannel', channel_id: 60},
    pFlags: {},
    reactions: {_: 'messageReactions', pFlags: {}, results}
  } as Message.message;
  const manager = new AppReactionsManager() as any;
  Object.assign(manager, {
    apiManager: {getLimit: () => Promise.resolve(limit)},
    getPaidReactionPrivacy: () => ({_: 'paidReactionPrivacyDefault'}),
    appMessagesManager: {
      isEphemeralMessage: () => false,
      isEphemeralMessageId: () => false,
      getMessageByPeer: () => message,
      generateFromId: (): Peer => undefined
    },
    appPeersManager: {
      peerId: (1 as UserId).toPeerId(false),
      getPeerId,
      // * whose the reaction is does not matter here
      getOutputPeer: (): Peer => ({_: 'peerUser', user_id: 1}),
      getInputPeerById: () => ({_: 'inputPeerChannel', channel_id: 60, access_hash: '0'}),
      isBroadcast: () => true,
      isMegagroup: () => false
    }
  });

  return {manager, message};
}
