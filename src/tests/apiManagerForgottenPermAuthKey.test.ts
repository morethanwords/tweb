// * The server may forget a DC's permanent auth key (it drops the keys of a session ended elsewhere, say). With PFS
// * every binding of a temporary key to it is refused then (400 ENCRYPTED_MESSAGE_INVALID), and a request over the
// * key itself gets -404: nothing went to the DC again, and the app stayed connecting for good. The key is asked over
// * itself, and only one the server has forgotten is made anew - a binding refused for any other reason keeps it,
// * since the account's authorization goes with the key.

const accounts = vi.hoisted(() => ({data: {} as Record<string, any>}));
vi.mock('@lib/accounts/accountController', () => ({
  default: {
    shifting: false,
    get: async() => accounts.data,
    // * with the record as it is then, as the real one answers
    update: async(_accountNumber: number, patch: any) => {
      return Object.assign(accounts.data, typeof(patch) === 'function' ? patch(accounts.data) : patch);
    }
  }
}));

import '../lib/crypto/crypto.worker';
import bytesToHex from '@helpers/bytes/bytesToHex';
import getAuthKeyFingerprint from '@lib/accounts/authKeyFingerprint';
import apiError from '@/tests/helpers/apiError';
import pause from '@helpers/schedulers/pause';
import {randomBytes} from '@helpers/random';
import {logger} from '@lib/logger';
import {MTAuthKey} from '@lib/mtproto/authKey';
import makeAccountApiManager from '@/tests/helpers/accountApiManager';
import type TempAuthKeys from '@lib/mtproto/tempAuthKeys';

// * the DC the account's state is kept under too (App.baseDcId)
const DC_ID = 2;
// * longer than nothing, shorter than the first retry of a refused binding
const READY_WITHIN = 500;

const newKey = () => new MTAuthKey(randomBytes(256), randomBytes(8));

/**
 * The server: the permanent keys it knows, and how many bindings it refuses before it takes one of a key it knows
 */
function makeServer(knownPermAuthKeys: MTAuthKey[], refusedBindings = 0) {
  // * by the key itself: one read back from what the account keeps is another object
  const known = new Set(knownPermAuthKeys.map((authKey) => bytesToHex(authKey.key)));
  const isKnown = (authKey: MTAuthKey) => known.has(bytesToHex(authKey.key));
  const server = {
    refusedBindings,
    boundTo: undefined as MTAuthKey,
    madeAnew: 0,
    // * what happens to the account's slot while the key is being made
    whileMaking: undefined as () => void,
    // * gone quiet: what a test leaves trying in the background does nothing to the next one
    halted: false
  };
  const answer = <T>(promise: () => Promise<T>) => server.halted ? new Promise<T>(() => {}) : promise();

  const networkerFactory = {
    getHelperNetworker: (options: {permAuthKey: MTAuthKey, authKey: MTAuthKey, onAuthKeyNotFound?: () => void}) => ({
      changeTransport: () => {},
      destroy: () => {},
      bindTempAuthKey: () => answer(async() => {
        if(!isKnown(options.permAuthKey) || server.refusedBindings-- > 0) {
          throw apiError('ENCRYPTED_MESSAGE_INVALID');
        }

        server.boundTo = options.permAuthKey;
        return true;
      }),
      // * over the permanent key itself, a key the server does not know gets -404 and no answer
      wrapApiCall: (): Promise<any> => {
        if(options.authKey === options.permAuthKey && !isKnown(options.permAuthKey)) {
          options.onAuthKeyNotFound();
          return new Promise(() => {});
        }

        return Promise.resolve({_: 'nearestDc'});
      }
    })
  };

  const authorizer = {
    auth: async(_dcId: number, anew?: boolean) => {
      expect(anew).toBe(true);
      ++server.madeAnew;
      server.whileMaking?.();
      const authKey = newKey();
      known.add(bytesToHex(authKey.key));
      return {authKey, serverSalt: randomBytes(8)};
    },
    authTemp: async() => ({authKey: new MTAuthKey(randomBytes(256), randomBytes(8), 2e9), serverSalt: randomBytes(8)})
  };

  return {server, networkerFactory, authorizer};
}

/**
 * An account whose key of `dcId` is `permAuthKey`; of another DC than its own, its own DC keeps a key of the session the
 * worker talks over (`overrides`: the worker's)
 */
async function startAccount(permAuthKey: MTAuthKey, server: ReturnType<typeof makeServer>, dcId = DC_ID, overrides = {}) {
  for(const key in accounts.data) delete accounts.data[key];
  const ownDcKey = dcId === DC_ID ? permAuthKey : newKey();
  Object.assign(accounts.data, {
    [`dc${DC_ID}_auth_key`]: bytesToHex(ownDcKey.key),
    [`dc${DC_ID}_server_salt`]: bytesToHex(randomBytes(8)),
    [`dc${dcId}_auth_key`]: bytesToHex(permAuthKey.key),
    [`dc${dcId}_server_salt`]: bytesToHex(randomBytes(8)),
    auth_key_fingerprint: getAuthKeyFingerprint(bytesToHex(ownDcKey.key))
  });

  const {apiManager} = await makeAccountApiManager(1, {
    createLogger: (prefix: string) => logger(prefix),
    networkerFactory: server.networkerFactory,
    authorizer: server.authorizer,
    ...overrides
  });
  (apiManager as any).permAuthKeysInUse.set(DC_ID, bytesToHex(ownDcKey.key));

  const getTempAuthKeys = (media: boolean): TempAuthKeys => (apiManager as any).getTempAuthKeys(dcId, media, permAuthKey);
  return {apiManager, getTempAuthKeys};
}

async function whenReady(tempAuthKeys: TempAuthKeys, timeout = READY_WITHIN) {
  tempAuthKeys.getAuthKey();
  await vi.waitFor(() => expect(tempAuthKeys.getAuthKey()).toBeDefined(), {timeout});
}

describe('a permanent auth key the server has forgotten', () => {
  test('is made anew, and temporary keys are bound to the new one', async() => {
    const forgotten = newKey();
    const dc = makeServer([]);
    const {getTempAuthKeys} = await startAccount(forgotten, dc);

    await whenReady(getTempAuthKeys(false));
    expect(dc.server.madeAnew).toBe(1);
    expect(bytesToHex(dc.server.boundTo.key)).not.toBe(bytesToHex(forgotten.key));
    // * kept for the next run, and the account's state with it: it is the same account's
    const newPermAuthKey = dc.server.boundTo;
    expect(accounts.data[`dc${DC_ID}_auth_key`]).toBe(bytesToHex(newPermAuthKey.key));
    expect(accounts.data.auth_key_fingerprint).toBe(getAuthKeyFingerprint(bytesToHex(newPermAuthKey.key)));

    // * the media cluster of the DC binds to it too, with no key made for it again - one made with the key read
    // * before it was replaced included
    await whenReady(getTempAuthKeys(true));
    expect(dc.server.madeAnew).toBe(1);
    expect(dc.server.boundTo.key).toEqual(newPermAuthKey.key);
  });

  test('is made anew once for both clusters of the DC failing together', async() => {
    const forgotten = newKey();
    const dc = makeServer([]);
    const {getTempAuthKeys} = await startAccount(forgotten, dc);

    await Promise.all([whenReady(getTempAuthKeys(false)), whenReady(getTempAuthKeys(true))]);
    expect(dc.server.madeAnew).toBe(1);
  });

  // * a key written into the slot of another account would take that account's authorization away
  test('is not made anew for an account logging out, nor written into or taken from a slot another account has moved to', async() => {
    const forgotten = newKey();
    const quiet = makeServer([]);
    const loggingOut = await startAccount(forgotten, quiet);
    (loggingOut.apiManager as any).loggingOut = true;
    loggingOut.getTempAuthKeys(false).getAuthKey();
    await pause(200);
    expect(accounts.data[`dc${DC_ID}_auth_key`]).toBe(bytesToHex(forgotten.key));
    expect(quiet.server.madeAnew).toBe(0);
    quiet.server.halted = true;

    const dc = makeServer([]);
    const moved = await startAccount(forgotten, dc);
    const another = bytesToHex(newKey().key);
    dc.server.whileMaking = () => accounts.data[`dc${DC_ID}_auth_key`] = another;
    moved.getTempAuthKeys(false).getAuthKey();
    await vi.waitFor(() => expect(dc.server.madeAnew).toBe(1));
    await pause(200);
    expect(accounts.data[`dc${DC_ID}_auth_key`]).toBe(another);
    dc.server.halted = true;

    // * nor is the key of another account that has moved into the slot bound to
    const anothers = newKey();
    const shifted = makeServer([anothers]);
    const {getTempAuthKeys} = await startAccount(forgotten, shifted);
    accounts.data[`dc${DC_ID}_auth_key`] = bytesToHex(anothers.key);
    getTempAuthKeys(false).getAuthKey();
    await pause(200);
    expect(shifted.server.boundTo).toBeUndefined();
    expect(shifted.server.madeAnew).toBe(0);
    shifted.server.halted = true;
  });

  test('made anew by another worker of the session first, on a DC of files: the one it made is taken', async() => {
    const FILES_DC_ID = 4;
    const forgotten = newKey();
    const anothers = newKey();
    const dc = makeServer([anothers]);
    const {getTempAuthKeys} = await startAccount(forgotten, dc, FILES_DC_ID, {rootScope: {}, baseDcId: DC_ID});
    dc.server.whileMaking = () => accounts.data[`dc${FILES_DC_ID}_auth_key`] = bytesToHex(anothers.key);

    await whenReady(getTempAuthKeys(false));
    expect(dc.server.madeAnew).toBe(1);
    expect(dc.server.boundTo.key).toEqual(anothers.key);
    expect(accounts.data[`dc${FILES_DC_ID}_auth_key`]).toBe(bytesToHex(anothers.key));
    dc.server.halted = true;
  });
});

test('a binding refused over a key the server knows keeps the key', async() => {
  const known = newKey();
  const dc = makeServer([known], 1);
  const {getTempAuthKeys} = await startAccount(known, dc);
  // * after the first retry of the binding, a second or so
  await whenReady(getTempAuthKeys(false), 3000);
  expect(dc.server.madeAnew).toBe(0);
  expect(dc.server.boundTo).toBe(known);
  expect(accounts.data[`dc${DC_ID}_auth_key`]).toBe(bytesToHex(known.key));
});
