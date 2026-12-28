// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import makeDialogFilter, {inputPeerUser} from '@/tests/helpers/dialogFilter';

const mocks = vi.hoisted(() => ({updateDialogFilter: vi.fn()}));

vi.mock('@lib/customEmoji/renderer', () => ({CustomEmojiRendererElement: {create: vi.fn()}}));
vi.mock('@components/wrappers/folderTitle', () => ({default: () => document.createElement('span')}));
vi.mock('@lib/accounts/bindManagersToAccount', () => ({bindManagersToSession: (managers: any) => managers}));
vi.mock('@lib/rootScope', () => ({
  default: {addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn(), managers: {
    appPeersManager: {getInputPeerById: async(peerId: PeerId) => ({_: 'inputPeerUser', user_id: peerId, access_hash: '0'})},
    apiManager: {getLimit: async() => 100},
    filtersStorage: {updateDialogFilter: mocks.updateDialogFilter}
  }}
}));

import {removeFromFilter} from '@components/addToFolderDropdownMenu/utils';

const peerIds = [1, 2].map((id) => (id as UserId).toPeerId(false));

const removeFirst = async(pFlags: object, excluded: number[] = []) => {
  mocks.updateDialogFilter.mockClear();
  await removeFromFilter(makeDialogFilter(2, 2, {
    pFlags,
    include_peers: [inputPeerUser(1), inputPeerUser(2)],
    includePeerIds: peerIds,
    exclude_peers: excluded.map(inputPeerUser),
    excludePeerIds: excluded.map((id) => (id as UserId).toPeerId(false))
  }), peerIds[0]);
  return mocks.updateDialogFilter.mock.calls[0][0];
};

describe('taking a chat out of a folder', () => {
  test('of chosen chats excludes nothing', async() => {
    expect(await removeFirst({})).toMatchObject({includePeerIds: [peerIds[1]], excludePeerIds: [], exclude_peers: []});
  });

  test('of chosen chats drops what was excluded from it before', async() => {
    expect(await removeFirst({}, [3])).toMatchObject({excludePeerIds: [], exclude_peers: []});
  });

  test('that takes chats by their type excludes this one', async() => {
    expect(await removeFirst({groups: true})).toMatchObject({includePeerIds: [peerIds[1]], excludePeerIds: [peerIds[0]]});
  });
});
