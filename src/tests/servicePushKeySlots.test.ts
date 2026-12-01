/*
 * An encrypted push is for the account whose key's id it starts with, and the service worker keeps those ids at the
 * places of their accounts: a slot nobody is signed in to has none, and the accounts after it keep their numbers.
 */
import {describe, expect, test, vi} from 'vitest';

const stored: Record<string, unknown> = {push_keys_ids_base64: ['AAAA', undefined, 'CCCC']};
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
      return stored[key];
    }

    save() {}
  }
}));

describe('an encrypted push', () => {
  test('is for the account at its key\'s place, past an empty slot', async() => {
    await import('@lib/serviceWorker/push');

    const showNotification = vi.fn(async() => {});
    (window as any).registration = {showNotification};
    (window as any).clients = {matchAll: async(): Promise<any[]> => []};

    let handled: Promise<unknown>;
    window.dispatchEvent(Object.assign(new Event('push'), {
      data: {json: () => ({p: 'CCCCencrypted'})},
      waitUntil: (promise: Promise<unknown>) => handled = promise
    }));
    await handled;

    expect(invoke).toHaveBeenCalledWith('decryptPush', {p: 'CCCCencrypted', keyIdBase64: 'CCCC'}, undefined, undefined, undefined, 1000);
    expect(showNotification).toHaveBeenCalledWith('Telegram', expect.objectContaining({data: expect.objectContaining({accountNumber: 3})}));
  });
});
