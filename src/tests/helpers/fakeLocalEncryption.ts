import {IDBFactory, IDBKeyRange} from 'fake-indexeddb';

export const fakeEncryptionKey = (id: number) => ({id}) as any as CryptoKey;

export const fakeCryptoMessagePort = {
  default: {
    invokeCryptoNew: async({method, args}: any) => {
      const {key, data, encryptedData} = args[0];
      const id: number = key?.id ?? 0;
      const bytes = new Uint8Array(method === 'aes-local-encrypt' ? data : encryptedData);
      return bytes.map((byte) => byte ^ id);
    }
  }
};

// * `Array.from` keeps the result in this realm, the one `instanceof Uint8Array` is checked against
const xor = (bytes: Uint8Array, key: CryptoKey) => new Uint8Array(Array.from(bytes, (byte) => byte ^ (key as any).id));
export const encryptForTest = (data: Record<string, any>, key: CryptoKey) => xor(new TextEncoder().encode(JSON.stringify(data)), key);
export const decryptForTest = (bytes: Uint8Array, key: CryptoKey) => JSON.parse(new TextDecoder().decode(xor(bytes, key)));

export function setUpFakeIndexedDB() {
  (globalThis as any).IDBKeyRange = IDBKeyRange;
  // * fake-indexeddb returns typed arrays from node's realm, which jsdom's own `Uint8Array` disowns
  (globalThis as any).Uint8Array = new TextEncoder().encode('').constructor;
}

export async function startDevice(plain: Record<string, any> = {}) {
  vi.resetModules();
  (globalThis as any).indexedDB = new IDBFactory();
  localStorage.clear();
  for(const name in plain) {
    localStorage.setItem(name, JSON.stringify(plain[name]));
  }

  const [
    {default: LocalStorageController, LocalStorage},
    {default: IDBStorage},
    {getCommonDatabaseState}
  ] = await Promise.all([
    import('@lib/localStorage'),
    import('@lib/files/idb'),
    import('@config/databases/state')
  ]);

  return {LocalStorageController, LocalStorage, encryptedStore: new IDBStorage(getCommonDatabaseState(), 'localStorage__encrypted')};
}

export async function startWithPasscode(plain: Record<string, any>, key: CryptoKey) {
  const device = await startDevice(plain);
  await markPasscodeOn(key);
  return device;
}

export async function markPasscodeOn(key: CryptoKey) {
  const [{default: DeferredIsUsingPasscode}, {default: EncryptionKeyStore}] = await Promise.all([
    import('@lib/passcode/deferredIsUsingPasscode'),
    import('@lib/passcode/keyStore')
  ]);

  DeferredIsUsingPasscode.resolveDeferred(true);
  EncryptionKeyStore.save(key);
}

export async function turnPasscodeOn(key: CryptoKey) {
  await markPasscodeOn(key);
  const {default: AppStorage} = await import('@lib/storage');
  await AppStorage.toggleEncryptedForAll(true);
}

export async function changePasscodeKey(key: CryptoKey) {
  const [{default: AppStorage}, {default: EncryptionKeyStore}] = await Promise.all([
    import('@lib/storage'),
    import('@lib/passcode/keyStore')
  ]);

  await AppStorage.loadEncryptedForAll();
  EncryptionKeyStore.save(key);
  await AppStorage.reEncryptEncrypted();
}
