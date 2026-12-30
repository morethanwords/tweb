import {Component, createEffect, createSignal, JSX, onMount, Show, Signal, untrack} from 'solid-js';
import type {MyDialogFilter} from '@lib/storages/filters';
import type {DialogFilter, DialogFilterSuggested} from '@layer';
import {LottieLoader} from '@lib/lottie/lottieLoader';
import Button from '@components/buttonTsx';
import rootScope from '@lib/rootScope';
import Section from '@components/section';
import {i18n, LangPackKey, join} from '@lib/langPack';
import cancelEvent from '@helpers/dom/cancelEvent';
import {attachClickEvent} from '@helpers/dom/clickEvent';
import positionElementByIndex from '@helpers/dom/positionElementByIndex';
import LottiePlayer from '@lib/lottie/lottiePlayer';
import {FOLDER_ID_ALL, FOLDER_ID_ARCHIVE, REAL_FOLDERS} from '@appManagers/constants';
import Sortable, {PRESSABLE_DRAG_THRESHOLD} from '@helpers/dom/sortable';
import whichChild from '@helpers/dom/whichChild';
import showLimitPopup from '@components/popups/limit';
import showFolderError from '@components/showFolderError';
import {joinDeepPath} from '@helpers/object/setDeepProperty';
import wrapFolderTitle from '@components/wrappers/folderTitle';
import {useSuperTab} from '@components/solidJsTabs/superTabProvider';
import {usePromiseCollector} from '@components/solidJsTabs/promiseCollector';
import {useHotReloadGuard} from '@lib/solidjs/hotReloadGuard';
import type {AppChatFoldersTab} from '@components/solidJsTabs/tabs';
import Row from '@components/rowTsx';
import RadioFieldTsx from '@components/radioFieldTsx';
import {IconTsx} from '@components/iconTsx';
import {mountSolidComponent} from '@helpers/solid/wrapSolidComponent';
import type {Middleware} from '@helpers/middleware';
import ListenerSetter from '@helpers/listenerSetter';
import CheckboxFieldTsx from '@components/checkboxFieldTsx';
import {FolderTagColorDot} from '@components/folderTags/folderTag';
import {getFolderTagColor, useFolderTagsShown} from '@stores/folderTags';
import usePremiumFeaturesHidden from '@stores/premiumFeaturesHidden';

type FolderRow = {
  container: HTMLElement,
  title: Signal<JSX.Element>,
  subtitle: Signal<JSX.Element>,
  color: Signal<number | undefined>,
  buttonRight?: HTMLElement,
  middleware: Middleware,
  listenerSetter: ListenerSetter,
  dispose: VoidFunction
};

// of a whole folder, and next to another type or exceptions
const FOLDER_TYPES: {[flag in 'contacts' | 'non_contacts' | 'groups' | 'broadcasts' | 'bots']: [all: LangPackKey, name: LangPackKey]} = {
  contacts: ['FilterAllContacts', 'ChatList.Filter.Contacts'],
  non_contacts: ['FilterAllNonContacts', 'ChatList.Filter.NonContacts'],
  groups: ['FilterAllGroups', 'ChatList.Filter.Groups'],
  broadcasts: ['FilterAllChannels', 'ChatList.Filter.Channels'],
  bots: ['FilterAllBots', 'ChatList.Filter.Bots']
};

const ChatFolders: Component = () => {
  const [tab] = useSuperTab<typeof AppChatFoldersTab>();
  const promiseCollector = usePromiseCollector();
  const {AppEditFolderTab, appSidebarLeft, lottieLoader, showPremiumPopup, usePremium} = useHotReloadGuard();
  const p = tab.payload;
  const isPremium = usePremium();
  const tagsShown = useFolderTagsShown();

  const filtersRendered: {[filterId: number]: FolderRow} = {};
  // * the folders' order as the storage last gave it: a row is drawn asynchronously, so the order that places a new
  // * folder can come before its row does
  let filtersOrder: number[];
  const suggestedRows = new Set<FolderRow>();
  let animation: LottiePlayer;
  let loadAnimationPromise: ReturnType<LottieLoader['waitForFirstFrame']>;

  let stickerContainer!: HTMLDivElement;
  let list!: HTMLDivElement;
  let suggestedContent!: HTMLElement;
  const [foldersHidden, setFoldersHidden] = createSignal(true);
  const [suggestedHidden, setSuggestedHidden] = createSignal(true);

  const renderFolder = async(
    dialogFilter: DialogFilterSuggested | MyDialogFilter,
    container?: HTMLElement | DocumentFragment,
    row?: FolderRow,
    append?: boolean
  ) => {
    let filter: MyDialogFilter;
    let description: JSX.Element;
    if(dialogFilter._ === 'dialogFilterSuggested') {
      filter = dialogFilter.filter as MyDialogFilter;
      description = dialogFilter.description;
    } else {
      filter = dialogFilter;

      // as Android lists them; a folder of picked chats alone says how many it has
      if(filter._ === 'dialogFilter') {
        const {pFlags, include_peers, exclude_peers} = filter;
        const all = Object.entries(FOLDER_TYPES) as [keyof typeof FOLDER_TYPES, [LangPackKey, LangPackKey]][];
        const types = all.filter(([flag]) => pFlags[flag]);
        const exceptions = include_peers.length + exclude_peers.length;
        const isWhole = !exceptions && !pFlags.exclude_muted && !pFlags.exclude_read && !pFlags.exclude_archived;
        if(types.length) {
          const parts = types.length === all.length ?
            [i18n('FilterAllChats')] :
            types.map(([, [whole, name]]) => i18n(types.length === 1 && isWhole ? whole : name));
          if(exceptions) parts.push(i18n('Permissions.ExceptionsCount', [exceptions]));
          description = join(parts, false);
        }
      }

      if(!description) {
        const {managers} = tab;
        const folder = await managers.dialogsStorage.getFolderDialogs(filter.id);
        let chats = 0, channels = 0, groups = 0;
        await Promise.all(folder.map(async(dialog) => {
          const {peerId} = dialog;
          if(peerId !== undefined && await managers.appPeersManager.isAnyGroup(peerId)) ++groups;
          else if(peerId !== undefined && await managers.appPeersManager.isBroadcast(peerId)) ++channels;
          else ++chats;
        }));

        const d: HTMLElement[] = [];
        if(chats) d.push(i18n('Chats', [chats]));
        if(channels) d.push(i18n('Channels', [channels]));
        if(groups) d.push(i18n('Groups', [groups]));
        if(d.length) description = join(d);
      }
    }

    if(!row) {
      const isSuggested = dialogFilter._ === 'dialogFilterSuggested';
      const title = createSignal<JSX.Element>(
        filter.id === FOLDER_ID_ALL && !isSuggested ?
          i18n('FilterAllChats') :
          undefined
      );
      const subtitle = createSignal<JSX.Element>(description);
      const color = createSignal(isSuggested ? undefined : getFolderTagColor(filter));
      let buttonRight: HTMLElement | undefined;
      const mounted = mountSolidComponent(() => (
        <Row
          class={isSuggested ? undefined : 'row-sortable'}
          clickable
        >
          <Row.Title>{title[0]()}</Row.Title>
          <Show when={subtitle[0]()}>
            <Row.Subtitle>{subtitle[0]()}</Row.Subtitle>
          </Show>
          <Show when={isSuggested}>
            <Row.RightContent>
              <Button
                ref={(el) => buttonRight = el}
                class="btn-primary btn-color-primary btn-control-small"
                text="Add"
              />
            </Row.RightContent>
          </Show>
          <Show when={!isSuggested}>
            <IconTsx icon="menu" class="row-sortable-icon" />
          </Show>
          <Show when={tagsShown() && color[0]() !== undefined}>
            <FolderTagColorDot class="chat-folder-color" color={color[0]()!} />
          </Show>
        </Row>
      ), tab.middlewareHelper.get());
      const rowContainer = mounted.element;
      const listenerSetter = new ListenerSetter();
      mounted.middleware.onClean(() => listenerSetter.removeAll());
      if(filter.id !== FOLDER_ID_ALL || isSuggested) {
        try {
          title[1](await wrapFolderTitle(
            filter.title,
            mounted.middleware,
            false,
            {textColor: 'primary-text-color'}
          ));
        } catch(err) {
          mounted.dispose();
          throw err;
        }
      }

      container?.append(rowContainer);
      const createdRow: FolderRow = {
        container: rowContainer,
        title,
        subtitle,
        color,
        buttonRight,
        middleware: mounted.middleware,
        listenerSetter,
        dispose: mounted.dispose
      };
      row = createdRow;

      if(!isSuggested) {
        const filterId = filter.id;
        if(!filtersRendered[filter.id] && filter.id !== FOLDER_ID_ALL) {
          const initArgs = AppEditFolderTab.getInitArgs();
          attachClickEvent(createdRow.container, async() => {
            const filter = await tab.managers.filtersStorage.getFilter(filterId);
            tab.slider.createTab(AppEditFolderTab).open({...initArgs, initFilter: filter});
          }, {listenerSetter: createdRow.listenerSetter, pressOnClick: true});
        }

        filtersRendered[filter.id] = createdRow;
      }
    } else {
      if(filter.id !== FOLDER_ID_ALL) {
        row.title[1](await wrapFolderTitle(filter.title, row.middleware));
      }

      row.subtitle[1](description);
      row.color[1](getFolderTagColor(filter));
    }

    if(append) {
      positionFolderRows();
    }

    return row;
  };

  const positionFolderRows = () => {
    let idx = 0;
    filtersOrder?.forEach((filterId) => {
      const row = filtersRendered[filterId];
      if(row) {
        positionElementByIndex(row.container, list, idx++);
      }
    });
  };

  const toggleAllChats = () => {
    const filterRendered = filtersRendered[FOLDER_ID_ALL];
    filterRendered.container.classList.toggle('hide', !rootScope.premium);
  };

  const canCreateFolder = async() => {
    const [limit, filters] = await Promise.all([
      tab.managers.apiManager.getLimit('folders'),
      tab.managers.filtersStorage.getDialogFilters()
    ]);

    const filtersLength = filters.filter((filter) => !REAL_FOLDERS.has(filter.id)).length;
    return filtersLength < limit;
  };

  const removeRow = (row: FolderRow) => {
    row.dispose();
    row.container.remove();
  };

  // an answer replaces the rows shown only once drawn whole; one a newer ask overtakes meanwhile is dropped
  const suggestedAsks = tab.middlewareHelper.get().create();
  const getSuggestedFilters = () => {
    suggestedAsks.clean();
    const middleware = suggestedAsks.get();
    return tab.managers.filtersStorage.getSuggestedDialogsFilters().then(async(suggestedFilters) => {
      if(!middleware()) {
        return;
      }

      const drawn = document.createDocumentFragment();
      const rows: FolderRow[] = [];
      for(const filter of suggestedFilters) {
        const row = await renderFolder(filter, drawn).catch((): FolderRow | undefined => undefined);
        if(row) rows.push(row);
        if(!middleware()) {
          rows.forEach(removeRow);
          return;
        }

        if(!row) {
          continue;
        }

        const button = row.buttonRight;
        if(!button) {
          continue;
        }
        attachClickEvent(button, async(e) => {
          cancelEvent(e);

          if(!(await canCreateFolder())) {
            showLimitPopup('folders');
            return;
          }

          button.setAttribute('disabled', 'true');

          const f = filter.filter as DialogFilter.dialogFilter;
          f.includePeerIds = [];
          f.excludePeerIds = [];
          f.pinnedPeerIds = [];

          tab.managers.filtersStorage.createDialogFilter(f, true).then(() => {
            suggestedRows.delete(row);
            removeRow(row);
            setSuggestedHidden(suggestedContent.childElementCount === 1);
          }).catch((err: ApiError) => {
            showFolderError(err, 'create suggested folder error', tab.managers);
          }).finally(() => {
            button.removeAttribute('disabled');
          });
        }, {listenerSetter: row.listenerSetter});
      }

      setSuggestedHidden(!rows.length);
      suggestedRows.forEach(removeRow);
      suggestedRows.clear();
      rows.forEach((row) => suggestedRows.add(row));
      suggestedContent.append(drawn);
    });
  };

  const onFiltersContainerUpdate = () => {
    // * without Premium the row of all chats is hidden, and alone it would leave an empty card
    setFoldersHidden(!Object.keys(filtersRendered).some((filterId) => rootScope.premium || +filterId !== FOLDER_ID_ALL));
  };

  (tab as any)._onOpenAfterTimeout = () => {
    loadAnimationPromise.then(() => {
      animation.autoplay = true;
      animation.play();
    });
  };

  const name = 'theme';
  const stateKey = joinDeepPath('settings', 'tabsInSidebar');

  const premiumFeaturesHidden = usePremiumFeaturesHidden();

  const tagsChecked = createSignal(untrack(tagsShown));
  createEffect(() => tagsChecked[1](tagsShown()));

  const onTagsToggle = (checked: boolean) => {
    if(!isPremium()) {
      tagsChecked[1](false);
      showPremiumPopup({feature: 'folder_tags'});
      return;
    }

    tab.managers.filtersStorage.toggleDialogFilterTags(checked).catch(() => {
      tagsChecked[1](untrack(tagsShown));
    });
  };

  onMount(() => {
    tab.container.classList.add('chat-folders-container');
    tab.scrollable.container.classList.add('chat-folders');

    tab.listenerSetter.add(rootScope)('settings_updated', ({key, value}) => {
      if(key === stateKey && !value) appSidebarLeft.showCtrlFTip();
    });

    const loadPromises: Promise<any>[] = [];
    const renderFiltersPromise = p.filters.then(async(filters) => {
      filtersOrder ??= filters.map((filter) => filter.id);
      for(const filter of filters) {
        if(filter.id === FOLDER_ID_ARCHIVE) {
          continue;
        }

        await renderFolder(filter, list, undefined, true);
      }

      toggleAllChats();
      onFiltersContainerUpdate();
    });

    loadPromises.push(renderFiltersPromise);

    tab.listenerSetter.add(rootScope)('filter_update', async(filter) => {
      const filterRendered = filtersRendered[filter.id];
      if(filterRendered) {
        await renderFolder(filter, undefined, filterRendered);
      } else if(filter.id !== FOLDER_ID_ARCHIVE) {
        await renderFolder(filter, list, undefined, true);
      }

      onFiltersContainerUpdate();
      getSuggestedFilters();
    });

    tab.listenerSetter.add(rootScope)('filter_delete', (filter) => {
      // * a folder made later may get the deleted one's id (the storage gives the highest + 1): it is a new folder, last
      // * until an order names it
      filtersOrder = filtersOrder?.filter((filterId) => filterId !== filter.id);
      const filterRendered = filtersRendered[filter.id];
      if(filterRendered) {
        getSuggestedFilters();

        removeRow(filterRendered);
        delete filtersRendered[filter.id];
      }

      onFiltersContainerUpdate();
    });

    tab.listenerSetter.add(rootScope)('filter_order', (order) => {
      filtersOrder = order;
      positionFolderRows();
    });

    tab.listenerSetter.add(rootScope)('premium_toggle', () => {
      toggleAllChats();
      onFiltersContainerUpdate();
    });

    loadAnimationPromise = p.animationData.then(async(cb) => {
      const player = await cb({
        container: stickerContainer,
        loop: false,
        autoplay: false,
        width: 86,
        height: 86
      });

      animation = player;

      return lottieLoader.waitForFirstFrame(player);
    });

    loadPromises.push(loadAnimationPromise);

    new Sortable({
      list: list,
      middleware: tab.middlewareHelper.get(),
      onSort: (prevIdx, newIdx) => {
        const order: number[] = [];
        for(const filterId in filtersRendered) {
          const row = filtersRendered[filterId];
          const idx = whichChild(row.container);
          order[idx] = +filterId;
        }

        // * the rows stay where they were dragged to while the order is saved: a row drawn meanwhile is placed by it
        filtersOrder = order.filter((filterId) => filterId !== undefined);
        tab.managers.filtersStorage.updateDialogFiltersOrder(filtersOrder).catch((err: ApiError) => {
          showFolderError(err, 'updateDialogFiltersOrder error', tab.managers);
        });
      },
      scrollable: tab.scrollable,
      threshold: PRESSABLE_DRAG_THRESHOLD
    });

    getSuggestedFilters();

    promiseCollector.collect(Promise.all(loadPromises));
  });

  return (
    <>
      <div ref={stickerContainer} class="sticker-container" />
      <div class="caption">{i18n('ChatList.Filter.Header')}</div>
      <Button
        class="btn-primary btn-color-primary btn-control"
        icon="add"
        text="ChatList.Filter.NewTitle"
        onClick={async() => {
          if(!(await canCreateFolder())) {
            showLimitPopup('folders');
          } else {
            tab.slider.createTab(AppEditFolderTab).open(AppEditFolderTab.getInitArgs());
          }
        }}
      />
      <Section name="Filters" classList={{hide: foldersHidden()}}>
        <div ref={list} />
      </Section>
      <Section
        name="FilterRecommended"
        classList={{hide: suggestedHidden()}}
        contentProps={{ref: (el) => suggestedContent = el}}
      />
      <Show when={!premiumFeaturesHidden()}>
        <Section caption={isPremium() ? 'FolderShowTagsInfo' : 'FolderShowTagsInfoPremium'}>
          <Row>
            <Row.CheckboxFieldToggle>
              <CheckboxFieldTsx
                toggle
                signal={tagsChecked}
                lockIcon={isPremium() ? undefined : 'premium_lock'}
                onChange={onTagsToggle}
              />
            </Row.CheckboxFieldToggle>
            <Row.Title>{i18n('FolderShowTags')}</Row.Title>
          </Row>
        </Section>
      </Show>
      <Section name="FiltersView">
        <form>
          <Row>
            <Row.RadioField>
              <RadioFieldTsx
                name={name}
                value="true"
                valueForState={true}
                stateKey={stateKey}
              />
            </Row.RadioField>
            <Row.Title>{i18n('FiltersOnLeft')}</Row.Title>
          </Row>
          <Row>
            <Row.RadioField>
              <RadioFieldTsx
                name={name}
                value="false"
                valueForState={false}
                stateKey={stateKey}
              />
            </Row.RadioField>
            <Row.Title>{i18n('FiltersOnTop')}</Row.Title>
          </Row>
        </form>
      </Section>
    </>
  );
};

export default ChatFolders;
