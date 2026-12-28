// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/appImManagerUi';
import {AppImManager} from '@lib/appImManager';
import makeSilentLogger from '@/tests/helpers/silentLogger';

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

test('a thread of a channel\'s direct messages opens at its end, and leaves the place of the list of all of them', () => {
  const {host, chat} = makeHost();
  const all = Object.assign(chat, {type: 'chat', peerId: -10});
  const thread = {...all, monoforumThreadId: 7};
  AppImManager.prototype.saveChatPosition.call(host, all);
  AppImManager.prototype.saveChatPosition.call(host, thread);

  expect(AppImManager.prototype.getChatSavedPosition.call(host, all)).toEqual(expect.objectContaining(POSITION));
  expect(AppImManager.prototype.getChatSavedPosition.call(host, thread)).toBeUndefined();
});
