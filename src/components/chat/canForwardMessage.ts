import type {Chat, Message, UserFull} from '@layer';
import isAnchoredEphemeralMessage from '@appManagers/utils/messages/isAnchoredEphemeralMessage';
import {usePeer} from '@stores/peers';

/** Anchored messages can't be forwarded: the displayed content belongs to another message. */
export default function canForwardMessage(message: Message.message | Message.messageService, userFull?: UserFull) {
  if(
    message?._ !== 'message' ||
    message.pFlags.noforwards ||
    isAnchoredEphemeralMessage(message)
  ) {
    return false;
  }

  if(message.peerId.isUser()) {
    return !(userFull?.pFlags?.noforwards_my_enabled || userFull?.pFlags?.noforwards_peer_enabled);
  }

  return !(usePeer(message.peerId) as Chat.channel).pFlags.noforwards;
}
