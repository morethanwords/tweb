import FiltersStorage from '@lib/storages/filters';

export default function makeFiltersStorage(): any {
  const storage: any = new FiltersStorage();
  storage.dialogsStorage = {getPinnedOrders: (): PeerId[] => []};
  storage.clear(true);
  storage.rootScope = {dispatchEvent: vi.fn()};
  storage.appStateManager = {pushToState: vi.fn()};
  storage.appPeersManager = {getPeerId: (peer: any) => peer.user_id};
  return storage;
}
