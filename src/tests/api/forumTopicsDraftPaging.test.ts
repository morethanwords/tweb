import {loadWholeTopicList, makeForumTestClient, makeForumTopicsFixture} from './forumTopicsFixture';

const ENABLED = process.env.TG_API_TEST === '1';
const seedPath = process.env.TG_API_SEED || './tmp/seed.json';
const describeOrSkip = ENABLED ? describe : describe.skip;

const CHANNEL_ID = 700000003 as any;
const PEER_ID = (-CHANNEL_ID) as PeerId;
const TOTAL_TOPICS = 197;
const SERVER_PAGE = 100;
const FIRST_DATE = 1700000000;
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

describeOrSkip('forum topic list paging with drafted below-frontier topics', () => {
  test('topics injected by their drafts poison neither the pagination offsets nor the count', async() => {
    const client = await makeForumTestClient({seedPath, channelId: CHANNEL_ID, title: 'Forum draft paging test'});
    const managers = client.managers;

    const pageRequests: {offset_date: number, offset_id: number, offset_topic: number}[] = [];
    const realInvoke = client.apiManager.invokeApi.bind(client.apiManager);
    (client.apiManager as any).invokeApi = (method: string, params: any, opts: any) => {
      if(method === 'messages.getForumTopics') {
        // the folder-count peek from `getForumTopicById` uses limit 1 — it is not a page request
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

      return realInvoke(method as any, params, opts);
    };

    const storage = managers.dialogsStorage;

    for(const {topicIndex} of DRAFTED_TOPICS) {
      const topicMid = managers.appMessagesIdsManager.generateMessageId(
        fixture.topicIdAt(topicIndex),
        CHANNEL_ID
      );

      managers.appDraftsManager.saveDraft({
        peerId: PEER_ID,
        threadId: topicMid,
        draft: makeDraft(topicIndex),
        notify: true
      });
      const injected = await storage.getForumTopicById(PEER_ID, topicMid);
      expect(injected?.id).toBe(topicMid);
    }

    expect(storage.getFolderDialogs(PEER_ID, false).length).toBe(DRAFTED_TOPICS.length);
    expect(storage.getFolder(PEER_ID).count).toBe(TOTAL_TOPICS);

    await loadWholeTopicList(storage, PEER_ID);

    expect(pageRequests[0]).toEqual({offset_date: 0, offset_id: 0, offset_topic: 0});
    const lastOfFirstPage = SERVER_PAGE - 1;
    expect(pageRequests[1]).toEqual({
      offset_date: fixture.dateAt(lastOfFirstPage),
      offset_id: fixture.topMessageAt(lastOfFirstPage),
      offset_topic: fixture.topicIdAt(lastOfFirstPage)
    });

    expect(storage.getForumTopicsCache(PEER_ID).topics.size).toBe(TOTAL_TOPICS);
    expect(storage.getFolderDialogs(PEER_ID, false).length).toBe(TOTAL_TOPICS);
    expect(storage.getFolder(PEER_ID).count).toBe(TOTAL_TOPICS);

    const [{topicIndex, positionIndex}] = DRAFTED_TOPICS;
    const draftedTopic = storage.getForumTopic(
      PEER_ID,
      managers.appMessagesIdsManager.generateMessageId(fixture.topicIdAt(topicIndex), CHANNEL_ID)
    );
    expect(draftedTopic.draft?._).toBe('draftMessage');
    const position = storage.getFolderDialogs(PEER_ID, false).indexOf(draftedTopic);
    expect(position).toBeGreaterThanOrEqual(positionIndex - 1);
    expect(position).toBeLessThanOrEqual(positionIndex + 1);

    client.dispose();
  }, 60_000);
});
