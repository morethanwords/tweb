/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

/**
 * The hidden frame the engine worker runs in where the page is not cross-origin isolated: public/tinyasr-engine.html, to which the service worker adds Document-Isolation-Policy.
 * The service worker imports this too: no imports here.
 *
 * Messages (the document's own script checks the names; it is plain JS):
 * - page → frame, only from its parent of the same origin: `{type: TINYASR_FRAME_CONNECT, url, port, control}`: where isolated, start the worker from `url` (same origin) and hand it `port`;
 * - worker → frame: `{type: 'connected'}` once it loaded and has the port;
 * - frame → page, on `control`: `{type: 'isolated', value}` (true only once the worker said so) and `{type: 'error', message}` when the worker failed to load or threw outside a session.
 */

export const TINYASR_FRAME_DOCUMENT = 'tinyasr-engine.html';
export const TINYASR_FRAME_CONNECT = 'tweb-tinyasr-connect';
export const TINYASR_FRAME_POLICY = 'isolate-and-credentialless';
// a document of a few hundred bytes comes in tens of ms even on a busy page; a browser past this does not work with the frame, and the time is the engine's start delayed once
export const TINYASR_FRAME_TIMEOUT = 1500;
// The service worker must leave part of the frame timeout for the cached document to start its worker.
export const TINYASR_FRAME_NETWORK_WAIT = TINYASR_FRAME_TIMEOUT / 3;

export type PageToEngineFrame = {type: typeof TINYASR_FRAME_CONNECT, url: string, port: MessagePort, control: MessagePort};
export type EngineFrameToPage = {type: 'isolated', value: boolean} | {type: 'error', message: string};

export function isEngineFrameNavigation(request: Pick<Request, 'mode' | 'url'>) {
  if(request.mode !== 'navigate') return false;
  try {
    return new URL(request.url).pathname.endsWith('/' + TINYASR_FRAME_DOCUMENT);
  } catch{
    return false;
  }
}

function isTransientHttpError(response: Response) {
  return response.status >= 500 || response.status === 408 || response.status === 429;
}

/** The document with the policy added. Each answer is cached and serves when the network is down or slower than TINYASR_FRAME_NETWORK_WAIT, so an offline page still gets its frame. */
export async function fetchEngineFrame(request: Request, cacheName: string) {
  const key = request.url.replace(/[?#].*$/, '');
  const network = fetch(request).then((response) => {
    if(response.ok && response.status === 200) {
      const copy = response.clone();
      caches.open(cacheName).then((cache) => cache.put(key, copy)).catch(() => {});
    }

    return response;
  });
  network.catch(() => {});
  // An offline page may have cached only the threaded build, so it still needs the isolated frame.
  const getKept = () => caches.match(key, {cacheName, ignoreVary: true}).catch((): Response => undefined);
  let timer: number;
  const late = new Promise<undefined>((resolve) => timer = self.setTimeout(resolve, TINYASR_FRAME_NETWORK_WAIT));
  let response: Response;
  try {
    response = await Promise.race([network, late]) ?? await getKept() ?? await network;
  } catch(err) {
    response = await getKept();
    if(!response) throw err;
  } finally {
    clearTimeout(timer);
  }

  // a down or busy server (a quick 5xx too) answers as an offline one: its error page could never start the worker
  if(isTransientHttpError(response)) response = await getKept() ?? response;

  // Pass opaque redirects through so the browser follows them and requests the target separately.
  if(response.type === 'opaqueredirect') return response;
  const headers = new Headers(response.headers);
  headers.set('Document-Isolation-Policy', TINYASR_FRAME_POLICY);
  return new Response(response.body, {status: response.status, statusText: response.statusText, headers});
}
