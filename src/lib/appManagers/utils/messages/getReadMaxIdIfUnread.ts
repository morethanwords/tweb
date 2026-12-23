import getServerMessageId from '@appManagers/utils/messageId/getServerMessageId';

// Use this cursor to place the unread divider. Per-message unread checks use the inbox read cursor.
export default function getReadMaxIdIfUnread({readMaxId, maxId, topMessageOut, mergedThread = false}: {
  readMaxId: number,
  maxId: number,
  topMessageOut?: boolean,
  mergedThread?: boolean
}) {
  // A root/topic cursor with server id 0 means nothing has been read. Legacy discussions merge
  // the parent cursor and retain their existing comparison even for that sentinel.
  const hasCursor = mergedThread || !!getServerMessageId(readMaxId);
  return !topMessageOut && readMaxId < maxId && hasCursor ? readMaxId : 0;
}
