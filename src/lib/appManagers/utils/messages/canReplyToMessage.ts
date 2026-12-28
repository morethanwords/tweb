import type {Message} from '@layer';
import isLocalMessage from '@appManagers/utils/messages/isLocalMessage';
import isEphemeralMessage from '@appManagers/utils/messages/isEphemeralMessage';
import isAnchoredEphemeralMessage from '@appManagers/utils/messages/isAnchoredEphemeralMessage';
import canReplyToEphemeralMessage from '@appManagers/utils/messages/canReplyToEphemeralMessage';

/**
 * Whether a message can be replied to, wherever the reply starts (the menu, a double click or a swipe, Ctrl+Up): not
 * one with no id on the server yet, nor an ephemeral one with no bot to answer privately, nor an anchored one - what
 * it shows is this reader's alone, and the reply would answer the message beneath it for everyone else - nor a
 * welcome template or a scheduled message, which no one else has yet (desktop's sections have no Reply). Whether the
 * chat lets a reply be written is the caller's
 */
export default function canReplyToMessage(message: Message) {
  return !!message &&
    !isLocalMessage(message) &&
    !(isEphemeralMessage(message) && !canReplyToEphemeralMessage(message)) &&
    !isAnchoredEphemeralMessage(message) &&
    !(message as Message.message).pFlags.welcome_template &&
    !(message as Message.message).pFlags.is_scheduled;
}
