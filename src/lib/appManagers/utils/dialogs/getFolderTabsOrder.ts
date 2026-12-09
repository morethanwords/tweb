import {FOLDER_ID_ARCHIVE} from '@appManagers/constants';
import type {MyDialogFilter} from '@lib/storages/filters';

/** The folders by their place, the Archive's included (sorted in place) */
export function sortFoldersByPlace<T extends Pick<MyDialogFilter, 'localId'>>(filters: T[]) {
  return filters.sort((a, b) => a.localId - b.localId);
}

/** The folders whose tabs are over the chat list, in the tabs' order: every one but the Archive, by its place */
export default function getFolderTabsOrder<T extends Pick<MyDialogFilter, 'id' | 'localId'>>(filters: T[]) {
  return sortFoldersByPlace(filters.filter((filter) => filter.id !== FOLDER_ID_ARCHIVE));
}
