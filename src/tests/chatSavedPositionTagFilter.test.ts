import '@/tests/mocks/chatInputIntegrationUi';
import {AppImManager} from '@lib/appImManager';
import makeSilentLogger from '@/tests/helpers/silentLogger';

/**
 * Where a chat is reopened at is kept by the chat (`saveChatPosition`): Saved Messages filtered by a reaction tag keeps
 * none, its filter not being kept with it, though the filtered history itself keeps where it is read when its look is
 * rendered anew (`ChatBubbles.getScrollPosition`, tested beside the room under an agent's question).
 */

const POSITION = {mids: [3, 2, 1], top: 120};

function makeHost(savedReaction?: any[]) {
  const getScrollPosition = vi.fn(() => ({...POSITION}));
  const host: any = {
    chatPositions: {} as Record<string, any>,
    log: makeSilentLogger()
  };
  const chat: any = {type: 'saved', peerId: 10, savedReaction, bubbles: {getScrollPosition}};
  return {host, chat, getScrollPosition};
}

test('a chat scrolled up keeps where it is read', () => {
  const {host, chat} = makeHost();
  AppImManager.prototype.saveChatPosition.call(host, chat);
  expect(host.chatPositions['10']).toEqual(expect.objectContaining(POSITION));
});

test('Saved Messages filtered by a tag keeps no position, and reads none', () => {
  const {host, chat, getScrollPosition} = makeHost([{_: 'reactionEmoji', emoticon: '👍'}]);
  host.chatPositions['10'] = {...POSITION};
  AppImManager.prototype.saveChatPosition.call(host, chat);
  expect(getScrollPosition).not.toHaveBeenCalled();
  expect(host.chatPositions['10']).toBeUndefined();
});
