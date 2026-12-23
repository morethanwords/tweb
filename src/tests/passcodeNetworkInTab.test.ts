import {decryptForTest, fakeEncryptionKey, setUpFakeIndexedDB, startWithPasscode} from '@/tests/helpers/fakeLocalEncryption';
import withTimeout from '@helpers/schedulers/withTimeout';

vi.mock('@config/modes', async(importOriginal) => {
  return {default: {...(await importOriginal<typeof import('@config/modes')>()).default, noWorker: true}};
});

const askWorker = vi.hoisted(() => vi.fn(() => new Promise<any>(() => {})));
vi.mock('@lib/mainWorker/mainMessagePort', () => ({
  default: {
    getInstance: () => ({invoke: askWorker, invokeVoid: () => {}}),
    getMasterInstance: () => ({invoke: askWorker, invokeVoid: () => {}})
  }
}));

vi.mock('@lib/crypto/cryptoMessagePort', async() => (await import('@/tests/helpers/fakeLocalEncryption')).fakeCryptoMessagePort);

const KEY = fakeEncryptionKey(0x2b);
const ACCOUNT = {userId: '1', dcId: 2, dc2_auth_key: 'fake-key-of-account-1'};

beforeAll(setUpFakeIndexedDB);

test('turning the passcode on with the network in the tab takes the accounts out of localStorage', async() => {
  const {LocalStorageController, encryptedStore} = await startWithPasscode({account1: ACCOUNT}, KEY);
  const storage = new LocalStorageController<any>(['account1']);
  await storage.encryptEncryptable();

  expect(localStorage.getItem('account1')).toBeNull();
  expect(decryptForTest(await encryptedStore.get('data') as Uint8Array, KEY)).toEqual({account1: ACCOUNT});

  expect(await withTimeout(storage.get('account1'), 2000, 'still waiting')).toEqual(ACCOUNT);
  expect(askWorker).not.toHaveBeenCalled();
});

test('the crypto called in the tab gives the result itself, not what it is transferred in', async() => {
  const [{default: cryptoMessagePort}, {default: SuperMessagePort}] = await Promise.all([
    vi.importActual<typeof import('@lib/crypto/cryptoMessagePort')>('@lib/crypto/cryptoMessagePort'),
    import('@lib/superMessagePort')
  ]);

  const encrypted = new Uint8Array([1, 2, 3]);
  cryptoMessagePort.addEventListener('invoke', () => new SuperMessagePort.TransferableResult(encrypted, [encrypted.buffer]) as any);

  const result = await cryptoMessagePort.invokeCryptoNew({method: 'aes-local-encrypt', args: [{key: KEY, data: new Uint8Array(1)}]});
  expect(result).toBe(encrypted);
});
