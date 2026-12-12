export type DialogMentionBadgeStateOptions = {
  // Unread badges count topics in forums and chats in communities. unreadMessagesCount still counts messages in both.
  unreadCount: number,
  unreadMessagesCount: number,
  unreadMentionsCount: number,
  hasUnreadBadge: boolean
};

/** A mention shows either as the unread badge turned into '@' or as a separate mentions badge, never both (hence the explicit `!isMention`). */
export default function getDialogMentionBadgeState({
  unreadCount,
  unreadMessagesCount,
  unreadMentionsCount,
  hasUnreadBadge
}: DialogMentionBadgeStateOptions) {
  const hasUnreadMentions = !!unreadMentionsCount;

  const isMention = hasUnreadBadge && hasUnreadMentions && unreadCount === 1;

  const hasMentionsBadge = hasUnreadMentions &&
    !isMention &&
    (unreadMentionsCount > 1 || unreadMessagesCount > 1);

  return {isMention, hasMentionsBadge};
}
