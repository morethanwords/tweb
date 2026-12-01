import '@helpers/peerIdPolyfill';
import type {Chat, ChatFull} from '@layer';
import {getMiddleware} from '@helpers/middleware';
import ListenerSetter from '@helpers/listenerSetter';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';

// * the copy of the worker's chats the tab reads
const {mirroredChats, apiManagerProxy} = vi.hoisted(() => {
  const mirroredChats = {} as Record<string, Chat>;
  return {mirroredChats, apiManagerProxy: {getChat: (id: ChatId) => mirroredChats[id]}};
});
vi.mock('@lib/apiManagerProxy', () => ({default: apiManagerProxy}));

let ChatType: typeof import('@components/sidebarRight/tabs/chatType')['default'];
let renderSolidJSTab: typeof import('@components/solidJsTabs/scaffoldSolidJSTab')['renderSolidJSTab'];
// * the tab's graph wants the browser APIs jsdom lacks on import
beforeAll(async() => {
  stubBrowserGlobals();
  ChatType = (await import('@components/sidebarRight/tabs/chatType')).default;
  ({renderSolidJSTab} = await import('@components/solidJsTabs/scaffoldSolidJSTab'));
  // * what the app's root registers, as far as the tab uses it
  (await import('@lib/solidjs/hotReloadGuardProvider')).registerHotReloadGuard({apiManagerProxy} as any);
}, 60_000);

let dispose: VoidFunction;
afterEach(() => {
  dispose?.();
  document.body.replaceChildren();
});

const CHAT_ID = 300 as ChatId;

async function open(chat: Partial<Chat.channel>) {
  mirroredChats[CHAT_ID] = {
    _: 'channel',
    id: CHAT_ID,
    access_hash: '1',
    title: 'Group',
    date: 0,
    ...chat,
    pFlags: {megagroup: true, creator: true, ...chat.pFlags}
  } as Chat.channel;

  const chatFull = {
    _: 'channelFull',
    id: CHAT_ID,
    pFlags: {},
    about: '',
    exported_invite: {_: 'chatInviteExported', pFlags: {permanent: true}, link: 'https://t.me/+link', admin_id: 1, date: 0}
  } as ChatFull.channelFull;

  const appChatsManager = {
    isBroadcast: async() => false,
    toggleJoinRequest: vi.fn(),
    toggleJoinToSend: vi.fn()
  };

  const content = document.body.appendChild(document.createElement('div'));
  const tab = {
    payload: {chatId: CHAT_ID, chatFull},
    managers: {appChatsManager, appProfileManager: {getCachedFullChat: async() => chatFull}},
    container: document.createElement('div'),
    title: document.createElement('div'),
    content,
    scrollable: content.appendChild(document.createElement('div')),
    middlewareHelper: getMiddleware(),
    listenerSetter: new ListenerSetter(),
    close: vi.fn()
  };

  const rendered = renderSolidJSTab(ChatType, tab as any, document.createElement('div'));
  dispose = rendered.dispose;
  await rendered.ready;

  // * no language pack here: a row's title is its key
  const approvalRow = Array.from(content.querySelectorAll('.row'))
  .find((row) => row.querySelector('.row-title')?.textContent === 'ChannelSettingsJoinRequest');

  return {
    approvalShown: !approvalRow.closest('.hide'),
    approvalOn: approvalRow.querySelector<HTMLInputElement>('input[type=checkbox]').checked,
    saveShown: content.querySelector('.btn-corner').classList.contains('is-visible'),
    appChatsManager
  };
}

// * a group's type screen opens with the group's settings as they are, and has nothing to save until one is changed
describe('a group\'s type screen', () => {
  test('shows a public group\'s approval of new members on, with nothing to save', async() => {
    const shown = await open({username: 'publicgroup', pFlags: {join_request: true}});
    expect(shown).toMatchObject({approvalShown: true, approvalOn: true, saveShown: false});
    expect(shown.appChatsManager.toggleJoinRequest).not.toHaveBeenCalled();
  });

  test('shows a public group\'s approval off when it is off', async() => {
    const shown = await open({username: 'publicgroup'});
    expect(shown).toMatchObject({approvalShown: true, approvalOn: false, saveShown: false});
  });

  test('has no approval switch for a private group', async() => {
    const shown = await open({});
    expect(shown).toMatchObject({approvalShown: false, saveShown: false});
  });
});
