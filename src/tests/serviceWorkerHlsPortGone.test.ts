import {describe, expect, test, vi} from 'vitest';
import '@/tests/mocks/serviceWorkerCacheMiss';
import ServiceMessagePort from '@lib/serviceWorker/serviceMessagePort';
import withTimeout from '@helpers/schedulers/withTimeout';

const serviceMessagePort = new ServiceMessagePort<false>();
let mtprotoPort: MessagePort | undefined;

vi.mock('@lib/serviceWorker/index.service', async() => ({
  serviceMessagePort,
  getMtprotoMessagePort: () => mtprotoPort,
  log: (await import('@/tests/helpers/silentLogger')).default()
}));

const settled = (promise: Promise<unknown>) => withTimeout(promise.then(() => 'resolved', () => 'rejected'), 50, 'pending');

function connect() {
  mtprotoPort = new MessageChannel().port1;
  serviceMessagePort.attachPort(mtprotoPort);
}

function disconnect() {
  if(mtprotoPort) {
    serviceMessagePort.detachPort(mtprotoPort);
    mtprotoPort = undefined;
  }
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

  test('asked for again while it waits, is not put together twice', async() => {
    const {fetchAndConcatFileParts} = await import('@lib/hls/fetchAndConcatFileParts');
    const invoke = vi.spyOn(serviceMessagePort, 'invoke').mockResolvedValue({bytes: new Uint8Array(1)} as any);
    const params = {docId: '2', dcId: 2, accountNumber: 1 as const};
    const ranges = [0, 1].map((idx) => ({offset: idx * 1024 * 1024, limit: 1024 * 1024}));
    const [first, retry] = await Promise.all([1, 2].map(() => fetchAndConcatFileParts(params, ranges)));
    expect(first.length).toBe(2);
    expect(retry).toBe(first);
    invoke.mockRestore();
  });

  test('gives the player an error for a quality file, not a response that never comes', async() => {
    const {onHlsQualityFileFetch} = await import('@lib/hls/onHlsQualityFileFetch');
    const invoke = vi.spyOn(serviceMessagePort, 'invoke');
    (self as any).clients = {get: async() => ({id: 'tab', type: 'window'})};

    connect();
    let response!: Promise<Response>;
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
