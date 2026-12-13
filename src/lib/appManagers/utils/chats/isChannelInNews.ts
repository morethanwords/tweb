import type {Chat} from '@layer';

/**
 * Whether a channel is in the user's News alone, as the server marks it: joined for News (`channels.joinChannel` with
 * `for_news`), which leaves it left and `in_news`, out of the chat list. One joined is in Chats, `in_news` or not, and
 * its posts are in News's Added anyway.
 */
export default function isChannelInNews(channel: Chat.channel) {
  return !!channel?.pFlags?.in_news && !!channel.pFlags.left;
}
