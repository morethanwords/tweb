export default function messagePage(peerId: PeerId, fromMid: number, length: number) {
  return Array.from({length}, (_, i) => ({
    _: 'message' as const,
    mid: fromMid - i,
    peerId,
    pFlags: {}
  }));
}
