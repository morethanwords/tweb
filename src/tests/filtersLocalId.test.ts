import {describe, expect, it, vi} from 'vitest';
import type FiltersStorage from '@lib/storages/filters';
import type {MyDialogFilter} from '@lib/storages/filters';
import type {DialogFilter} from '@layer';
import makeDialogFilter, {inputPeerUser} from '@/tests/helpers/dialogFilter';
import makeFiltersStorage from '@/tests/helpers/filtersStorage';
import copy from '@helpers/object/copy';

describe('FiltersStorage keeping the folders\' places', () => {
  const makeStorage = async() => {
    const storage = makeFiltersStorage();
    storage.apiManager = {invokeApi: vi.fn(() => Promise.resolve(true))};

    await storage.getDialogFilters(true, {
      _: 'messages.dialogFilters',
      pFlags: {},
      filters: [{_: 'dialogFilterDefault'}, makeDialogFilter(2, undefined as unknown as number), makeDialogFilter(3, undefined as unknown as number)]
    });

    return storage as FiltersStorage;
  };

  const places = (storage: FiltersStorage) => Object.values(storage.getFilters()).map((filter) => [filter.id, filter.localId]);

  it('keeps a folder in its place when it is saved from a copy read before the folders were reordered', async() => {
    const storage = await makeStorage();
    const edited = copy(storage.getFilter(2));
    edited.title = {...edited.title, text: 'Renamed'};

    (storage as any).onUpdateDialogFilterOrder({_: 'updateDialogFilterOrder', order: [0, 3, 2]});
    const reordered = places(storage);

    await storage.updateDialogFilter(edited);

    expect(storage.getFilter(2).title.text).toBe('Renamed');
    expect(places(storage)).toEqual(reordered);
    const localIds = places(storage).map(([, localId]) => localId);
    expect(new Set(localIds).size, 'two folders in one place').toBe(localIds.length);
  });

  it('keeps no excluded chats of a folder that became a shared one', async() => {
    const storage = await makeStorage();
    storage.saveDialogFilter(makeDialogFilter(2, undefined as unknown as number, {exclude_peers: [inputPeerUser(1)]} as Partial<MyDialogFilter>));
    expect((storage.getFilter(2) as DialogFilter.dialogFilter).excludePeerIds).toEqual([1]);

    storage.saveDialogFilter({
      _: 'dialogFilterChatlist',
      pFlags: {},
      id: 2,
      title: {_: 'textWithEntities', text: 'Shared', entities: []},
      pinned_peers: [],
      include_peers: [inputPeerUser(1)]
    });

    const shared = storage.getFilter(2);
    expect(shared.includePeerIds).toEqual([1]);
    expect((shared as DialogFilter.dialogFilter).excludePeerIds).toBeUndefined();
  });
});
