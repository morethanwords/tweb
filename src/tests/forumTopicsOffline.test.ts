// @vitest-environment ./src/tests/domEnv.ts
import {MessagesForumTopics} from '@layer';
import {makeDialog} from '@/tests/helpers/dialogsStorage';
import {createOfflineTestClient} from './api/harness';
import {ForumTestClient, loadWholeTopicList, makeForumTopicsFixture, registerForumChannel} from './helpers/forumTopicsFixture';

const SERVER_TOPIC_ID = 5;

const emptyForumTopics = (): Partial<MessagesForumTopics> => ({
  _: 'messages.forumTopics', flags: 0, count: 0,
  topics: [], messages: [], chats: [], users: []
});

const deletedForumTopics = (): Partial<MessagesForumTopics> => ({
  _: 'messages.forumTopics', flags: 0, count: 0,
  topics: [{_: 'forumTopicDeleted', id: SERVER_TOPIC_ID}],
  messages: [], chats: [], users: []
});

let sharedClient: ForumTestClient;
let baseInvoke: ForumTestClient['apiManager']['invokeApi'];

beforeAll(async() => {
  sharedClient = await createOfflineTestClient();
  baseInvoke = sharedClient.apiManager.invokeApi.bind(sharedClient.apiManager);
}, 60_000);

afterEach(() => {
  (sharedClient.apiManager as any).invokeApi = baseInvoke;
  sharedClient.managers.timeManager.timeOffset = 0;
});

afterAll(() => {
  sharedClient.dispose();
});

function setupForumChannel(channelId: number, title: string) {
  registerForumChannel(sharedClient, {channelId, title});
  const encodedTopicId = sharedClient.managers.appMessagesIdsManager.generateMessageId(SERVER_TOPIC_ID, channelId);
  return {client: sharedClient, peerId: (-channelId) as PeerId, encodedTopicId};
}

describe('a topic read further than its forum', () => {
  function setup(channelId: number, outgoing = false) {
    const {client, peerId} = setupForumChannel(channelId, 'Forum');
    const {appMessagesManager: messages, dialogsStorage: dialogs, appMessagesIdsManager} = client.managers;
    const mid = (id: number) => appMessagesIdsManager.generateMessageId(id, channelId);
    const fixture = makeForumTopicsFixture({channelId, totalTopics: 2, serverPage: 100, firstDate: 1700000000});
    const page = fixture.makePage(0);
    const threadId = mid(fixture.topicIdAt(0));
    const otherId = mid(fixture.topicIdAt(1));
    Object.assign(page.topics![0], {read_inbox_max_id: 4990, unread_count: 10});
    Object.assign(page.topics![1], {
      top_message: 4901, read_inbox_max_id: 4900, read_outbox_max_id: 4901, unread_count: outgoing ? 0 : 1
    });
    Object.assign(page.messages![1], {
      id: 4901, pFlags: outgoing ? {out: true} : {}, from_id: {_: 'peerUser', user_id: outgoing ? 100001 : 1}
    });
    const replies = Array.from({length: 20}, (_, i) => ({
      ...fixture.makeMessage(0), id: 5000 - i, pFlags: {}, from_id: {_: 'peerUser', user_id: 1}
    }));
    page.messages![0] = structuredClone(replies[0]);
    dialogs['dialogs'][peerId] = makeDialog(0, {
      peer: {_: 'peerChannel', channel_id: channelId}, peerId, top_message: mid(5000), pts: 1, folder_id: 0,
      read_inbox_max_id: mid(4900), read_outbox_max_id: mid(4900), unread_count: outgoing ? 10 : 11
    });
    (client.apiManager as any).invokeApi = async(method: string, params: any, opts: any) => {
      if(method === 'messages.getForumTopics') return page;
      if(method === 'messages.getForumTopicsByID') return structuredClone({...page, topics: [page.topics![1]], messages: [page.messages![1]]});
      if(method === 'messages.getReplies') return {
        _: 'messages.channelMessages', pFlags: {}, count: 100, offset_id_offset: 0, pts: 1,
        messages: replies, users: [], chats: [], topics: []
      };
      if(method === 'messages.readDiscussion') return true;
      return baseInvoke(method as any, params, opts);
    };
    return {messages, dialogs, peerId, threadId, otherId, mid};
  }

  test.each([false, true])('reading two of ten leaves eight unread (history loaded before topics: %s)', async(historyFirst) => {
    const {messages, dialogs, peerId, threadId, otherId, mid} = setup(historyFirst ? 700000321 : 700000322);
    const loadHistory = () => messages.getHistory({peerId, threadId, offsetId: mid(4990), limit: 10, backLimit: 10});
    if(historyFirst) await loadHistory();
    await messages.getTopMessages({folderId: peerId, limit: 20});
    if(!historyFirst) await loadHistory();
    const topic = dialogs.getForumTopic(peerId, threadId)!;
    expect(topic.unread_count).toBe(10);
    if(!historyFirst) expect.soft(messages.getMessageByPeer(peerId, mid(4990))!.pFlags.unread).toBeUndefined();

    await messages.readHistory({peerId, threadId, maxId: mid(4992)});

    expect(topic.read_inbox_max_id).toBe(mid(4992));
    expect(topic.unread_count).toBe(8);
    expect(messages.getMessageByPeer(peerId, mid(4993))!.pFlags.unread).toBe(true);
    expect(dialogs.getForumTopic(peerId, otherId)!.unread_count).toBe(1);
  });

  test.each(['list', 'by id'])('the last outgoing message is read up to the topic outbox cursor (%s)', async(source) => {
    const {messages, dialogs, peerId, otherId, mid} = setup(source === 'list' ? 700000323 : 700000324, true);

    if(source === 'list') await messages.getTopMessages({folderId: peerId, limit: 20});
    else await dialogs.getForumTopicById(peerId, otherId);

    const topic = dialogs.getForumTopic(peerId, otherId)!;
    expect(topic.read_outbox_max_id).toBe(mid(4901));
    const top = messages.getMessageByPeer(peerId, topic.top_message)!;
    expect(top.pFlags.out).toBe(true);
    expect(top.pFlags.unread).toBeUndefined();
    // The deferred forum badge update needs the rest of the list while this test's API replies are in place.
    expect((await dialogs.getForumUnreadCount(peerId))?.count).toBe(1);
  });
});

describe('forum getForumTopicById only blacklists topics the server says are deleted', () => {
  test('a request ERROR does not poison deletedTopics (topic stays refetchable)', async() => {
    const {client, peerId, encodedTopicId} = setupForumChannel(700000001, 'Forum fetch-failure error test');
    let byIdCalls = 0;
    (client.apiManager as any).invokeApi = (method: string, params: any, opts: any) => {
      if(method === 'messages.getForumTopicsByID') {
        byIdCalls++;
        return Promise.reject({type: 'TIMEOUT'});
      }
      if(method === 'messages.getForumTopics') return Promise.reject({type: 'TIMEOUT'});
      return baseInvoke(method as any, params, opts);
    };

    expect(await client.managers.dialogsStorage.getForumTopicById(peerId, encodedTopicId)).toBeUndefined();
    expect(byIdCalls).toBe(1);
    expect(await client.managers.dialogsStorage.getForumTopicById(peerId, encodedTopicId)).toBeUndefined();
    expect(byIdCalls).toBe(2);
  });

  test('a topic merely OMITTED from a successful response (replication lag) stays refetchable', async() => {
    const {client, peerId, encodedTopicId} = setupForumChannel(700000002, 'Forum fetch-failure omitted test');
    let byIdCalls = 0;
    (client.apiManager as any).invokeApi = (method: string, params: any, opts: any) => {
      if(method === 'messages.getForumTopicsByID') {
        byIdCalls++;
        return Promise.resolve(emptyForumTopics());
      }
      if(method === 'messages.getForumTopics') return Promise.resolve(emptyForumTopics());
      return baseInvoke(method as any, params, opts);
    };

    expect(await client.managers.dialogsStorage.getForumTopicById(peerId, encodedTopicId)).toBeUndefined();
    expect(byIdCalls).toBe(1);
    expect(await client.managers.dialogsStorage.getForumTopicById(peerId, encodedTopicId)).toBeUndefined();
    expect(byIdCalls).toBe(2);
  });

  test('a topic the server reports as forumTopicDeleted IS blacklisted (no needless refetch)', async() => {
    const {client, peerId, encodedTopicId} = setupForumChannel(700000003, 'Forum fetch-failure deleted test');
    let byIdCalls = 0;
    (client.apiManager as any).invokeApi = (method: string, params: any, opts: any) => {
      if(method === 'messages.getForumTopicsByID') {
        byIdCalls++;
        return Promise.resolve(deletedForumTopics());
      }
      if(method === 'messages.getForumTopics') return Promise.resolve(emptyForumTopics());
      return baseInvoke(method as any, params, opts);
    };

    expect(await client.managers.dialogsStorage.getForumTopicById(peerId, encodedTopicId)).toBeUndefined();
    expect(byIdCalls).toBe(1);
    expect(await client.managers.dialogsStorage.getForumTopicById(peerId, encodedTopicId)).toBeUndefined();
    expect(byIdCalls).toBe(1);
  });

  test('a topic of the list the server reports as deleted leaves the list', async() => {
    const CHANNEL_ID = 700000006;
    const {client, peerId} = setupForumChannel(CHANNEL_ID, 'Forum deleted topic of the list test');
    const fixture = makeForumTopicsFixture({channelId: CHANNEL_ID, totalTopics: 3, serverPage: 100, firstDate: 1700000000});
    const serverTopicId = fixture.topicIdAt(1);
    (client.apiManager as any).invokeApi = (method: string, params: any, opts: any) => {
      if(method === 'messages.getForumTopics') return Promise.resolve(fixture.makePage(0));
      if(method === 'messages.getForumTopicsByID') {
        return Promise.resolve({...deletedForumTopics(), topics: [{_: 'forumTopicDeleted', id: serverTopicId}]});
      }
      return baseInvoke(method as any, params, opts);
    };

    const storage = client.managers.dialogsStorage;
    await loadWholeTopicList(storage, peerId);
    const topicId = client.managers.appMessagesIdsManager.generateMessageId(serverTopicId, CHANNEL_ID);
    expect(storage.getForumTopic(peerId, topicId)).toBeDefined();
    const search = async() => (await storage.getDialogs({query: 'topic', filterId: peerId, limit: 20})).dialogs;
    expect(await search()).toHaveLength(3);
    const dropped = vi.fn();
    client.managers.rootScope.addEventListener('dialog_drop', dropped);

    expect(await storage.getForumTopicById(peerId, topicId)).toBeUndefined();
    client.managers.rootScope.removeEventListener('dialog_drop', dropped);
    expect(storage.getForumTopic(peerId, topicId)).toBeUndefined();
    expect(storage.getFolderDialogs(peerId, false)).toHaveLength(2);
    expect(await search()).toHaveLength(2);
    expect(dropped.mock.calls.map(([topic]) => topic.id)).toEqual([topicId]);
  });
});

describe('forum topic list paging', () => {
  const TOTAL_TOPICS = 197;
  const SERVER_PAGE = 100;
  const FIRST_DATE = 1700000000;

  test.each([
    [700000004, 0],
    [700000013, 3 * 3600]
  ])('every page is requested with the previous page\'s last topic as the offset (channel %i, the server %i s ahead)', async(CHANNEL_ID, serverTimeOffset) => {
    const {client, peerId} = setupForumChannel(CHANNEL_ID, 'Forum paging test');
    client.managers.timeManager.timeOffset = serverTimeOffset;
    const fixture = makeForumTopicsFixture({
      channelId: CHANNEL_ID,
      totalTopics: TOTAL_TOPICS,
      serverPage: SERVER_PAGE,
      firstDate: FIRST_DATE
    });

    const requests: {offset_date: number, offset_id: number, offset_topic: number}[] = [];
    (client.apiManager as any).invokeApi = (method: string, params: any, opts: any) => {
      if(method === 'messages.getForumTopics') {
        requests.push({
          offset_date: params.offset_date,
          offset_id: params.offset_id,
          offset_topic: params.offset_topic
        });

        const from = params.offset_topic ?
          fixture.topicIndexOf(params.offset_topic) + 1 :
          0;
        return Promise.resolve(fixture.makePage(from));
      }

      return baseInvoke(method as any, params, opts);
    };

    const storage = client.managers.dialogsStorage;
    await loadWholeTopicList(storage, peerId);

    expect(storage.getForumTopicsCache(peerId).topics.size).toBe(TOTAL_TOPICS);

    expect(requests[0]).toEqual({offset_date: 0, offset_id: 0, offset_topic: 0});
    const lastOfFirstPage = SERVER_PAGE - 1;
    expect(requests[1]).toEqual({
      offset_date: fixture.dateAt(lastOfFirstPage),
      offset_id: fixture.topMessageAt(lastOfFirstPage),
      offset_topic: fixture.topicIdAt(lastOfFirstPage)
    });

    const topicMid = client.managers.appMessagesIdsManager.generateMessageId(fixture.topicIdAt(lastOfFirstPage), CHANNEL_ID);
    await client.managers.appMessagesManager.getTopMessages({
      folderId: peerId,
      limit: 20,
      query: 'topic',
      offsetTopic: storage.getForumTopic(peerId, topicMid)
    });
    expect(requests[requests.length - 1], 'the next page of a search').toEqual(requests[1]);
  });

  const upTo = (length: number) => Array.from({length}, (_, i) => i);
  test.each<[string, number, number | undefined, number[]]>([
    ['is known already', 700000007, undefined, upTo(140)],
    // the server's first page ends with the topic the draft stands above
    ['is raised by its draft to the end of a page', 700000012, FIRST_DATE - 98 * 60 - 30, [...upTo(99), 150, ...upTo(139).slice(99)]]
  ])('a search starts at the newest topics and misses none, though an old match %s', async(_name, CHANNEL_ID, draftDate, expected) => {
    const {client, peerId} = setupForumChannel(CHANNEL_ID, 'Forum search test');
    const fixture = makeForumTopicsFixture({
      channelId: CHANNEL_ID,
      totalTopics: TOTAL_TOPICS,
      serverPage: SERVER_PAGE,
      firstDate: FIRST_DATE,
      draftAt: (i) => (i === 150 && draftDate ? {_: 'draftMessage', pFlags: {}, date: draftDate, message: 'unsent'} : undefined) as any
    });

    const searches: {offset_date: number, offset_id: number, offset_topic: number}[] = [];
    (client.apiManager as any).invokeApi = (method: string, params: any, opts: any) => {
      if(method === 'messages.getForumTopics') {
        if(params.q) {
          searches.push({
            offset_date: params.offset_date,
            offset_id: params.offset_id,
            offset_topic: params.offset_topic
          });
        }

        return Promise.resolve(fixture.makePage(params.offset_topic ? fixture.topicIndexOf(params.offset_topic) + 1 : 0));
      }

      if(method === 'messages.getForumTopicsByID') {
        return Promise.resolve(fixture.makeResult((params.topics as number[]).map(fixture.topicIndexOf)));
      }

      return baseInvoke(method as any, params, opts);
    };

    const storage = client.managers.dialogsStorage;
    const topicMid = (i: number) => client.managers.appMessagesIdsManager.generateMessageId(fixture.topicIdAt(i), CHANNEL_ID);
    await storage.getForumTopicById(peerId, topicMid(150));

    const {dialogs} = await storage.getDialogs({query: 'topic', filterId: peerId, limit: 20});

    expect(searches).toEqual([{offset_date: 0, offset_id: 0, offset_topic: 0}]);
    expect(dialogs.map((dialog: any) => dialog.id)).toEqual(Array.from({length: 20}, (_, i) => topicMid(i)));

    // * nor do the next pages go on from that old match
    const found = dialogs.slice();
    while(found.length < 140) {
      const offsetIndex = (storage as any).getDialogIndex(found[found.length - 1], (storage as any).getDialogIndexKeyByFilterId(peerId));
      const page = await storage.getDialogs({query: 'topic', filterId: peerId, limit: 20, offsetIndex});
      expect(page.dialogs).toHaveLength(20);
      found.push(...page.dialogs);
    }
    expect(found.map((dialog: any) => dialog.id)).toEqual(expected.map(topicMid));
  });

  test.each<[string, number, number, {found: number, isEnd: boolean}[]]>([
    ['with the server\'s only match', 700000010, 1, [{found: 1, isEnd: true}]],
    ['with a page that brings nothing more, though the server counts more', 700000011, 2, [{found: 1, isEnd: false}, {found: 0, isEnd: true}]]
  ])('a search in a forum not loaded whole ends %s', async(_name, CHANNEL_ID, count, expected) => {
    const {client, peerId} = setupForumChannel(CHANNEL_ID, 'Forum search end test');
    const fixture = makeForumTopicsFixture({
      channelId: CHANNEL_ID,
      totalTopics: TOTAL_TOPICS,
      serverPage: SERVER_PAGE,
      firstDate: FIRST_DATE
    });
    (client.apiManager as any).invokeApi = (method: string, params: any, opts: any) => {
      if(method === 'messages.getForumTopics') {
        return Promise.resolve({...fixture.makeResult(params.offset_topic ? [] : [150]), count});
      }

      return baseInvoke(method as any, params, opts);
    };

    const storage = client.managers.dialogsStorage;
    const pages: typeof expected = [];
    let offsetIndex: number | undefined;
    for(let i = 0; i < expected.length; ++i) {
      const {dialogs, isEnd} = await storage.getDialogs({query: 'topic', filterId: peerId, limit: 20, offsetIndex});
      pages.push({found: dialogs.length, isEnd});
      offsetIndex = storage.getDialogIndex(dialogs[0], storage.getDialogIndexKeyByFilterId(peerId));
    }

    expect(pages).toEqual(expected);
  });

  test('topics injected by their drafts poison neither the pagination offsets nor the count', async() => {
    const CHANNEL_ID = 700000005;
    const {client, peerId} = setupForumChannel(CHANNEL_ID, 'Forum draft paging test');
    const DRAFTED_TOPICS: {topicIndex: number, positionIndex: number}[] = [
      {topicIndex: 150, positionIndex: 120},
      {topicIndex: 160, positionIndex: 130}
    ];

    const makeDraft = (topicIndex: number): any => {
      const {positionIndex} = DRAFTED_TOPICS.find((entry) => entry.topicIndex === topicIndex) || {};
      return positionIndex === undefined ? undefined : {
        _: 'draftMessage',
        pFlags: {},
        date: fixture.dateAt(positionIndex),
        message: `unsent reply ${topicIndex}`
      };
    };

    const fixture = makeForumTopicsFixture({
      channelId: CHANNEL_ID,
      totalTopics: TOTAL_TOPICS,
      serverPage: SERVER_PAGE,
      firstDate: FIRST_DATE,
      draftAt: makeDraft
    });

    const managers = client.managers;
    const pageRequests: {offset_date: number, offset_id: number, offset_topic: number}[] = [];
    (client.apiManager as any).invokeApi = (method: string, params: any, opts: any) => {
      if(method === 'messages.getForumTopics') {
        if(params.limit > 1) {
          pageRequests.push({
            offset_date: params.offset_date,
            offset_id: params.offset_id,
            offset_topic: params.offset_topic
          });
        }

        const from = params.offset_topic ?
          fixture.topicIndexOf(params.offset_topic) + 1 :
          0;
        return Promise.resolve(fixture.makePage(from));
      }

      if(method === 'messages.getForumTopicsByID') {
        return Promise.resolve(fixture.makeResult((params.topics as number[]).map(fixture.topicIndexOf)));
      }

      return baseInvoke(method as any, params, opts);
    };

    const storage = managers.dialogsStorage;

    for(const {topicIndex} of DRAFTED_TOPICS) {
      const topicMid = managers.appMessagesIdsManager.generateMessageId(
        fixture.topicIdAt(topicIndex),
        CHANNEL_ID
      );

      managers.appDraftsManager.saveDraft({
        peerId,
        threadId: topicMid,
        draft: makeDraft(topicIndex),
        notify: true
      });
      const injected = await storage.getForumTopicById(peerId, topicMid);
      expect(injected?.id).toBe(topicMid);
    }

    expect(storage.getFolderDialogs(peerId, false).length).toBe(DRAFTED_TOPICS.length);
    expect(storage.getFolder(peerId).count).toBe(TOTAL_TOPICS);

    await loadWholeTopicList(storage, peerId);

    expect(pageRequests[0]).toEqual({offset_date: 0, offset_id: 0, offset_topic: 0});
    const lastOfFirstPage = SERVER_PAGE - 1;
    expect(pageRequests[1]).toEqual({
      offset_date: fixture.dateAt(lastOfFirstPage),
      offset_id: fixture.topMessageAt(lastOfFirstPage),
      offset_topic: fixture.topicIdAt(lastOfFirstPage)
    });

    expect(storage.getForumTopicsCache(peerId).topics.size).toBe(TOTAL_TOPICS);
    expect(storage.getFolderDialogs(peerId, false).length).toBe(TOTAL_TOPICS);
    expect(storage.getFolder(peerId).count).toBe(TOTAL_TOPICS);

    const [{topicIndex, positionIndex}] = DRAFTED_TOPICS;
    const draftedTopic = storage.getForumTopic(
      peerId,
      managers.appMessagesIdsManager.generateMessageId(fixture.topicIdAt(topicIndex), CHANNEL_ID)
    )!;
    expect(draftedTopic.draft?._).toBe('draftMessage');
    const position = storage.getFolderDialogs(peerId, false).indexOf(draftedTopic);
    expect(position).toBeGreaterThanOrEqual(positionIndex - 1);
    expect(position).toBeLessThanOrEqual(positionIndex + 1);
  });
});
