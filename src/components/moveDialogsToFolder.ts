import {FOLDER_ID_ALL, FOLDER_ID_ARCHIVE, REAL_FOLDER_ID} from '@appManagers/constants';
import {hideToast, makeUndoToastContent, toast} from '@components/toast';
import toastError from '@components/toastError';
import {getManagersSession, isSessionLeaving} from '@lib/accounts/getCurrentAccount';
import {i18n} from '@lib/langPack';
import {getOverlayRoot} from '@helpers/appWindow';
import type {AppManagers} from '@lib/managers';

/**
 * Archives chats, with an Undo as on Android, or takes them out of the archive. `managers` are an account session's own,
 * for Undo goes to the account the chats were archived on.
 */
export default async function moveDialogsToFolder(peerIds: PeerId[], folderId: REAL_FOLDER_ID, managers: AppManagers) {
  const {appMessagesManager} = managers;
  try {
    await appMessagesManager.editPeerFolders(peerIds, folderId);
  } catch(err) {
    toastError(err as ApiError, 'archiving error', managers);
    return;
  }

  if(folderId !== FOLDER_ID_ARCHIVE || isSessionLeaving(getManagersSession(managers))) {
    return;
  }

  const undo = async() => {
    hideToast();
    try {
      await appMessagesManager.editPeerFolders(peerIds, FOLDER_ID_ALL);
    } catch(err) {
      toastError(err as ApiError, 'undo archiving error', managers);
    }
  };

  toast(
    makeUndoToastContent(i18n(peerIds.length > 1 ? 'ChatsArchived' : 'ChatArchived'), undo),
    undefined,
    5000,
    // chats are archived one after another: the next one's menu must not take a press to put the toast away first
    getOverlayRoot()
  );
}
