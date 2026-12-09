import isFolderListKnown from '@appManagers/utils/dialogs/isFolderListKnown';
import {FOLDER_ID_ALL} from '@appManagers/constants';
import makeDialogFilter from '@/tests/helpers/dialogFilter';
import makeFiltersStorage from '@/tests/helpers/filtersStorage';

// * the chat list's start shows the first folder's list at once only while the kept folders are the server's word
// * (`isFolderListKnown`): once they are dropped (an update gap clears them), All alone is no such word - a folder that
// * comes before it is missing until the server's folders come again
describe('whether the folder list is known, when the folders are dropped', () => {
  const lastFiltersArr = (storage: any) => {
    const calls = storage.appStateManager.pushToState.mock.calls.filter(([key]: [string]) => key === 'filtersArr');
    return calls[calls.length - 1]?.[1];
  };

  test('is not, and is again once the server sends them', async() => {
    const storage = makeFiltersStorage();
    storage.apiManager = {
      invokeApiSingle: vi.fn(() => Promise.resolve({
        _: 'messages.dialogFilters',
        pFlags: {},
        filters: [makeDialogFilter(2, undefined), {_: 'dialogFilterDefault'}]
      }))
    };

    await storage.getDialogFilters(true);
    expect(isFolderListKnown(lastFiltersArr(storage))).toBe(true);

    storage.clearFilters();
    expect(storage.getFilter(2)).toBeUndefined();
    expect(isFolderListKnown(lastFiltersArr(storage)), 'kept as not known').toBe(false);
    expect(storage.localFilters[FOLDER_ID_ALL].serverListKnown).toBeFalsy();

    await storage.getDialogFilters();
    expect(storage.apiManager.invokeApiSingle).toHaveBeenCalledTimes(2);
    expect(isFolderListKnown(lastFiltersArr(storage))).toBe(true);
  });
});
