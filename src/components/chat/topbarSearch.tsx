import type {ReactionsContext} from '@appManagers/appReactionsManager';
import type {RequestHistoryOptions} from '@appManagers/appMessagesManager';
import {createEffect, createSignal, onCleanup, JSX, createMemo, onMount, on, untrack, batch, Accessor, Show} from 'solid-js';
import Modes from '@config/modes';
import InputSearch from '@components/inputSearch';
import {ButtonIconTsx} from '@components/buttonIconTsx';
import classNames from '@helpers/string/classNames';
import showDatePickerPopup from '@components/popups/datePicker';
import rootScope, {BroadcastEvents} from '@lib/rootScope';
import apiManagerProxy from '@lib/apiManagerProxy';
import {ChannelsChannelParticipants, Message, MessageReactions, Reaction, ReactionCount, SavedReactionTag} from '@layer';
import getPeerId from '@appManagers/utils/peers/getPeerId';
import placeCaretAtEnd from '@helpers/dom/placeCaretAtEnd';
import {createLoadableList} from '@helpers/solid/createLoadableList';
import {Middleware, MiddlewareHelper, getMiddleware} from '@helpers/middleware';
import {NULL_PEER_ID} from '@appManagers/constants';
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
import {wrapSolidComponent} from '@helpers/solid/wrapSolidComponent';
import wrapPeerTitle from '@components/wrappers/peerTitle';
import getParticipantPeerId from '@appManagers/utils/chats/getParticipantPeerId';
import {avatarNew} from '@components/avatarNew';
import getPeerActiveUsernames from '@appManagers/utils/peers/getPeerActiveUsernames';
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
import getHistoryStorageKey, {getHistoryStorageType} from '@appManagers/utils/messages/getHistoryStorageKey';
import {ScreenSize, useMediaSizes} from '@helpers/mediaSizes';
import ButtonCorner from '@components/buttonCorner';
import deferSideEffect from '@helpers/solid/deferSideEffect';
import A11yButton from '@components/a11yButton';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';

type SearchType = RequestHistoryOptions['hashtagType'];
const SEARCH_TYPES: SearchType[] = ['this', 'my', 'public'];
const DEFAULT_SEARCH_TYPE: SearchType = undefined;
const STORIES_AVATAR_SIZE = 30;
const STORIES_ROW_CLASS = 'topbar-search-left-stories';

// * a result's place among the messages found: the row of public stories goes before them
const whichMessage = (target: Element) => {
  const idx = whichChild(target);
  return idx > 0 && target.parentElement.firstElementChild.classList.contains(STORIES_ROW_CLASS) ? idx - 1 : idx;
};

type LoadOptions = {
  middleware: Middleware,
  /** what the rendered rows live by: the list they go in, which outlives its search on screen */
  rowsMiddleware: Middleware,
  peerId: PeerId,
  threadId: number,
  monoforumThreadId: PeerId,
  query: string,
  fromPeerId?: PeerId,
  reaction?: Reaction,
  searchType?: SearchType
};

const renderHistoryResult = ({rowsMiddleware, peerId, fromSavedDialog, messages, query, searchType/* , fromPeerId */}: LoadOptions & {fromSavedDialog: boolean, messages: (Message.message | Message.messageService)[]}) => {
  const promises = messages.map(async(message) => {
    const fromPeerId = message.fromId;
    const loadPromises: Promise<any>[] = [];
    const {dom} = hotReloadGuard.appDialogsManager.addDialogAndSetLastMessage({
      peerId: fromSavedDialog ? rootScope.myId : (fromPeerId || peerId),
      container: false,
      avatarSize: 'abitbigger',
      meAsSaved: searchType === 'my',
      message,
      query,
      // noIcons: this.noIcons,
      wrapOptions: {
        middleware: rowsMiddleware
      },
      loadPromises,
      threadId: fromSavedDialog ? ((message as Message.message).saved_peer_id ? getPeerId((message as Message.message).saved_peer_id) : rootScope.myId) : undefined,
      autonomous: true
    });

    await Promise.all(loadPromises);
    return dom.containerEl;
  });

  return Promise.all(promises);
};

export const createSearchLoader = (options: LoadOptions) => {
  const {middleware, peerId, threadId, query, fromPeerId, reaction, searchType, monoforumThreadId} = options;
  const fromSavedDialog = !!(peerId === rootScope.myId && threadId);
  const searchOptions: RequestHistoryOptions = {
    peerId: searchType === 'this' || !searchType ? peerId : NULL_PEER_ID,
    threadId: searchType === 'this' || !searchType ? threadId : undefined,
    monoforumThreadId,
    query,
    inputFilter: {_: 'inputMessagesFilterEmpty'},
    limit: 30,
    fromPeerId,
    savedReaction: reaction ? [reaction as Reaction.reactionEmoji] : undefined,
    isPublicHashtag: searchType === 'public',
    isCacheableSearch: !!searchType,
    hashtagType: searchType
  };

  // * once for the search, held by it: a page loaded on a scroll has no owner to give a release to, and kept the
  // * found list in the worker for good, so the same search later came back from it with nothing found since
  const key = getHistoryStorageKey({type: getHistoryStorageType(searchOptions), ...searchOptions});
  rootScope.managers.appMessagesManager.toggleHistoryKeySubscription(key, true);
  onCleanup(() => {
    rootScope.managers.appMessagesManager.toggleHistoryKeySubscription(key, false);
  });

  // * one page at a time, and again after one that failed, is the list's own (createLoadableList): a flag of the loader's
  // * own stayed set after a refused page, and no page came any more until the query changed
  let lastMessage: Message.message | Message.messageService, nextRate: number;
  const loadMore = async() => {
    const requestHistoryOptions: RequestHistoryOptions = {
      ...searchOptions,
      offsetId: lastMessage?.mid || 0,
      offsetPeerId: lastMessage?.peerId || NULL_PEER_ID,
      nextRate
    };

    const result = await rootScope.managers.appMessagesManager.getHistory(requestHistoryOptions);
    if(!middleware()) {
      return;
    }

    let messages: Message.message[];
    if(result.messages) {
      messages = result.messages as Message.message[];
      nextRate = result.nextRate;
    } else {
      messages = result.history.map((mid) => apiManagerProxy.getMessageByPeer(peerId, mid)) as Message.message[];
    }

    // * a page with nothing in it is the end: a search of all chats (a hashtag in my messages or in public posts) has
    // * no offset for the worker to mark its last page by, and the page after it asked from the start again
    const isPageEmpty = !messages.length;

    // * a mid can have no message behind it (deleted, or a synthetic bound), skip such holes
    messages = messages.filter(Boolean);

    const rendered = await renderHistoryResult({...options, fromSavedDialog, messages});
    if(!middleware()) {
      return;
    }

    setF((value) => {
      value.count = result.count;
      value.values.push(...messages);
      lastMessage = messages[messages.length - 1];
      if(result.isEnd.top || isPageEmpty) {
        value.loadMore = undefined;
      }

      value.rendered.push(...rendered);
      return value;
    });
  };

  const [f, setF] = createLoadableList<Message.message | Message.messageService>({loadMore});
  return f;
};

export const createParticipantsLoader = (options: LoadOptions) => {
  const {middleware, rowsMiddleware, peerId, query} = options;
  // * one page at a time is the list's own, as for the messages above
  let offset = 0;
  const loadMore = async() => {
    const result = await rootScope.managers.appProfileManager.getParticipants({
      id: peerId.toChatId(),
      filter: {_: 'channelParticipantsSearch', q: query},
      limit: 30,
      offset,
      forMessagesSearch: true
    });
    if(!middleware()) {
      return;
    }

    const peerIds = result.participants.map(getParticipantPeerId);
    const promises = peerIds.map(async(peerId) => {
      const title = await wrapPeerTitle({peerId});
      const peer = apiManagerProxy.getPeer(peerId);
      const username = getPeerActiveUsernames(peer)[0];
      const size = 40;
      const avatar = avatarNew({peerId, size, middleware: rowsMiddleware});
      const row = wrapSolidComponent(() => (
        <RowTsx clickable class="topbar-search-left-sender">
          <RowTsx.Title>
          <span>
            <b>{title}</b> {username && <span class="secondary">{`@${username}`}</span>}
          </span>
          </RowTsx.Title>
          <RowTsx.Media size="40">{avatar.node}</RowTsx.Media>
        </RowTsx>
      ), rowsMiddleware);
      await avatar.readyThumbPromise;

      return row;
    });

    const rendered = await Promise.all(promises);
    if(!middleware()) {
      return;
    }

    setF((value) => {
      value.count = (result as ChannelsChannelParticipants.channelsChannelParticipants).count ?? peerIds.length;
      const newLength = value.values.push(...peerIds);
      offset = newLength;
      if(newLength >= value.count) {
        value.loadMore = undefined;
      }

      value.rendered.push(...rendered);
      return value;
    });
  };

  const [f, setF] = createLoadableList<PeerId>({loadMore});
  return f;
};

function SearchFooter(props: {
  index: () => number,
  count: () => number,
  pickUserBtn: JSX.Element,
  pickDateBtn: JSX.Element,
  resultsShown: () => boolean,
  onToggle: () => void,
  choosingSender: () => boolean
}) {
  return (
    <div class={classNames('chat-search-footer', props.choosingSender() && 'hide')}>
      <div class="chat-search-footer-left">
        {props.pickDateBtn}
        {props.pickUserBtn}
        <span
          class={classNames('chat-search-footer-count', props.count() === undefined && 'hide')}
          role="status"
          aria-live="polite"
        >
          {
            props.count() === 0 ?
              i18n('NoResult') :
              props.resultsShown() ? i18n('messages', [props.count()]) : i18n('Of', [props.index() + 1, props.count()])
          }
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
  count: () => number,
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
        return props.index() === props.count() - 1;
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
  filterPeerId: Accessor<PeerId>,
  canFilterSender?: boolean,
  query?: Accessor<string>,
  reaction?: Accessor<Reaction>,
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
  const [target, setTarget] = createSignal<HTMLElement>(undefined, {equals: false});
  const [filteringSender, setFilteringSender] = createSignal<boolean>(false);
  const [filterPeerId, setFilterPeerId] = createSignal<PeerId>();
  const [senderInputEntity, setSenderInputEntity] = createSignal<HTMLElement>();
  const [savedReactionTags, setSavedReactionTags] = createSignal<SavedReactionTag[]>(undefined, {equals: false});
  const [reactionsElement, setReactionsElement] = createSignal<ReactionsElement>();
  const [reaction, setReaction] = createSignal<Reaction>(undefined, {equals: false});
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
  const isActive = createMemo(() => isSmallScreen() || shouldShowReactions()/*  || shouldShowSearchTypes() */ || shouldShowResults());
  const isPremium = usePremium();

  if(props.onActive) {
    createEffect(() => {
      props.onActive(isActive(), shouldShowReactions(), isSmallScreen());
    });

    onCleanup(() => {
      props.onActive(false, false, isSmallScreen());
    });
  }

  createEffect(() => {
    props.onValueChange?.(value());
  });

  // * full search replacement
  createEffect(() => {
    inputSearch.onChange(inputSearch.value = props.query());
    setFilteringSender(!!props.filterPeerId());
    setFilterPeerId(props.filterPeerId());
    setReaction(props.reaction());

    onMount(() => {
      placeCaretAtEnd(inputSearch.input);
    });
  });

  // * list navigation
  createEffect(() => {
    const {element} = shouldHaveListNavigation() || {};
    if(!element) {
      return;
    }

    const list = element.querySelector<HTMLElement>('.topbar-search-left-results-list');
    const activeClassName = 'menu-open';
    const el = list.querySelector(`.${activeClassName}`);
    el && el.classList.remove(activeClassName);
    // * Enter still goes to the first message found, lit as before: the row of stories over it is a key up away
    const firstMessage = !untrack(target) && list.querySelector(`:scope > :not(.${STORIES_ROW_CLASS})`);
    firstMessage && firstMessage.classList.add(activeClassName);
    const {detach} = attachListNavigation({
      list,
      type: 'y',
      onSelect: (target) => {
        const shouldBlur = !!(!filteringSender() || filterPeerId());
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
        !!value.trim(); // skip debounce for hashtag
    },
    arrowBack: isSmallScreen()
  });
  inputSearch.container.classList.add('topbar-search-input-container');
  inputSearch.input.classList.add('topbar-search-input');
  const onKeyDown = (e: KeyboardEvent) => {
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

  const hashWidth = getTextWidth('#', FontFull);
  const fromText = I18n.format('Search.From', true) + ' ';
  const fromWidth = getTextWidth(fromText, FontFull);
  const fromSpan = (<span class={classNames('topbar-search-input-from', shouldShowFromPlaceholder() && 'is-visible')}>{fromText}</span>);
  inputSearch.container.append(fromSpan as HTMLElement);
  createEffect<HTMLElement>((_element) => {
    const filtering = filteringSender();
    const _isHashtag = isHashtag();
    if(_element) {
      _element.classList.remove('scale-in');
      void _element.offsetWidth;
      _element.classList.add('scale-out');
      setTimeout(() => {
        _element.remove();
      }, 200);
    }

    const element = senderInputEntity();
    if(element) {
      element.classList.add('topbar-search-input-entity', 'scale-in');
      const detach = attachClickEvent(element, (e) => {
        cancelEvent(e);
        if(_isHashtag) {
          setSearchType();
        } else {
          setFilterPeerId();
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

  // * keep placeholder while input is empty
  createEffect(() => {
    inputSearch.container.classList.toggle('show-placeholder', /* !value() ||  */lookingHashtag() === '');
  });

  const PeerEntity = (props: {
    peerId?: PeerId | string,
    fallbackIcon?: Icon,
    title?: HTMLElement,
    active?: Accessor<boolean>,
    /** ARIA role for the entity element (e.g. 'tab' for the search-type strip). */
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

    if(props.active !== undefined) {
      createEffect(() => {
        const active = props.active();
        entity.element.classList.toggle('active', active);
        // Single-select strip: expose selection state to AT.
        entity.element.setAttribute('aria-selected', '' + active);
      });
    }

    if(props.onClick) {
      if(!props.role) ensureButtonSemantics(entity.element);

      const detach = attachClickEvent(entity.element, (e) => {
        cancelEvent(e);
        props.onClick();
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

  // * handle sender or search type entity
  createEffect(async() => {
    const peerId = filterPeerId();
    const _searchType = searchType();
    const middleware = createMiddleware().get();
    let element: HTMLElement;
    if(peerId || _searchType) {
      element = await new Promise((resolve) => {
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
        } else {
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
    // let _target = scrollableDiv.querySelector<HTMLElement>('.active');
    let _target = target();
    if(!_target) {
      _target = scrollableDiv.querySelector<HTMLElement>('.chatlist-chat');
      setTarget(_target);
      return;
    }

    if(direction === 'down') {
      _target = _target.previousElementSibling as HTMLElement;
    } else {
      _target = _target.nextElementSibling as HTMLElement;
    }

    if(!_target || !_target.classList.contains('chatlist-chat')) {
      return;
    }

    // set scroll position to center
    const top = _target.offsetTop;
    const clientHeight = MAX_HEIGHT;
    scrollableDiv.scrollTop = top - clientHeight / 2 + _target.clientHeight / 2;

    setTarget(_target);
  };

  const ArrowButton = ({direction}: {direction: 'up' | 'down'}) => {
    return (
      <ButtonIconTsx
        icon={direction}
        aria-label={I18n.format(direction === 'up' ? 'Chat.Search.PreviousResult' : 'Chat.Search.NextResult', true)}
        class={classNames(
          'input-search-part',
          'topbar-search-input-arrow',
          (!count() || (filteringSender() && !filterPeerId())) && 'hide'
        )}
        noRipple
        // Safe to opt into the tab order: the only hidden state is the `hide`
        // class above, which is `display: none !important`, so it leaves the DOM
        // focus order entirely while hidden.
        tabIndex={Modes.a11y ? 0 : undefined}
        onClick={() => {
          onArrowButtonClick(direction);
        }}
      />
    );
  };

  const b = inputSearch.clearBtn.previousSibling;
  let inputSearchTools: HTMLDivElement;
  (<div ref={inputSearchTools} class="topbar-search-input-tools">
    {!isSmallScreen() && (
      <>
        <ArrowButton direction="up" />
        <ArrowButton direction="down" />
      </>
    )}
    {inputSearch.clearBtn}
  </div>);
  b.after(inputSearchTools);

  const updateChatSearchContext = (searchType: SearchType, query: string) => {
    hotReloadGuard.appImManager.chat.setMessageId({
      query: searchType && query || undefined,
      isPublicHashtag: searchType === 'public' || undefined,
      isCacheableSearch: !!searchType || undefined,
      inputFilter: query && searchType ? {_: 'inputMessagesFilterEmpty'} : undefined,
      type: query && searchType ? ChatType.Search : props.chatType,
      hashtagType: searchType
    });
  };

  // * search
  createEffect<Partial<{searchType: SearchType, query: string}>>((prev) => {
    if(props.noList) return;

    prev ||= {};
    const {peerId, threadId} = props;
    const query = value();
    const fromPeerId = filterPeerId();
    const isSender = choosingSender();
    const middleware = createMiddleware().get();
    const isEmptyQuery = !query.trim() || query === '#';
    const _isHashtag = isHashtag();
    const _reaction = !isSender && reaction();
    const _searchType = searchType();

    // * reset search if it's not a hashtag anymore
    if(_searchType && !query) {
      setSearchType();
      updateChatSearchContext(undefined, undefined);
      return;
    }

    setLoadMore(() => undefined as any);
    setMessages();
    setSendersPeerIds();
    setTarget();
    setPublicStories();

    // * a hashtag looked for in public posts finds the public stories with it too, as a row over the posts
    if(_isHashtag && _searchType === 'public' && !isEmptyQuery) {
      rootScope.managers.appStoriesManager.searchStories({hashtag: query, offset: '', limit: 3}).then((found) => {
        const count = found.nextOffset ? Math.max(found.count, found.stories.length) : found.stories.length;
        if(middleware() && count) {
          setPublicStories({hashtag: query, count, peerIds: [...new Set(found.stories.map(({peerId}) => peerId))]});
        }
      }, noop);
    }

    // * a list that never made it to the screen goes with its search, a shown one by `releaseListRows`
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

    let ref: HTMLDivElement;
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
              <RowTsx.Subtitle>{i18n('HashtagStoriesFoundSubtitle', [found().hashtag])}</RowTsx.Subtitle>
            </RowTsx>
          )}</Show>
          {!isEmpty() && loader().rendered}
        </div>
        {isEmpty() ? (
          <div class="topbar-search-left-results-empty">
            {_isHashtag && (count() === undefined ?
              i18n('Search.HelpHashtag') :
              i18n('Search.EmptyHashtag', [wrapEmojiText(stringMiddleOverflow(query, 18))]))}
            {!_isHashtag && (fromPeerId ?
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
      if(first) {
        inputSearch.toggleLoading(false);
        shown = true;
        listsRows.set(ref, rowsMiddlewareHelper);
        setList({element: ref, type: isSender ? 'senders' : 'messages'});
        scrollableDiv.scrollTop = 0;
        first = false;

        // * jump to first target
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
    untrack(() => loader().loadMore());
    return current;
  });

  // * handle target change to jump to message
  createEffect(
    on(
      target,
      (target) => {
        const idx = whichChild(target);
        if(idx === -1) {
          return;
        }

        if(target.classList.contains(STORIES_ROW_CLASS)) {
          openStoriesSearch({hashtag: publicStories().hashtag});
          return;
        }

        if(choosingSender()) {
          const peerId = sendersPeerIds()[idx];
          batch(() => {
            setFilterPeerId(peerId);
            inputSearch.onChange(inputSearch.value = '');
          });
          return;
        }

        const previousActive = target.parentElement.querySelector('.active');
        if(previousActive) {
          previousActive.classList.remove('active');
        }

        target.classList.add('active');

        setShowingSmallResults(false);

        const message = messages()[whichMessage(target)];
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

  // * render saved reaction tags
  createEffect<HTMLElement>((previousLock) => {
    const tags = savedReactionTags();
    const element = reactionsElement();
    if(!tags || !element) {
      return previousLock;
    }

    const reactionsContext: ReactionsContext = {
      ...element.getContext(),
      reactions: tagsToMessageReactions(tags)
    };

    // * set active
    const _reaction = reaction();
    let chosenReactionCount: ReactionCount;
    if(_reaction) {
      const reactionCount = reactionsContext.reactions.results.find((reactionCount) => reactionsEqual(reactionCount.reaction, _reaction));
      if(reactionCount) {
        chosenReactionCount = reactionCount;
        reactionCount.chosen_order = 0;
      }
    }

    previousLock?.remove();
    element.update(reactionsContext);

    if(chosenReactionCount) {
      const reactionElement = element.getSorted().find((element) => reactionsEqual(element.reactionCount.reaction, _reaction));
      fastSmoothScroll({
        container: reactionsScrollableDiv,
        element: reactionElement,
        position: 'center',
        axis: 'x'
      });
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
      reaction.lastElementChild.before(allReactionsSticker);

      element.prepend(reaction);
      return reaction;
    }
  });

  // * load saved reaction tags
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

    // * reactions listener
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
        if(reactionsEqual(prev, reaction)) {
          return;
        }

        return reaction;
      });

      placeCaretAtEnd(inputSearch.input);
    }, {cancelMouseDown: true});
    onCleanup(detach);

    const get = () => {
      rootScope.managers.appReactionsManager.getSavedReactionTags(props.threadId).then((tags) => {
        // await pause(1000);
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

  // * handle reaction changing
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

  // * reset reaction on close
  onCleanup(() => {
    if(!reaction()) {
      return;
    }

    deferSideEffect(() => {
      hotReloadGuard.appImManager.chat.setMessageId({
        lastMsgId: undefined,
        lastMsgPeerId: undefined,
        mediaTimestamp: undefined,
        savedReaction: undefined
      });
    });
  });

  // * reset search on close
  onCleanup(() => {
    if(hotReloadGuard.appImManager.chat.type !== ChatType.Search) {
      return;
    }

    updateChatSearchContext(undefined, undefined);
  });

  // * mobile search
  createEffect(() => {
    inputSearch.setArrowBack(isSmallScreen());
    if(!isSmallScreen()) {
      return;
    }

    props.chat.topbar.container.classList.add('is-searching-mobile');

    const index = () => whichMessage(target());

    const footerElement = SearchFooter({
      index,
      count: totalCount,
      pickUserBtn,
      pickDateBtn,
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

    createEffect(() => {
      if(choosingSender()) {
        setShowingSmallResults(true);
      } else if(!filteringSender()) {
        setShowingSmallResults(false);
      }
    });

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
    } else if(list().type === 'senders') {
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
          inputSearch.onChange(inputSearch.value = '');
          setFilteringSender(true);
          placeCaretAtEnd(inputSearch.input, true);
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
        showDatePickerPopup({
          initDate: new Date(),
          onPick: props.onDatePick
        });
      }}
    />
  );

  let scrollableDiv: HTMLDivElement;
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

  let reactionsScrollableDiv: HTMLDivElement;
  const reactionsScrollable = (
    <Scrollable axis="x" ref={reactionsScrollableDiv} class="topbar-search-left-reactions-scrollable">
      <div class="topbar-search-left-reactions-padding"></div>
      {reactionsElement()}
      <div class="topbar-search-left-reactions-padding"></div>
    </Scrollable>
  );

  let searchTypesScrollableDiv: HTMLDivElement;
  const searchTypesScrollable = (
    <Scrollable axis="x" ref={searchTypesScrollableDiv} class="topbar-search-left-reactions-scrollable">
      <div class="topbar-search-left-reactions-padding"></div>
      <div class="topbar-search-left-search-types" ref={(element) => onCleanup(attachTabList(element))}>
        {SEARCH_TYPES.map((type) => (<SearchTypeEntity type={type} />))}
      </div>
      <div class="topbar-search-left-reactions-padding"></div>
    </Scrollable>
  );

  let container: HTMLDivElement;
  return (
    <div ref={container} class="topbar-search-container">
      <div
        class={classNames('topbar-search-left-container', isActive() && 'is-focused')}
        // style={calculateHeight() ? {height: calculateHeight() + 'px'} : undefined}
      >
        <div class="topbar-search-left-background">
          {/* <div class="topbar-search-left-background-shadow"></div> */}
        </div>
        {inputSearch.container}
        {/* shouldShowReactions() &&  */!isSmallScreen() && (
          <div
            class="topbar-search-left-reactions-container topbar-search-left-collapsable"
            style={calculateReactionsHeight() ? {height: calculateReactionsHeight() + 'px'} : undefined}
          >
            <div class="topbar-search-left-delimiter"></div>
            {reactionsScrollable}
          </div>
        )}
        {/* shouldShowReactions() &&  */!isSmallScreen() && (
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
