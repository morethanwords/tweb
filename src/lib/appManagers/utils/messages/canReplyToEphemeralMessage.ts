import type {Message} from '@layer';

// Replies go privately to the sending bot. A welcome message delivered by the chat itself has no bot to reply to.
export default function canReplyToEphemeralMessage(message: Message.message) {
  return !message.pFlags.out && !!message.fromId?.isUser();
}
