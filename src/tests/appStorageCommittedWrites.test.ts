import {afterEach, beforeAll, expect, test, vi} from 'vitest';
import '@helpers/peerIdPolyfill';
import {indexedDB} from 'fake-indexeddb';

import IDBStorage from '@lib/files/idb';
import DeferredIsUsingPasscode from '@lib/passcode/deferredIsUsingPasscode';
import AppStorage from '@lib/storage';
import {getDatabaseState} from '@config/databases/state';
import LocalTranscriptions, {TRANSCRIPTIONS_DELETED_KEY, type LocalTranscriptionsRecords} from '@appManagers/utils/messages/localTranscriptions';
import {setUpFakeIndexedDB} from '@/tests/helpers/fakeLocalEncryption';

vi.mock('@lib/crypto/cryptoMessagePort', async() => (await import('@/tests/helpers/fakeLocalEncryption')).fakeCryptoMessagePort);

const USER = 400 as PeerId;

beforeAll(() => {
  (globalThis as any).indexedDB = indexedDB;
  setUpFakeIndexedDB();
  DeferredIsUsingPasscode.resolveDeferred(false);
});

afterEach(() => {
  vi.restoreAllMocks();
});

function refuseNextSave(key: string) {
  const save = IDBStorage.prototype.save;
  let refused: (error: Error) => void;
  const refusal = new Promise<Error>((resolve) => refused = resolve);
  vi.spyOn(IDBStorage.prototype, 'save').mockImplementation(function(this: IDBStorage<any>, ...args: any[]) {
    const keys = [].concat(args[0]);
    if(keys.includes(key)) {
      vi.mocked(IDBStorage.prototype.save).mockRestore();
      const error = new Error('the disk refused it');
      refused(error);
      return Promise.reject(error);
    }

    return (save as any).apply(this, args);
  } as any);
  return refusal;
}

test('a write that failed before `whenSaved(true)` was asked is told to it, once', async() => {
  const db = getDatabaseState(3);
  const storage = new AppStorage<LocalTranscriptionsRecords, typeof db>(db, 'transcriptions');
  const refusal = refuseNextSave(TRANSCRIPTIONS_DELETED_KEY);

  await storage.set({[TRANSCRIPTIONS_DELETED_KEY]: {user: USER, at: {mark: Date.now()}}});
  await refusal;
  await Promise.resolve();

  await expect(storage.whenSaved(true)).rejects.toThrow('the disk refused it');
  await expect(storage.whenSaved(true)).resolves.toBeUndefined();
});

test('a deletion whose mark the disk refused while it scanned the store is done again: the mark gets on the disk', async() => {
  const db = getDatabaseState(4);
  const storage = new AppStorage<LocalTranscriptionsRecords, typeof db>(db, 'transcriptions');
  const store = new LocalTranscriptions(storage, {
    isChannel: () => false,
    getMessage: (): undefined => undefined,
    getUser: () => 1 as PeerId,
    settle: async() => true
  });
  const raw = new IDBStorage(db, 'transcriptions');

  await store.set(USER, 1, {text: 'a'}, Date.now());
  await vi.waitFor(async() => expect(await raw.get(`${USER}_1`)).toBeDefined());

  const refusal = refuseNextSave(TRANSCRIPTIONS_DELETED_KEY);
  await store.deletePeer(USER);
  await refusal;
  expect(await raw.get(TRANSCRIPTIONS_DELETED_KEY)).toBeUndefined();

  expect(await store.get(USER, 1)).toBeUndefined();
  await storage.whenSaved();
  expect((await raw.get(TRANSCRIPTIONS_DELETED_KEY) as any)?.at).toHaveProperty(`peer_${USER}`);
  expect(await raw.get(`${USER}_1`)).toBeUndefined();
});
