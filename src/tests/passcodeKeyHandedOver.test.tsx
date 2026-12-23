import {IDBFactory} from 'fake-indexeddb';
import {encryptForTest, fakeEncryptionKey, setUpFakeIndexedDB} from '@/tests/helpers/fakeLocalEncryption';

const tab = vi.hoisted(() => ({
  asked: [] as string[],
  saved: [] as CryptoKey[]
}));

vi.mock('@lib/crypto/cryptoMessagePort', async() => (await import('@/tests/helpers/fakeLocalEncryption')).fakeCryptoMessagePort);
vi.mock('@lib/apiManagerProxy', () => ({
  default: {
    invoke: async(method: string) => {
      tab.asked.push(method);
      return method === 'isLocked';
    }
  }
}));
vi.mock('@lib/passcode/keyStore', async() => {
  const {fakeEncryptionKey} = await import('@/tests/helpers/fakeLocalEncryption');
  return {
    default: {save: (key: CryptoKey) => tab.saved.push(key), get: async(): Promise<CryptoKey> => undefined},
    importEncryptionKey: async(bytes: Uint8Array) => fakeEncryptionKey(bytes[0])
  };
});
vi.mock('@helpers/appWindow', () => ({getOverlayRoot: () => document.createElement('div')}));
vi.mock('@components/appNavigationController', () => ({default: {overrideHash: () => {}}}));
vi.mock('@lib/solidjs/lockScreenHotReloadGuardProvider', () => ({default: (props: any) => props.children}));
vi.mock('@helpers/schedulers', () => ({doubleRaf: async(): Promise<void> => {}}));
vi.mock('@components/passcodeLock/passcodeLockScreen', () => ({default: (): any => null}));

const OLD_KEY = 7;
const NEW_KEY = 9;
const handOver = (keyId: number) => btoa(String.fromCharCode(...new Uint8Array(32).fill(keyId)));

async function start(handedOver: number, keptUnder?: number) {
  vi.resetModules();
  setUpFakeIndexedDB();
  (globalThis as any).indexedDB = new IDBFactory();
  tab.asked = [];
  tab.saved = [];

  const [{default: IDBStorage}, {getCommonDatabaseState}] = await Promise.all([
    import('@lib/files/idb'),
    import('@config/databases/state')
  ]);
  if(keptUnder) {
    const kept = encryptForTest({account1: {userId: '1', dc2_auth_key: 'ab'.repeat(256)}}, fakeEncryptionKey(keptUnder));
    await new IDBStorage(getCommonDatabaseState(), 'localStorage__encrypted').save('data', kept);
  }

  (await import('@lib/passcode/keyHandoff')).writeEncryptionKeyHandoff(handOver(handedOver));
  vi.resetModules();
  const {default: PasscodeLockScreenController} = await import('@components/passcodeLock/passcodeLockScreenController');

  let askedForPasscode = false;
  await Promise.race([
    PasscodeLockScreenController.waitForUnlock(async() => {
      askedForPasscode = true;
    }),
    vi.waitFor(() => expect(askedForPasscode).toBe(true))
  ]);

  return {askedForPasscode, saved: tab.saved.map((key: any) => key.id), toldWorker: tab.asked.includes('saveEncryptionKey')};
}

afterEach(() => {
  window.sessionStorage.clear();
});

describe('a start handed the passcode\'s key', () => {
  test('takes it when it opens what is kept', async() => {
    expect(await start(NEW_KEY, NEW_KEY)).toEqual({askedForPasscode: false, saved: [NEW_KEY], toldWorker: true});
  });

  test('takes it when nothing is kept yet', async() => {
    expect(await start(NEW_KEY)).toEqual({askedForPasscode: false, saved: [NEW_KEY], toldWorker: true});
  });

  test('asks for the passcode when another tab has changed it since the key was handed over', async() => {
    expect(await start(OLD_KEY, NEW_KEY)).toEqual({askedForPasscode: true, saved: [], toldWorker: false});
  });
});
