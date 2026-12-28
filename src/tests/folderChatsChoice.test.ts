import '@helpers/peerIdPolyfill';
import type {DialogFilter, InputPeer} from '@layer';
import type {MyDialogFilter} from '@lib/storages/filters';
import applyFolderChatsChoice, {FolderChatsSide, getFolderInputPeers} from '@components/sidebarLeft/tabs/includedChatsChoice';
import {getPeerIdWithSelf} from '@appManagers/utils/peers/getPeerId';
import makeDialogFilter, {inputPeerUser} from '@/tests/helpers/dialogFilter';

const MY_ID = 100 as PeerId;
const idsOf = (inputPeers: InputPeer[]) => inputPeers.map((inputPeer) => getPeerIdWithSelf(inputPeer, MY_ID));

const choose = (filter: MyDialogFilter, side: FolderChatsSide, peerIds: number[], flags: {offered?: string[], chosen?: string[]} = {}) => {
  applyFolderChatsChoice({
    filter,
    side,
    offeredFlags: flags.offered || [],
    chosenFlags: flags.chosen || [],
    peerIds: peerIds as PeerId[],
    inputPeers: peerIds.map(inputPeerUser),
    myId: MY_ID
  });
};

const makeFolderOf = ({include = [], exclude = []}: Partial<Record<'include' | 'exclude', number[]>>) => makeDialogFilter(2, 4, {
  includePeerIds: include.slice() as PeerId[],
  include_peers: include.map(inputPeerUser),
  excludePeerIds: exclude.slice() as PeerId[],
  exclude_peers: exclude.map(inputPeerUser)
}) as DialogFilter.dialogFilter;

describe('the folder\'s picker of included and excluded chats', () => {
  it.each([
    {from: 'include', to: 'exclude', side: 'excluded', what: 'an included chat to the excluded ones without taking another one out of the folder'},
    {from: 'exclude', to: 'include', side: 'included', what: 'an excluded chat to the included ones without letting another excluded one in'}
  ] as const)('moves $what', ({from, to, side}) => {
    const filter = makeFolderOf({[from]: [7, 1, 2]});

    choose(filter, side, [2]);

    expect(filter[`${from}PeerIds`]).toEqual([7, 1]);
    expect(idsOf(filter[`${from}_peers`]), 'what the server is sent').toEqual([7, 1]);
    expect(idsOf(filter[`${to}_peers`])).toEqual([2]);
  });

  it('names the chats the folder had as it had them, and looks up the new ones only', async() => {
    const channel: InputPeer = {_: 'inputPeerChannel', channel_id: 7, access_hash: '77'};
    const excluded: InputPeer = {_: 'inputPeerUser', user_id: 8, access_hash: '88'};
    const saved: InputPeer = {_: 'inputPeerSelf'};
    const added = inputPeerUser(9);
    const filter = makeDialogFilter(2, 4, {
      include_peers: [channel, saved],
      exclude_peers: [excluded]
    } as Partial<MyDialogFilter>);
    const getInputPeer = vi.fn(async(_peerId: PeerId) => added);

    const peerIds = [(7 as ChatId).toPeerId(true), 8 as PeerId, MY_ID, 9 as PeerId];
    expect(await getFolderInputPeers({filter, peerIds, myId: MY_ID, getInputPeer})).toEqual([channel, excluded, saved, added]);
    expect(getInputPeer).toHaveBeenCalledExactlyOnceWith(9);
  });

  it('finds Saved Messages among the input peers too', () => {
    const filter = makeDialogFilter(2, 4, {
      includePeerIds: [1, MY_ID] as PeerId[],
      include_peers: [inputPeerUser(1), {_: 'inputPeerSelf'}]
    });

    choose(filter, 'excluded', [MY_ID]);

    expect(idsOf(filter.include_peers)).toEqual([1]);
  });

  it('keeps every flag of the folder but the chat types it offers', () => {
    const filter = makeDialogFilter(2, 4, {
      pFlags: {title_noanimate: true, contacts: true, bots: true, exclude_muted: true}
    } as Partial<MyDialogFilter>);

    choose(filter, 'included', [1], {offered: ['contacts', 'non_contacts', 'groups', 'broadcasts', 'bots'], chosen: ['groups']});
    expect(filter.pFlags).toEqual({title_noanimate: true, exclude_muted: true, groups: true});

    choose(filter, 'excluded', [], {offered: ['exclude_muted', 'exclude_archived', 'exclude_read'], chosen: ['exclude_read']});
    expect(filter.pFlags).toEqual({title_noanimate: true, groups: true, exclude_read: true});
  });

  it('leaves a shared folder made here shared, and made here', () => {
    const filter = makeDialogFilter(2, 4, {
      _: 'dialogFilterChatlist',
      pFlags: {has_my_invites: true, title_noanimate: true}
    } as Partial<MyDialogFilter>);

    choose(filter, 'included', [1, 2]);

    expect(filter.pFlags).toEqual({has_my_invites: true, title_noanimate: true});
    expect(filter.includePeerIds).toEqual([1, 2]);
  });

  it('unpins the chats left out of the included ones, and the ones excluded', () => {
    const pinned = (peerIds: number[]) => ({pinnedPeerIds: peerIds as PeerId[], pinned_peers: peerIds.map(inputPeerUser)});

    const included = makeDialogFilter(2, 4, pinned([1, 2]));
    choose(included, 'included', [2, 3]);
    expect([included.pinnedPeerIds, idsOf(included.pinned_peers)]).toEqual([[2], [2]]);

    const excluded = makeDialogFilter(2, 4, pinned([1, 2]));
    choose(excluded, 'excluded', [1]);
    expect([excluded.pinnedPeerIds, idsOf(excluded.pinned_peers)]).toEqual([[2], [2]]);
  });
});
