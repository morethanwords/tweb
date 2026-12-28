import {describe, expect, it} from 'vitest';
import '@helpers/peerIdPolyfill';
import {AppMessagesManager} from '@appManagers/appMessagesManager';
import getDialogsSelectionActions, {DialogSelectionState} from '@appManagers/utils/dialogs/dialogsSelectionActions';

const dialog = (state: Partial<DialogSelectionState> = {}): DialogSelectionState => ({
  pinned: false,
  unread: false,
  forum: false,
  muted: false,
  archived: false,
  self: false,
  service: false,
  ...state
});

describe('the service notifications chat among the selected ones', () => {
  const USER = (30 as UserId).toPeerId(false);
  const SERVICE = (777000 as UserId).toPeerId(false);

  const actionsOf = (peerIds: PeerId[], archived: PeerId[] = []) => {
    const manager = Object.assign(new AppMessagesManager() as any, {
      dialogsStorage: {
        getDialogOnly: (peerId: PeerId) => ({_: 'dialog', peerId, folder_id: +archived.includes(peerId), pFlags: {}}),
        isDialogPinned: () => false
      },
      appPeersManager: {peerId: (1 as UserId).toPeerId(false), isForum: () => false},
      appNotificationsManager: {isPeerLocalMuted: () => false},
      isDialogUnread: () => false
    }) as AppMessagesManager;
    return manager.getDialogsSelectionActions(peerIds, 0);
  };

  it('is not archived, but can be taken out of the archive', () => {
    expect(actionsOf([USER])).toMatchObject({archive: true});
    expect(actionsOf([SERVICE, USER]).archive).toBeUndefined();
    expect(actionsOf([SERVICE, USER])).toMatchObject({mute: true, delete: true});
    expect(actionsOf([SERVICE], [SERVICE])).toMatchObject({archive: false});
  });
});

describe('getDialogsSelectionActions', () => {
  it('offers nothing for an empty selection', () => {
    expect(getDialogsSelectionActions([])).toEqual({});
  });

  it('offers pinning while anything is unpinned', () => {
    expect(getDialogsSelectionActions([dialog({pinned: true}), dialog()])).toMatchObject({pin: true});
    expect(getDialogsSelectionActions([dialog({pinned: true}), dialog({pinned: true})])).toMatchObject({pin: false});
  });

  it('undoes muting and archiving off a single chat', () => {
    // Android's own asymmetry: one muted or one archived chat is enough for the whole selection
    // to be unmuted or unarchived, while pinning above is offered the other way round
    expect(getDialogsSelectionActions([dialog({muted: true, archived: true}), dialog()]))
    .toMatchObject({mute: false, archive: false});
    expect(getDialogsSelectionActions([dialog(), dialog()])).toMatchObject({mute: true, archive: true});
  });

  it('does not offer what our own chat cannot take', () => {
    const actions = getDialogsSelectionActions([dialog({self: true}), dialog()]);
    expect(actions.mute).toBeUndefined();
    expect(actions.archive).toBeUndefined();
    expect(actions).toMatchObject({pin: true, delete: true});
  });

  it('reads a selection with anything unread in it', () => {
    expect(getDialogsSelectionActions([dialog({unread: true}), dialog()])).toMatchObject({read: true});
  });

  it('marks unread only what can be marked', () => {
    expect(getDialogsSelectionActions([dialog(), dialog()])).toMatchObject({read: false});
    expect(getDialogsSelectionActions([dialog(), dialog({forum: true})]).read).toBeUndefined();
    expect(getDialogsSelectionActions([dialog({unread: true}), dialog({forum: true})])).toMatchObject({read: true});
  });
});
