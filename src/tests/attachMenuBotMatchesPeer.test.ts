import '@helpers/peerIdPolyfill';
import attachMenuBotMatchesPeer, {AttachMenuChatKind} from '@appManagers/utils/attachMenuBots/attachMenuBotMatchesPeer';
import type {AttachMenuPeerType} from '@layer';

// A bot of the attachment menu is offered in a chat of exactly one kind: its own private chat, another bot's, a
// user's, a group or a channel - and only when it lists that kind.

const BOT_ID = 7 as BotId;

const types = (...names: AttachMenuPeerType['_'][]) => ({
  bot_id: BOT_ID,
  peer_types: names.map((_) => ({_}) as AttachMenuPeerType)
});

const chatOf = (kind: 'sameBot' | 'otherBot' | 'user' | 'group' | 'channel'): AttachMenuChatKind => ({
  peerId: kind === 'group' || kind === 'channel' ? (-5 as ChatId).toPeerId(true) : ((kind === 'sameBot' ? BOT_ID : 99) as UserId).toPeerId(false),
  isBot: kind === 'sameBot' || kind === 'otherBot',
  isAnyGroup: kind === 'group',
  isBroadcast: kind === 'channel'
});

describe('attachMenuBotMatchesPeer', () => {
  test('a user-only bot is not offered in a chat with a bot', () => {
    const bot = types('attachMenuPeerTypePM');
    expect(attachMenuBotMatchesPeer(bot, chatOf('user'))).toBe(true);
    expect(attachMenuBotMatchesPeer(bot, chatOf('otherBot'))).toBe(false);
    expect(attachMenuBotMatchesPeer(bot, chatOf('sameBot'))).toBe(false);
  });

  test('a bots-only bot is not offered in its own chat', () => {
    const bot = types('attachMenuPeerTypeBotPM');
    expect(attachMenuBotMatchesPeer(bot, chatOf('otherBot'))).toBe(true);
    expect(attachMenuBotMatchesPeer(bot, chatOf('sameBot'))).toBe(false);
    expect(attachMenuBotMatchesPeer(bot, chatOf('user'))).toBe(false);
  });

  test('a bot for its own chat is offered there alone', () => {
    const bot = types('attachMenuPeerTypeSameBotPM');
    expect(attachMenuBotMatchesPeer(bot, chatOf('sameBot'))).toBe(true);
    expect(attachMenuBotMatchesPeer(bot, chatOf('otherBot'))).toBe(false);
    expect(attachMenuBotMatchesPeer(bot, chatOf('user'))).toBe(false);
  });

  test('groups and channels', () => {
    expect(attachMenuBotMatchesPeer(types('attachMenuPeerTypeChat'), chatOf('group'))).toBe(true);
    expect(attachMenuBotMatchesPeer(types('attachMenuPeerTypeChat'), chatOf('channel'))).toBe(false);
    expect(attachMenuBotMatchesPeer(types('attachMenuPeerTypeBroadcast'), chatOf('channel'))).toBe(true);
    expect(attachMenuBotMatchesPeer(types('attachMenuPeerTypeBroadcast'), chatOf('group'))).toBe(false);
  });

  test('any listed kind is enough', () => {
    const bot = types('attachMenuPeerTypePM', 'attachMenuPeerTypeChat');
    expect(attachMenuBotMatchesPeer(bot, chatOf('user'))).toBe(true);
    expect(attachMenuBotMatchesPeer(bot, chatOf('group'))).toBe(true);
    expect(attachMenuBotMatchesPeer(bot, chatOf('channel'))).toBe(false);
  });
});
