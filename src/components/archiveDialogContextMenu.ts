import anchorCallback from '@helpers/dom/anchorCallback';
import createContextMenu from '@helpers/dom/createContextMenu';
import findUpTag from '@helpers/dom/findUpTag';
import noop from '@helpers/noop';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import {FOLDER_ID_ARCHIVE} from '@lib/appManagers/constants';
import {i18n} from '@lib/langPack';
import rootScope from '@lib/rootScope';
import {useAppSettings} from '@stores/appSettings';
import {archiveDialogTagName} from './archiveDialog';
import confirmationPopup from './confirmationPopup';
import createFeatureDetailsIconSticker from './featureDetailsIconSticker';
import showFeatureDetailsPopup from './popups/featureDetails';
import {ButtonMenuItemOptionsVerifiable} from './buttonMenu';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';


type CreateArchiveDialogContextMenuArgs = {
  element: HTMLElement;
};

const showConfirmationWhenAbove = 1000;

export const createArchiveDialogContextMenu = ({
  element
}: CreateArchiveDialogContextMenuArgs) => {
  let dialogElement: HTMLElement;

  createContextMenu({
    listenTo: element,
    buttons: getArchiveContextMenuButtons(),
    onOpen: async(_, li) => {
      dialogElement = li;
      li.classList.add('menu-open');
    },
    onClose: () => {
      dialogElement.classList.remove('menu-open');
    },
    findElement: (e) => {
      return findUpTag(e.target, archiveDialogTagName);
    }
  });
};

export const getArchiveContextMenuButtons = (): ButtonMenuItemOptionsVerifiable[] => {
  const [appSettings, setAppSettings] = useAppSettings();

  const markAllAsRead = createMarkAllAsReadHandler();

  return [
    {
      icon: 'search',
      text: 'Search',
      onClick: () => {
        hotReloadGuard.appSidebarLeft.openArchiveSearch();
      }
    },
    {
      icon: 'movetomenu',
      text: 'Archive.HideFromChatList',
      onClick: () => {
        setAppSettings('showArchiveInChatList', false);
      },
      verify: () => appSettings.showArchiveInChatList
    }, {
      icon: 'movetochats',
      text: 'Archive.ShowInChatList',
      onClick: () => {
        setAppSettings('showArchiveInChatList', true);
      },
      verify: () => !appSettings.showArchiveInChatList
    },
    {
      icon: 'readchats',
      text: 'MarkAllAsRead',
      onClick: async() => {
        const unreadMessages = await rootScope.managers.dialogsStorage.getFolderUnreadMessagesCount(FOLDER_ID_ARCHIVE, true);
        if(unreadMessages > showConfirmationWhenAbove) {
          confirmationPopup({
            titleLangKey: 'Archive.MarkAllAsRead.ConfirmationTitle',
            descriptionLangKey: 'Archive.MarkAllAsRead.ConfirmationDescription',
            button: {
              langKey: 'Confirm'
            }
          }).then(() => {
            markAllAsRead();
          }, noop);
        } else {
          markAllAsRead();
        }
      },
      verify: async() => !markAllAsRead.isLoading() && (await getUnreadCount() > 0)
    },
    {
      icon: 'tools',
      text: 'ArchiveSettings',
      onClick: () => {
        hotReloadGuard.appSidebarLeft.createTab(hotReloadGuard.tabs.AppArchiveSettingsTab).open();
      }
    },
    {
      icon: 'help',
      text: 'ArchiveFeatureDetails.MenuOption',
      onClick: openFeatureDetails
    }
  ]
};

function createMarkAllAsReadHandler() {
  let isLoading = false;

  // * out of the menu while the archive is being read: a second press would read every chat of it anew
  const markAllAsRead = async() => {
    isLoading = true;
    await rootScope.managers.dialogsStorage.markFolderAsRead(
      FOLDER_ID_ARCHIVE,
      true
    ).catch(noop);
    isLoading = false;
  };

  markAllAsRead.isLoading = () => isLoading;

  return markAllAsRead;
};

async function getUnreadCount() {
  const {unreadCount} = await rootScope.managers.dialogsStorage
  .getFolderUnreadCount(FOLDER_ID_ARCHIVE, true);
  return unreadCount;
};

async function openFeatureDetails() {
  const managers = bindManagersToSession(rootScope.managers);
  const settings = await managers.appPrivacyManager.getGlobalPrivacySettings().catch(noop);
  const subtitle = settings && !settings.pFlags.keep_archived_unmuted ?
    'ArchiveFeatureDetails.SubtitleUnmutedMove' :
    'ArchiveFeatureDetails.Subtitle';
  const close = showFeatureDetailsPopup({
    managers,
    title: i18n('ArchiveFeatureDetails.Title'),
    subtitle: i18n(subtitle, [anchorCallback(() => {
      close();
      hotReloadGuard.appSidebarLeft.createTab(hotReloadGuard.tabs.AppArchiveSettingsTab).open();
    })]),
    rows: [
      {
        icon: 'archive_filled',
        title: i18n('ArchiveFeatureDetails.HowTo.Title'),
        subtitle: i18n('ArchiveFeatureDetails.HowTo.Subtitle', [i18n('Archive'), i18n('Unarchive')])
      },
      {
        icon: 'eyecross',
        title: i18n('ArchiveFeatureDetails.Hide.Title'),
        subtitle: i18n('ArchiveFeatureDetails.Hide.Subtitle', [i18n('Archive.HideFromChatList')])
      },
      {
        icon: 'story',
        title: i18n('ArchiveFeatureDetails.Stories.Title'),
        subtitle: i18n('ArchiveFeatureDetails.Stories.Subtitle')
      }
    ],
    buttons: [
      {
        text: i18n('ArchiveFeatureDetails.Button')
      }
    ],
    sticker: {
      element: createFeatureDetailsIconSticker('archive_filled', 'background-gradient-archive')
    }
  });
}
