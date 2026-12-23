import {createCacheStorageThreadedControls} from '@lib/apiManagerProxyUtils/createCacheStorageThreadedControls';
import CacheStorageController from '@lib/files/cacheStorage';

vi.mock('@lib/files/cacheStorage', () => ({
  default: {
    temporarilyToggleByNames: vi.fn(),
    resetOpenStoragesByNames: vi.fn(),
    clearStoragesByNames: vi.fn()
  }
}));

const names = ['cachedFiles'] as any;

function make() {
  const invoke = vi.fn(async(_method: string, _names: unknown) => {});
  const controls = createCacheStorageThreadedControls({apiManagerProxy: {invoke, tellServiceWorker: async() => {}} as any});
  return {controls, invoke};
}

beforeEach(() => {
  vi.mocked(CacheStorageController.temporarilyToggleByNames).mockClear();
  vi.mocked(CacheStorageController.clearStoragesByNames).mockReset();
});

test('a clear switches the storages off, then on again', async() => {
  const {controls, invoke} = make();
  await controls.clearCacheStoragesByNames(names);

  expect(vi.mocked(CacheStorageController.temporarilyToggleByNames).mock.calls).toEqual([[names, false], [names, true]]);
  expect(invoke.mock.calls.map(([method]) => method)).toEqual([
    'disableCacheStoragesByNames', 'resetOpenCacheStoragesByNames', 'enableCacheStoragesByNames'
  ]);
});

test('a clear that fails switches the storages on again', async() => {
  vi.mocked(CacheStorageController.clearStoragesByNames).mockRejectedValue(new Error('clear failed'));
  const {controls, invoke} = make();

  await expect(controls.clearCacheStoragesByNames(names)).rejects.toThrow('clear failed');

  expect(vi.mocked(CacheStorageController.temporarilyToggleByNames).mock.calls.slice(-1)[0]).toEqual([names, true]);
  expect(invoke.mock.calls.map(([method]) => method)).toContain('enableCacheStoragesByNames');
});
