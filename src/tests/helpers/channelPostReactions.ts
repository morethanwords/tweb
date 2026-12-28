import '@helpers/peerIdPolyfill';
import {AppReactionsManager} from '@appManagers/appReactionsManager';
import getPeerId from '@appManagers/utils/peers/getPeerId';
import {Message, MessageReactions, Peer, Reaction, ReactionCount, Update} from '@layer';
import {makeTimeManager} from '@/tests/helpers/deviceClock';
import {chosenCount, like} from '@/tests/helpers/reactions';

export {like, heart} from '@/tests/helpers/reactions';

export function chosenOf(reactions: MessageReactions) {
  return (reactions?.results || [])
  .filter((reactionCount) => reactionCount.chosen_order !== undefined && reactionCount.chosen_order >= 0)
  .map((reactionCount) => [(reactionCount.reaction as Reaction.reactionEmoji).emoticon, reactionCount.count]);
}

export function liked() {
  return [chosenCount(like, 3, 0)];
}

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
    timeManager: makeTimeManager(0),
    getPaidReactionPrivacy: () => ({_: 'paidReactionPrivacyDefault'}),
    appMessagesManager: {
      isEphemeralMessage: () => false,
      isEphemeralMessageId: () => false,
      getMessageByPeer: () => message,
      generateFromId: (): Peer | undefined => undefined
    },
    appPeersManager: {
      peerId: (1 as UserId).toPeerId(false),
      getPeerId,
      getOutputPeer: (): Peer => ({_: 'peerUser', user_id: 1}),
      getInputPeerById: () => ({_: 'inputPeerChannel', channel_id: 60, access_hash: '0'}),
      isBroadcast: () => true,
      isMegagroup: () => false
    }
  });

  const showLocalUpdate = (update: Update.updateMessageReactions) => message.reactions = update.reactions;
  return {manager, message, showLocalUpdate};
}
