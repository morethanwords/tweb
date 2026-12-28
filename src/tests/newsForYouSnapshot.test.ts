import AppNewsManager from '@appManagers/appNewsManager';
import '@helpers/peerIdPolyfill';
import {createRoot} from 'solid-js';
import {createNewsFeed, NewsFeed} from '@components/news/feed';
import {makeFullMid} from '@appManagers/utils/messages/fullMid';
import deferred from '@/tests/helpers/deferred';

vi.mock('@lib/apiManagerProxy', () => ({default: {getChat: (): undefined => undefined}}));

const ME = 100 as PeerId;
const CHANNEL_ID = 7;
const CHANNEL_PEER = (CHANNEL_ID as ChatId).toPeerId(true);

const channelMessage = (id: number) => ({_: 'message', id, peer_id: {_: 'peerChannel', channel_id: CHANNEL_ID}, date: 1, message: 'post ' + id, pFlags: {}});
const part = (id: number) => ({...channelMessage(id), grouped_id: '5'});
const forYouBatch = (ids: number[], recommendationId = 1) => ({
  _: 'feed.forYouFeed',
  items: ids.map((id) => ({_: 'feedItemMessage', message: channelMessage(id)})),
  chats: [{_: 'channel', id: CHANNEL_ID, title: 'kept', pFlags: {}}],
  users: [] as any[],
  recommendation_id: recommendationId
});

function setup(stored?: any, knownChat = false) {
  const manager = new AppNewsManager();
  const written = new Map<string, any>();
  const storage = {
    get: vi.fn(async(key: string) => written.has(key) ? written.get(key) : stored),
    set: vi.fn((values: Record<string, any>) => Object.entries(values).forEach(([key, value]) => written.set(key, value))),
    getAllKeys: vi.fn(async(): Promise<string[]> => []),
    delete: vi.fn()
  };
  const saveApiPeers = vi.fn();
  Object.assign(manager as any, {
    forYouStorage: storage,
    rootScope: {myId: ME, dispatchEvent: vi.fn()},
    apiManager: {invokeApiSingleProcess: vi.fn(async({params, processResult}: any) => processResult(forYouBatch(params.refresh ? [90] : [50])))},
    appPeersManager: {saveApiPeers},
    appChatsManager: {hasChat: () => knownChat},
    appUsersManager: {hasUser: () => false},
    appMessagesIdsManager: {generateMessageId: (id: number) => id},
    appMessagesManager: {
      saveMessages: (messages: any[]) => messages.map((message) => ({...message, mid: message.id, peerId: (CHANNEL_ID as ChatId).toPeerId(true)})),
      isMessageIdUnavailableByChannelCutoff: () => false,
      isMessageDeleted: () => false,
      getMessageByPeer: (): undefined => undefined
    }
  });

  return {manager, storage, saveApiPeers};
}

const lastKept = (storage: {set: any}): any => Object.values(storage.set.mock.calls[storage.set.mock.calls.length - 1][0])[0];

const keptIds = (storage: {set: any}) => {
  const newsForYou = lastKept(storage);
  return newsForYou.batches.map((batch: any) => batch.items.flatMap((item: any) => {
    return (item.message ? [item.message] : item.messages).map((message: any) => message.id);
  }));
};

const item = (...messages: any[]) => ({_: 'feedItemMessageGroup', messages});
const batch = (recommendationId: number, ...items: any[]) => ({...forYouBatch([], recommendationId), items});
const answering = (answers: any[]) => {
  const {manager} = setup(undefined);
  Object.assign((manager as any).apiManager, {invokeApiSingleProcess: async({processResult}: any) => processResult(answers.shift())});
  return manager;
};

describe('For you kept on this device', () => {
  test('is shown again as it was kept, its channel taken only where none is known', async() => {
    const {manager, saveApiPeers} = setup({userId: ME, batches: [forYouBatch([1, 2]), forYouBatch([3], 2)]});
    const batches = await manager.getForYouSnapshot();
    expect(batches.map((batch) => batch.entries.map((entry: any) => entry.messages[0].id))).toEqual([[1, 2], [3]]);
    expect(batches.map((batch) => batch.recommendationId)).toEqual([1, 2]);
    expect(saveApiPeers.mock.calls[0][0].chats.map((chat: any) => chat.title)).toEqual(['kept']);

    const known = setup({userId: ME, batches: [forYouBatch([1])]}, true);
    await known.manager.getForYouSnapshot();
    expect(known.saveApiPeers.mock.calls[0][0].chats).toEqual([]);
  });

  test('its short record of a channel does not go over a newer short one', async() => {
    const kept = forYouBatch([1]);
    kept.chats[0].pFlags = {min: true};
    const {manager, saveApiPeers} = setup({userId: ME, batches: [kept]});
    Object.assign((manager as any).appChatsManager, {hasChat: (_id: ChatId, allowMin?: boolean) => !!allowMin});
    await manager.getForYouSnapshot();
    expect(saveApiPeers.mock.calls[0][0].chats).toEqual([]);
  });

  test('loses a post deleted meanwhile, its item kept empty so the ranks after it stay', async() => {
    const {manager, storage} = setup({userId: ME, batches: [forYouBatch([1, 2, 3])]});
    (manager as any).dropForYouMessages((CHANNEL_ID as ChatId).toPeerId(true), new Set([2]));
    (manager as any).dropForYouMessages((8 as ChatId).toPeerId(true), new Set([3]));
    const [batch] = await manager.getForYouSnapshot();
    expect(batch.entries.map((entry: any) => entry.messages.map((message: any) => message.id))).toEqual([[1], [], [3]]);
    expect(storage.set).toHaveBeenCalledTimes(1);
  });

  test('leaves out a post said Not Interested once the server took it, and shows it again once Interesting is taken', async() => {
    const {manager} = setup({userId: ME, batches: [forYouBatch([1, 2])]});
    Object.assign((manager as any).apiManager, {invokeApi: vi.fn(async() => true)});
    Object.assign(manager as any, {appPeersManager: {...(manager as any).appPeersManager, getInputPeerById: () => ({})}});
    const peerId = (CHANNEL_ID as ChatId).toPeerId(true);
    await manager.votePost(peerId, 2, false);
    let [batch] = await manager.getForYouSnapshot();
    expect(batch.entries.map((entry: any) => entry.messages.map((message: any) => message.id))).toEqual([[1], []]);
    await manager.votePost(peerId, 2, true);
    [batch] = await manager.getForYouSnapshot();
    expect(batch.entries.map((entry: any) => entry.messages.map((message: any) => message.id))).toEqual([[1], [2]]);
  });

  test('shows a card said Not Interested again once its Undo comes after the post voted on went: nothing sent', async() => {
    const {manager} = setup({userId: ME, batches: [forYouBatch([])]});
    (manager as any).changeForYou((snapshot: any) => ({...snapshot, batches: [{...snapshot.batches[0], items: [{_: 'feedItemMessageGroup', messages: [channelMessage(1), channelMessage(2)]}]}]}));
    const invokeApi = vi.fn(async() => true);
    Object.assign((manager as any).apiManager, {invokeApi});
    Object.assign(manager as any, {appPeersManager: {...(manager as any).appPeersManager, getInputPeerById: () => ({})}});
    await manager.votePost(CHANNEL_PEER, 1, false, [CHANNEL_PEER + '_1', CHANNEL_PEER + '_2'] as any);
    (manager as any).dropForYouMessages(CHANNEL_PEER, new Set([1]));
    let [batch] = await manager.getForYouSnapshot();
    expect(batch.entries.map((entry: any) => entry.messages.map((message: any) => message.id))).toEqual([[]]);
    expect(manager.forgetDismissal([CHANNEL_PEER + '_2'] as any)).toBe(true);
    [batch] = await manager.getForYouSnapshot();
    expect(batch.entries.map((entry: any) => entry.messages.map((message: any) => message.id))).toEqual([[2]]);
    expect(invokeApi).toHaveBeenCalledTimes(1);
  });

  test('asks for a post edited since it was kept before it is shown, and keeps it as the server gives it', async() => {
    const {manager, storage} = setup({userId: ME, batches: [forYouBatch([1, 2])], stale: [CHANNEL_PEER + '_2']});
    const reloadPosts = vi.spyOn(manager, 'reloadPosts').mockImplementation(async(peerId, mids) => {
      (manager as any).replaceForYouMessages(mids.map((mid) => ({...channelMessage(mid), message: 'edited ' + mid})));
      return {posts: [], gone: []};
    });
    const [batch] = await manager.getForYouSnapshot();
    expect(reloadPosts).toHaveBeenCalledWith(CHANNEL_PEER, [2]);
    expect(batch.entries.map((entry: any) => entry.messages[0].message)).toEqual(['post 1', 'edited 2']);
    expect(keptIds(storage)).toEqual([[1, 2]]);
    expect(lastKept(storage).stale).toEqual([]);
  });

  test('takes the channels it keeps before it asks about a post edited since (one known only from it)', async() => {
    const {manager, saveApiPeers} = setup({userId: ME, batches: [forYouBatch([1])], stale: [CHANNEL_PEER + '_1']});
    const order: string[] = [];
    saveApiPeers.mockImplementation(() => order.push('peers'));
    vi.spyOn(manager, 'reloadPosts').mockImplementation(async() => {
      order.push('reload');
      return {posts: [], gone: []};
    });
    await manager.getForYouSnapshot();
    expect(order.slice(0, 2)).toEqual(['peers', 'reload']);
  });

  test('keeps neither an empty batch nor a post deleted while its batch was on its way', async() => {
    const {manager, storage} = setup({userId: ME, batches: [forYouBatch([1])]});
    Object.assign((manager as any).appMessagesManager, {isMessageDeleted: (peerId: PeerId, mid: number) => mid === 50});
    await manager.getForYou({limit: 40});
    await manager.getForYouSnapshot();
    expect(keptIds(storage)).toEqual([[1]]);

    const empty = setup({userId: ME, batches: [forYouBatch([1])]});
    Object.assign((empty.manager as any).apiManager, {invokeApiSingleProcess: async({processResult}: any) => processResult({...forYouBatch([]), items: []})});
    await empty.manager.getForYou({limit: 40});
    await empty.manager.getForYouSnapshot();
    expect(empty.storage.set).not.toHaveBeenCalled();
  });

  test('leaves the whole card out that was said Not Interested, and writes nothing for an edit of a post it does not keep', async() => {
    const {manager, storage} = setup({userId: ME, batches: [forYouBatch([1, 2, 3])]});
    Object.assign((manager as any).apiManager, {invokeApi: vi.fn(async() => true)});
    Object.assign(manager as any, {appPeersManager: {...(manager as any).appPeersManager, getInputPeerById: () => ({})}});
    (manager as any).markForYouStale((5 as UserId).toPeerId(), 1);
    (manager as any).markForYouStale(CHANNEL_PEER, 99);
    await manager.getForYouSnapshot();
    expect(storage.set).not.toHaveBeenCalled();
    await manager.votePost(CHANNEL_PEER, 1, false, [CHANNEL_PEER + '_1', CHANNEL_PEER + '_2'] as any);
    const [batch] = await manager.getForYouSnapshot();
    expect(batch.entries.map((entry: any) => entry.messages.map((message: any) => message.id))).toEqual([[], [], [3]]);
  });

  test('counts each post once against the limit, and keeps no batch that adds none: the older ones stay', async() => {
    const hundred = (from: number) => Array.from({length: 100}, (_, i) => from + i);
    const {manager, storage} = setup({userId: ME, batches: [forYouBatch(hundred(1)), forYouBatch(hundred(1)), forYouBatch(hundred(501))]});
    Object.assign((manager as any).apiManager, {invokeApiSingleProcess: async({processResult}: any) => processResult(forYouBatch(hundred(1)))});
    await manager.getForYou({limit: 40});
    await manager.getForYouSnapshot();
    expect(keptIds(storage).map((ids: number[]) => ids[0])).toEqual([1, 501]);
  });

  test('marks a post of a batch whose saving kept a newer edit that came while the batch was on its way', async() => {
    const {manager, storage} = setup({userId: ME, batches: []});
    Object.assign((manager as any).appMessagesManager, {
      saveMessages: (messages: any[]) => messages.map((message) => ({...message, mid: message.id, peerId: CHANNEL_PEER, edit_date: 9000}))
    });
    await manager.getForYou({limit: 40});
    await (manager as any).forYou;
    const newsForYou = lastKept(storage);
    expect(newsForYou.stale).toEqual([CHANNEL_PEER + '_50']);
  });

  test('keeps bytes (a file reference) as numbers, which a passcode\'s JSON keeps, and gives them back as bytes', async() => {
    const withBytes = (batch: any) => {
      batch.items[0].message.media = {_: 'messageMediaPhoto', photo: {_: 'photo', id: 1, file_reference: new Uint8Array([1, 2, 3])}};
      return batch;
    };
    const {manager, storage} = setup({userId: ME, batches: []});
    Object.assign((manager as any).apiManager, {invokeApiSingleProcess: async({processResult}: any) => processResult(withBytes(forYouBatch([5])))});
    await manager.getForYou({limit: 40});
    await (manager as any).forYou;
    const written = JSON.parse(JSON.stringify(lastKept(storage)));
    expect(written.batches[0].items[0].message.media.photo.file_reference).toEqual({_bytes: [1, 2, 3]});

    const restored = setup(written);
    let saved!: any[];
    Object.assign((restored.manager as any).appMessagesManager, {saveMessages: (messages: any[]): any[] => (saved = messages, [])});
    await restored.manager.getForYouSnapshot();
    const bytes = saved[0].media.photo.file_reference;
    expect(ArrayBuffer.isView(bytes) && Array.from(bytes as Uint8Array)).toEqual([1, 2, 3]);
  });

  test('keeps a post a batch gives again where it stood: the batch keeps only the posts new to what is kept', async() => {
    const {manager, storage} = setup({userId: ME, batches: [forYouBatch([1, 2, 3])]});
    Object.assign((manager as any).apiManager, {invokeApiSingleProcess: async({processResult}: any) => processResult(forYouBatch([6, 1, 7]))});
    await manager.getForYou({limit: 40});
    await (manager as any).forYou;
    expect(keptIds(storage)).toEqual([[1, 2, 3], [6, 7]]);
  });

  test('shows a post it keeps that is cached as cached (newer reactions, views), and asks about a channel read anew', async() => {
    const {manager, storage} = setup({userId: ME, batches: [forYouBatch([1, 2])]});
    const cached = {...channelMessage(1), mid: 1, peerId: CHANNEL_PEER, message: 'cached'};
    let saved!: any[];
    Object.assign((manager as any).appMessagesManager, {
      getMessageByPeer: (peerId: PeerId, mid: number) => mid === 1 ? cached : undefined,
      saveMessages: (messages: any[]): any[] => (saved = messages).map((message) => ({...message, mid: message.id, peerId: CHANNEL_PEER}))
    });
    const [batch] = await manager.getForYouSnapshot();
    expect(batch.entries.map((entry: any) => entry.messages[0].message)).toEqual(['cached', 'post 2']);
    expect(saved.map((message) => message.id)).toEqual([2]);

    (manager as any).markForYouChannelStale(CHANNEL_PEER);
    await (manager as any).forYou;
    expect(lastKept(storage).stale).toEqual([CHANNEL_PEER + '_1', CHANNEL_PEER + '_2']);
  });

  test('is read anew for another user signed in to the slot under the same managers, and nothing of the other goes on', async() => {
    const {manager, storage} = setup({userId: ME, batches: [forYouBatch([1])]});
    expect((await manager.getForYouSnapshot()).length).toBe(1);
    (manager as any).rootScope.myId = 200;
    expect(await manager.getForYouSnapshot()).toEqual([]);
    expect(storage.get).toHaveBeenCalledTimes(2);
    await manager.getForYou({limit: 40});
    await (manager as any).forYou;
    const newsForYou = lastKept(storage);
    expect([newsForYou.userId, keptIds(storage)]).toEqual([200, [[50]]]);
  });

  test('keeps a post given again as the server gives it now, where it stands', async() => {
    const {manager, storage} = setup({userId: ME, batches: [forYouBatch([1, 2])]});
    const edited = forYouBatch([1]);
    (edited.items[0] as any).message = {...channelMessage(1), message: 'edited', edit_date: 5000};
    Object.assign((manager as any).apiManager, {invokeApiSingleProcess: async({processResult}: any) => processResult(edited)});
    await manager.getForYou({limit: 40});
    await (manager as any).forYou;
    const newsForYou = lastKept(storage);
    expect(newsForYou.batches.map((batch: any) => batch.items.map((item: any) => item.message.message))).toEqual([['edited', 'post 2']]);
  });

  test('keeps a batch only for the user who asked for it: one signed in meanwhile does not get it', async() => {
    const {manager, storage} = setup({userId: ME, batches: [forYouBatch([1])]});
    let answer!: () => void;
    Object.assign((manager as any).apiManager, {invokeApiSingleProcess: ({processResult}: any) => new Promise((resolve) => {
      answer = () => resolve(processResult(forYouBatch([50])));
    })});
    await manager.getForYouSnapshot();
    const asked = manager.getForYou({limit: 40});
    (manager as any).rootScope.myId = 200;
    answer();
    await asked;
    await (manager as any).forYou;
    expect(storage.set).not.toHaveBeenCalled();
  });

  test('puts a post a later batch groups with one kept into the card kept, as the feed does', async() => {
    const {manager, storage} = setup({userId: ME, batches: [forYouBatch([1, 3])]});
    const grouped = forYouBatch([]);
    grouped.items = [{_: 'feedItemMessageGroup', messages: [channelMessage(1), channelMessage(2)]}] as any;
    Object.assign((manager as any).apiManager, {invokeApiSingleProcess: async({processResult}: any) => processResult(grouped)});
    await manager.getForYou({limit: 40});
    await (manager as any).forYou;
    const newsForYou = lastKept(storage);
    expect(newsForYou.batches.map((batch: any) => batch.items.map((item: any) => (item.message ? [item.message] : item.messages).map((message: any) => message.id)))).toEqual([[[1, 2], [3]]]);
  });

  test('puts a new part of an album kept into the album\'s card, and a new channel\'s post into a card with its channel', async() => {
    const kept = forYouBatch([1]);
    kept.items.push({_: 'feedItemMessageGroup', messages: [part(21), part(22)]} as any);
    const {manager, storage} = setup({userId: ME, batches: [kept]});
    const given = forYouBatch([]);
    given.items = [{_: 'feedItemMessageGroup', messages: [channelMessage(1), part(23), {...channelMessage(30), peer_id: {_: 'peerChannel', channel_id: 8}}]}] as any;
    given.chats = [{_: 'channel', id: 8, title: 'new', pFlags: {}}] as any;
    Object.assign((manager as any).apiManager, {invokeApiSingleProcess: async({processResult}: any) => processResult(given)});
    await manager.getForYou({limit: 40});
    await (manager as any).forYou;
    const newsForYou = lastKept(storage);
    expect(newsForYou.batches.map((batch: any) => batch.items.map((item: any) => (item.message ? [item.message] : item.messages).map((message: any) => message.id)))).toEqual([[[1, 30], [21, 22, 23]]]);
    expect(newsForYou.batches[0].chats.map((chat: any) => chat.id)).toEqual([CHANNEL_ID, 8]);
  });

  test('keeps what a batch says of a channel now, and a card said Not Interested stays so with a part that joins it', async() => {
    const kept = forYouBatch([]);
    kept.items = [{_: 'feedItemMessageGroup', messages: [part(21), part(22)]}] as any;
    const {manager, storage} = setup({userId: ME, batches: [kept], dismissed: [CHANNEL_PEER + '_21', CHANNEL_PEER + '_22']});
    const given = forYouBatch([]);
    given.items = [{_: 'feedItemMessage', message: part(23)}] as any;
    given.chats = [{_: 'channelForbidden', id: CHANNEL_ID, title: 'now'}] as any;
    Object.assign((manager as any).apiManager, {invokeApiSingleProcess: async({processResult}: any) => processResult(given)});
    await manager.getForYou({limit: 40});
    await (manager as any).forYou;
    const newsForYou = lastKept(storage);
    expect(newsForYou.batches[0].chats.map((chat: any) => chat._)).toEqual(['channelForbidden']);
    expect(newsForYou.dismissed).toEqual([CHANNEL_PEER + '_21', CHANNEL_PEER + '_22', CHANNEL_PEER + '_23']);
  });

  test('drops the posts of a channel restricted or forbidden since, and tells the posts of a card said Not Interested', async() => {
    const {manager, storage} = setup({userId: ME, batches: [forYouBatch([1, 2])], dismissed: [CHANNEL_PEER + '_50']});
    const batch = await manager.getForYou({limit: 40});
    expect(batch.ofDismissed).toEqual([CHANNEL_PEER + '_50']);

    (manager as any).dropForYouChannel(CHANNEL_PEER);
    await (manager as any).forYou;
    expect(keptIds(storage)).toEqual([]);
  });

  test('is kept under its user\'s key, another user\'s of the slot left as it is; Undo takes a whole card back', async() => {
    const card = forYouBatch([]);
    card.items = [{_: 'feedItemMessageGroup', messages: [channelMessage(1), channelMessage(2)]}] as any;
    const {manager, storage} = setup({userId: ME, batches: [card], dismissed: [CHANNEL_PEER + '_1', CHANNEL_PEER + '_2']});
    storage.getAllKeys.mockResolvedValue(['newsForYou2:' + ME, 'newsForYou2:200', 'other']);
    Object.assign((manager as any).apiManager, {invokeApi: vi.fn(async() => true)});
    Object.assign(manager as any, {appPeersManager: {...(manager as any).appPeersManager, getInputPeerById: () => ({})}});
    await manager.votePost(CHANNEL_PEER, 1, true, [CHANNEL_PEER + '_1'] as any);
    await (manager as any).forYou;
    expect(storage.get).toHaveBeenCalledWith('newsForYou2:' + ME);
    expect(storage.delete).not.toHaveBeenCalled();
    expect(Object.keys(storage.set.mock.calls[0][0])).toEqual(['newsForYou2:' + ME]);
    expect(lastKept(storage).dismissed).toEqual([]);
  });

  test('waits for its posts edited since a while only: what has not come is shown as it was kept', async() => {
    vi.useFakeTimers();
    try {
      const {manager} = setup({userId: ME, batches: [forYouBatch([1])], stale: [CHANNEL_PEER + '_1']});
      vi.spyOn(manager, 'reloadPosts').mockImplementation(() => new Promise(() => {}));
      const shown = manager.getForYouSnapshot();
      await vi.advanceTimersByTimeAsync(1500);
      expect((await shown).map((batch) => batch.entries.map((entry: any) => entry.messages[0].id))).toEqual([[1]]);
    } finally {
      vi.useRealTimers();
    }
  });

  test('keeps a channel\'s full record over a min one', async() => {
    const full = forYouBatch([1]);
    full.chats = [{_: 'channel', id: CHANNEL_ID, access_hash: '1', title: 'full', pFlags: {}}] as any;
    const {manager, storage} = setup({userId: ME, batches: [full]});
    const minimal = forYouBatch([1]);
    minimal.chats = [{_: 'channel', id: CHANNEL_ID, title: 'min', pFlags: {min: true}}] as any;
    Object.assign((manager as any).apiManager, {invokeApiSingleProcess: async({processResult}: any) => processResult(minimal)});
    await manager.getForYou({limit: 40});
    await (manager as any).forYou;
    expect(lastKept(storage).batches[0].chats[0].title).toBe('full');
  });

  test('keeps none of a batch on its way that a reading meanwhile confirmed is not there, and gives none back', async() => {
    const {manager, storage} = setup({userId: ME, batches: []});
    let answer!: () => void;
    Object.assign((manager as any).apiManager, {invokeApiSingleProcess: ({method, processResult}: any) => {
      if(method === 'channels.getMessages') {
        return Promise.resolve(processResult({_: 'messages.channelMessages', messages: [{_: 'messageEmpty', id: 2}], chats: [], users: []}));
      }

      return new Promise((resolve) => answer = () => resolve(processResult(forYouBatch([1, 2]))));
    }});
    Object.assign((manager as any).appChatsManager, {getChannelInput: () => ({_: 'inputChannel'})});
    const batch = manager.getForYou({limit: 40});
    await manager.reloadPosts(CHANNEL_PEER, [2]);
    answer();
    expect((await batch).entries.map((entry: any) => entry.messages.map((message: any) => message.id))).toEqual([[1], []]);
    await (manager as any).forYou;
    expect(keptIds(storage)).toEqual([[1]]);
  });

  test('keeps the recommendation each post came in, a part joining a card of an older batch its own', async() => {
    const kept = forYouBatch([10], 1);
    kept.items = [...kept.items, {_: 'feedItemMessageGroup', messages: [part(21)]}] as any;
    const {manager} = setup({userId: ME, batches: [kept], origins: {[CHANNEL_PEER + '_10']: {id: 1, rank: 1}, [CHANNEL_PEER + '_21']: {id: 1, rank: 2}}});
    const given = forYouBatch([], 2);
    given.items = [{_: 'feedItemMessage', message: channelMessage(30)}, {_: 'feedItemMessage', message: part(22)}] as any;
    Object.assign((manager as any).apiManager, {invokeApiSingleProcess: async({processResult}: any) => processResult(given)});
    await manager.getForYou({limit: 40});
    await (manager as any).forYou;
    const [restored] = await manager.getForYouSnapshot();
    expect(restored.origins).toMatchObject({
      [CHANNEL_PEER + '_21']: {id: 1, rank: 2},
      [CHANNEL_PEER + '_22']: {id: 2, rank: 2},
      [CHANNEL_PEER + '_30']: {id: 2, rank: 1}
    });
  });

  test('asks about every post kept again before it is shown after a gap in the updates too long to be told', async() => {
    const {manager, storage} = setup({userId: ME, batches: [forYouBatch([1, 2])]});
    manager.clear();
    await (manager as any).forYou;
    expect(lastKept(storage).stale).toEqual([CHANNEL_PEER + '_1', CHANNEL_PEER + '_2']);
  });

  test('marks nothing for the user signed in by the time a vote of the one before is answered', async() => {
    const {manager} = setup({userId: ME, batches: [forYouBatch([1, 2])]});
    let answer!: () => void;
    Object.assign((manager as any).apiManager, {invokeApi: () => new Promise((resolve) => answer = () => resolve(true))});
    Object.assign(manager as any, {appPeersManager: {...(manager as any).appPeersManager, getInputPeerById: () => ({})}});
    const setDismissed = vi.spyOn(manager as any, 'setForYouDismissed');
    const voted = manager.votePost(CHANNEL_PEER, 2, false);
    (manager as any).rootScope.myId = 200;
    answer();
    expect(await voted).toBe(true);
    expect(setDismissed).not.toHaveBeenCalled();
  });

  test('keeps no more than 300 posts, the last batch kept cut at the limit, its items past it empty', async() => {
    const ids = (from: number, count: number) => Array.from({length: count}, (_, idx) => from + idx);
    const {manager, storage} = setup({userId: ME, batches: [forYouBatch(ids(1, 285))]});
    Object.assign((manager as any).apiManager, {invokeApiSingleProcess: async({processResult}: any) => processResult(forYouBatch(ids(1000, 40)))});
    await manager.getForYou({limit: 40});
    await (manager as any).forYou;
    const kept = keptIds(storage);
    expect(kept.flat()).toHaveLength(300);
    expect(kept[1]).toEqual(ids(1000, 15));
    expect(lastKept(storage).batches[1].items).toHaveLength(40);
  });

  test('keeps the first batch to ask about the interests though it brings no post not kept already', async() => {
    const {manager, storage} = setup({userId: ME, batches: [forYouBatch([1, 2])]});
    const asking = forYouBatch([1, 2], 2);
    asking.items = [...asking.items, {_: 'feedItemInterestCategories'}] as any;
    Object.assign((manager as any).apiManager, {invokeApiSingleProcess: async({processResult}: any) => processResult(asking)});
    await manager.getForYou({limit: 40});
    await (manager as any).forYou;
    expect(lastKept(storage).batches.map((batch: any) => batch.items.map((item: any) => item._))).toEqual([
      ['feedItemMessage', 'feedItemMessage'],
      ['feedItemMessageGroup', 'feedItemMessageGroup', 'feedItemInterestCategories']
    ]);
    Object.assign((manager as any).apiManager, {invokeApiSingleProcess: async({processResult}: any) => processResult(asking)});
    await manager.getForYou({limit: 40});
    await (manager as any).forYou;
    expect(lastKept(storage).batches.length).toBe(2);
  });

  test('keeps a channel\'s full record in the batches that stay when the batch that brought it goes past the limit', async() => {
    const ids = (from: number) => Array.from({length: 100}, (_, idx) => from + idx);
    const minimal = (from: number) => {
      const batch = forYouBatch(ids(from));
      batch.chats = [{_: 'channel', id: CHANNEL_ID, title: 'min', pFlags: {min: true}}] as any;
      return batch;
    };
    const full = forYouBatch(ids(1001));
    full.chats = [{_: 'channel', id: CHANNEL_ID, access_hash: '1', title: 'full', pFlags: {}}] as any;
    const {manager, storage} = setup({userId: ME, batches: [minimal(1), minimal(101), minimal(201)]});
    Object.assign((manager as any).apiManager, {invokeApiSingleProcess: async({processResult}: any) => processResult(full)});
    await manager.getForYou({limit: 40});
    await (manager as any).forYou;

    expect(keptIds(storage).map((batchIds: number[]) => batchIds[0])).toEqual([1, 101, 201]);
    expect(lastKept(storage).batches.map((batch: any) => batch.chats[0].title)).toEqual(['full', 'full', 'full']);
  });

  test('gives a part joining a card said Not Interested while it runs to the feed, which holds the card dismissed', async() => {
    const kept = forYouBatch([]);
    kept.items = [{_: 'feedItemMessageGroup', messages: [part(21)]}] as any;
    const {manager} = setup({userId: ME, batches: [kept]});
    Object.assign((manager as any).apiManager, {invokeApi: vi.fn(async() => true)});
    Object.assign(manager as any, {appPeersManager: {...(manager as any).appPeersManager, getInputPeerById: () => ({})}});
    await manager.votePost(CHANNEL_PEER, 21, false);
    const given = forYouBatch([]);
    given.items = [{_: 'feedItemMessage', message: part(22)}] as any;
    Object.assign((manager as any).apiManager, {invokeApiSingleProcess: async({processResult}: any) => processResult(given)});
    const batch = await manager.getForYou({limit: 40});
    expect(batch.entries.map((entry: any) => entry.messages.map((message: any) => message.id))).toEqual([[22]]);
  });

  test('loses what a channel\'s history cutoff learned later hides, however it was learned', async() => {
    const {manager} = setup({userId: ME, batches: [forYouBatch([1, 2, 3])]});
    const dispatchEvent = vi.fn();
    Object.assign((manager as any).rootScope, {dispatchEvent});
    manager.dropForYouByChannelCutoff(CHANNEL_PEER, 2);
    expect(dispatchEvent).toHaveBeenCalledWith('news_channel_cutoff', {peerId: CHANNEL_PEER, availableMinMid: 2});
    const [batch] = await manager.getForYouSnapshot();
    expect(batch.entries.map((entry: any) => entry.messages.map((message: any) => message.id))).toEqual([[], [], [3]]);
  });

  test('keeps nothing a channel\'s history cutoff hides', async() => {
    const {manager, storage} = setup({userId: ME, batches: [forYouBatch([1])]});
    Object.assign((manager as any).appMessagesManager, {isMessageIdUnavailableByChannelCutoff: (peerId: PeerId, mid: number) => mid === 50});
    await manager.getForYou({limit: 40});
    await (manager as any).forYou;
    expect(keptIds(storage)).toEqual([[1]]);
  });

  test('marks the whole card kept said Not Interested, a part that joined it while the vote went included', async() => {
    const card = forYouBatch([]);
    card.items = [{_: 'feedItemMessageGroup', messages: [channelMessage(1), channelMessage(2)]}] as any;
    const {manager, storage} = setup({userId: ME, batches: [card]});
    Object.assign((manager as any).apiManager, {invokeApi: vi.fn(async() => true)});
    Object.assign(manager as any, {appPeersManager: {...(manager as any).appPeersManager, getInputPeerById: () => ({})}});
    await manager.votePost(CHANNEL_PEER, 1, false, [CHANNEL_PEER + '_1'] as any);
    await (manager as any).forYou;
    expect(lastKept(storage).dismissed).toEqual([CHANNEL_PEER + '_1', CHANNEL_PEER + '_2']);
  });

  test('is none where it is another user\'s (the slot changed hands)', async() => {
    const {manager} = setup({userId: 200 as PeerId, batches: [forYouBatch([1])]});
    expect(await manager.getForYouSnapshot()).toEqual([]);
  });

  test('takes a batch below what is kept, a refresh\'s in place of all of it, and keeps no more than the first 300 posts', async() => {
    const {manager, storage} = setup({userId: ME, batches: [forYouBatch([1])]});
    await manager.getForYou({limit: 40});
    await manager.getForYouSnapshot();
    expect(keptIds(storage)).toEqual([[1], [50]]);
    await manager.getForYou({limit: 100, refresh: true});
    await manager.getForYouSnapshot();
    expect(keptIds(storage)).toEqual([[90]]);
    const writes = storage.set.mock.calls.length;
    await manager.getForYou({limit: 10, query: 'cats'});
    await manager.getForYouSnapshot();
    expect(storage.set).toHaveBeenCalledTimes(writes);

    const full = setup({userId: ME, batches: [forYouBatch(Array.from({length: 300}, (_, i) => i + 1))]});
    await full.manager.getForYou({limit: 40});
    await full.manager.getForYouSnapshot();
    expect(keptIds(full.storage).map((ids: number[]) => ids.length)).toEqual([300]);
  });
});

describe('For you started afresh', () => {
  test('ranks each post of a batch, every part of a group its own, the interests between them uncounted', async() => {
    const single = (id: number) => ({_: 'feedItemMessage', message: channelMessage(id)});
    const manager = answering([batch(4, single(1), item(part(2), part(3)), {_: 'feedItemInterestCategories'}, single(4))]);
    const batch4 = await manager.getForYou({limit: 100});
    const ranks = (origins: Record<string, any>) => [1, 2, 3, 4].map((id) => origins[makeFullMid(CHANNEL_PEER, id)]);
    expect(ranks(batch4.origins!)).toEqual([1, 2, 3, 4].map((rank) => ({id: 4, rank})));
    const [kept] = await manager.getForYouSnapshot();
    expect(ranks(kept.origins!)).toEqual(ranks(batch4.origins!));
  });

  test('a fresh feed takes the place of what is kept once it comes, what the user dismissed staying dismissed', async() => {
    const dismissed = makeFullMid(CHANNEL_PEER, 2);
    const {manager, storage} = setup({userId: ME, batches: [forYouBatch([1, 2])], dismissed: [dismissed]});
    const answer = deferred<any>();
    Object.assign((manager as any).apiManager, {invokeApiSingleProcess: async({processResult}: any) => processResult(await answer.promise)});
    const fresh = manager.getForYou({limit: 100, refresh: true});
    await (manager as any).forYou;
    expect(storage.set).not.toHaveBeenCalled();
    answer.resolve(forYouBatch([2, 3], 2));
    await fresh;
    await (manager as any).forYou;
    expect(keptIds(storage)).toEqual([[2, 3]]);
    expect(lastKept(storage).dismissed).toEqual([dismissed]);
  });

  test('an empty fresh feed leaves nothing of the old one kept', async() => {
    const {manager, storage} = setup({userId: ME, batches: [forYouBatch([1])]});
    Object.assign((manager as any).apiManager, {invokeApiSingleProcess: async({processResult}: any) => processResult(forYouBatch([], 2))});
    await manager.getForYou({limit: 100, refresh: true});
    await (manager as any).forYou;
    expect(keptIds(storage)).toEqual([]);
  });

  test('lets go of posts the feed dropped unseen, and tells when For you was last in front of the user', async() => {
    const {manager, storage} = setup({userId: ME, batches: [forYouBatch([1, 2, 3])]});
    expect(await manager.getForYouState()).toEqual({seenAt: undefined, kept: true});
    manager.dropForYouPosts([2, 3].map((id) => makeFullMid(CHANNEL_PEER, id)));
    await (manager as any).forYou;
    expect(keptIds(storage)).toEqual([[1]]);
    manager.markForYouSeen(5000);
    expect((await manager.getForYouState()).seenAt).toBe(5000);
  });

  test('asks for the feed\'s ads for a Premium user too', async() => {
    const {manager} = setup(undefined);
    const invokeApi = vi.fn(async() => ({_: 'messages.sponsoredMessagesEmpty'}));
    Object.assign((manager as any).apiManager, {invokeApi});
    Object.assign((manager as any).rootScope, {premium: true});
    Object.assign((manager as any).appMessagesManager, {saveSponsoredMessages: (result: any) => result});
    await manager.getSponsoredMessages(true);
    expect(invokeApi).toHaveBeenCalledWith('feed.getSponsoredMessages', {for_you: true});
  });
});

describe('For you shown again', () => {
  const feedOf = (manager: AppNewsManager, prepare?: (feed: NewsFeed) => void) => {
    const managers = {appNewsManager: {
      getSponsoredMessages: async() => ({_: 'messages.sponsoredMessagesEmpty'}),
      getForYou: (options: any) => manager.getForYou(options),
      getForYouSnapshot: () => manager.getForYouSnapshot(),
      getForYouState: () => manager.getForYouState()
    }} as any;
    const feed: NewsFeed = createRoot(() => createNewsFeed({managers, tab: 'forYou', query: '', prepare: prepare && (() => prepare(feed))}));
    return feed;
  };
  const cards = (feed: NewsFeed) => feed.posts().map((post) => [post.parts.map((part) => part.id), post.recommendation!.id, post.recommendation!.rank]);

  const restartOf = async(manager: AppNewsManager) => {
    manager.markForYouSeen(Date.now());
    const restored = feedOf(manager);
    await restored.loadMore();
    expect(restored.outdated()).toBe(false);
    return restored;
  };

  test('after a restart has the cards it had, its posts grouped as they were shown, a fresh feed\'s alone', async() => {
    const answers = [
      batch(1, item(channelMessage(1)), item(channelMessage(2))),
      batch(2, item(channelMessage(2), channelMessage(3)), item(channelMessage(1), channelMessage(3), channelMessage(4))),
      batch(3, item(channelMessage(5)), item(part(21)), item(channelMessage(1), channelMessage(6))),
      batch(4, item(part(22)), item(channelMessage(7)))
    ];
    const manager = answering(answers);
    const live = feedOf(manager);
    await live.loadMore();
    await live.loadMore();
    await live.refresh();
    await live.loadMore();
    expect(cards(live).map(([ids]) => ids)).toEqual([[5], [21, 22], [1, 6], [7]]);
    expect(cards(await restartOf(manager))).toEqual(cards(live));
  });

  test('after a restart shows a post a batch gives twice, in two edits, as the later word of it, as the feed did', async() => {
    const edited = {...channelMessage(1), message: 'post 1 edited', edit_date: 5};
    const manager = answering([batch(1, item(channelMessage(1)), item(edited, channelMessage(2)))]);
    const live = feedOf(manager);
    await live.loadMore();
    const texts = (feed: NewsFeed) => feed.posts().map((post) => post.parts.map((part) => part.message));
    expect(texts(live)).toEqual([['post 1 edited', 'post 2']]);
    expect(texts(await restartOf(manager))).toEqual(texts(live));
  });

  test('after a restart has an album whose shown part was deleted where the feed had it, whenever it was deleted', async() => {
    const deleted = new Set([21]);
    const between = answering([batch(1, item(part(21)), item(channelMessage(1))), batch(2, item(part(22)), item(channelMessage(2)))]);
    const live = feedOf(between);
    await live.loadMore();
    live.removeMessages(CHANNEL_PEER, deleted);
    (between as any).dropForYouMessages(CHANNEL_PEER, deleted);
    await live.loadMore();
    expect(cards(live).map(([ids]) => ids)).toEqual([[1], [22], [2]]);
    expect(cards(await restartOf(between))).toEqual(cards(live));

    // Deletion during preparation happens after grouping, so the surviving part keeps the album's original slot.
    const meanwhile = answering([batch(1, item(part(21)), item(channelMessage(1))), batch(2, item(part(22)), item(channelMessage(2)))]);
    let prepared = 0;
    const during = feedOf(meanwhile, (feed) => {
      if(++prepared !== 2) return;
      feed.removeMessages(CHANNEL_PEER, deleted);
      (meanwhile as any).dropForYouMessages(CHANNEL_PEER, deleted);
    });
    await during.loadMore();
    await during.loadMore();
    expect(cards(during).map(([ids]) => ids)).toEqual([[22], [1], [2]]);
    expect(cards(await restartOf(meanwhile))).toEqual(cards(during));
  });

  test('after a restart has a new part of an album whose last part a card held was deleted where the feed had it', async() => {
    const deleted = new Set([21]);
    const manager = answering([
      batch(1, item(channelMessage(1), part(21)), item(channelMessage(2))),
      batch(2, item(part(22), channelMessage(2)))
    ]);
    const live = feedOf(manager);
    await live.loadMore();
    live.removeMessages(CHANNEL_PEER, deleted);
    (manager as any).dropForYouMessages(CHANNEL_PEER, deleted);
    await live.loadMore();
    expect(cards(live).map(([ids]) => ids)).toEqual([[1], [2, 22]]);
    expect(cards(await restartOf(manager))).toEqual(cards(live));
  });

  test('after a restart has a post given with one deleted as its batch was prepared where the feed put it', async() => {
    const deleted = new Set([1]);
    const manager = answering([batch(1, item(channelMessage(1), channelMessage(2))), batch(2, item(channelMessage(1), channelMessage(3)))]);
    let prepared = 0;
    const live = feedOf(manager, (feed) => {
      if(++prepared !== 2) return;
      feed.removeMessages(CHANNEL_PEER, deleted);
      (manager as any).dropForYouMessages(CHANNEL_PEER, deleted);
    });
    await live.loadMore();
    await live.loadMore();
    expect(cards(live).map(([ids]) => ids)).toEqual([[2, 3]]);
    expect(cards(await restartOf(manager))).toEqual(cards(live));
  });

  test('keeps the posts of items each with an empty message apart, as the feed shows them', async() => {
    const {manager, storage} = setup({userId: ME, batches: []});
    const empty = (id: number) => ({_: 'messageEmpty', id});
    const given = batch(1, item(channelMessage(1), empty(5)), item(channelMessage(2), empty(6)));
    Object.assign((manager as any).apiManager, {invokeApiSingleProcess: async({processResult}: any) => processResult(given)});
    await manager.getForYou({limit: 40});
    await (manager as any).forYou;
    expect(lastKept(storage).batches[0].items.map((item: any) => item.messages.map((message: any) => message.id))).toEqual([[1, 5], [2, 6]]);
  });
});
