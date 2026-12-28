import '@helpers/peerIdPolyfill';
import type {Chat, ChatAdminRights} from '@layer';

const mocks = vi.hoisted(() => ({
  openUserPermissionsTab: vi.fn(),
  showPickUserPopup: vi.fn(),
  getChat: vi.fn(),
  managers: {} as any,
  addBotToChat: vi.fn(),
  leaving: false
}));

vi.mock('@lib/accounts/getCurrentAccount', async(importOriginal) => ({
  ...await importOriginal<typeof import('@lib/accounts/getCurrentAccount')>(),
  getManagersSession: () => ({accountNumber: 1, ended: false}),
  isSessionLeaving: () => mocks.leaving
}));
vi.mock('@lib/solidjs/hotReloadGuardProvider', () => ({
  hotReloadGuard: {
    tabs: {openUserPermissionsTab: mocks.openUserPermissionsTab},
    appSidebarRight: {toggleSidebar: vi.fn()},
    appImManager: {setInnerPeer: vi.fn()}
  }
}));
vi.mock('@components/popups/pickUser', () => ({default: mocks.showPickUserPopup}));
vi.mock('@components/confirmationPopup', () => ({default: vi.fn()}));
vi.mock('@components/toast', () => ({toastNew: vi.fn()}));
vi.mock('@components/wrappers/peerTitle', () => ({default: vi.fn()}));
vi.mock('@lib/rootScope', () => ({default: {managers: mocks.managers, addEventListener: vi.fn(), dispatchEvent: vi.fn()}}));
vi.mock('@lib/apiManagerProxy', () => ({default: {getChat: mocks.getChat}}));

import showAddBotToChat, {openBotAdminEditor} from '@components/popups/addBotToChat';
import {toastNew} from '@components/toast';
import parseBotAdminRights from '@appManagers/utils/bots/parseBotAdminRights';

const channel = {
  _: 'channel',
  id: 100,
  pFlags: {broadcast: true, creator: true},
  admin_rights: {_: 'chatAdminRights', pFlags: {add_admins: true}}
} as Chat.channel;

function open() {
  const managers = {
    appProfileManager: {getParticipantOrMissing: vi.fn(() => Promise.resolve({
      participant: {_: 'channelParticipant', user_id: 7, date: 0},
      missing: true
    }))}
  } as any;
  return openBotAdminEditor({managers, chat: channel, botId: 7, rights: {_: 'chatAdminRights', pFlags: {}}});
}

describe('the admin rights editor offered for a bot', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.leaving = false;
  });

  test('opens for the account it was offered in', async() => {
    await open();
    expect(mocks.openUserPermissionsTab).toHaveBeenCalledTimes(1);
  });

  test('is not opened once the tab is on its way to another account', async() => {
    mocks.leaving = true;
    await open();
    expect(mocks.openUserPermissionsTab).not.toHaveBeenCalled();
  });
});

describe('a bot link with a start code, followed to a chat where admins can be added', () => {
  const BOT_ID = 7 as BotId;
  const CHAT_ID = 100 as ChatId;
  const group = {_: 'channel', id: CHAT_ID, pFlags: {megagroup: true, creator: true}} as Chat.channel;
  const rights: ChatAdminRights = {_: 'chatAdminRights', pFlags: {delete_messages: true}};

  async function follow(link: Omit<Parameters<typeof showAddBotToChat>[0], 'botId'>, chat = group) {
    mocks.getChat.mockReturnValue(chat);
    Object.assign(mocks.managers, {
      appMessagesManager: {addBotToChat: mocks.addBotToChat},
      appUsersManager: {getUser: async() => ({_: 'user', id: BOT_ID, pFlags: {bot: true}})},
      appProfileManager: {
        getProfile: async() => ({
          _: 'userFull',
          pFlags: {},
          bot_group_admin_rights: rights,
          bot_broadcast_admin_rights: rights
        }),
        getParticipantOrMissing: async() => ({participant: {_: 'channelParticipant', user_id: BOT_ID, date: 0}, missing: true})
      }
    });

    await showAddBotToChat({botId: BOT_ID, startParam: 'CODE', ...link});
    await mocks.showPickUserPopup.mock.lastCall![0].onSelect([{peerId: CHAT_ID.toPeerId(true)}]);
    return mocks.openUserPermissionsTab.mock.lastCall?.[4].addingBot;
  }

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.leaving = false;
  });

  test('gives the bot the code at once when no rights are asked for, and leaves its rights alone', async() => {
    expect(await follow({scope: 'all', requestedRights: parseBotAdminRights(undefined)})).toBeUndefined();
    expect(mocks.addBotToChat).toHaveBeenCalledExactlyOnceWith(BOT_ID, CHAT_ID, 'CODE');
  });

  test('adds no bot for an admin who may not add members', async() => {
    const adminRights: ChatAdminRights = {_: 'chatAdminRights', pFlags: {add_admins: true}};
    await follow({scope: 'all'}, {...group, pFlags: {megagroup: true}, admin_rights: adminRights} as Chat.channel);
    expect(mocks.addBotToChat).not.toHaveBeenCalled();
    expect(toastNew).toHaveBeenCalledWith({langPackKey: 'Error.RequestPeer.NoRights.Group'});
  });

  test('sends the code after the bot is made an admin when rights are asked for', async() => {
    expect(await follow({scope: 'groupAdmin', requestedRights: rights})).toMatchObject({startParam: 'CODE', sendStartAfterAdmin: true});
    expect(mocks.addBotToChat).not.toHaveBeenCalled();
  });

  test('sends no group code to a channel', async() => {
    expect((await follow({scope: 'all', requestedRights: parseBotAdminRights(undefined)}, channel)).sendStartAfterAdmin).toBe(false);
    expect(mocks.addBotToChat).not.toHaveBeenCalled();
  });
});
