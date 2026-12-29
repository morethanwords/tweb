import deferredPromise from '@helpers/cancellablePromise';
import pause from '@helpers/schedulers/pause';
import type {AppMessagesManager} from '@appManagers/appMessagesManager';
import {makeDocument, makeDocumentSendingManager} from '@/tests/helpers/documentSending';
import {makeForwardingManager} from '@/tests/helpers/messageForwarding';
import {makeUpdates, peerId} from '@/tests/helpers/messageSending';
import makeSpyLogger from '@/tests/helpers/spyLogger';

const fromPeerId = (43 as UserId).toPeerId(false);
const TEMP_ID = 10.0001;
const TOPIC_ID = 11;

/** Makes `peerId` a bot whose topics the user makes; the server answers the making of one when the test says */
function answerTopicLater(manager: AppMessagesManager, invokeApi: ReturnType<typeof vi.fn>) {
  const created = deferredPromise<any>();
  const answerOthers = invokeApi.getMockImplementation() as (method: string, ...args: any[]) => unknown;
  invokeApi.mockImplementation((method: string, ...args: any[]) => (
    method === 'messages.createForumTopic' ? created : answerOthers(method, ...args)
  ));

  Object.assign((manager as any).appPeersManager, {
    isBotforum: (id: PeerId) => id === peerId,
    canManageBotforumTopics: () => true,
    canManageDirectMessages: () => false,
    isSavedDialog: () => false
  });
  (manager as any).appMessagesIdsManager ??= {generateMessageId: (id: number) => id};
  (manager as any).apiManager.getConfig = async() => ({forwarded_count_max: 2});
  (manager as any).dialogsStorage = {setTemporaryForumTopic: () => () => {}, getForumTopic: (): undefined => undefined, getForumTopicById: async() => {}};
  (manager as any).log = makeSpyLogger();

  vi.mocked(manager.checkSendOptions).mockRestore();
  vi.spyOn(manager, 'getHistoryMessagesStorage').mockReturnValue((manager as any).createMessageStorage(peerId, 'history'));
  vi.spyOn(manager, 'cancelPendingMessage').mockReturnValue(true);
  const topics = (manager as any).pendingNewBotforumTopics;
  vi.spyOn(manager as any, 'getPendingOrCreateBotforumTopic').mockImplementation(() => {
    if(!topics[peerId]) {
      (manager as any).createPendingBotforumTopic({
        peerId,
        title: 'New Chat',
        tempId: TEMP_ID,
        randomId: 'topic',
        iconColor: 1,
        message: {_: 'messageService', id: TEMP_ID, peerId, date: 0, action: {_: 'messageActionTopicCreate', title: 'New Chat', icon_color: 1}}
      });
    }

    return topics[peerId];
  });

  return {
    refuse: () => created.reject({type: 'USER_IS_BLOCKED'}),
    make: () => created.resolve({...makeUpdates(), updates: [{_: 'updateMessageID', id: TOPIC_ID, random_id: 'topic'}]}),
    asked: () => invokeApi.mock.calls.filter(([method]) => method === 'messages.createForumTopic').length
  };
}

describe('messages forwarded to a bot, a topic being made for them', () => {
  function forward() {
    const {manager, invokeApi, forwarded} = makeForwardingManager(fromPeerId, [1, 2, 3]);
    const topic = answerTopicLater(manager, invokeApi);
    const sending = manager.forwardMessages({peerId, fromPeerId, mids: [1, 2, 3]});
    const sent = () => forwarded().map(({id, top_msg_id, reply_to}) => [id, top_msg_id, reply_to?.reply_to_msg_id]);
    return {sending, topic, sent};
  }

  test('wait for it and go into it, those over the limit too', async() => {
    const {sending, topic, sent} = forward();
    await pause(0);
    expect(sent()).toEqual([]);

    topic.make();
    await sending;
    expect(sent()).toEqual([[[1, 2], TOPIC_ID, TOPIC_ID], [[3], TOPIC_ID, TOPIC_ID]]);
    expect(topic.asked()).toBe(1);
  });

  // * as Android does (BotForumHelper.beforeSendingFinalRequest, sendWithoutTopic)
  test('go without a topic when it could not be made', async() => {
    const {sending, topic, sent} = forward();
    topic.refuse();
    await sending;
    expect(sent()).toEqual([[[1, 2], undefined, undefined], [[3], undefined, undefined]]);
    expect(topic.asked()).toBe(1);
  });
});

describe.each([
  ['a file', 1, 'messages.sendMedia'],
  ['an album', 2, 'messages.sendMultiMedia']
])('%s sent to a bot, a topic being made for it', (_, count, method) => {
  function send() {
    const {manager, invokeApi, sent} = makeDocumentSendingManager();
    const topic = answerTopicLater(manager, invokeApi);
    vi.spyOn(manager, 'getMessageByPeer').mockReturnValue(undefined as any);
    // * what it does with the message is another matter: here it only holds the message while there is a topic to wait for
    vi.mocked(manager.beforeMessageSending).mockImplementation((message: any, {isGroupedItem}: any) => {
      const pendingTopic = (manager as any).pendingNewBotforumTopics[peerId];
      if(pendingTopic && !isGroupedItem) pendingTopic.queuedMessages.push(message);
      else if(!isGroupedItem) message.send();
      return undefined;
    });
    manager.sendGrouped({peerId, sendFileDetails: Array.from({length: count}, (_, idx) => ({file: makeDocument('' + idx)}))});
    return {topic, replies: () => sent(method).map(({reply_to}) => reply_to?.reply_to_msg_id)};
  }

  test('waits for it and goes into it', async() => {
    const {topic, replies} = send();
    await pause(10);
    expect(replies()).toEqual([]);

    topic.make();
    await vi.waitFor(() => expect(replies()).toEqual([TOPIC_ID]));
  });

  test.each([
    ['prepared by then', () => pause(10)],
    ['still being prepared', () => {}]
  ])('goes without a topic when it could not be made, %s', async(_, wait) => {
    const {topic, replies} = send();
    await wait();
    topic.refuse();
    await vi.waitFor(() => expect(replies()).toEqual([undefined]));
    expect(topic.asked()).toBe(1);
  });
});
