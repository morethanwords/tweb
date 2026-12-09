import {batch, createMemo, createRoot, onCleanup} from 'solid-js';
import namedPromises from '@helpers/namedPromises';
import reorderIndexes from '@helpers/array/reorderIndexes';
import pickKeys from '@helpers/object/pickKeys';
import safeAssign from '@helpers/object/safeAssign';
import {default as appDialogsManager} from '@lib/appDialogsManager';
import {DialogElement} from '@components/dialogElement';
import {ReadingManagers} from '@lib/managers';
import getDialogIndex from '@appManagers/utils/dialogs/getDialogIndex';
import getDialogIndexKey from '@appManagers/utils/dialogs/getDialogIndexKey';
import {logger} from '@lib/logger';
import {createDeferredSortedVirtualList, DeferredSortedVirtualListItem} from '@components/deferredSortedVirtualList';
import {LoadingDialogSkeletonSize} from '@components/loadingDialogSkeleton';
import Scrollable from '@components/scrollable';
import {attachCommunityChildBadge} from '@components/communities/communityDialog';
import rootScope from '@lib/rootScope';
import useElementSize from '@hooks/useElementSize';
import {DIALOG_WITH_FOLDER_TAGS_HEIGHT, DialogFolderTagsContext} from '@components/folderTags/dialogFolderTags';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import type {AnyDialog} from '@lib/storages/dialogs';
import type {PossibleDialog} from '@components/autonomousDialogList/base';
import {isDialog} from '@appManagers/utils/dialogs/isDialog';

/** The timer an avatar of the main list shows: the dialog's auto-delete period, nothing when it is off */
export function getDialogAutoDeletePeriod(dialog: PossibleDialog) {
  return isDialog(dialog) ? dialog.ttl_period || undefined : undefined;
}

export default class SortedDialogList {
  private appDialogsManager: typeof appDialogsManager;
  public managers: ReadingManagers;
  public log: ReturnType<typeof logger>;
  public list: HTMLElement;
  public indexKey: ReturnType<typeof getDialogIndexKey>;
  public onListLengthChange: () => void;
  public virtualFilterId: PeerId;
  public monoforumParentPeerId: PeerId;
  /** how tall a row is, but for one with folder tags */
  public itemSize: LoadingDialogSkeletonSize;

  /**
   * Whether this is the chat list of a folder (any folder - All, a custom one, the archive), as
   * opposed to the topics of a forum, the threads of a monoforum or the saved dialogs. Not
   * `indexKey === 'index_0'`: that is All alone, and a row of any other folder never got the
   * unread badge on its avatar when the list narrowed under a forum
   */
  public get isMainList() {
    return !this.virtualFilterId && !this.monoforumParentPeerId;
  }

  private virtualList: ReturnType<typeof createDeferredSortedVirtualList<SortedDialogListItem>>;
  /** what the rows get for their folder tags, in a folder's chat list */
  private folderTags: DialogFolderTagsContext;
  private disposeFolderTags: () => void;
  private totalCount = 0;
  private totalCountOffset = 0;

  /**
   * The custom emoji from the last message gets destroyed completely when removing the dialog
   * element from the DOM, with no easy way of re-initializing them, so we need to forcefully
   * re-initialize the last message
   */
  private unmountedDialogElements = new WeakMap<DialogElement, boolean>;

  constructor(options: {
    appDialogsManager: SortedDialogList['appDialogsManager'],
    managers: SortedDialogList['managers'],
    log?: SortedDialogList['log'],
    indexKey: SortedDialogList['indexKey'],
    onListLengthChange?: SortedDialogList['onListLengthChange'],
    virtualFilterId?: SortedDialogList['virtualFilterId'],
    monoforumParentPeerId?: SortedDialogList['monoforumParentPeerId'],

    scrollable: Scrollable,
    requestItemForIdx: (idx: number, itemsLength: number) => void,
    onListShrinked: () => void,
    itemSize: LoadingDialogSkeletonSize,
    noAvatar?: boolean // For the loading skeleton placeholder,
    extraPaddingBottom?: number,
    // the folder whose chat list this is: its rows wear the tags of the other folders
    folderTagsFilterId?: number
  }) {
    safeAssign(this, pickKeys(options, [
      'appDialogsManager',
      'managers',
      'log',
      'indexKey',
      'virtualFilterId',
      'monoforumParentPeerId',
      'onListLengthChange',
      'itemSize'
    ]));

    this.virtualList = createDeferredSortedVirtualList({
      scrollable: options.scrollable.container,
      getItemElement: (item, key) => {
        if(item.type === 'custom-pinned-dialog') {
          return item.value.render();
        }

        if(item.type === 'custom-sorted-dialog') {
          return item.value.render();
        }

        const dialogElement = item.value;

        if(this.unmountedDialogElements.get(dialogElement)) {
          const {options} = this.getDialogOptions(key);

          /**
           * Re-initing the dialog is pretty expensive on performance,
           * so we wait a little bit before it, in case the user scrolls
           * like crazy up and down
           */
          const timeout = self.setTimeout(() => {
            this.appDialogsManager.initDialog(dialogElement, options)
            .then(
              () => {
                this.unmountedDialogElements.delete(dialogElement);
              },
              () => {}
            );
          }, 200);

          onCleanup(() => {
            self.clearTimeout(timeout);
          });
        }

        return dialogElement.dom.listEl;
      },
      // * A dropped DialogElement owns a middlewareHelper (getDialogOptions passes controlled: true),
      // * and everything wrapped under it - the emoji status renderer, its lottie/video players, the
      // * subtitle's custom emoji - is released only by that helper's destroy. The list used to drop
      // * elements without it (removeItem, checkShrink's trimmed tail, clear, dispose), so every
      // * trimmed row leaked its renderer, and the compositor worker kept its OffscreenCanvas forever.
      // * Only 'dialog' items are ours to destroy: the custom ones are the caller's own objects,
      // * handed in as the key, and may be re-added later.
      onItemDiscard: (item) => this.discardItem(item),
      // * a row comes into the list in the state the selection has it in: one built while rows are
      // * being selected (loaded as the list is scrolled) never had a checkbox, and one remounted
      // * may still carry the one it had when it went out of view, from a mode that has since ended
      onItemMount: (item, element) => {
        if(item.type === 'dialog') {
          this.appDialogsManager.getSelectionForRow(element)?.applyToElement(element, false);
        }
      },
      onItemUnmount: (item) => {
        if(item.type === 'dialog') {
          this.unmountedDialogElements.set(item.value, true);
          // the nodes survive the unmount but their custom emoji do not, so the
          // re-init below must rebuild the subtitle rather than recognize it as
          // already rendered
          delete item.value.dom.lastMessageRenderKey;
        }
      },
      onListShrinked: options.onListShrinked,
      requestItemForIdx: options.requestItemForIdx,
      sortWith: (a, b) => b - a,
      itemSize: options.itemSize,
      // * a row with folder tags is a line taller
      getItemHeight: options.folderTagsFilterId !== undefined ? (item) => {
        return item.type === 'dialog' && item.value.folderTags?.hasTags() ?
          DIALOG_WITH_FOLDER_TAGS_HEIGHT :
          options.itemSize;
      } : undefined,
      noAvatar: options.noAvatar,
      onListLengthChange: options.onListLengthChange,
      extraPaddingBottom: options.extraPaddingBottom
    });

    this.list = this.virtualList.list;

    this.list.classList.add('chatlist', 'virtual-chatlist');

    if(options.folderTagsFilterId !== undefined) {
      createRoot((dispose) => {
        this.disposeFolderTags = dispose;
        // * every row is as wide as the list's content, so the one observer serves them all
        const listSize = useElementSize(() => this.list);
        const rowWidth = createMemo(() => {
          const width = listSize.width;
          if(!width) {
            return 0;
          }

          const style = getComputedStyle(this.list);
          return width - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
        });

        this.folderTags = {
          filterId: options.folderTagsFilterId,
          width: rowWidth
        };
      });
    }
  }


  /**
   * @param dialog the key's dialog as the page that brought it has it - its index is read off it then, as the
   * worker would read it off the same dialog, instead of being asked for
   */
  public async getIndexForKey(key: any, dialog?: PossibleDialog) {
    const managers = bindManagersToSession(this.managers);
    if(key instanceof CustomPinnedDialog) return 0;
    if(key instanceof CustomSortedDialog) {
      return key.getIndex({
        managers,
        indexKey: this.indexKey
      });
    }
    if(key === this.monoforumParentPeerId) return 0;
    if(key === this.virtualFilterId && key !== rootScope.myId) return 0;

    if(dialog) {
      return getDialogIndex(dialog, this.indexKey);
    }

    if(this.monoforumParentPeerId) {
      const dialog = await managers.monoforumDialogsStorage.getDialogByParent(this.monoforumParentPeerId, key);
      return getDialogIndex(dialog);
    }

    return managers.dialogsStorage.getDialogIndex(
      this.virtualFilterId ?? key,
      this.indexKey,
      this.virtualFilterId ? key : undefined
    )
  }

  /**
   * @param dialog the key's dialog, when a page of dialogs brings it: the row is built from it without asking the
   * worker for it again
   */
  public async createItemForKey(key: any, dialog?: PossibleDialog) {
    // * a monoforum's row is read off the worker's own copy of its dialog, not the page's
    if(this.monoforumParentPeerId) {
      dialog = undefined;
    }

    const {index, value} = await namedPromises({
      index: this.getIndexForKey(key, dialog),
      value: this.createElementForKey(key, dialog)
    });

    return {id: key, index, value};
  }

  private getDialogOptions(key: any) {
    const loadPromises: Promise<any>[] = [];

    const options: Parameters<typeof appDialogsManager['addListDialog']>[0] = {
      peerId: this.virtualFilterId ?? key,
      loadPromises,
      isBatch: true,
      threadId: (this.virtualFilterId && key !== this.virtualFilterId) || rootScope.myId === this.virtualFilterId ? key : undefined,
      isMainList: this.isMainList,
      controlled: true,
      monoforumParentPeerId: key !== this.monoforumParentPeerId ? this.monoforumParentPeerId : undefined,
      asAllChats: this.getAsAllChats(key),
      meAsSaved: !this.monoforumParentPeerId,
      wrapOptions: undefined,
      folderTags: this.folderTags
    };

    return {options, loadPromises};
  }

  private getAsAllChats(key: any) {
    if(
      key instanceof CustomPinnedDialog ||
      key instanceof CustomSortedDialog
    ) return;
    if(this.virtualFilterId === rootScope.myId) return;
    return key === this.monoforumParentPeerId ? 'monoforum' : key === this.virtualFilterId ? 'topics' : undefined;
  }

  public async createElementForKey(key: any, dialog?: PossibleDialog): Promise<SortedDialogListItem> {
    if(key instanceof CustomPinnedDialog) return {
      type: 'custom-pinned-dialog',
      value: key
    };

    if(key instanceof CustomSortedDialog) return {
      type: 'custom-sorted-dialog',
      value: key
    };

    const {options, loadPromises} = this.getDialogOptions(key);

    const autoDeletePeriod = await this.loadDialogAutoDeletePeriod(key, dialog);
    options.autoDeletePeriod = autoDeletePeriod;
    if(dialog) {
      options.dialog = dialog as AnyDialog;
    }

    const dialogElement = this.appDialogsManager.addListDialog(options);
    if(this.isMainList) {
      attachCommunityChildBadge(dialogElement, key);
    }

    await Promise.all(loadPromises);

    return {
      type: 'dialog',
      value: dialogElement
    };
  }

  private async loadDialogAutoDeletePeriod(key: any, dialog?: PossibleDialog) {
    if(
      key instanceof CustomPinnedDialog ||
      key instanceof CustomSortedDialog ||
      !this.isMainList
    ) return;

    dialog ??= await this.managers.dialogsStorage.getDialogOnly(key);
    if(!dialog) return;

    return getDialogAutoDeletePeriod(dialog);
  }

  public addDeferredItems(items: DeferredSortedVirtualListItem<SortedDialogListItem>[], totalCount: number) {
    batch(() => {
      this.totalCount = totalCount;
      this.virtualList.setWasAtLeastOnceFetched(true);
      this.virtualList.addItems(items);
      this.updateTotalCount();
    });
  }

  public async add(key: any, canFinish: () => boolean = () => true) {
    const item = await this.createItemForKey(key);
    if(!canFinish()) {
      this.discardItem(item.value);
      return;
    }

    this.virtualList.addItems([item]);
    // this.virtualList.setTotalCount(prev => prev + 1);
  }

  /**
   * Lets go of rows built for the list that never went into it - a page, or a row, whose load was called off (the list
   * cleared or shrunk meanwhile): like a row the list discards, each has its DialogElement destroyed, or it keeps what
   * it rendered (emoji status, its players, custom emoji) for good
   */
  public discardItems(items: DeferredSortedVirtualListItem<SortedDialogListItem>[]) {
    items.forEach((item) => this.discardItem(item.value));
  }

  private discardItem(item: SortedDialogListItem) {
    if(item.type === 'dialog') {
      this.unmountedDialogElements.delete(item.value);
      item.value.destroy();
    }
  }

  public async addPinned(key: any) {
    const item = await this.createItemForKey(key);
    this.virtualList.addPinnedItems([item]);
  }

  public async ensurePinned(key: any) {
    const item = await this.createItemForKey(key);
    this.virtualList.ensurePinnedItems([item]);
  }

  public removePinned(key: any) {
    this.virtualList.removePinnedItem(key);
  }

  public blockAnimation() {
    return this.virtualList.blockAnimation();
  }

  public delete(key: any, adjustTotalCount = true) {
    batch(() => {
      // * Pinned entries live in their own collection, but every read API merges both - has(),
      // * getDialogElement() and getAllDialogElementsMap() all see them - so callers routinely
      // * discover a pinned key and delete it through here (validateListForFilter walks the merged
      // * map; updateDialog gates on has()). Removing only from the unpinned side left the row on
      // * screen, took the total count down for a row that never went away, and never reached
      // * onItemDiscard, so the DialogElement kept its middlewareHelper - and everything under it -
      // * until the tab was closed. Both sides, so delete means delete.
      const removedPinned = this.virtualList.removePinnedItem(key);
      const removedItem = this.virtualList.removeItem(key);
      if((removedPinned || removedItem) && adjustTotalCount) {
        this.adjustTotalCount(-1);
      }
    });
  }

  public adjustTotalCount(delta: number) {
    this.totalCount = Math.max(0, this.totalCount + delta);
    this.updateTotalCount();
  }

  public setTotalCountOffset(offset: number, totalCountDelta = 0) {
    this.totalCount = Math.max(0, this.totalCount + totalCountDelta);
    this.totalCountOffset = offset;
    this.updateTotalCount();
  }

  private updateTotalCount() {
    this.virtualList.setTotalCount(
      Math.max(0, this.totalCount + this.totalCountOffset)
    );
  }

  public has(key: any) {
    return this.virtualList.has(key);
  }

  public getDialogElement(key: any) {
    const item = this.virtualList.get(key);
    if(item?.type === 'dialog') return item.value;
  }

  public getAllDialogElementsMap() {
    const map = this.virtualList.getAll();

    const filteredEntries = Array.from(map.entries())
    .map(([key, value]) => value?.type === 'dialog' ? [key, value.value] as [any, DialogElement] : null)
    .filter(Boolean);

    return new Map(filteredEntries);
  }

  public getSortedItems() {
    return this.virtualList.sortedItems();
  }

  /**
   * Reorders rows the list already holds by handing them each other's indexes, without asking the
   * managers for fresh ones - so a reorder the user just performed by hand is on screen in the same
   * task, before any round trip. The managers regenerate the very same order right after (see
   * `appMessagesManager.reorderPinnedDialogs`), so this is the optimistic half of one reorder, not
   * a second source of truth.
   *
   * @param keys the keys to reorder, in the order they have to end up in
   * @returns whether every key was in the list, i.e. whether the new order was applied
   */
  public reorderItems(keys: any[]) {
    // the list puts the greatest index first, so the indexes come back top to bottom
    const indexes = reorderIndexes(this.getSortedItems(), keys, true);
    if(!indexes) {
      return false;
    }

    batch(() => {
      keys.forEach((key, idx) => this.virtualList.updateItem(key, indexes[idx]));
    });

    return true;
  }

  /**
   * @param dialog the key's dialog as a page brought it: its place is read off it (getIndexForKey)
   */
  public async update(key: any, canFinish: () => boolean = () => true, dialog?: PossibleDialog) {
    const index = await this.getIndexForKey(key, dialog);
    if(!canFinish()) {
      return;
    }

    this.virtualList.updateItem(key, index);
  }

  public itemsLength() {
    return this.virtualList.itemsLength();
  }

  public clear() {
    this.totalCount = 0;
    this.totalCountOffset = 0;
    this.virtualList?.clear();
  }

  public destroy() {
    this.virtualList?.dispose();
    this.disposeFolderTags?.();
  }
}

interface CustomPinnedDialogCtorArgs {
  render: () => HTMLElement;
};

export class CustomPinnedDialog {
  render: () => HTMLElement;

  constructor({render}: CustomPinnedDialogCtorArgs) {
    this.render = render;
  }
}

interface CustomSortedDialogCtorArgs {
  render: () => HTMLElement;
  destroy?: () => void;
  getIndex: (context: {
    managers: ReadingManagers,
    indexKey: ReturnType<typeof getDialogIndexKey>
  }) => MaybePromise<number>;
};

// Unlike CustomPinnedDialog, this row takes part in the regular sorting, so it
// has to keep the same element across virtual-list remounts.
export class CustomSortedDialog {
  private element?: HTMLElement;
  private destroyCallback?: () => void;
  private renderCallback: () => HTMLElement;
  getIndex: CustomSortedDialogCtorArgs['getIndex'];

  constructor({render, destroy, getIndex}: CustomSortedDialogCtorArgs) {
    this.renderCallback = render;
    this.destroyCallback = destroy;
    this.getIndex = getIndex;
  }

  public render = () => {
    return this.element ||= this.renderCallback();
  };

  public getElement() {
    return this.element;
  }

  public destroy() {
    this.destroyCallback?.();
    this.destroyCallback = undefined;
    this.element = undefined;
  }
}

export type SortedDialogListItem = {
  type: 'custom-pinned-dialog',
  value: CustomPinnedDialog;
} | {
  type: 'custom-sorted-dialog',
  value: CustomSortedDialog;
} | {
  type: 'dialog',
  value: DialogElement;
}
