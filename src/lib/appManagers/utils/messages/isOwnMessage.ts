import type {Message} from '@layer';

// The server may omit the sender on outgoing messages, and Saved Messages need not set the outgoing flag.
export default function isOwnMessage(message: Message.message | Message.messageService, myId: PeerId) {
  return !!message.pFlags.out || message.fromId === myId;
}
