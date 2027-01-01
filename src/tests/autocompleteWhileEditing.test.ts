// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import {AppProfileManager} from '@appManagers/appProfileManager';
import AutocompleteHelperController from '@components/chat/autocompleteHelperController';
import ChatInput from '@components/chat/input';
import MentionsHelper from '@components/chat/mentionsHelper';
import deferred from '@/tests/helpers/deferred';

vi.mock('@lib/appImManager', () => ({AppImManager: class {}, APP_TABS: {}, default: {}}));

function setup() {
  const host = Object.assign(Object.create(ChatInput.prototype), {
    chat: {
      peerId: (5 as ChatId).toPeerId(true),
      appSettings: {emoji: {suggest: false}, stickers: {suggest: 'all'}},
      canSend: async() => true
    },
    btnPreloader: document.createElement('div'),
    knownGuestBots: new Set(),
    inlineQueryGeneration: 0,
    autocompleteHelperController: {hideOtherHelpers: vi.fn()},
    stickersHelper: {checkEmoticon: vi.fn()},
    commandsHelper: {checkQuery: vi.fn(async() => true)},
    inlineHelper: {checkQuery: vi.fn(async() => ({user: {}, renderPromise: Promise.resolve()}))}
  }) as any;
  return {host, type: (value: string) => host.checkAutocomplete(value, value.length, [])};
}

test.each(['messageEntityEmoji', 'messageEntityCustomEmoji'])('stickers require a lone %s even when the caret stays after it', async(_) => {
  const {host} = setup();
  const emoji = '🔥';
  const check = (text: string) => host.checkAutocomplete(text, emoji.length, [{_, offset: 0, length: emoji.length}]);
  await check(emoji + ' Meet at seven');
  expect(host.stickersHelper.checkEmoticon).not.toHaveBeenCalled();
  await check(emoji);
  expect(host.stickersHelper.checkEmoticon).toHaveBeenCalledWith(emoji);
});

test('an inline bot gets the whole query even when Delete only changes the text after the caret', async() => {
  const {host} = setup();
  const caret = '@wiki New'.length;
  await host.checkAutocomplete('@wiki Neww York', caret, []);
  await host.checkAutocomplete('@wiki New York', caret, []);
  expect(host.inlineHelper.checkQuery.mock.calls.map((call: unknown[]) => call[2])).toEqual(['Neww York', 'New York']);
});

test('only a leading @ puts recent inline bots ahead of group members', async() => {
  const {host, type} = setup();
  const bot = 501, member = 502, memberBot = 503;
  const appUsersManager = {
    getTopPeers: async(type: string) => type === 'bots_inline' ? [{id: bot, rating: 2}, {id: memberBot, rating: 1}] : [],
    getUser: (id: PeerId) => ({_: 'user', id, pFlags: {bot: id !== member}})
  };
  const appProfileManager = Object.assign(new AppProfileManager(), {
    appUsersManager,
    appChatsManager: {isChannel: () => false},
    getChatFull: async() => ({participants: {participants: [{user_id: member}, {user_id: memberBot}]}})
  });
  host.managers = {appUsersManager, appProfileManager};
  host.autocompleteHelperController = new AutocompleteHelperController();
  host.mentionsHelper = new MentionsHelper(document.createElement('div'), host.autocompleteHelperController, host, host.managers);

  async function suggestions(text: string) {
    const rows = deferred<{peerId: PeerId}[]>();
    host.mentionsHelper.render = rows.resolve;
    await type(text);
    return (await rows.promise).map(({peerId}) => peerId);
  }

  expect(await suggestions('@')).toEqual([bot, memberBot, member]);
  expect(await suggestions('Спасибо, @')).toEqual([member, memberBot]);
  expect(await suggestions('شكراً\n@')).toEqual([member, memberBot]);
});
