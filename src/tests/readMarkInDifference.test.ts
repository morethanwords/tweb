// @vitest-environment ./src/tests/domEnv.ts
import {useOfflineTestClient} from './api/harness';
import {push} from '@/tests/helpers/updatesManager';
import pause from '@helpers/schedulers/pause';
import {Peer} from '@layer';

const TOP = 21;
const AUTHOR = 7 as UserId;

describe('a read made on another device, among what this one has missed', () => {
  const getClient = useOfflineTestClient();

  /** A chat with 21 messages, none of them read. `answers` is the server; what it is asked of the dialogs is kept in `asked` */
  function setup(peer: Peer, answers: {[method: string]: () => any}) {
    const managers: any = getClient().managers;
    const {appUsersManager, appChatsManager, appPeersManager, appMessagesIdsManager, apiUpdatesManager, dialogsStorage} = managers;
    const channelId = peer._ === 'peerChannel' ? peer.channel_id : undefined;
    const mid = (id: number): number => appMessagesIdsManager.generateMessageId(id, channelId);
    const common: any = {users: [], chats: [], topics: []};
    const asked: Peer[][] = [];

    if(channelId) {
      appChatsManager.saveApiChats([{
        _: 'channel', id: channelId, access_hash: '0', title: 'Group', date: 0, version: 0, photo: {_: 'chatPhotoEmpty'}, pFlags: {megagroup: true}
      }]);
      apiUpdatesManager.addChannelState(channelId, 10);
    }
    const saveUser = (id: UserId) => appUsersManager.saveApiUsers([{_: 'user', id, access_hash: '0', first_name: 'User', pFlags: {}}]);
    saveUser(AUTHOR);

    const makeDialog = (peer: Peer, top: number, read: number, unread: number, mentions = 0) => ({
      _: 'dialog', peer, top_message: top, read_inbox_max_id: read, read_outbox_max_id: 0, unread_count: unread, unread_mentions_count: mentions,
      unread_reactions_count: 0, unread_poll_votes_count: 0, notify_settings: {_: 'peerNotifySettings'}, folder_id: 0, pFlags: {}
    });
    const makeMessage = (id: number, of = peer) => ({_: 'message', id, peer_id: of, from_id: {_: 'peerUser', user_id: AUTHOR}, date: id, message: `text ${id}`, pFlags: {}});
    const keep = (peer: Peer) => {
      if(peer._ === 'peerUser') saveUser(peer.user_id);
      const peerId = appPeersManager.getPeerId(peer);
      const dialog = {...makeDialog(peer, TOP, 0, TOP), top_message: mid(TOP), peerId, index_0: 0};
      dialogsStorage.dialogs[peerId] = dialog;
      return () => {
        const {unread_count, unread_mentions_count, read_inbox_max_id} = dialogsStorage.getDialogOnly(peerId);
        return {unread: unread_count, mentions: unread_mentions_count, isReadTo: (id: number) => read_inbox_max_id === mid(id)};
      };
    };

    apiUpdatesManager.updatesState.pts = 1;
    managers.apiManager.invokeApi = vi.fn((method: string, params: any) => {
      if(method === 'messages.getPeerDialogs') asked.push(params.peers.map(({peer}: any) => appPeersManager.getOutputPeer(appPeersManager.getPeerId(peer))));
      const answer = answers[method]?.();
      return answer ? Promise.resolve({...common, ...answer}) : new Promise<never>(() => {});
    });

    return {
      apiUpdatesManager, asked, keep, makeMessage,
      peerDialogs: (top: number, read: number, unread: number, mentions?: number) => ({
        _: 'messages.peerDialogs', dialogs: [makeDialog(peer, top, read, unread, mentions)], messages: [makeMessage(top)],
        state: {_: 'updates.state', pts: apiUpdatesManager.updatesState.pts, qts: 0, date: 0, seq: 0, unread_count: 0}
      })
    };
  }

  describe('in a channel, whose message before it has not come', () => {
    test.each([
      {what: 'all of it', channelId: 990001501, readTo: 22, count: 0, top: 22, left: 0},
      {what: 'a part of it', channelId: 990001502, readTo: 20, count: 2, top: 22, left: 2},
      {what: 'all of it before one more message', channelId: 990001503, readTo: 22, count: 0, top: 23, left: 1}
    ])('is not lost, nor is a mention in that message: $what', async({channelId, readTo, count, top, left}) => {
      const peer: Peer = {_: 'peerChannel', channel_id: channelId};
      const it = setup(peer, {
        'updates.getChannelDifference': () => ({
          _: 'updates.channelDifference', pFlags: {final: true}, pts: top - 11, other_updates: [],
          new_messages: [{...it.makeMessage(22), pFlags: {mentioned: true, media_unread: true}}, it.makeMessage(23)].slice(0, top - TOP)
        }),
        'messages.getPeerDialogs': () => it.peerDialogs(top, readTo, left, 1)
      });
      const state = it.keep(peer);

      push(it.apiUpdatesManager, {_: 'updateReadChannelInbox', channel_id: channelId, max_id: readTo, still_unread_count: count, pts: 11});

      await vi.waitFor(() => expect(state()).toMatchObject({unread: left, mentions: 1}));
      expect(state().isReadTo(readTo)).toBe(true);
      // the count of another pts is not taken
      expect(it.asked).toEqual(count === left ? [] : [[peer]]);
    });

    test('is asked about once, though the answer is still behind it', async() => {
      const channelId = 990001504;
      const peer: Peer = {_: 'peerChannel', channel_id: channelId};
      const difference = vi.fn(() => ({_: 'updates.channelDifferenceEmpty', pFlags: {final: true}, pts: 10}));
      const it = setup(peer, {'updates.getChannelDifference': difference});
      const state = it.keep(peer);

      push(it.apiUpdatesManager, {_: 'updateReadChannelInbox', channel_id: channelId, max_id: TOP, still_unread_count: 0, pts: 11});
      await vi.waitFor(() => expect(state().isReadTo(TOP)).toBe(true));
      await pause(100);
      expect(difference).toHaveBeenCalledTimes(1);
    });
  });

  describe('in a private chat', () => {
    const user = (id: number): Peer => ({_: 'peerUser', user_id: id});
    const read = (of: Peer, maxId: number, left: number) => ({_: 'updateReadHistoryInbox', peer: of, max_id: maxId, still_unread_count: left, pts: 5, pts_count: 1});
    const state = (pts: number) => ({_: 'updates.state', pts, qts: 0, date: 2, seq: 1, unread_count: 0});

    // whether the server counts when the chat is read or when the difference is asked for is not known
    test.each([
      {when: 'now', left: 4, peer: user(11), readChat: user(12)},
      {when: 'when it was read', left: 0, peer: user(13), readChat: user(14)}
    ])('with later messages in the next part: the count is right, be it of $when', async({left, peer, readChat}) => {
      const parts = [
        () => ({
          _: 'updates.differenceSlice', new_messages: [22, 23, 24].map((id) => it.makeMessage(id)), new_encrypted_messages: [],
          other_updates: [read(peer, 22, left), read(readChat, TOP, 0)], intermediate_state: state(10)
        }),
        () => ({_: 'updates.difference', new_messages: [25, 26].map((id) => it.makeMessage(id)), new_encrypted_messages: [], other_updates: [], state: state(12)})
      ];
      const it = setup(peer, {'updates.getDifference': () => parts.shift()?.(), 'messages.getPeerDialogs': () => it.peerDialogs(26, 22, 4)});
      const chat = it.keep(peer), other = it.keep(readChat);

      it.apiUpdatesManager.forceGetDifference();

      // the chat read to its end is not asked for
      await vi.waitFor(() => expect([chat().unread, other().unread, it.asked]).toEqual([4, 0, [[peer]]]));
    });

    test('with all in one part: nothing more is asked for', async() => {
      const peer = user(15);
      const parts = [() => ({
        _: 'updates.difference', new_messages: [22, 23, 24].map((id) => it.makeMessage(id)), new_encrypted_messages: [], other_updates: [read(peer, 22, 2)], state: state(10)
      })];
      const it = setup(peer, {'updates.getDifference': () => parts.shift()?.()});
      const chat = it.keep(peer);

      await it.apiUpdatesManager.forceGetDifference();
      await it.apiUpdatesManager.updatesState.syncLoading;

      expect(chat().unread).toBe(2);
      expect(it.asked).toEqual([]);
    });
  });
});
