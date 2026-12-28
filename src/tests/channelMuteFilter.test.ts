// @vitest-environment ./src/tests/domEnv.ts
import {useOfflineTestClient} from './api/harness';

describe('channel mute + exclude_read folder', () => {
  const getClient = useOfflineTestClient();

  function makeChannel(id: number, title: string) {
    const chats: any = getClient().managers.appChatsManager;
    chats.saveApiChats([{
      _: 'channel',
      id,
      access_hash: '0',
      title,
      date: 0,
      version: 0,
      photo: {_: 'chatPhotoEmpty'},
      pFlags: {broadcast: true}
    }]);
    return id;
  }

  function setupExcludeReadFilter(pFlags?: {exclude_muted: true}) {
    const filtersStorage: any = getClient().managers.filtersStorage;
    filtersStorage.saveDialogFilter({
      _: 'dialogFilter',
      id: 2,
      title: {_: 'textWithEntities', text: 'Unread', entities: []},
      pFlags: {exclude_read: true, broadcasts: true, groups: true, contacts: true, non_contacts: true, bots: true, ...pFlags},
      pinned_peers: [],
      include_peers: [],
      exclude_peers: [],
      pinnedPeerIds: [],
      includePeerIds: [],
      excludePeerIds: []
    } as any, false);
  }

  function injectChannelDialog(channelId: number, opts: {unreadCount: number; topServerMid: number; readInboxServerMid: number}) {
    const dialogsStorage: any = getClient().managers.dialogsStorage;
    const idsManager: any = getClient().managers.appMessagesIdsManager;
    const apiUpdates: any = getClient().managers.apiUpdatesManager;
    apiUpdates.channelStates ??= {};
    apiUpdates.channelStates[channelId] = {pts: 1, pendingPtsUpdates: [], syncPending: null, syncLoading: null};

    const peerId = (-channelId) as PeerId;
    const topMid = idsManager.generateMessageId(opts.topServerMid, channelId);
    const readInboxMid = idsManager.generateMessageId(opts.readInboxServerMid, channelId);

    const dialog: any = {
      _: 'dialog',
      peerId,
      peer: {_: 'peerChannel', channel_id: channelId},
      top_message: topMid,
      read_inbox_max_id: readInboxMid,
      read_outbox_max_id: topMid,
      unread_count: opts.unreadCount,
      unread_mentions_count: 0,
      unread_reactions_count: 0,
      notify_settings: {_: 'peerNotifySettings'},
      folder_id: 0,
      pts: 1,
      pFlags: {},
      draft: undefined
    };
    dialogsStorage.dialogs[peerId] = dialog;
    return {peerId, dialog, topMid};
  }

  function inFolder(peerId: PeerId) {
    const dialogsStorage: any = getClient().managers.dialogsStorage;
    const indexKey = dialogsStorage.getDialogIndexKeyByFilterId(2);
    const dialog = dialogsStorage.getDialogOnly(peerId);
    return dialogsStorage.getDialogIndex(dialog, indexKey) !== undefined;
  }

  function muteUpdate(channelId: number) {
    return {
      _: 'updateNotifySettings',
      peer: {_: 'notifyPeer', peer: {_: 'peerChannel', channel_id: channelId}},
      notify_settings: {
        _: 'peerNotifySettings',
        mute_until: 2147483647,
        show_previews: true,
        silent: true
      }
    } as any;
  }

  test('UNREAD channel: mute keeps it in exclude_read; reading elsewhere removes it', () => {
    const updates: any = getClient().managers.apiUpdatesManager;
    const channelId = 900001;
    makeChannel(channelId, 'Muted Unread Channel');
    setupExcludeReadFilter();
    const topServerMid = 100;
    const {peerId, dialog} = injectChannelDialog(channelId, {unreadCount: 5, topServerMid, readInboxServerMid: 95});

    getClient().managers.dialogsStorage.processDialogForFilters(dialog);
    console.log('[unread, not muted] in folder:', inFolder(peerId));
    expect(inFolder(peerId)).toBe(true);

    updates.saveUpdate(muteUpdate(channelId));
    console.log('[after mute] in folder (still unread -> should stay):', inFolder(peerId), 'unread_count:', dialog.unread_count, 'isDialogUnread:', getClient().managers.appMessagesManager.isDialogUnread(dialog));
    expect(inFolder(peerId)).toBe(true);

    updates.saveUpdate({
      _: 'updateReadChannelInbox',
      channel_id: channelId,
      max_id: topServerMid,
      still_unread_count: 0,
      pts: 2,
      pts_count: 0
    } as any);
    console.log('[after read elsewhere] in folder (should be false):', inFolder(peerId), 'unread_count:', dialog.unread_count);
    expect(dialog.unread_count).toBe(0);
    expect(inFolder(peerId)).toBe(false);
  });

  test('deleting a channels unread messages must drop it from exclude_read (not strand it)', () => {
    const m: any = getClient().managers.appMessagesManager;
    const updates: any = getClient().managers.apiUpdatesManager;
    const idsManager: any = getClient().managers.appMessagesIdsManager;
    const channelId = 900003;
    makeChannel(channelId, 'Channel With Deleted Posts');
    setupExcludeReadFilter();

    const readInboxServerMid = 100;
    const unreadServerIds = [101, 102];
    const topServerMid = 102;
    const {peerId, dialog} = injectChannelDialog(channelId, {unreadCount: unreadServerIds.length, topServerMid, readInboxServerMid});

    const messagesStorage = m.getHistoryMessagesStorage(peerId);
    for(const serverId of unreadServerIds) {
      const mid = idsManager.generateMessageId(serverId, channelId);
      messagesStorage.set(mid, {
        _: 'message',
        mid,
        id: serverId,
        peerId,
        peer_id: {_: 'peerChannel', channel_id: channelId},
        date: 0,
        message: 'post ' + serverId,
        pFlags: {unread: true}
      });
    }

    getClient().managers.dialogsStorage.processDialogForFilters(dialog);
    console.log('[unread channel] in folder:', inFolder(peerId));
    expect(inFolder(peerId)).toBe(true);

    updates.saveUpdate({
      _: 'updateDeleteChannelMessages',
      channel_id: channelId,
      messages: unreadServerIds,
      pts: 2,
      pts_count: unreadServerIds.length
    } as any);

    console.log('[after deleting unread posts] unread_count:', dialog.unread_count, 'in folder (should be false):', inFolder(peerId));
    expect(dialog.unread_count).toBe(0);
    expect(inFolder(peerId)).toBe(false);
  });

  test('READ channel: muting it must NOT make it appear in exclude_read', () => {
    const updates: any = getClient().managers.apiUpdatesManager;
    const channelId = 900002;
    makeChannel(channelId, 'Read Channel');
    setupExcludeReadFilter();
    const {peerId, dialog} = injectChannelDialog(channelId, {unreadCount: 0, topServerMid: 50, readInboxServerMid: 50});

    getClient().managers.dialogsStorage.processDialogForFilters(dialog);
    console.log('[read, not muted] in folder (should be false):', inFolder(peerId));
    expect(inFolder(peerId)).toBe(false);

    updates.saveUpdate(muteUpdate(channelId));
    console.log('[read, muted] in folder (should be false):', inFolder(peerId), 'unread_count:', dialog.unread_count, 'isDialogUnread:', getClient().managers.appMessagesManager.isDialogUnread(dialog));
    expect(inFolder(peerId)).toBe(false);
  });

  // * as every client has it (tdesktop's ChatFilter::contains): a mention not seen keeps a read and muted chat
  test('a mention alone keeps a chat in a folder without read and muted ones, until it is seen', () => {
    const channelId = 900004;
    makeChannel(channelId, 'Muted Channel With A Mention');
    setupExcludeReadFilter({exclude_muted: true});
    const {peerId, dialog} = injectChannelDialog(channelId, {unreadCount: 0, topServerMid: 50, readInboxServerMid: 50});
    dialog.unread_mentions_count = 1;

    getClient().managers.apiUpdatesManager.saveUpdate(muteUpdate(channelId));
    expect(inFolder(peerId)).toBe(true);

    getClient().managers.appMessagesManager.modifyCachedMentionsAndSave({peerId, addMention: false});
    expect(dialog.unread_mentions_count).toBe(0);
    expect(inFolder(peerId)).toBe(false);
  });

  // * tdesktop's History::setFakeUnreadWhileOpened
  describe('a chat open in a tab', () => {
    function open(channelId: number, unreadCount: number) {
      const {filtersStorage, dialogsStorage, apiUpdatesManager} = getClient().managers;
      makeChannel(channelId, 'Open Channel');
      setupExcludeReadFilter();
      const topServerMid = 100;
      const {peerId, dialog} = injectChannelDialog(channelId, {unreadCount, topServerMid, readInboxServerMid: 95});
      dialogsStorage.processDialogForFilters(dialog);
      filtersStorage.setOpenedPeerIds([peerId]);

      const read = () => apiUpdatesManager.saveUpdate({
        _: 'updateReadChannelInbox',
        channel_id: channelId,
        max_id: topServerMid,
        still_unread_count: 0,
        pts: 2,
        pts_count: 0
      } as any);
      const isCounted = () => dialogsStorage.getFolder(2).unreadPeerIds.has(peerId);
      return {peerId, dialog, filtersStorage, dialogsStorage, read, isCounted};
    }

    test('stays in the folder once read, counted no more, till no tab has it open', () => {
      const {peerId, filtersStorage, read, isCounted} = open(900005, 5);
      const other = -900006 as PeerId;
      expect(isCounted()).toBe(true);
      read();
      expect(inFolder(peerId)).toBe(true);
      expect(isCounted()).toBe(false);

      filtersStorage.setOpenedPeerIds([other, peerId]);
      expect(inFolder(peerId)).toBe(true);
      filtersStorage.setOpenedPeerIds([other]);
      expect(inFolder(peerId)).toBe(false);
    });

    test('has the chats next to it to go to', () => {
      const {peerId, dialogsStorage, read} = open(900007, 5);
      const above = injectChannelDialog(makeChannel(900008, 'Above'), {unreadCount: 1, topServerMid: 1, readInboxServerMid: 0});
      above.dialog.index_0 = dialogsStorage.generateDialogIndex(2000000000);
      dialogsStorage.processDialogForFilters(above.dialog);
      read();
      expect(dialogsStorage.getNextDialog(peerId, false, 2)?.peerId).toBe(above.peerId);
    });

    test('does not join the folder when it was read already as it was opened', () => {
      const {peerId, dialog, dialogsStorage, read} = open(900009, 0);
      expect(inFolder(peerId)).toBe(false);
      dialog.unread_count = 1;
      dialogsStorage.processDialogForFilters(dialog);
      expect(inFolder(peerId)).toBe(true);
      read();
      expect(inFolder(peerId)).toBe(false);
    });
  });
});
