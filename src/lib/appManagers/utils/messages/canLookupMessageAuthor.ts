import type {MyMessage} from '@appManagers/appMessagesManager';
import isEphemeralMessage from '@appManagers/utils/messages/isEphemeralMessage';
import isAnchoredEphemeralMessage from '@appManagers/utils/messages/isAnchoredEphemeralMessage';

export default function canLookupMessageAuthor(message: MyMessage, isMonoforumAdmin: boolean) {
  return !!isMonoforumAdmin &&
    message?._ === 'message' &&
    !message.pFlags.is_outgoing &&
    !message.pFlags.is_scheduled &&
    !message.pFlags.local &&
    !isEphemeralMessage(message) &&
    !isAnchoredEphemeralMessage(message) &&
    !!message.fromId?.isAnyChat();
}
