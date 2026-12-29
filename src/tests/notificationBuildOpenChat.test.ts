import '@helpers/peerIdPolyfill';
import {ChatType} from '@components/chat/chatType';
import isNotificationOfOpenChat from '@lib/notifications/isNotificationOfOpenChat';

describe('a notification of a message in the open chat', () => {
  const peerId = (100 as ChatId).toPeerId(true);
  const open = {accountNumber: 1 as const, peerId, type: ChatType.Chat, idle: false};
  const pinned = {...open, type: ChatType.Pinned};

  test('is not shown for the account the tab shows', () => {
    expect(isNotificationOfOpenChat({accountNumber: 1, peerId}, open)).toBe(true);
  });

  test('is shown when it is another account\'s chat that has the same id', () => {
    expect(isNotificationOfOpenChat({accountNumber: 2, peerId}, open)).toBe(false);
  });

  test('is shown while the tab is idle, or for another topic', () => {
    expect(isNotificationOfOpenChat({accountNumber: 1, peerId}, {...open, idle: true})).toBe(false);
    expect(isNotificationOfOpenChat({accountNumber: 1, peerId, threadId: 5, hasTopics: true}, open)).toBe(false);
  });

  test('is not shown for a reply or a topic of a chat that is open whole and keeps no list of topics', () => {
    expect(isNotificationOfOpenChat({accountNumber: 1, peerId, threadId: 5}, open)).toBe(true);
  });

  test('is shown for a reply while a part of the chat is open: its pinned or scheduled messages', () => {
    expect(isNotificationOfOpenChat({accountNumber: 1, peerId, threadId: 5}, pinned)).toBe(false);
  });

  test('is not shown for the direct conversation that is open, and is shown over its pinned messages', () => {
    const monoforumThreadId = (7 as UserId).toPeerId(false);
    const message = {accountNumber: 1 as const, peerId, threadId: monoforumThreadId};
    expect(isNotificationOfOpenChat(message, {...open, monoforumThreadId})).toBe(true);
    expect(isNotificationOfOpenChat(message, {...pinned, monoforumThreadId})).toBe(false);
    expect(isNotificationOfOpenChat({...message, threadId: 8}, {...open, monoforumThreadId})).toBe(false);
  });

  test('is shown for another thread of a chat than the one open', () => {
    expect(isNotificationOfOpenChat({accountNumber: 1, peerId, threadId: 5}, {...open, threadId: 6})).toBe(false);
  });
});
