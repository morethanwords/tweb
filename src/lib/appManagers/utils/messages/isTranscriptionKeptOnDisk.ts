import type {Message} from '@layer';
import isEphemeralMessage from '@appManagers/utils/messages/isEphemeralMessage';
import isAnchoredEphemeralMessage from '@appManagers/utils/messages/isAnchoredEphemeralMessage';

/** Never for an ephemeral message or a scheduled one (its id may equal a history message's): what is made of those lasts as long as the job. */
// An anchored ephemeral message shares the original's id, so persisting its transcript would expose it on the restored original.
export default function isTranscriptionKeptOnDisk(message: Message.message) {
  return !isEphemeralMessage(message) && !isAnchoredEphemeralMessage(message) && !message.pFlags?.is_scheduled;
}
