import {Accessor, batch, createEffect, createMemo, createSignal, For, JSX, on, onCleanup, onMount, Show, untrack} from 'solid-js';
import {insert} from 'solid-js/web';
import PopupElement, {createPopup} from '@components/popups/indexTsx';
import {ChipTab, ChipTabs} from '@components/chipTabs';
import InputSearch from '@components/inputSearch';
import Scrollable from '@components/scrollable';
import ButtonMenuToggle from '@components/buttonMenuToggle';
import {ButtonMenuItemOptionsVerifiable} from '@components/buttonMenu';
import {DialogElement} from '@components/dialogElement';
import {processDialogElementForReaction} from '@components/popups/reactedList';
import {wrapStoryMedia} from '@components/stories/preview';
import {IconTsx} from '@components/iconTsx';
import ButtonTsx from '@components/buttonTsx';
import A11yButton from '@components/a11yButton';
import {PreloaderTsx} from '@components/putPreloader';
import {toastNew} from '@components/toast';
import wrapPeerTitle from '@components/wrappers/peerTitle';
import blockUserWithConfirmation, {unblockUser} from '@components/blockUser';
import confirmDeleteContacts from '@components/popups/deleteContacts';
import createContextMenu from '@helpers/dom/createContextMenu';
import findUpClassName from '@helpers/dom/findUpClassName';
import {handleTabKeyDown} from '@helpers/dom/tabList';
import formatNumber from '@helpers/number/formatNumber';
import {attachClickEvent} from '@helpers/dom/clickEvent';
import ensureButtonSemantics from '@helpers/dom/ensureButtonSemantics';
import createMiddleware from '@helpers/solid/createMiddleware';
import {ignoreCancelled} from '@helpers/middleware';
import classNames from '@helpers/string/classNames';
import {getServerTime} from '@stores/serverTime';
import {StoryItem} from '@layer';
import type {StoryInteraction, StoryInteractionsList} from '@appManagers/appStoriesManager';
import apiManagerProxy from '@lib/apiManagerProxy';
import rootScope from '@lib/rootScope';
import I18n, {i18n, LangPackKey} from '@lib/langPack';
import {AppManagers} from '@lib/managers';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import Modes from '@config/modes';
import usePremium from '@stores/premium';
import usePremiumFeaturesHidden from '@stores/premiumFeaturesHidden';
import styles from '@components/popups/storyViewers.module.scss';

type ListMode = 'all' | 'contacts';
type SortMode = 'reactions' | 'reposts' | 'recent';

const LOAD_COUNT = 50;
const MIN_VIEWS_TO_FILTER = 20;
const MIN_TO_SORT = 10;
const VIEWERS_EXPIRE_PERIOD = 86400;

const SORT_ICONS: {[key in SortMode]: Icon} = {
  reactions: 'reactions',
  reposts: 'storyrepost',
  recent: 'recent'
};

const SORT_TEXTS: {[key in SortMode]: LangPackKey} = {
  reactions: 'SortByReactions',
  reposts: 'SortByReposts',
  recent: 'SortByTime'
};

export type StoryViewersPopupOptions = {
  peerId: PeerId,
  storyId: number,
  stories?: Accessor<StoryItem[]>,
  onStoryChange?: (storyId: number) => void,
  onOpenPeer: (peerId: PeerId) => void,
  onOpenStory: (peerId: PeerId, storyId: number) => void,
  onOpenMessage: (peerId: PeerId, mid: number) => void,
  onClose?: () => void
};

export default async function showStoryViewersPopup(options: StoryViewersPopupOptions) {
  const {peerId, storyId} = options;
  const managers = bindManagersToSession(rootScope.managers);
  const isUser = peerId.isUser();
  const [story, appConfig] = await Promise.all([
    managers.appStoriesManager.getStoryById(peerId, storyId),
    apiManagerProxy.getAppConfig()
  ]).catch((): [undefined, undefined] => [undefined, undefined]);
  if(!story) {
    options.onClose?.();
    return;
  }

  const expirePeriod = appConfig?.story_viewers_expire_period ?? VIEWERS_EXPIRE_PERIOD;
  createPopup(() => (
    <StoryViewers
      {...options}
      managers={managers}
      isUser={isUser}
      story={story}
      expirePeriod={expirePeriod}
    />
  ));
}

function StoryViewers(props: StoryViewersPopupOptions & {
  managers: AppManagers,
  isUser: boolean,
  story: StoryItem.storyItem,
  expirePeriod: number
}) {
  const {managers, isUser, peerId} = props;
  const premium = usePremium();
  const premiumFeaturesHidden = usePremiumFeaturesHidden();
  const [show, setShow] = createSignal(false);
  const [story, setStory] = createSignal(props.story, {equals: false});
  const [chosenListMode, setListMode] = createSignal<ListMode>('all');
  const defaultSortMode: SortMode = isUser ? 'reactions' : 'reposts';
  const [chosenSortMode, setSortMode] = createSignal<SortMode>(defaultSortMode);
  const [typedQuery, setQuery] = createSignal('');
  const [list, setList] = createSignal<StoryInteractionsList>();
  const [items, setItems] = createSignal<StoryInteraction[]>([]);
  const [isEnd, setIsEnd] = createSignal(false);
  const [overrides, setOverrides] = createSignal<Map<PeerId, {blocked?: boolean, blockedMyStoriesFrom?: boolean}>>(new Map());

  const storyId = createMemo(() => story().id);
  const listener = (event: {peerId: PeerId, story: StoryItem}) => {
    if(event.peerId === peerId && event.story.id === untrack(storyId) && event.story._ === 'storyItem') {
      setStory(event.story);
    }
  };
  rootScope.addEventListener('story_update', listener);
  onCleanup(() => rootScope.removeEventListener('story_update', listener));

  const views = () => story().views;
  const viewsExpired = createMemo(() => isUser && !premium() && getServerTime() > story().expire_date + props.expirePeriod);
  const reactionsOnly = () => viewsExpired() && !!views()?.reactions_count;
  const canFilter = () => isUser && !viewsExpired() && (views()?.views_count ?? 0) >= MIN_VIEWS_TO_FILTER;
  const showTabs = () => canFilter() && !!story().pFlags.public;
  const showSearch = canFilter;
  const showSort = () => {
    if(viewsExpired()) {
      return false;
    }

    if(isUser) {
      return (views()?.views_count ?? 0) >= MIN_VIEWS_TO_FILTER && (views()?.reactions_count ?? 0) >= MIN_TO_SORT;
    }

    return (list()?.count ?? 0) >= MIN_VIEWS_TO_FILTER && (views()?.forwards_count ?? 0) >= MIN_TO_SORT;
  };

  const listMode = createMemo(() => showTabs() ? chosenListMode() : 'all');
  const sortMode = createMemo(() => showSort() ? chosenSortMode() : defaultSortMode);
  const query = createMemo(() => showSearch() ? typedQuery() : '');

  let opened = false;
  const open = () => {
    if(!opened) {
      opened = true;
      setShow(true);
    }
  };

  let generation = 0, loading = false, nextOffset: string | undefined;
  const load = async(reset?: boolean) => {
    if(reset) {
      ++generation;
      loading = false;
      nextOffset = undefined;
    } else if(loading || untrack(isEnd)) {
      return;
    }

    const _generation = generation;
    if(viewsExpired() && !reactionsOnly()) {
      setItems([]);
      setIsEnd(true);
      open();
      return;
    }

    loading = true;
    let result: StoryInteractionsList | undefined;
    try {
      result = await (isUser ?
        managers.appStoriesManager.getStoryViewsList(peerId, untrack(storyId), {
          limit: LOAD_COUNT,
          offset: nextOffset,
          q: untrack(query),
          justContacts: untrack(listMode) === 'contacts',
          reactionsFirst: untrack(sortMode) === 'reactions'
        }) :
        managers.appStoriesManager.getStoryReactionsList(peerId, untrack(storyId), {
          limit: LOAD_COUNT,
          offset: nextOffset,
          forwardsFirst: untrack(sortMode) === 'reposts'
        }));
    } catch(err) {
      result = undefined;
    }

    if(_generation !== generation) {
      return;
    }

    loading = false;
    nextOffset = result?.nextOffset;
    setList(result);
    setItems((items) => [...(reset ? [] : items), ...(result?.items || [])]);
    setIsEnd(!nextOffset);
    open();
    queueMicrotask(() => scrollable.checkForTriggers());
  };

  const scrollable = new Scrollable(undefined);
  scrollable.container.classList.add(styles.scrollable);
  scrollable.onScrolledBottom = () => load();
  onCleanup(() => scrollable.destroy());

  const chatlist = hotReloadGuard.appDialogsManager.createChatList({dialogSize: 72});
  chatlist.classList.add(styles.list);

  createEffect(on([storyId, listMode, sortMode, query, viewsExpired], ([id], previous) => {
    scrollable.scrollPosition = 0;
    // * the ones who saw another story do not stand under this one while its own are loaded
    if(previous && previous[0] !== id) batch(() => {
      setItems([]);
      setList();
      setIsEnd(false);
    });
    load(true);
  }));

  const viewItems = () => items().filter((item) => item._ === 'view');
  const notAllRecorded = () => isUser &&
    isEnd() &&
    !query() &&
    listMode() === 'all' &&
    !reactionsOnly() &&
    !!viewItems().length &&
    viewItems().length < (list()?.viewsCount ?? views()?.views_count ?? 0);

  const openPremium = () => hotReloadGuard.showPremiumPopup({feature: 'stories'});

  let selecting = 0, requestedStoryId: number;
  const selectStory = async(id: number) => {
    if(id === (requestedStoryId ?? storyId())) {
      return;
    }

    requestedStoryId = id;
    const _selecting = ++selecting;
    props.onStoryChange?.(id);
    if(id === storyId()) {
      return;
    }

    const item = await managers.appStoriesManager.getStoryById(peerId, id);
    if(_selecting === selecting && item?._ === 'storyItem') {
      setStory(item);
    }
  };

  const stripStories = createMemo(() => (props.stories?.() || []).filter((item) => item._ === 'storyItem') as StoryItem.storyItem[]);
  const Strip = () => (
    <div
      class={styles.strip}
      role="tablist"
      onKeyDown={handleTabKeyDown}
    >
      <For each={stripStories()}>
        {(item, index) => {
          const selected = () => item.id === storyId();
          const {container} = wrapStoryMedia({
            peerId,
            storyItem: item,
            forPreview: true,
            noInfo: true,
            noAspecter: true,
            withPreloader: false,
            containerProps: {class: styles.stripMedia}
          });

          let element!: HTMLDivElement;
          createEffect(() => {
            if(selected()) {
              element.scrollIntoView({block: 'nearest', inline: 'nearest'});
            }
          });

          return (
            <div
              ref={element}
              role="tab"
              aria-selected={selected()}
              aria-label={I18n.format('Of', true, [index() + 1, stripStories().length])}
              tabIndex={Modes.a11y ? (selected() ? 0 : -1) : undefined}
              class={classNames(styles.stripItem, selected() && styles.active)}
              onClick={() => selectStory(item.id)}
            >
              {container}
              {item.views && item.views.views_count > 0 && (
                <span class={styles.stripViews} aria-hidden="true">
                  <IconTsx icon="eye1_filled" />
                  {formatNumber(item.views.views_count, 1)}
                </span>
              )}
            </div>
          );
        }}
      </For>
    </div>
  );

  const emptyStub = createMemo<{title?: LangPackKey, text: JSX.Element, premium?: boolean} | undefined>(() => {
    if(!isEnd() || items().length) {
      return;
    }

    if(query()) {
      return {text: i18n('NoResult')};
    }

    if(viewsExpired()) {
      return {
        text: [
          i18n('ExpiredViewsStub'),
          !premiumFeaturesHidden() && [document.createElement('br'), document.createElement('br'), i18n('ExpiredViewsStubPremiumDescription')]
        ].flat().filter(Boolean) as JSX.Element,
        premium: !premiumFeaturesHidden()
      };
    }

    if(listMode() === 'contacts') {
      return {text: i18n('NoContactsViewed')};
    }

    if(isUser && views()?.views_count) {
      return {title: 'ServerErrorViewersTitle', text: i18n('ServerErrorViewers')};
    }

    return isUser ?
      {title: 'NoViews', text: i18n('NoViewsStub')} :
      {title: 'NoReactions', text: i18n('NoReactionsStub')};
  });

  const itemsByElement = new WeakMap<HTMLElement, StoryInteraction>();
  const getState = (item: Extract<StoryInteraction, {_: 'view'}>) => {
    const override = overrides().get(item.peerId);
    return {
      blocked: override?.blocked ?? item.blocked,
      blockedMyStoriesFrom: override?.blockedMyStoriesFrom ?? item.blockedMyStoriesFrom
    };
  };

  const setOverride = (peerId: PeerId, value: {blocked?: boolean, blockedMyStoriesFrom?: boolean}) => {
    const map = new Map(overrides());
    map.set(peerId, {...map.get(peerId), ...value});
    setOverrides(map);
  };

  const getViewerMenuButtons = async(item: Extract<StoryInteraction, {_: 'view'}>): Promise<ButtonMenuItemOptionsVerifiable[]> => {
    const {peerId} = item;
    const isContact = !!apiManagerProxy.getUser(peerId.toUserId())?.pFlags.contact;
    const {blocked, blockedMyStoriesFrom} = getState(item);
    const name = await wrapPeerTitle({peerId, onlyFirstName: true});
    const act = (callback: () => Promise<any>) => () => callback().catch((err: ApiError) => {
      if(err?.type) toastNew({langPackKey: 'Error.AnError'});
    });
    const toggleStoriesHidden = async(hidden: boolean) => {
      await managers.appUsersManager.toggleBlock(peerId, hidden, true);
      setOverride(peerId, {blockedMyStoriesFrom: hidden});
      toastNew({
        langPackKey: hidden ? 'StoryHidFromToast' : 'StoryShownBackToToast',
        langPackArguments: [await wrapPeerTitle({peerId, onlyFirstName: true})]
      });
    };

    return [{
      icon: 'eyecross',
      text: 'StoryHideFrom',
      textArgs: [name],
      onClick: act(() => toggleStoriesHidden(true)),
      verify: () => !blocked && !blockedMyStoriesFrom
    }, {
      icon: 'stories',
      text: 'StoryShowBackTo',
      textArgs: [name.cloneNode(true)],
      onClick: act(() => toggleStoriesHidden(false)),
      verify: () => !blocked && !!blockedMyStoriesFrom
    }, {
      icon: 'lock',
      text: 'BlockUser',
      onClick: act(async() => {
        await blockUserWithConfirmation({peerId});
        setOverride(peerId, {blocked: true});
      }),
      verify: () => !isContact && !blocked,
      danger: true
    }, {
      icon: 'lockoff',
      text: 'Unblock',
      onClick: act(async() => {
        await unblockUser(peerId);
        setOverride(peerId, {blocked: false});
      }),
      verify: () => !isContact && !!blocked
    }, {
      icon: 'deleteuser',
      text: 'StoryDeleteContact',
      onClick: act(async() => {
        await confirmDeleteContacts([peerId]);
        await managers.appUsersManager.deleteContacts([peerId.toUserId()]);
        toastNew({
          langPackKey: 'DeletedFromYourContacts',
          langPackArguments: [await wrapPeerTitle({peerId, onlyFirstName: true})]
        });
      }),
      verify: () => isContact,
      danger: true
    }];
  };

  let menuItem: StoryInteraction | undefined;
  if(isUser) {
    const contextMenu = createContextMenu({
      listenTo: chatlist,
      findElement: (e) => findUpClassName(e.target, 'chatlist-chat'),
      onOpen: (e, target) => {
        menuItem = itemsByElement.get(target);
        return menuItem?._ === 'view' && menuItem.peerId !== rootScope.myId;
      },
      cancelOnOpenFalse: true,
      buttons: [],
      filterButtons: async() => {
        if(menuItem?._ !== 'view') return [];
        const buttons = await getViewerMenuButtons(menuItem);
        return buttons.filter((button) => (button.verify as () => boolean)());
      }
    });
    onCleanup(() => contextMenu.destroy());
  }

  const onItemClick = (item: StoryInteraction) => {
    if(item.peerId === rootScope.myId) {
      return;
    }

    ++generation;
    setShow(false);
    if(item._ === 'repost') {
      props.onOpenStory(item.peerId, item.story.id);
    } else if(item._ === 'forward') {
      props.onOpenMessage(item.peerId, item.message.mid ?? item.message.id);
    } else {
      props.onOpenPeer(item.peerId);
    }
  };

  const Row = (rowProps: {item: StoryInteraction}) => {
    const {item} = rowProps;
    const middleware = createMiddleware().get();
    const dialogElement = new DialogElement({
      peerId: item.peerId,
      autonomous: true,
      avatarSize: 'abitbigger',
      rippleEnabled: false,
      meAsSaved: false,
      wrapOptions: {middleware}
    });
    const {container, dom} = dialogElement;
    container.classList.add(styles.row);
    itemsByElement.set(container, item);
    ensureButtonSemantics(container);
    attachClickEvent(container, () => onItemClick(item));

    if(item._ === 'view') {
      processDialogElementForReaction({
        dialogElement,
        peerId: item.peerId,
        date: item.date,
        reaction: item.reaction,
        isMine: true,
        middleware
      }).catch(ignoreCancelled);

      createEffect(() => {
        const {blocked, blockedMyStoriesFrom} = getState(item);
        container.classList.toggle(styles.hidden, !!(blocked || blockedMyStoriesFrom));
      });
    } else {
      const isRepost = item._ === 'repost';
      processDialogElementForReaction({
        dialogElement,
        peerId: item.peerId,
        date: item.date,
        isMine: true,
        middleware,
        icon: isRepost ? 'storyrepost' : 'forward',
        after: isRepost && item.story.caption ? [' • ', i18n('StoryRepostCommented')] : undefined
      }).catch(ignoreCancelled);

      const shownStory = isRepost ? item.story : story();
      const {container: preview} = wrapStoryMedia({
        peerId: isRepost ? item.peerId : peerId,
        storyItem: shownStory,
        forPreview: true,
        noInfo: true,
        noAspecter: true,
        withPreloader: false,
        containerProps: {class: styles.preview}
      });
      dom.listEl.append(preview as HTMLElement);
      container.classList.add(styles.withPreview);
    }

    return container;
  };

  const Stub = (stubProps: {stub: {title?: LangPackKey, text: JSX.Element, premium?: boolean}}) => (
    <div class={styles.stub}>
      {stubProps.stub.title && <div class={styles.stubTitle}>{i18n(stubProps.stub.title)}</div>}
      <div class={styles.stubText}>{stubProps.stub.text}</div>
      {stubProps.stub.premium && (
        <ButtonTsx class={classNames('btn-primary btn-color-primary', styles.stubButton)} text="LearnMore" onClick={openPremium} />
      )}
    </div>
  );

  const footer = () => {
    if(!items().length && !isEnd()) {
      return <PreloaderTsx />;
    }

    const stub = emptyStub();
    if(stub) {
      return <Stub stub={stub} />;
    }

    if(reactionsOnly() && isEnd() && !premiumFeaturesHidden()) {
      return (
        <A11yButton class={classNames(styles.hint, styles.hintClickable)} onClick={openPremium}>
          {i18n('StoryViewsPremiumHint')}
        </A11yButton>
      );
    }

    if(notAllRecorded()) {
      return <div class={styles.hint}>{i18n('ServerErrorViewersFull')}</div>;
    }
  };

  insert(chatlist, <For each={items()}>{(item) => <Row item={item} />}</For>);
  const listFooter = document.createElement('div');
  insert(listFooter, footer);
  scrollable.append(chatlist, listFooter);

  const SortButton = () => {
    let element!: HTMLButtonElement;
    const buttons: ButtonMenuItemOptionsVerifiable[] = [
      ...(isUser ? ['reactions', 'recent'] as const : ['reposts', 'recent'] as const).map((mode): ButtonMenuItemOptionsVerifiable => {
        const button: ButtonMenuItemOptionsVerifiable = {
          emptyIcon: true,
          text: SORT_TEXTS[mode],
          onClick: () => setSortMode(mode),
          verify: () => {
            button.icon = sortMode() === mode ? 'check' : undefined;
            return true;
          }
        };
        return button;
      }),
      {
        text: isUser ? 'StoryViewsSortDescription' : 'StoryReactionsSortDescription',
        secondary: true,
        separator: true,
        onClick: undefined
      }
    ];

    // * once the button has its classes: set before, they would go with the menu's own
    onMount(() => {
      ButtonMenuToggle({
        container: element,
        direction: 'bottom-left',
        buttons,
        onOpen: (_, menu) => {
          menu.classList.add('checkable-button-menu');
          menu.querySelectorAll('.btn-menu-item:not(.is-secondary)').forEach((item, index) => {
            item.setAttribute('role', 'menuitemradio');
            item.setAttribute('aria-checked', '' + (buttons[index].icon === 'check'));
          });
        }
      });
    });

    return (
      <button
        ref={element}
        class={classNames('btn-icon', styles.sort)}
        aria-label={I18n.format(SORT_TEXTS[sortMode()], true)}
      >
        <IconTsx icon={SORT_ICONS[sortMode()]} />
        <IconTsx icon="down" class={styles.sortArrow} />
      </button>
    );
  };

  const search = new InputSearch({
    placeholder: 'Search',
    onChange: (value) => setQuery(value.trim())
  });
  search.container.classList.add(styles.search);
  onCleanup(() => search.remove());

  return (
    <PopupElement
      class={styles.popup}
      containerClass={styles.container}
      managers={managers}
      closable
      show={show()}
      onClose={props.onClose}
      containerProps={{'aria-label': I18n.format(isUser ? 'StoryViewers' : 'Reactions', true)}}
    >
      <PopupElement.Header class={styles.header}>
        <PopupElement.CloseButton />
        <Show
          when={showTabs()}
          fallback={<PopupElement.Title class={styles.title} title={isUser ? 'StoryViewers' : 'Reactions'} />}
        >
          <ChipTabs
            class={styles.tabs}
            view="secondary"
            center
            value={chosenListMode()}
            onChange={(value) => void setListMode(value as ListMode)}
          >
            <ChipTab value="all">{i18n('AllViewers')}</ChipTab>
            <ChipTab value="contacts">{i18n('Contacts')}</ChipTab>
          </ChipTabs>
        </Show>
        <Show when={showSort()}>
          <SortButton />
        </Show>
      </PopupElement.Header>
      <Show when={stripStories().length > 1}>
        <Strip />
      </Show>
      <Show when={showSearch()}>
        {search.container}
      </Show>
      <PopupElement.Body class={styles.body}>
        {scrollable.container}
      </PopupElement.Body>
    </PopupElement>
  );
}
