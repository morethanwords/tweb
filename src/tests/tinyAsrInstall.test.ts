const VAD = 100;
const LID = 50;
const FA = 1000;
const RU = 2000;

const entry = (documentId: string, languages: string[], bytes: number) => ({documentId, languages, bytes, version: 1});
const LIST = [
  entry('lid1', ['tinylid'], LID),
  entry('vad1', ['silero-vad'], VAD),
  entry('ru1', ['en', 'ru', 'uk'], RU),
  entry('fa1', ['fa'], FA)
];

const env = vi.hoisted(() => ({
  settings: {autoDownloadNew: {pFlags: {} as {disabled?: true}}},
  progressListeners: new Set<(details: {fileName: string, done: number}) => void>(),
  serve: {} as Record<string, {bytes?: number, raw?: boolean, fail?: boolean, hang?: boolean, gone?: boolean}>,
  sizes: {} as Record<string, number>,
  downloaded: [] as string[],
  cancelled: [] as string[],
  hanging: new Map<string, (err: unknown) => void>(),
  releases: new Map<string, (value?: unknown) => void>(),
  fileNames: {} as Record<string, string>,
  waiters: new Map<string, string>(),
  getTranscriptionModels: vi.fn(),
  account: 'a',
  boundIn: [] as string[],
  NodeBlob: undefined as typeof import('node:buffer').Blob
}));

beforeAll(async() => {
  env.NodeBlob = (await import('node:buffer')).Blob;
});

vi.mock('@environment/webAssemblySimdSupport', () => ({default: true}));
vi.mock('@lib/rootScope', () => ({
  default: {
    premium: false,
    managers: {
      appTranscriptionModelsManager: {
        getTranscriptionModels: env.getTranscriptionModels,
        getTranscriptionModelDocument: async(_version: number, id: string) => {
          return env.serve[id]?.gone ? undefined : {_: 'document', id, size: env.sizes[id]};
        }
      },
      apiFileManager: {
        downloadMediaWaiting: async({media, noCache}: {media: {_: 'document', id: string}, noCache?: boolean}, waiterId: string) => {
          const id = media.id;
          env.waiters.set(waiterId, id);
          if(!noCache) throw new Error('a model downloaded into the media cache');
          const {default: getDownloadMediaDetails} = await import('@appManagers/utils/download/getDownloadMediaDetails');
          const fileName = env.fileNames[id] = getDownloadMediaDetails({media: media as any}).fileName;
          const how = env.serve[id] || {};
          env.downloaded.push(id);
          if(how.fail) throw {type: 'FILE_ID_INVALID'};
          const bytes = new Uint8Array(how.bytes ?? env.sizes[id]);
          if(!how.raw) bytes.set([0x1f, 0x8b]);
          env.progressListeners.forEach((listener) => listener({fileName, done: bytes.length >> 1}));
          if(how.hang) {
            await new Promise((resolve, reject) => {
              env.hanging.set(fileName, reject);
              env.releases.set(id, resolve);
            });
          }

          env.progressListeners.forEach((listener) => listener({fileName, done: bytes.length}));
          // Use Node's Blob so the Response used by the model store can read its bytes.
          return new env.NodeBlob([bytes]);
        },
        cancelDownload: (fileName: string) => {
          env.cancelled.push(fileName);
          env.hanging.get(fileName)?.({type: 'DOWNLOAD_CANCELED'});
        },
        waitForDownload: () => {},
        stopWaitingForDownload(waiterId: string) {
          const fileName = env.fileNames[env.waiters.get(waiterId)];
          if(fileName) this.cancelDownload(fileName);
        }
      }
    },
    addEventListener: (_: string, listener: any) => env.progressListeners.add(listener),
    removeEventListener: (_: string, listener: any) => env.progressListeners.delete(listener)
  }
}));
const sessionManagers = vi.hoisted(() => new Map<string, object>());
vi.mock('@lib/accounts/bindManagersToAccount', () => ({bindManagersToSession: (managers: object) => {
  env.boundIn.push(env.account);
  if(!sessionManagers.has(env.account)) sessionManagers.set(env.account, Object.create(managers));
  return sessionManagers.get(env.account);
}}));
vi.mock('@lib/apiManagerProxy', () => ({default: {getAppConfig: () => ({})}}));
vi.mock('@stores/appSettings', () => ({appSettings: env.settings}));

class FakeCache {
  public entries = new Map<string, Response>();
  async match(url: string) {
    return this.entries.get(url)?.clone();
  }

  async put(url: string, response: Response) {
    const body = await response.arrayBuffer();
    this.entries.set(url, new Response(body, {headers: response.headers}));
  }

  async delete(request: string | {url: string}) {
    return this.entries.delete(typeof(request) === 'string' ? request : request.url);
  }

  async keys() {
    return [...this.entries.keys()].map((url) => ({url}));
  }
}

class FakeCacheStorage {
  public stores = new Map<string, FakeCache>();
  async open(name: string) {
    let cache = this.stores.get(name);
    if(!cache) this.stores.set(name, cache = new FakeCache());
    return cache;
  }

  async delete(name: string) {
    return this.stores.delete(name);
  }
}

let cacheStorage: FakeCacheStorage;
const DOC = 'https://tinyasr.invalid/document/';

function keepList(list = LIST) {
  env.sizes = Object.fromEntries(list.map((item) => [item.documentId, item.bytes]));
  localStorage.setItem('tweb-tinyasr-catalog', JSON.stringify({version: 9, checkedAt: Date.now(), entries: list}));
  env.getTranscriptionModels.mockResolvedValue(list.map((item) => ({
    document: {_: 'document', id: item.documentId, size: item.bytes},
    languages: item.languages,
    version: item.version
  })));
}

type Tab = typeof import('@lib/dictation/tinyasr');

async function load(): Promise<Tab> {
  vi.resetModules();
  return import('@lib/dictation/tinyasr');
}

// * the registry and the downloads' view of the tab load() made last
const transfers = () => import('@lib/dictation/tinyasr/transfers');
const modelDownloads = () => import('@lib/dictation/modelDownloads');

const stored = () => [...(cacheStorage.stores.get('tinyasr-models')?.entries.keys() || [])]
.filter((url) => url.startsWith(DOC))
.map((url) => url.slice(DOC.length).split('/')[0])
.sort();
const isDocumentKey = (url: string, documentId: string) => url.startsWith(DOC + documentId + '/');

async function unreferenced() {
  const cache = cacheStorage.stores.get('tinyasr-models');
  const manifest: {lines: Record<string, {key: string}>} = await (await cache.match('https://tinyasr.invalid/manifest.json'))?.json();
  const keys = new Set(Object.values(manifest?.lines || {}).map((line) => line.key));
  return [...cache.entries.keys()].filter((url) => url !== 'https://tinyasr.invalid/manifest.json' && !keys.has(url));
}

const setConnection = (connection?: {type?: string, saveData?: boolean}) => {
  Object.defineProperty(navigator, 'connection', {value: connection, configurable: true});
};

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('tinyasr models from the server', () => {
  beforeEach(() => {
    cacheStorage = new FakeCacheStorage();
    vi.stubGlobal('caches', cacheStorage);
    vi.stubGlobal('AudioWorkletNode', class {});
    vi.stubGlobal('DecompressionStream', class {});
    vi.stubGlobal('Worker', class {});
    localStorage.clear();
    env.serve = {};
    env.downloaded = [];
    env.cancelled = [];
    env.hanging.clear();
    env.releases.clear();
    env.fileNames = {};
    env.account = 'a';
    env.boundIn = [];
    env.settings.autoDownloadNew.pFlags = {};
    env.getTranscriptionModels.mockReset();
    setConnection(undefined);
    keepList();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  test('a pack is installed once downloaded and written: the pack and VAD, by their documents', async() => {
    const tinyasr = await load();
    expect(await tinyasr.isTinyAsrInstalled('fa')).toBe(false);
    expect(await tinyasr.getTinyAsrModelStatus('fa')).toBe('missing');
    expect(await tinyasr.getDownloadBytes('fa')).toBe(FA + VAD);

    const progress: [number, number][] = [];
    await tinyasr.installTinyAsr('fa', {onProgress: (loaded, total) => progress.push([loaded, total])});

    expect(env.downloaded.sort()).toEqual(['fa1', 'vad1']);
    expect(stored()).toEqual(['fa1', 'vad1']);
    expect(await tinyasr.isTinyAsrInstalled('fa')).toBe(true);
    expect(await tinyasr.getInstalledTinyAsrModels()).toEqual(['fa']);
    expect(await tinyasr.getTinyAsrModelStatus('fa')).toBe('installed');
    expect(await tinyasr.getDownloadBytes('fa')).toBe(0);
    expect((await tinyasr.getTinyAsrModelsOverview()).anyInstalled).toBe(true);
    expect(progress[0]).toEqual([0, FA + VAD]);
    expect(progress[progress.length - 1]).toEqual([FA + VAD, FA + VAD]);

    const later = await load();
    expect(await later.isTinyAsrInstalled('fa')).toBe(true);
  });

  test('a second pack needs only itself and tinylid, VAD being there', async() => {
    const tinyasr = await load();
    await tinyasr.installTinyAsr('fa');
    expect(await tinyasr.getDownloadBytes('en-ru-uk')).toBe(RU + LID);
    env.downloaded = [];
    await tinyasr.installTinyAsr('en-ru-uk');
    expect(env.downloaded.sort()).toEqual(['lid1', 'ru1']);
    expect(await tinyasr.getInstalledTinyAsrModels()).toEqual(['en-ru-uk', 'fa']);
  });

  test('the first pack of several languages brings tinylid with it; one of a single language does not', async() => {
    const tinyasr = await load();
    expect(await tinyasr.getDownloadBytes('en-ru-uk')).toBe(RU + VAD + LID);
    expect(await tinyasr.getDownloadBytes('fa')).toBe(FA + VAD);
    await tinyasr.installTinyAsr('en-ru-uk');
    expect(env.downloaded.sort()).toEqual(['lid1', 'ru1', 'vad1']);
  });

  test('a document sent raw, not gzip, is taken too', async() => {
    env.serve.fa1 = {raw: true};
    const tinyasr = await load();
    await tinyasr.installTinyAsr('fa');
    const {readInstalledFile} = await import('@lib/dictation/tinyasr/modelStore');
    expect((await readInstalledFile('fa')).file).toMatchObject({documentId: 'fa1', gzip: false, bytes: FA});
    expect((await readInstalledFile('silero-vad')).file).toMatchObject({documentId: 'vad1', gzip: true});
  });

  test.each<[string, typeof env.serve[string]]>([
    ['cut short', {bytes: 10}],
    ['longer than the list says', {bytes: FA + 10}],
    ['failing', {fail: true}]
  ])('a download %s leaves the pack not installed', async(_, how) => {
    env.serve.fa1 = how;
    const tinyasr = await load();
    await expect(tinyasr.installTinyAsr('fa')).rejects.toBeTruthy();
    expect(stored()).not.toContain('fa1');
    expect(await tinyasr.isTinyAsrInstalled('fa')).toBe(false);
    expect(await tinyasr.getDownloadBytes('fa')).toBeGreaterThanOrEqual(FA);
  });

  test('a failed download has the list asked for anew for the next attempt', async() => {
    env.serve.fa1 = {fail: true};
    const tinyasr = await load();
    await expect(tinyasr.installTinyAsr('fa')).rejects.toBeTruthy();
    expect(env.getTranscriptionModels).toHaveBeenCalledWith(9, true);
  });

  test('a document the account no longer finds in the list is not downloaded, and the list is asked for anew', async() => {
    env.serve.fa1 = {gone: true};
    const tinyasr = await load();
    await expect(tinyasr.installTinyAsr('fa')).rejects.toBeTruthy();
    expect(env.downloaded).not.toContain('fa1');
    expect(env.getTranscriptionModels).toHaveBeenCalledWith(9, true);
  });

  test('a cancelled download leaves nothing of the pack, rejects with an AbortError and calls the transfer off', async() => {
    env.serve.fa1 = {hang: true};
    const tinyasr = await load();
    const controller = new AbortController();
    const install = tinyasr.installTinyAsr('fa', {
      signal: controller.signal,
      onProgress: (loaded) => loaded > 0 && controller.abort()
    });
    await expect(install).rejects.toMatchObject({name: 'AbortError'});
    expect(env.cancelled).toContain(env.fileNames.fa1);
    expect(stored()).not.toContain('fa1');
    expect(await tinyasr.isTinyAsrInstalled('fa')).toBe(false);
  });

  test('a new document of an installed line: usable, reported as an update; the old one serves until the new one is written', async() => {
    const tinyasr = await load();
    await tinyasr.installTinyAsr('fa');
    keepList(LIST.map((item) => item.documentId === 'fa1' ? entry('fa2', ['fa'], FA + 1) : item));
    const updated = await load();
    expect(await updated.isTinyAsrInstalled('fa')).toBe(true);
    expect(await updated.getTinyAsrModelStatus('fa')).toBe('update');
    expect(await updated.getDownloadBytes('fa')).toBe(FA + 1);

    const {readInstalledFile} = await import('@lib/dictation/tinyasr/modelStore');
    expect((await readInstalledFile('fa')).file.documentId).toBe('fa1');

    env.serve.fa2 = {bytes: 3};
    await expect(updated.installTinyAsr('fa')).rejects.toBeTruthy();
    expect(stored()).toEqual(['fa1', 'vad1']);
    expect((await readInstalledFile('fa')).file.documentId).toBe('fa1');

    delete env.serve.fa2;
    const cache = cacheStorage.stores.get('tinyasr-models');
    const put = vi.spyOn(cache, 'put');
    const remove = vi.spyOn(cache, 'delete');
    await updated.installTinyAsr('fa');
    const order = (spy: typeof put | typeof remove, is: (url: string) => boolean) => spy.mock.invocationCallOrder[
      spy.mock.calls.findIndex(([request]) => is(typeof(request) === 'string' ? request : request.url))
    ];
    const ofDocument = (documentId: string) => (url: string) => isDocumentKey(url, documentId);
    expect(order(put, ofDocument('fa2'))).toBeLessThan(order(remove, ofDocument('fa1')));
    expect(order(put, (url) => url === 'https://tinyasr.invalid/manifest.json')).toBeLessThan(order(remove, ofDocument('fa1')));
    expect(stored()).toEqual(['fa2', 'vad1']);
    expect((await readInstalledFile('fa')).file.documentId).toBe('fa2');
    expect(await updated.getTinyAsrModelStatus('fa')).toBe('installed');
  });

  test('an update cancelled while the store checks what it is about to publish: not published, the old document serves on', async() => {
    const tinyasr = await load();
    await tinyasr.installTinyAsr('fa');
    keepList(LIST.map((item) => item.documentId === 'fa1' ? entry('fa2', ['fa'], FA + 1) : item));
    const updated = await load();
    const controller = new AbortController();
    const match = FakeCache.prototype.match;
    const spy = vi.spyOn(FakeCache.prototype, 'match').mockImplementation(async function(this: FakeCache, url: string) {
      const found = await match.call(this, url);
      if(isDocumentKey(url, 'fa2')) controller.abort();
      return found;
    });
    try {
      const install = updated.installTinyAsr('fa', {signal: controller.signal});
      await expect(install).rejects.toMatchObject({name: 'AbortError'});
      await flush();
    } finally {
      spy.mockRestore();
    }

    const {readInstalledFile} = await import('@lib/dictation/tinyasr/modelStore');
    expect((await readInstalledFile('fa')).file.documentId).toBe('fa1');
    expect(stored()).toEqual(['fa1', 'vad1']);
    expect(await unreferenced()).toEqual([]);
  });

  test('a document the list replaced while it downloaded, done after the new one was installed: discarded, the new one stays', async() => {
    env.serve.fa1 = {hang: true};
    const tinyasr = await load();
    const outdated = tinyasr.installTinyAsr('fa');
    outdated.catch(() => {});
    await vi.waitFor(() => expect(env.releases.has('fa1')).toBe(true));

    keepList(LIST.map((item) => item.documentId === 'fa1' ? entry('fa2', ['fa'], FA + 1) : item));
    const other = await load();
    await other.installTinyAsr('fa');
    const {readInstalledFile} = await import('@lib/dictation/tinyasr/modelStore');
    expect((await readInstalledFile('fa')).file.documentId).toBe('fa2');

    env.releases.get('fa1')();
    await expect(outdated).rejects.toBeTruthy();
    expect((await readInstalledFile('fa')).file.documentId).toBe('fa2');
    expect(stored()).toEqual(['fa2', 'vad1']);
    expect(await other.getTinyAsrModelStatus('fa')).toBe('installed');
  });

  test('a reader that read the manifest just before an update swapped it reads it again, and gets the new document', async() => {
    const tinyasr = await load();
    await tinyasr.installTinyAsr('fa');
    keepList(LIST.map((item) => item.documentId === 'fa1' ? entry('fa2', ['fa'], FA + 1) : item));
    const updated = await load();
    const {readInstalledFile} = await import('@lib/dictation/tinyasr/modelStore');
    const cache = cacheStorage.stores.get('tinyasr-models');
    const match = cache.match.bind(cache);
    let swapped = false;
    vi.spyOn(cache, 'match').mockImplementation(async(url: string) => {
      if(isDocumentKey(url, 'fa1') && !swapped) {
        swapped = true;
        await updated.installTinyAsr('fa');
      }

      return match(url);
    });
    expect((await readInstalledFile('fa')).file.documentId).toBe('fa2');
  });

  test('Delete All Languages takes every file with it', async() => {
    const tinyasr = await load();
    await tinyasr.installTinyAsr('fa');
    localStorage.setItem('tweb-tinyasr-spoken', 'ru');
    await tinyasr.deleteAllTinyAsrModels();
    expect(await tinyasr.isTinyAsrInstalled('fa')).toBe(false);
    expect((await tinyasr.getTinyAsrModelsOverview()).anyInstalled).toBe(false);
    expect(tinyasr.getLastSpokenLanguage()).toBe('');
  });

  test('Delete All Languages while a download is going: it is called off, and nothing of it comes back', async() => {
    env.serve.fa1 = {hang: true};
    const tinyasr = await load();
    const install = tinyasr.installTinyAsr('fa');
    install.catch(() => {});
    await vi.waitFor(() => expect(env.fileNames.fa1).toBeDefined());
    await tinyasr.deleteAllTinyAsrModels();
    await expect(install).rejects.toMatchObject({name: 'AbortError'});
    await flush();
    expect(stored()).toEqual([]);
    expect((await tinyasr.getTinyAsrModelsOverview()).anyInstalled).toBe(false);
  });

  test('a session\'s download is told as it starts and ends, and Delete All Languages calls it off', async() => {
    env.serve.fa1 = {hang: true};
    const tinyasr = await load();
    const {onTinyAsrDownloadsChange, isTinyAsrDownloading} = await transfers();
    const changes = vi.fn();
    onTinyAsrDownloadsChange(changes);
    expect(isTinyAsrDownloading()).toBe(false);
    const session = tinyasr.ensureTinyAsrSessionModels(['fa'], {explicit: true});
    session.catch(() => {});
    await vi.waitFor(() => expect(env.fileNames.fa1).toBeDefined());
    expect(isTinyAsrDownloading()).toBe(true);
    expect(changes).toHaveBeenCalled();
    changes.mockClear();

    await tinyasr.deleteAllTinyAsrModels();
    await expect(session).rejects.toMatchObject({name: 'AbortError'});
    expect(isTinyAsrDownloading()).toBe(false);
    expect(changes).toHaveBeenCalled();
  });

  test('an install\'s bytes moving are told apart from its start and end: only those change what a retry is asked of', async() => {
    const {onTinyAsrDownloadsChange, onTinyAsrDownloadsProgress, shareTinyAsrTransfer} = await transfers();
    const changes = vi.fn();
    const progress = vi.fn();
    onTinyAsrDownloadsChange(changes);
    onTinyAsrDownloadsProgress(progress);
    let report: (loaded: number, total: number) => void;
    let finish: () => void;
    const done = shareTinyAsrTransfer({kind: 'install', modelId: 'fa', missingOnly: false, owner: {}}, (transfer) => {
      report = transfer.report;
      return new Promise((resolve) => finish = resolve);
    });
    expect(changes).toHaveBeenCalledTimes(1);
    report(1, 2);
    report(2, 2);
    expect(progress).toHaveBeenCalledTimes(2);
    expect(changes).toHaveBeenCalledTimes(1);
    finish();
    await done;
    expect(changes).toHaveBeenCalledTimes(2);
  });

  test('what a retry is asked of hears of installs starting and ending, never of a file\'s own transfer, failed or not', async() => {
    const {onTinyAsrInstallsChange, onTinyAsrDownloadsChange, shareTinyAsrTransfer} = await transfers();
    const installs = vi.fn();
    const changes = vi.fn();
    onTinyAsrInstallsChange(installs);
    onTinyAsrDownloadsChange(changes);
    const owner = {};
    const failed = shareTinyAsrTransfer({kind: 'file', documentId: 'doc', owner}, async() => {
      throw new Error('network');
    });
    await expect(failed).rejects.toThrow('network');
    let finish: () => void;
    const file = shareTinyAsrTransfer({kind: 'file', documentId: 'doc2', owner}, () => new Promise((resolve) => finish = resolve));
    finish();
    await file;
    expect(changes).toHaveBeenCalledTimes(4);
    expect(installs).not.toHaveBeenCalled();

    let finishInstall: () => void;
    const install = shareTinyAsrTransfer({kind: 'install', modelId: 'fa', missingOnly: false, owner}, () => new Promise((resolve) => finishInstall = resolve));
    expect(installs).toHaveBeenCalledTimes(1);
    finishInstall();
    await install;
    expect(installs).toHaveBeenCalledTimes(2);
  });

  test('a file\'s bytes moving wake no one shown progress: the install it is part of reports them, once a tick', async() => {
    const {onTinyAsrDownloadsProgress, shareTinyAsrTransfer} = await transfers();
    const progress = vi.fn();
    onTinyAsrDownloadsProgress(progress);
    let finish: () => void;
    const owner = {};
    const done = shareTinyAsrTransfer({kind: 'install', modelId: 'fa', missingOnly: false, owner}, (install) => shareTinyAsrTransfer(
      {kind: 'file', documentId: 'doc', owner},
      (file) => {
        file.report(1, 2);
        return new Promise((resolve) => finish = resolve);
      },
      {onProgress: install.report}
    ));
    await vi.waitFor(() => expect(finish).toBeDefined());
    expect(progress).toHaveBeenCalledTimes(1);
    finish();
    await done;
  });

  test('Settings\' Download of a pack a session is downloading joins its transfer, and goes on when the session is left', async() => {
    env.serve.fa1 = {hang: true};
    const tinyasr = await load();
    const {downloadDictationModel, getDictationModelDownload} = await modelDownloads();
    const session = new AbortController();
    const ready = tinyasr.ensureTinyAsrSessionModels(['fa'], {explicit: true, signal: session.signal});
    ready.catch(() => {});
    await vi.waitFor(() => expect(env.releases.has('fa1')).toBe(true));
    const progress: [number, number][] = [];
    const install = downloadDictationModel('fa', {manual: true, onProgress: (loaded, total) => progress.push([loaded, total])});
    await vi.waitFor(() => expect(progress.length).toBeGreaterThan(0));
    // * VAD came with the session: the install needs only the pack
    expect(getDictationModelDownload('fa').total).toBe(FA);

    session.abort();
    await expect(ready).rejects.toMatchObject({name: 'AbortError'});
    expect(env.cancelled).toEqual([]);
    env.releases.get('fa1')();
    await install;
    expect(env.downloaded.filter((id) => id === 'fa1')).toHaveLength(1);
    expect(progress[progress.length - 1]).toEqual([FA, FA]);
    expect(await tinyasr.isTinyAsrInstalled('fa')).toBe(true);
    expect(getDictationModelDownload('fa')).toBeUndefined();
  });

  test('a waiter that leaves a shared download calls off only its own wait', async() => {
    env.serve.fa1 = {hang: true};
    const tinyasr = await load();
    const left = new AbortController();
    const leaving = tinyasr.installTinyAsr('fa', {signal: left.signal});
    const staying = tinyasr.installTinyAsr('fa', {signal: new AbortController().signal});
    await vi.waitFor(() => expect(env.releases.has('fa1')).toBe(true));
    left.abort();
    await expect(leaving).rejects.toMatchObject({name: 'AbortError'});
    expect(env.cancelled).toEqual([]);
    env.releases.get('fa1')();
    await staying;
    expect(env.downloaded.filter((id) => id === 'fa1')).toHaveLength(1);
    expect(await tinyasr.isTinyAsrInstalled('fa')).toBe(true);
  });

  test('Delete All Languages after an install was asked for, before its download began: it does not begin', async() => {
    const tinyasr = await load();
    const install = tinyasr.installTinyAsr('fa');
    install.catch(() => {});
    await tinyasr.deleteAllTinyAsrModels();
    await expect(install).rejects.toMatchObject({name: 'AbortError'});
    expect(env.downloaded).toEqual([]);
    expect(stored()).toEqual([]);
  });

  async function expectDeleteDuringWrite(installer: Tab, deleter: Tab) {
    const put = FakeCache.prototype.put;
    let cleared: Promise<void>;
    const spy = vi.spyOn(FakeCache.prototype, 'put').mockImplementation(async function(this: FakeCache, url: string, response: Response) {
      if(url.startsWith(DOC) && !cleared) cleared = deleter.deleteAllTinyAsrModels();
      await put.call(this, url, response);
    });
    try {
      await expect(installer.installTinyAsr('fa')).rejects.toMatchObject({name: 'AbortError'});
      await cleared;
      await flush();
      expect(stored()).toEqual([]);
      expect((await installer.getTinyAsrModelsOverview()).anyInstalled).toBe(false);
    } finally {
      spy.mockRestore();
    }
  }

  test('Delete All Languages while a downloaded file is being written: it is not written after it', async() => {
    const tinyasr = await load();
    await expectDeleteDuringWrite(tinyasr, tinyasr);
  });

  describe('Delete All Languages in another tab', () => {
    test('an install asked for here, before its first file began: called off as it is heard of, nothing downloads', async() => {
      const other = await load();
      await load();
      const {downloadDictationModel} = await modelDownloads();
      const {isTinyAsrDownloading} = await transfers();
      // * the install's first look at the device waits until the other tab's clear has been heard of
      const open = cacheStorage.open.bind(cacheStorage);
      let heard: () => void;
      const gate = new Promise<void>((resolve) => heard = resolve);
      vi.spyOn(cacheStorage, 'open').mockImplementationOnce(async(name) => {
        await gate;
        return open(name);
      });
      const install = downloadDictationModel('fa', {manual: true});
      install.catch(() => {});
      expect(isTinyAsrDownloading()).toBe(true);
      await other.deleteAllTinyAsrModels();
      await vi.waitFor(() => expect(isTinyAsrDownloading()).toBe(false));
      heard();
      await expect(install).rejects.toMatchObject({name: 'AbortError'});
      await flush();
      expect(env.downloaded).toEqual([]);
      expect(stored()).toEqual([]);
    });

    test('while this tab downloads: the download is called off, and nothing of it comes back', async() => {
      env.serve.fa1 = {hang: true};
      const tab = await load();
      const other = await load();
      const install = tab.installTinyAsr('fa');
      install.catch(() => {});
      await vi.waitFor(() => expect(env.fileNames.fa1).toBeDefined());
      await other.deleteAllTinyAsrModels();
      await expect(install).rejects.toMatchObject({name: 'AbortError'});
      await flush();
      expect(stored()).toEqual([]);
      expect((await tab.getTinyAsrModelsOverview()).anyInstalled).toBe(false);
    });

    test('unheard of (no channel between tabs): what this tab downloaded is not written after it', async() => {
      vi.stubGlobal('BroadcastChannel', undefined);
      const tab = await load();
      const other = await load();
      await expectDeleteDuringWrite(tab, other);

      env.downloaded = [];
      await tab.installTinyAsr('fa');
      expect(stored()).toEqual(['fa1', 'vad1']);
    });
  });

  test('another tab is told when one installs or deletes languages: what is on the device changed', async() => {
    const tab = await load();
    const other = await load();
    const told = vi.fn();
    const stop = tab.onTinyAsrStoreChange(told);
    try {
      await other.installTinyAsr('fa');
      await vi.waitFor(() => expect(told).toHaveBeenCalled());
      told.mockClear();
      await other.deleteAllTinyAsrModels();
      await vi.waitFor(() => expect(told).toHaveBeenCalled());
      expect((await tab.getTinyAsrModelsOverview()).anyInstalled).toBe(false);
    } finally {
      stop();
    }
  });

  // * a BroadcastChannel does not deliver to its sender
  test('the tab that installs or deletes languages is told as well, not only the others', async() => {
    const tab = await load();
    const told = vi.fn();
    const stop = tab.onTinyAsrStoreChange(told);
    try {
      await tab.installTinyAsr('fa');
      expect(told).toHaveBeenCalled();
      told.mockClear();
      await tab.deleteAllTinyAsrModels();
      expect(told).toHaveBeenCalled();
    } finally {
      stop();
    }
  });

  test('a tab cancelling while its bytes are written never takes the file another tab installed meanwhile', async() => {
    const late = await load();
    const early = await load();
    const put = FakeCache.prototype.put;
    let release: () => void;
    let hung = false;
    const spy = vi.spyOn(FakeCache.prototype, 'put').mockImplementation(async function(this: FakeCache, url: string, response: Response) {
      if(!hung && url.includes('fa1')) {
        hung = true;
        await new Promise<void>((resolve) => release = resolve);
      }

      await put.call(this, url, response);
    });
    try {
      const controller = new AbortController();
      const cancelled = late.installTinyAsr('fa', {signal: controller.signal});
      cancelled.catch(() => {});
      await vi.waitFor(() => expect(hung).toBe(true));
      await early.installTinyAsr('fa');
      expect(await early.isTinyAsrInstalled('fa')).toBe(true);
      controller.abort();
      release();
      await expect(cancelled).rejects.toMatchObject({name: 'AbortError'});
      await flush();
      expect(stored()).toEqual(['fa1', 'vad1']);
      expect(await early.isTinyAsrInstalled('fa')).toBe(true);
      expect(await unreferenced()).toEqual([]);
    } finally {
      spy.mockRestore();
    }
  });

  test('a download is published where it was written, never copied: room for one copy of the pack is enough', async() => {
    const put = FakeCache.prototype.put;
    const spy = vi.spyOn(FakeCache.prototype, 'put').mockImplementation(async function(this: FakeCache, url: string, response: Response) {
      const body = await response.clone().arrayBuffer();
      let used = 0;
      for(const entry of this.entries.values()) used += (await entry.clone().arrayBuffer()).byteLength;
      if(used + body.byteLength > FA + VAD + 1024) throw new DOMException('quota', 'QuotaExceededError');
      await put.call(this, url, response);
    });
    try {
      const tinyasr = await load();
      await tinyasr.installTinyAsr('fa');
      expect(await tinyasr.isTinyAsrInstalled('fa')).toBe(true);
      expect(stored()).toEqual(['fa1', 'vad1']);
      expect(await unreferenced()).toEqual([]);
    } finally {
      spy.mockRestore();
    }
  });

  test('a manifest that cannot be written publishes nothing, and the downloaded bytes go with it', async() => {
    const put = FakeCache.prototype.put;
    const spy = vi.spyOn(FakeCache.prototype, 'put').mockImplementation(async function(this: FakeCache, url: string, response: Response) {
      if(url.endsWith('manifest.json')) throw new DOMException('quota', 'QuotaExceededError');
      await put.call(this, url, response);
    });
    try {
      const tinyasr = await load();
      await expect(tinyasr.installTinyAsr('fa')).rejects.toMatchObject({name: 'QuotaExceededError'});
      expect(stored()).toEqual([]);
    } finally {
      spy.mockRestore();
    }
  });

  test('bytes written to a cache deleted before they are published are written again, not published missing', async() => {
    const put = FakeCache.prototype.put;
    let deleted = false;
    const spy = vi.spyOn(FakeCache.prototype, 'put').mockImplementation(async function(this: FakeCache, url: string, response: Response) {
      await put.call(this, url, response);
      if(!deleted && isDocumentKey(url, 'fa1')) {
        deleted = true;
        await cacheStorage.delete('tinyasr-models');
      }
    });
    try {
      const tinyasr = await load();
      await tinyasr.installTinyAsr('fa');
      expect(deleted).toBe(true);
      expect(await tinyasr.isTinyAsrInstalled('fa')).toBe(true);
      expect(stored()).toContain('fa1');
      expect(await unreferenced()).toEqual([]);
    } finally {
      spy.mockRestore();
    }
  });

  test('a download of one account session is never joined by another\'s: the account the tab switched to downloads by itself', async() => {
    env.serve.fa1 = {hang: true};
    const tinyasr = await load();
    const first = tinyasr.installTinyAsr('fa');
    first.catch(() => {});
    await vi.waitFor(() => expect(env.releases.has('fa1')).toBe(true));
    env.account = 'b';
    const second = tinyasr.installTinyAsr('fa');
    await vi.waitFor(() => expect(env.downloaded.filter((id) => id === 'fa1')).toHaveLength(2));
    env.releases.get('fa1')();
    await second;
    expect(await tinyasr.isTinyAsrInstalled('fa')).toBe(true);
  });

  test('staged bytes a tab left behind a day ago go as the cache is opened; a download going now keeps its own', async() => {
    const cache = await cacheStorage.open('tinyasr-models');
    const old = `${DOC}fa1/${Date.now() - 25 * 3600e3}/x`;
    const going = `${DOC}fa1/${Date.now() - 60e3}/y`;
    const serving = `${DOC}vad1/${Date.now() - 25 * 3600e3}/z`;
    [old, going, serving].forEach((url) => cache.entries.set(url, new Response(new Uint8Array(4))));
    cache.entries.set('https://tinyasr.invalid/manifest.json', new Response(JSON.stringify({lines: {
      'silero-vad': {documentId: 'vad1', key: serving, bytes: 4, gzip: true, languages: ['silero-vad']}
    }})));
    const tinyasr = await load();
    await tinyasr.getTinyAsrModelsOverview();
    expect(cache.entries.has(old)).toBe(false);
    expect(cache.entries.has(going)).toBe(true);
    expect(cache.entries.has(serving)).toBe(true);
  });

  test('the settings read what is on the device once for every pack, not once per pack and question', async() => {
    const packs = Array.from({length: 20}, (_, i) => entry('pack' + i, ['l' + i], 10 + i));
    keepList([entry('lid1', ['tinylid'], LID), entry('vad1', ['silero-vad'], VAD), ...packs]);
    const tinyasr = await load();
    for(let i = 0; i < 20; ++i) await tinyasr.installTinyAsr('l' + i);

    const match = vi.spyOn(FakeCache.prototype, 'match');
    try {
      await Promise.all([
        ...tinyasr.getTinyAsrModels().flatMap((model) => [tinyasr.getTinyAsrModelStatus(model.id), tinyasr.getDownloadBytes(model.id)]),
        tinyasr.getInstalledTinyAsrModels()
      ]);
      const before = match.mock.calls.length;
      match.mockClear();

      const overview = await tinyasr.getTinyAsrModelsOverview();
      const after = match.mock.calls.length;
      expect(overview.anyInstalled).toBe(true);
      expect(overview.models).toHaveLength(20);
      expect(overview.models.every(({status, bytes}) => status === 'installed' && bytes === 0)).toBe(true);
      expect(before).toBe(41 * (22 + 1));
      expect(after).toBe(22 + 1);
    } finally {
      match.mockRestore();
    }
  });

  test('a pack asked for by hand is remembered as such until Delete All Languages', async() => {
    const tinyasr = await load();
    tinyasr.markTinyAsrModelManual('fa');
    tinyasr.markTinyAsrModelManual('fa');
    expect(tinyasr.getManualTinyAsrModels()).toEqual(['fa']);
    await tinyasr.deleteAllTinyAsrModels();
    expect(tinyasr.getManualTinyAsrModels()).toEqual([]);
  });

  describe('readiness for a session', () => {
    test('a missing pack on the person\'s own action downloads on any network, automatic download off', async() => {
      env.settings.autoDownloadNew.pFlags = {disabled: true};
      setConnection({type: 'cellular', saveData: true});
      const tinyasr = await load();
      const progress: number[] = [];
      expect(await tinyasr.ensureTinyAsrModels(['fa'], {explicit: true, lid: false, onProgress: (loaded) => progress.push(loaded)})).toBe('ready');
      expect(env.downloaded.sort()).toEqual(['fa1', 'vad1']);
      expect(progress[progress.length - 1]).toBe(FA + VAD);
    });

    test('a missing pack needed by itself waits for automatic download: off, or the data saver on, it is not allowed', async() => {
      env.settings.autoDownloadNew.pFlags = {disabled: true};
      let tinyasr = await load();
      expect(await tinyasr.ensureTinyAsrModels(['fa'], {explicit: false, lid: false})).toBe('not-allowed');
      env.settings.autoDownloadNew.pFlags = {};
      setConnection({saveData: true});
      tinyasr = await load();
      expect(await tinyasr.ensureTinyAsrModels(['fa'], {explicit: false, lid: false})).toBe('not-allowed');
      expect(env.downloaded).toEqual([]);
    });

    test('a missing pack needed by itself downloads with automatic download on, on any network', async() => {
      setConnection({type: 'cellular'});
      const tinyasr = await load();
      expect(await tinyasr.ensureTinyAsrModels(['fa-IR'], {explicit: false, lid: false})).toBe('ready');
      expect(await tinyasr.isTinyAsrInstalled('fa')).toBe(true);
    });

    test('nothing to recognise it with: unavailable', async() => {
      const tinyasr = await load();
      expect(await tinyasr.ensureTinyAsrModels(['ja'], {explicit: true, lid: false})).toBe('unavailable');
      keepList([]);
      const empty = await load();
      expect(await empty.ensureTinyAsrModels(['fa'], {explicit: true, lid: false})).toBe('unavailable');
      expect(env.downloaded).toEqual([]);
    });

    test('the packs the plan chose are readied, never the default pack of their languages', async() => {
      keepList([...LIST, entry('enfa1', ['en', 'fa'], FA)]);
      let tinyasr = await load();
      await tinyasr.installTinyAsr('en-fa');
      env.settings.autoDownloadNew.pFlags = {disabled: true};
      env.downloaded = [];
      tinyasr = await load();
      expect(await tinyasr.ensureTinyAsrModels(['en'], {modelIds: ['en-fa'], explicit: false, lid: false})).toBe('ready');
      expect(env.downloaded).toEqual([]);
      expect(await tinyasr.ensureTinyAsrModels(['en'], {modelIds: ['gone'], explicit: true, lid: false})).toBe('unavailable');
    });

    test('a plan with languages to tell apart brings tinylid, of one pack too; one without does not', async() => {
      const tinyasr = await load();
      expect(await tinyasr.ensureTinyAsrModels(['fa'], {explicit: true, lid: false})).toBe('ready');
      expect(env.downloaded.sort()).toEqual(['fa1', 'vad1']);
      expect(await tinyasr.ensureTinyAsrModels(['en', 'ru', 'uk'], {explicit: true, lid: true})).toBe('ready');
      expect(env.downloaded.sort()).toEqual(['fa1', 'lid1', 'ru1', 'vad1']);
    });

    test('a file\'s tinylid model that fails or stalls holds nothing: its own models ready, it goes without detection', async() => {
      env.serve.lid1 = {fail: true};
      let tinyasr = await load();
      expect(await tinyasr.ensureTinyAsrModels(['en', 'ru', 'uk'], {explicit: true, lid: true})).toBe('ready');
      expect(await tinyasr.isTinyAsrInstalled('en-ru-uk')).toBe(true);

      vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']});
      try {
        env.serve.lid1 = {hang: true};
        env.downloaded = [];
        tinyasr = await load();
        let status: string;
        tinyasr.ensureTinyAsrModels(['en', 'ru', 'uk'], {explicit: true, lid: true}).then((value) => status = value);
        // * (not vi.waitFor, which moves the faked clock)
        while(!env.downloaded.length) await new Promise((resolve) => setImmediate(resolve));
        expect(env.downloaded).toEqual(['lid1']);
        await vi.advanceTimersByTimeAsync(tinyasr.TINYASR_FILE_LID_WAIT - 1);
        expect(status).toBeUndefined();
        await vi.advanceTimersByTimeAsync(1);
        expect(status).toBe('ready');
      } finally {
        vi.useRealTimers();
      }
    });

    test('tinylid\'s model coming after the file stopped waiting for it reports no progress to the file any more', async() => {
      vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']});
      try {
        env.serve.lid1 = {hang: true};
        const tinyasr = await load();
        const progress: number[] = [];
        let status: string;
        tinyasr.ensureTinyAsrModels(['en', 'ru', 'uk'], {explicit: true, lid: true, onProgress: (loaded) => progress.push(loaded)})
        .then((value) => status = value);
        while(!env.releases.has('lid1')) await new Promise((resolve) => setImmediate(resolve));
        await vi.advanceTimersByTimeAsync(tinyasr.TINYASR_FILE_LID_WAIT);
        expect(status).toBe('ready');
        const told = progress.length;
        env.releases.get('lid1')();
        await vi.waitFor(() => expect(env.downloaded).toContain('lid1'));
        for(let i = 0; i < 10; ++i) await new Promise((resolve) => setImmediate(resolve));
        expect(progress).toHaveLength(told);
      } finally {
        vi.useRealTimers();
      }
    });

    test('tinylid\'s model missing alone never makes a file not allowed: it goes without detection', async() => {
      let tinyasr = await load();
      await tinyasr.installTinyAsr('en-ru-uk', {missingOnly: true});
      env.settings.autoDownloadNew.pFlags = {disabled: true};
      env.downloaded = [];
      tinyasr = await load();
      expect(await tinyasr.ensureTinyAsrModels(['en', 'ru', 'uk'], {explicit: false, lid: true})).toBe('ready');
      expect(env.downloaded).toEqual([]);
    });

    test('what an install or a session downloads goes through the account it started in, the tab switched meanwhile', async() => {
      const tinyasr = await load();
      const ready = tinyasr.ensureTinyAsrModels(['fa'], {explicit: true, lid: false});
      env.account = 'b';
      expect(await ready).toBe('ready');
      env.account = 'a';
      const installed = tinyasr.installTinyAsr('en-ru-uk');
      env.account = 'b';
      await installed;
      expect(env.downloaded.sort()).toEqual(['fa1', 'lid1', 'ru1', 'vad1']);
      expect(env.boundIn.length).toBeGreaterThanOrEqual(2);
      expect([...new Set(env.boundIn)]).toEqual(['a']);
    });

    test('an install handed an account session\'s managers downloads through them, whichever account the tab shows', async() => {
      const tinyasr = await load();
      const {bindManagersToSession} = await import('@lib/accounts/bindManagersToAccount');
      const {default: rootScope} = await import('@lib/rootScope');
      const managers = bindManagersToSession(rootScope.managers);
      env.account = 'b';
      env.boundIn = [];
      await tinyasr.installTinyAsr('fa', {managers});
      expect(env.downloaded.sort()).toEqual(['fa1', 'vad1']);
      expect(env.boundIn).toEqual([]);
    });

    test.each<[string, typeof env.serve[string]]>([
      ['failed', {fail: true}],
      ['is no longer listed', {gone: true}]
    ])('a download of an account session that %s asks for the list again through that session, never the one the tab switched to', async(_, how) => {
      const tinyasr = await load();
      const {bindManagersToSession} = await import('@lib/accounts/bindManagersToAccount');
      const {default: rootScope} = await import('@lib/rootScope');
      const managers = bindManagersToSession(rootScope.managers);
      env.serve.fa1 = how;
      env.account = 'b';
      env.boundIn = [];
      env.getTranscriptionModels.mockClear();
      await expect(tinyasr.installTinyAsr('fa', {managers})).rejects.toBeTruthy();
      await vi.waitFor(() => expect(env.getTranscriptionModels).toHaveBeenCalled());
      expect(env.boundIn).toEqual([]);
    });

    const installOld = async() => {
      const tinyasr = await load();
      await tinyasr.installTinyAsr('fa');
      keepList(LIST.map((item) => item.documentId === 'fa1' ? entry('fa2', ['fa'], FA) : item));
      env.downloaded = [];
      return load();
    };

    test('an installed pack with a new document is ready at once and updates by itself over Wi-Fi-like connections', async() => {
      setConnection({type: 'wifi'});
      const tinyasr = await installOld();
      expect(await tinyasr.ensureTinyAsrModels(['fa'], {explicit: false, lid: false})).toBe('ready');
      await vi.waitFor(async() => expect(await tinyasr.getTinyAsrModelStatus('fa')).toBe('installed'));
      expect(env.downloaded).toEqual(['fa2']);
    });

    test('an update going by itself is joined by the settings\' Download: the new document downloads once', async() => {
      setConnection({type: 'wifi'});
      const tinyasr = await installOld();
      env.serve.fa2 = {hang: true};
      expect(await tinyasr.ensureTinyAsrModels(['fa'], {explicit: false, lid: false})).toBe('ready');
      await vi.waitFor(() => expect(env.releases.has('fa2')).toBe(true));
      const install = tinyasr.installTinyAsr('fa');
      await flush();
      env.releases.get('fa2')();
      await install;
      expect(env.downloaded).toEqual(['fa2']);
      expect(await tinyasr.getTinyAsrModelStatus('fa')).toBe('installed');
    });

    test('a file\'s progress counts its pack, VAD and tinylid once each', async() => {
      const tinyasr = await load();
      const progress: [number, number][] = [];
      expect(await tinyasr.ensureTinyAsrModels(['en', 'ru', 'uk'], {
        explicit: true,
        lid: true,
        onProgress: (loaded, total) => progress.push([loaded, total])
      })).toBe('ready');
      expect(progress.every(([loaded, total]) => loaded <= total && total <= RU + VAD + LID)).toBe(true);
      expect(progress[progress.length - 1]).toEqual([RU + VAD + LID, RU + VAD + LID]);
    });

    test('an update waits for Wi-Fi: on cellular the older document goes on serving, Update offered', async() => {
      const tinyasr = await installOld();
      setConnection({type: 'cellular'});
      expect(await tinyasr.ensureTinyAsrModels(['fa'], {explicit: true, lid: false})).toBe('ready');
      await flush();
      expect(env.downloaded).toEqual([]);
      expect(await tinyasr.getTinyAsrModelStatus('fa')).toBe('update');
    });

    test('an update waits for automatic download to be on', async() => {
      const tinyasr = await installOld();
      env.settings.autoDownloadNew.pFlags = {disabled: true};
      expect(await tinyasr.ensureTinyAsrModels(['fa'], {explicit: false, lid: false})).toBe('ready');
      await flush();
      expect(env.downloaded).toEqual([]);
    });

    test('an update starts by itself at most once a day', async() => {
      vi.useFakeTimers({toFake: ['Date']});
      try {
        const tinyasr = await installOld();
        env.serve.fa2 = {fail: true};
        await tinyasr.ensureTinyAsrModels(['fa'], {explicit: false, lid: false});
        await vi.waitFor(() => expect(env.downloaded).toEqual(['fa2']));
        await tinyasr.ensureTinyAsrModels(['fa'], {explicit: false, lid: false});
        await flush();
        expect(env.downloaded).toEqual(['fa2']);
        vi.setSystemTime(Date.now() + 24 * 3600e3);
        await tinyasr.ensureTinyAsrModels(['fa'], {explicit: false, lid: false});
        await vi.waitFor(() => expect(env.downloaded).toEqual(['fa2', 'fa2']));
      } finally {
        vi.useRealTimers();
      }
    });

    const installWithOldVad = async() => {
      const tinyasr = await load();
      await tinyasr.installTinyAsr('en-ru-uk');
      keepList(LIST.map((item) => item.documentId === 'vad1' ? entry('vad2', ['silero-vad'], VAD) : item));
      env.downloaded = [];
      return load();
    };

    test('a dictation started takes only what is missing, on any network; the older file present waits for the background\'s policy', async() => {
      const tinyasr = await installWithOldVad();
      setConnection({type: 'cellular'});
      await tinyasr.installTinyAsr('fa', {missingOnly: true});
      await flush();
      expect(env.downloaded.sort()).toEqual(['fa1']);
      expect(await tinyasr.isTinyAsrInstalled('fa')).toBe(true);
      expect(await tinyasr.getTinyAsrModelStatus('fa')).toBe('update');
    });

    test('a dictation started never waits for tinylid\'s model: a stalled one holds nothing of the pack', async() => {
      const tinyasr = await load();
      env.serve.lid1 = {hang: true};
      await tinyasr.installTinyAsr('en-ru-uk', {missingOnly: true});
      expect(env.downloaded.sort()).toEqual(['ru1', 'vad1']);
      expect(await tinyasr.isTinyAsrInstalled('en-ru-uk')).toBe(true);
    });

    test('over Wi-Fi the older file present of a dictation started updates by itself, not waited for', async() => {
      const tinyasr = await installWithOldVad();
      setConnection({type: 'wifi'});
      await tinyasr.installTinyAsr('fa', {missingOnly: true});
      await vi.waitFor(async() => expect(await tinyasr.getTinyAsrModelStatus('fa')).toBe('installed'));
      expect(env.downloaded.sort()).toEqual(['fa1', 'vad2']);
    });

    test('the settings\' Download or Update takes the update too, whatever the network', async() => {
      const tinyasr = await installWithOldVad();
      setConnection({type: 'cellular'});
      await tinyasr.installTinyAsr('fa');
      expect(env.downloaded.sort()).toEqual(['fa1', 'vad2']);
    });

    test('tinylid\'s model updates by itself on any network where automatic download is on', async() => {
      const tinyasr = await load();
      await tinyasr.installTinyAsr('fa');
      await tinyasr.installTinyAsr('en-ru-uk');
      keepList(LIST.map((item) => item.documentId === 'lid1' ? entry('lid2', ['tinylid'], LID) : item));
      const updated = await load();
      env.downloaded = [];
      setConnection({type: 'cellular'});
      expect(await updated.ensureTinyAsrModels(['fa', 'ru'], {explicit: false, lid: true})).toBe('ready');
      await vi.waitFor(() => expect(env.downloaded).toEqual(['lid2']));
    });
  });
});
