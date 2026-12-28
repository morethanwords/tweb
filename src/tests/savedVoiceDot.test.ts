// @vitest-environment ./src/tests/domEnv.ts
import type {Message} from '@layer';
import {useOfflineTestClient} from '@/tests/api/harness';

describe('the dot of a voice message nobody has played', () => {
  const getClient = useOfflineTestClient();

  // * what is in the account's own chat is read as it comes (tdlib: MessagesManager::is_message_auto_read)
  test.each([
    ['is not shown in Saved Messages', () => +getClient().managers.appPeersManager.peerId, false],
    ['is shown in the chat of another person', () => 777181, true]
  ])('%s', (_name, getUserId, isUnplayed) => {
    const message = {
      _: 'message',
      id: 11,
      peer_id: {_: 'peerUser', user_id: getUserId()},
      date: 1000,
      message: '',
      pFlags: {out: true, media_unread: true}
    } as Message.message;

    getClient().managers.appMessagesManager.saveMessage(message);
    expect(!!message.pFlags.media_unread).toBe(isUnplayed);
  });
});
