import type SortedDialogList from '@components/sortedDialogList';
import moveArrayItem from '@helpers/array/moveArrayItem';
import type {ScrollableBase} from '@components/scrollable';
import Sortable, {DRAG_SLACK, PRESSABLE_DRAG_THRESHOLD} from '@helpers/dom/sortable';
import {Middleware} from '@helpers/middleware';
import {ReadingManagers} from '@lib/managers';
import {logger} from '@lib/logger';
import movePinnedKey, {PinnedKey} from '@appManagers/utils/dialogs/movePinnedKey';

/** A press on a row opens the chat (or toggles it in selection), so a drag starts only after the pointer travels; on touch a long press drags a pinned chat in selection mode. */
export {DRAG_SLACK};

export const PINNED_DIALOG_CLASS_NAME = 'is-pinned';

export const REORDERABLE_LIST_CLASS_NAME = 'is-reorderable';

const log = logger('PINNED-REORDER');

export default function attachPinnedDialogsReorder({list, scrollable, middleware, sortedList, managers, getFilterId, getDialogKey, canReorder, isAllowed}: {
  list: HTMLElement,
  scrollable: ScrollableBase,
  middleware: Middleware,
  sortedList: SortedDialogList,
  managers: ReadingManagers,
  getFilterId: () => number,
  getDialogKey: (element: HTMLElement) => PinnedKey,
  canReorder?: () => boolean,
  // a right to it, which leaves the rows as they look: `canReorder` puts a handle in place of their time and counter
  isAllowed?: () => boolean
}) {
  list.classList.toggle(REORDERABLE_LIST_CLASS_NAME, !!canReorder?.());

  return new Sortable({
    list,
    middleware,
    scrollable,
    threshold: PRESSABLE_DRAG_THRESHOLD,
    moveInDom: false,
    sortableClassName: PINNED_DIALOG_CLASS_NAME,
    enabled: () => isAllowed?.() !== false && canReorder?.() !== false,
    onSort: (prevIdx, newIdx, {items, from, to}) => {
      const filterId = getFilterId();
      const keys = items.map(getDialogKey);
      const reordered = keys.slice();
      moveArrayItem(reordered, from, to);

      // the rows are already where the drag left them: set the model in this task, or a repaint shows them jumping back,
      // and hold back the list's move animation
      const unblock = sortedList.blockAnimation();
      const revert = sortedList.reorderItems(reordered) ? () => sortedList.reorderItems(keys) : undefined;
      queueMicrotask(unblock);

      pinnedOrderAfterDrag({managers, filterId, key: keys[from], reordered, to}).then(
        (order) => managers.appMessagesManager.reorderPinnedDialogs({filterId, order})
        .catch((err) => {
          // * a folder whose pins have changed meanwhile refuses the order before it touches anything: no event puts the rows back
          revert?.();
          log.error('the pinned order was not saved', err);
        }),
        (err) => {
          log.warn('not reordering the pinned dialogs:', err);
          revert?.();
        }
      );
    }
  });
}

/** The drag covers only rendered rows, and a list may hold pins with no row: replay the move by the neighbour it ended next to. */
async function pinnedOrderAfterDrag({managers, filterId, key, reordered, to}: {
  managers: ReadingManagers,
  filterId: number,
  key: PinnedKey,
  reordered: PinnedKey[],
  to: number
}) {
  const order = await managers.dialogsStorage.getPinnedOrderForFilter(filterId);
  const moved = movePinnedKey(
    order,
    key,
    reordered[to - 1],
    reordered[to + 1]
  );
  if(!moved) {
    throw new Error('the pins the drag was about are not pinned any more');
  }

  return moved;
}
