import {Accessor, createEffect, createSignal, onCleanup, For, on} from 'solid-js';
import {attachClickEvent} from '@helpers/dom/clickEvent';
import buttonKeyDown from '@helpers/solid/buttonKeyDown';
import fastSmoothScroll, {fastSmoothScrollToStart} from '@helpers/fastSmoothScroll';
import {ignoreCancelled} from '@helpers/middleware';
import createMiddleware from '@helpers/solid/createMiddleware';
import {EmojiGroup} from '@layer';
import {AppEmojiManager} from '@appManagers/appEmojiManager';
import {_i18n, LangPackKey} from '@lib/langPack';
import Modes from '@config/modes';
import rootScope from '@lib/rootScope';
import InputSearch from '@components/inputSearch';
import Scrollable from '@components/scrollable2';
import wrapSticker from '@components/wrappers/sticker';
import {AnimationItemGroup} from '@components/animationIntersector';

function addSearchCategories(props: {
  type: Parameters<typeof EmoticonsSearch>[0]['type'],
  searching: Accessor<boolean>,
  inputSearch: InputSearch,
  onGroup: (group: EmojiGroup | undefined) => void,
  animatedItemGroup?: AnimationItemGroup,
  color?: WrapSomethingOptions['textColor']
}) {
  const {inputSearch} = props;
  const [emojiGroups, setEmojiGroups] = createSignal<Awaited<ReturnType<AppEmojiManager['getEmojiGroups']>>>([]);
  const [selected, setSelected] = createSignal<EmojiGroup>();
  const [scrolled, setScrolled] = createSignal(false);

  const onEmojiGroupClick = (group: EmojiGroup, e: MouseEvent) => {
    setSelected(group);
    fastSmoothScroll({
      container: scrollableContainer,
      element: e.target as HTMLElement,
      position: 'center',
      axis: 'x'
    });
  };

  const EmojiGroup = ({group, document}: ReturnType<typeof emojiGroups>[0]) => {
    if(props.type !== 'stickers' && group._ === 'emojiGroupPremium') {
      return;
    }

    let element!: HTMLDivElement, stickerContainer!: HTMLDivElement;
    const ret = (
      <div
        ref={element}
        class="emoticons-search-input-category"
        classList={{active: selected() === group}}
        title={group.title}
        role="button"
        tabindex={Modes.a11y ? 0 : undefined}
        aria-label={group.title}
        aria-pressed={selected() === group}
        onClick={[onEmojiGroupClick, group]}
        onKeyDown={buttonKeyDown}
      >
        <div ref={stickerContainer} class="emoticons-search-input-category-sticker" aria-hidden={true}></div>
      </div>
    );

    if(document) {
      wrapSticker({
        doc: document,
        div: stickerContainer,
        width: 24,
        height: 24,
        group: props.animatedItemGroup,
        play: true,
        middleware: createMiddleware().get(),
        textColor: props.color
      }).then(({render}) => render).catch(ignoreCancelled);
    }

    return ret;
  };

  let scrollableContainer!: HTMLDivElement;
  const scrollable = (
    <Scrollable
      axis="x"
      ref={(el) => {
        scrollableContainer = el;
        el.addEventListener('click', (e) => {
          if(e.target === inputSearch.currentPlaceholder) {
            inputSearch.input.focus();
          }
        });
      }}
      class="emoticons-search-input-scrollable"
      classList={{'is-searching': props.searching(), 'is-scrolled': scrolled()}}
      onScroll={() => {
        setScrolled(scrollableContainer.scrollLeft !== 0);
      }}
    >
      {inputSearch.currentPlaceholder}
      <div class="emoticons-search-input-categories">
        <For each={emojiGroups()}>{EmojiGroup}</For>
      </div>
    </Scrollable>
  );

  inputSearch.input.after(scrollableContainer);

  inputSearch.currentPlaceholder.classList.remove('will-animate');

  const arrowButton = inputSearch.createButtonIcon('arrow_prev', 'will-animate', 'emoticons-search-input-arrow');
  _i18n(arrowButton, 'StarsRating.Back', undefined, 'aria-label');
  inputSearch.searchIcon.classList.add('will-animate');
  inputSearch.searchIcon.after(arrowButton);

  const detachClickEvent = attachClickEvent(arrowButton, () => {
    setSelected();
  });

  onCleanup(detachClickEvent);

  createEffect(() => {
    const searching = props.searching();
    const showBack = !searching && !!selected();
    if(Modes.a11y) {
      scrollableContainer.inert = searching;
      arrowButton.inert = !showBack;
    }
    arrowButton.classList.toggle('is-hiding', !showBack);
    inputSearch.searchIcon.classList.toggle('is-hiding', showBack);
  });

  createEffect(on(selected, (selected) => {
    props.onGroup(selected);
    if(!selected) {
      fastSmoothScrollToStart(scrollableContainer, 'x');
    }
  }, {defer: true}));

  rootScope.managers.appEmojiManager.getEmojiGroups(props.type === 'stickers' ? 'stickers' : 'esg').then(setEmojiGroups);
  return () => setSelected();
}

export default function EmoticonsSearch(props: {
  type: 'emoji' | 'stickers' | 'gifs'
  placeholder?: LangPackKey,
  // * defaults to 0 - local searches (emoji, stickers) can run on every keystroke,
  // * server-backed ones must not or the API floods the client out
  debounceTime?: number,
  // * return false to answer a value right away, e.g. one the tab already has results for
  verifyDebounce?: NonNullable<ConstructorParameters<typeof InputSearch>[0]>['verifyDebounce'],
  loading?: Accessor<boolean>,
  onValue: (value: string) => void,
  onFocusChange?: NonNullable<ConstructorParameters<typeof InputSearch>[0]>['onFocusChange'],
  onGroup?: (group: EmojiGroup | undefined) => void,
  animatedItemGroup?: AnimationItemGroup,
  categoryColor?: WrapSomethingOptions['textColor']
}) {
  const [searching, setSearching] = createSignal(false);
  const [debounced, setDebounced] = createSignal(false);
  let clearGroup: VoidFunction | undefined;
  const inputSearch = new InputSearch({
    placeholder: props.placeholder || 'Search',
    onChange: (value) => {
      value = value.trim();
      setSearching(!!value);
      props.onValue(value);
      // Clearing the group before the query starts would flash saved GIFs during the debounce.
      clearGroup?.();
    },
    onFocusChange: props.onFocusChange,
    onDebounce: setDebounced,
    noBorder: true,
    noFocusEffect: true,
    debounceTime: props.debounceTime ?? 0,
    verifyDebounce: props.verifyDebounce
  });
  inputSearch.container.classList.add('emoticons-search-input-container');
  inputSearch.input.classList.add('emoticons-search-input');
  // The picker lives outside the caption popup, whose send shortcut listens on the body.
  inputSearch.input.addEventListener('keydown', (event) => {
    if(event.key === 'Enter') event.stopPropagation();
  });

  onCleanup(() => {
    inputSearch.remove();
  });

  if(props.loading) {
    createEffect(() => {
      inputSearch.toggleLoading(debounced() || !!props.loading?.());
    });
  }

  if(props.onGroup) {
    clearGroup = addSearchCategories({
      type: props.type,
      searching: () => searching() || debounced(),
      inputSearch,
      onGroup: props.onGroup,
      animatedItemGroup: props.animatedItemGroup,
      color: props.categoryColor
    });
  }

  return (
    <>
      {inputSearch.container}
    </>
  );
}
