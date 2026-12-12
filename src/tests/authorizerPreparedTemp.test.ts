import {afterEach, expect, test, vi} from 'vitest';

vi.mock('@lib/mtproto/rsaKeysManager', () => ({default: {prepare: vi.fn()}}));
vi.mock('@lib/mtproto/transports/controller', () => ({default: {pingTransportsRecent: async() => ({websocket: true})}}));

import {Authorizer} from '@lib/mtproto/authorizer';
import TempAuthKeys, {PREPARED_TEMP_GRACE, TEMP_AUTH_KEY_EXPIRES_IN} from '@lib/mtproto/tempAuthKeys';

afterEach(() => {
  vi.useRealTimers();
});

function silentTransports() {
  const transports: {send: ReturnType<typeof vi.fn>, destroy: ReturnType<typeof vi.fn>}[] = [];
  const dcConfigurator = {
    chooseServer: vi.fn(() => {
      const transport = {send: vi.fn(() => new Promise(() => {})), destroy: vi.fn()};
      transports.push(transport);
      return transport;
    })
  };
  return {transports, dcConfigurator};
}

const timeManager = {generateId: () => '1', getServerTime: () => Math.floor(Date.now() / 1000)};

function setup(fallbackDelay: number) {
  const {transports, dcConfigurator} = silentTransports();
  const authorizer = new Authorizer({timeManager: timeManager as any, dcConfigurator: dcConfigurator as any});
  const callerTransport = {destroy: vi.fn()} as any;
  const tempKey = {id: new Uint8Array(8), expiresAt: timeManager.getServerTime() + TEMP_AUTH_KEY_EXPIRES_IN};

  const sendReqPQ = vi.spyOn(authorizer as any, 'sendReqPQ').mockImplementation(async(auth: any) => {
    if(!auth.temp) {
      return {authKey: {id: new Uint8Array(8)}};
    }

    if(auth.transport !== callerTransport) {
      return new Promise(() => {});
    }

    await new Promise((resolve) => setTimeout(resolve, fallbackDelay));
    return {
      authKey: tempKey,
      serverSalt: new Uint8Array(8),
      expiresAt: timeManager.getServerTime() + TEMP_AUTH_KEY_EXPIRES_IN
    };
  });

  return {authorizer, transports, callerTransport, tempKey, sendReqPQ};
}

test('a stalled prepared key gives way to the caller\'s connection after the grace', async() => {
  vi.useFakeTimers();
  const {authorizer, transports, callerTransport, tempKey, sendReqPQ} = setup(100);

  await authorizer.auth(2);
  expect(transports).toHaveLength(2);

  const made = authorizer.authTemp(2, false, callerTransport, TEMP_AUTH_KEY_EXPIRES_IN);
  await vi.advanceTimersByTimeAsync(PREPARED_TEMP_GRACE - 1);
  expect(sendReqPQ.mock.calls.some(([auth]: any[]) => auth.transport === callerTransport)).toBe(false);

  await vi.advanceTimersByTimeAsync(1 + 100);
  expect(await made).toMatchObject({authKey: tempKey});
});

test('the grace is not taken from the key\'s own budget: a slow fallback is still made, bound and introduced', async() => {
  vi.useFakeTimers();
  const {authorizer, callerTransport, tempKey} = setup(29e3);
  await authorizer.auth(2);

  const networker = {
    changeTransport: vi.fn(),
    bindTempAuthKey: vi.fn(async() => true),
    wrapApiCall: vi.fn(async() => ({})),
    destroy: vi.fn(),
    scheduleRequest: vi.fn()
  };
  const log = Object.assign(() => {}, {warn: vi.fn(), error: vi.fn()});
  const tempAuthKeys = new TempAuthKeys({
    permAuthKey: {id: new Uint8Array(8)} as any,
    timeManager: timeManager as any,
    log: log as any,
    createTransport: () => callerTransport,
    authTemp: (transport, expiresIn) => authorizer.authTemp(2, false, transport, expiresIn),
    createNetworker: () => networker as any
  });

  expect(tempAuthKeys.getAuthKey()).toBeUndefined();
  await vi.advanceTimersByTimeAsync(PREPARED_TEMP_GRACE + 29e3 + 1);

  expect(log.error).not.toHaveBeenCalled();
  expect(networker.bindTempAuthKey).toHaveBeenCalledOnce();
  expect(tempAuthKeys.getAuthKey()).toBe(tempKey);
});

test('gives up a key made anew whose handshake hears nothing, and closes each connection it tried', async() => {
  vi.useFakeTimers();
  const {transports, dcConfigurator} = silentTransports();
  const authorizer = new Authorizer({timeManager: {generateId: () => '1'} as any, dcConfigurator: dcConfigurator as any});

  const settled = authorizer.auth(2, true).then(() => 'made', (err) => err);
  await vi.advanceTimersByTimeAsync(3 * 30e3 + 1);

  expect(await settled).toMatchObject({type: 'TIMEOUT'});
  expect(transports).toHaveLength(3);
  transports.forEach((transport) => expect(transport.destroy).toHaveBeenCalledOnce());
});
