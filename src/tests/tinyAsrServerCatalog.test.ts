import {SERVER_LIST} from '@/tests/helpers/tinyAsrServerList';

const server = vi.hoisted(() => ({
  getTranscriptionModels: vi.fn<(version: number, overwrite?: boolean) => Promise<any[]>>()
}));

vi.mock('@lib/rootScope', () => ({
  default: {
    managers: {appTranscriptionModelsManager: server},
    addEventListener: vi.fn(),
    removeEventListener: vi.fn()
  }
}));
const accounts = vi.hoisted(() => ({current: 'a', sessions: new Map<string, object>()}));
vi.mock('@lib/accounts/bindManagersToAccount', () => ({bindManagersToSession: (managers: object) => {
  if(!accounts.sessions.has(accounts.current)) accounts.sessions.set(accounts.current, Object.create(managers));
  return accounts.sessions.get(accounts.current);
}}));

const HOUR = 3600e3;
const MINUTE = 60e3;
const STORAGE_KEY = 'tweb-tinyasr-catalog';

const asServerModels = (entries = SERVER_LIST) => entries.map((entry) => ({
  document: {_: 'document', id: entry.documentId, size: entry.bytes},
  languages: entry.languages,
  version: entry.version
}));

async function load() {
  vi.resetModules();
  const serverCatalog = await import('@lib/dictation/tinyasr/serverCatalog');
  const catalog = await import('@lib/dictation/tinyasr/catalog');
  return {...serverCatalog, ...catalog};
}

const keep = (checkedAt: number, entries = SERVER_LIST, version = 9) => {
  localStorage.setItem(STORAGE_KEY, JSON.stringify({version, checkedAt, entries}));
};

describe('the server\'s list of speech models', () => {
  beforeEach(() => {
    vi.useFakeTimers({toFake: ['Date', 'setTimeout', 'clearTimeout']});
    vi.setSystemTime(new Date('2026-12-03T10:00:00Z'));
    localStorage.clear();
    server.getTranscriptionModels.mockReset().mockResolvedValue(asServerModels());
    accounts.current = 'a';
    accounts.sessions.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  test('never kept: the first need asks for it with the library\'s version, waits for it, and keeps it', async() => {
    const catalog = await load();
    expect(catalog.getTinyAsrModels()).toEqual([]);
    await catalog.whenTinyAsrCatalogReady();
    expect(server.getTranscriptionModels).toHaveBeenCalledTimes(1);
    expect(server.getTranscriptionModels).toHaveBeenCalledWith(9, true);
    expect(catalog.hasTinyAsrModels()).toBe(true);
    expect(catalog.getTinyAsrModel('ru')?.documentId).toBe('5467792662604066006');
    expect(JSON.parse(localStorage.getItem(STORAGE_KEY))).toEqual({version: 9, checkedAt: Date.now(), entries: SERVER_LIST});
  });

  test('a kept list is there for the synchronous getters from the start, without a request', async() => {
    keep(Date.now() - HOUR);
    const catalog = await load();
    expect(catalog.getTinyAsrModel('fr')?.id).toBe('fr-de');
    await catalog.whenTinyAsrCatalogReady();
    expect(server.getTranscriptionModels).not.toHaveBeenCalled();
  });

  test('a list with models is kept a day', async() => {
    keep(Date.now() - 24 * HOUR + MINUTE);
    const catalog = await load();
    await catalog.refreshTinyAsrCatalog();
    expect(server.getTranscriptionModels).not.toHaveBeenCalled();
    vi.setSystemTime(Date.now() + MINUTE);
    await catalog.refreshTinyAsrCatalog();
    expect(server.getTranscriptionModels).toHaveBeenCalledTimes(1);
  });

  test('an empty list is kept an hour, and offers nothing meanwhile', async() => {
    keep(Date.now() - HOUR + MINUTE, []);
    const catalog = await load();
    expect(catalog.hasTinyAsrModels()).toBe(false);
    await catalog.refreshTinyAsrCatalog();
    expect(server.getTranscriptionModels).not.toHaveBeenCalled();
    vi.setSystemTime(Date.now() + MINUTE);
    await catalog.refreshTinyAsrCatalog();
    expect(server.getTranscriptionModels).toHaveBeenCalledTimes(1);
    expect(catalog.hasTinyAsrModels()).toBe(true);
  });

  test('forced (the settings opening): asked for whatever the list\'s age, but not twice within a minute', async() => {
    keep(Date.now());
    const catalog = await load();
    await catalog.refreshTinyAsrCatalog({force: true});
    expect(server.getTranscriptionModels).toHaveBeenCalledTimes(1);
    vi.setSystemTime(Date.now() + MINUTE - 1);
    await catalog.refreshTinyAsrCatalog({force: true});
    expect(server.getTranscriptionModels).toHaveBeenCalledTimes(1);
    vi.setSystemTime(Date.now() + 1);
    await catalog.refreshTinyAsrCatalog({force: true});
    expect(server.getTranscriptionModels).toHaveBeenCalledTimes(2);
  });

  test('the first list asked for in an account the tab left: the account it switched to asks for its own at once', async() => {
    server.getTranscriptionModels.mockReturnValueOnce(new Promise(() => {}));
    const catalog = await load();
    catalog.refreshTinyAsrCatalog();
    expect(catalog.isTinyAsrCatalogPending()).toBe(true);
    accounts.current = 'b';
    await catalog.whenTinyAsrCatalogReady();
    expect(server.getTranscriptionModels).toHaveBeenCalledTimes(2);
    expect(catalog.hasTinyAsrModels()).toBe(true);
  });

  test('callers while it is on its way share the request', async() => {
    let answer: (models: any[]) => void;
    server.getTranscriptionModels.mockImplementation(() => new Promise((resolve) => answer = resolve));
    const catalog = await load();
    const first = catalog.refreshTinyAsrCatalog({force: true});
    const second = catalog.refreshTinyAsrCatalog({force: true});
    const third = catalog.refreshTinyAsrCatalog();
    answer(asServerModels());
    await Promise.all([first, second, third]);
    expect(server.getTranscriptionModels).toHaveBeenCalledTimes(1);
    expect(catalog.hasTinyAsrModels()).toBe(true);
  });

  test('a failed request keeps the list there was, and its age: it is asked for again a minute later', async() => {
    const checkedAt = Date.now() - 25 * HOUR;
    keep(checkedAt);
    server.getTranscriptionModels.mockRejectedValue({type: 'INTERNAL'});
    const catalog = await load();
    await expect(catalog.refreshTinyAsrCatalog()).resolves.toBeUndefined();
    expect(catalog.getTinyAsrModel('fr')?.id).toBe('fr-de');
    expect(JSON.parse(localStorage.getItem(STORAGE_KEY)).checkedAt).toBe(checkedAt);
    await catalog.refreshTinyAsrCatalog();
    expect(server.getTranscriptionModels).toHaveBeenCalledTimes(1);
    vi.setSystemTime(Date.now() + MINUTE);
    await catalog.refreshTinyAsrCatalog();
    expect(server.getTranscriptionModels).toHaveBeenCalledTimes(2);
  });

  test('an answer that cannot be kept on the disk (a full quota) stays the list for this tab', async() => {
    const catalog = await load();
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    try {
      await catalog.whenTinyAsrCatalogReady();
      expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
      expect(catalog.hasTinyAsrModels()).toBe(true);
      expect(catalog.isTinyAsrCatalogKnown()).toBe(true);
      expect(catalog.getTinyAsrModel('ru')?.documentId).toBe('5467792662604066006');
      await catalog.refreshTinyAsrCatalog();
      expect(catalog.hasTinyAsrModels()).toBe(true);
      expect(server.getTranscriptionModels).toHaveBeenCalledTimes(1);
    } finally {
      setItem.mockRestore();
    }
  });

  test('a newer list another tab kept on the disk wins over this tab\'s answer', async() => {
    const catalog = await load();
    await catalog.whenTinyAsrCatalogReady();
    vi.advanceTimersByTime(HOUR);
    keep(Date.now(), []);
    await catalog.refreshTinyAsrCatalog();
    expect(catalog.hasTinyAsrModels()).toBe(false);
  });

  test('a list another version\'s tab kept on the disk later serves only until this version\'s comes, never over it', async() => {
    const catalog = await load();
    await catalog.whenTinyAsrCatalogReady();
    vi.advanceTimersByTime(HOUR);
    keep(Date.now(), SERVER_LIST.filter((entry) => !entry.languages.includes('ru')), 8);
    expect(catalog.getCurrentTinyAsrDocument(catalog.getTinyAsrModel('ru').id)).toBe('5467792662604066006');
  });

  test('a successful empty answer replaces the list: the on-device features are offered no more', async() => {
    keep(Date.now() - 25 * HOUR);
    server.getTranscriptionModels.mockResolvedValue([]);
    const catalog = await load();
    expect(catalog.hasTinyAsrModels()).toBe(true);
    const changed = vi.fn();
    catalog.onTinyAsrCatalogChange(changed);
    await catalog.refreshTinyAsrCatalog();
    expect(catalog.hasTinyAsrModels()).toBe(false);
    expect(catalog.getTinyAsrModels()).toEqual([]);
    expect(changed).toHaveBeenCalledTimes(1);
  });

  test('the same list again changes nothing for the listeners', async() => {
    keep(Date.now() - 25 * HOUR);
    const catalog = await load();
    const changed = vi.fn();
    catalog.onTinyAsrCatalogChange(changed);
    await catalog.refreshTinyAsrCatalog();
    expect(server.getTranscriptionModels).toHaveBeenCalledTimes(1);
    expect(changed).not.toHaveBeenCalled();
  });

  test('a list asked for with another library version is due at once', async() => {
    keep(Date.now(), SERVER_LIST, 6);
    const catalog = await load();
    await catalog.refreshTinyAsrCatalog();
    expect(server.getTranscriptionModels).toHaveBeenCalledWith(9, true);
  });

  test('an older version\'s empty list is not known while this version\'s is asked for: it never sends to the server', async() => {
    keep(Date.now(), [], 6);
    let answer: (models: any[]) => void;
    server.getTranscriptionModels.mockImplementation(() => new Promise((resolve) => answer = resolve));
    const catalog = await load();
    expect(catalog.isTinyAsrCatalogKnown()).toBe(false);
    expect(catalog.isTinyAsrCatalogPending()).toBe(true);
    const changed = vi.fn();
    catalog.onTinyAsrCatalogChange(changed);
    let ready = false;
    catalog.whenTinyAsrCatalogReady().then(() => ready = true);
    await vi.advanceTimersByTimeAsync(0);
    expect(ready).toBe(false);
    answer(asServerModels());
    await vi.advanceTimersByTimeAsync(0);
    expect(ready).toBe(true);
    expect(catalog.isTinyAsrCatalogKnown()).toBe(true);
    expect(catalog.hasTinyAsrModels()).toBe(true);
    expect(changed).toHaveBeenCalled();
  });

  test('an older version\'s list with models still serves while this version\'s is asked for', async() => {
    keep(Date.now(), SERVER_LIST, 6);
    server.getTranscriptionModels.mockImplementation(() => new Promise(() => {}));
    const catalog = await load();
    expect(catalog.isTinyAsrCatalogKnown()).toBe(true);
    expect(catalog.isTinyAsrCatalogPending()).toBe(false);
    expect(catalog.hasTinyAsrModels()).toBe(true);
    await catalog.whenTinyAsrCatalogReady();
  });

  test('an older version\'s list with entries but no usable pack and VAD is not known: never the cloud meanwhile', async() => {
    keep(Date.now(), SERVER_LIST.filter((entry) => !entry.languages.includes('silero-vad')), 6);
    server.getTranscriptionModels.mockImplementation(() => new Promise(() => {}));
    const catalog = await load();
    expect(catalog.isTinyAsrCatalogKnown()).toBe(false);
    expect(catalog.isTinyAsrCatalogPending()).toBe(true);
    expect(catalog.hasTinyAsrModels()).toBe(false);
  });

  test('this version\'s empty list is known: nothing on the device', async() => {
    keep(Date.now(), [], 9);
    const catalog = await load();
    expect(catalog.isTinyAsrCatalogKnown()).toBe(true);
    expect(catalog.hasTinyAsrModels()).toBe(false);
  });

  test('never kept and no answer: the first need waits 20 s at most', async() => {
    server.getTranscriptionModels.mockImplementation(() => new Promise(() => {}));
    const catalog = await load();
    let ready = false;
    catalog.whenTinyAsrCatalogReady().then(() => ready = true);
    await vi.advanceTimersByTimeAsync(20e3 - 1);
    expect(ready).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(ready).toBe(true);
    expect(catalog.hasTinyAsrModels()).toBe(false);
  });
});
