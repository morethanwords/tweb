import type {Dialog} from '@layer';
import {FOLDER_ID_ARCHIVE} from '@appManagers/constants';

/** Whether a chat is in the archive. */
export default function isArchivedDialog(dialog: Pick<Dialog.dialog, 'folder_id'>) {
  return dialog?.folder_id === FOLDER_ID_ARCHIVE;
}
