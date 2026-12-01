import {describe, expect, it} from 'vitest';
import '@helpers/peerIdPolyfill';
import {makeHistoryManager, makeHistoryStorage} from '@/tests/helpers/messagesHistory';
import type {AppMessagesManager} from '@appManagers/appMessagesManager';

const DIRECT_MESSAGES_ID = (71 as ChatId).toPeerId(true);
const ALICE_ID = (2001 as UserId).toPeerId(false);
const BOB_ID = (2002 as UserId).toPeerId(false);

// * a channel's direct messages as one of its admins has them: Alice's thread, then Bob's, each answered by the admin
const MESSAGES = [
  {mid: 10, thread: ALICE_ID, pFlags: {}},
  {mid: 11, thread: ALICE_ID, pFlags: {out: true}},
  {mid: 12, thread: BOB_ID, pFlags: {}},
  {mid: 13, thread: BOB_ID, pFlags: {out: true}},
  {mid: 14, thread: BOB_ID, pFlags: {}}
];

function createManager() {
  const manager = makeHistoryManager(DIRECT_MESSAGES_ID, MESSAGES as any[]);
  manager.threadsStorage = {
    [DIRECT_MESSAGES_ID]: {
      [ALICE_ID]: makeHistoryStorage(MESSAGES.filter(({thread}) => thread === ALICE_ID)),
      [BOB_ID]: makeHistoryStorage(MESSAGES.filter(({thread}) => thread === BOB_ID))
    }
  };
  manager.canEditMessage = async() => true;
  return manager as AppMessagesManager;
}

/**
 * ArrowUp in an empty composer edits the user's last message, Ctrl+ArrowUp replies to the previous one. In one
 * subscriber's thread of a channel's direct messages both choose among that thread's messages only.
 */
describe('The message the composer\'s arrow shortcuts pick in a channel\'s direct messages', () => {
  it('to edit, is the last own message of the open thread', async() => {
    const manager = createManager();
    const message = await manager.getFirstMessageToEdit({peerId: DIRECT_MESSAGES_ID, monoforumThreadId: ALICE_ID, up: true});
    expect(message?.mid).toBe(11);
  });

  it('to reply to, is the previous message of the open thread, and none past its first one', async() => {
    const manager = createManager();
    const options = {peerId: DIRECT_MESSAGES_ID, monoforumThreadId: ALICE_ID, forReply: true, up: true};
    expect((await manager.getFirstMessageToEdit(options))?.mid).toBe(11);
    expect((await manager.getFirstMessageToEdit({...options, mid: 11}))?.mid).toBe(10);
    expect(await manager.getFirstMessageToEdit({...options, mid: 10})).toBeUndefined();
  });

  it('with every thread shown at once, is chosen among all of them', async() => {
    const manager = createManager();
    expect((await manager.getFirstMessageToEdit({peerId: DIRECT_MESSAGES_ID, up: true}))?.mid).toBe(13);
    expect((await manager.getFirstMessageToEdit({peerId: DIRECT_MESSAGES_ID, forReply: true, up: true}))?.mid).toBe(14);
  });
});
