import {DialogsSelectionBase, DialogsSelectionMenuItem, MENU_ITEM_DELETE} from '@components/dialogsSelectionBase';
import confirmDeleteContacts from '@components/popups/deleteContacts';
import {LangPackKey} from '@lib/langPack';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';

type ContactsSelectionAction = 'delete';

const MENU_ITEMS: DialogsSelectionMenuItem<ContactsSelectionAction>[] = [MENU_ITEM_DELETE];

export default class ContactsSelection extends DialogsSelectionBase<ContactsSelectionAction> {
  protected countLangKey: LangPackKey = 'ContactsSelected';

  protected getMenuItems() {
    return MENU_ITEMS;
  }

  public canSelect(element: HTMLElement) {
    return this.isRowOfList(element) && !!element.dataset.peerId;
  }

  protected async updateActions() {
    this.actions = {delete: true};
  }

  protected perform() {
    return this.deleteContacts(this.getOrderedKeys() as PeerId[]);
  }

  public async deleteContacts(peerIds: PeerId[]) {
    const managers = bindManagersToSession(this.managers);
    try {
      await confirmDeleteContacts(peerIds);
    } catch{
      return false;
    }

    managers.appUsersManager.deleteContacts(peerIds.map((peerId) => peerId.toUserId()));
  }
}
