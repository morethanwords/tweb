/**
 * What a multi-chat action bar can offer for the dialogs it has selected. An absent key is an
 * action that is not offered at all; the boolean is the direction it would take - `pin: false`
 * unpins, `read: false` marks unread.
 */
export type DialogsSelectionActions = Partial<{
  pin: boolean,
  mute: boolean,
  read: boolean,
  archive: boolean,
  /** there are folders to put the chats in or take them out of; whoever asks knows the folders, not `getDialogsSelectionActions` */
  folder: boolean,
  delete: boolean
}>;

export type DialogSelectionState = {
  /** in the list the selection was made in, which is not always the one the dialog lives in */
  pinned: boolean,
  unread: boolean,
  forum: boolean,
  muted: boolean,
  archived: boolean,
  /** our own chat, which can be neither muted nor archived */
  self: boolean,
  /** the service notifications chat, which can be unarchived but not archived */
  service: boolean
};

export default function getDialogsSelectionActions(dialogs: DialogSelectionState[]): DialogsSelectionActions {
  const actions: DialogsSelectionActions = {};
  const count = dialogs.length;
  if(!count) {
    return actions;
  }

  let pinned = 0, unread = 0, forums = 0, muteable = 0, muted = 0, archivable = 0, archived = 0, service = 0;
  for(const dialog of dialogs) {
    if(dialog.pinned) ++pinned;
    if(dialog.unread) ++unread;
    if(dialog.forum) ++forums;
    if(dialog.service) ++service;

    if(!dialog.self) {
      ++muteable;
      if(dialog.muted) ++muted;

      ++archivable;
      if(dialog.archived) ++archived;
    }
  }

  // * the directions are Android's own (`DialogsActivity.updateSelectedCount`), and they are not
  // * symmetrical: pinning is offered while anything is unpinned, while one muted or one archived
  // * chat is enough for the whole selection to be unmuted or unarchived
  actions.pin = pinned < count;
  if(muteable === count) actions.mute = !muted;
  if(archivable === count && (archived || !service)) actions.archive = !archived;
  actions.delete = true;

  // * a forum has no unread mark to put back, so a selection with one in it can only be read
  if(unread) actions.read = true;
  else if(!forums) actions.read = false;

  return actions;
}
