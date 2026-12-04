import '@helpers/peerIdPolyfill';
import {constructWebApp, importWebApp, MINI_APP_BOT_ID as BOT_ID, webAppBridge} from '@/tests/mocks/webAppBridge';
import {startAccountSwitch} from '@/tests/helpers/accountSwitch';
import {registerHotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {ChatType} from '@components/chat/chatType';

const mocks = vi.hoisted(() => ({
  pickUser: vi.fn(),
  toastNew: vi.fn()
}));

vi.mock('@components/popups/pickUser', () => ({showPickUser3Popup: mocks.pickUser}));
vi.mock('@components/toast', async(importOriginal) => ({
  ...(await importOriginal<typeof import('@components/toast')>()),
  toastNew: mocks.toastNew
}));

const CHAT_A = (100 as ChatId).toPeerId(true);
const CHAT_B = (200 as ChatId).toPeerId(true);
const CHAT_C = (300 as ChatId).toPeerId(true);
const QUERY = 'cats';

let WebApp: typeof import('@components/webApp')['default'];

beforeAll(async() => {
  WebApp = await importWebApp();
}, 120_000);

/**
 * A bot's mini app opened from a chat (`peerId`, `threadId`), or from none (the side menu), while the chat open now is
 * `openChat`; the app asks to start an inline query (web_app_switch_inline_query). `canSendInline`: whether the bot's
 * inline results can be sent there; `onMigratedLookup`: what happens while the chat's supergroup is looked up
 */
function openMiniApp(
  opened: {peerId?: PeerId, threadId?: number},
  openChat: {peerId: PeerId, threadId?: number, type?: ChatType},
  {migratedTo, canSendInline = true, onMigratedLookup, onOpen, isChatColumnShown = true, joinChat}: {
    // * an invite's check, opened while joining a chat
    joinChat?: object,
    migratedTo?: PeerId,
    canSendInline?: boolean,
    onMigratedLookup?: () => void,
    onOpen?: () => void,
    // * a phone shows one column at a time
    isChatColumnShown?: boolean
  } = {}
) {
  const switchInlineQuery = vi.fn();
  const setInnerPeer = vi.fn(async() => onOpen?.());
  const canSendToPeer = vi.fn(async() => canSendInline);
  registerHotReloadGuard({appImManager: {
    chat: {type: ChatType.Chat, ...openChat},
    setInnerPeer,
    isChatColumnShown: () => isChatColumnShown
  }} as any);

  const webApp = constructWebApp(WebApp, {botId: BOT_ID, ...opened}, {
    appUsersManager: {getUser: async() => ({_: 'user', id: BOT_ID, bot_inline_placeholder: 'Search…'})},
    appPeersManager: {getPeerMigratedTo: async(): Promise<PeerId> => {
      onMigratedLookup?.();
      return migratedTo;
    }},
    appMessagesManager: {canSendToPeer},
    appInlineBotsManager: {switchInlineQuery}
  });
  webApp.joinChat = joinChat;

  return {
    switchInlineQuery,
    setInnerPeer,
    canSendToPeer,
    ask: (chatTypes?: string[]) => webAppBridge.listeners.web_app_switch_inline_query({query: QUERY, chat_types: chatTypes})
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

test('the query goes to the chat the app was opened in, which is opened for it, not to the chat open now', async() => {
  const {switchInlineQuery, setInnerPeer, canSendToPeer, ask} = openMiniApp({peerId: CHAT_A, threadId: 3}, {peerId: CHAT_B});
  await ask();
  expect(canSendToPeer).toHaveBeenCalledWith(CHAT_A, 3, 'send_inline');
  expect(switchInlineQuery).toHaveBeenCalledWith(CHAT_A, 3, BOT_ID, QUERY);
  expect(setInnerPeer).toHaveBeenCalledWith({peerId: CHAT_A, threadId: 3});
});

test('an app opened from no chat has none to put the query in', async() => {
  const {switchInlineQuery, setInnerPeer, ask} = openMiniApp({}, {peerId: CHAT_B});
  await ask();
  expect(switchInlineQuery).not.toHaveBeenCalled();
  expect(setInnerPeer).not.toHaveBeenCalled();
});

test('an invite\'s check has no chat to put the query in, not even its bot\'s', async() => {
  const {switchInlineQuery, setInnerPeer, ask} = openMiniApp({peerId: BOT_ID.toPeerId(false)}, {peerId: CHAT_B}, {joinChat: {queryIds: ['1']}});
  await ask();
  expect(switchInlineQuery).not.toHaveBeenCalled();
  expect(setInnerPeer).not.toHaveBeenCalled();
});

test('in the chat it was opened in, the query goes there as before', async() => {
  const {switchInlineQuery, setInnerPeer, ask} = openMiniApp({peerId: CHAT_A}, {peerId: CHAT_A});
  await ask();
  expect(switchInlineQuery).toHaveBeenCalledWith(CHAT_A, undefined, BOT_ID, QUERY);
  expect(setInnerPeer).not.toHaveBeenCalled();
});

test('kinds of chat to pick from: the picked chat, as before', async() => {
  mocks.pickUser.mockResolvedValue(CHAT_B);
  const {switchInlineQuery, setInnerPeer, ask} = openMiniApp({}, {peerId: CHAT_A, threadId: 3});
  await ask(['groups']);
  expect(mocks.pickUser).toHaveBeenCalledWith(['groups'], ['send_inline']);
  expect(setInnerPeer).toHaveBeenCalledWith({peerId: CHAT_B, threadId: undefined});
  expect(switchInlineQuery).toHaveBeenCalledWith(CHAT_B, undefined, BOT_ID, QUERY);
});

test('a basic group upgraded while the app was open gets the query in its supergroup', async() => {
  const {switchInlineQuery, setInnerPeer, ask} = openMiniApp({peerId: CHAT_A}, {peerId: CHAT_C}, {migratedTo: CHAT_C});
  await ask();
  expect(switchInlineQuery).toHaveBeenCalledWith(CHAT_C, undefined, BOT_ID, QUERY);
  expect(setInnerPeer).not.toHaveBeenCalled();
});

test('a chat that takes no inline results is said so, and neither opened nor written into', async() => {
  const {switchInlineQuery, setInnerPeer, ask} = openMiniApp({peerId: CHAT_A}, {peerId: CHAT_B}, {canSendInline: false});
  await ask();
  expect(mocks.toastNew).toHaveBeenCalledWith({langPackKey: 'GlobalAttachInlineRestricted'});
  expect(setInnerPeer).not.toHaveBeenCalled();
  expect(switchInlineQuery).not.toHaveBeenCalled();
});

test('the chat open in another view (its scheduled messages) is opened for it', async() => {
  const {switchInlineQuery, setInnerPeer, ask} = openMiniApp({peerId: CHAT_A}, {peerId: CHAT_A, type: ChatType.Scheduled});
  await ask();
  expect(setInnerPeer).toHaveBeenCalledWith({peerId: CHAT_A, threadId: undefined});
  expect(switchInlineQuery).toHaveBeenCalledWith(CHAT_A, undefined, BOT_ID, QUERY);
});

test('the chat covered by another column of a phone (the bot\'s profile) is brought back for it', async() => {
  const {switchInlineQuery, setInnerPeer, ask} = openMiniApp({peerId: CHAT_A}, {peerId: CHAT_A}, {isChatColumnShown: false});
  await ask();
  expect(setInnerPeer).toHaveBeenCalledWith({peerId: CHAT_A, threadId: undefined});
  expect(switchInlineQuery).toHaveBeenCalledWith(CHAT_A, undefined, BOT_ID, QUERY);
});

test('a switch of the account while the chat opens writes no query', async() => {
  const {switchInlineQuery, setInnerPeer, ask} = openMiniApp({peerId: CHAT_A}, {peerId: CHAT_B}, {onOpen: startAccountSwitch});
  await ask();
  expect(setInnerPeer).toHaveBeenCalled();
  expect(switchInlineQuery).not.toHaveBeenCalled();
});

test('a switch of the account while the chat is looked up opens nothing', async() => {
  const {switchInlineQuery, setInnerPeer, ask} = openMiniApp({peerId: CHAT_A}, {peerId: CHAT_B}, {onMigratedLookup: startAccountSwitch});
  await ask();
  expect(setInnerPeer).not.toHaveBeenCalled();
  expect(switchInlineQuery).not.toHaveBeenCalled();
});
