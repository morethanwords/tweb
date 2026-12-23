export default function getNewsAlbumKey(peerId: PeerId, groupedId: string | number) {
  return `${peerId}_g${groupedId}`;
}
