import canSharePreparedMessageTo from '@appManagers/utils/inlineBots/canSharePreparedMessageTo';

const BOT_ID = 777 as BotId;
const user = (id: number | BotId, bot?: boolean) => ({_: 'user', id, pFlags: bot ? {bot: true} : {}}) as any;

describe('canSharePreparedMessageTo', () => {
  it('offers people, and not bots, when only private chats are allowed', () => {
    const types = new Set<any>(['inlineQueryPeerTypePM']);
    expect(canSharePreparedMessageTo(user(1), BOT_ID, types)).toBe(true);
    expect(canSharePreparedMessageTo(user(2, true), BOT_ID, types)).toBe(false);
    expect(canSharePreparedMessageTo(user(BOT_ID, true), BOT_ID, types)).toBe(false);
  });

  it('offers other bots with BotPM and the preparing bot with SameBotPM only', () => {
    expect(canSharePreparedMessageTo(user(2, true), BOT_ID, new Set<any>(['inlineQueryPeerTypeBotPM']))).toBe(true);
    expect(canSharePreparedMessageTo(user(1), BOT_ID, new Set<any>(['inlineQueryPeerTypeBotPM']))).toBe(false);
    expect(canSharePreparedMessageTo(user(BOT_ID, true), BOT_ID, new Set<any>(['inlineQueryPeerTypeSameBotPM']))).toBe(true);
    expect(canSharePreparedMessageTo(user(2, true), BOT_ID, new Set<any>(['inlineQueryPeerTypeSameBotPM']))).toBe(false);
    expect(canSharePreparedMessageTo(user(BOT_ID, true), BOT_ID, new Set<any>(['inlineQueryPeerTypeBotPM']))).toBe(true);
  });

  it('keeps groups and channels as they were', () => {
    const group = {_: 'chat', pFlags: {}} as any;
    const megagroup = {_: 'channel', pFlags: {megagroup: true}} as any;
    const channel = {_: 'channel', pFlags: {broadcast: true}} as any;
    expect(canSharePreparedMessageTo(group, BOT_ID, new Set<any>(['inlineQueryPeerTypeChat']))).toBe(true);
    expect(canSharePreparedMessageTo(megagroup, BOT_ID, new Set<any>(['inlineQueryPeerTypeChat']))).toBe(true);
    expect(canSharePreparedMessageTo(channel, BOT_ID, new Set<any>(['inlineQueryPeerTypeBroadcast']))).toBe(true);
    expect(canSharePreparedMessageTo(channel, BOT_ID, new Set<any>(['inlineQueryPeerTypeChat']))).toBe(false);
    expect(canSharePreparedMessageTo(group, BOT_ID, new Set<any>(['inlineQueryPeerTypePM']))).toBe(false);
  });
});
