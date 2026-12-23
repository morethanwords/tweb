import type {InputPeer} from '@layer';
import type {MyDialogFilter} from '@lib/storages/filters';

export function inputPeerUser(peerId: number): InputPeer.inputPeerUser {
  return {_: 'inputPeerUser', user_id: peerId, access_hash: '0'};
}

export default function makeDialogFilter(id: number, localId: number, fields?: Partial<MyDialogFilter>): MyDialogFilter {
  return {
    _: 'dialogFilter',
    pFlags: {},
    id,
    title: {_: 'textWithEntities', text: `Folder ${id}`, entities: []},
    pinned_peers: [],
    include_peers: [],
    exclude_peers: [],
    pinnedPeerIds: [],
    includePeerIds: [],
    excludePeerIds: [],
    localId,
    ...fields
  } as MyDialogFilter;
}
