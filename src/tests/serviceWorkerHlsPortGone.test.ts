/*
 * The service worker asks the MTProto worker for a stream's parts through the port the first tab handed it. When
 * the last tab goes, that worker goes with it and the port is let go of: a request still waiting on it has to fail
 * then, or it waits for good - and every later request for the same part or quality file waits on it as well, the
 * video stuck where it was, in the next tab too.
 */
import {describe, expect, test, vi} from 'vitest';
import ServiceMessagePort from '@lib/serviceWorker/serviceMessagePort';
import withTimeout from '@helpers/schedulers/withTimeout';

const serviceMessagePort = new ServiceMessagePort<false>();
let mtprotoPort: MessagePort;

vi.mock('@lib/serviceWorker/index.service', async() => ({
  serviceMessagePort,
  getMtprotoMessagePort: () => mtprotoPort,
  log: (await import('@/tests/helpers/silentLogger')).default()
}));
vi.mock('@lib/serviceWorker/clientAccounts', () => ({default: async() => 1}));
// * nothing is cached: every part is asked for
vi.mock('@lib/files/cacheStorage', () => ({
  default: class {
    getFile() {
      return Promise.reject(new Error('NO_ENTRY_FOUND'));
    }

    save() {
      return Promise.resolve();
    }

    saveFile() {
      return Promise.resolve();
    }
  }
}));

const settled = (promise: Promise<unknown>) => withTimeout(promise.then(() => 'resolved', () => 'rejected'), 50, 'pending');

// * a tab connects: the worker gets a port to the MTProto worker
function connect() {
  mtprotoPort = new MessageChannel().port1;
  serviceMessagePort.attachPort(mtprotoPort);
}

// * the last tab goes, and its MTProto worker with it
function disconnect() {
  serviceMessagePort.detachPort(mtprotoPort);
  mtprotoPort = undefined;
}

describe('a stream request to the MTProto worker of a tab that went', () => {
  test('fails, and the part is asked for again of the next one', async() => {
    const {fetchAndConcatFileParts} = await import('@lib/hls/fetchAndConcatFileParts');
    const invoke = vi.spyOn(serviceMessagePort, 'invoke');
    const params = {docId: '1', dcId: 2, accountNumber: 1 as const};
    const range = {offset: 0, limit: 1024 * 1024};

    connect();
    const first = fetchAndConcatFileParts(params, [range]);
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledTimes(1));

    disconnect();
    expect(await settled(first)).toBe('rejected');

    connect();
    void fetchAndConcatFileParts(params, [range]).catch(() => {});
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledTimes(2));
    invoke.mockRestore();
  });

  test('gives the player an error for a quality file, not a response that never comes', async() => {
    const {onHlsQualityFileFetch} = await import('@lib/hls/onHlsQualityFileFetch');
    const invoke = vi.spyOn(serviceMessagePort, 'invoke');
    (self as any).clients = {get: async() => ({id: 'tab', type: 'window'})};

    connect();
    let response: Promise<Response>;
    void onHlsQualityFileFetch({
      clientId: 'tab',
      respondWith: (promise: Promise<Response>) => response = promise
    } as any, '5', '');
    await vi.waitFor(() => expect(invoke.mock.calls.map(([type]) => type)).toContain('downloadDoc'));
    invoke.mockRestore();

    disconnect();
    expect(await settled(response)).toBe('resolved');
    expect((await response).status).toBe(500);
  });
});
