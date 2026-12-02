import '@helpers/peerIdPolyfill';
import {AppReactionsManager} from '@appManagers/appReactionsManager';
import getPeerId from '@appManagers/utils/peers/getPeerId';
import {Message, MessageReactions, Peer, Reaction, ReactionCount, Update} from '@layer';
import {chosenCount, emoji} from '@/tests/helpers/reactions';

export const like = emoji('👍');
export const heart = emoji('❤');

/** The user's own reactions of these, as [emoticon, count] */
export function chosenOf(reactions: MessageReactions) {
  return (reactions?.results || [])
  .filter((reactionCount) => reactionCount.chosen_order >= 0)
  .map((reactionCount) => [(reactionCount.reaction as Reaction.reactionEmoji).emoticon, reactionCount.count]);
}

/** The user's own 👍 among 3 */
export function liked() {
  return [chosenCount(like, 3, 0)];
}

/**
 * A post of a channel with `results` among its reactions, and the reactions manager that sends the user's, which may
 * choose `limit` of them (one without Premium); nothing but the post to look at. `showLocalUpdate` is what a local
 * update of the post's reactions does to it, as onUpdateMessageReactions puts it: the post shows them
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

  const showLocalUpdate = (update: Update.updateMessageReactions) => message.reactions = update.reactions;
  return {manager, message, showLocalUpdate};
}
