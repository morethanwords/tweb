// @vitest-environment ./src/tests/domEnv.ts
import {beforeEach, describe, expect, it, vi} from 'vitest';
import '@helpers/peerIdPolyfill';
import {useHasFolders} from '@stores/foldersSidebar';
import makeFiltersStorage from '@/tests/helpers/filtersStorage';
import isFolderListKnown from '@appManagers/utils/dialogs/isFolderListKnown';
import type {
  CommunityLinkedPeerKind
} from '@appManagers/utils/communities/getCommunityLinkedPeerKind';

const mocks = vi.hoisted(() => ({
  contextMenuOptions: undefined as any,
  chats: new Map<number, any>(),
  peers: new Map<number, any>(),
  dialogs: new Map<number, any>(),
  isDialogUnread: vi.fn(),
  isPeerLocalMuted: vi.fn(),
  getDialogFilters: vi.fn(),
  getDeleteButtonText: vi.fn(),
  blockUserWithConfirmation: vi.fn(),
  unblockUser: vi.fn(),
  toggleBlock: vi.fn(),
  startBot: vi.fn(),
  isUserKnownBlocked: vi.fn(),
  moveDialogsToFolder: vi.fn()
}));

vi.mock('@helpers/dom/createContextMenu', () => ({
  default: (options: any) => {
    mocks.contextMenuOptions = options;
    return options;
  }
}));

vi.mock('@environment/sharedWorkerSupport', () => ({default: true}));

vi.mock('@lib/appDialogsManager', () => ({
  default: {
    filterId: 0,
    openDialogInNewTab: vi.fn(),
    toggleForumTabByPeerId: vi.fn(),
    getSelectionForRow: (): undefined => undefined
  },
  findDialogListElement: (target: HTMLElement) => target
}));

vi.mock('@components/dialogElement', () => ({
  findDialogListElement: (target: HTMLElement) => target
}));

vi.mock('@lib/appImManager', () => ({
  default: {toggleViewAsMessages: vi.fn()}
}));

vi.mock('@lib/apiManagerProxy', () => ({
  default: {
    getChat: (chatId: ChatId) => mocks.chats.get(+chatId),
    getPeer: (peerId: PeerId) => mocks.peers.get(+peerId),
    getUser: (userId: UserId) => mocks.peers.get(+userId.toPeerId(false)),
    getCommunityDialog: (): undefined => undefined,
    isForum: () => false,
    isBotforum: () => false
  }
}));

vi.mock('@lib/rootScope', () => ({
  default: {myId: (1 as UserId).toPeerId(false)}
}));

vi.mock('@stores/appState', () => ({
  useIsFrozen: () => false,
  useAppState: () => [{savedAsForum: false}]
}));

vi.mock('@lib/langPack', () => ({
  i18n: (key: string) => document.createTextNode(key),
  _i18n: vi.fn()
}));

vi.mock('@components/createSubmenuTrigger', () => ({
  default: ({options}: any) => ({...options, onClick: vi.fn()})
}));

vi.mock('@components/popups', () => ({default: {createPopup: vi.fn()}}));
vi.mock('@components/popups/deleteDialog', () => ({default: vi.fn()}));
vi.mock('@components/popups/mute', () => ({default: vi.fn()}));
vi.mock('@components/popups/limit', () => ({default: vi.fn()}));
vi.mock('@components/popups/chatPreview', () => ({
  default: vi.fn(),
  chatPreviewAnchorFromDialogRow: vi.fn()
}));
vi.mock('@components/toast', () => ({toastNew: vi.fn()}));
vi.mock('@components/confirmationPopup', () => ({default: vi.fn()}));
vi.mock('@components/wrappers/getPeerTitle', () => ({default: vi.fn()}));
vi.mock('@components/chat/removeFee', () => ({openRemoveFeePopup: vi.fn()}));
vi.mock('@components/communities/leaveCommunity', () => ({
  default: vi.fn(),
  canLeaveCommunity: () => true
}));
vi.mock('@components/moveDialogsToFolder', () => ({default: mocks.moveDialogsToFolder}));
vi.mock('@components/clearHistory', () => ({default: vi.fn()}));
vi.mock('@components/blockUser', () => ({
  default: mocks.blockUserWithConfirmation,
  unblockUser: mocks.unblockUser
}));

import DialogsContextMenu from '@components/dialogsContextMenu';
import appDialogsManager from '@lib/appDialogsManager';
import showChatPreviewPopup from '@components/popups/chatPreview';
import * as mocked1 from '@lib/appDialogsManager';
import * as mocked2 from '@lib/appImManager';
import {registerHotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';

// the code under test reads the top level from the registry, not from the modules mocked above
registerHotReloadGuard({
  appDialogsManager: (mocked1 as any).default,
  appImManager: (mocked2 as any).default
});


const communityId = 10 as ChatId;
const communityPeerId = communityId.toPeerId(true);
const chatId = 20 as ChatId;
const peerId = chatId.toPeerId(true);
const [, setHasFolders] = useHasFolders();

const managers = {
  appUsersManager: {
    toggleBlock: mocks.toggleBlock,
    pushRecentSearch: vi.fn(),
    removeRecentSearch: vi.fn()
  },
  appCommunitiesManager: {
    isCommunityMuted: vi.fn(),
    markCommunityRead: vi.fn(),
    toggleCollapsedInDialogs: vi.fn(),
    toggleCommunityPin: vi.fn(),
    togglePeerLink: vi.fn()
  },
  appChatsManager: {
    getChat: async(id: ChatId) => mocks.chats.get(+id)
  },
  appMessagesManager: {
    startBot: mocks.startBot,
    toggleDialogPin: vi.fn().mockResolvedValue(undefined),
    getDialogOnly: async(id: PeerId) => mocks.dialogs.get(+id),
    isDialogUnread: mocks.isDialogUnread
  },
  appNotificationsManager: {
    isPeerLocalMuted: mocks.isPeerLocalMuted
  },
  appPeersManager: {
    getDeleteButtonText: mocks.getDeleteButtonText
  },
  dialogsStorage: {
    getAnyDialog: async(id: PeerId) => mocks.dialogs.get(+id),
    getTopicRights: async() => ({canManage: false, canPin: false, canDelete: false})
  },
  filtersStorage: {
    getDialogFilters: mocks.getDialogFilters
  },
  appProfileManager: {
    isUserKnownBlocked: mocks.isUserKnownBlocked
  }
} as any;

function makeRow(options: {
  peerId: PeerId,
  communityId?: ChatId,
  communityChatKind?: CommunityLinkedPeerKind
}) {
  const li = document.createElement('li');
  li.classList.add('chatlist-chat');
  li.dataset.peerId = '' + options.peerId;
  if(options.communityId !== undefined) {
    li.dataset.communityId = '' + options.communityId;
  }
  if(options.communityChatKind) {
    li.dataset.communityChatKind = options.communityChatKind;
  }
  return li;
}

async function openMenu(li: HTMLElement, options: ConstructorParameters<typeof DialogsContextMenu>[1] = {}, menuManagers = managers) {
  const menu = new DialogsContextMenu(menuManagers, options);
  menu.attach(document.createElement('ul'));
  await mocks.contextMenuOptions.onOpen(undefined, li);
  const buttons: any[] = [];
  for(const button of mocks.contextMenuOptions.buttons) {
    if(!button.verify || await button.verify()) {
      buttons.push(button);
    }
  }

  return buttons;
}

const texts = (buttons: any[]) => buttons.map((button) => button.text);

describe('DialogsContextMenu on a Community chat row', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.contextMenuOptions = undefined;
    mocks.chats = new Map<number, any>([
      [+communityId, {
        _: 'community',
        id: communityId,
        pFlags: {collapsed_in_dialogs: true},
        admin_rights: {_: 'chatAdminRights', pFlags: {manage_linked_peers: true}}
      }],
      [+chatId, {_: 'channel', id: chatId, pFlags: {megagroup: true}}]
    ]);
    mocks.peers = new Map<number, any>([
      [+communityPeerId, mocks.chats.get(+communityId)],
      [+peerId, mocks.chats.get(+chatId)]
    ]);
    mocks.dialogs = new Map<number, any>([
      [+peerId, {_: 'dialog', peerId, folder_id: 0, unread_count: 3, pFlags: {}}]
    ]);
    // as async as the real manager proxy — `!promise` is always false, so a missing
    // await here is exactly what hides the Mute item
    managers.appCommunitiesManager.isCommunityMuted.mockResolvedValue(false);
    mocks.isDialogUnread.mockResolvedValue(true);
    mocks.isPeerLocalMuted.mockResolvedValue(true);
    mocks.getDialogFilters.mockResolvedValue([{id: 0}, {id: 1}, {id: 2}]);
    setHasFolders(true);
    mocks.getDeleteButtonText.mockResolvedValue('DeleteChat');
  });

  it('offers the regular dialog actions on a joined chat', async() => {
    const buttons = await openMenu(makeRow({
      peerId,
      communityId,
      communityChatKind: 'joined'
    }));

    expect(texts(buttons)).toEqual([
      'OpenInNewTab',
      'ChatList.Context.Preview',
      'MarkAsRead',
      'ChatList.Context.Unmute',
      'Community.RemoveChat',
      'ClearHistory',
      'Delete'
    ]);
  });

  it('can remove a recent search peer even when it has no dialog', async() => {
    mocks.dialogs.clear();
    const buttons = await openMenu(makeRow({peerId}), {recentSearch: true});

    expect(texts(buttons)).toEqual(['OpenInNewTab', 'DeleteFromRecent']);
    expect(managers.appUsersManager.pushRecentSearch).not.toHaveBeenCalled();
    buttons.find((button) => button.text === 'DeleteFromRecent').onClick();
    expect(managers.appUsersManager.removeRecentSearch).toHaveBeenCalledWith(peerId);
  });

  it('promotes a recent search peer opened in a new tab', async() => {
    const row = makeRow({peerId});
    const buttons = await openMenu(row, {recentSearch: true});

    buttons.find((button) => button.text === 'OpenInNewTab').onClick(new MouseEvent('click'));
    expect(appDialogsManager.openDialogInNewTab).toHaveBeenCalledWith(row);
    expect(managers.appUsersManager.pushRecentSearch).toHaveBeenCalledWith(peerId);
  });

  it('uses the main chat list pin state in recent search while a folder is selected', async() => {
    appDialogsManager.filterId = 2;
    try {
      const buttons = await openMenu(makeRow({peerId}), {recentSearch: true});
      expect(texts(buttons)).toContain('ChatList.Context.Pin');
      expect(texts(buttons)).toContain('DeleteFromRecent');
    } finally {
      appDialogsManager.filterId = 0;
    }
  });

  it('offers dialog actions for top peers independently of the selected folder', async() => {
    appDialogsManager.filterId = 2;
    try {
      const buttons = await openMenu(makeRow({peerId}), {useDialogFolder: true});
      expect(texts(buttons)).toContain('OpenInNewTab');
      expect(texts(buttons)).toContain('ChatList.Context.Pin');
      expect(texts(buttons)).toContain('MarkAsRead');
      expect(texts(buttons)).not.toContain('DeleteFromRecent');
    } finally {
      appDialogsManager.filterId = 0;
    }
  });

  it('previews the matching message when opened from a message search result', async() => {
    const row = makeRow({peerId});
    row.dataset.mid = '123';
    const buttons = await openMenu(row, {useDialogFolder: true});

    buttons.find((button) => button.text === 'ChatList.Context.Preview').onClick();
    expect(showChatPreviewPopup).toHaveBeenCalledWith(expect.objectContaining({
      peerId,
      lastMsgId: 123
    }));
  });

  it('allows cleanup again after a search menu has closed', async() => {
    const row = makeRow({peerId});
    await openMenu(row, {useDialogFolder: true});
    mocks.contextMenuOptions.onClose();

    expect(row.classList.contains('menu-open')).toBe(false);
    expect(() => mocks.contextMenuOptions.onClose()).not.toThrow();
  });

  it('pins archived search results in the archive', async() => {
    mocks.dialogs.get(+peerId).folder_id = 1;
    for(const options of [{useDialogFolder: true}, {recentSearch: true}]) {
      const buttons = await openMenu(makeRow({peerId}), options);
      buttons.find((button) => button.text === 'ChatList.Context.Pin').onClick();

      expect(managers.appMessagesManager.toggleDialogPin).toHaveBeenLastCalledWith({
        peerId,
        filterId: 1,
        topicOrSavedId: undefined
      });
    }
  });

  it('drops the chat-list placement actions while the Community is folded', async() => {
    const buttons = await openMenu(makeRow({
      peerId,
      communityId,
      communityChatKind: 'joined'
    }));

    expect(texts(buttons)).not.toContain('AddToFolder');
    expect(texts(buttons)).not.toContain('ChatList.Context.Pin');
    expect(texts(buttons)).not.toContain('Archive');
  });

  it('offers them back once the Community shows its chats separately', async() => {
    mocks.chats.get(+communityId).pFlags = {};
    const buttons = await openMenu(makeRow({
      peerId,
      communityId,
      communityChatKind: 'joined'
    }));

    expect(texts(buttons)).toEqual([
      'OpenInNewTab',
      'ChatList.Context.Preview',
      'MarkAsRead',
      'AddToFolder',
      'ChatList.Context.Pin',
      'ChatList.Context.Unmute',
      'Archive',
      'Community.RemoveChat',
      'ClearHistory',
      'Delete'
    ]);
  });

  it('keeps a chat we only watch down to what it can actually do', async() => {
    mocks.dialogs.clear();
    const buttons = await openMenu(makeRow({
      peerId,
      communityId,
      communityChatKind: 'viewable'
    }));

    expect(texts(buttons)).toEqual([
      'OpenInNewTab',
      'ChatList.Context.Preview',
      'Community.RemoveChat'
    ]);
  });

  it('leaves a chat we cannot even open with the link action alone', async() => {
    mocks.dialogs.clear();
    for(const kind of ['requestable', 'hidden'] as const) {
      const buttons = await openMenu(makeRow({
        peerId,
        communityId,
        communityChatKind: kind
      }));

      expect(texts(buttons)).toEqual(['Community.RemoveChat']);
    }
  });

  it('gives no menu at all on such a chat when we cannot manage the links', async() => {
    mocks.dialogs.clear();
    mocks.chats.get(+communityId).admin_rights = undefined;
    const buttons = await openMenu(makeRow({
      peerId,
      communityId,
      communityChatKind: 'requestable'
    }));

    expect(texts(buttons)).toEqual([]);
  });

  it('offers the Community-wide actions on the Community row itself', async() => {
    const buttons = await openMenu(makeRow({
      peerId: communityPeerId,
      communityId
    }));

    expect(texts(buttons)).toEqual([
      'OpenInNewTab',
      'Community.View',
      'ChatList.Context.Pin',
      'ChatList.Context.Mute',
      'Community.ShowSeparately',
      'Community.Leave'
    ]);
    expect(texts(buttons)).not.toContain('Community.RemoveChat');
  });

  it('flips that to Unmute once the whole Community is muted', async() => {
    managers.appCommunitiesManager.isCommunityMuted.mockResolvedValue(true);
    const buttons = await openMenu(makeRow({
      peerId: communityPeerId,
      communityId
    }));

    expect(texts(buttons)).toContain('ChatList.Context.Unmute');
    expect(texts(buttons)).not.toContain('ChatList.Context.Mute');
  });
});

describe('DialogsContextMenu on a private chat row', () => {
  const userId = 30 as UserId;
  const userPeerId = userId.toPeerId(false);

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.contextMenuOptions = undefined;
    mocks.chats = new Map<number, any>();
    mocks.peers = new Map<number, any>([
      [+userPeerId, {_: 'user', id: userId, pFlags: {}}]
    ]);
    mocks.dialogs = new Map<number, any>([
      [+userPeerId, {_: 'dialog', peerId: userPeerId, folder_id: 0, unread_count: 0, pFlags: {}}]
    ]);
    mocks.isDialogUnread.mockResolvedValue(false);
    mocks.isPeerLocalMuted.mockResolvedValue(false);
    mocks.getDialogFilters.mockResolvedValue([{id: 0}, {id: 1}]);
    setHasFolders(false);
    mocks.getDeleteButtonText.mockResolvedValue('DeleteChat');
    mocks.isUserKnownBlocked.mockResolvedValue(false);
  });

  it('opens the menu without asking again for a known empty folder list', async() => {
    const storage = makeFiltersStorage();
    const invokeApiSingle = vi.fn(async() => ({
      _: 'messages.dialogFilters', pFlags: {}, filters: [{_: 'dialogFilterDefault'}]
    }));
    storage.apiManager = {invokeApiSingle};
    const filters = await storage.getDialogFiltersToStart();
    expect(isFolderListKnown(filters)).toBe(true);
    invokeApiSingle.mockClear();

    const items = texts(await openMenu(makeRow({peerId: userPeerId}), {}, {...managers, filtersStorage: storage}));
    expect(items).toContain('ChatList.Context.Pin');
    expect(items).not.toContain('AddToFolder');
    expect(invokeApiSingle).not.toHaveBeenCalled();
  });

  it('blocks someone who is not a contact with the confirmation the chat\'s menu shows', async() => {
    const buttons = await openMenu(makeRow({peerId: userPeerId}));
    expect(texts(buttons)).toContain('BlockUser');
    expect(texts(buttons)).not.toContain('Unblock');

    buttons.find((button) => button.text === 'BlockUser').onClick();
    expect(mocks.blockUserWithConfirmation).toHaveBeenCalledWith({peerId: userPeerId});
  });

  it.each([
    [false, 'lng_profile_block_bot'],
    [true, 'BotRestart']
  ] as const)('offers the bot action for blocked=%s', async(blocked, action) => {
    mocks.peers.set(+userPeerId, {_: 'user', id: userId, pFlags: {bot: true}});
    mocks.isUserKnownBlocked.mockResolvedValue(blocked);
    const buttons = await openMenu(makeRow({peerId: userPeerId}));
    expect(texts(buttons).filter((text) => ['lng_profile_block_bot', 'BotRestart', 'BlockUser', 'Unblock'].includes(text))).toEqual([action]);
    await buttons.find((button) => button.text === action).onClick();
    if(blocked) expect(mocks.startBot).toHaveBeenCalledWith(userId);
    else expect(mocks.toggleBlock).toHaveBeenCalledWith(userPeerId, true);
    expect(mocks.blockUserWithConfirmation).not.toHaveBeenCalled();
    expect(mocks.unblockUser).not.toHaveBeenCalled();
  });

  it('unblocks someone already blocked', async() => {
    mocks.isUserKnownBlocked.mockResolvedValue(true);
    const buttons = await openMenu(makeRow({peerId: userPeerId}));
    expect(texts(buttons)).toContain('Unblock');
    expect(texts(buttons)).not.toContain('BlockUser');

    buttons.find((button) => button.text === 'Unblock').onClick();
    expect(mocks.unblockUser).toHaveBeenCalledWith(userPeerId);
  });

  it('offers neither for a contact, a deleted account or oneself', async() => {
    for(const pFlags of [{contact: true}, {deleted: true}]) {
      mocks.peers.set(+userPeerId, {_: 'user', id: userId, pFlags});
      const buttons = await openMenu(makeRow({peerId: userPeerId}));
      expect(texts(buttons)).not.toContain('BlockUser');
      expect(texts(buttons)).not.toContain('Unblock');
    }

    const myPeerId = (1 as UserId).toPeerId(false);
    mocks.peers.set(+myPeerId, {_: 'user', id: 1, pFlags: {self: true}});
    mocks.dialogs.set(+myPeerId, {_: 'dialog', peerId: myPeerId, folder_id: 0, unread_count: 0, pFlags: {}});
    const buttons = await openMenu(makeRow({peerId: myPeerId}));
    expect(texts(buttons)).not.toContain('BlockUser');
  });

  it('reads a topic as the forum does, its mentions with it', async() => {
    const topicId = 15;
    const readTopics = managers.appMessagesManager.readTopics = vi.fn();
    mocks.dialogs.set(+peerId, {_: 'forumTopic', id: topicId, peerId, top_message: 20, unread_count: 3, unread_mentions_count: 1, pFlags: {}});
    mocks.isDialogUnread.mockResolvedValue(true);
    const row = makeRow({peerId});
    row.dataset.threadId = '' + topicId;
    const buttons = await openMenu(row);
    await buttons.find((button) => button.text === 'MarkAsRead').onClick();
    expect(readTopics).toHaveBeenCalledWith({peerId, topicIds: [topicId]});
  });

  it('does not archive the service notifications chat, but takes it out of the archive and mutes it', async() => {
    const servicePeerId = (777000 as UserId).toPeerId(false);
    const dialog = {_: 'dialog', peerId: servicePeerId, folder_id: 0, unread_count: 0, pFlags: {}};
    mocks.peers.set(+servicePeerId, {_: 'user', id: 777000, pFlags: {}});
    mocks.dialogs.set(+servicePeerId, dialog);
    const listed = texts(await openMenu(makeRow({peerId: servicePeerId})));
    expect(listed).not.toContain('Archive');
    expect(listed).toContain('ChatList.Context.Mute');

    mocks.dialogs.set(+servicePeerId, {...dialog, folder_id: 1});
    expect(texts(await openMenu(makeRow({peerId: servicePeerId})))).toContain('Unarchive');
  });

  it('archives and takes out of the archive the way the selection does', async() => {
    for(const [folderId, text] of [[0, 'Archive'], [1, 'Unarchive']] as const) {
      mocks.dialogs.get(+userPeerId).folder_id = folderId;
      const buttons = await openMenu(makeRow({peerId: userPeerId}));
      await buttons.find((button) => button.text === text).onClick();
      expect(mocks.moveDialogsToFolder).toHaveBeenLastCalledWith([userPeerId], 1 - folderId, managers);
    }
  });

  it('keeps Delete last, where the menu renames it', async() => {
    const buttons = await openMenu(makeRow({peerId: userPeerId}));
    expect(texts(buttons)[buttons.length - 1]).toBe('Delete');
  });
});
