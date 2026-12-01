// @vitest-environment node
/*
 * A video's HLS segment is served at `hls_stream/<json>`, the type of the answer among what the JSON says. A page can
 * name that address too, with a type of its choosing: the answer is for a media element alone, and of a media type.
 */

const fetchAndConcatFileParts = vi.fn(async() => new Uint8Array(new TextEncoder().encode('<script>alert(1)</script>')));

vi.mock('@lib/serviceWorker/index.service', async() => ({
  invokeVoidAll: vi.fn(),
  log: (await import('@/tests/helpers/silentLogger')).default()
}));
vi.mock('@lib/serviceWorker/clientAccounts', () => ({default: async() => 1}));
vi.mock('@lib/hls/fetchAndConcatFileParts', () => ({fetchAndConcatFileParts}));

vi.stubGlobal('self', Object.assign(globalThis, {clients: {get: async() => ({type: 'window'})}}));

let onHlsStreamFetch: typeof import('@lib/hls/onHlsStreamFetch').onHlsStreamFetch;
beforeAll(async() => {
  ({onHlsStreamFetch} = await import('@lib/hls/onHlsStreamFetch'));
});

async function fetchSegment(mode: RequestMode, mimeType: string) {
  const params = encodeURIComponent(JSON.stringify({docId: '100', dcId: 2, size: 25, mimeType}));
  let response: Promise<Response>;
  await onHlsStreamFetch({
    request: {mode, headers: new Headers({Range: 'bytes=0-24'})},
    clientId: '1',
    respondWith: (promise: Promise<Response>) => response = Promise.resolve(promise)
  } as any, params, '');

  const result = await response;
  return {status: result.status, type: result.headers.get('Content-Type'), nosniff: result.headers.get('X-Content-Type-Options')};
}

describe('the service worker\'s address of an HLS segment', () => {
  beforeEach(() => {
    fetchAndConcatFileParts.mockClear();
  });

  test('gives a page opened at it nothing of the file', async() => {
    const answer = await fetchSegment('navigate', 'text/html');
    expect(answer.status).toBe(403);
    expect(fetchAndConcatFileParts).not.toHaveBeenCalled();
  });

  test('gives a media element the segment as media, whatever type the address names', async() => {
    expect(await fetchSegment('no-cors', 'text/html')).toEqual({status: 206, type: 'application/octet-stream', nosniff: 'nosniff'});
    expect(await fetchSegment('no-cors', 'video/mp4')).toEqual({status: 206, type: 'video/mp4', nosniff: 'nosniff'});
  });
});
