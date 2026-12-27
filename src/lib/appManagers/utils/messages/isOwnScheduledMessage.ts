import type {MyMessage} from '@appManagers/appMessagesManager';

/** Sent by the server at the time we picked for it; a reminder in Saved Messages need not have the outgoing flag */
export default function isOwnScheduledMessage(message: MyMessage, myId: PeerId) {
  return message._ === 'message' &&
    !!message.pFlags.from_scheduled &&
    (!!message.pFlags.out || message.peerId === myId);
}
