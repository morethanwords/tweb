import {leaveChat} from '@components/popups/deleteDialog';
import showLeaveAsCreatorPopup from '@components/popups/leaveAsCreator';
import showPinLimitReached from '@components/showPinLimitReached';
import {
  DialogsSelectionBase,
  DialogsSelectionBaseOptions,
  DialogsSelectionMenuItem,
  MENU_ITEM_DELETE,
  MENU_ITEM_READ,
  MENU_ITEMS_MUTE,
  MENU_ITEMS_PIN
} from '@components/dialogsSelectionBase';
import moveDialogsToFolder from '@components/moveDialogsToFolder';
import type AddToFolderDropdownMenu from '@components/addToFolderDropdownMenu';
import type {CreateSubmenuArgs} from '@components/createSubmenuTrigger';
import {FOLDER_ID_ALL, FOLDER_ID_ARCHIVE, REAL_FOLDERS} from '@appManagers/constants';
import type {DialogsSelectionActions} from '@appManagers/utils/dialogs/dialogsSelectionActions';
import {isDialog} from '@appManagers/utils/dialogs/isDialog';
import {i18n, LangPackKey} from '@lib/langPack';
import rootScope from '@lib/rootScope';
import type {Dialog} from '@layer';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import type {AppManagers} from '@lib/managers';

type DialogsSelectionAction = keyof DialogsSelectionActions;

type DialogsSelectionOptions = DialogsSelectionBaseOptions & {
  isListNarrow: () => boolean
};

const MENU_ITEMS: DialogsSelectionMenuItem<DialogsSelectionAction>[] = [
  MENU_ITEM_READ,
  {action: 'read', direction: false, icon: 'unread', text: 'MarkAsUnread'},
  {action: 'folder', direction: true, icon: 'folder', text: 'AddToFolder', submenu: true},
  ...MENU_ITEMS_PIN,
  ...MENU_ITEMS_MUTE,
  {action: 'archive', direction: true, icon: 'archive', text: 'Archive'},
  {action: 'archive', direction: false, icon: 'unarchive', text: 'Unarchive'},
  MENU_ITEM_DELETE
];

export default class DialogsSelection extends DialogsSelectionBase<DialogsSelectionAction> {
  protected countLangKey: LangPackKey = 'ChatsSelected';
  private isListNarrow: () => boolean;
  private addToFolderMenu?: InstanceType<typeof AddToFolderDropdownMenu>;

  constructor(options: DialogsSelectionOptions) {
    super(options);

    this.reorderInSelection = true;

    rootScope.addEventListener('dialog_drop', (dialog) => {
      if(isDialog(dialog)) this.deselectKey(dialog.peerId!);
    });
  }

  protected getMenuItems() {
    return MENU_ITEMS;
  }

  public canSelect(element: HTMLElement) {
    return this.isRowOfList(element) &&
      !this.isListNarrow() &&
      !!element.dataset.peerId &&
      !element.dataset.threadId &&
      !element.dataset.monoforumParentPeerId &&
      !element.dataset.communityDialog &&
      !element.dataset.isAllChats &&
      !element.dataset.mid &&
      element.dataset.sponsored !== 'true';
  }

  protected async updateActions() {
    const peerIds = this.getSelectedPeerIds();
    const {appMessagesManager, filtersStorage} = bindManagersToSession(this.managers);
    const [actions, filters] = await Promise.all([
      appMessagesManager.getDialogsSelectionActions(peerIds, this.getFilterId()),
      filtersStorage.getFilters()
    ]);

    // nothing is offered at all, deleting included, once a selected chat is gone
    if(actions.delete && Object.keys(filters).some((filterId) => !REAL_FOLDERS.has(+filterId))) {
      actions.folder = true;
    }

    this.actions = actions;
  }

  protected async createSubmenu(_action: DialogsSelectionAction, {middleware}: CreateSubmenuArgs) {
    const {appMessagesManager} = bindManagersToSession(this.managers);
    const [dialogs, {default: AddToFolderDropdownMenu, fetchDialogFilters}] = await Promise.all([
      Promise.all(this.getSelectedPeerIds().map((peerId) => appMessagesManager.getDialogOnly(peerId))),
      import('@components/addToFolderDropdownMenu')
    ]);
    const filters = await fetchDialogFilters();
    if(!middleware() || !dialogs.every((dialog): dialog is Dialog.dialog => !!dialog)) throw new Error('Cancelled');

    const menu = new AddToFolderDropdownMenu;
    // with Shift held the menu stays for more folders, and the selection has to stay with it
    let toggled = false;
    const endSelection = () => {
      if(toggled && !menu.isConnected) this.cancelSelection();
    };
    menu.feedProps({
      dialogs,
      filters,
      currentFilter: () => this.getFilterId(),
      onNewDialogs: () => {
        toggled = true;
        endSelection();
      },
      onCleanup: () => {
        if(this.addToFolderMenu === menu) this.addToFolderMenu = undefined;
        endSelection();
      }
    });

    return this.addToFolderMenu = menu;
  }

  protected onMenuClose() {
    this.addToFolderMenu?.controls.closeTooltip?.();
  }

  public hasAddToFolderOpen() {
    return !!this.addToFolderMenu?.isConnected;
  }

  private getSelectedPeerIds() {
    return this.getOrderedKeys() as PeerId[];
  }

  protected async perform(action: DialogsSelectionAction, direction: boolean) {
    const peerIds = this.getSelectedPeerIds();
    const filterId = this.getFilterId();
    const managers = bindManagersToSession(this.managers);
    const {appMessagesManager} = managers;
    switch(action) {
      case 'read': {
        appMessagesManager.markDialogsUnread({peerIds, read: direction});
        break;
      }

      case 'mute': {
        appMessagesManager.toggleDialogsMute({dialogs: peerIds.map((peerId) => ({peerId})), mute: direction});
        break;
      }

      case 'archive': {
        moveDialogsToFolder(peerIds, direction ? FOLDER_ID_ARCHIVE : FOLDER_ID_ALL, managers);
        break;
      }

      case 'pin': {
        appMessagesManager.setDialogsPinned({peerIds, pinned: direction, filterId})
        .catch((err: ApiError) => showPinLimitReached(err, {filterId}));
        break;
      }

      case 'delete': {
        const revokable = await appMessagesManager.getDialogsRevokable(peerIds);
        const checked = await this.confirmDeletion({
          titleLangKey: 'DeleteMessagesTitle',
          titleLangArgs: [i18n('Chats', [peerIds.length])],
          descriptionLangKey: 'AreYouSureDeleteFewChats',
          checkboxes: revokable.length ? [{text: 'DeleteMessagesForBothSidesWherePossible'}] : undefined
        });
        if(!checked) {
          return false;
        }

        this.deleteDialogs(managers, peerIds, checked[0] ? new Set(revokable) : undefined);
        break;
      }
    }
  }

  private deleteDialogs(managers: AppManagers, peerIds: PeerId[], revoke?: Set<PeerId>) {
    const {appMessagesManager, appChatsManager} = managers;
    peerIds.forEach(async(peerId) => {
      if(peerId.isUser()) {
        appMessagesManager.flushHistory({peerId, justClear: false, revoke: revoke?.has(peerId)});
        return;
      }

      const chatId = peerId.toChatId();
      const [isChannel, isOwner] = await Promise.all([
        appChatsManager.isChannel(chatId),
        appChatsManager.hasRights(chatId, 'delete_chat')
      ]);
      const leave = () => leaveChat(peerId, !isChannel, managers);

      if(isOwner) showLeaveAsCreatorPopup({peerId, managers, leave});
      else leave();
    });
  }
}
