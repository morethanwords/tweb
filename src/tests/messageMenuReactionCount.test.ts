// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import {AppMessagesManager} from '@appManagers/appMessagesManager';
import getPeerId from '@appManagers/utils/peers/getPeerId';
import ChatContextMenu from '@components/chat/contextMenu';
import {ChatType} from '@components/chat/chatType';
import StackedAvatars from '@components/stackedAvatars';
import {applyLocalLangPack} from '@/tests/helpers/localLangPack';

beforeAll(applyLocalLangPack);

test.each([
  [3, '2/3 Reacted'],
  [2, '2 Reacted'],
  [1, '2 Reacted']
])('the message menu counts two reactions by one person with %i readers', async(readerCount, expected) => {
  const peerId = (109).toPeerId(true);
  const readers = [201, 202, 203].slice(0, readerCount).map((user_id) => ({user_id, date: 42}));
  const reactions = ['🔥', '👍'].map((emoticon) => ({
    _: 'messagePeerReaction', peer_id: {_: 'peerUser', user_id: 201}, date: 43, pFlags: {},
    reaction: {_: 'reactionEmoji', emoticon}
  }));
  const message = {
    _: 'message', mid: 11, peerId, pFlags: {out: true}, message: 'Hello',
    reactions: {
      _: 'messageReactions', pFlags: {can_see_list: true}, recent_reactions: reactions,
      results: reactions.map(({reaction}) => ({_: 'reactionCount', count: 1, reaction}))
    }
  };
  const appPeersManager = {getPeerId, getPeer: async() => ({participants_count: 4})};
  const appMessagesManager = {
    appPeersManager,
    getGroupsFirstMessage: async() => message,
    canViewMessageReadParticipants: async() => true,
    getMessageReadParticipants: async() => readers,
    appReactionsManager: {getMessageReactionsList: async() => ({count: reactions.length, reactions})},
    getMessageReactionsListAndReadParticipants: AppMessagesManager.prototype.getMessageReactionsListAndReadParticipants
  };
  vi.spyOn(StackedAvatars.prototype, 'render').mockResolvedValue([]);
  const menu = new ChatContextMenu({
    type: ChatType.Chat, peerId, selection: {isSelecting: false}, input: {}, appConfig: {}
  } as any, {appPeersManager, appMessagesManager} as any);
  Object.assign(menu, {
    message, mainMessage: message, peerId,
    createReactionsMenu: () => ({init: async() => false, cleanup: vi.fn()})
  });
  const filterButtons = menu['filterButtons'].bind(menu);
  menu['filterButtons'] = (buttons) => filterButtons(buttons.filter((button) => button.localName === 'views'));
  const {element} = (await menu['init']((value) => value))!;
  await vi.waitFor(() => expect(menu['canOpenReactedList']).toBe(true));
  expect(element.querySelector('.btn-menu-item-text-fake')?.textContent).toBe(expected);
  menu.destroy();
  element.remove();
});
