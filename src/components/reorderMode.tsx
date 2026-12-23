import {Accessor, createEffect, createSignal, JSX, on, onCleanup, untrack} from 'solid-js';
import moveArrayItem from '@helpers/array/moveArrayItem';
import {Portal} from 'solid-js/web';
import Sortable, {PRESSABLE_DRAG_THRESHOLD, SortableAxis} from '@helpers/dom/sortable';
import getSortableRun from '@helpers/dom/sortableRun';
import findUpAsChild from '@helpers/dom/findUpAsChild';
import getInlineArrowKeys from '@helpers/dom/getInlineArrowKeys';
import reorderByKey from '@helpers/dom/reorderByKey';
import {isElementRTL} from '@helpers/dom/isDocumentRTL';
import createMiddleware from '@helpers/solid/createMiddleware';
import {I18nTsx} from '@helpers/solid/i18n';
import appNavigationController, {NavigationItem} from '@components/appNavigationController';
import ButtonTsx from '@components/buttonTsx';
import Tabs from '@components/tabs';
import {IS_MOBILE_SAFARI} from '@environment/userAgent';
import type {ScrollableBase} from '@components/scrollable';
import I18n, {LangPackKey} from '@lib/langPack';
import Modes from '@config/modes';

export const REORDERABLE_CLASS_NAME = 'is-reorderable';

export type ReorderMode = {
  active: Accessor<boolean>,
  start: () => void,
  stop: () => void
};

export function createReorderMode(options?: {onStart?: () => void}): ReorderMode {
  const [active, setActive] = createSignal(false);
  let navigationItem: NavigationItem;

  const stop = () => {
    if(navigationItem) {
      appNavigationController.removeItem(navigationItem);
      navigationItem = undefined;
    }

    setActive(false);
  };

  onCleanup(stop);

  return {
    active,
    start: () => {
      if(active()) {
        return;
      }

      options?.onStart?.();
      setActive(true);
      if(!IS_MOBILE_SAFARI) {
        appNavigationController.pushItem(navigationItem = {
          type: 'multiselect',
          onPop: () => {
            navigationItem = undefined;
            setActive(false);
          }
        });
      }
    },
    stop
  };
}

export function moveInRun(items: HTMLElement[], from: number, to: number, key: 'mid' | 'value') {
  const ids = items.map((item) => +item.dataset[key]);
  moveArrayItem(ids, from, to);
  return ids;
}

export function attachReorder({list, axis, scrollable, active, key, onMove}: {
  list: HTMLElement,
  axis: SortableAxis,
  scrollable: Pick<ScrollableBase, 'container'>,
  active: Accessor<boolean>,
  key: 'mid' | 'value',
  onMove: (ids: number[]) => void
}) {
  const sortable = new Sortable({
    list,
    axis,
    scrollable,
    middleware: createMiddleware().get(),
    threshold: PRESSABLE_DRAG_THRESHOLD,
    moveInDom: false,
    sortableClassName: REORDERABLE_CLASS_NAME,
    enabled: active,
    onSort: (prevIdx, newIdx, {items, from, to}) => onMove(moveInRun(items, from, to, key))
  });

  createEffect(on(active, (active) => {
    if(!active) {
      sortable.cancel();
      returnFocus();
    }
  }, {defer: true}));

  const returnFocus = () => {
    if(!Modes.a11y) {
      return;
    }

    const focused = list.ownerDocument.activeElement;
    if(focused && focused !== list.ownerDocument.body && !focused.closest(`.${REORDER_BAR_CLASS_NAME}`)) {
      return;
    }

    list.querySelector<HTMLElement>('[aria-selected="true"]')?.focus();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if(!active()) {
      return;
    }

    const {next, previous} = getInlineArrowKeys(isElementRTL(list));
    reorderByKey(e, {
      previous: [previous],
      next: [next],
      getRun: (target) => {
        const item = findUpAsChild(target, list);
        return item?.classList.contains(REORDERABLE_CLASS_NAME) ?
          {item, items: getSortableRun(item, REORDERABLE_CLASS_NAME)} :
          undefined;
      },
      move: (items, from, to) => onMove(moveInRun(items, from, to, key))
    });
  };

  list.addEventListener('keydown', onKeyDown);
  onCleanup(() => list.removeEventListener('keydown', onKeyDown));
}

const REORDER_BAR_CLASS_NAME = 'search-super-reorder-bar';

export function ReorderBarContent(props: {
  titleKey: LangPackKey,
  onDone: () => void
}) {
  return (
    <div class={`search-super-selection-container ${REORDER_BAR_CLASS_NAME}`}>
      <div class="search-super-selection-count search-super-reorder-title">
        <I18nTsx key={props.titleKey} />
      </div>
      <ButtonTsx
        icon="check"
        class="btn-icon primary"
        aria-label={I18n.format('Done', true)}
        onClick={() => props.onDone()}
      />
    </div>
  );
}

const shownPlates: WeakMap<HTMLElement, Set<() => void>> = new WeakMap();

function setPlateShown(mount: HTMLElement, giveWay: () => void, shown: boolean) {
  let plates = shownPlates.get(mount);
  if(!plates) {
    shownPlates.set(mount, plates = new Set());
  }

  if(shown) {
    [...plates].forEach((other) => untrack(other));
    plates.add(giveWay);
  } else {
    plates.delete(giveWay);
  }

  const selecting = plates.size > 0;
  mount.classList.toggle('is-selecting', selecting);
  mount.classList.toggle('forwards', selecting);
  mount.classList.toggle('backwards', !selecting);
}

export function SelectionPlate(props: {
  shown: Accessor<boolean>,
  mount?: HTMLElement,
  giveWay?: () => void,
  children: JSX.Element
}) {
  if(props.mount) {
    const mount = props.mount;
    const giveWay = () => props.giveWay?.();
    let wasShown = false;
    createEffect(() => {
      const shown = props.shown();
      if(shown !== wasShown) {
        setPlateShown(mount, giveWay, wasShown = shown);
      }
    });
    onCleanup(() => {
      if(wasShown) {
        setPlateShown(mount, giveWay, wasShown = false);
      }
    });

    return (
      <Portal mount={mount}>
        <div classList={{'search-super-selection-idle': !props.shown()}}>{props.children}</div>
      </Portal>
    );
  }

  return (
    <Tabs.MenuShell
      class="search-super-tabs-scrollable sticky is-single search-super-selection-plate"
      classList={{'is-selecting': props.shown(), 'forwards': props.shown(), 'backwards': !props.shown()}}
    >
      {props.children}
    </Tabs.MenuShell>
  );
}
