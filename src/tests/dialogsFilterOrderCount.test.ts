import {FOLDER_ID_ALL, FOLDER_ID_ARCHIVE} from '@appManagers/constants';
import EventListenerBase from '@helpers/eventListenerBase';
import {createAllChatsStorage, DIALOG_DATE} from '@/tests/helpers/dialogsStorage';
import startManager from '@/tests/helpers/startManager';

describe('a reorder of the folders', () => {
  test('keeps the server count of All chats and the archive', () => {
    const rootScope = new EventListenerBase<any>();
    const chats = createAllChatsStorage();
    const {storage} = chats;
    startManager(storage, {rootScope});

    chats.save(100, 1, DIALOG_DATE + 100);
    chats.save(200, 1, DIALOG_DATE + 200);
    const counts = {[FOLDER_ID_ALL]: 120, [FOLDER_ID_ARCHIVE]: 7};
    for(const folderId in counts) storage.getFolder(+folderId).count = counts[folderId];
    storage.getFolder(2).count = 3;

    rootScope.dispatchEvent('filter_order');

    expect(chats.order(FOLDER_ID_ALL)).toEqual([200, 100]);
    for(const folderId in counts) {
      expect(storage.getFolder(+folderId).count, `the count of the folder ${folderId}`).toBe(counts[folderId]);
    }
    expect(storage.getFolder(2).count).toBeNull();
  });
});
