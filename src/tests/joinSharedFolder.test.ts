import makeFiltersStorage from '@/tests/helpers/filtersStorage';
import dispatchedEvents from '@/tests/helpers/dispatchedEvents';
import makeDialogFilter, {inputPeerUser} from '@/tests/helpers/dialogFilter';

test('a folder joined by its link is named to the tab that asked, not opened in every one', async() => {
  const storage = makeFiltersStorage();
  const updates = {_: 'updates', updates: [{_: 'updateDialogFilter', id: 9}]};
  storage.apiManager = {
    invokeApiSingleProcess: async({processResult}: {processResult: (result: typeof updates) => unknown}) => processResult(updates)
  };
  storage.apiUpdatesManager = {processUpdateMessage: vi.fn()};

  await expect(storage.joinChatlistInvite('slug', [])).resolves.toBe(9);

  expect(storage.apiUpdatesManager.processUpdateMessage).toHaveBeenCalledWith(updates);
  expect(dispatchedEvents(storage.rootScope.dispatchEvent, 'filter_joined')).toEqual([]);
});

test('a link saved keeps a chat not loaded here as the folder names it', async() => {
  const storage = makeFiltersStorage();
  const invokeApi = vi.fn(async() => ({}));
  storage.apiManager = {invokeApi};
  storage.appPeersManager.getInputPeerById = (peerId: PeerId) => ({_: 'inputPeerChat', chat_id: peerId});
  const known = {...inputPeerUser(5), access_hash: '77'};
  storage.saveDialogFilter(makeDialogFilter(2, undefined as unknown as number, {include_peers: [known]}));

  await storage.editExportedInvite(2, 'slug', [5, 6]);

  expect(invokeApi).toHaveBeenCalledWith('chatlists.editExportedInvite', expect.objectContaining({
    peers: [known, {_: 'inputPeerChat', chat_id: 6}]
  }));
});
