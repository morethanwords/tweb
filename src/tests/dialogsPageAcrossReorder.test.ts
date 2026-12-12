import {FOLDER_ID_ALL} from '@appManagers/constants';
import makeDialogFilter from '@/tests/helpers/dialogFilter';
import {createListeningAllChatsStorage, DIALOG_DATE as DATE} from '@/tests/helpers/dialogsStorage';

describe('a page of the chat list asked for across a change of the folders', () => {
  const setup = createListeningAllChatsStorage;

  test('has the chats the page brought, and ends where the list does', async() => {
    const {storage, save, listeners} = await setup();
    save(100, 1, DATE);
    save(200, 1, DATE + 1);

    (storage as any).appMessagesManager.getTopMessages = async() => {
      listeners.get('filter_order')([FOLDER_ID_ALL]);
      save(300, 1, DATE + 2);
      save(400, 1, DATE - 1);
      return {isEnd: true, count: 4};
    };

    const page = await storage.getDialogs({filterId: FOLDER_ID_ALL, limit: 20});

    expect(page.dialogs.map((dialog) => +dialog.peerId)).toEqual([300, 200, 100, 400]);
    expect(page.isEnd).toBe(true);
  });

  test('comes, with nothing, for a chat folder removed while it was on its way', async() => {
    const {storage, listeners} = await setup();
    const folder = makeDialogFilter(2, 4);
    const folders: Record<number, typeof folder> = {[FOLDER_ID_ALL]: makeDialogFilter(FOLDER_ID_ALL, FOLDER_ID_ALL), 2: folder};
    Object.assign((storage as any).filtersStorage, {
      getFilters: () => folders,
      getFilter: (filterId: number) => folders[filterId],
      reloadMissingPeerIds: (): undefined => undefined
    });
    (storage as any).appUsersManager.fillContacts = () => ({cached: true});

    (storage as any).appMessagesManager.getTopMessages = async() => {
      listeners.get('filter_delete')(folder);
      delete folders[2];
      return {isEnd: true, count: 0};
    };

    await expect(storage.getDialogs({filterId: 2, limit: 20})).resolves.toMatchObject({dialogs: []});
  });
});
