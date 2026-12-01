import '@helpers/peerIdPolyfill';
import isNotificationOfOpenChat from '@lib/notifications/isNotificationOfOpenChat';

// * A new message was not notified when the open chat had the same id, though it came to another signed-in account's
// * chat: the open chat is the account's the tab shows
describe('a notification of a message in the open chat', () => {
  const peerId = (100 as ChatId).toPeerId(true);
  const open = {accountNumber: 1 as const, peerId, threadId: undefined as number, idle: false};

  test('is not shown for the account the tab shows', () => {
    expect(isNotificationOfOpenChat({accountNumber: 1, peerId}, open)).toBe(true);
  });

  test('is shown when it is another account\'s chat that has the same id', () => {
    expect(isNotificationOfOpenChat({accountNumber: 2, peerId}, open)).toBe(false);
  });

  test('is shown while the tab is idle, or for another topic', () => {
    expect(isNotificationOfOpenChat({accountNumber: 1, peerId}, {...open, idle: true})).toBe(false);
    expect(isNotificationOfOpenChat({accountNumber: 1, peerId, threadId: 5}, open)).toBe(false);
  });
});
