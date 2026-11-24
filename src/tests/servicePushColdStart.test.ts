/*
 * With no tab open, a push is what starts the service worker, and what it keeps on the disk is still being read
 * when the push comes. An encrypted push (a passcode is on, so the server encrypts them) is still shown then:
 * nothing is open to decrypt it, so it says that there is a new message.
 */
import {describe, expect, test, vi} from 'vitest';
import deferred from '@/tests/helpers/deferred';

const storageRead = deferred();
const stored: Record<string, unknown> = {push_keys_ids_base64: ['AAAA']};
// * no tab answers
const invoke = vi.fn((): Promise<unknown> => Promise.reject(new Error('TIMEOUT')));

vi.mock('@lib/serviceWorker/index.service', async() => ({
  log: (await import('@/tests/helpers/silentLogger')).default(),
  serviceMessagePort: {invoke, invokeVoid: () => {}}
}));
vi.mock('@lib/serviceWorker/clientAccounts', () => ({default: async() => 1}));
vi.mock('@lib/passcode/deferredIsUsingPasscode', () => ({default: {isUsingPasscode: async() => true}}));
vi.mock('@lib/passcode/keyStore', () => ({default: {get: async(): Promise<undefined> => undefined}}));
vi.mock('@lib/files/idb', () => ({
  default: class {
    async get(key: string) {
      await storageRead.promise;
      return stored[key];
    }

    save() {}
  }
}));

describe('an encrypted push that starts the worker', () => {
  test('is shown once what the worker keeps is read', async() => {
    // * the worker starts: the module asks for its storage at once
    await import('@lib/serviceWorker/push');

    const showNotification = vi.fn(async() => {});
    (window as any).registration = {showNotification};
    (window as any).clients = {matchAll: async(): Promise<any[]> => []};

    let handled: Promise<unknown>;
    window.dispatchEvent(Object.assign(new Event('push'), {
      data: {json: () => ({p: 'AAAAencrypted'})},
      waitUntil: (promise: Promise<unknown>) => handled = promise
    }));
    expect(handled, 'the push was not waited for').toBeDefined();

    storageRead.resolve();
    await handled;

    expect(invoke).toHaveBeenCalledWith('decryptPush', {p: 'AAAAencrypted', keyIdBase64: 'AAAA'}, undefined, undefined, undefined, 1000);
    expect(showNotification).toHaveBeenCalledTimes(1);
    expect(showNotification).toHaveBeenCalledWith('Telegram', expect.objectContaining({body: 'You have a new message'}));
  });
});
