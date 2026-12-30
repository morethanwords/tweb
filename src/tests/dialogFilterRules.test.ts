import {AppMessagesManager} from '@appManagers/appMessagesManager';
import {AppNotificationsManager} from '@appManagers/appNotificationsManager';
import {FOLDER_ID_ARCHIVE, MUTE_UNTIL} from '@appManagers/constants';
import type {DialogFilter} from '@layer';
import makeDialogPeers from '@/tests/helpers/dialogPeers';
import {makeContactUser, makeUser} from '@/tests/helpers/contactsManager';
import makeDialogFilter, {inputPeerUser} from '@/tests/helpers/dialogFilter';
import {createListeningAllChatsStorage, DIALOG_DATE, makeDialog} from '@/tests/helpers/dialogsStorage';
import makeFiltersStorage from '@/tests/helpers/filtersStorage';

function setup() {
  const {appChatsManager, appPeersManager, appUsersManager} = makeDialogPeers({
    40: {_: 'chat', pFlags: {}},
    50: {_: 'channel', pFlags: {megagroup: true}},
    60: {_: 'channel', pFlags: {broadcast: true}}
  });
  Object.assign(appUsersManager.getUsers(), {
    10: makeContactUser(10, 'Alice'),
    20: makeUser(20, 'Bob'),
    30: {...makeUser(30, 'Weather'), pFlags: {bot: true}}
  });
  const dialogs = [10, 20, 30, -40, -50, -60].map((peerId) => makeDialog(peerId, {
    peerId,
    peer: appPeersManager.getOutputPeer(peerId),
    folder_id: 0
  }));
  const appMessagesManager = new AppMessagesManager();
  Object.assign(appMessagesManager, {appPeersManager, getDialogOnly: (id: PeerId) => dialogs.find((d) => d.peerId === id)});
  const appNotificationsManager = new AppNotificationsManager();
  Object.assign(appNotificationsManager, {appPeersManager, appChatsManager, timeManager: {getServerTime: () => DIALOG_DATE}});
  const filters = makeFiltersStorage();
  Object.assign(filters, {appMessagesManager, appUsersManager, appPeersManager, appNotificationsManager});

  function members(raw: DialogFilter) {
    filters.saveDialogFilter(raw);
    return dialogs.filter((dialog) => filters.testDialogForFilterId(dialog, 2)).map((dialog) => dialog.peerId);
  }

  function matches(pFlags: DialogFilter.dialogFilter['pFlags'], peers: Partial<DialogFilter.dialogFilter> = {}) {
    return members(makeDialogFilter(2, 2, {pFlags, ...peers}));
  }

  const [contact, stranger, bot, group] = dialogs;
  return {matches, members, contact, stranger, bot, group, appNotificationsManager};
}

describe('chat folder membership', () => {
  test('bots have their own category and supergroups belong with basic groups', () => {
    const {matches} = setup();
    expect(matches({contacts: true, groups: true})).toEqual([10, -40, -50]);
    expect(matches({non_contacts: true, broadcasts: true})).toEqual([20, -60]);
    expect(matches({bots: true})).toEqual([30]);
  });

  test('a shared folder includes its pinned channel and invited group only', () => {
    const {members} = setup();
    expect(members({
      _: 'dialogFilterChatlist',
      id: 2,
      pFlags: {has_my_invites: true},
      title: {_: 'textWithEntities', text: 'Work', entities: []},
      pinned_peers: [{_: 'inputPeerChannel', channel_id: 60, access_hash: '1'}],
      include_peers: [{_: 'inputPeerChat', chat_id: 40}]
    })).toEqual([-40, -60]);
  });

  test('explicit exclusions override the chat type and explicit additions override read and archive rules', () => {
    const {matches, contact, stranger, bot} = setup();
    stranger.folder_id = FOLDER_ID_ARCHIVE;
    bot.folder_id = FOLDER_ID_ARCHIVE;
    contact.unread_count = 1;

    expect(matches({contacts: true, exclude_archived: true, exclude_read: true}, {
      exclude_peers: [inputPeerUser(10)],
      include_peers: [inputPeerUser(20)],
      pinned_peers: [inputPeerUser(30)]
    })).toEqual([20, 30]);
  });

  test('a reaction alone does not put a read chat in the unread folder', () => {
    const {matches, contact, stranger} = setup();
    contact.unread_reactions_count = 1;
    stranger.unread_count = 2;
    expect(matches({contacts: true, non_contacts: true, exclude_read: true})).toEqual([20]);
  });

  // tdesktop data/notify/data_notify_settings.cpp:547-559 gives the peer's choice priority.
  test('a group can override the default mute, a mention bypasses it but not an archive exclusion', () => {
    const {matches, group, appNotificationsManager} = setup();
    Object.assign(appNotificationsManager, {peerSettings: {
      notifyChats: {_: 'peerNotifySettings', mute_until: MUTE_UNTIL},
      notifyPeer: {'-50': {_: 'peerNotifySettings', mute_until: 0}}
    }});
    group.unread_count = 1;
    const flags = {groups: true, exclude_muted: true, exclude_archived: true} as const;
    expect(matches(flags)).toEqual([-50]);
    group.unread_mentions_count = 1;
    expect(matches(flags)).toEqual([-40, -50]);
    group.folder_id = FOLDER_ID_ARCHIVE;
    expect(matches(flags)).toEqual([-50]);
  });
});

test('a folder has its own pin order and retains the unpinned chat among its dated rows', async() => {
  const {storage, order, save, listeners} = await createListeningAllChatsStorage();
  const filters = makeFiltersStorage();
  Object.assign(filters, {
    dialogsStorage: storage,
    rootScope: {dispatchEvent: (event: string, value: unknown) => listeners.get(event)?.(value)},
    appMessagesManager: storage,
    apiManager: {invokeApi: async() => true}
  });
  Object.assign(storage, {filtersStorage: filters});
  await filters.getDialogFilters(true, {
    _: 'messages.dialogFilters',
    pFlags: {},
    filters: [{_: 'dialogFilterDefault'}, makeDialogFilter(2, 2, {
      pinned_peers: [20, 10].map(inputPeerUser),
      include_peers: [30, 40].map(inputPeerUser)
    })]
  });

  save(10, 1, DIALOG_DATE + 2);
  save(20, 1, DIALOG_DATE + 1);
  save(30, 1, DIALOG_DATE, {fields: {pFlags: {pinned: true}}});
  save(40, 1, DIALOG_DATE + 3);
  expect(order()).toEqual([30, 40, 10, 20]);
  expect(order(2)).toEqual([20, 10, 40, 30]);

  await filters.reorderPinnedDialogs(2, [10, 20]);
  expect(order(2)).toEqual([10, 20, 40, 30]);
  await filters.toggleDialogPin(20, 2);
  expect(order(2)).toEqual([10, 40, 20, 30]);
  expect(order()).toEqual([30, 40, 10, 20]);
});
