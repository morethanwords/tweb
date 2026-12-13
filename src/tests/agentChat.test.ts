import '@helpers/peerIdPolyfill';
import {afterEach, describe, expect, test, vi} from 'vitest';
import {ChatType} from '@components/chat/chatType';
import {isAgentBotPeer, isBubblelessChat} from '@components/chat/agent/agentChat';

// * the settings and the app config the agent's chat is decided by
const settings = vi.hoisted(() => ({bubbleMode: true as boolean}));
const appConfig = vi.hoisted(() => ({agent_bot_ids: undefined as (number | string)[]}));
vi.mock('@stores/appSettings', () => ({appSettings: settings}));
vi.mock('@stores/appState', () => ({useAppConfig: () => appConfig}));

const AGENT_BOT = 8597026276 as PeerId;
const OTHER_BOT = 777000 as PeerId;

afterEach(() => {
  settings.bubbleMode = true;
  appConfig.agent_bot_ids = undefined;
});

describe('agent chat', () => {
  test('is the account\'s Agent bot, which the client names itself', () => {
    expect(isAgentBotPeer(AGENT_BOT)).toBe(true);
    expect(isAgentBotPeer(OTHER_BOT)).toBe(false);
  });

  test('is any bot the app config lists, by number or by string', () => {
    appConfig.agent_bot_ids = [777000];
    expect(isAgentBotPeer(OTHER_BOT)).toBe(true);
    appConfig.agent_bot_ids = ['777000'];
    expect(isAgentBotPeer(OTHER_BOT)).toBe(true);
  });

  test('is never a group or a channel', () => {
    expect(isAgentBotPeer(-AGENT_BOT as PeerId)).toBe(false);
  });
});

describe('bubble-free chat', () => {
  test('with Bubble Mode on (the default) only an agent\'s chat is bubble-free', () => {
    expect(isBubblelessChat({peerId: AGENT_BOT, type: ChatType.Chat, isAgent: true})).toBe(true);
    expect(isBubblelessChat({peerId: OTHER_BOT, type: ChatType.Chat, isAgent: false})).toBe(false);
  });

  test('with Bubble Mode off every chat is', () => {
    settings.bubbleMode = false;
    expect(isBubblelessChat({peerId: OTHER_BOT, type: ChatType.Chat, isAgent: false})).toBe(true);
    expect(isBubblelessChat({peerId: OTHER_BOT, type: ChatType.Scheduled, isAgent: false})).toBe(true);
  });

  test('never search results, previews or the admin log', () => {
    settings.bubbleMode = false;
    for(const type of [ChatType.Search, ChatType.Logs, ChatType.Static]) {
      expect(isBubblelessChat({peerId: AGENT_BOT, type, isAgent: true})).toBe(false);
    }

    // * a chat held to peek at is drawn on its wallpaper
    expect(isBubblelessChat({peerId: AGENT_BOT, type: ChatType.Chat, isAgent: true, isPreview: true})).toBe(false);
  });
});
