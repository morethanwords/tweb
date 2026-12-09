/*
 * The MTProto worker makes a slot's managers only as something asks for them: a slot nobody is signed in to may never
 * get them. What the slot keeps on the disk from before (sticker sets, what its bots kept) is encrypted all the same as
 * the passcode goes on, and read with the new key once it changes: the passcode's change goes through every store the
 * worker has registered, and a slot's are registered without its managers.
 *
 * Everything here is fake: the keys xor the payload, the stored values are made-up strings.
 */
import {indexedDB} from 'fake-indexeddb';
import {decryptForTest, changePasscodeKey, fakeEncryptionKey, setUpFakeIndexedDB, turnPasscodeOn} from '@/tests/helpers/fakeLocalEncryption';

const KEY_A = fakeEncryptionKey(0x2b);
const KEY_B = fakeEncryptionKey(0x5d);

const made: number[] = [];

vi.mock('@lib/crypto/cryptoMessagePort', async() => (await import('@/tests/helpers/fakeLocalEncryption')).fakeCryptoMessagePort);

vi.mock('@appManagers/createManagers', () => ({
  constructManagers: (_storages: unknown, _stateManager: unknown, accountNumber: number) => {
    made.push(accountNumber);
    return {};
  },
  startManagers: async(managers: unknown) => managers
}));

vi.mock('@lib/mainWorker/mainMessagePort', () => ({
  default: {getInstance: () => ({invokeVoid: () => {}, addEventListener: () => {}})}
}));

const EMPTY_SLOT = 3;
// * what the slot kept in the clear before its user signed out elsewhere (Web A)
const KEPT = {
  stickerSets: ['set:1', 'old sticker set'],
  webapp: ['bot:device:token', 'old mini app value'],
  widgets: ['widget:1', 'old widget value']
} as const;

beforeAll(() => {
  (globalThis as any).indexedDB = indexedDB;
  setUpFakeIndexedDB();
});

test('an empty slot\'s stores are encrypted as the passcode goes on and re-keyed as it changes, its managers never made', async() => {
  const [
    {getDatabaseState},
    {default: IDBStorage},
    {default: DeferredIsUsingPasscode},
    {default: EncryptionKeyStore}
  ] = await Promise.all([
    import('@config/databases/state'),
    import('@lib/files/idb'),
    import('@lib/passcode/deferredIsUsingPasscode'),
    import('@lib/passcode/keyStore')
  ]);

  DeferredIsUsingPasscode.resolveDeferred(false);
  EncryptionKeyStore.save(undefined);

  const db = getDatabaseState(EMPTY_SLOT);
  for(const storeName in KEPT) {
    const [key, value] = KEPT[storeName as keyof typeof KEPT];
    await new IDBStorage(db, storeName as keyof typeof KEPT).save(key, value);
  }

  const {default: appManagersManager} = await import('@appManagers/appManagersManager');
  // * the tab's state: nobody is signed in to the slot
  appManagersManager.setAccountState(EMPTY_SLOT, undefined, {storages: new Map(), callback: async() => {}});

  // * the passcode goes on, as the worker's toggleUsingPasscode turns it on
  await turnPasscodeOn(KEY_A);

  const encryptedOf = async(storeName: keyof typeof KEPT) => {
    const entries = await new IDBStorage(db, `${storeName}__encrypted`).getAllEntries();
    return entries[0]?.[1] as Uint8Array;
  };

  for(const storeName in KEPT) {
    const name = storeName as keyof typeof KEPT;
    const [key, value] = KEPT[name];
    expect(await new IDBStorage(db, name).getAllEntries(), `${name} is left in the clear`).toEqual([]);
    expect(decryptForTest(await encryptedOf(name), KEY_A), `${name} is encrypted with the passcode's key`).toEqual({[key]: value});
  }

  // * the passcode changes: what was encrypted with the old key is read with it and written with the new one
  await changePasscodeKey(KEY_B);
  for(const storeName in KEPT) {
    const name = storeName as keyof typeof KEPT;
    const [key, value] = KEPT[name];
    expect(decryptForTest(await encryptedOf(name), KEY_B), `${name} is re-keyed`).toEqual({[key]: value});
  }

  expect(made, 'no managers made for it').toEqual([]);
});
