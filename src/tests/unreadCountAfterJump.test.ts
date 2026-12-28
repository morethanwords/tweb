// @vitest-environment ./src/tests/domEnv.ts
import {useOfflineTestClient} from './api/harness';
import deferred from '@/tests/helpers/deferred';
import flushTimers from '@/tests/helpers/flushTimers';

const READ = 100;
const TOP = 400;

describe('the unread counter of a channel read past messages that are not loaded', () => {
  const getClient = useOfflineTestClient();

  function setup(channelId: number, {from, to}: {from: number, to: number}) {
    const managers: any = getClient().managers;
    const peerId = -channelId;
    const peer = {_: 'peerChannel', channel_id: channelId};
    const mid = (id: number): number => managers.appMessagesIdsManager.generateMessageId(id, channelId);

    const serverRead = deferred<boolean>();
    const dialogRequests: ReturnType<typeof deferred<any>>[] = [];
    managers.apiManager.invokeApi = vi.fn((method: string) => {
      if(method === 'channels.readHistory') return serverRead.promise;
      if(method === 'messages.getPeerDialogs') {
        const request = deferred<any>();
        dialogRequests.push(request);
        return request.promise;
      }
      return new Promise<never>(() => {});
    });
    const countDialogRequests = () => dialogRequests.length;

    managers.appChatsManager.saveApiChats([{
      _: 'channel',
      id: channelId,
      access_hash: '0',
      title: 'Channel',
      date: 0,
      version: 0,
      photo: {_: 'chatPhotoEmpty'},
      pFlags: {broadcast: true}
    }]);
    managers.apiUpdatesManager.channelStates ??= {};
    managers.apiUpdatesManager.channelStates[channelId] = {pts: 1, pendingPtsUpdates: [], syncPending: null, syncLoading: null};
    managers.dialogsStorage.dialogs[peerId] = {
      _: 'dialog',
      peer,
      peerId,
      top_message: mid(TOP),
      read_inbox_max_id: mid(READ),
      read_outbox_max_id: mid(TOP),
      unread_count: TOP - READ,
      unread_mentions_count: 0,
      unread_reactions_count: 0,
      unread_poll_votes_count: 0,
      notify_settings: {_: 'peerNotifySettings'},
      pts: 1,
      index_0: 0,
      folder_id: 0,
      pFlags: {}
    };

    const messages = managers.appMessagesManager.getHistoryMessagesStorage(peerId);
    const mids: number[] = [];
    for(let id = to; id >= from; --id) {
      mids.push(mid(id));
      messages.set(mid(id), {
        _: 'message',
        mid: mid(id),
        id,
        peerId,
        peer_id: peer,
        date: 0,
        message: `post ${id}`,
        pFlags: id > READ ? {unread: true} : {}
      });
    }

    const historyStorage = managers.appMessagesManager.getHistoryStorage(peerId);
    historyStorage._maxId = mid(TOP);
    historyStorage.readMaxId = mid(READ);
    historyStorage.history.first.length = 0;
    historyStorage.history.first.push(...mids);

    // * an answer of another pts than the client's own is asked for again
    const answerDialogRequest = (readMaxId: number, unreadCount: number) => dialogRequests[dialogRequests.length - 1].resolve({
      _: 'messages.peerDialogs',
      dialogs: [{
        _: 'dialog',
        peer,
        top_message: TOP,
        read_inbox_max_id: readMaxId,
        read_outbox_max_id: TOP,
        unread_count: unreadCount,
        unread_mentions_count: 0,
        unread_reactions_count: 0,
        unread_poll_votes_count: 0,
        notify_settings: {_: 'peerNotifySettings'},
        pts: 1,
        folder_id: 0,
        pFlags: {}
      }],
      messages: [{
        _: 'message',
        id: TOP,
        peer_id: peer,
        date: 1700000000,
        message: `post ${TOP}`,
        pFlags: {post: true}
      }],
      chats: [],
      users: [],
      state: {
        _: 'updates.state',
        pts: managers.apiUpdatesManager.updatesState.pts ?? 1,
        qts: 0,
        date: 0,
        seq: 0,
        unread_count: 0
      }
    });

    return {
      read: (id: number) => managers.appMessagesManager.readHistory({peerId, maxId: mid(id)}),
      getUnreadCount: () => managers.dialogsStorage.getDialogOnly(peerId).unread_count,
      serverRead,
      countDialogRequests,
      answerDialogRequest
    };
  }

  test('is asked of the server once the server has the read', async() => {
    const {read, getUnreadCount, serverRead, countDialogRequests, answerDialogRequest} = setup(990001401, {from: 280, to: 300});

    read(290);
    await flushTimers();
    expect(countDialogRequests()).toBe(0);

    serverRead.resolve(true);
    await vi.waitFor(() => expect(countDialogRequests()).toBe(1));

    answerDialogRequest(290, 110);
    await vi.waitFor(() => expect(getUnreadCount()).toBe(110));
  });

  test('is asked again when more was read before the answer', async() => {
    const {read, getUnreadCount, serverRead, countDialogRequests, answerDialogRequest} = setup(990001404, {from: 280, to: 300});

    read(290);
    serverRead.resolve(true);
    await vi.waitFor(() => expect(countDialogRequests()).toBe(1));

    read(293);
    answerDialogRequest(290, 110);
    await vi.waitFor(() => expect(countDialogRequests()).toBe(2));

    answerDialogRequest(293, 107);
    await vi.waitFor(() => expect(getUnreadCount()).toBe(107));

    read(295);
    await flushTimers();
    expect(getUnreadCount()).toBe(105);
    expect(countDialogRequests()).toBe(2);
  });

  test('is counted here when everything read is loaded', async() => {
    const {read, getUnreadCount, serverRead, countDialogRequests} = setup(990001402, {from: READ, to: 130});

    read(120);
    serverRead.resolve(true);
    await flushTimers();

    expect(getUnreadCount()).toBe(280);
    expect(countDialogRequests()).toBe(0);
  });

  test('is zero without asking when the channel is read to its end', async() => {
    const {read, getUnreadCount, serverRead, countDialogRequests} = setup(990001403, {from: 380, to: TOP});

    read(TOP);
    serverRead.resolve(true);
    await flushTimers();

    expect(getUnreadCount()).toBe(0);
    expect(countDialogRequests()).toBe(0);
  });
});
