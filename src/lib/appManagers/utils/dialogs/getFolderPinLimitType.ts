import {FOLDER_ID_ARCHIVE} from '@appManagers/constants';

export default function getFolderPinLimitType(folderId: number): 'folderPin' | 'pin' {
  return folderId === FOLDER_ID_ARCHIVE ? 'folderPin' : 'pin';
}
