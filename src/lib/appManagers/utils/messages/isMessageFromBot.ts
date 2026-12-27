import type {Message} from '@layer';

type AuthoredMessage = Pick<Message.message | Message.messageService, 'fromId'>;

/**
 * Who wrote the message, not how: one a person sent through an inline bot (`via_bot_id`) or forwarded from a bot is the
 * person's, a guest bot's answer is the bot's, and a service message belongs to whoever did the action
 */
export default function isMessageFromBot(message: AuthoredMessage, isBot: (peerId: PeerId) => boolean) {
  const {fromId} = message;
  return !!fromId && fromId.isUser() && isBot(fromId);
}
