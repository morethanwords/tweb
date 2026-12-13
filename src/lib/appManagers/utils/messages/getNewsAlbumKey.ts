/** An album's key in News: its channel's and its group's, whichever of its parts is at hand. */
export default function getNewsAlbumKey(peerId: PeerId, groupedId: string | number) {
  return `${peerId}_g${groupedId}`;
}
