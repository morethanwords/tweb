import {Peer} from '@layer';
import getPeerId from '@appManagers/utils/peers/getPeerId';

/** The channel a gift went to, when the gift's action names one. */
export default function getStarGiftChannelPeerId(action: {peer?: Peer}): PeerId | undefined {
  const peerId = action.peer ? getPeerId(action.peer) : undefined;
  return peerId && !peerId.isUser() ? peerId : undefined;
}
