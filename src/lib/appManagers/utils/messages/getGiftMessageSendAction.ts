import type {Chat, Message, User} from '@layer';
import {REPLIES_PEER_ID, SERVICE_PEER_ID, VERIFICATION_CODES_BOT_ID} from '@appManagers/constants';

export function canSendGiftToPeer(peer: User | Chat, myId: PeerId, premiumPurchaseBlocked?: boolean) {
  if(peer?._ === 'user') {
    const peerId = peer.id.toPeerId(false);
    return !peer.pFlags.deleted &&
      !peer.pFlags.self &&
      peerId !== myId &&
      !peer.pFlags.bot &&
      !peer.pFlags.support &&
      peerId !== SERVICE_PEER_ID &&
      peerId !== REPLIES_PEER_ID &&
      peer.id !== VERIFICATION_CODES_BOT_ID &&
      !premiumPurchaseBlocked;
  }

  return peer?._ === 'channel' &&
    !!peer.pFlags.broadcast &&
    !peer.pFlags.left &&
    !peer.pFlags.creator;
}

/** Mirrors desktop's `AddGiftMessageAction`: nothing for a giveaway's code or prize, a chat theme or an offer (they only lead to another gift of mine), a deleted account or the notifications; an upgrade's message is the other way around (the upgrader of a gift I sent is its receiver) */
export default function getGiftMessageSendAction(options: {
  message: Message.messageService,
  peer: User | Chat,
  myId: PeerId,
  premiumPurchaseBlocked?: boolean
}): 'another' | 'send' {
  const {message, peer, myId, premiumPurchaseBlocked} = options;
  const action = message?.action;
  let upgrade = false, onlyMine = false;
  switch(action?._) {
    case 'messageActionGiftPremium':
    case 'messageActionGiftStars':
    case 'messageActionGiftTon':
    case 'messageActionStarGift':
      break;
    case 'messageActionGiftCode':
      if(action.boost_peer) return;
      break;
    case 'messageActionStarGiftUnique':
      upgrade = !!action.pFlags.upgrade;
      break;
    case 'messageActionSetChatTheme':
      if(action.theme?._ !== 'chatThemeUniqueGift') return;
      onlyMine = true;
      break;
    case 'messageActionStarGiftPurchaseOffer':
      onlyMine = true;
      break;
    default:
      return;
  }

  if(!peer || (peer._ === 'user' && (peer.pFlags.deleted || peer.id.toPeerId(false) === SERVICE_PEER_ID))) {
    return;
  }

  const out = !!message.pFlags.out;
  const outgoing = upgrade ? !out : out;
  if(!outgoing && (onlyMine || !canSendGiftToPeer(peer, myId, premiumPurchaseBlocked))) {
    return;
  }

  return outgoing ? 'another' : 'send';
}
