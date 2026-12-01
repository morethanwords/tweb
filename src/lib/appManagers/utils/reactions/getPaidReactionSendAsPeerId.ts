import {MessageReactor, PaidReactionPrivacy} from '@layer';
import {getPeerIdWithSelf} from '@appManagers/utils/peers/getPeerId';
import {SEND_PAID_REACTION_ANONYMOUS_PEER_ID} from '@appManagers/constants';

/**
 * Whom a paid reaction to a post is sent as when nothing else is said: as the user's own reaction on the post is, if
 * they have one, else by the choice the account remembers - as Telegram Desktop seeds its box.
 */
export default function getPaidReactionSendAsPeerId(
  myReactor: MessageReactor | undefined,
  privacy: PaidReactionPrivacy | undefined,
  myPeerId: PeerId
): PeerId {
  if(myReactor?.pFlags.anonymous) return SEND_PAID_REACTION_ANONYMOUS_PEER_ID;
  if(myReactor?.peer_id) return getPeerIdWithSelf(myReactor.peer_id, myPeerId);
  // * the remembered peer is an input peer: the user's own is inputPeerSelf
  if(privacy?._ === 'paidReactionPrivacyPeer') return getPeerIdWithSelf(privacy.peer, myPeerId);
  if(!privacy || privacy._ === 'paidReactionPrivacyDefault') return myPeerId;
  return SEND_PAID_REACTION_ANONYMOUS_PEER_ID;
}
