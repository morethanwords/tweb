import type {Message} from '@layer';
import getPeerChannelId from '@appManagers/utils/peers/getPeerChannelId';

/**
 * A thread whose root is a channel's post in its discussion group: the post's comments, not a thread of the group's. The
 * post is the header's `saved_from_*`; `from_id` and `channel_post` name where the post was itself forwarded from, if it was.
 */
export default function isChannelPostDiscussion(root: Message.message | undefined) {
  return !!(root?.fwd_from?.saved_from_msg_id && getPeerChannelId(root.fwd_from.saved_from_peer));
}
