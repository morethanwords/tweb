// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import {render} from 'solid-js/web';
import {getMiddleware} from '@helpers/middleware';
import ListenerSetter from '@helpers/listenerSetter';
import rootScope from '@lib/rootScope';
import {registerHotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import {openContextMenu} from '@/tests/helpers/contextMenuCapture';
import {makeBannedParticipant} from '@/tests/helpers/participants';

// * no workers to start for a menu
vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));
vi.mock('@helpers/dom/createContextMenu', () => import('@/tests/helpers/contextMenuCapture'));
vi.mock('@helpers/dom/customProperties', () => ({default: {getProperty: () => '#ffffff'}}));

const chatId = 10 as ChatId;
const groupPeerId = chatId.toPeerId(true);
const myId = (1 as UserId).toPeerId(false);
const memberId = (20 as UserId).toPeerId(false);

const PROFILE = 'VoiceChat.OpenProfile';
const MESSAGES = 'StatisticSearchUserHistory';

const appImManager = {
  isSamePeer: vi.fn(() => false),
  setInnerPeer: vi.fn(),
  chat: {peerId: groupPeerId, initSearch: vi.fn()}
};
const showPeerProfilePopup = vi.fn();
const openUserPermissionsTab = vi.fn();
const getParticipant = vi.fn();
const slider = {};
let chat: any;

const managers: any = {
  appChatsManager: {getChat: async() => chat},
  appProfileManager: {getParticipant}
};

const group = (rights: any) => ({_: 'channel', id: chatId, pFlags: {megagroup: true}, ...rights});
const adminRights = (pFlags: any) => ({admin_rights: {_: 'chatAdminRights', pFlags}});
const member = {_: 'channelParticipant', user_id: 20, date: 1};

const middlewareHelper = getMiddleware();
let AppStatisticsTab: any;
let dispose: VoidFunction;

beforeAll(async() => {
  stubBrowserGlobals();
  registerHotReloadGuard({
    appImManager: appImManager as any,
    appDialogsManager: {createChatList: () => document.createElement('ul')} as any,
    showPeerProfilePopup,
    tabs: {openUserPermissionsTab} as any
  });
  AppStatisticsTab = (await import('@components/sidebarRight/tabs/statistics')).default;
}, 60_000);

beforeEach(() => {
  vi.clearAllMocks();
  rootScope.myId = myId;
  chat = group({pFlags: {megagroup: true, creator: true}});
  getParticipant.mockResolvedValue(member);
  appImManager.chat.peerId = groupPeerId;
  appImManager.setInnerPeer.mockResolvedValue(true);
  appImManager.isSamePeer.mockReturnValue(false);
});

afterEach(() => {
  dispose?.();
  document.body.replaceChildren();
});

/** The group's statistics with this person in "Top members", and the menu of their row. */
const openMenu = async(peerId = memberId) => {
  const row = document.createElement('a');
  row.classList.add('chatlist-chat');
  row.dataset.peerId = '' + peerId;

  const tab = Object.assign(Object.create(AppStatisticsTab.prototype), {
    chatId,
    slider,
    managers,
    isMegagroup: true,
    stats: {_: 'stats.megagroupStats'},
    graphDcIds: new Map(),
    listenerSetter: new ListenerSetter(),
    middlewareHelper
  });
  dispose = render(
    () => tab._construct([], [{container: row, peerId}], [], [], () => ({count: 0, rendered: []})),
    document.body.appendChild(document.createElement('div'))
  );

  const buttons = await openContextMenu(row);
  return {
    texts: buttons.map((button) => button.text),
    press: (text: string) => buttons.find((button) => button.text === text)!.onClick()
  };
};

test('the menu opens the person\'s profile', async() => {
  (await openMenu()).press(PROFILE);
  expect(showPeerProfilePopup).toHaveBeenCalledWith({peerId: memberId});
});

test('it finds what they wrote in the group, once the group is open', async() => {
  let opened!: (value: boolean) => void;
  appImManager.setInnerPeer.mockReturnValue(new Promise((resolve) => opened = resolve));
  (await openMenu()).press(MESSAGES);
  expect(appImManager.setInnerPeer).toHaveBeenCalledWith({peerId: groupPeerId});
  expect(appImManager.chat.initSearch).not.toHaveBeenCalled();
  opened(true);
  await vi.waitFor(() => expect(appImManager.chat.initSearch).toHaveBeenCalledWith({filterPeerId: memberId}));
});

test('the group open beside the statistics is not opened again, which would close the search', async() => {
  appImManager.isSamePeer.mockReturnValue(true);
  (await openMenu()).press(MESSAGES);
  await vi.waitFor(() => expect(appImManager.chat.initSearch).toHaveBeenCalledWith({filterPeerId: memberId}));
  expect(appImManager.setInnerPeer).not.toHaveBeenCalled();
});

test('the search waits for a history kept in memory to go up, which ends the search there was', async() => {
  let shown!: VoidFunction;
  Object.assign(appImManager.chat, {setPeerPromise: new Promise<void>((resolve) => shown = resolve)});
  try {
    (await openMenu()).press(MESSAGES);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(appImManager.chat.initSearch).not.toHaveBeenCalled();
    shown();
    await vi.waitFor(() => expect(appImManager.chat.initSearch).toHaveBeenCalledWith({filterPeerId: memberId}));
  } finally {
    Object.assign(appImManager.chat, {setPeerPromise: undefined});
  }
});

test('it does not search another chat opened meanwhile', async() => {
  (await openMenu()).press(MESSAGES);
  appImManager.chat.peerId = memberId;
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(appImManager.chat.initSearch).not.toHaveBeenCalled();
});

test('whoever may add admins promotes a member from it', async() => {
  chat = group(adminRights({add_admins: true}));
  const menu = await openMenu();
  expect(menu.texts).toEqual([PROFILE, MESSAGES, 'SetAsAdmin']);
  menu.press('SetAsAdmin');
  expect(openUserPermissionsTab).toHaveBeenCalledWith(slider, chatId, member, true);
});

test('an admin\'s rights are edited, but not by one who did not promote them', async() => {
  chat = group(adminRights({add_admins: true}));
  getParticipant.mockResolvedValue({_: 'channelParticipantAdmin', pFlags: {can_edit: true}, user_id: 20, promoted_by: 1, date: 1});
  expect((await openMenu()).texts).toEqual([PROFILE, MESSAGES, 'EditAdminRights']);
  dispose();

  getParticipant.mockResolvedValue({_: 'channelParticipantAdmin', pFlags: {}, user_id: 20, promoted_by: 30, date: 1});
  expect((await openMenu()).texts).toEqual([PROFILE, MESSAGES]);
});

test('an admin without the right to add others is not offered it, and the menu waits for no request', async() => {
  chat = group(adminRights({ban_users: true}));
  expect((await openMenu()).texts).toEqual([PROFILE, MESSAGES]);
  expect(getParticipant).not.toHaveBeenCalled();
});

test('nobody is promoted who has left the group, nor oneself', async() => {
  getParticipant.mockRejectedValue({type: 'USER_NOT_PARTICIPANT'});
  expect((await openMenu()).texts).toEqual([PROFILE, MESSAGES]);
  dispose();

  getParticipant.mockResolvedValue(makeBannedParticipant(memberId));
  expect((await openMenu()).texts).toEqual([PROFILE, MESSAGES]);
  dispose();

  expect((await openMenu(myId)).texts).toEqual([PROFILE, MESSAGES]);
});
