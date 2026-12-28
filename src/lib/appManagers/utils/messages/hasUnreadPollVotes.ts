import type {Message, MessageMedia, PollResults} from '@layer';

// * a forwarded copy shares the poll with its results, but the votes are the original's to read
export function isOwnPollMessage(message?: Message): message is Message.message & {media: MessageMedia.messageMediaPoll} {
  return message?._ === 'message' && !!message.pFlags.out && !message.fwd_from && message.media?._ === 'messageMediaPoll';
}

export default function hasUnreadPollVotes(message?: Message, results?: PollResults) {
  return isOwnPollMessage(message) && !!(results || message.media.results).pFlags.has_unread_votes;
}
