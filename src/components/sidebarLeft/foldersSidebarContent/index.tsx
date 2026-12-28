import {Accessor, createEffect, createSelector, createSignal, For, onCleanup, onMount, Show} from 'solid-js';
import {createStore} from 'solid-js/store';
import {render} from 'solid-js/web';
import buttonKeyDown from '@helpers/solid/buttonKeyDown';
import Modes from '@config/modes';
import createFolderContextMenu from '@helpers/dom/createFolderContextMenu';
import {keepMe} from '@helpers/keepMe';
import {Middleware} from '@helpers/middleware';
import pause from '@helpers/schedulers/pause';
import Animated from '@helpers/solid/animations';
import classNames from '@helpers/string/classNames';
import {logger, LogTypes} from '@lib/logger';
import {REAL_FOLDERS} from '@appManagers/constants';
import {useHotReloadGuard} from '@lib/solidjs/hotReloadGuard';
import type SolidJSHotReloadGuardProvider from '@lib/solidjs/hotReloadGuardProvider';
import useHasFoldersSidebar, {useHasOpenLeftTabs, useIsSidebarCollapsed} from '@stores/foldersSidebar';
import useFolders from '@stores/folders';
import appChatBackground from '@components/chat/bubbles/chatBackground';
import {IconTsx} from '@components/iconTsx';
import ripple from '@components/ripple';
import Scrollable from '@components/scrollable2';
import FolderItem from '@components/sidebarLeft/foldersSidebarContent/folderItem';
import {getFolderTitle} from '@components/sidebarLeft/foldersSidebarContent/utils';
import {hotReopen} from '@helpers/hotModule';

keepMe(ripple);

const log = logger('FoldersSidebarContent', LogTypes.Debug);

export function FoldersSidebarContent(props: {
  allNotificationsCount: Accessor<number>
}) {
  log.debug('Rendering FoldersSidebarContent');
  onCleanup(() => log.debug('Cleaning up FoldersSidebarContent'));

  const {
    rootScope,
    appSidebarLeft,
    appDialogsManager,
    AppChatFoldersTab,
    AppEditFolderTab,
    i18n
  } = useHotReloadGuard();

  const {selectedFolderId, onClick, folderItems, getFolderIndex} = useFolders();
  const [isSidebarCollapsed] = useIsSidebarCollapsed();
  const [hasOpenLeftTabs] = useHasOpenLeftTabs();
  const [addFoldersOffset, setAddFoldersOffset] = createSignal(0);
  const [canShowAddFolders, setCanShowAddFolders] = createSignal(false);
  const [menuTarget, setMenuTarget] = createSignal<HTMLDivElement>();

  const showAddFolders = () => canShowAddFolders() &&
    selectedFolderId() &&
    !REAL_FOLDERS.has(selectedFolderId()) &&
    folderItems.find((item) => item.id === selectedFolderId())?.chatsCount === 0;

  const [folderItemRefs, setFolderItemRefs] = createStore<Record<number, HTMLDivElement>>({});
  const isSelected = createSelector(selectedFolderId);

  const [hasGradient, setHasGradient] = createSignal(false);
  // Night-style dark patterns darken the visible chat via a black mask, but the mirror copies only
  // the (bright) raw gradient — so the bar needs an extra-dark tint to match. Tinted/light don't.
  const [isDarkPattern, setIsDarkPattern] = createSignal(false);
  let backgroundCanvas!: HTMLCanvasElement;

  let folderItemsContainer!: HTMLDivElement;

  async function _onClick(folderId: number) {
    if(!(await onClick()?.(getFolderIndex(folderId)))) {
      return false;
    }

    const hasSomethingOpen = appSidebarLeft.hasSomethingOpenInside();
    appSidebarLeft.closeEverythingInside();
    hasSomethingOpen && await pause(300);
  }

  createEffect(() => {
    const _menuTarget = menuTarget();
    if(!_menuTarget) return;

    appSidebarLeft.createToolsMenu(_menuTarget, {top: 8, left: 48, right: 48});
    _menuTarget.classList.add('sidebar-tools-button', 'is-visible');
  });

  let contextMenu: ReturnType<typeof createFolderContextMenu>;
  onMount(() => {
    contextMenu = createFolderContextMenu({
      appSidebarLeft,
      appDialogsManager,
      AppChatFoldersTab,
      AppEditFolderTab,
      managers: rootScope.managers,
      className: 'folders-sidebar__folder-item',
      listenTo: folderItemsContainer
    });

    let detachMirror: (() => void) | undefined;
    const unsubscribeRenderer = appChatBackground.onActiveGradientRendererChange((renderer, meta) => {
      detachMirror?.();
      detachMirror = undefined;
      if(renderer && backgroundCanvas) {
        detachMirror = renderer.attachMirror(backgroundCanvas);
        setHasGradient(true);
      } else {
        setHasGradient(false);
      }
      setIsDarkPattern(!!meta?.isDarkMaskPattern);
    });

    onCleanup(() => {
      contextMenu.destroy();
      unsubscribeRenderer();
      detachMirror?.();
    });
  });

  const updateCanShowAddFolders = () => {
    const selectedItem = folderItemRefs[selectedFolderId()];
    if(!selectedItem) return;

    const containerRect = folderItemsContainer.getBoundingClientRect();
    const itemRect = selectedItem.getBoundingClientRect();
    const offset = itemRect.top + itemRect.height / 2 - containerRect.top;
    const MARGIN_PX = 50;
    setCanShowAddFolders(offset > MARGIN_PX && offset < containerRect.height - MARGIN_PX);
    setAddFoldersOffset(offset);
  };

  createEffect(updateCanShowAddFolders);

  let openingChatFolders = false;
  return (
    <>
      <div class={classNames(
        'folders-sidebar__background',
        !hasGradient() && 'folders-sidebar__background--no-gradient',
        isDarkPattern() && 'folders-sidebar__background--dark-pattern'
      )}>
        <canvas ref={backgroundCanvas} class="folders-sidebar__background-gradient" />
        <div class="folders-sidebar__background-tint" />
      </div>
      <FolderItem
        ref={setMenuTarget}
        class="folders-sidebar__menu-button is-first"
        icon="menu"
        ariaLabel="MultiAccount.More"
        notifications={{
          count: props.allNotificationsCount(),
          muted: false
        }}
      />

      <div class="folders-sidebar__scrollable-position">
        <Scrollable
          ref={folderItemsContainer}
          class="folders-sidebar__scrollable no-scrollbar"
          onScroll={updateCanShowAddFolders}
          withBorders="both"
        >
          <For each={folderItems}>{(folderItem) => {
            const {id} = folderItem;

            onCleanup(() => {
              setFolderItemRefs({[id]: undefined});
            });

            return (
              <FolderItem
                {...folderItem}
                {...getFolderTitle(folderItem.filter)}
                ref={(el) => setFolderItemRefs({[id]: el})}
                selected={isSelected(id)}
                onClick={() => _onClick(id)}
              />
            );
          }}</For>
        </Scrollable>

        <Animated type="cross-fade" mode="add-remove">
          {showAddFolders() && <div
            use:ripple
            class="folders-sidebar__add-folders-button"
            classList={{'is-visible': isSidebarCollapsed() && !hasOpenLeftTabs()}}
            role="button"
            tabindex={Modes.a11y ? 0 : undefined}
            onClick={() => contextMenu.openSettingsForFilter(selectedFolderId())}
            onKeyDown={buttonKeyDown}
            style={{
              '--offset': addFoldersOffset()
            }}
          >
            <IconTsx icon="plus" class="folders-sidebar__add-folders-button-icon" />
            <div class="folders-sidebar__add-folders-button-name">
              {i18n('ChatList.Filter.Include.AddChat')}
            </div>
          </div>}
        </Animated>
      </div>

      <FolderItem
        class="folders-sidebar__menu-button is-last"
        icon="equalizer"
        ariaLabel="Filters"
        onClick={() => {
          if(openingChatFolders || appSidebarLeft.getTab(AppChatFoldersTab)) return;
          appSidebarLeft.closeTabsBefore(() => {
            openingChatFolders = true;
            const tab = appSidebarLeft.createTab(AppChatFoldersTab);
            tab.open(AppChatFoldersTab.getInitArgs()).finally(() => {
              openingChatFolders = false;
            });
          });
        }}
      />
    </>
  );
}

export function renderFoldersSidebarContent(
  parentEl: HTMLElement,
  allNotificationsCount: Accessor<number>,
  HotReloadGuardProvider: typeof SolidJSHotReloadGuardProvider,
  middleware: Middleware
) {
  const [hasFoldersSidebar] = useHasFoldersSidebar();

  const foldersSidebar = document.createElement('div');
  foldersSidebar.id = 'folders-sidebar';
  foldersSidebar.className = 'folders-sidebar sidebar-left-common';
  parentEl.insertBefore(foldersSidebar, parentEl.firstChild);

  const dispose = render(() => (
    <HotReloadGuardProvider>
      <Show when={hasFoldersSidebar()}>
        <FoldersSidebarContent
          allNotificationsCount={allNotificationsCount}
        />
      </Show>
    </HotReloadGuardProvider>
  ), foldersSidebar);

  const remove = () => {
    dispose();
    foldersSidebar.remove();
  };
  middleware.onDestroy(remove);
  if(import.meta.hot) hotReopen(import.meta.hot, remove, foldersSidebar);
}
