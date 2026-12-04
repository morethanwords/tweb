// What a tab shows of the settings is what its worker has: a setting the worker tells it of (`settings_updated`)
// replaces what the tab had there - what the worker no longer has of an object goes from the tab too - and one told
// before the tab's own read of the settings is in stays over that read, which is older.
import rootScope from '@lib/rootScope';
import deferredPromise from '@helpers/cancellablePromise';
import {joinDeepPath} from '@helpers/object/setDeepProperty';
import {appSettings} from '@stores/appSettings';

const loading = vi.hoisted(() => ({states: undefined as Promise<any>}));
vi.mock('@appManagers/utils/state/loadState', () => ({default: () => loading.states}));
vi.mock('@lib/accounts/accountController', () => ({default: {get: async() => ({})}}));
vi.stubGlobal('fetch', () => new Promise(() => {}));

const READ = {stickers: {loop: true, suggest: 'all', hiddenGroupSets: {1: '10', 2: '20'}}};

// * the worker has changed `key` of the settings, which are `settings` now
const workerChanged = (settings: object, ...key: string[]) => {
  rootScope.dispatchEventSingle('settings_updated', {key: joinDeepPath('settings', ...key), value: undefined, settings} as any);
};

test('a setting changed before the tab\'s read of the settings is in stays, and an entry gone from an object goes', async() => {
  const {default: apiManagerProxy} = await import('@lib/apiManagerProxy');
  const states = deferredPromise<any>();
  loading.states = states;
  const loaded = apiManagerProxy.loadAllStates();

  // * changed while the tab reads them: the tab has none of the settings yet
  const errors = vi.spyOn(console, 'error');
  workerChanged({...READ, stickers: {...READ.stickers, loop: false}}, 'stickers', 'loop');
  expect(errors, 'nothing fails').not.toHaveBeenCalled();
  states.resolve({1: {state: {}, common: {settings: structuredClone(READ)}}});
  await loaded;
  expect(appSettings.stickers.loop, 'changed before the read was in').toBe(false);
  expect(appSettings.stickers.suggest).toBe('all');

  workerChanged({...READ, stickers: {...READ.stickers, loop: false, hiddenGroupSets: {2: '20'}}}, 'stickers', 'hiddenGroupSets');
  expect(Object.keys(appSettings.stickers.hiddenGroupSets)).toEqual(['2']);
});
