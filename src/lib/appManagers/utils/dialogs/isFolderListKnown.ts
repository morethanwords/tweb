import {FOLDER_ID_ALL} from '@appManagers/constants';
import type {DialogFilter} from '@layer';
import type {MyDialogFilter} from '@lib/storages/filters';

/**
 * Whether the folders kept are the server's list, not only what a start puts in by itself (All and the archive): marked
 * on All's folder (`filtersStorage.markServerListKnown`), so that the mark goes with the list it is about
 */
export default function isFolderListKnown(filters: MyDialogFilter[]) {
  const allChats = filters.find((filter) => filter.id === FOLDER_ID_ALL) as DialogFilter.dialogFilter;
  return !!allChats?.serverListKnown;
}
