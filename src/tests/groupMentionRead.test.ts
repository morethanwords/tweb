// @vitest-environment ./src/tests/domEnv.ts
import {useOfflineTestClient} from '@/tests/api/harness';
import {SimServer, scenarioIds, type Params} from '@/tests/sim';

const scenario = {
  users: {me: {}, bob: {}},
  groups: {trip: {creator: 'bob', members: ['me']}},
  messages: [
    {from: 'me', to: 'trip', text: 'When?'},
    {from: 'bob', to: 'trip', text: 'At six', replyTo: 'When?'},
    {from: 'bob', to: 'trip', text: 'Does that work?', replyTo: 'When?'},
    {from: 'bob', to: 'trip', text: 'Near the station'}
  ]
};
const {me, trip} = scenarioIds(scenario);
const getClient = useOfflineTestClient({userId: me});

test('reading replies elsewhere updates only the read mentions in an unopened basic group', async() => {
  const {apiManager, managers: {apiUpdatesManager, appMessagesManager: messages, dialogsStorage}} = getClient();
  const server = new SimServer({now: Date.now, scenario});
  const web = server.connect(me);
  const phone = server.connect(me);
  const invoke = async(method: string, params: Params) => web.invoke(method, params);
  Object.assign(apiManager, {invokeApi: invoke, invokeApiSingle: invoke});
  const peer = {_: 'inputPeerChat', chat_id: trip};
  const peerId = trip.toPeerId(true);
  const group = `g${trip}` as const;
  const dialogs = web.invoke('messages.getPeerDialogs', {peers: [{_: 'inputDialogPeer', peer}]});
  dialogsStorage.applyDialogs(dialogs);
  apiUpdatesManager.updatesState.pts = dialogs.state.pts;
  web.onUpdates = apiUpdatesManager.processUpdateMessage;

  const [first, second] = server.world.unreadMentions(me, group);
  expect(messages.getMessageByPeer(peerId, first.id)).toBeUndefined();
  expect(messages.getMessageByPeer(peerId, second.id)).toBeUndefined();
  phone.invoke('messages.readHistory', {peer, max_id: 0});
  expect(messages.getDialogOnly(peerId)).toMatchObject({unread_count: 0, unread_mentions_count: 2});

  phone.invoke('messages.readMessageContents', {id: [first.id]});
  expect(server.world.unreadMentions(me, group).map(({id}) => id)).toEqual([second.id]);
  await vi.waitFor(() => expect(messages.getDialogOnly(peerId)?.unread_mentions_count).toBe(1));

  phone.invoke('messages.readMessageContents', {id: [second.id]});
  expect(server.world.unreadMentions(me, group)).toHaveLength(0);
  await vi.waitFor(() => expect(messages.getDialogOnly(peerId)?.unread_mentions_count).toBe(0));
});
