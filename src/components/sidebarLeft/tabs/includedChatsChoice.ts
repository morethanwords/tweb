import type {DialogFilter, InputPeer} from '@layer';
import type {MyDialogFilter} from '@lib/storages/filters';
import findAndSpliceAll from '@helpers/array/findAndSpliceAll';
import {getPeerIdWithSelf} from '@appManagers/utils/peers/getPeerId';

export type FolderChatsSide = 'included' | 'excluded';

function dropPeers(peerIds: PeerId[] | undefined, inputPeers: InputPeer[] | undefined, drop: (peerId: PeerId) => boolean, myId: PeerId) {
  findAndSpliceAll(peerIds || [], (peerId) => drop(peerId));
  findAndSpliceAll(inputPeers || [], (inputPeer) => drop(getPeerIdWithSelf(inputPeer, myId)));
}

/** A chat the folder already has keeps its input peer: one not loaded here cannot be named by its id alone. */
export function getFolderInputPeers(options: {
  filter: MyDialogFilter,
  peerIds: PeerId[],
  myId: PeerId,
  getInputPeer: (peerId: PeerId) => Promise<InputPeer>
}): Promise<InputPeer[]> {
  const {filter, peerIds, myId, getInputPeer} = options;
  const kept = new Map([
    ...(filter.include_peers || []),
    ...((filter as DialogFilter.dialogFilter).exclude_peers || [])
  ].map((inputPeer) => [getPeerIdWithSelf(inputPeer, myId), inputPeer]));
  return Promise.all(peerIds.map((peerId) => kept.get(peerId) ?? getInputPeer(peerId)));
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
