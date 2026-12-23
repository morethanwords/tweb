import {beforeAll, expect, test, vi} from 'vitest';
import '@helpers/peerIdPolyfill';
import {indexedDB} from 'fake-indexeddb';

import IDBStorage from '@lib/files/idb';
import {encryptForTest, fakeEncryptionKey, setUpFakeIndexedDB} from '@/tests/helpers/fakeLocalEncryption';
import {createEncryptedTranscriptions, saveAsAnotherWorker} from '@/tests/helpers/encryptedTranscriptions';

vi.mock('@lib/crypto/cryptoMessagePort', async() => (await import('@/tests/helpers/fakeLocalEncryption')).fakeCryptoMessagePort);

const KEY = fakeEncryptionKey(0x3c);
const USER = 200 as PeerId;
const KEPT = 1000;
const PAGE = 50;

beforeAll(() => {
  (globalThis as any).indexedDB = indexedDB;
  setUpFakeIndexedDB();
});

const kept = (from = 1) => Object.fromEntries(Array.from({length: KEPT}, (_, i) => [
  `${USER}_${from + i}`,
  {text: `the transcription of the voice message number ${from + i}, a sentence or two long as most are`, language: 'en'}
]));

async function countValueReads(run: () => Promise<unknown>) {
  const get = IDBStorage.prototype.get;
  let reads = 0, bytes = 0;
  const spy = vi.spyOn(IDBStorage.prototype, 'get').mockImplementation(function(this: any, entryName: any, ...args: any[]) {
    const result = (get as any).call(this, entryName, ...args);
    if(this.storeName !== 'transcriptions__encrypted' || ![].concat(entryName).includes('data')) return result;
    ++reads;
    return Promise.resolve(result).then((value: any) => {
      const value_ = Array.isArray(entryName) ? value[entryName.indexOf('data')] : value;
      bytes += value_?.length ?? 0;
      return value;
    });
  });

  try {
    await run();
  } finally {
    spy.mockRestore();
  }

  return {reads, bytes};
}

test('a page of voice rows looks its transcriptions up without reading the whole store, while nothing changed', async() => {
  const {raw, store} = createEncryptedTranscriptions(1, KEY);
  await raw.save('data', encryptForTest(kept(), KEY));
  expect(await store.get(USER, 1)).toEqual(expect.objectContaining({language: 'en'}));

  const oneByOne = await countValueReads(async() => {
    for(let mid = 1; mid <= PAGE; ++mid) expect(await store.get(USER, mid)).toBeDefined();
  });
  const atOnce = await countValueReads(() => Promise.all(Array.from({length: PAGE}, (_, i) => store.get(USER, KEPT + 1 + i))));
  expect(oneByOne.reads).toBe(0);
  expect(atOnce.reads).toBe(0);
});

test('a change another worker made is read once for every lookup asked meanwhile, and served', async() => {
  const {raw, store} = createEncryptedTranscriptions(2, KEY);
  await raw.save('data', encryptForTest(kept(), KEY));
  await store.get(USER, 1);

  await saveAsAnotherWorker(raw, {...kept(), ...kept(KEPT + 1)}, KEY);
  let found: unknown[];
  const atOnce = await countValueReads(async() => {
    found = await Promise.all(Array.from({length: PAGE}, (_, i) => store.get(USER, KEPT + 1 + i)));
  });
  expect(found.every(Boolean)).toBe(true);
  expect(atOnce.reads).toBe(1);
  expect(atOnce.bytes).toBe((await raw.get<Uint8Array>('data')).length);
});

test('a lookup holds the store\'s lock shared, a write exclusive; one that lets waiting deletions go first, exclusive', async() => {
  const {default: LocalTranscriptions} = await import('@appManagers/utils/messages/localTranscriptions');
  const {makeLocalTranscriptionsStorage} = await import('@/tests/helpers/localTranscriptionsStorage');
  const modes: LockMode[] = [];
  Object.defineProperty(navigator, 'locks', {
    configurable: true,
    value: {request: (_name: string, options: LockOptions, task: () => Promise<unknown>) => (modes.push(options.mode), task())}
  });

  try {
    let settled = true;
    const store = new LocalTranscriptions(makeLocalTranscriptionsStorage(), {
      isChannel: () => false,
      getMessage: (): undefined => undefined,
      getUser: () => USER,
      settle: async() => settled,
      lockName: 'transcriptions'
    });

    await store.set(USER, 1, {text: 'hi'}, Date.now());
    expect(modes).toEqual(['exclusive']);
    modes.length = 0;
    expect(await Promise.all([store.get(USER, 1), store.get(USER, 2), store.get(USER, 1)])).toEqual([{text: 'hi'}, undefined, {text: 'hi'}]);
    expect(modes).toEqual(['shared']);

    settled = false;
    await store.deleteMessages(USER, [1]);
    settled = true;
    modes.length = 0;
    expect(await store.get(USER, 1)).toBeUndefined();
    expect(modes).toEqual(['exclusive']);
  } finally {
    delete (navigator as any).locks;
  }
});
