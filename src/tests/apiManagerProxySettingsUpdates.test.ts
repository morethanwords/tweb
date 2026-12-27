// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import rootScope from '@lib/rootScope';
import deferredPromise from '@helpers/cancellablePromise';
import {joinDeepPath} from '@helpers/object/setDeepProperty';
import {appSettings} from '@stores/appSettings';
import themeController from '@helpers/themeController';
import {useAppConfig} from '@stores/appState';

const loading = vi.hoisted(() => ({states: undefined as Promise<any> | undefined}));
vi.mock('@appManagers/utils/state/loadState', () => ({default: () => loading.states, forgetLoadedStates: () => {}}));
vi.mock('@lib/accounts/accountController', () => ({default: {get: async() => ({})}}));
vi.stubGlobal('fetch', () => new Promise(() => {}));

const READ = {stickers: {loop: true, suggest: 'all', hiddenGroupSets: {1: '10', 2: '20'}}};

const workerChanged = (settings: object, ...key: string[]) => {
  rootScope.dispatchEventSingle('settings_updated', {key: joinDeepPath('settings', ...key), value: undefined, settings} as any);
};

test('a setting changed before the tab\'s read of the settings is in stays, and an entry gone from an object goes', async() => {
  const {default: apiManagerProxy} = await import('@lib/apiManagerProxy');
  const states = deferredPromise<any>();
  loading.states = states;
  const loaded = apiManagerProxy.loadAllStates();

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

test('unlocked in its page, a tab tells what a tab of another worker has set meanwhile, and what is at hand of the state is the new one', async() => {
  const {default: apiManagerProxy} = await import('@lib/apiManagerProxy');
  const read = (settings: object, state: object) => {
    loading.states = Promise.resolve({1: {state: {authState: {_: 'authStateSignedIn'}, ...state}, userId: 1, common: {settings: structuredClone(settings)}}});
  };
  read(READ, {appConfig: {chatlists_joined_limit_default: 2}});
  await apiManagerProxy.loadAllStates();
  rootScope.myId = (1 as UserId).toPeerId(false);
  const appConfig = useAppConfig();
  const setTheme = vi.spyOn(themeController, 'setTheme').mockImplementation(() => {});
  for(const method of ['sendAllStates', 'takeAccount', 'onLanguageChange']) {
    vi.spyOn(apiManagerProxy as any, method).mockResolvedValue(undefined);
  }

  apiManagerProxy.forgetAccounts();
  expect(appConfig.chatlists_joined_limit_default).toBeUndefined();
  read({...READ, theme: 'night', stickers: {...READ.stickers, suggest: 'none'}}, {appConfig: {chatlists_joined_limit_default: 3}});
  const told = vi.fn();
  rootScope.addEventListener('settings_updated', told);
  onTestFinished(() => rootScope.removeEventListener('settings_updated', told));
  expect(await apiManagerProxy.openAfterLock()).toBe(true);

  expect(told.mock.calls.map(([{key, value}]) => [key, value]).sort()).toEqual([
    [joinDeepPath('settings', 'stickers', 'suggest'), 'none'],
    [joinDeepPath('settings', 'theme'), 'night']
  ]);
  expect(setTheme).toHaveBeenCalledTimes(1);
  expect(appSettings.stickers.suggest).toBe('none');
  expect(appConfig.chatlists_joined_limit_default).toBe(3);
});
