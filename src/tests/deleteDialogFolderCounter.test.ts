// @vitest-environment ./src/tests/domEnv.ts
import {useOfflineTestClient} from './api/harness';
import rootScope from '@lib/rootScope';
import watchMainUnreadBadge from '@helpers/watchMainUnreadBadge';

describe('folder unread counter on dialog deletion', () => {
  const getClient = useOfflineTestClient();

  const FILTER_ID = 2;
  const CONTACT_USER_ID = 990077;
  const FOLDER_ID_ALL = 0;
  const FOLDER_ID_ARCHIVE = 1;

  const makeFilters = () => {
    const filtersStorage: any = getClient().managers.filtersStorage;

    filtersStorage.saveDialogFilter(filtersStorage.localFilters[FOLDER_ID_ALL], false);
    filtersStorage.saveDialogFilter(filtersStorage.localFilters[FOLDER_ID_ARCHIVE], false);

    filtersStorage.saveDialogFilter({
      _: 'dialogFilter',
      id: FILTER_ID,
      title: {_: 'textWithEntities', text: 'All', entities: []},
      pFlags: {contacts: true, groups: true, broadcasts: true},
      pinned_peers: [],
      include_peers: [],
      exclude_peers: [],
      pinnedPeerIds: [],
      includePeerIds: [],
      excludePeerIds: []
    } as any, false);
  };

  const makeDialog = (peerId: any, peer: any, unreadCount: number) => {
    const dialogsStorage: any = getClient().managers.dialogsStorage;

    const dialog: any = {
      _: 'dialog',
      peerId,
      peer,
      top_message: 10,
      read_inbox_max_id: 7,
      read_outbox_max_id: 10,
      unread_count: unreadCount,
      unread_mentions_count: 0,
      unread_reactions_count: 0,
      notify_settings: {_: 'peerNotifySettings'},
      folder_id: FOLDER_ID_ALL,
      pFlags: {},
      draft: undefined
    };

    dialogsStorage.dialogs[peerId] = dialog;
    makeFilters();
    dialogsStorage.processDialogForFilters(dialog);

    return dialog;
  };

  const makeUserDialog = (userId: number, unreadCount: number) => {
    (getClient().managers.appUsersManager as any).saveApiUsers([{
      _: 'user',
      id: userId,
      access_hash: '0',
      first_name: 'Delete',
      last_name: 'Test',
      pFlags: {contact: true}
    }]);

    return makeDialog(userId, {_: 'peerUser', user_id: userId}, unreadCount);
  };

  const makeChannelDialog = (chatId: number, unreadCount: number, forum?: boolean) => {
    const dialogsStorage: any = getClient().managers.dialogsStorage;

    (getClient().managers.appChatsManager as any).saveApiChats([{
      _: 'channel',
      id: chatId,
      access_hash: '0',
      title: forum ? 'Forum Test' : 'Channel Test',
      pFlags: forum ? {megagroup: true, forum: true} : {broadcast: true}
    }]);

    const peerId = (chatId as any).toPeerId(true);

    if(forum) {
      // the forum's own "folder" holds its topics; make it look loaded so the unread count is sync
      dialogsStorage.getFolder(peerId).dialogs.push({
        _: 'forumTopic',
        peerId,
        id: 2,
        title: 'Topic',
        top_message: 10,
        read_inbox_max_id: 7,
        unread_count: unreadCount,
        unread_mentions_count: 0,
        unread_reactions_count: 0,
        notify_settings: {_: 'peerNotifySettings'},
        pFlags: {}
      });
      dialogsStorage.setDialogsLoaded(peerId, true);
    }

    return makeDialog(peerId, {_: 'peerChannel', channel_id: chatId}, unreadCount);
  };

  const snapshot = (folderId: number, key: any) => {
    const dialogsStorage: any = getClient().managers.dialogsStorage;
    const folder = dialogsStorage.getFolder(folderId);
    return {
      messages: folder.unreadMessagesCount,
      inPeerIds: folder.unreadPeerIds.has(key),
      badge: dialogsStorage.getFolderUnreadCount(folderId)
    };
  };

  const expectDropped = (label: string, dialog: any) => {
    const dialogsStorage: any = getClient().managers.dialogsStorage;
    const {peerId} = dialog;

    const before = snapshot(FILTER_ID, peerId);
    const beforeMain = snapshot(FOLDER_ID_ALL, peerId);
    console.log(`[${label}/before]`, before, 'folder0:', beforeMain);
    expect(before.inPeerIds).toBe(true);
    expect(beforeMain.inPeerIds).toBe(true);

    dialogsStorage.dropDialogOnDeletion(peerId);

    const after = snapshot(FILTER_ID, peerId);
    const afterMain = snapshot(FOLDER_ID_ALL, peerId);
    console.log(`[${label}/after ]`, after, 'folder0:', afterMain);

    expect(after.inPeerIds).toBe(false);
    expect(after.badge.unreadCount).toBe(before.badge.unreadCount - 1);
    expect(afterMain.inPeerIds).toBe(false);
    expect(afterMain.badge.unreadCount).toBe(beforeMain.badge.unreadCount - 1);
  };

  test('private dialog: dropping it removes it from the folder counters', () => {
    expectDropped('private', makeUserDialog(777000, 3));
  });

  test('plain channel: dropping it removes it from the folder counters', () => {
    expectDropped('channel', makeChannelDialog(7654321, 4));
  });

  test('forum: dropping it removes it from the folder counters', () => {
    expectDropped('forum', makeChannelDialog(1234567, 5, true));
  });

  test('forum: archiving it moves its unread count to the archive', () => {
    const dialogsStorage: any = getClient().managers.dialogsStorage;
    const dialog = makeChannelDialog(1234568, 5, true);
    const {peerId} = dialog;

    expect(snapshot(FOLDER_ID_ALL, peerId).inPeerIds).toBe(true);

    dialog.folder_id = FOLDER_ID_ARCHIVE;
    dialogsStorage.processDialogForFilters(dialog);

    const main = snapshot(FOLDER_ID_ALL, peerId);
    const archive = snapshot(FOLDER_ID_ARCHIVE, peerId);
    console.log('[forum/archived] folder0:', main, 'folder1:', archive);

    expect(archive.inPeerIds).toBe(true);
    expect(main.inPeerIds).toBe(false);
  });

  test.each([
    ['chats', false, 1],
    ['messages', true, 4]
  ])('the main counter in %s leaves the open chat out', async(_, countMessages, others) => {
    const {managers} = getClient();
    const dialogsStorage: any = managers.dialogsStorage;
    const {peerId} = makeUserDialog(777001, 3);
    makeChannelDialog(7654322, 4);
    const folder = dialogsStorage.getFolder(FOLDER_ID_ALL);
    for(const id of [...folder.unreadPeerIds]) {
      if(id !== peerId && id !== (7654322 as any).toPeerId(true)) dialogsStorage.dropDialogOnDeletion(id);
    }

    let openPeerId: PeerId | undefined = peerId;
    const onCount = vi.fn();
    const {ask, stop} = watchMainUnreadBadge(
      managers as any,
      () => ({includeMuted: true, includeMutedFolders: true, countMessages}),
      onCount,
      () => openPeerId
    );
    await ask();
    expect(onCount).toHaveBeenLastCalledWith(others);
    onCount.mockClear();
    rootScope.dispatchEventSingle('folder_unread', folder);
    await vi.waitFor(() => expect(onCount).toHaveBeenLastCalledWith(others));

    openPeerId = undefined;
    await ask();
    expect(onCount).toHaveBeenLastCalledWith(countMessages ? others + 3 : others + 1);
    stop();
  });

  test.each([
    ['listed in the archive', 777001, true],
    ['below the loaded part of the archive', 777002, false]
  ])('a chat %s, back in the main list by the server\'s answer, leaves nothing unread in the archive', (_, userId, isListed) => {
    const dialogsStorage: any = getClient().managers.dialogsStorage;
    const dialog = makeUserDialog(userId, 3);
    const {peerId} = dialog;
    dialog.folder_id = FOLDER_ID_ARCHIVE;
    dialogsStorage.processDialogForFilters(dialog);
    expect(snapshot(FOLDER_ID_ARCHIVE, peerId).inPeerIds).toBe(true);
    // the list ends above the chat, while its unread mark is counted
    if(!isListed) {
      const {dialogs} = dialogsStorage.getFolder(FOLDER_ID_ARCHIVE);
      dialogs.splice(dialogs.indexOf(dialog), 1);
    }

    const {folder_id: _folderId, peerId: _peerId, ...answer} = structuredClone(dialog);
    answer.unread_count = 1;
    dialogsStorage.saveDialog({dialog: answer, ignoreOffsetDate: true});

    expect(snapshot(FOLDER_ID_ARCHIVE, peerId).inPeerIds).toBe(false);
    expect(snapshot(FOLDER_ID_ALL, peerId).inPeerIds).toBe(true);
  });

  test('a chat below the loaded part, archived by the server\'s answer, leaves nothing unread in a folder without the archive', () => {
    const {dialogsStorage, filtersStorage}: any = getClient().managers;
    const dialog = makeUserDialog(777003, 3);
    const {peerId} = dialog;
    filtersStorage.getFilter(FILTER_ID).pFlags.exclude_archived = true;
    expect(snapshot(FILTER_ID, peerId).inPeerIds).toBe(true);
    for(const id of [FOLDER_ID_ALL, FILTER_ID]) {
      const {dialogs} = dialogsStorage.getFolder(id);
      dialogs.splice(dialogs.indexOf(dialog), 1);
    }

    const {folder_id: _folderId, peerId: _peerId, ...answer} = structuredClone(dialog);
    // * one of groups alone, where the chat was never counted
    filtersStorage.saveDialogFilter({...structuredClone(filtersStorage.getFilter(FILTER_ID)), id: 3, pFlags: {groups: true}}, false);
    const modify = vi.spyOn(dialogsStorage, 'modifyFolderUnreadCount');
    dialogsStorage.saveDialog({dialog: {...answer, folder_id: FOLDER_ID_ARCHIVE}, ignoreOffsetDate: true});
    // * a folder it was not counted in is not recounted: each such call has every tab ask for the folder anew
    const removedFrom = modify.mock.calls.filter((args) => args[6]).map(([folderId]) => folderId);
    modify.mockRestore();
    expect(removedFrom.sort()).toEqual([FOLDER_ID_ALL, FILTER_ID].sort());

    expect(snapshot(FOLDER_ID_ALL, peerId).inPeerIds).toBe(false);
    expect(snapshot(FILTER_ID, peerId).inPeerIds).toBe(false);
    expect(snapshot(FOLDER_ID_ARCHIVE, peerId).inPeerIds).toBe(true);
  });

  it('moves a chat in and out of a folder of contacts as its user becomes one and stops being one', () => {
    const {appUsersManager, dialogsStorage} = getClient().managers as any;
    const dialog = makeUserDialog(CONTACT_USER_ID, 1);
    const held = () => dialogsStorage.getFolderDialogs(FILTER_ID, false).includes(dialog);
    const saveUser = (contact: boolean) => appUsersManager.saveApiUsers([{
      _: 'user', id: CONTACT_USER_ID, access_hash: '0', first_name: 'Delete', last_name: 'Test', pFlags: contact ? {contact: true} : {}
    }]);
    expect(held()).toBe(true);
    saveUser(false);
    expect(held()).toBe(false);
    saveUser(true);
    expect(held()).toBe(true);
  });
});
