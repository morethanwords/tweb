/** Everything ABOVE the inbox read cursor is unread. An unknown cursor (`undefined`, or the `NaN` of a legacy reply thread) answers `true`: the message keeps its read observer instead of being treated as read */
export default function isUnreadByReadCursor(readMaxId: number, mid: number) {
  return !(readMaxId >= 0) || readMaxId < mid;
}
