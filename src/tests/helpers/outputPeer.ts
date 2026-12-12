import {Peer} from '@layer';

export default function outputPeer(peerId: PeerId): Peer.peerUser | Peer.peerChat {
  return peerId.isUser() ?
    {_: 'peerUser', user_id: peerId.toUserId()} :
    {_: 'peerChat', chat_id: peerId.toChatId()};
}
