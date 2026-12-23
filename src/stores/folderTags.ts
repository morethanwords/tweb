import {createMemo, createRoot, createSignal} from 'solid-js';
import type {MyDialogFilter} from '@lib/storages/filters';
import type {AnyDialog} from '@lib/storages/dialogs';
import {REAL_FOLDERS} from '@appManagers/constants';
import getDialogIndexKey from '@appManagers/utils/dialogs/getDialogIndexKey';
import getDialogIndex from '@appManagers/utils/dialogs/getDialogIndex';
import {sortFoldersByPlace} from '@appManagers/utils/dialogs/getFolderTabsOrder';
import {DialogColors} from '@appManagers/utils/peers/dialogColors';
import {appState} from '@stores/appState';
import usePremium from '@stores/premium';
import {useIsSidebarCollapsed} from '@stores/foldersSidebar';
import {useMediaSizes} from '@helpers/mediaSizes';

export const FOLDER_TAG_COLORS_COUNT = DialogColors.length;

export function getFolderTagColor(filter: MyDialogFilter) {
  const color = filter?.color;
  // * a colour past the palette wraps around, as on Android and Desktop - a new folder made on
  // * Android picks one of eight at random
  return color === undefined || color < 0 ? undefined : color % FOLDER_TAG_COLORS_COUNT;
}

export function getDialogFolderTags(
  dialog: AnyDialog,
  filters: MyDialogFilter[],
  excludeFilterId?: number
) {
  if(!dialog) {
    return [];
  }

  return filters.filter((filter) => {
    return filter.id !== excludeFilterId &&
      getDialogIndex(dialog, getDialogIndexKey(filter.localId)) !== undefined;
  });
}

const store = createRoot(() => {
  const premium = usePremium();
  const [isSidebarCollapsed] = useIsSidebarCollapsed();
  const mediaSizes = useMediaSizes();
  const [forumOpen, setForumOpen] = createSignal(false);

  const chatListNarrow = createMemo(() => {
    return forumOpen() || (isSidebarCollapsed() && !mediaSizes.isLessThanFloatingLeftSidebar);
  });

  const shown = createMemo(() => !!appState.filtersTagsEnabled && premium());

  // * the state's copy of the folders is the one the dialogs' indexes are made for: its local ids
  // * are renumbered on a reorder, the folder tabs keep theirs
  const filters = createMemo(() => {
    return sortFoldersByPlace((appState.filtersArr || [])
    .filter((filter) => !REAL_FOLDERS.has(filter.id) && getFolderTagColor(filter) !== undefined));
  });

  return {shown, filters, chatListNarrow, setForumOpen};
});

export function useFolderTagsShown() {
  return store.shown;
}

export function useFolderTagFilters() {
  return store.filters;
}

export function useChatListNarrow() {
  return store.chatListNarrow;
}

export function setChatListForumOpen(open: boolean) {
  store.setForumOpen(open);
}
