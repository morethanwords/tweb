import type {DialogFilter, InputPeer} from '@layer';
import type {MyDialogFilter} from '@lib/storages/filters';
import findAndSpliceAll from '@helpers/array/findAndSpliceAll';
import {getPeerIdWithSelf} from '@appManagers/utils/peers/getPeerId';

export type FolderChatsSide = 'included' | 'excluded';

/** The peer ids and the input peers are not in step: the edit screen leaves out of the ids the chats it cannot show (a channel left), whose input peers stay. */
function dropPeers(peerIds: PeerId[], inputPeers: InputPeer[], drop: (peerId: PeerId) => boolean, myId: PeerId) {
  findAndSpliceAll(peerIds || [], (peerId) => drop(peerId));
  findAndSpliceAll(inputPeers || [], (inputPeer) => drop(getPeerIdWithSelf(inputPeer, myId)));
}

/** `myId`: the account's own peer, which an input peer of Saved Messages stands for. Only the `offeredFlags` of the folder are replaced. */
export default function applyFolderChatsChoice(options: {
  filter: MyDialogFilter,
  side: FolderChatsSide,
  offeredFlags: string[],
  chosenFlags: string[],
  peerIds: PeerId[],
  inputPeers: InputPeer[],
  myId: PeerId
}) {
  const {side, offeredFlags, chosenFlags, peerIds, inputPeers, myId} = options;
  const filter = options.filter as DialogFilter.dialogFilter;

  const pFlags = filter.pFlags as Record<string, true>;
  if(pFlags) {
    for(const flag of offeredFlags) {
      delete pFlags[flag];
    }

    for(const flag of chosenFlags) {
      pFlags[flag] = true;
    }
  }

  const chosen = new Set(peerIds);
  const isIncluded = side === 'included';
  dropPeers(
    filter.pinnedPeerIds,
    filter.pinned_peers,
    (peerId) => chosen.has(peerId) !== isIncluded,
    myId
  );

  dropPeers(
    isIncluded ? filter.excludePeerIds : filter.includePeerIds,
    isIncluded ? filter.exclude_peers : filter.include_peers,
    (peerId) => chosen.has(peerId),
    myId
  );

  if(isIncluded) {
    filter.includePeerIds = peerIds;
    filter.include_peers = inputPeers;
  } else {
    filter.excludePeerIds = peerIds;
    filter.exclude_peers = inputPeers;
  }
}
