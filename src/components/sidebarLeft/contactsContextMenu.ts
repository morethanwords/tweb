import createContextMenu from '@helpers/dom/createContextMenu';
import ListenerSetter from '@helpers/listenerSetter';
import {findDialogListElement} from '@components/dialogElement';
import type ContactsSelection from '@components/contactsSelection';

export default function attachContactsContextMenu({list, selection, listenerSetter}: {
  list: HTMLElement,
  selection: ContactsSelection,
  listenerSetter: ListenerSetter
}) {
  let row: HTMLElement;

  return createContextMenu({
    listenTo: list,
    listenerSetter,
    findElement: (e) => findDialogListElement(e.target),
    onOpen: (e, target) => {
      if(selection.isSelecting || !selection.canSelect(target)) {
        throw 'Selecting contacts';
      }

      row = target;
    },
    onClose: () => {
      row = undefined;
    },
    buttons: [{
      icon: 'select',
      text: 'Message.Context.Select',
      onClick: () => selection.toggleByElement(row)
    }, {
      icon: 'delete',
      text: 'DeleteContact',
      danger: true,
      onClick: () => {
        selection.deleteContacts([row.dataset.peerId.toPeerId()]);
      }
    }]
  });
}
