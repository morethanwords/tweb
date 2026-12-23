import {describe, test, expect, vi} from 'vitest';
import '@helpers/peerIdPolyfill';
import LocalTranscriptions, {TRANSCRIPTIONS_CLEARED_KEY} from '@appManagers/utils/messages/localTranscriptions';
import {makeLocalTranscriptionsStorage} from '@/tests/helpers/localTranscriptionsStorage';
import {STORE_OWNER_KEY} from '@config/databases/state';

const CHANNEL = -1000 as PeerId;
const USER = 200 as PeerId;
const OTHER_USER = 300 as PeerId;

const ME = 1 as PeerId;
const NEXT = 2 as PeerId;

function makeStore(messages: Record<string, any> = {}, map = new Map<string, any>([[STORE_OWNER_KEY, ME]])) {
  const storage = makeLocalTranscriptionsStorage(map);
  const state = {me: ME, settled: true};
  let readFor = ME;
  const store = new LocalTranscriptions(storage, {
    isChannel: (peerId) => peerId === CHANNEL,
    getMessage: (peerId, mid) => messages[`${peerId}_${mid}`],
    getLegacyMessage: (mid) => messages[`legacy_${mid}`],
    getUser: () => state.me,
    settle: async(userId) => {
      const settled = state.settled && userId === state.me;
      if(settled && readFor !== userId) {
        storage.forgetCache();
        readFor = userId;
      }

      return settled;
    }
  });
  return {store, map, state, storage};
}

const text = (value: string) => ({text: value});

describe('local transcriptions on disk', () => {
  test('kept per chat and message, and read back', async() => {
    const {store} = makeStore();
    await store.set(USER, 5, {text: 'hi', language: 'en'}, Date.now());
    expect(await store.get(USER, 5)).toEqual({text: 'hi', language: 'en'});
    expect(await store.get(OTHER_USER, 5)).toBeUndefined();
  });

  test('a deleted channel message takes its transcription, and a late one is not written back', async() => {
    const {store} = makeStore();
    const startedAt = Date.now();
    await store.set(CHANNEL, 7, text('a'), startedAt);
    await store.deleteMessages(CHANNEL, [7]);
    expect(await store.get(CHANNEL, 7)).toBeUndefined();
    await store.set(CHANNEL, 7, text('late'), startedAt);
    expect(await store.get(CHANNEL, 7)).toBeUndefined();
  });

  test('a history\'s deletion asks for every read and every deletion at once: the storage takes them in one go', async() => {
    const {store, storage} = makeStore();
    for(let mid = 1; mid <= 5; ++mid) await store.set(CHANNEL, mid, text('t' + mid), Date.now());
    await store.set(USER, 3, text('u'), Date.now());

    let releaseAll: () => void;
    const released = new Promise<void>((resolve) => releaseAll = resolve);
    const deleteKey = storage.delete;
    const asked: string[] = [];
    storage.delete = async(key) => {
      asked.push(key as string);
      await released;
      return deleteKey(key);
    };

    const deleting = store.deletePeer(CHANNEL);
    await vi.waitFor(() => expect(asked.length).toBeGreaterThan(0));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(asked.sort()).toEqual([1, 2, 3, 4, 5].map((mid) => `${CHANNEL}_${mid}`).sort());
    releaseAll();
    await deleting;
    expect(await store.get(CHANNEL, 1)).toBeUndefined();
    expect(await store.get(USER, 3)).toEqual(text('u'));
  });

  test('a channel message\'s deletion goes by its keys: no scan of the store, nothing deleted that was not kept', async() => {
    const {store, map, storage} = makeStore();
    for(let mid = 1; mid <= 20; ++mid) await store.set(CHANNEL, mid, text('t' + mid), Date.now());
    await store.set(USER, 3, text('u'), Date.now());
    const getAllKeys = vi.spyOn(storage, 'getAllKeys');
    const deleteKey = vi.spyOn(storage, 'delete');

    await store.deleteMessages(CHANNEL, [4, 9, 99]);
    expect(getAllKeys).not.toHaveBeenCalled();
    expect(deleteKey).toHaveBeenCalledTimes(2);
    expect(await store.get(CHANNEL, 4)).toBeUndefined();
    expect(await store.get(CHANNEL, 9)).toBeUndefined();
    expect(await store.get(CHANNEL, 5)).toEqual(text('t5'));
    expect(await store.get(USER, 3)).toEqual(text('u'));
    expect(map.size).toBe(1 + 18 + 2 + 1);

    await store.deletePeer(CHANNEL);
    expect(getAllKeys).toHaveBeenCalled();
    expect(await store.get(CHANNEL, 5)).toBeUndefined();
    expect(await store.get(USER, 3)).toEqual(text('u'));
  });

  test('ids of private chats are the account\'s: a deletion by them takes any private chat\'s, never a channel\'s', async() => {
    const {store} = makeStore();
    await store.set(USER, 9, text('user'), Date.now());
    await store.set(CHANNEL, 9, text('channel'), Date.now());
    await store.deleteLegacyMids([9]);
    expect(await store.get(USER, 9)).toBeUndefined();
    expect(await store.get(CHANNEL, 9)).toEqual(text('channel'));
  });

  test('ids of private chats find their transcriptions by them: the work is the batch\'s, whatever the store keeps', async() => {
    const {store, map, storage} = makeStore();
    for(let i = 1; i <= 1000; ++i) await store.set((100 + i % 50) as PeerId, i * 10, text('t' + i), Date.now());
    const getAllKeys = vi.spyOn(storage, 'getAllKeys');
    const get = vi.spyOn(storage, 'get');
    await store.deleteLegacyMids([3, 5, 7, 9, 11]);
    expect(getAllKeys).not.toHaveBeenCalled();
    expect(get).toHaveBeenCalledTimes(1 + 5);
    get.mockClear();

    await store.deleteLegacyMids([20, 30, 33]);
    expect(getAllKeys).not.toHaveBeenCalled();
    expect(get).toHaveBeenCalledTimes(1 + 3 + 2);
    expect(map.has(`${100 + 2}_20`)).toBe(false);
    expect(map.has('index_20')).toBe(false);
    expect(map.has(`${100 + 3}_30`)).toBe(false);
    expect(await store.get((100 + 4) as PeerId, 40)).toEqual(text('t4'));
    expect(map.size).toBe(1 + 2 * 998 + 1);

    await store.deletePeer((100 + 4) as PeerId);
    expect(map.has('index_40')).toBe(false);
    expect(await store.get((100 + 5) as PeerId, 50)).toEqual(text('t5'));
  });

  test('a cleared history takes all of its chat\'s; one up to a message only those up to it', async() => {
    const {store} = makeStore();
    for(const mid of [1, 2, 3]) await store.set(CHANNEL, mid, text('' + mid), Date.now());
    await store.set(USER, 1, text('user'), Date.now());
    await store.deletePeer(CHANNEL, 2);
    expect(await store.get(CHANNEL, 1)).toBeUndefined();
    expect(await store.get(CHANNEL, 2)).toBeUndefined();
    expect(await store.get(CHANNEL, 3)).toEqual(text('3'));
    await store.deletePeer(CHANNEL);
    expect(await store.get(CHANNEL, 3)).toBeUndefined();
    expect(await store.get(USER, 1)).toEqual(text('user'));
  });

  test('a part of a history (a topic) goes, also for messages no longer loaded, by what was kept with them', async() => {
    const messages: Record<string, any> = {
      [`${CHANNEL}_1`]: {_: 'message', mid: 1, date: 1, reply_to: {_: 'messageReplyHeader', reply_to_top_id: 50, pFlags: {forum_topic: true}}},
      [`${CHANNEL}_2`]: {_: 'message', mid: 2, date: 1, reply_to: {_: 'messageReplyHeader', reply_to_top_id: 60, pFlags: {forum_topic: true}}}
    };
    const {store} = makeStore(messages);
    await store.set(CHANNEL, 1, text('topic 50'), Date.now());
    await store.set(CHANNEL, 2, text('topic 60'), Date.now());
    delete messages[`${CHANNEL}_1`];
    await store.deleteOf(CHANNEL, {topics: [50]});
    expect(await store.get(CHANNEL, 1)).toBeUndefined();
    expect(await store.get(CHANNEL, 2)).toEqual(text('topic 60'));
  });

  test('of a reply, only what its topic is told by is kept on the disk - never the quoted message', async() => {
    const replyTo = {
      _: 'messageReplyHeader',
      reply_to_msg_id: 40,
      reply_to_top_id: 50,
      reply_to_peer_id: {_: 'peerUser', user_id: 9},
      quote_text: 'a secret',
      quote_entities: [{_: 'messageEntityBold', offset: 0, length: 1}],
      reply_media: {_: 'messageMediaPhoto', pFlags: {}},
      reply_from: {_: 'messageFwdHeader', pFlags: {}, date: 1, from_name: 'Someone'},
      pFlags: {forum_topic: true, quote: true}
    };
    const messages: Record<string, any> = {
      [`${CHANNEL}_1`]: {_: 'message', mid: 1, date: 1, fromId: USER, reply_to: replyTo, message: 'not kept', media: {_: 'messageMediaDocument'}}
    };
    const {store, map} = makeStore(messages);
    await store.set(CHANNEL, 1, text('reply'), Date.now());
    expect(map.get(`${CHANNEL}_1`).message).toEqual({
      _: 'message',
      mid: 1,
      date: 1,
      fromId: USER,
      reply_to: {_: 'messageReplyHeader', reply_to_msg_id: 40, reply_to_top_id: 50, pFlags: {forum_topic: true}}
    });

    map.set(`${CHANNEL}_2`, {...text('old'), message: {_: 'message', mid: 2, date: 1, reply_to: replyTo}});
    delete messages[`${CHANNEL}_1`];
    await store.deleteOf(CHANNEL, {topics: [50]});
    expect(await store.get(CHANNEL, 1)).toBeUndefined();
    expect(await store.get(CHANNEL, 2)).toBeUndefined();
  });

  test('"Clear cache" takes them all; one started before it is not written, one started after is', async() => {
    const {store, map} = makeStore();
    const before = Date.now() - 1000;
    await store.set(USER, 1, text('one'), before);
    await store.clear();
    expect([...map.keys()].sort()).toEqual([TRANSCRIPTIONS_CLEARED_KEY, STORE_OWNER_KEY].sort());
    await store.set(USER, 2, text('late'), before);
    expect(await store.get(USER, 2)).toBeUndefined();
    await store.set(USER, 3, text('new'), Date.now() + 1);
    expect(await store.get(USER, 3)).toEqual(text('new'));
  });

  test('"Clear cache" in another worker: a transcription started before it is not written back', async() => {
    const map = new Map<string, any>([[STORE_OWNER_KEY, ME]]);
    const {store: transcribing} = makeStore({}, map);
    const {store: clearing} = makeStore({}, map);
    const before = Date.now() - 1000;
    await clearing.clear();
    await transcribing.set(USER, 1, text('late'), before);
    expect(map.has(`${USER}_1`)).toBe(false);
    await transcribing.set(USER, 2, text('new'), Date.now() + 1);
    expect(map.get(`${USER}_2`)).toMatchObject(text('new'));
  });

  test('"Clear cache" in another worker: what this worker read before is not served after it', async() => {
    const map = new Map<string, any>([[STORE_OWNER_KEY, ME]]);
    const {store: reading} = makeStore({}, map);
    const {store: clearing} = makeStore({}, map);
    await reading.set(USER, 1, text('cleared'), Date.now());
    expect(await reading.get(USER, 1)).toEqual(text('cleared'));
    await clearing.clear();
    expect(await reading.get(USER, 1)).toBeUndefined();
    await reading.set(USER, 2, text('new'), Date.now() + 1);
    expect(await reading.get(USER, 2)).toEqual(text('new'));
  });

  test('a message\'s transcription deleted by another worker is not served from what this worker read before', async() => {
    const map = new Map<string, any>([[STORE_OWNER_KEY, ME]]);
    const {store: reading} = makeStore({}, map);
    const {store: deleting} = makeStore({}, map);
    await reading.set(USER, 1, text('deleted'), Date.now());
    expect(await reading.get(USER, 1)).toEqual(text('deleted'));
    await deleting.deleteMessages(USER, [1]);
    expect(await reading.get(USER, 1)).toBeUndefined();
  });

  test('a channel cutoff another worker learned: a transcription of a message it took is not written back, until it is lowered', async() => {
    const map = new Map<string, any>([[STORE_OWNER_KEY, ME]]);
    const {store: transcribing} = makeStore({}, map);
    const {store: cutting} = makeStore({}, map);
    const startedAt = Date.now() - 1000;
    await cutting.set(CHANNEL, 7, text('kept'), startedAt);
    await cutting.cutOffChannel(CHANNEL, 10);
    expect(map.has(`${CHANNEL}_7`)).toBe(false);
    await transcribing.set(CHANNEL, 7, text('late'), startedAt);
    await transcribing.set(CHANNEL, 11, text('after it'), startedAt);
    expect(map.has(`${CHANNEL}_7`)).toBe(false);
    expect(await transcribing.get(CHANNEL, 11)).toEqual(text('after it'));
    await cutting.cutOffChannel(CHANNEL, 5);
    await transcribing.set(CHANNEL, 7, text('late'), startedAt);
    expect(map.has(`${CHANNEL}_7`)).toBe(false);
    await cutting.setAuthoritativeChannelCutoff(CHANNEL, 0);
    await transcribing.set(CHANNEL, 7, text('again'), startedAt);
    expect(await transcribing.get(CHANNEL, 7)).toEqual(text('again'));
  });

  test('an authoritative cutoff below what this worker held but above the one another worker lowered it to on the disk takes what was kept since', async() => {
    const map = new Map<string, any>([[STORE_OWNER_KEY, ME]]);
    const {store: here} = makeStore({}, map);
    const {store: elsewhere} = makeStore({}, map);
    const startedAt = Date.now();
    await here.cutOffChannel(CHANNEL, 100, true);
    await elsewhere.setAuthoritativeChannelCutoff(CHANNEL, 50);
    await elsewhere.set(CHANNEL, 60, text('kept elsewhere'), startedAt);
    await elsewhere.set(CHANNEL, 80, text('after it'), startedAt);
    expect(map.has(`${CHANNEL}_60`)).toBe(true);

    await here.setAuthoritativeChannelCutoff(CHANNEL, 75);
    expect(map.has(`${CHANNEL}_60`)).toBe(false);
    expect(map.get(`${CHANNEL}_80`)).toMatchObject(text('after it'));
    await elsewhere.set(CHANNEL, 70, text('late'), startedAt);
    expect(map.has(`${CHANNEL}_70`)).toBe(false);
  });

  test('a message deleted by another worker while this one transcribes it: the late transcription is not written', async() => {
    const map = new Map<string, any>([[STORE_OWNER_KEY, ME]]);
    const {store: transcribing} = makeStore({}, map);
    const {store: deleting} = makeStore({}, map);
    const startedAt = Date.now() - 1000;
    await deleting.deleteMessages(CHANNEL, [7]);
    await deleting.deleteLegacyMids([8]);
    await deleting.deletePeer(OTHER_USER);
    await deleting.deletePeer(-2000 as PeerId, 5);
    await transcribing.set(CHANNEL, 7, text('late'), startedAt);
    await transcribing.set(USER, 8, text('late'), startedAt);
    await transcribing.set(OTHER_USER, 1, text('late'), startedAt);
    await transcribing.set(-2000 as PeerId, 5, text('late'), startedAt);
    expect([...map.keys()].filter((key) => /^-?\d+_\d+$/.test(key))).toEqual([]);
    await transcribing.set(CHANNEL, 8, text('kept'), startedAt);
    await transcribing.set(-2000 as PeerId, 6, text('kept'), startedAt);
    await transcribing.set(OTHER_USER, 2, text('new'), Date.now() + 1);
    expect(await transcribing.get(CHANNEL, 8)).toEqual(text('kept'));
    expect(await transcribing.get(-2000 as PeerId, 6)).toEqual(text('kept'));
    expect(await transcribing.get(OTHER_USER, 2)).toEqual(text('new'));
  });

  test('a part of a history deleted by another worker while this one transcribes in it: the late transcription is not written', async() => {
    const map = new Map<string, any>([[STORE_OWNER_KEY, ME]]);
    const inTopic = (mid: number, topic: number, date = 100) => ({_: 'message', mid, date, fromId: USER, reply_to: {_: 'messageReplyHeader', reply_to_top_id: topic, pFlags: {forum_topic: true}}});
    const messages: Record<string, any> = {
      [`${CHANNEL}_1`]: inTopic(1, 50),
      [`${CHANNEL}_2`]: inTopic(2, 60),
      [`${CHANNEL}_3`]: inTopic(3, 60, 500),
      [`${CHANNEL}_4`]: inTopic(4, 70)
    };
    const {store: transcribing} = makeStore(messages, map);
    const {store: deleting} = makeStore({}, map);
    const startedAt = Date.now() - 1000;
    await deleting.deleteOf(CHANNEL, {topics: [50]});
    await deleting.deleteOf(CHANNEL, {minDate: 400, maxDate: 600});
    await deleting.deleteOf(CHANNEL, {fromId: OTHER_USER});
    for(const mid of [1, 2, 3, 4]) await transcribing.set(CHANNEL, mid, text('late ' + mid), startedAt);
    expect(map.has(`${CHANNEL}_1`)).toBe(false);
    expect(map.has(`${CHANNEL}_3`)).toBe(false);
    expect(await transcribing.get(CHANNEL, 2)).toEqual(text('late 2'));
    expect(await transcribing.get(CHANNEL, 4)).toEqual(text('late 4'));
    await transcribing.set(CHANNEL, 1, text('new'), Date.now() + 1);
    expect(await transcribing.get(CHANNEL, 1)).toEqual(text('new'));
  });

  test('a part of a history deleted by another worker, the message no longer loaded here: the scope kept at the start tells it', async() => {
    const map = new Map<string, any>([[STORE_OWNER_KEY, ME]]);
    const reply_to = {_: 'messageReplyHeader', reply_to_top_id: 50, pFlags: {forum_topic: true}};
    const scope = {_: 'message', mid: 1, date: 100, fromId: USER, reply_to} as any;
    const {store: transcribing} = makeStore({}, map);
    const {store: deleting} = makeStore({}, map);
    const startedAt = Date.now() - 1000;
    await deleting.deleteOf(CHANNEL, {topics: [50]});
    await transcribing.set(CHANNEL, 1, text('late'), startedAt, scope);
    expect(map.has(`${CHANNEL}_1`)).toBe(false);
    await transcribing.set(CHANNEL, 2, text('other'), startedAt, {...scope, mid: 2, reply_to: {...reply_to, reply_to_top_id: 60}});
    expect(await transcribing.get(CHANNEL, 2)).toEqual(text('other'));
  });

  test('the parts of histories kept on the disk are bounded, and expire', async() => {
    const {store, map} = makeStore();
    for(let topic = 1; topic <= 120; ++topic) await store.deleteOf(CHANNEL, {topics: [topic]});
    const scopes = map.get('deleted').scopes;
    expect(scopes).toHaveLength(100);
    expect(scopes[99][1]).toEqual({topics: [120]});
    vi.useFakeTimers({now: Date.now() + 24 * 60 * 60e3 + 1, toFake: ['Date']});
    try {
      await store.deleteOf(CHANNEL, {topics: [500]});
      expect(map.get('deleted').scopes).toEqual([[CHANNEL, {topics: [500]}, expect.any(Number)]]);
    } finally {
      vi.useRealTimers();
    }
  });

  test('"Clear cache" in another worker that marks the store while the write is on its way: the write is taken back', async() => {
    const map = new Map<string, any>([[STORE_OWNER_KEY, ME]]);
    const {store} = makeStore({}, map);
    const startedAt = Date.now() - 1000;
    const set = map.set.bind(map);
    map.set = (key: string, value: any) => {
      set(key, value);
      if(key === `${USER}_1`) set(TRANSCRIPTIONS_CLEARED_KEY, Date.now());
      return map;
    };
    await store.set(USER, 1, text('late'), startedAt);
    expect(map.has(`${USER}_1`)).toBe(false);
  });
  test('with no deletions on the disk and no owner known for the slot yet, a transcription is written, and so is a deletion', async() => {
    const {store, state, map} = makeStore({}, new Map());
    state.me = undefined;
    await store.set(USER, 5, text('hi'), Date.now());
    expect(await store.get(USER, 5)).toEqual(text('hi'));
    await store.deleteMessages(USER, [5]);
    expect(await store.get(USER, 5)).toBeUndefined();
    expect(map.get('deleted')).toEqual({user: undefined, at: {[`${USER}_5`]: expect.any(Number)}});
  });
});

describe('local transcriptions of the slot\'s user', () => {
  test('nothing is read or written while the store is not the user\'s', async() => {
    const {store, map, state} = makeStore();
    await store.set(USER, 1, text('kept'), Date.now());
    state.settled = false;
    expect(await store.get(USER, 1)).toBeUndefined();
    await store.set(USER, 2, text('dropped'), Date.now());
    expect(map.has(`${USER}_2`)).toBe(false);

    state.settled = true;
    expect(await store.get(USER, 1)).toEqual(text('kept'));
    expect(await store.get(USER, 2)).toBeUndefined();
  });

  test('a deletion the disk refused after it was handed over is done again: the transcription does not stay for a worker that starts', async() => {
    const {store, map, storage} = makeStore();
    await store.set(CHANNEL, 7, text('a'), Date.now());
    const del = storage.delete;
    let refused = false;
    storage.delete = async(key) => {
      if(refused) return del(key);
      refused = true;
    };
    storage.whenSaved = async() => {
      if(refused && map.has(`${CHANNEL}_7`)) throw new Error('the disk refused it');
    };
    await store.deleteMessages(CHANNEL, [7]);
    expect(map.has(`${CHANNEL}_7`)).toBe(true);

    await store.get(USER, 1);
    expect(map.has(`${CHANNEL}_7`)).toBe(false);
  });

  test('a deletion asked while it is not goes the next time it is, before anything is read', async() => {
    const {store, map, state} = makeStore();
    await store.set(USER, 1, text('one'), Date.now());
    state.settled = false;
    await store.deletePeer(USER);
    expect(map.has(`${USER}_1`)).toBe(true);
    state.settled = true;
    await store.get(OTHER_USER, 1);
    expect(map.has(`${USER}_1`)).toBe(false);
  });

  test('another user in the slot through the same managers: what was asked for the one before is never done for them, nor read', async() => {
    const {store, map, state} = makeStore();
    await store.set(USER, 1, text('mine'), Date.now());
    state.settled = false;
    await store.deletePeer(USER);
    state.me = NEXT;
    map.clear();
    map.set(STORE_OWNER_KEY, NEXT);
    map.set(`${USER}_1`, text('theirs'));
    state.settled = true;
    expect(await store.get(USER, 1)).toEqual(text('theirs'));
    expect(map.has(`${USER}_1`)).toBe(true);
    state.me = ME;
    const late = store.set(USER, 3, text('late'), Date.now());
    state.me = NEXT;
    await late;
    expect(map.has(`${USER}_3`)).toBe(false);
  });

  test('what was deleted for the one before never stops the next one\'s transcription of the same id', async() => {
    const {store, map, state} = makeStore();
    const startedAt = Date.now() - 1000;
    await store.deleteLegacyMids([9]);
    await store.deleteMessages(USER, [10]);
    state.me = NEXT;
    map.set(STORE_OWNER_KEY, NEXT);
    await store.set(USER, 9, text('theirs'), startedAt);
    await store.set(USER, 10, text('theirs too'), startedAt);
    expect(await store.get(USER, 9)).toEqual(text('theirs'));
    expect(await store.get(USER, 10)).toEqual(text('theirs too'));
    state.me = ME;
    map.set(STORE_OWNER_KEY, ME);
    await store.set(USER, 9, text('mine'), startedAt);
    expect(map.get(`${USER}_9`)).toMatchObject(text('theirs'));
  });

  test('whose it is is never taken for a transcription', async() => {
    const {store, map} = makeStore();
    await store.deleteLegacyMids([1]);
    await store.deletePeer(USER);
    expect(map.get(STORE_OWNER_KEY)).toBe(ME);
  });

  test('a deleted history takes what another worker of the site wrote since this one read the keys', async() => {
    const {store: one, map} = makeStore();
    const {store: two} = makeStore({}, map);
    await one.deletePeer(OTHER_USER);
    await two.set(USER, 7, text('written by the other worker'), Date.now());
    await one.deletePeer(USER);
    expect(map.has(`${USER}_7`)).toBe(false);
  });

  test('a part of a history deleted here takes what another worker wrote after this one kept a miss for it', async() => {
    const reply = {_: 'messageReplyHeader', reply_to_top_id: 50, pFlags: {forum_topic: true}};
    const {store: one, map, storage} = makeStore();
    const {store: two} = makeStore({[`${CHANNEL}_1`]: {_: 'message', mid: 1, date: 1, reply_to: reply}}, map);
    expect(await storage.get(`${CHANNEL}_1` as any)).toBeUndefined();
    await two.set(CHANNEL, 1, text('topic 50'), Date.now());
    await one.deleteOf(CHANNEL, {topics: [50]});
    expect(map.has(`${CHANNEL}_1`)).toBe(false);
  });

  test('"Clear cache" keeps the deletions and the channels\' cutoffs: a worker still showing what they took writes nothing after it', async() => {
    const map = new Map<string, any>([[STORE_OWNER_KEY, ME]]);
    const {store: transcribing} = makeStore({}, map);
    const {store: clearing} = makeStore({}, map);
    await clearing.cutOffChannel(CHANNEL, 10);
    await clearing.deleteMessages(USER, [3]);
    await clearing.clear();
    const startedAt = Date.now() + 1;
    await transcribing.set(CHANNEL, 7, text('cut off'), startedAt);
    await transcribing.set(USER, 3, text('deleted'), startedAt);
    expect(map.has(`${CHANNEL}_7`)).toBe(false);
    expect(map.has(`${USER}_3`)).toBe(false);
    await transcribing.set(CHANNEL, 11, text('kept'), startedAt);
    expect(map.get(`${CHANNEL}_11`)).toMatchObject(text('kept'));
  });

  test('a deletion of messages that cannot have a transcription writes nothing to the store; one of messages not known here does', async() => {
    const photo = {_: 'message', media: {_: 'messageMediaPhoto'}};
    const {store, storage} = makeStore({
      [`${CHANNEL}_7`]: photo,
      [`${CHANNEL}_8`]: {_: 'messageService'},
      legacy_9: photo
    });
    const set = vi.spyOn(storage, 'set');
    await store.deleteMessages(CHANNEL, [7, 8]);
    await store.deleteLegacyMids([9]);
    expect(set).not.toHaveBeenCalled();
    await store.set(CHANNEL, 7, text('late'), Date.now() - 1000);
    expect(set).not.toHaveBeenCalled();

    await store.deleteMessages(CHANNEL, [10]);
    expect(set).toHaveBeenCalledTimes(1);
  });
});

describe('local transcriptions: what is kept goes with its message', () => {
  const voice = {_: 'message', media: {_: 'messageMediaDocument', document: {_: 'document', id: 1}}};
  const plain = {_: 'message', message: 'edited'};

  test('a message whose audio an edit took after it was transcribed takes its transcription when deleted, by either id', async() => {
    const messages: Record<string, any> = {[`${CHANNEL}_7`]: voice, legacy_9: voice, [`${USER}_9`]: voice};
    const {store, map} = makeStore(messages);
    await store.set(CHANNEL, 7, text('channel'), Date.now());
    await store.set(USER, 9, text('private'), Date.now());
    messages[`${CHANNEL}_7`] = messages.legacy_9 = messages[`${USER}_9`] = plain;

    await store.deleteMessages(CHANNEL, [7]);
    await store.deleteLegacyMids([9]);
    expect(map.has(`${CHANNEL}_7`)).toBe(false);
    expect(map.has(`${USER}_9`)).toBe(false);
    expect(map.has('index_9')).toBe(false);
    expect(Object.keys(map.get('deleted').at).sort()).toEqual([`${CHANNEL}_7`, 'legacy_9'].sort());
  });

  test('a history deleted up to a message by another worker: a transcription of a message in it is not written, whenever it started', async() => {
    const map = new Map<string, any>([[STORE_OWNER_KEY, ME]]);
    const {store: transcribing} = makeStore({}, map);
    const {store: deleting} = makeStore({}, map);
    await deleting.deletePeer(CHANNEL, 5);
    const startedAt = Date.now() + 1;
    await transcribing.set(CHANNEL, 4, text('late'), startedAt);
    expect(map.has(`${CHANNEL}_4`)).toBe(false);
    await transcribing.set(CHANNEL, 6, text('kept'), startedAt);
    expect(map.get(`${CHANNEL}_6`)).toMatchObject(text('kept'));
  });

  test('an edited message with no audio here is marked deleted for another worker that may still transcribe the audio the edit took', async() => {
    const map = new Map<string, any>([[STORE_OWNER_KEY, ME]]);
    const edited = {...plain, edit_date: 1};
    const {store: deleting} = makeStore({[`${CHANNEL}_7`]: edited, legacy_9: edited}, map);
    const {store: transcribing} = makeStore({}, map);
    const startedAt = Date.now() - 1000;
    await deleting.deleteMessages(CHANNEL, [7]);
    await deleting.deleteLegacyMids([9]);
    await transcribing.set(CHANNEL, 7, text('late'), startedAt);
    await transcribing.set(USER, 9, text('late'), startedAt);
    expect(map.has(`${CHANNEL}_7`)).toBe(false);
    expect(map.has(`${USER}_9`)).toBe(false);
  });

  test('a deletion the disk keeps refusing: a lookup serves nothing of the store while it stays to be done', async() => {
    const {store, map, storage} = makeStore();
    await store.set(USER, 1, text('a'), Date.now());
    await store.set(CHANNEL, 2, text('b'), Date.now());
    let refusing = true;
    const del = storage.delete;
    storage.delete = async(key) => {
      if(!refusing) return del(key);
    };
    storage.whenSaved = async(committed) => {
      if(committed && refusing) throw new Error('the disk refused it');
    };
    await store.deletePeer(USER);
    expect(map.has(`${USER}_1`)).toBe(true);
    expect(await store.get(USER, 1)).toBeUndefined();
    expect(await store.get(CHANNEL, 2)).toBeUndefined();
    expect(map.has(`${USER}_1`)).toBe(true);

    refusing = false;
    expect(await store.get(CHANNEL, 2)).toEqual(text('b'));
    expect(map.has(`${USER}_1`)).toBe(false);
  });

  test('"Clear cache" the disk refuses says so, and stays to be done: it answers true once it is on the disk', async() => {
    const {store, map, storage} = makeStore();
    await store.set(USER, 1, text('a'), Date.now());
    const clearAllBut = storage.clearAllBut;
    storage.clearAllBut = () => Promise.reject(new Error('the disk refused it'));

    expect(await store.clear()).toBe(false);
    expect(map.has(`${USER}_1`)).toBe(true);

    storage.clearAllBut = clearAllBut;
    expect(await store.get(USER, 1)).toBeUndefined();
    expect(map.has(`${USER}_1`)).toBe(false);
    expect(await store.clear()).toBe(true);
  });

  test('a history\'s deletion whose keys could not be read is done again: nothing stays on the disk', async() => {
    const {store, map, storage} = makeStore();
    await store.set(CHANNEL, 1, text('a'), Date.now());
    const getAllKeys = storage.getAllKeys;
    let refused = 0;
    storage.getAllKeys = (...args) => refused++ ? getAllKeys(...args) : Promise.reject(new Error('refused'));

    await store.deletePeer(CHANNEL);
    expect(refused).toBe(1);
    expect(map.has(`${CHANNEL}_1`)).toBe(true);
    expect(await store.get(CHANNEL, 2)).toBeUndefined();
    expect(map.has(`${CHANNEL}_1`)).toBe(false);
  });

  test('a lookup asked after a deletion is read after it, even while an earlier lookup still waits for its turn', async() => {
    const {store, storage} = makeStore();
    await store.set(CHANNEL, 1, text('a'), Date.now());

    const set = storage.set;
    let release: () => void;
    const held = new Promise<void>((resolve) => release = resolve);
    storage.set = async(obj) => {
      await held;
      return set(obj);
    };
    const writing = store.set(CHANNEL, 2, text('b'), Date.now());
    const before = store.get(CHANNEL, 1);
    const deleting = store.deletePeer(CHANNEL);
    const after = store.get(CHANNEL, 1);
    release();
    await Promise.all([writing, deleting]);

    expect(await before).toEqual(text('a'));
    expect(await after).toBeUndefined();
  });

  test('a transcription whose deletion another worker marked on the disk but could not delete is not served, and goes', async() => {
    const map = new Map<string, any>([[STORE_OWNER_KEY, ME]]);
    const {store: reading} = makeStore({}, map);
    const startedAt = Date.now() - 1000;
    await reading.set(CHANNEL, 7, text('deleted'), startedAt);
    await reading.set(USER, 8, text('history cleared'), startedAt);
    await reading.set(CHANNEL, 9, text('cut off'), startedAt);
    await reading.set(USER, 10, text('after the clear'), startedAt + 500);
    map.set('deleted', {user: ME, at: {[`${CHANNEL}_7`]: startedAt + 100, [`peer_${USER}`]: startedAt + 100}});
    map.set('cutoffs', {user: ME, at: {[CHANNEL]: 9}});

    expect(await Promise.all([7, 9].map((mid) => reading.get(CHANNEL, mid)))).toEqual([undefined, undefined]);
    expect(await reading.get(USER, 8)).toBeUndefined();
    expect(await reading.get(USER, 10)).toEqual(text('after the clear'));
    await new Promise((resolve) => setTimeout(resolve, 0));
    await reading.get(USER, 10);
    expect([`${CHANNEL}_7`, `${USER}_8`, `${CHANNEL}_9`, 'index_8'].filter((key) => map.has(key))).toEqual([]);
    expect(map.has(`${USER}_10`)).toBe(true);
  });

  test('"Clear cache" where whether the store changed elsewhere cannot be told stays to be done: nothing stale put back', async() => {
    const {store, map, storage} = makeStore();
    await store.set(USER, 1, text('a'), Date.now());
    let unknown = true;
    storage.reloadIfChangedElsewhere = async(forWrite) => {
      if(forWrite && unknown) throw new Error('the revision cannot be read');
      return false;
    };
    const clearAllBut = vi.spyOn(storage, 'clearAllBut');

    expect(await store.clear()).toBe(false);
    expect(clearAllBut).not.toHaveBeenCalled();
    expect(map.has(`${USER}_1`)).toBe(true);

    unknown = false;
    expect(await store.clear()).toBe(true);
    expect(map.has(`${USER}_1`)).toBe(false);
  });
});
