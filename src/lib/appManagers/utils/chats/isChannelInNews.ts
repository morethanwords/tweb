import type {Chat} from '@layer';

/**
 * Joining with `for_news` sets both `left` and `in_news`. A member without `left` still belongs in Chats even if
 * `in_news` is set.
 */
export default function isChannelInNews(channel: Chat.channel) {
  return !!channel?.pFlags?.in_news && !!channel.pFlags.left;
}
