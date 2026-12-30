// @vitest-environment ./src/tests/domEnv.ts
import type {Message} from '@layer';
import {useOfflineTestClient} from '@/tests/api/harness';
import {makeUser} from '@/tests/helpers/contactsManager';

const selfId = 100001;
const getClient = useOfflineTestClient({userId: selfId});

beforeAll(() => {
  const {managers} = getClient();
  managers.appUsersManager.saveApiUsers([makeUser(42, 'Alex')]);
  managers.appChatsManager.saveApiChats([{
    _: 'channel', id: 80, access_hash: '1', title: 'News', date: 1, photo: {_: 'chatPhotoEmpty'}, pFlags: {broadcast: true}
  }]);
});

test.each([
  ['a private chat', {_: 'peerUser', user_id: 42}, 512],
  ['a basic group', {_: 'peerChat', chat_id: 27}, 513],
  ['Saved Messages', {_: 'peerUser', user_id: selfId}, 514],
  ['a channel', {_: 'peerChannel', channel_id: 80}, 9]
] as const)('the post in %s gets the counts returned for its own id', async(_, peer, id) => {
  const {managers, apiManager} = getClient();
  const {appMessagesManager: messages, appPeersManager, rootScope} = managers;
  const peerId = appPeersManager.getPeerId(peer);
  const post: Message.message = {
    _: 'message', id, peer_id: peer, date: 1000, message: 'News', views: 126, forwards: 2,
    pFlags: peer._ === 'peerChannel' ? {post: true} : {},
    fwd_from: peer._ === 'peerChannel' ? undefined : {
      _: 'messageFwdHeader', pFlags: {}, from_id: {_: 'peerChannel', channel_id: 99}, channel_post: 8, date: 900
    }
  };
  messages.saveMessage(post);
  const mid = post.mid!;
  const viewed = vi.fn();
  rootScope.addEventListener('messages_views', viewed);
  const invoke = vi.spyOn(apiManager, 'invokeApiSingle').mockResolvedValueOnce({
    _: 'messages.messageViews', chats: [], users: [], views: [{_: 'messageViews', views: 354, forwards: 8}]
  });
  onTestFinished(() => {
    rootScope.removeEventListener('messages_views', viewed);
    invoke.mockRestore();
  });
  await messages.incrementMessageViews(peerId, [mid]);
  expect(invoke).toHaveBeenCalledWith('messages.getMessagesViews', {peer: appPeersManager.getInputPeerById(peerId), id: [id], increment: true});
  expect(messages.getMessageByPeer(peerId, mid)).toMatchObject({views: 354, forwards: 8});
  await vi.waitFor(() => expect(viewed).toHaveBeenCalledWith([{peerId, mid, views: 354, forwards: 8}]));

  if(peer._ === 'peerChannel') {
    managers.apiUpdatesManager.processLocalUpdate({_: 'updateChannelMessageForwards', channel_id: peer.channel_id, id, forwards: 10});
    managers.apiUpdatesManager.processLocalUpdate({_: 'updateChannelMessageViews', channel_id: peer.channel_id, id, views: 300});
    await vi.waitFor(() => expect(viewed).toHaveBeenCalledWith([{peerId, mid, views: 354, forwards: 10}]));
  }
});
