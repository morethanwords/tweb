// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import type {Chat, ChatAdminRights, ChatFull} from '@layer';
import {getMiddleware} from '@helpers/middleware';
import ListenerSetter from '@helpers/listenerSetter';
import {makeAnsweringManagers} from '@/tests/helpers/answeringManagers';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import {makeSupergroup} from '@/tests/helpers/supergroup';

vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));
// parts of the screen that are not looked at here
vi.mock('@components/avatarEdit', () => ({
  default: class {
    public container = document.createElement('div');
    public clear() {}
  }
}));
vi.mock('@components/communities/communityEditState', () => ({saveChatAvatar: vi.fn()}));
vi.mock('@components/openBoosts', () => ({default: vi.fn()}));
vi.mock('@components/stars/transactionHistory', () => ({default: (): null => null}));
vi.mock('@components/wrappers/messageForReply', () => ({default: vi.fn()}));

let EditChat: typeof import('@components/sidebarRight/tabs/editChat')['default'];
let renderSolidJSTab: typeof import('@components/solidJsTabs/scaffoldSolidJSTab')['renderSolidJSTab'];
// the tab's graph wants the browser APIs jsdom lacks on import
beforeAll(async() => {
  stubBrowserGlobals();
  EditChat = (await import('@components/sidebarRight/tabs/editChat')).default;
  ({renderSolidJSTab} = await import('@components/solidJsTabs/scaffoldSolidJSTab'));
  const {default: I18n, i18n, join} = await import('@lib/langPack');
  const nothing = (): null => null;
  (await import('@lib/solidjs/hotReloadGuardProvider')).registerHotReloadGuard({
    AvatarNewTsx: nothing,
    CommunityLinkSection: nothing,
    PeerTitleTsx: nothing,
    I18n,
    i18n,
    join
  } as any);
}, 60_000);

let dispose: VoidFunction;
afterEach(() => {
  dispose?.();
  document.body.replaceChildren();
});

/** The titles of the rows an admin sees on the chat's edit screen */
async function open(chat: Chat.channel, full: Partial<ChatFull.channelFull> = {}) {
  const chatId = chat.id as ChatId;
  const content = document.body.appendChild(document.createElement('div'));
  const tab = {
    payload: {chatId},
    managers: makeAnsweringManagers({
      'appProfileManager.getChatFull': () => ({_: 'channelFull', id: chatId, pFlags: {}, about: '', participants_count: 2, ...full}),
      'appChatsManager.getChat': () => chat,
      'apiManager.getAppConfig': () => ({forum_upgrade_participants_min: 200}),
      'appReactionsManager.getAvailableReactions': () => [],
      'appCommunitiesManager.getJoinedCommunities': () => [],
      'appMessagesManager.getWelcomeMessages': () => []
    }),
    container: document.createElement('div'),
    title: document.createElement('div'),
    content,
    middlewareHelper: getMiddleware(),
    listenerSetter: new ListenerSetter(),
    slider: {},
    close: vi.fn()
  };

  const rendered = renderSolidJSTab(EditChat, tab as any, content);
  dispose = rendered.dispose;
  await rendered.ready;

  // no language pack here: a row's title is its key
  const getTitles = () => Array.from(content.querySelectorAll('.row-title'), (title) => title.textContent);
  await vi.waitFor(() => expect(getTitles()).toContain('PeerInfo.Administrators'));
  return getTitles();
}

describe('a group\'s history for new members', () => {
  test('is up to an admin who may ban', async() => {
    expect(await open(makeSupergroup({admin: {ban_users: true}}))).toContain('ChatHistory');
    dispose();
    expect(await open(makeSupergroup({admin: {pin_messages: true}}))).not.toContain('ChatHistory');
  });

  test('is up to the owner of a private group', async() => {
    expect(await open(makeSupergroup({creator: true}))).toContain('ChatHistory');
  });

  test.each<[string, Partial<Chat.channel>, Partial<ChatFull.channelFull>]>([
    ['a forum', {pFlags: {megagroup: true, creator: true, forum: true}}, {}],
    ['a public group', {username: 'publicgroup'}, {}],
    ['a group linked to a channel', {}, {linked_chat_id: 100}]
  ])('is always open in %s', async(_, chat, full) => {
    expect(await open({...makeSupergroup({creator: true}), ...chat}, full)).not.toContain('ChatHistory');
  });
});

test('topics are offered by the count of members the chat itself may come without', async() => {
  const chat = makeSupergroup({creator: true});
  expect(chat.participants_count).toBeUndefined();
  expect(await open(chat, {participants_count: 200})).toContain('Topics');
  dispose();
  expect(await open(chat, {participants_count: 199})).not.toContain('Topics');
});

describe('a channel without a discussion group', () => {
  const makeChannel = (admin: ChatAdminRights['pFlags']) => {
    return {...makeSupergroup({admin}), pFlags: {broadcast: true}} as Chat.channel;
  };

  test('is offered one only to an admin who may change its info', async() => {
    expect(await open(makeChannel({change_info: true}))).toContain('PeerInfo.Discussion');
    dispose();
    expect(await open(makeChannel({post_messages: true}))).not.toContain('PeerInfo.Discussion');
  });
});
