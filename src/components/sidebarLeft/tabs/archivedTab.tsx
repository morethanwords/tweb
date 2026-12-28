import {Component} from 'solid-js';
import {render} from 'solid-js/web';
import {FOLDER_ID_ARCHIVE, REAL_FOLDER_ID} from '@appManagers/constants';
import StoriesList from '@components/stories/list';
import {AutonomousDialogList} from '@components/autonomousDialogList/dialogs';
import ButtonMenuToggle from '@components/buttonMenuToggle';
import {getArchiveContextMenuButtons} from '@components/archiveDialogContextMenu';
import {fastSmoothScrollToStart} from '@helpers/fastSmoothScroll';
import {i18n} from '@lib/langPack';
import {useSuperTab} from '@components/solidJsTabs/superTabProvider';
import {usePromiseCollector} from '@components/solidJsTabs/promiseCollector';
import type {AppArchivedTab} from '@components/solidJsTabs/tabs';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';

const ArchivedTab: Component = () => {
  const [tab] = useSuperTab<typeof AppArchivedTab>();
  const promiseCollector = usePromiseCollector();

  const filterId: REAL_FOLDER_ID = FOLDER_ID_ARCHIVE;
  const wasFilterId = hotReloadGuard.appDialogsManager.filterId;

  let disposeStories: (() => void) | undefined;
  let resizeStoriesContainer: (() => void) | undefined;
  let autonomousDialogList: AutonomousDialogList | undefined;

  const renderStories = () => {
    disposeStories = render(() => {
      return StoriesList({
        foldInto: tab.title,
        setScrolledOn: tab.container,
        getScrollable: () => autonomousDialogList!.scrollable.container,
        listenWheelOn: tab.content,
        archive: true,
        offsetX: -64,
        resizeCallback: (callback) => {
          resizeStoriesContainer = callback;
        },
        onExpand: () => {
          if(!autonomousDialogList) return;
          const container = autonomousDialogList.scrollable.container;
          tab.container.classList.add('scrolled-start');
          fastSmoothScrollToStart(container, 'y');
        }
      });
    }, storiesListContainer);
  };

  const appendMenu = () => {
    const buttonMenu = ButtonMenuToggle({
      icon: 'more',
      buttonOptions: {ariaLabel: 'MultiAccount.More'},
      buttons: getArchiveContextMenuButtons(),
      direction: 'bottom-left'
    });

    tab.header.append(buttonMenu);
  };

  // вообще, так делать нельзя, но нет времени чтобы переделать главный чатлист на слайд...
  (tab as any)._onOpenAfterTimeout = () => {
    renderStories();
    hotReloadGuard.appDialogsManager.xds[wasFilterId].clear();
  };

  (tab as any)._onClose = () => {
    delete hotReloadGuard.appDialogsManager.xds[filterId];
    tab.scrollable.onAdditionalScroll = undefined;
    hotReloadGuard.appDialogsManager.setFilterIdAndChangeTab(wasFilterId);
  };

  (tab as any)._onCloseAfterTimeout = () => {
    disposeStories?.();
    disposeStories = undefined;
    resizeStoriesContainer = undefined;
    autonomousDialogList?.destroy();
    autonomousDialogList = undefined;
  };

  tab.container.id = 'chats-archived-container';
  tab.title.replaceChildren(i18n('ArchivedChats'));

  tab.content.classList.add('can-have-forum');

  appendMenu();

  if(!hotReloadGuard.appDialogsManager.xds[filterId]) {
    const {ul, scrollable} = hotReloadGuard.appDialogsManager.l({
      title: {_: 'textWithEntities', text: '', entities: []},
      id: filterId,
      localId: FOLDER_ID_ARCHIVE
    });
    scrollable.append(ul);
  }

  autonomousDialogList = hotReloadGuard.appDialogsManager.xds[filterId];

  const storiesListContainer = document.createElement('div');
  storiesListContainer.classList.add('stories-list');

  tab.header.after(storiesListContainer);

  const scrollable = autonomousDialogList.scrollable;
  tab.scrollable.container.replaceWith(scrollable.container);
  scrollable.attachBorderListeners(tab.container);
  // tab.scrollable must stay unset: chats stop loading on scroll after closing the tab

  promiseCollector.collect(hotReloadGuard.appDialogsManager.setFilterIdAndChangeTab(filterId).then(() => {
  }));

  return null;
};

export default ArchivedTab;
