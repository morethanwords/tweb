import type {ReactionsContext} from '@appManagers/appReactionsManager';
import {createEffect, createSignal, onCleanup, JSX, createMemo, onMount, on, untrack, batch, Accessor, Show} from 'solid-js';
import Modes from '@config/modes';
import liteMode from '@helpers/liteMode';
import InputSearch from '@components/inputSearch';
import {ButtonIconTsx} from '@components/buttonIconTsx';
import classNames from '@helpers/string/classNames';
import showDatePickerPopup from '@components/popups/datePicker';
import rootScope, {BroadcastEvents} from '@lib/rootScope';
import {Message, MessageReactions, Reaction, ReactionCount, SavedReactionTag} from '@layer';
import placeCaretAtEnd from '@helpers/dom/placeCaretAtEnd';
import {MiddlewareHelper, getMiddleware} from '@helpers/middleware';
import whichChild from '@helpers/dom/whichChild';
import attachListNavigation from '@helpers/dom/attachListNavigation';
import blurActiveElement from '@helpers/dom/blurActiveElement';
import I18n, {i18n} from '@lib/langPack';
import wrapEmojiText from '@lib/richTextProcessor/wrapEmojiText';
import stringMiddleOverflow from '@helpers/string/stringMiddleOverflow';
import appNavigationController, {NavigationItem} from '@components/appNavigationController';
import getTextWidth from '@helpers/canvas/getTextWidth';
import {FontFull} from '@config/font';
import RowTsx from '@components/rowTsx';
import {StackedAvatarsTsx} from '@components/stackedAvatars';
import noop from '@helpers/noop';
import openStoriesSearch from '@components/stories/openStoriesSearch';
import cancelEvent from '@helpers/dom/cancelEvent';
import {attachClickEvent} from '@helpers/dom/clickEvent';
import attachTabList from '@helpers/dom/tabList';
import ensureButtonSemantics from '@helpers/dom/ensureButtonSemantics';
import AppSelectPeers from '@components/appSelectPeers';
import PeerTitle from '@components/peerTitle';
import ReactionsElement from '@components/chat/reactions';
import ReactionElement, {ReactionLayoutType} from '@components/chat/reaction';
import Scrollable from '@components/scrollable2';
import reactionsEqual from '@appManagers/utils/reactions/reactionsEqual';
import findUpClassName from '@helpers/dom/findUpClassName';
import fastSmoothScroll from '@helpers/fastSmoothScroll';
import Icon from '@components/icon';
import usePremium from '@stores/premium';
import createMiddleware from '@helpers/solid/createMiddleware';
import Animated from '@helpers/solid/animations';
import Chat from '@components/chat/chat';
import {ChatType} from './chatType';
import {subscribeOn} from '@helpers/solid/subscribeOn';
import {ScreenSize, useMediaSizes} from '@helpers/mediaSizes';
import ButtonCorner from '@components/buttonCorner';
import deferSideEffect from '@helpers/solid/deferSideEffect';
import A11yButton from '@components/a11yButton';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {getChatTarget, isSameChatTarget} from '@components/chat/chatTarget';

import {createSearchLoader, createParticipantsLoader, type SearchType} from './topbarSearchLoaders';
export {createSearchLoader, createParticipantsLoader};

const SEARCH_TYPES: SearchType[] = ['this', 'my', 'public'];
const DEFAULT_SEARCH_TYPE: SearchType = undefined;
const STORIES_AVATAR_SIZE = 30;
const STORIES_ROW_CLASS = 'topbar-search-left-stories';

const whichMessage = (target: Element | undefined) => {
  if(!target) return -1;
  const idx = whichChild(target);
  return idx > 0 && target.parentElement?.firstElementChild?.classList.contains(STORIES_ROW_CLASS) ? idx - 1 : idx;
};

function SearchFooter(props: {
  index: () => number,
  count: () => number | undefined,
  filterButtons: JSX.Element,
  resultsShown: () => boolean,
  onToggle: () => void,
  choosingSender: () => boolean
}) {
  return (
    <div class={classNames('chat-search-footer', props.choosingSender() && 'hide')}>
      <div class="chat-search-footer-left">
        {props.filterButtons}
        <span
          class={classNames('chat-search-footer-count', props.count() === undefined && 'hide')}
          role="status"
          aria-live="polite"
        >
          {(() => {
            const count = props.count();
            if(count === undefined) return;
            return count === 0 ?
              i18n('NoResult') :
              props.resultsShown() ? i18n('messages', [count]) : i18n('Of', [props.index() + 1, count]);
          })()}
        </span>
      </div>
      <div class={classNames('chat-search-footer-right', !props.count() && 'hide')}>
        {/* a native button only with the keyboard layer: it brings the button's color and takes the focus on click */}
        <A11yButton
          as="span"
          class="chat-search-footer-type"
          aria-pressed={Modes.a11y ? props.resultsShown() : undefined}
          onClick={() => props.onToggle()}
        >
          {i18n(props.resultsShown() ? 'SearchAsChat' : 'SearchAsList')}
        </A11yButton>
      </div>
    </div>
  );
}

function SearchMobileResults(props: {
  scrollable: JSX.Element
}) {
  return (
    <div class="chat-search-results chatlist-container">
      {props.scrollable}
    </div>
  );
}

function SearchMobileTop(props: {
  reactionsScrollable: JSX.Element,
  searchTypesScrollable: JSX.Element,
  hasReactions: () => boolean,
  hasSearchTypes: () => boolean
}) {
  return (
    <div class="chat-search-top">
      {props.hasSearchTypes() ? props.searchTypesScrollable : props.reactionsScrollable}
    </div>
  );
}

function SearchMobileButtons(props: {
  index: () => number,
  count: () => number | undefined,
  chat: Chat,
  onArrowButtonClick: (direction: 'up' | 'down') => void
}) {
  const makeButton = (icon: 'up' | 'down', onClick: () => void) => {
    const btn = ButtonCorner({
      icon,
      // `is-visible` only answers the keyboard layer's `.btn-corner` visibility; it also lifts the button
      className: (Modes.a11y ? 'is-visible ' : '') + 'bubbles-corner-button chat-secondary-button chat-search-go chat-search-go-' + icon,
      ariaLabel: icon === 'up' ? 'Chat.Search.PreviousResult' : 'Chat.Search.NextResult'
    });
    const detach = attachClickEvent(btn, onClick);
    onCleanup(detach);

    const isEnd = createMemo(() => {
      if(icon === 'down') {
        return props.index() === 0;
      } else {
        return props.index() === (props.count() ?? 0) - 1;
      }
    });

    createEffect(() => {
      btn.classList.toggle('is-end', isEnd());
      btn.classList.toggle('hide', (props.count() || 0) < 2);
    });

    return btn;
  };

  const buttons = [
    makeButton('up', props.onArrowButtonClick.bind(null, 'up')),
    makeButton('down', props.onArrowButtonClick.bind(null, 'down'))
  ];

  props.chat.bubbles.container.after(...buttons);
  onCleanup(() => {
    buttons.forEach((button) => {
      button.remove();
    });
  });
}

export default function TopbarSearch(props: {
  chat: Chat,
  chatType: ChatType,
  peerId: PeerId,
  threadId?: number,
  filterPeerId: Accessor<PeerId | undefined>,
  canFilterSender?: boolean,
  query?: Accessor<string>,
  reaction?: Accessor<Reaction | undefined>,
  onClose?: () => void,
  onDatePick?: (timestamp: number) => void,
  onActive?: (active: boolean, showingReactions: boolean, isSmallScreen: boolean) => void,
  onSearchTypeChange?: () => void,
  onValueChange?: (value: string) => void,
  noList?: boolean
}) {
  const mediaSizes = useMediaSizes();
  const isSmallScreen = createMemo(() => mediaSizes.activeScreen === ScreenSize.mobile);
  const [isInputFocused, setIsInputFocused] = createSignal(false);
  const [value, setValue] = createSignal<string>('');
  const [count, setCount] = createSignal<number>();
  const [totalCount, setTotalCount] = createSignal<number>();
  const [list, setList] = createSignal<{element: HTMLElement, type: 'messages' | 'senders'}>();
  // * the rows of a list live as long as it is on screen: a new search leaves it there until its own
  // * results are in, and then it fades out - rows torn down before that lose their layout in view
  const listsRows = new Map<Element, MiddlewareHelper>();
  const releaseListRows = (element: Element) => {
    listsRows.get(element)?.destroy();
    listsRows.delete(element);
  };
  onCleanup(() => listsRows.forEach((helper) => helper.destroy()));
  const [messages, setMessages] = createSignal<(Message.message | Message.messageService)[]>();
  const [sendersPeerIds, setSendersPeerIds] = createSignal<PeerId[]>();
  const [loadMore, setLoadMore] = createSignal<() => Promise<void>>();
  const [target, setTarget] = createSignal<HTMLElement | undefined>(undefined, {equals: false});
  const [filteringSender, setFilteringSender] = createSignal<boolean>(false);
  const [filterPeerId, setFilterPeerId] = createSignal<PeerId>();
  const [senderInputEntity, setSenderInputEntity] = createSignal<HTMLElement>();
  const [savedReactionTags, setSavedReactionTags] = createSignal<SavedReactionTag[] | undefined>(undefined, {equals: false});
  const [reactionsElement, setReactionsElement] = createSignal<ReactionsElement>();
  const [reaction, setReaction] = createSignal<Reaction | undefined>(undefined, {equals: false});
  const [searchType, setSearchType] = createSignal<SearchType>(DEFAULT_SEARCH_TYPE);
  const [publicStories, setPublicStories] = createSignal<{hashtag: string, count: number, peerIds: PeerId[]}>();
  const [showingSmallResults, setShowingSmallResults] = createSignal(false);
  const choosingSender = createMemo(() => filteringSender() && !filterPeerId());
  const shouldShowResults = createMemo(() => isSmallScreen() ? showingSmallResults() : isInputFocused());
  const shouldHaveListNavigation = createMemo(() => (shouldShowResults() && (count() || publicStories()) && list()) || undefined);
  const lookingHashtag = createMemo(() => {
    if(filteringSender() || reaction()) return;
    const _value = value();
    return _value.startsWith('#') ? _value.slice(1) : undefined;
  });
  const isHashtag = createMemo(() => lookingHashtag() !== undefined);
  const shouldShowReactions = createMemo(() => {
    if(isHashtag()) return false;
    const element = reactionsElement();
    const tags = savedReactionTags();
    return !!(element && tags?.length);
  });
  const shouldShowSearchTypes = createMemo(() => isHashtag());
  const shouldShowFromPlaceholder = createMemo(() => (!isSmallScreen() || !filterPeerId()) && filteringSender());
  const isActive = createMemo(() => isSmallScreen() || shouldShowReactions() || shouldShowResults());
  const isPremium = usePremium();

  if(props.onActive) {
    createEffect(() => {
      props.onActive?.(isActive(), shouldShowReactions(), isSmallScreen());
    });

    onCleanup(() => {
      props.onActive?.(false, false, isSmallScreen());
    });
  }

  createEffect(() => {
    props.onValueChange?.(value());
  });

  if(import.meta.hot) {
    createEffect(() => {
      props.chat.openSearch = {query: value(), filterPeerId: filterPeerId(), reaction: reaction()};
    });
    onCleanup(() => props.chat.openSearch = undefined);
  }

  createEffect(() => {
    inputSearch.onChange?.(inputSearch.value = props.query?.() ?? '');
    setFilteringSender(!!props.filterPeerId());
    setFilterPeerId(props.filterPeerId());
    setReaction(props.reaction?.());

    onMount(() => {
      placeCaretAtEnd(inputSearch.input);
    });
  });

  createEffect(() => {
    const {element} = shouldHaveListNavigation() || {};
    if(!element) {
      return;
    }

    const list = element.querySelector<HTMLElement>('.topbar-search-left-results-list');
    if(!list) {
      return;
    }
    const activeClassName = 'menu-open';
    const el = list.querySelector(`.${activeClassName}`);
    el && el.classList.remove(activeClassName);
    // * Enter still goes to the first message found, lit as before: the row of stories over it is a key up away
    const firstMessage = !untrack(target) && list.querySelector(`:scope > :not(.${STORIES_ROW_CLASS})`);
    firstMessage && firstMessage.classList.add(activeClassName);
    const {detach} = attachListNavigation({
      list,
      type: 'y',
      onSelect: (target, byTab) => {
        // The list captures Enter before the field sees it. A click leaves byTab undefined.
        if(byTab === false && inputSearch.value !== value()) {
          inputSearch.flushDebounce();
          return;
        }

        const shouldBlur = !choosingSender() && (byTab !== false || target.classList.contains(STORIES_ROW_CLASS));
        setTarget(target as HTMLElement);
        if(shouldBlur) {
          blurActiveElement();
        }
      },
      activeClassName,
      cancelMouseDown: true,
      target: untrack(target) || firstMessage || undefined
    });

    onCleanup(() => {
      detach();
    });
  });

  const navigationItem: NavigationItem = {
    type: 'topbar-search',
    onPop: () => {
      if(isInputFocused() && value()) {
        blurActiveElement();
        return false;
      }

      props.onClose?.();
    }
  };
  appNavigationController.pushItem(navigationItem);
  onCleanup(() => {
    appNavigationController.removeItem(navigationItem);
  });

  const onInputClear: (e?: MouseEvent, wasEmpty?: boolean) => void = (e, wasEmpty = inputSearch.inputField.isEmpty()) => {
    if(!wasEmpty && !choosingSender()) setShowingSmallResults(false);
    if(filterPeerId()) {
      e && cancelEvent(e);
      wasEmpty && setFilterPeerId(undefined);
      return;
    }

    if(filteringSender()) {
      e && cancelEvent(e);
      wasEmpty && setFilteringSender(false);
      return;
    }

    if(wasEmpty) {
      if(isSmallScreen()) {
        return;
      }

      props.onClose?.();
    }
  };

  const inputSearch: InputSearch = new InputSearch({
    placeholder: 'Search',
    onChange: setValue,
    onClear: onInputClear,
    onFocusChange: setIsInputFocused,
    onBack: () => {
      props.onClose?.();
    },
    alwaysShowClear: true,
    noBorder: true,
    verifyDebounce: (value) => {
      return value !== '#' &&
        !inputSearch.container.classList.contains('show-placeholder') &&
        !!value.trim();
    },
    arrowBack: isSmallScreen()
  });
  inputSearch.container.classList.add('topbar-search-input-container');
  inputSearch.input.classList.add('topbar-search-input');
  const onKeyDown = (e: KeyboardEvent) => {
    // With no list to capture Up, the chat would edit the last message.
    if(e.key === 'ArrowUp' && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey) {
      e.stopPropagation();
    }

    if(e.key !== 'Backspace') {
      return;
    }

    const isEmpty = inputSearch.inputField.isEmpty();
    if(isEmpty && (filterPeerId() || filteringSender())) {
      onInputClear(undefined, isEmpty);
    }
  };
  subscribeOn(inputSearch.input)('keydown', onKeyDown);
  onCleanup(() => {
    inputSearch.remove();
  });

  const chooseSender = () => {
    batch(() => {
      inputSearch.onChange?.(inputSearch.value = '');
      setFilterPeerId();
      setFilteringSender(true);
    });
    placeCaretAtEnd(inputSearch.input, true);
  };

  const hashWidth = getTextWidth('#', FontFull);
  const fromText = I18n.format('Search.From', true) + ' ';
  const fromWidth = getTextWidth(fromText, FontFull);
  const fromSpan = (<span class={classNames('topbar-search-input-from', shouldShowFromPlaceholder() && 'is-visible')}>{fromText}</span>);
  inputSearch.container.append(fromSpan as HTMLElement);
  createEffect<HTMLElement | undefined>((_element) => {
    const filtering = filteringSender();
    const _isHashtag = isHashtag();
    const element = senderInputEntity();
    if(_element && _element !== element) {
      if(Modes.a11y) _element.inert = true;
      if(liteMode.isAvailable('motion')) {
        _element.classList.remove('scale-in');
        void _element.offsetWidth;
        _element.classList.add('scale-out');
        setTimeout(() => _element.remove(), 200);
      } else {
        _element.remove();
      }
    }

    if(element) {
      element.classList.add('topbar-search-input-entity', 'scale-in');
      ensureButtonSemantics(element);
      const detach = attachClickEvent(element, (e) => {
        cancelEvent(e);
        if(Modes.a11y && element === element.ownerDocument.activeElement) {
          inputSearch.input.focus({preventScroll: true});
        }
        if(_isHashtag) {
          setSearchType();
        } else if(inputSearch.inputField.isEmpty()) {
          chooseSender();
        } else {
          batch(() => {
            setFilteringSender(false);
            setFilterPeerId();
          });
        }
      }, {cancelMouseDown: true});
      onCleanup(detach);
      inputSearch.container.append(element);
    }

    inputSearch.container.style.setProperty('--padding-placeholder', (shouldShowFromPlaceholder() ? fromWidth : 0) + 'px');
    inputSearch.container.style.setProperty('--padding-hashtag', (_isHashtag ? hashWidth : 0) + 'px');
    inputSearch.container.style.setProperty('--padding-sender', (element ? element.offsetWidth + 6 : 0) + 'px');
    inputSearch.setPlaceholder(filtering && !element ? 'Search.Member' : (_isHashtag ? 'Search.Hashtag' : 'Search'));
    return element;
  });

  createEffect(() => {
    inputSearch.container.classList.toggle('show-placeholder', lookingHashtag() === '');
  });

  const PeerEntity = (props: {
    peerId: PeerId | string,
    fallbackIcon?: Icon,
    title?: HTMLElement,
    active?: Accessor<boolean>,
    role?: string,
    onPromises?: (promises: Promise<any>[]) => void,
    onClick?: () => void,
  }) => {
    const middleware = createMiddleware().get();
    const entity = untrack(() => AppSelectPeers.renderEntity({
      key: props.peerId,
      title: props.title,
      fallbackIcon: props.fallbackIcon,
      middleware,
      avatarSize: 30,
      meAsSaved: false
    }));

    if(props.role) {
      entity.element.setAttribute('role', props.role);
    }

    const {active: getActive, onClick} = props;
    if(getActive !== undefined) {
      createEffect(() => {
        const active = getActive();
        entity.element.classList.toggle('active', active);
        entity.element.setAttribute('aria-selected', '' + active);
      });
    }

    if(onClick) {
      if(!props.role) ensureButtonSemantics(entity.element);

      const detach = attachClickEvent(entity.element, (e) => {
        cancelEvent(e);
        onClick();
      }, {cancelMouseDown: true});
      onCleanup(detach);
    }

    if(props.onPromises) {
      props.onPromises(entity.promises);
    }

    return entity.element;
  };

  const SearchTypeEntity = (_props: {
    type: SearchType,
    notList?: boolean,
    onPromises?: (promises: Promise<any>[]) => void
  }) => {
    const peerId = _props.type === 'this' ? props.peerId : (_props.type === 'my' ? rootScope.myId : 'public');
    const title = i18n(`Search.Types.${_props.type === 'this' ? 'ThisChat' : _props.type === 'my' ? 'MyMessages' : 'PublicPosts'}`);
    return (
      <PeerEntity
        peerId={peerId}
        title={title}
        {...(!_props.notList && {
          role: 'tab',
          active: () => searchType() === _props.type,
          onClick: () => setSearchType((type) => type === _props.type ? DEFAULT_SEARCH_TYPE : _props.type)
        })}
        fallbackIcon={_props.type === 'public' ? 'newchannel_filled' : undefined}
        onPromises={_props.onPromises}
      />
    );
  };

  createEffect(async() => {
    const peerId = filterPeerId();
    const _searchType = searchType();
    const middleware = createMiddleware().get();
    let element: HTMLElement | undefined;
    if(peerId || _searchType) {
      element = await new Promise<HTMLElement>((resolve) => {
        let element: HTMLDivElement;
        const onPromises = async(promises: Promise<any>[]) => {
          await Promise.all(promises);
          return resolve(element);
        };

        if(_searchType) {
          element = SearchTypeEntity({
            type: _searchType,
            notList: true,
            onPromises
          }) as HTMLDivElement;
        } else if(peerId) {
          element = PeerEntity({
            peerId,
            onPromises
          });
        }
      });
      if(!middleware()) {
        return;
      }
    }

    setSenderInputEntity(element);
  });

  const MIN_HEIGHT = 43;
  const MAX_HEIGHT = 271;

  const onArrowButtonClick = (direction: 'up' | 'down') => {
    let _target = target();
    if(!_target) {
      _target = scrollableDiv.querySelector<HTMLElement>('.chatlist-chat') || undefined;
      setTarget(_target);
      return;
    }

    if(direction === 'down') {
      _target = _target.previousElementSibling as HTMLElement | null || undefined;
    } else {
      _target = _target.nextElementSibling as HTMLElement | null || undefined;
    }

    if(!_target || !_target.classList.contains('chatlist-chat')) {
      return;
    }

    const top = _target.offsetTop;
    const clientHeight = MAX_HEIGHT;
    scrollableDiv.scrollTop = top - clientHeight / 2 + _target.clientHeight / 2;

    setTarget(_target);
  };

  const ArrowButton = ({direction}: {direction: 'up' | 'down'}) => {
    return (
      <ButtonIconTsx
        icon={direction}
        disabled={direction === 'up' ?
          !loadMore() && target()?.nextElementSibling === null :
          whichMessage(target()) === 0}
        aria-label={I18n.format(direction === 'up' ? 'Chat.Search.PreviousResult' : 'Chat.Search.NextResult', true)}
        class={classNames(
          'input-search-part',
          'topbar-search-input-arrow',
          (!count() || (filteringSender() && !filterPeerId())) && 'hide'
        )}
        noRipple
        tabIndex={Modes.a11y ? 0 : undefined}
        onClick={() => {
          onArrowButtonClick(direction);
        }}
      />
    );
  };

  const b = inputSearch.clearBtn.previousSibling;
  let inputSearchTools!: HTMLDivElement;
  (<div ref={inputSearchTools} class="topbar-search-input-tools">
    {!isSmallScreen() && (
      <>
        <ArrowButton direction="up" />
        <ArrowButton direction="down" />
      </>
    )}
    {inputSearch.clearBtn}
  </div>);
  b?.after(inputSearchTools);

  const {chat} = props;
  const openedIn = getChatTarget(chat);
  const isChatLeft = () => !isSameChatTarget(chat, openedIn);

  const updateChatSearchContext = (searchType: SearchType, query?: string) => {
    hotReloadGuard.appImManager.chat.setMessageId({
      query: searchType && query || undefined,
      isPublicHashtag: searchType === 'public' || undefined,
      isCacheableSearch: !!searchType || undefined,
      inputFilter: query && searchType ? {_: 'inputMessagesFilterEmpty'} : undefined,
      type: query && searchType ? ChatType.Search : props.chatType,
      hashtagType: searchType
    });
  };

  createEffect<Partial<{searchType: SearchType, query: string}> | undefined>((prev) => {
    // * typing is debounced: the chat may go to another one before the search in it is closed
    if(props.noList || isChatLeft()) return;

    prev ||= {};
    const {peerId, threadId} = props;
    const query = value();
    const fromPeerId = filterPeerId();
    const isSender = choosingSender();
    const middleware = createMiddleware().get();
    const isEmptyQuery = !query.trim() || query === '#';
    const _isHashtag = isHashtag();
    const _reaction = !isSender ? reaction() : undefined;
    const _searchType = searchType();

    // * where to look is asked of a hashtag alone: any other text goes back to the search in this chat
    if(_searchType && !_isHashtag) {
      setSearchType();
      props.onSearchTypeChange?.();
      updateChatSearchContext(undefined, undefined);
      return;
    }

    setLoadMore(() => undefined as any);
    setMessages();
    setSendersPeerIds();
    setTarget();
    setPublicStories();

    if(_isHashtag && _searchType === 'public' && !isEmptyQuery) {
      rootScope.managers.appStoriesManager.searchStories({hashtag: query, offset: '', limit: 3}).then((found) => {
        const count = found.nextOffset ? Math.max(found.count, found.stories.length) : found.stories.length;
        if(middleware() && count) {
          setPublicStories({hashtag: query, count, peerIds: [...new Set(found.stories.map(({peerId}) => peerId))]});
        }
      }, noop);
    }

    const rowsMiddlewareHelper = getMiddleware();
    let shown = false;
    onCleanup(() => {
      if(!shown) {
        rowsMiddlewareHelper.destroy();
      }
    });

    const loader = (isSender ? createParticipantsLoader : createSearchLoader)({
      middleware,
      rowsMiddleware: rowsMiddlewareHelper.get(),
      peerId,
      threadId,
      monoforumThreadId: props.chat.monoforumThreadId,
      query,
      fromPeerId,
      reaction: _reaction,
      searchType: _searchType
    });

    const isEmpty = createMemo(() => count() === 0 || (_isHashtag && count() === undefined));

    let ref!: HTMLDivElement;
    const list = (
      <div
        ref={ref}
        class={classNames(!untrack(isSmallScreen) && 'topbar-search-left-chatlist', 'chatlist', isEmpty() && 'is-empty')}
      >
        {/* * the row of the public stories leads the results as one of them: the same pointer and keys reach it */}
        <div class="topbar-search-left-results-list">
          <Show when={publicStories()}>{(found) => (
            <RowTsx clickable class={STORIES_ROW_CLASS}>
              <RowTsx.Media size="abitbigger">
                <StackedAvatarsTsx peerIds={found().peerIds} avatarSize={STORIES_AVATAR_SIZE} />
              </RowTsx.Media>
              <RowTsx.Title>{i18n('HashtagStoriesFound', [found().count])}</RowTsx.Title>
              <RowTsx.Subtitle>{i18n('HashtagStoriesFoundSubtitle', [<bdi>{found().hashtag}</bdi> as HTMLElement])}</RowTsx.Subtitle>
            </RowTsx>
          )}</Show>
          {!isEmpty() && loader().rendered}
        </div>
        {isEmpty() ? (
          <div class="topbar-search-left-results-empty">
            {_isHashtag && (count() === undefined ?
              i18n('Search.HelpHashtag') :
              i18n('Search.EmptyHashtag', [<bdi>{wrapEmojiText(stringMiddleOverflow(query, 18))}</bdi> as HTMLElement]))}
            {!_isHashtag && (isEmptyQuery && fromPeerId ?
              i18n('Search.EmptyFrom', [(() => {
                const peerTitle = new PeerTitle({peerId: fromPeerId});
                return peerTitle.element;
              })()]) :
              i18n('Search.Empty', [wrapEmojiText(stringMiddleOverflow(query, 18))])
            )}
          </div>
        ) : (
          loader().rendered && <div class="topbar-search-left-results-padding" />
        )}
      </div>
    );

    let first = true;
    const onLoad = (firstElement?: HTMLElement) => {
      if(!firstElement && !isSender && _searchType !== 'public') {
        setShowingSmallResults(false);
      }

      if(first) {
        inputSearch.toggleLoading(false);
        shown = true;
        listsRows.set(ref, rowsMiddlewareHelper);
        setList({element: ref, type: isSender ? 'senders' : 'messages'});
        scrollableDiv.scrollTop = 0;
        first = false;

        if(untrack(isSmallScreen) && !isSender) {
          setTarget(untrack(messages) && firstElement);
        }
      }
    };

    if(_searchType !== prev.searchType || (_searchType && query !== prev.query)) {
      props.onSearchTypeChange?.();
      updateChatSearchContext(_searchType, query);
    }

    const current = {searchType: _searchType, query};

    if(!isSender && !fromPeerId && !_reaction && isEmptyQuery) {
      setCount();
      setTotalCount();
      onLoad();
      return current;
    }

    createEffect(
      on(
        () => loader(),
        ({rendered, values, count, loadMore}) => {
          setCount(rendered.length);
          setTotalCount(count);
          setLoadMore(() => loadMore);
          if(isSender) setSendersPeerIds(values as any);
          else setMessages(values as any);
          onLoad((rendered as HTMLElement[])[0]);
        },
        {defer: true}
      )
    );

    inputSearch.toggleLoading(true);
    untrack(() => loader().loadMore?.());
    return current;
  });

  createEffect(
    on(
      target,
      (target) => {
        if(!target) {
          return;
        }
        const idx = whichChild(target);
        if(idx === -1) {
          return;
        }

        if(target.classList.contains(STORIES_ROW_CLASS)) {
          const stories = publicStories();
          if(stories) {
            openStoriesSearch({hashtag: stories.hashtag});
          }
          return;
        }

        if(choosingSender()) {
          const peerId = sendersPeerIds()?.[idx];
          if(peerId === undefined) {
            return;
          }
          batch(() => {
            setFilterPeerId(peerId);
            inputSearch.onChange?.(inputSearch.value = '');
          });
          return;
        }

        const previousActive = target.parentElement?.querySelector('.active');
        if(previousActive) {
          previousActive.classList.remove('active');
        }

        target.classList.add('active');

        setShowingSmallResults(false);

        const message = messages()?.[whichMessage(target)];
        if(!message) {
          return;
        }
        const query = value().trim();
        deferSideEffect(() => {
          hotReloadGuard.appImManager.chat.setMessageId({
            lastMsgId: message.mid,
            lastMsgPeerId: message.peerId,
            highlight: query ? {type: 'search', query} : undefined
          });
        });
      },
      {defer: true}
    )
  );

  const tagToReactionCount = (tag: SavedReactionTag): ReactionCount => {
    return {
      _: 'reactionCount',
      count: tag.count,
      reaction: tag.reaction
    };
  };

  const tagsToMessageReactions = (tags: SavedReactionTag[]): MessageReactions => {
    return {
      _: 'messageReactions',
      pFlags: {reactions_as_tags: true},
      results: tags.map(tagToReactionCount)
    };
  };

  const onSavedTags = ({savedPeerId, tags}: BroadcastEvents['saved_tags']) => {
    if(savedPeerId !== props.threadId) {
      return;
    }

    setSavedReactionTags(tags);
  };
  subscribeOn(rootScope)('saved_tags', onSavedTags);

  createEffect<HTMLElement | undefined>((previousLock) => {
    const tags = savedReactionTags();
    const element = reactionsElement();
    if(!tags || !element) {
      return previousLock;
    }

    const messageReactions = tagsToMessageReactions(tags);
    const reactionsContext: ReactionsContext = {
      ...element.getContext(),
      reactions: messageReactions
    };

    const _reaction = reaction();
    let chosenReactionCount: ReactionCount | undefined;
    if(_reaction) {
      const reactionCount = messageReactions.results.find((reactionCount) => reactionsEqual(reactionCount.reaction, _reaction));
      if(reactionCount) {
        chosenReactionCount = reactionCount;
        reactionCount.chosen_order = 0;
      }
    }

    previousLock?.remove();
    element.update(reactionsContext);

    if(chosenReactionCount && _reaction) {
      const reactionElement = element.getSorted().find((element) => reactionsEqual(element.reactionCount.reaction, _reaction));
      if(reactionElement) {
        fastSmoothScroll({
          container: reactionsScrollableDiv,
          element: reactionElement,
          position: 'center',
          axis: 'x'
        });
      }
    }

    const premium = isPremium();
    element.classList.toggle('is-locked', !premium);
    if(!premium) {
      const icon: Icon = 'premium_lock';
      const reaction = ReactionElement.create();
      reaction.init(ReactionLayoutType.Tag, createMiddleware().get());
      reaction.reactionCount = {
        _: 'reactionCount',
        count: 1,
        reaction: icon as any
      };
      reaction.setCanRenderAvatars(false);
      reaction.renderCounter(undefined, i18n('Unlock'));
      reaction.classList.add('reaction-tag-lock');

      const allReactionsSticker = document.createElement('div');
      allReactionsSticker.classList.add('reaction-sticker', 'reaction-sticker-icon');
      allReactionsSticker.append(Icon(icon));
      reaction.lastElementChild?.before(allReactionsSticker);

      element.prepend(reaction);
      return reaction;
    }
  });

  createEffect(() => {
    if(props.peerId !== rootScope.myId) {
      setReactionsElement();
      setSavedReactionTags();
      return;
    }

    const realMiddleware = createMiddleware().get();
    const middlewareHelper = getMiddleware();
    onCleanup(() => {
      setTimeout(() => {
        middlewareHelper.destroy();
      }, 400);
    });
    const reactionsElement = ReactionsElement.create();
    reactionsElement.init({
      context: {peerId: props.peerId, mid: 0, reactions: tagsToMessageReactions([])},
      type: ReactionLayoutType.Block,
      middleware: middlewareHelper.get(),
      forceCounter: true
    });
    reactionsElement.classList.remove('has-no-reactions');
    reactionsElement.classList.add('topbar-search-left-reactions');

    const detach = attachClickEvent(reactionsElement, (e) => {
      const reactionElement = findUpClassName(e.target, 'reaction-tag') as ReactionElement;
      if(!reactionElement) {
        return;
      }

      if(!isPremium()) {
        hotReloadGuard.showPremiumPopup({feature: 'saved_tags'});
        return;
      }

      const {reactionCount} = reactionElement;
      const {reaction} = reactionCount;
      setReaction((prev) => {
        if(prev && reactionsEqual(prev, reaction)) {
          return;
        }

        return reaction;
      });

      placeCaretAtEnd(inputSearch.input);
    }, {cancelMouseDown: true});
    onCleanup(detach);

    const get = () => {
      rootScope.managers.appReactionsManager.getSavedReactionTags(props.threadId).then((tags) => {
        if(!realMiddleware()) {
          return;
        }

        setReactionsElement(reactionsElement);
        setSavedReactionTags(tags);
      });
    };

    get();
    rootScope.addEventListener('saved_tags_clear', get);
    onCleanup(() => {
      rootScope.removeEventListener('saved_tags_clear', get);
    });
  });

  let first = true;
  createEffect(on(
    reaction,
    (reaction) => {
      if(first) {
        first = false;

        if(!reaction) {
          return;
        }
      }

      deferSideEffect(() => {
        hotReloadGuard.appImManager.chat.setMessageId({
          savedReaction: reaction ? [reaction as Reaction.reactionCustomEmoji | Reaction.reactionEmoji] : undefined
        });
      });
    }
  ));

  onCleanup(() => {
    if(!reaction()) {
      return;
    }

    deferSideEffect(() => {
      // * the search ends with its chat left too: the one open by now has no tag of ours to drop
      if(hotReloadGuard.appImManager.chat !== chat || isChatLeft()) {
        return;
      }

      chat.setMessageId({
        lastMsgId: undefined,
        lastMsgPeerId: undefined,
        mediaTimestamp: undefined,
        savedReaction: undefined
      });
    });
  });

  onCleanup(() => {
    if(hotReloadGuard.appImManager.chat.type !== ChatType.Search) {
      return;
    }

    updateChatSearchContext(undefined, undefined);
  });

  createEffect(() => {
    inputSearch.setArrowBack(isSmallScreen());
    if(!isSmallScreen()) {
      return;
    }

    props.chat.topbar.container.classList.add('is-searching-mobile');
    subscribeOn(inputSearch.input)('input', () => {
      if(!choosingSender() && !(searchType() && inputSearch.value.startsWith('#'))) {
        setShowingSmallResults(false);
      }
    });

    const index = () => whichMessage(target());

    const footerElement = SearchFooter({
      index,
      count: totalCount,
      filterButtons: <>{pickDateBtn}<Show when={!filteringSender()}>{pickUserBtn}</Show></>,
      resultsShown: shouldShowResults,
      onToggle: () => {
        setShowingSmallResults((prev) => !prev);
      },
      choosingSender
    }) as HTMLElement;

    const resultsElement = SearchMobileResults({
      scrollable
    }) as HTMLElement;

    const topElement = SearchMobileTop({
      reactionsScrollable,
      searchTypesScrollable,
      hasReactions: () => !!calculateReactionsHeight(),
      hasSearchTypes: () => !!calculateSearchTypesHeight()
    }) as HTMLElement;

    SearchMobileButtons({
      index,
      count: totalCount,
      chat: props.chat,
      onArrowButtonClick
    });

    const onShowingSmallResultsChange = (value = showingSmallResults()) => {
      props.chat.bubbles.container.classList.toggle('search-results-active', value);
      props.chat.bubbles.updateGoDownVisibility();
      resultsElement.classList.toggle('active', value);
    };

    const onTopActive = (value?: boolean) => {
      value ??= !!(calculateReactionsHeight() || calculateSearchTypesHeight());
      props.chat.topbar.container.classList.toggle('search-top-active', value);
      resultsElement.classList.toggle('search-top-active', value);
      if(value) container.after(topElement);
      else topElement.remove();
    };

    createEffect(() => onShowingSmallResultsChange());
    createEffect(() => onTopActive());

    createEffect(() => setShowingSmallResults(choosingSender()));

    onCleanup(() => {
      props.chat.topbar.container.classList.remove('is-searching-mobile');
      footerElement.remove();
      setShowingSmallResults(false);
      onShowingSmallResultsChange();
      onTopActive(false);

      setTimeout(() => {
        resultsElement.remove();
      }, 400);
    });

    props.chat.input.chatInput.before(resultsElement, footerElement);
  });

  const calculateResultsHeight = createMemo(() => {
    if(!shouldShowResults()) {
      return 0;
    }

    const length = count();
    if(length === undefined && !isHashtag()) {
      return 0;
    }

    const paddingVertical = 8 * 2;
    let height: number;
    if(!length) {
      height = MIN_HEIGHT;
    } else if(list()?.type === 'senders') {
      height = 1 + paddingVertical + length * 48;
    } else {
      height = 1 + paddingVertical + length * 56;
    }

    if(publicStories()) {
      height += 56;
    }

    return Math.min(MAX_HEIGHT, height);
  });

  const calculateReactionsHeight = createMemo(() => {
    if(!isActive()) {
      return 0;
    }

    return shouldShowReactions() ? 61 : 0;
  });

  const calculateSearchTypesHeight = createMemo(() => {
    if(!isActive()) {
      return 0;
    }

    return shouldShowSearchTypes() ? 61 : 0;
  });

  const pickUserBtn = props.canFilterSender && (
    <ButtonIconTsx
      class={classNames(!isSmallScreen() && 'topbar-search-right-filter-button')}
      icon="newprivate"
      aria-label={I18n.format('Search.Member', true)}
      ref={(element) => {
        const detach = attachClickEvent(element, (e) => {
          cancelEvent(e);
          chooseSender();
        }, {cancelMouseDown: true});
        onCleanup(detach);
      }}
    />
  );

  const pickDateBtn = props.onDatePick && (
    <ButtonIconTsx
      icon="calendar"
      aria-label={I18n.format('JumpToDate', true)}
      onClick={() => {
        if(!props.onDatePick) return;
        showDatePickerPopup({
          initDate: new Date(),
          onPick: (timestamp) => {
            // on a phone the list covers the chat that jumps
            setShowingSmallResults(false);
            props.onDatePick?.(timestamp);
          }
        });
      }}
    />
  );

  let scrollableDiv!: HTMLDivElement;
  const scrollable = (
    <Scrollable
      ref={scrollableDiv}
      class={!isSmallScreen() ? 'topbar-search-left-results topbar-search-left-collapsable' : undefined}
      style={!isSmallScreen() && calculateResultsHeight() ? {height: calculateResultsHeight() + 'px'} : undefined}
      onScrolledBottom={() => {
        loadMore()?.();
      }}
    >
      {!isSmallScreen() && <div class="topbar-search-left-delimiter"></div>}
      <Animated type="cross-fade" onAfterExit={releaseListRows}>
        {list()?.element}
      </Animated>
    </Scrollable>
  );

  let reactionsScrollableDiv!: HTMLDivElement;
  const reactionsScrollable = (
    <Scrollable axis="x" ref={reactionsScrollableDiv} class="topbar-search-left-reactions-scrollable">
      <div class="topbar-search-left-reactions-padding"></div>
      {reactionsElement()}
      <div class="topbar-search-left-reactions-padding"></div>
    </Scrollable>
  );

  let searchTypesScrollableDiv!: HTMLDivElement;
  const searchTypesScrollable = (
    <Scrollable axis="x" ref={searchTypesScrollableDiv} class="topbar-search-left-reactions-scrollable">
      <div class="topbar-search-left-reactions-padding"></div>
      <div class="topbar-search-left-search-types" ref={(element) => onCleanup(attachTabList(element))}>
        {SEARCH_TYPES.map((type) => (<SearchTypeEntity type={type} />))}
      </div>
      <div class="topbar-search-left-reactions-padding"></div>
    </Scrollable>
  );

  let container!: HTMLDivElement;
  return (
    <div ref={container} class="topbar-search-container">
      <div
        class={classNames('topbar-search-left-container', isActive() && 'is-focused')}
      >
        <div class="topbar-search-left-background">
        </div>
        {inputSearch.container}
        {!isSmallScreen() && (
          <div
            class="topbar-search-left-reactions-container topbar-search-left-collapsable"
            style={calculateReactionsHeight() ? {height: calculateReactionsHeight() + 'px'} : undefined}
          >
            <div class="topbar-search-left-delimiter"></div>
            {reactionsScrollable}
          </div>
        )}
        {!isSmallScreen() && (
          <div
            class="topbar-search-left-reactions-container topbar-search-left-collapsable"
            style={calculateSearchTypesHeight() ? {height: calculateSearchTypesHeight() + 'px'} : undefined}
          >
            <div class="topbar-search-left-delimiter"></div>
            {searchTypesScrollable}
          </div>
        )}
        {!isSmallScreen() && scrollable}
      </div>
      {!isSmallScreen() && (
        <div class="topbar-search-right-container">
          {pickUserBtn && (
            <div class={classNames('topbar-search-right-filter', (filteringSender() || isHashtag()) && 'is-hidden')}>
              {pickUserBtn}
            </div>
          )}
          {pickDateBtn && (
            <div class={classNames('topbar-search-right-filter', isHashtag() && 'is-hidden')}>
              {pickDateBtn}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
