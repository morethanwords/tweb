import type {Chat, Message, UserFull} from '@layer';
import isAnchoredEphemeralMessage from '@appManagers/utils/messages/isAnchoredEphemeralMessage';
import {usePeer} from '@stores/peers';

/**
 * Whether a message may be forwarded, and so copied, as its bubble says (`no-forwards`): not one protected itself, nor
 * one of a chat whose messages are — a user's by either side's setting (`userFull`, the chat's), a group's or a
 * channel's by its own. Layer 229 made ephemeral messages forwardable (`messages.forwardMessages.from_ephemeral`); an
 * anchored one still is not: what it shows belongs to a message it only stands in front of.
 */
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
