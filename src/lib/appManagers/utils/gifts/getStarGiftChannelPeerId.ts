import {Peer} from '@layer';
import getPeerId from '@appManagers/utils/peers/getPeerId';

export default function getStarGiftChannelPeerId(action: {peer?: Peer}): PeerId | undefined {
  const peerId = action.peer ? getPeerId(action.peer) : undefined;
  return peerId && !peerId.isUser() ? peerId : undefined;
}
