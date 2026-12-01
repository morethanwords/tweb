import type {Message} from '@layer';

/**
 * A message with no id on the server (yet): one on its way or made here (`is_outgoing`), or a bot's answer still being
 * streamed in. Its temporary id rounds to the message before it, so nothing that names a message to the server
 * (reply, forward, pin, report, react) is done to it
 */
export default function isLocalMessage(message: Message) {
  const pFlags = (message as Message.message)?.pFlags;
  return !!(pFlags?.is_outgoing || pFlags?.currentlyTyping);
}
