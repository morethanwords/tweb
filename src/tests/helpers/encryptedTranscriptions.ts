import {getDatabaseState} from '@config/databases/state';
import type {ActiveAccountNumber} from '@lib/accounts/types';
import IDBStorage from '@lib/files/idb';
import DeferredIsUsingPasscode from '@lib/passcode/deferredIsUsingPasscode';
import EncryptionKeyStore from '@lib/passcode/keyStore';
import AppStorage from '@lib/storage';
import LocalTranscriptions, {type LocalTranscriptionsRecords} from '@appManagers/utils/messages/localTranscriptions';
import {encryptForTest} from '@/tests/helpers/fakeLocalEncryption';

export function createEncryptedTranscriptions(slot: ActiveAccountNumber, key: CryptoKey) {
  DeferredIsUsingPasscode.resolveDeferred(true);
  EncryptionKeyStore.save(key);

  const db = getDatabaseState(slot);
  const raw = new IDBStorage(db, 'transcriptions__encrypted');
  const storage = new AppStorage<LocalTranscriptionsRecords, typeof db>(db, 'transcriptions');
  const store = new LocalTranscriptions(storage, {
    isChannel: () => false,
    getMessage: (): undefined => undefined,
    getUser: () => 1 as PeerId,
    settle: async() => true
  });

  return {db, raw, storage, store};
}

let otherRevision = 0;

export function saveAsAnotherWorker(raw: IDBStorage<any>, data: Record<string, any>, key: CryptoKey) {
  return raw.save(['data', 'revision'], [encryptForTest(data, key), `elsewhere-${++otherRevision}`]);
}
