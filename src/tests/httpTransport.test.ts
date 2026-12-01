/*
 * The HTTPS transport: an answer is read as it comes and no further than the longest packet the server sends (the
 * browser has inflated it already, so what went over the wire does not bound it), the body of a refused request is
 * not read at all, and a plain request the server refuses is refused to its sender instead of being sent again for
 * ever - over HTTP the transport error comes as the status code.
 */

import pause from '@helpers/schedulers/pause';
import HTTP from '@lib/mtproto/transports/http';

// * a request failing would otherwise send the controller pinging the real servers
vi.mock('@lib/mtproto/transports/controller', () => ({
  default: {setTransportValue: () => {}}
}));

const CHUNK = 64 * 1024;

/** A body of `length` zeros for every request, given out a chunk at a time; `pulled` counts the bytes read out of them. */
function answerWith(status: number, length: number, chunk = CHUNK) {
  const body = {pulled: 0};
  const makeStream = () => {
    let left = length;
    return new ReadableStream<Uint8Array>({
      pull(controller) {
        const size = Math.min(chunk, left);
        if(size <= 0) {
          controller.close();
          return;
        }

        left -= size;
        body.pulled += size;
        controller.enqueue(new Uint8Array(size));
      }
    }, {highWaterMark: 0});
  };

  const fetch = vi.fn(async() => new Response(makeStream(), {status}));
  vi.stubGlobal('fetch', fetch);
  return {body, fetch};
}

const request = new Uint8Array(40);

/** The length of the answer a request got, or what it failed with. */
const outcome = (promise: Promise<Uint8Array>) => promise.then(
  (packet) => packet.byteLength,
  (err: any) => err instanceof Response ? 'status ' + err.status : err?.type ?? err
);

function makeTransport(withNetworker: boolean) {
  const http = new HTTP(2, 'https://test', '-test');
  // * what a networker that takes the transport leaves it with
  if(withNetworker) http.noScheduler = true;
  return http;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('the length of an answer', () => {
  test('in the key exchange: one as long as an answer there goes through, a far longer one is not read on', async() => {
    const http = makeTransport(false);

    answerWith(200, 1024);
    expect(await outcome(http._send(request))).toBe(1024);

    const {body} = answerWith(200, 4 * 1024 * 1024);
    expect(await outcome(http._send(request))).toBe('NETWORK_BAD_RESPONSE');
    expect(body.pulled).toBeLessThanOrEqual(64 * 1024);
  });

  test('to a networker: a file part goes through, far more than that is not read on', async() => {
    const http = makeTransport(true);

    // * a file part is 1 MB
    answerWith(200, 2 * 1024 * 1024);
    expect(await outcome(http.send(request) as any)).toBe(2 * 1024 * 1024);

    const {body} = answerWith(200, 64 * 1024 * 1024);
    expect(await outcome(http.send(request) as any)).toBe('NETWORK_BAD_RESPONSE');
    expect(body.pulled).toBeLessThanOrEqual(32 * 1024 * 1024);
  });

  test('one that comes in very many small pieces is put together whole', async() => {
    const http = makeTransport(true);
    answerWith(200, 150000 * 8, 8);
    expect(await outcome(http.send(request) as any)).toBe(150000 * 8);
  });

  test('the body of a refused request is not read', async() => {
    const http = makeTransport(true);
    const {body} = answerWith(500, 4 * 1024 * 1024);
    expect(await outcome(http.send(request) as any)).toBe('status 500');
    // * let a read that would have gone on in the background show
    await pause(20);
    expect(body.pulled).toBe(0);
  });

  test('an opaque answer of the probe has nothing in it', async() => {
    const http = makeTransport(false);
    vi.stubGlobal('fetch', async() => new Response(null, {status: 200}));
    expect(await outcome(http._send(new Uint8Array(), 'no-cors'))).toBe(0);
  });
});

describe('a plain request the server does not answer with a packet', () => {
  test('refused by the server: refused to its sender as the error code a socket gives, and not sent again', async() => {
    vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']});
    const http = makeTransport(false);
    const {fetch} = answerWith(404, 0);

    let settled: any;
    outcome(http.send(request) as any).then((value) => settled = value);
    await vi.advanceTimersByTimeAsync(60e3);
    expect(settled).toBe(-404);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  test.each([
    ['nothing comes back', () => vi.stubGlobal('fetch', vi.fn(async() => {
      throw new TypeError('Failed to fetch');
    }))],
    ['too many requests', () => answerWith(429, 0).fetch],
    ['the server fails', () => answerWith(502, 0).fetch]
  ])('%s: sent again', async(_, stub) => {
    vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']});
    const http = makeTransport(false);
    stub();
    const failing = globalThis.fetch as ReturnType<typeof vi.fn>;

    let settled: any;
    outcome(http.send(request) as any).then((value) => settled = value);
    await vi.advanceTimersByTimeAsync(1000);
    expect(failing).toHaveBeenCalledTimes(1);

    answerWith(200, 1024);
    await vi.advanceTimersByTimeAsync(10e3);
    expect(settled).toBe(1024);
  });
});
