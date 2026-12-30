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
      'appChatInvitesManager.getExportedChatInvites': () => ({count: 7, invites: []}),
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

test('the invite links row shows the total returned for this admin', async() => {
  await open(makeSupergroup({admin: {invite_users: true}}));
  const title = Array.from(document.querySelectorAll('.row-title')).find((element) => element.textContent === 'InviteLinks');
  await vi.waitFor(() => expect(title?.closest('.row')?.querySelector('.row-subtitle')?.textContent).toBe('7'));
});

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

test.each([
  [false, {}, '14/14'],
  [false, {edit_rank: true}, '13/14'],
  [true, {manage_topics: true}, '14/15'],
  [true, {}, '15/15']
] as const)('permissions for members (forum: %s, restrictions: %j) show %s', async(forum, defaultBanned, expected) => {
  const chat = makeSupergroup({admin: {ban_users: true}, defaultBanned});
  if(forum) chat.pFlags.forum = true;
  await open(chat);
  const title = Array.from(document.querySelectorAll('.row-title')).find((node) => node.textContent === 'ChannelPermissions');
  expect(title?.closest('.row')?.querySelector('.row-subtitle')?.textContent).toBe(expected);
});

test('topics are offered by the count of members the chat itself may come without', async() => {
  const chat = makeSupergroup({creator: true});
  expect(chat.participants_count).toBeUndefined();
  expect(await open(chat, {participants_count: 200})).toContain('Topics');
  dispose();
  expect(await open(chat, {participants_count: 199})).not.toContain('Topics');
});

test('a group never offers to add a discussion group', async() => {
  const chat = makeSupergroup({admin: {ban_users: true}});
  expect(await open(chat)).not.toContain('LinkedChannel');
  expect(document.body.textContent).not.toContain('DiscussionInfo');
  dispose();
  expect(await open(chat, {linked_chat_id: 100})).toContain('LinkedChannel');
  expect(document.body.textContent).not.toContain('DiscussionInfo');
});

describe('a channel without a discussion group', () => {
  const makeChannel = (admin: ChatAdminRights['pFlags']) => {
    return {...makeSupergroup({admin}), pFlags: {broadcast: true}} as Chat.channel;
  };

  test('is offered one only to an admin who may change its info', async() => {
    expect(await open(makeChannel({change_info: true}))).toContain('PeerInfo.Discussion');
    expect(document.body.textContent).toContain('DiscussionInfo');
    dispose();
    expect(await open(makeChannel({change_info: true}), {linked_chat_id: 100})).toContain('PeerInfo.Discussion');
    expect(document.body.textContent).not.toContain('DiscussionInfo');
    dispose();
    expect(await open(makeChannel({post_messages: true}))).not.toContain('PeerInfo.Discussion');
    expect(document.body.textContent).not.toContain('DiscussionInfo');
  });
});
