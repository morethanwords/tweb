import {FOLDER_ID_ALL, FOLDER_ID_ARCHIVE} from '@appManagers/constants';
import EventListenerBase from '@helpers/eventListenerBase';
import {createAllChatsStorage, DIALOG_DATE} from '@/tests/helpers/dialogsStorage';
import startManager from '@/tests/helpers/startManager';

// * a reorder of the folders rebuilds the lists of the folders, but All chats and the archive hold the server's count
// * of their chats, which no list of the cached ones can give back
describe('a reorder of the folders', () => {
  test('keeps the server count of All chats and the archive', () => {
    const rootScope = new EventListenerBase<any>();
    const chats = createAllChatsStorage();
    const {storage} = chats;
    startManager(storage, {rootScope});

    // * a page of All chats, the chats of which are not all of them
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
    // * a custom folder's one is not the server's
    expect(storage.getFolder(2).count).toBeNull();
  });
});
