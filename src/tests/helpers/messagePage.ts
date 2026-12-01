/** A page of `length` messages of `peerId`, newest first, from `fromMid` down - as a search of all chats answers. */
export default function messagePage(peerId: PeerId, fromMid: number, length: number) {
  return Array.from({length}, (_, i) => ({
    _: 'message' as const,
    mid: fromMid - i,
    peerId,
    pFlags: {}
  }));
}
