import '@helpers/peerIdPolyfill';
import type {Chat, ForumTopic, User} from '@layer';
import type {AppManagers} from '@lib/managers';
import {makeAnsweringManagers} from '@/tests/helpers/answeringManagers';
import getPeerTitleText from '@components/wrappers/getPeerTitleText';

const {cache, dialogsStorage} = vi.hoisted(() => ({
  cache: {getUser: vi.fn(), getChat: vi.fn()},
  dialogsStorage: {getForumTopic: vi.fn()}
}));
vi.mock('@lib/apiManagerProxy', () => ({default: cache}));
vi.mock('@lib/rootScope', () => ({default: {managers: {dialogsStorage}}}));
vi.mock('@lib/getProxiedManagers', () => ({}));
vi.mock('@lib/langPack', () => import('@/tests/mocks/stubModule'));

const surname: User.user = {_: 'user', id: 11, pFlags: {}, last_name: 'De Luca'};
const unnamed: User.user = {
  _: 'user', id: 12, pFlags: {},
  usernames: [
    {_: 'username', username: 'former', pFlags: {}},
    {_: 'username', username: 'riverbank', pFlags: {active: true}},
    {_: 'username', username: 'second', pFlags: {active: true}}
  ]
};
const bot: User.user = {
  _: 'user', id: 13, pFlags: {bot: true, bot_forum_view: true}, bot_info_version: 1, first_name: 'Travel Assistant'
};
const topic = {_: 'forumTopic', id: 42, title: 'Weekend in Rome'} satisfies Pick<ForumTopic.forumTopic, '_' | 'id' | 'title'>;
const channel: Chat.channel = {
  _: 'channel', id: 21, pFlags: {broadcast: true}, title: 'Local News',
  linked_monoforum_id: 22, date: 0, photo: {_: 'chatPhotoEmpty'}
};
const monoforum: Chat.channel = {
  ...channel, id: 22, pFlags: {megagroup: true, monoforum: true}, title: 'Direct messages',
  linked_monoforum_id: channel.id
};

const getForumTopic = async(peerId: PeerId, threadId: number) =>
  peerId === bot.id && threadId === topic.id ? topic : undefined;
const getUser = (id: UserId) => [surname, unnamed, bot].find((user) => user.id === id);
const getChat = (id: ChatId) => [channel, monoforum].find((chat) => chat.id === id);
const managers = makeAnsweringManagers({
  'appUsersManager.getUser': getUser,
  'appChatsManager.getChat': getChat,
  'dialogsStorage.getForumTopic': getForumTopic
}) as AppManagers;

describe.each([false, true])('peer titles with useManagers=%s', (useManagers) => {
  const source = useManagers ? {useManagers, managers} : {};

  beforeEach(() => {
    cache.getUser.mockImplementation(useManagers ? () => undefined : getUser);
    cache.getChat.mockImplementation(useManagers ? () => undefined : getChat);
    dialogsStorage.getForumTopic.mockImplementation(useManagers ? () => undefined : getForumTopic);
  });

  test('a surname alone also works as the short name', async() => {
    const peerId = surname.id.toPeerId();
    expect(await getPeerTitleText({...source, peerId})).toBe('De Luca');
    expect(await getPeerTitleText({...source, peerId, onlyFirstName: true})).toBe('De Luca');
  });

  test('the first active username stands in for a missing name', async() => {
    expect(await getPeerTitleText({...source, peerId: unnamed.id.toPeerId()})).toBe('riverbank');
  });

  test('a bot topic has its own title, while the chat keeps the bot name', async() => {
    const peerId = bot.id.toPeerId();
    expect(await getPeerTitleText({...source, peerId, threadId: topic.id})).toBe('Weekend in Rome');
    expect(await getPeerTitleText({...source, peerId})).toBe('Travel Assistant');
  });

  test('a channel and its direct messages both display the channel title', async() => {
    expect(await getPeerTitleText({...source, peerId: monoforum.id.toPeerId(true)})).toBe('Local News');
    expect(await getPeerTitleText({...source, peerId: channel.id.toPeerId(true)})).toBe('Local News');
  });
});
