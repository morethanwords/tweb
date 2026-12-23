import type {Message} from '@layer';
import isAnchoredEphemeralMessage from '@appManagers/utils/messages/isAnchoredEphemeralMessage';

/**
 * Whether the message's content may not be copied or saved: the one rule of the context menu's Copy and of a widget's
 * selection. A welcome template is the admins' own whatever the chat protects; an anchored message is never
 * forwardable (what it shows is not its own) while its content is protected like any other.
 * `canForward`: the message may be forwarded (its own, its chat's and a private chat's protection); `chatNoForwards`: the chat's.
 */
export default function isContentProtected(
  message: Message.message | Message.messageService,
  options: {canForward: boolean, chatNoForwards: boolean}
) {
  if((message as Message.message)?.pFlags?.welcome_template) return false;
  if(isAnchoredEphemeralMessage(message)) return !!(message as Message.message).pFlags.noforwards || options.chatNoForwards;
  return !options.canForward;
}
