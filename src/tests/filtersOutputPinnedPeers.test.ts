import {describe, expect, it, vi} from 'vitest';
import FiltersStorage, {MyDialogFilter} from '@lib/storages/filters';
import makeDialogFilter, {inputPeerUser} from '@/tests/helpers/dialogFilter';

const FILTER_ID = 2;

function makeStorage(rejects?: boolean) {
  const filter: MyDialogFilter = makeDialogFilter(FILTER_ID, 2, {
    pinned_peers: [1, 2].map(inputPeerUser),
    include_peers: [1, 2, 3].map(inputPeerUser),
    pinnedPeerIds: [1, 2],
    includePeerIds: [1, 2, 3]
  });

  const invokeApi = vi.fn((_method: string, _params: any) => rejects ? Promise.reject(new Error('nope')) : Promise.resolve(true));
  const storage: any = Object.create(FiltersStorage.prototype);
  storage.filters = {[FILTER_ID]: filter};
  storage.apiManager = {invokeApi};
  storage.onUpdateDialogFilter = vi.fn();

  return {storage: storage as FiltersStorage, filter, invokeApi};
}

const peerIdsOf = (peers: any[]) => peers.map((peer) => peer.user_id);

describe('FiltersStorage, a folder sent to the server', () => {
  it('lists its pinned chats as pinned only, not as included as well', () => {
    const {storage, filter} = makeStorage();
    const output = storage.getOutputDialogFilter(filter) as any;

    expect(peerIdsOf(output.pinned_peers)).toEqual([1, 2]);
    expect(peerIdsOf(output.include_peers)).toEqual([3]);
  });

  it('leaves the folder kept here as it is, while the edit is on its way and when it is not taken', async() => {
    const {storage, filter, invokeApi} = makeStorage(true);

    const sending = storage.updateDialogFilter(filter);
    expect(peerIdsOf(invokeApi.mock.calls[0][1].filter.include_peers)).toEqual([3]);
    expect(filter.includePeerIds).toEqual([1, 2, 3]);
    expect(peerIdsOf((filter as any).include_peers)).toEqual([1, 2, 3]);

    await expect(sending).rejects.toThrow();
    expect(filter.includePeerIds).toEqual([1, 2, 3]);
    expect(peerIdsOf((filter as any).include_peers)).toEqual([1, 2, 3]);
  });
});
