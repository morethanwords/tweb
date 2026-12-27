import {Accessor, createEffect, createMemo, createSignal, For, JSX, onCleanup, onMount, Show} from 'solid-js';
import appNavigationController from '@components/appNavigationController';
import {ButtonMenuItem, type ButtonMenuItemOptions} from '@components/buttonMenu';
import Icon from '@components/icon';
import {IconTsx} from '@components/iconTsx';
import Scrollable from '@components/scrollable2';
import kindaFuzzyFinder from '@components/searchableDropdownMenu/kindaFuzzyFinder';
import styles from '@components/searchableDropdownMenu/styles.module.scss';
import Modes from '@config/modes';
import {IS_MOBILE} from '@environment/userAgent';
import isImeKeyEvent from '@helpers/dom/isImeKeyEvent';
import {CLICK_EVENT_NAME} from '@helpers/dom/clickEvent';
import getInlineArrowKeys from '@helpers/dom/getInlineArrowKeys';
import setMenuItemChecked from '@helpers/dom/setMenuItemChecked';
import highlightText from '@helpers/dom/textHighlight';
import contextMenuController from '@helpers/contextMenuController';
import I18n, {i18n} from '@lib/langPack';
import defineSolidElement, {PassedProps} from '@lib/solidjs/defineSolidElement';

if(import.meta.hot) import.meta.hot.accept();

const MAX_VISIBLE_SCROLL_ITEMS = 6;
const HAVE_SCROLL_WHEN_ABOVE = 8;
const MIN_FUZZY_SCORE = 0.25;

type DropdownItem = {
  label: HTMLElement;
  icon?: HTMLElement;
  checked: Accessor<boolean>;
  select: () => void;
  keepOpenOnShift?: () => boolean;
  highlight?: (indices: number[]) => void;
};

export default function SearchableDropdownMenu(props: {
  element: HTMLElement;
  items: DropdownItem[];
  single?: boolean;
  hint?: JSX.Element;
  onHint?: () => void;
}) {
  const {element} = props;
  element.classList.add('btn-menu', styles.Container);
  if(props.single) element.classList.add(styles.singleChoice);

  const [search, setSearch] = createSignal('');
  const [selected, setSelected] = createSignal<number>();
  const scrollable = () => props.items.length > HAVE_SCROLL_WHEN_ABOVE;
  const visibleInput = Modes.a11y || IS_MOBILE;
  const activate = (item: DropdownItem, event: MouseEvent | TouchEvent | KeyboardEvent) => {
    item.select();
    if(!event.shiftKey || !item.keepOpenOnShift?.()) contextMenuController.close();
  };
  const rows = createMemo(() => props.items.map((item) => {
    const {label, checked} = item;
    const text = label.textContent;
    label.classList.add(styles.ItemLabelText);
    const options: ButtonMenuItemOptions = {
      iconElement: item.icon,
      icon: props.single && checked() ? 'check' : undefined,
      emptyIcon: true,
      chosen: props.single ? checked : undefined,
      className: styles.Item,
      textElement: <span class={styles.ItemLabel}>{label}</span> as HTMLElement,
      options: {cancelMouseDown: !visibleInput && scrollable()},
      onClick: (event) => activate(item, event),
      keepOpen: true
    };
    const [row] = ButtonMenuItem(options);
    if(text) row.setAttribute('aria-label', text);
    if(!props.single) createEffect(() => setMenuItemChecked(row, checked()));
    onCleanup(() => options.dispose?.());
    return {item, text, row};
  }));
  const results = createMemo(() => {
    const query = search();
    if(!query) return rows();
    const matches = rows().map((entry) => ({entry, ...kindaFuzzyFinder(entry.text, query)}))
    .filter(({score}) => score >= MIN_FUZZY_SCORE)
    .sort((a, b) => b.score - a.score || a.found[0] - b.found[0]);
    return matches.map(({entry, found}) => {
      entry.item.highlight?.(found);
      return entry;
    });
  });
  // After the rows have been put in their new order: moving a row collapses the ranges made in it.
  createEffect(() => {
    const query = search();
    if(!query) return;
    for(const {item} of results()) {
      if(item.highlight) continue;
      const highlight = highlightText({container: item.label, match: {type: 'search', query}, observe: false});
      onCleanup(() => highlight.dispose());
    }
  });
  const current = () => {
    const idx = selected();
    return idx !== undefined ? results()[idx] : undefined;
  };
  let label: HTMLDivElement | undefined, thumb: HTMLDivElement | undefined, input: HTMLInputElement | undefined;

  createEffect(() => element.classList.toggle(styles.withScrollable, scrollable()));
  createEffect(() => setSelected(search() ? 0 : undefined));
  createEffect(() => {
    const entry = current();
    if(entry) {
      const {row, item} = entry;
      const enter = Icon('enter', styles.ItemLabelEnter);
      item.label.after(enter);
      row.classList.add(styles.selected);
      row.scrollIntoView({block: 'center'});
      onCleanup(() => {
        row.classList.remove(styles.selected);
        enter.remove();
      });
    } else label?.scrollIntoView({block: 'center'});
  });

  onMount(() => {
    const stop = (e: Event) => e.stopPropagation();
    thumb?.addEventListener(CLICK_EVENT_NAME, stop, true);
    input?.parentElement?.addEventListener(CLICK_EVENT_NAME, stop);
    if(!input || visibleInput) return;
    const inputEl = input;
    const timer = setTimeout(() => {
      if(element.classList.contains('active')) inputEl.focus({preventScroll: true});
    }, 100);
    onCleanup(() => clearTimeout(timer));
  });
  if(!visibleInput && scrollable()) {
    onCleanup(appNavigationController.registerEscapeHandler(() =>
      !search() || input !== element.ownerDocument.activeElement || !element.classList.contains('active')
    ));
  }

  const onKeyDown = (e: KeyboardEvent) => {
    // Typing in the menu must not also invoke a shortcut in the viewer beneath it.
    e.stopPropagation();
    if(isImeKeyEvent(e) || e.defaultPrevented) return;
    if(e.key === 'Escape') {
      setSearch('');
      return;
    }
    if(e.key === 'Enter') {
      const item = current()?.item;
      if(!item) return;
      e.preventDefault();
      activate(item, e);
      return;
    }
    const inline = getInlineArrowKeys();
    const delta = e.key === 'ArrowUp' || (!visibleInput && e.key === inline.previous) ? -1 :
      e.key === 'ArrowDown' || (!visibleInput && e.key === inline.next) ? 1 : 0;
    const count = results().length;
    if(!delta || !count) return;
    e.preventDefault();
    setSelected((prev) => ((prev ?? (delta > 0 ? -1 : 0)) + delta + count) % count);
  };

  const Items = () => <For each={results()}>{({row}) => row}</For>;
  return (
    <Show when={scrollable()} fallback={<div role="menu"><Items /></div>}>
      <div class={visibleInput ? 'btn-menu-item btn-menu-search' : undefined}>
        {visibleInput && <IconTsx icon="search" class="btn-menu-item-icon" />}
        <input
          ref={(el) => input = el}
          type="text"
          // The fuzzy matcher is quadratic in the query: a pasted paragraph froze the menu for seconds.
          maxLength={64}
          class={visibleInput ? 'btn-menu-item-input' : styles.Input}
          placeholder={I18n.format('Search', true)}
          aria-label={I18n.format(visibleInput ? 'Search' : 'AddToFolderSearch', true)}
          value={search()}
          onBlur={() => visibleInput && setSelected(undefined)}
          onFocus={() => search() && setSelected(0)}
          onInput={(e) => setSearch(e.currentTarget.value)}
          on:keydown={onKeyDown}
        />
      </div>
      <div
        role={results().length ? 'menu' : undefined}
        class={styles.ScrollableContainer}
        classList={{[styles.withInput]: visibleInput}}
        style={{'--max-visible-items': MAX_VISIBLE_SCROLL_ITEMS}}
      >
        <Show when={!results().length}>
          <div class={styles.EmptySearchTip}>{i18n(visibleInput ? 'NoResultsTitle' : 'AddToFolderEmptySearchResult')}</div>
        </Show>
        <Scrollable class={styles.Scrollable} thumbRef={(el) => void (thumb = el)}>
          <Show when={!visibleInput}>
            <div ref={(el) => label = el} class={styles.Label} onPointerEnter={props.onHint}>
              <span class={styles.LabelText}>{i18n('AddToFolderSearch')}</span>
              {props.hint}
            </div>
          </Show>
          <Items />
        </Scrollable>
      </div>
    </Show>
  );
}

export type ChoiceDropdownMenuProps = {
  items: {value: string, label: string | HTMLElement}[];
  selected: string;
  select: (value: string) => void;
};

export const ChoiceDropdownMenu = defineSolidElement({
  name: 'choice-dropdown-menu',
  component: (props: PassedProps<ChoiceDropdownMenuProps>) => {
    const items = props.items.map(({value, label}) => ({
      label: <span dir="auto">{label}</span> as HTMLElement,
      checked: () => props.selected === value,
      select: () => props.select(value)
    }));
    return <SearchableDropdownMenu element={props.element} items={items} single />;
  }
});
