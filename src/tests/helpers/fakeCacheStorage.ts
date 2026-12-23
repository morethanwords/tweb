// * A stand-in for the browser's CacheStorage that finds an entry the way a browser does: by the request's URL, resolved
// * against the worker's own (dot segments, `\`, tabs and the fragment included). A cache deleted by its name lives on
// * behind the handles opened before, as in a browser: `stores` holds the caches by name, a handle its cache's entries,
// * kept by the request's URL (`getRequestKey`).
const BASE_URL = 'https://web.telegram.org/k/mtproto.worker.js';

export function getRequestKey(request: RequestInfo | URL) {
  const url = new URL(request instanceof Request ? request.url : request.toString(), BASE_URL);
  url.hash = '';
  return url.href;
}

function makeCache(entries: Map<string, string>) {
  return {
    put: async(request: RequestInfo, response: Response) => {
      entries.set(getRequestKey(request), await response.text());
    },
    match: async(request: RequestInfo) => {
      const body = entries.get(getRequestKey(request));
      return body === undefined ? undefined : new Response(body);
    },
    delete: async(request: RequestInfo) => entries.delete(getRequestKey(request)),
    keys: async() => [...entries.keys()].map((url) => new Request(url))
  } as unknown as Cache;
}

export default function createFakeCacheStorage() {
  const stores = new Map<string, Map<string, string>>();
  const getStore = (name: string) => {
    let entries = stores.get(name);
    if(!entries) stores.set(name, entries = new Map());
    return entries;
  };

  return {
    stores,
    getStore,
    caches: {
      open: async(name: string) => makeCache(getStore(name)),
      delete: async(name: string) => stores.delete(name)
    }
  };
}
