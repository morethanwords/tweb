// @vitest-environment ./src/tests/domEnv.ts
import deferredPromise, {CancellablePromise} from '@helpers/cancellablePromise';
import noop from '@helpers/noop';
import pause from '@helpers/schedulers/pause';
import {Chat, Dialog, Message, MessagesPeerDialogs, Peer, Update, Updates, UpdatesChannelDifference, User} from '@layer';
import {makeChannelIds} from '@/tests/helpers/channelIds';
import {useOfflineTestClient} from './api/harness';

const MEMBER_ID = 7 as UserId;
const TOP_ID = 100;
const STATE_PTS = 1000;

const getClient = useOfflineTestClient();
let lastChannelId = 999100000;

const range = (from: number, to: number) => Array.from({length: to - from + 1}, (_, i) => from + i);

/** A group whose last message here is TOP_ID, the last five of them unread */
function setup() {
  const {managers, apiManager} = getClient();
  const {channelId, peerId, mid} = makeChannelIds(++lastChannelId as ChatId);
  const peer: Peer.peerChannel = {_: 'peerChannel', channel_id: channelId};

  const makeMessage = (id: number) => ({
    _: 'message',
    id,
    peer_id: peer,
    from_id: {_: 'peerUser', user_id: MEMBER_ID},
    date: id,
    message: 'message ' + id,
    pFlags: {}
  } as Message.message);

  const makeDialogs = (topId: number, readTill: number, unread: number): MessagesPeerDialogs => ({
    _: 'messages.peerDialogs',
    dialogs: [{
      _: 'dialog',
      peer,
      top_message: topId,
      read_inbox_max_id: readTill,
      read_outbox_max_id: 0,
      unread_count: unread,
      unread_mentions_count: 0,
      unread_reactions_count: 0,
      unread_poll_votes_count: 0,
      notify_settings: {_: 'peerNotifySettings', pFlags: {}},
      pts: STATE_PTS,
      pFlags: {}
    } as Dialog.dialog],
    messages: [makeMessage(topId)],
    chats: [{_: 'channel', id: channelId, access_hash: '1', title: 'Group', date: 1, photo: {_: 'chatPhotoEmpty'}, pFlags: {megagroup: true}} as Chat.channel],
    users: [{_: 'user', id: MEMBER_ID, access_hash: '1', first_name: 'Member', pFlags: {}} as User.user],
    state: {_: 'updates.state', pts: 1, qts: 0, date: 1, seq: 1, unread_count: 0}
  });

  const differences: CancellablePromise<UpdatesChannelDifference>[] = [];
  const reloads: CancellablePromise<MessagesPeerDialogs>[] = [];
  (apiManager as any).invokeApi = (method: string) => {
    const requests: CancellablePromise<any>[] | undefined = method === 'updates.getChannelDifference' ? differences :
      method === 'messages.getPeerDialogs' ? reloads : undefined;
    if(!requests) return new Promise(noop);
    const request = deferredPromise<any>();
    requests.push(request);
    return request;
  };

  managers.dialogsStorage.applyDialogs(makeDialogs(TOP_ID, TOP_ID - 5, 5));

  const push = (update: Update) => managers.apiUpdatesManager.processUpdateMessage({_: 'updateShort', update, date: 2} as Updates.updateShort);

  const answerDifference = async(lastId: number, pts: number) => {
    differences[0].resolve({
      _: 'updates.channelDifference',
      pFlags: {final: true},
      pts,
      new_messages: range(TOP_ID + 1, lastId).map(makeMessage),
      other_updates: [],
      chats: [],
      users: []
    });
    await pause(0);
  };

  const answerReload = async(topId: number, readTill: number, unread: number) => {
    await vi.waitFor(() => expect(reloads).toHaveLength(1));
    reloads[0].resolve(makeDialogs(topId, readTill, unread));
    await pause(0);
  };

  const expectDialog = (topId: number, readTill: number, unread: number) => {
    expect(managers.appMessagesManager.getDialogOnly(peerId)).toMatchObject({
      top_message: mid(topId),
      read_inbox_max_id: mid(readTill),
      unread_count: unread
    });
  };

  const newMessage = (id: number, pts: number): Update.updateNewChannelMessage => ({
    _: 'updateNewChannelMessage',
    message: makeMessage(id),
    pts,
    pts_count: 1
  });

  const read = (maxId: number, stillUnread: number, pts: number): Update.updateReadChannelInbox => ({
    _: 'updateReadChannelInbox',
    channel_id: channelId,
    max_id: maxId,
    still_unread_count: stillUnread,
    pts
  });

  /** An update ahead of the state: the difference is asked for once it has waited for the ones before it */
  const pushAhead = async(update: Update) => {
    push(update);
    await vi.waitFor(() => expect(differences).toHaveLength(1));
  };

  const readHere = (maxId: number) => managers.appMessagesManager.readHistory({peerId, maxId: mid(maxId)});

  const isReloading = () => managers.appMessagesManager.isReloadingConversation(peerId);

  return {differences, push, pushAhead, newMessage, read, readHere, isReloading, answerDifference, answerReload, expectDialog};
}

describe('a group read on another device while this one is behind on its updates', () => {
  test('is read here too when the read itself shows that updates are missing', async() => {
    const {pushAhead, read, answerDifference, expectDialog} = setup();

    await pushAhead(read(110, 0, 1010));
    await answerDifference(110, 1010);

    expectDialog(110, 110, 0);
  });

  test('has the count of the read when nothing came after it', async() => {
    const {pushAhead, read, isReloading, answerDifference, expectDialog} = setup();

    await pushAhead(read(98, 12, 1010));
    await answerDifference(110, 1010);

    expectDialog(110, 98, 12);
    expect(isReloading()).toBe(false);
  });

  // the unread 96-99 are not in memory to come off the count
  test.each([
    ['that shows the gap', false],
    ['that comes while the difference is on its way', true]
  ])('has the server count what is left when messages came after a read %s', async(_, isAsked) => {
    const {pushAhead, newMessage, read, answerDifference, answerReload, expectDialog} = setup();

    if(isAsked) await pushAhead(newMessage(112, 1012));
    await pushAhead(read(105, 5, 1010));
    await answerDifference(112, 1012);
    await answerReload(112, 105, 7);

    expectDialog(112, 105, 7);
  });

  test.each([
    ['before the difference is asked for', false],
    ['while the difference is on its way', true]
  ])('is not taken back when it is read further here %s', async(_, isAsked) => {
    const {push, pushAhead, read, readHere, answerDifference, expectDialog, differences} = setup();

    if(isAsked) await pushAhead(read(98, 2, 1010));
    else push(read(98, 2, 1010));
    readHere(TOP_ID);
    await vi.waitFor(() => expect(differences).toHaveLength(1));
    await answerDifference(TOP_ID, 1010);

    expectDialog(TOP_ID, TOP_ID, 0);
  });

  test('keeps waiting when the difference does not reach it, and is not asked about again', async() => {
    const {differences, push, pushAhead, newMessage, read, answerDifference, expectDialog} = setup();

    await pushAhead(read(110, 0, 1010));
    await answerDifference(109, 1009);
    await pause(50);
    expect(differences).toHaveLength(1);

    push(newMessage(110, 1010));
    expectDialog(110, 110, 0);
  });
});

test('a read does not hold back the message it waits with, nor counts it twice', () => {
  const {push, newMessage, read, expectDialog} = setup();

  push(read(101, 1, 1002));
  push(newMessage(102, 1002));
  push(newMessage(101, 1001));

  expectDialog(102, 101, 1);
});
