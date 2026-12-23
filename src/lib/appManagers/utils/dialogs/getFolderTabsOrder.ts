import {FOLDER_ID_ARCHIVE} from '@appManagers/constants';
import type {MyDialogFilter} from '@lib/storages/filters';

export function sortFoldersByPlace<T extends Pick<MyDialogFilter, 'localId'>>(filters: T[]) {
  return filters.sort((a, b) => a.localId - b.localId);
}

export default function getFolderTabsOrder<T extends Pick<MyDialogFilter, 'id' | 'localId'>>(filters: T[]) {
  return sortFoldersByPlace(filters.filter((filter) => filter.id !== FOLDER_ID_ARCHIVE));
}
