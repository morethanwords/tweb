import {describe, expect, it} from 'vitest';
import '@helpers/peerIdPolyfill';
import {makeHistoryManager, makeHistoryStorage} from '@/tests/helpers/messagesHistory';
import type {AppMessagesManager} from '@appManagers/appMessagesManager';

const DIRECT_MESSAGES_ID = (71 as ChatId).toPeerId(true);
const ALICE_ID = (2001 as UserId).toPeerId(false);
const BOB_ID = (2002 as UserId).toPeerId(false);

const MESSAGES = [
  {mid: 10, thread: ALICE_ID, pFlags: {}},
  {mid: 11, thread: ALICE_ID, pFlags: {out: true}},
  {mid: 12, thread: BOB_ID, pFlags: {}},
  {mid: 13, thread: BOB_ID, pFlags: {out: true}},
  {mid: 14, thread: BOB_ID, pFlags: {}}
];

function createManager(messages = MESSAGES) {
  const manager = makeHistoryManager(DIRECT_MESSAGES_ID, messages as any[]);
  manager.preparingText = new Map();
  manager.threadsStorage = {
    [DIRECT_MESSAGES_ID]: {
      [ALICE_ID]: makeHistoryStorage(MESSAGES.filter(({thread}) => thread === ALICE_ID)),
      [BOB_ID]: makeHistoryStorage(MESSAGES.filter(({thread}) => thread === BOB_ID))
    }
  };
  manager.canEditMessage = async() => true;
  return manager;
}

describe('The message the composer\'s arrow shortcuts pick in a channel\'s direct messages', () => {
  it('after two texts and a sticker, waits for the second text even when the first has a higher server id', async() => {
    const pending = {_: 'message', mid: 14.0002, thread: ALICE_ID, pFlags: {out: true, is_outgoing: true}, pending: true, random_id: '42', saved_peer_id: ALICE_ID};
    const sticker = {...pending, mid: 14.0003, random_id: '43', media: {_: 'messageMediaDocument', document: {sticker: true}}};
    const confirmed = {...MESSAGES[1], mid: 15};
    const manager = createManager([...MESSAGES, pending, sticker, confirmed]);
    manager.threadsStorage[DIRECT_MESSAGES_ID][ALICE_ID].history.unshift(15);
    manager.pendingTopMsgs = {[DIRECT_MESSAGES_ID]: sticker.mid};
    manager.getMonoforumThreadId = (_: PeerId, id: PeerId) => id;
    const storage = {peerId: DIRECT_MESSAGES_ID, type: 'history'};
    const details = (tempId: number) => ({peerId: DIRECT_MESSAGES_ID, tempId, storage});
    manager.pendingByRandomId = {41: details(14.0001), 42: details(pending.mid), 43: details(sticker.mid)};
    manager.rootScope = {dispatchEvent() {}};
    manager.getMessageFromStorage = (): undefined => undefined;
    manager.deleteMessageFromStorage = () => {};
    manager.tempFinalizeCallbacks = {};
    manager.finalizePendingMessage('41', {...confirmed});
    manager.canEditMessage = async(message: typeof pending) => !message.pending;
    const press = (monoforumThreadId?: PeerId) => (manager as AppMessagesManager).getFirstMessageToEdit({peerId: DIRECT_MESSAGES_ID, up: true, monoforumThreadId});
    const first = press();
    const second = press(ALICE_ID);
    manager.preparingText.set(DIRECT_MESSAGES_ID, Promise.resolve(undefined));
    expect((await press(BOB_ID))?.mid).toBe(13);
    const sent = {...pending, mid: 16, pending: false, pFlags: {out: true}};
    manager.finalizePendingMessageCallbacks({peerId: DIRECT_MESSAGES_ID}, pending.mid, sent);
    expect((await first)?.mid).toBe(16);
    expect((await second)?.mid).toBe(16);
  });

  it('is no album whose first file is being replaced: that one would be edited', async() => {
    const album = [15, 16].map((mid) => ({mid, thread: ALICE_ID, pFlags: {out: true}, grouped_id: '1'}));
    const manager = createManager([...MESSAGES, ...album] as any);
    manager.threadsStorage[DIRECT_MESSAGES_ID][ALICE_ID].history.unshift(16, 15);
    manager.getGroupsFirstMessage = (message: any) => message.grouped_id ? album[0] : message;
    manager.getMessagesByGroupedId = () => album;
    const press = () => manager.getFirstMessageToEdit({peerId: DIRECT_MESSAGES_ID, monoforumThreadId: ALICE_ID, up: true});
    expect((await press())?.mid).toBe(15);

    manager.canEditMessage = async(message: any) => message.mid !== 15;
    expect((await press())?.mid).toBe(11);
  });

  it('to edit, is the last own message of the open thread', async() => {
    const manager = createManager();
    const message = await manager.getFirstMessageToEdit({peerId: DIRECT_MESSAGES_ID, monoforumThreadId: ALICE_ID, up: true});
    expect(message?.mid).toBe(11);
  });

  it('does not raise a pending upload past a newer text on confirmation in another thread', async() => {
    const upload = {_: 'message', mid: 10.0002, thread: BOB_ID, pending: true, pFlags: {out: true}, saved_peer_id: BOB_ID};
    const other = {...MESSAGES[1], mid: 15};
    const manager = createManager([MESSAGES[0], upload, ...MESSAGES.slice(1), other]);
    manager.getMonoforumThreadId = (_: PeerId, id: PeerId) => id;
    const storage = {type: 'history', sentFromTempId: new Map([[other.mid, 10.0001]])};
    manager.pendingByRandomId = {42: {peerId: DIRECT_MESSAGES_ID, tempId: upload.mid, storage}};
    expect((await manager.getFirstMessageToEdit({peerId: DIRECT_MESSAGES_ID, monoforumThreadId: BOB_ID, up: true}))?.mid).toBe(13);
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
