import {AppMessagesManager} from '@appManagers/appMessagesManager';
import {FOLDER_ID_ALL} from '@appManagers/constants';
import {createDialogsStorage, makeDialog} from '@/tests/helpers/dialogsStorage';

/**
 * A chat that is gone from the dialogs (left, deleted) while it is still in a selection is not pinned, and is not
 * pinned by a bulk pin: the rest of the selection goes on.
 */

const storageWithChats = (...userIds: number[]) => {
  const storage = createDialogsStorage({filtersStorage: {getFilter: (): any => undefined}});
  userIds.forEach((userId) => {
    (storage as any).dialogs[userId] = makeDialog(userId);
  });
  return storage;
};

test('a chat that is not among the dialogs is not pinned', () => {
  const storage = storageWithChats(100);

  expect(() => storage.isDialogPinned(999 as PeerId, FOLDER_ID_ALL)).not.toThrow();
  expect(storage.isDialogPinned(999 as PeerId, FOLDER_ID_ALL)).toBe(false);
});

test('a bulk pin of chats of which one is gone pins the others', async() => {
  const storage = storageWithChats(100, 200);
  const setDialogPin = vi.fn(async() => {});
  const manager = Object.assign(Object.create(AppMessagesManager.prototype), {
    dialogsStorage: storage,
    assertPinnedLimit: vi.fn(async() => {}),
    setDialogPin
  });

  await expect(manager.setDialogsPinned({peerIds: [100, 999, 200] as PeerId[], pinned: true, filterId: FOLDER_ID_ALL})).resolves.toBeUndefined();

  expect(setDialogPin.mock.calls.map(([{peerId}]: any[]) => peerId)).toEqual([200, 100]);
});
