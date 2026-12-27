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
import {FOLDER_ID_ALL, FOLDER_ID_ARCHIVE} from '@appManagers/constants';
import type {DialogsSelectionActions} from '@appManagers/utils/dialogs/dialogsSelectionActions';
import {i18n, LangPackKey} from '@lib/langPack';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import type {AppManagers} from '@lib/managers';

type DialogsSelectionAction = keyof DialogsSelectionActions;

type DialogsSelectionOptions = DialogsSelectionBaseOptions & {
  isListNarrow: () => boolean
};

const MENU_ITEMS: DialogsSelectionMenuItem<DialogsSelectionAction>[] = [
  MENU_ITEM_READ,
  {action: 'read', direction: false, icon: 'unread', text: 'MarkAsUnread'},
  ...MENU_ITEMS_PIN,
  ...MENU_ITEMS_MUTE,
  {action: 'archive', direction: true, icon: 'archive', text: 'Archive'},
  {action: 'archive', direction: false, icon: 'unarchive', text: 'Unarchive'},
  MENU_ITEM_DELETE
];

export default class DialogsSelection extends DialogsSelectionBase<DialogsSelectionAction> {
  protected countLangKey: LangPackKey = 'ChatsSelected';
  private isListNarrow: () => boolean;

  constructor(options: DialogsSelectionOptions) {
    super(options);

    this.reorderInSelection = true;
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
    this.actions = await this.managers.appMessagesManager.getDialogsSelectionActions(peerIds, this.getFilterId());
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
        appMessagesManager.editPeerFolders(peerIds, direction ? FOLDER_ID_ARCHIVE : FOLDER_ID_ALL);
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
