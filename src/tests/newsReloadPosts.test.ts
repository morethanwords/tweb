import AppNewsManager from '@appManagers/appNewsManager';
import '@helpers/peerIdPolyfill';
import deferred from '@/tests/helpers/deferred';

// A channel's history read anew has News ask about the posts it shows: those the server says are not there (an empty
// message for an id) go, whatever copy of them is kept here; those it gives are saved and shown as they are now.

const CHANNEL_ID = 7 as ChatId;
const PEER_ID = CHANNEL_ID.toPeerId(true);

function setup(answer: any) {
  const manager = new AppNewsManager();
  const saveMessages = vi.fn((messages: any[]) => messages.map((message) => ({...message, mid: message.id, peerId: PEER_ID})));
  Object.assign(manager as any, {
    forYouStorage: {get: async(): Promise<any> => undefined, set: vi.fn(), getAllKeys: async(): Promise<string[]> => [], delete: vi.fn()},
    rootScope: {myId: 100, dispatchEvent: vi.fn()},
    apiManager: {
      invokeApiSingleProcess: vi.fn(async({processResult}: any) => processResult(await answer()))
    },
    appChatsManager: {getChannelInput: () => ({_: 'inputChannel', channel_id: CHANNEL_ID, access_hash: '1'})},
    appPeersManager: {saveApiPeers: vi.fn()},
    appMessagesIdsManager: {generateMessageId: (id: number) => id},
    appMessagesManager: {
      saveMessages,
      isMessageIdUnavailableByChannelCutoff: () => false,
      isMessageDeleted: () => false,
      takeMessageEditedAnew: vi.fn(),
      // * a copy kept here, as a page on its way may have put back after the history was cleared
      getMessageByPeer: (peerId: PeerId, mid: number) => ({_: 'message', id: mid, mid, peerId, message: 'kept'})
    }
  });

  return {manager, saveMessages};
}

const channelMessage = (id: number) => ({_: 'message', id, peer_id: {_: 'peerChannel', channel_id: CHANNEL_ID}, date: 1, message: 'now', pFlags: {}});

describe('News asking about a channel\'s posts again', () => {
  test('takes an empty message for one that is not there, though a copy of it is kept', async() => {
    const {manager, saveMessages} = setup(async() => ({
      _: 'messages.channelMessages',
      messages: [channelMessage(3), {_: 'messageEmpty', id: 2}],
      chats: [] as any[],
      users: [] as any[]
    }));
    const result = await manager.reloadPosts(PEER_ID, [3, 2]);
    expect(result.gone).toEqual([2]);
    // * told to every tab's feeds, whose own readings of them may have given way to this one
    expect((manager as any).rootScope.dispatchEvent).toHaveBeenCalledWith('news_posts_reread', {peerId: PEER_ID, posts: result.posts, gone: [2]});
    expect(result.posts.map((post) => [post.mid, post.message])).toEqual([[3, 'now']]);
    expect(saveMessages).toHaveBeenCalledWith([channelMessage(3)]);
    // * saved in another edit than its copy kept: what an edit lets go of (its translation…) goes
    expect((manager as any).appMessagesManager.takeMessageEditedAnew).toHaveBeenCalledWith(
      expect.objectContaining({mid: 3, message: 'kept'}),
      expect.objectContaining({mid: 3, message: 'now'})
    );
    // * asked anew every time, each its own answer: one on its way may hold what was before the change it is asked again
    // * for, and a later one failing takes nothing from it
    const [first] = (manager as any).apiManager.invokeApiSingleProcess.mock.calls[0];
    await manager.reloadPosts(PEER_ID, [3, 2]);
    const [second] = (manager as any).apiManager.invokeApiSingleProcess.mock.calls[1];
    expect(first.options.cacheKey).not.toEqual(second.options.cacheKey);
  });

  test('leaves a post edited again meanwhile marked, its copy kept by the saving not written over it', async() => {
    const {manager, saveMessages} = setup(async() => ({
      _: 'messages.channelMessages',
      messages: [channelMessage(3), channelMessage(4)],
      chats: [] as any[],
      users: [] as any[]
    }));
    // * the saving keeps a newer edit of 4 that came meanwhile
    saveMessages.mockImplementation((messages: any[]) => messages.map((message) => ({
      ...message,
      mid: message.id,
      peerId: PEER_ID,
      edit_date: message.id === 4 ? 5000 : undefined
    })));
    const replace = vi.spyOn(manager as any, 'replaceForYouMessages').mockImplementation(() => {});
    const mark = vi.spyOn(manager as any, 'markForYouStale').mockImplementation(() => {});
    await manager.reloadPosts(PEER_ID, [3, 4]);
    expect((replace.mock.calls[0][0] as any[]).map((message) => message.id)).toEqual([3]);
    expect(mark).toHaveBeenCalledWith(PEER_ID, 4);
  });

  test('keeps the copy of a post edited while it was asked about, of the same second too, and leaves it marked', async() => {
    const answer = deferred<any>();
    const {manager, saveMessages} = setup(() => answer.promise);
    const mark = vi.spyOn(manager as any, 'markForYouStale').mockImplementation(() => {});
    const cachedCopy = {...channelMessage(4), mid: 4, peerId: PEER_ID, message: 'told'};
    Object.assign((manager as any).appMessagesManager, {getMessageByPeer: (peerId: PeerId, mid: number) => mid === 4 ? cachedCopy : undefined});
    const reloaded = manager.reloadPosts(PEER_ID, [3, 4]);
    // * told while it was on its way
    (manager as any).asking && (manager as any).editsSeen.set(PEER_ID + '_4', ++(manager as any).editsCount);
    answer.resolve({_: 'messages.channelMessages', messages: [channelMessage(3), channelMessage(4)], chats: [] as any[], users: [] as any[]});
    const result = await reloaded;
    expect(saveMessages).toHaveBeenCalledWith([channelMessage(3)]);
    expect(result.posts.map((post) => post.message)).toEqual(['now', 'told']);
    expect(mark).toHaveBeenCalledWith(PEER_ID, 4);
    expect((manager as any).editsSeen.size).toBe(0);
  });

  test('takes, of a post edited while it was asked about, the later of the edit told and the answer, cached or not', async() => {
    const answer = deferred<any>();
    const {manager, saveMessages} = setup(() => answer.promise);
    const mark = vi.spyOn(manager as any, 'markForYouStale').mockImplementation(() => {});
    // * nothing cached: the channel's history read anew emptied it
    Object.assign((manager as any).appMessagesManager, {getMessageByPeer: (): undefined => undefined});
    const reloaded = manager.reloadPosts(PEER_ID, [3, 4]);
    // * told while it was on its way: 3 edited in the answer's second, 4 before the answer's later edit
    for(const id of [3, 4]) {
      (manager as any).editsSeen.set(PEER_ID + '_' + id, ++(manager as any).editsCount);
      (manager as any).editsTold.set(PEER_ID + '_' + id, {...channelMessage(id), message: 'told', edit_date: 10});
    }

    answer.resolve({
      _: 'messages.channelMessages',
      messages: [{...channelMessage(3), edit_date: 10}, {...channelMessage(4), edit_date: 11}],
      chats: [] as any[],
      users: [] as any[]
    });
    const result = await reloaded;
    expect(saveMessages.mock.calls[0][0].map((message: any) => [message.id, message.message])).toEqual([[3, 'told'], [4, 'now']]);
    expect(result.posts.map((post) => [post.mid, post.message])).toEqual([[3, 'told'], [4, 'now']]);
    expect(mark).toHaveBeenCalledWith(PEER_ID, 3);
    expect(mark).not.toHaveBeenCalledWith(PEER_ID, 4);
  });

  // * Readings of the same posts answered in whatever order: none takes back what another gave. The saving writes a
  // * cache, as the messages manager's does
  function setupCached() {
    const answers: ((value: any) => void)[] = [];
    const {manager, saveMessages} = setup((): any => undefined);
    const cache = new Map<number, any>();
    saveMessages.mockImplementation((messages: any[]) => messages.map((message) => {
      const saved = {...message, mid: message.id, peerId: PEER_ID};
      cache.set(message.id, saved);
      return saved;
    }));
    Object.assign((manager as any).appMessagesManager, {getMessageByPeer: (peerId: PeerId, mid: number) => cache.get(mid)});
    Object.assign((manager as any).apiManager, {invokeApiSingleProcess: ({processResult, processError}: any) => {
      return new Promise((resolve) => answers.push((answer) => resolve(Promise.resolve().then(() => answer === 'fail' ? processError({type: 'NETWORK_ERROR'}) : processResult(answer)))));
    }});
    vi.spyOn(manager as any, 'markForYouStale').mockImplementation(() => {});
    return {manager, cache, answers};
  }

  const messagesOf = (...messages: any[]) => ({_: 'messages.channelMessages', messages, chats: [] as any[], users: [] as any[]});

  test('takes the answers as they come: an older copy, of an earlier edit or of the same second, takes nothing back', async() => {
    const {manager, cache, answers} = setupCached();
    const oldest = manager.reloadPosts(PEER_ID, [3]);
    const older = manager.reloadPosts(PEER_ID, [3]);
    const newer = manager.reloadPosts(PEER_ID, [3]);
    answers[2](messagesOf({...channelMessage(3), message: 'newer', edit_date: 7}));
    await newer;
    answers[0](messagesOf({...channelMessage(3), message: 'oldest', edit_date: 5}));
    expect((await oldest).posts.map((post) => post.message)).toEqual(['newer']);
    answers[1](messagesOf({...channelMessage(3), message: 'older', edit_date: 7}));
    expect((await older).posts.map((post) => post.message)).toEqual(['newer']);
    expect(cache.get(3).message).toBe('newer');
  });

  test('a post one reading finds gone stays gone: an answer coming after with a copy of it saves and gives none', async() => {
    const {manager, cache, answers} = setupCached();
    const drop = vi.spyOn(manager as any, 'dropForYouMessages').mockImplementation(() => {});
    const older = manager.reloadPosts(PEER_ID, [2, 3]);
    const newer = manager.reloadPosts(PEER_ID, [2]);
    answers[1](messagesOf({_: 'messageEmpty', id: 2}));
    expect((await newer).gone).toEqual([2]);
    expect(drop).toHaveBeenCalledWith(PEER_ID, new Set([2]));
    answers[0](messagesOf(channelMessage(2), channelMessage(3)));
    expect((await older).posts.map((post) => post.mid)).toEqual([3]);
    expect(cache.has(2)).toBe(false);
  });

  test('a post one reading finds gone goes, though another reading gave it, or an edit was told of it, meanwhile', async() => {
    const {manager, answers} = setupCached();
    const drop = vi.spyOn(manager as any, 'dropForYouMessages').mockImplementation(() => {});
    const older = manager.reloadPosts(PEER_ID, [2]);
    const newer = manager.reloadPosts(PEER_ID, [2]);
    answers[0](messagesOf(channelMessage(2)));
    await older;
    (manager as any).editsSeen.set(PEER_ID + '_2', ++(manager as any).editsCount);
    answers[1](messagesOf({_: 'messageEmpty', id: 2}));
    expect((await newer).gone).toEqual([2]);
    expect(drop).toHaveBeenCalledWith(PEER_ID, new Set([2]));
  });

  test('a reading that fails changes nothing: what another gave stands, and nothing is told of it', async() => {
    const {manager, cache, answers} = setupCached();
    const {dispatchEvent} = (manager as any).rootScope;
    const older = manager.reloadPosts(PEER_ID, [3]);
    const newer = manager.reloadPosts(PEER_ID, [3]);
    answers[0](messagesOf({...channelMessage(3), message: 'older', edit_date: 5}));
    await older;
    dispatchEvent.mockClear();
    answers[1]('fail');
    await expect(newer).rejects.toEqual({type: 'NETWORK_ERROR'});
    expect(cache.get(3).message).toBe('older');
    expect(dispatchEvent).not.toHaveBeenCalled();
  });

  test('asks a hundred at a time, and takes what each answers though another fails', async() => {
    let calls = 0;
    const {manager} = setup(async() => {
      if(calls++ === 1) throw {type: 'NETWORK_ERROR'};
      return {_: 'messages.channelMessages', messages: [channelMessage(calls)], chats: [] as any[], users: [] as any[]};
    });
    vi.spyOn(manager as any, 'markForYouStale').mockImplementation(() => {});
    const mids = Array.from({length: 250}, (_, i) => i + 1);
    const result = await manager.reloadPosts(PEER_ID, mids);
    const asked = (manager as any).apiManager.invokeApiSingleProcess.mock.calls.map(([options]: any[]) => options.params.id.length);
    expect(asked).toEqual([100, 100, 50]);
    expect(result.posts.map((post) => post.mid)).toEqual([1, 3]);
  });

  test('a page of Added keeps a copy cached that an edit told while it was on its way brought, of the same second too', async() => {
    let answer: () => void;
    const {manager} = setup(() => new Promise((resolve) => answer = () => resolve({
      _: 'feed.feedMessages',
      messages: [channelMessage(3)],
      chats: [] as any[],
      users: [] as any[]
    })));
    const told = {...channelMessage(3), mid: 3, peerId: PEER_ID, message: 'told'};
    Object.assign((manager as any).appMessagesManager, {getMessageByPeer: (peerId: PeerId, mid: number) => mid === 3 ? told : undefined});
    const page = manager.getAddedFeed({limit: 20});
    // * told while it was on its way, of the same edit date as the page's copy
    (manager as any).editsSeen.set(PEER_ID + '_3', ++(manager as any).editsCount);
    answer();
    expect((await page).messages.map((message: any) => message.message)).toEqual(['told']);
  });

  test('a page of Added saves a post not cached as an edit told while it was on its way gave it', async() => {
    let answer: () => void;
    const {manager, saveMessages} = setup(() => new Promise((resolve) => answer = () => resolve({
      _: 'feed.feedMessages',
      messages: [channelMessage(3)],
      chats: [] as any[],
      users: [] as any[]
    })));
    const page = manager.getAddedFeed({limit: 20});
    (manager as any).editsSeen.set(PEER_ID + '_3', ++(manager as any).editsCount);
    (manager as any).editsTold.set(PEER_ID + '_3', {...channelMessage(3), message: 'told', edit_date: 7});
    Object.assign((manager as any).appMessagesManager, {getMessageByPeer: (): undefined => undefined});
    answer();
    await page;
    expect(saveMessages.mock.calls[0][0].map((message: any) => message.message)).toEqual(['told']);
  });

  test('a page of Added takes its own copy over an edit told while it was on its way where its edit is later', async() => {
    let answer: () => void;
    const {manager, saveMessages} = setup(() => new Promise((resolve) => answer = () => resolve({
      _: 'feed.feedMessages',
      messages: [{...channelMessage(3), edit_date: 11}, {...channelMessage(4), edit_date: 11}],
      chats: [] as any[],
      users: [] as any[]
    })));
    const page = manager.getAddedFeed({limit: 20});
    // * 3 cached as the edit told it, 4 not cached: both told an edit older than the page's
    const told = {...channelMessage(3), mid: 3, peerId: PEER_ID, message: 'told', edit_date: 10};
    Object.assign((manager as any).appMessagesManager, {getMessageByPeer: (peerId: PeerId, mid: number) => mid === 3 ? told : undefined});
    for(const id of [3, 4]) {
      (manager as any).editsSeen.set(PEER_ID + '_' + id, ++(manager as any).editsCount);
      (manager as any).editsTold.set(PEER_ID + '_' + id, {...channelMessage(id), message: 'told', edit_date: 10});
    }

    answer();
    expect((await page).messages.map((message: any) => message.message)).toEqual(['now', 'now']);
    expect(saveMessages.mock.calls[0][0].map((message: any) => [message.id, message.message])).toEqual([[3, 'now'], [4, 'now']]);
  });

  test('tells the views a post shown has now, as the chat\'s own count is told', async() => {
    const {manager} = setup(async() => ({
      _: 'messages.channelMessages',
      messages: [{...channelMessage(3), views: 100}, {...channelMessage(4), views: 5}],
      chats: [] as any[],
      users: [] as any[]
    }));
    const dispatchEvent = vi.fn();
    Object.assign((manager as any).rootScope, {dispatchEvent});
    Object.assign((manager as any).appMessagesManager, {
      getMessageByPeer: (peerId: PeerId, mid: number) => ({_: 'message', id: mid, mid, peerId, message: 'now', views: mid === 3 ? 1 : 5})
    });
    await manager.reloadPosts(PEER_ID, [3, 4]);
    expect(dispatchEvent).toHaveBeenCalledWith('messages_views', [{peerId: PEER_ID, mid: 3, views: 100}]);
  });

  test('makes a channel private now forbidden, which takes it out of News, and rejects', async() => {
    const {manager} = setup(async() => {
      throw {type: 'CHANNEL_PRIVATE'};
    });
    // * as the request's own processing has it
    Object.assign((manager as any).apiManager, {invokeApiSingleProcess: async({processError}: any) => processError({type: 'CHANNEL_PRIVATE'})});
    const forbidChannel = vi.fn();
    Object.assign((manager as any).appChatsManager, {forbidChannel});
    await expect(manager.reloadPosts(PEER_ID, [3])).rejects.toEqual({type: 'CHANNEL_PRIVATE'});
    expect(forbidChannel).toHaveBeenCalledWith(CHANNEL_ID);
  });

  test('a page on its way meanwhile does not take a reading\'s answer back with its copy of the same second', async() => {
    let answerPage: () => void;
    const {manager, saveMessages} = setup((): any => undefined);
    Object.assign((manager as any).apiManager, {invokeApiSingleProcess: ({method, processResult}: any) => {
      if(method === 'channels.getMessages') {
        return Promise.resolve(processResult({_: 'messages.channelMessages', messages: [{...channelMessage(3), message: 'read', edit_date: 10}], chats: [] as any[], users: [] as any[]}));
      }

      return new Promise((resolve) => answerPage = () => resolve(processResult({
        _: 'feed.feedMessages', messages: [{...channelMessage(3), message: 'page', edit_date: 10}], chats: [] as any[], users: [] as any[]
      })));
    }});
    Object.assign((manager as any).appMessagesManager, {getMessageByPeer: (): undefined => undefined});
    const page = manager.getAddedFeed({limit: 20});
    await manager.reloadPosts(PEER_ID, [3]);
    answerPage();
    expect((await page).messages.map((message: any) => message.message)).toEqual(['read']);
    expect(saveMessages.mock.calls.flatMap(([messages]) => messages.map((message: any) => message.message))).toEqual(['read', 'read']);
  });

  test('rejects where the read failed: nothing is known of them', async() => {
    const {manager} = setup(async() => {
      throw {type: 'NETWORK_ERROR'};
    });
    await expect(manager.reloadPosts(PEER_ID, [3])).rejects.toEqual({type: 'NETWORK_ERROR'});
  });

  test('takes a rich message whose blocks alone changed in the same second as an edit, and one as it was as none', async() => {
    const rich = (text: string) => ({_: 'richMessage', pFlags: {}, photos: [] as any[], documents: [] as any[], blocks: [
      {_: 'pageBlockParagraph', text: {_: 'textPlain', text}}
    ]});
    const {manager} = setup(async() => ({
      _: 'messages.channelMessages',
      messages: [{...channelMessage(3), rich_message: rich('now')}, {...channelMessage(4), rich_message: rich('same')}],
      chats: [] as any[],
      users: [] as any[]
    }));
    const {appMessagesManager} = manager as any;
    appMessagesManager.getMessageByPeer = (peerId: PeerId, mid: number) => ({
      ...channelMessage(mid),
      mid,
      peerId,
      rich_message: rich(mid === 3 ? 'kept' : 'same')
    });

    await manager.reloadPosts(PEER_ID, [3, 4]);
    expect(appMessagesManager.takeMessageEditedAnew).toHaveBeenCalledTimes(1);
    expect(appMessagesManager.takeMessageEditedAnew).toHaveBeenCalledWith(
      expect.objectContaining({mid: 3, rich_message: rich('kept')}),
      expect.objectContaining({mid: 3, rich_message: rich('now')})
    );
  });
});
