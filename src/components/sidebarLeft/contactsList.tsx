import {Accessor, createComputed, createEffect, createMemo, createRenderEffect, createSignal, on, onCleanup, onMount, Show} from 'solid-js';
import {Portal} from 'solid-js/web';
import {User} from '@layer';
import EmptySearchPlaceholder from '@components/emptySearchPlaceholder';
import apiManagerProxy from '@lib/apiManagerProxy';
import rootScope from '@lib/rootScope';
import {AppManagers} from '@lib/managers';
import sortContacts, {ContactsSortMode} from '@appManagers/utils/users/sortContacts';
import VerticalVirtualList, {createItemsLayout, findItemAtOffset, VerticalVirtualListItemProps, VIRTUAL_LIST_ITEM_CLASS_NAME} from '@components/verticalVirtualList';
import SectionIndex, {SectionIndexLetter} from '@components/sectionIndex';
import {SectionName} from '@components/section';
import type ContactsSelection from '@components/contactsSelection';
import type {DialogsSelectionList} from '@components/dialogsSelectionBase';
import getUserStatusString from '@components/wrappers/getUserStatusString';
import liteMode from '@helpers/liteMode';
import Transitions from '@config/transitions';
import fastSmoothScroll from '@helpers/fastSmoothScroll';
import {cancelAnimationByKey} from '@helpers/animation';
import replaceContent from '@helpers/dom/replaceContent';
import classNames from '@helpers/string/classNames';
import {getMiddleware} from '@helpers/middleware';
import createListenerSetter from '@helpers/solid/createListenerSetter';
import useElementSize from '@hooks/useElementSize';
import {usePeers} from '@stores/peers';
import styles from '@components/sidebarLeft/contactsList.module.scss';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';

const ROW_HEIGHT = 56;
const SECTION_HEIGHT = 40;
const THRESHOLD_PADDING = ROW_HEIGHT * 4;
// Use tdesktop's online-sort throttle so frequent presence updates leave time for the contact rows to settle.
const SORT_BY_ONLINE_THROTTLE = 3000;
const STATUS_REFRESH_INTERVAL = 30e3;
const PADDING_BOTTOM = 8;
const REORDER_TIME = 250;
const REMOVE_TIME = 120;

type ContactsListItem = PeerId | string;

const isSection = (item: ContactsListItem): item is string => typeof(item) === 'string';
const getItemHeight = (item: ContactsListItem) => isSection(item) ? SECTION_HEIGHT : ROW_HEIGHT;

export default function ContactsList(props: {
  managers: AppManagers,
  query: string,
  sortMode: ContactsSortMode,
  scrollable: HTMLElement,
  indexContainer: HTMLElement,
  selection: ContactsSelection,
  ref: (list: DialogsSelectionList) => void
}) {
  const peers = usePeers();
  const listenerSetter = createListenerSetter();
  const middlewareHelper = getMiddleware();
  onCleanup(() => middlewareHelper.destroy());

  const [peerIds, setPeerIds] = createSignal<PeerId[]>([]);
  const [emptySearch, setEmptySearch] = createSignal(false);
  const [sortVersion, setSortVersion] = createSignal(0);
  const resort = () => setSortVersion((version) => version + 1);
  const [statusTick, setStatusTick] = createSignal(0);

  let loadToken = 0;
  const load = (glide?: boolean) => {
    const token = ++loadToken;
    const middleware = middlewareHelper.get();
    props.managers.appUsersManager.getContactsPeerIds(props.query, false, 'none').then((peerIds) => {
      if(token !== loadToken || !middleware()) {
        return;
      }

      if(glide) reorder(() => setPeerIds(peerIds));
      else setPeerIds(peerIds);
      setEmptySearch(!peerIds.length && !!props.query.trim());
    });
  };

  createEffect(on(() => props.query, () => {
    setEmptySearch(false);
    load();
  }));

  const sorted = createMemo(() => {
    sortVersion();
    // Keep user reads untracked here so presence updates can reorder only through the online-sort throttle.
    return sortContacts(peerIds(), props.sortMode, (userId) => apiManagerProxy.getUser(userId));
  });

  const contactsSet = createMemo(() => new Set(peerIds()));

  // * that is a list of its own, and it just appears. The glide is a transform animation, which the
  // * compositor runs: a move animated from here, a frame at a time, stutters with whatever else the
  // * page is busy with, and a list of contacts is busy with avatars. It is made with `animate()`
  // * rather than a transition, since the row that moves furthest has its node moved in the list,
  // * and a node put back into the document has no style of before to transition from.
  let list!: HTMLUListElement;
  let reorderTimeout: number | undefined;
  let moves: {element: HTMLElement, from: number, to: number}[] | undefined;
  type Removal = {element: HTMLElement, remove: () => void};
  let removals: Removal[] | undefined;
  let animations: Animation[] = [];
  let fading: Removal[] = [];

  const endReorder = (cancel?: boolean) => {
    clearTimeout(reorderTimeout);
    reorderTimeout = undefined;
    if(cancel) animations.forEach((animation) => animation.cancel());
    animations = [];
    fading.forEach(({remove}) => remove());
    fading = [];
    list?.classList.remove(styles.reordering);
    list?.querySelectorAll('.' + styles.lifted).forEach((element) => element.classList.remove(styles.lifted));
  };

  const reorder = (update: () => void) => {
    const {scrollable} = props;
    const scrollTop = scrollable.scrollTop;
    moves = [];
    removals = [];
    update();
    const made = moves, removed = removals;
    moves = removals = undefined;

    if(
      (!made.length && !removed.length) ||
      scrollable.scrollTop !== scrollTop ||
      !liteMode.isAvailable('motion')
    ) {
      removed.forEach(({remove}) => remove());
      return;
    }

    endReorder(true);
    list.classList.add(styles.reordering);

    for(const removal of removed) {
      list.prepend(removal.element);
      fading.push(removal);
      animations.push(removal.element.animate([
        {opacity: 1},
        {opacity: 0}
      ], {duration: REMOVE_TIME, easing: Transitions.standard.easing, fill: 'forwards'}));
    }

    for(const {element, from, to} of made) {
      element.classList.toggle(styles.lifted, Math.abs(to - from) > ROW_HEIGHT);
      animations.push(element.animate([
        {transform: `translateY(${from}px)`},
        {transform: `translateY(${to}px)`}
      ], {duration: REORDER_TIME, easing: Transitions.standard.easing}));
    }

    reorderTimeout = window.setTimeout(endReorder, REORDER_TIME);
  };

  createComputed(on([() => props.sortMode, () => props.query], () => endReorder(true), {defer: true}));
  createComputed(on(() => props.query, () => {
    jumpTo(0, false);
    // The virtual list would anchor the new rows to the old viewport before the browser fires scroll.
    if(scrollTop()) props.scrollable.dispatchEvent(new Event('scroll'));
  }, {defer: true}));
  onCleanup(() => endReorder(true));

  const content = createMemo(() => {
    const {peerIds, sections} = sorted();
    if(!sections || props.query) {
      return {items: peerIds as ContactsListItem[], sectionByIdx: undefined as string[] | undefined};
    }

    const items: ContactsListItem[] = [];
    const sectionByIdx: string[] = [];
    peerIds.forEach((peerId, idx) => {
      const section = sections[idx];
      if(section !== sections[idx - 1]) {
        items.push(section);
        sectionByIdx.push(section);
      }

      items.push(peerId);
      sectionByIdx.push(section);
    });

    return {items, sectionByIdx};
  });

  const layout = createMemo(() => content().sectionByIdx && createItemsLayout(content().items, getItemHeight));

  const letters = createMemo<SectionIndexLetter[]>(() => {
    const {items, sectionByIdx} = content();
    if(!sectionByIdx) {
      return [];
    }

    const itemsLayout = layout();
    if(!itemsLayout) {
      return [];
    }
    const letters: SectionIndexLetter[] = [];
    items.forEach((item, idx) => {
      if(isSection(item)) {
        letters.push({letter: item, top: itemsLayout.top(idx)});
      }
    });

    return letters;
  });

  const [scrollTop, setScrollTop] = createSignal(0);
  const scrollableSize = useElementSize(() => props.scrollable);
  // * the size comes with the next frame once the tab is shown; until then it is asked of the
  // * element right away, or the strip opening with the tab would come up a frame late and empty
  const viewportHeight = () => scrollableSize.height || props.scrollable.clientHeight;
  const visibleLetters = createMemo(() => {
    const visible: Set<string> = new Set();
    const {items, sectionByIdx} = content();
    if(!sectionByIdx) {
      return visible;
    }

    const itemsLayout = layout();
    if(!itemsLayout) {
      return visible;
    }
    const top = scrollTop(), bottom = top + viewportHeight();
    for(let idx = findItemAtOffset(itemsLayout, items.length, top); idx < items.length && itemsLayout.top(idx) < bottom; ++idx) {
      if(!isSection(items[idx])) {
        visible.add(sectionByIdx[idx]);
      }
    }

    return visible;
  });

  const jumpTo = (top: number, animate: boolean) => {
    const {scrollable} = props;
    if(!animate) {
      cancelAnimationByKey(scrollable);
      scrollable.scrollTop = top;
      return;
    }

    fastSmoothScroll({
      container: scrollable,
      element: scrollable,
      getElementPosition: () => top - scrollable.scrollTop,
      position: 'start'
    });
  };

  let sortTimeout: number | undefined;
  const cancelSortTimeout = () => {
    clearTimeout(sortTimeout);
    sortTimeout = undefined;
  };

  createEffect(on(() => props.sortMode, cancelSortTimeout));
  onCleanup(cancelSortTimeout);

  listenerSetter.add(rootScope)('user_update', (userId) => {
    if(props.sortMode !== 'online' || sortTimeout !== undefined || !contactsSet().has(userId.toPeerId())) {
      return;
    }

    sortTimeout = window.setTimeout(() => {
      sortTimeout = undefined;
      reorder(resort);
    }, SORT_BY_ONLINE_THROTTLE);
  });

  listenerSetter.add(rootScope)('peer_title_edit', ({peerId, threadId}) => {
    if(!threadId && contactsSet().has(peerId)) {
      reorder(resort);
    }
  });

  let reloadTimeout: number | undefined;
  listenerSetter.add(rootScope)('contacts_update', () => {
    clearTimeout(reloadTimeout);
    reloadTimeout = window.setTimeout(() => load(true), 0);
  });
  onCleanup(() => clearTimeout(reloadTimeout));

  onMount(() => {
    const interval = window.setInterval(() => setStatusTick((tick) => tick + 1), STATUS_REFRESH_INTERVAL);
    onCleanup(() => clearInterval(interval));

    listenerSetter.add(props.scrollable)('scroll', () => setScrollTop(props.scrollable.scrollTop));
  });

  const placeItem = (element: HTMLElement, top: Accessor<number>) => {
    let lastTop: number | undefined;
    createRenderEffect(() => {
      const _top = top();
      if(moves && lastTop !== undefined && lastTop !== _top) {
        moves.push({element, from: lastTop, to: _top});
      }

      lastTop = _top;
      element.style.transform = `translateY(${_top}px)`;
    });
  };

  const ContactRow = (rowProps: {peerId: PeerId, top: number}) => {
    const dialogElement = hotReloadGuard.appDialogsManager.addDialogNew({
      peerId: rowProps.peerId,
      container: false,
      avatarSize: 'abitbigger',
      autonomous: true,
      meAsSaved: false,
      wrapOptions: {
        middleware: middlewareHelper.get()
      },
      withStories: true
    });

    const {listEl, lastMessageSpan} = dialogElement.dom;
    listEl.classList.add(VIRTUAL_LIST_ITEM_CLASS_NAME, styles.item);
    placeItem(listEl, () => rowProps.top);

    createEffect(() => {
      statusTick();
      replaceContent(lastMessageSpan, getUserStatusString(peers[rowProps.peerId] as User.user));
    });

    onMount(() => {
      props.selection.applyToElement(listEl, false);
    });

    onCleanup(() => {
      if(removals && !contactsSet().has(rowProps.peerId)) {
        removals.push({element: listEl, remove: () => dialogElement.remove()});
        return;
      }

      dialogElement.destroy();
    });

    return listEl;
  };

  const ListItem = (itemProps: VerticalVirtualListItemProps<ContactsListItem>) => {
    const {item} = itemProps;
    if(isSection(item)) {
      let name!: HTMLDivElement;
      const section = <SectionName ref={name} class={classNames(VIRTUAL_LIST_ITEM_CLASS_NAME, styles.section)}>{item}</SectionName>;
      placeItem(name, () => itemProps.top);
      return section;
    }

    return <ContactRow peerId={item} top={itemProps.top} />;
  };

  onMount(() => {
    props.ref({
      list,
      getSortedItems: () => sorted().peerIds.map((id) => ({id}))
    });
  });

  return (
    <>
      <VerticalVirtualList
        ref={list}
        class="chatlist virtual-chatlist"
        list={content().items}
        layout={layout()}
        ListItem={ListItem}
        scrollableHost={props.scrollable}
        itemHeight={ROW_HEIGHT}
        thresholdPadding={THRESHOLD_PADDING}
        animate={false}
        extraPaddingBottom={PADDING_BOTTOM}
      />
      <Show when={emptySearch()}>{new EmptySearchPlaceholder()}</Show>
      <Show when={letters().length >= 2}>
        <Portal mount={props.indexContainer}>
          <SectionIndex
            letters={letters()}
            height={viewportHeight()}
            visibleLetters={visibleLetters()}
            onJump={jumpTo}
            scrollable={props.scrollable}
            approachElement={props.indexContainer}
          />
        </Portal>
      </Show>
    </>
  );
}
