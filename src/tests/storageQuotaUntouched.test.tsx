// @vitest-environment ./src/tests/domEnv.ts
import {render} from 'solid-js/web';
import {createStore} from 'solid-js/store';
import {oneDayInSeconds, oneWeekInSeconds} from '@lib/constants';
import {createCacheStorageThreadedControls} from '@lib/apiManagerProxyUtils/createCacheStorageThreadedControls';
import createFakeCacheStorage from '@/tests/helpers/fakeCacheStorage';
import type {StorageQuotaControls} from '@components/sidebarLeft/tabs/dataAndStorage/storageQuota';

const MB = 1024 * 1024;
const mocks = vi.hoisted(() => ({guard: undefined as any, sliders: [] as any[], clearAll: undefined as (() => Promise<void>) | undefined}));

vi.mock('@lib/solidjs/hotReloadGuard', () => ({useHotReloadGuard: () => mocks.guard}));
vi.mock('@components/rangeSettingSelector', () => ({
  default: (props: any): null => {
    mocks.sliders.push(props);
    return null;
  }
}));
vi.mock('@components/section', () => ({default: (props: any) => props.children}));
vi.mock('@components/buttonTsx', () => ({
  default: (props: any): null => {
    if(props.icon === 'delete') mocks.clearAll = props.onClick;
    return null;
  }
}));
vi.mock('@components/toast', () => ({toastNew: () => {}}));
vi.mock('@components/wrappers/wrapDuration', () => ({wrapFormattedDuration: () => ''}));
vi.mock('@helpers/solid/i18n', () => ({I18nTsx: (): null => null}));
vi.mock('@lib/dictation/tinyasr/modelStore', () => ({clearTinyAsrModels: async() => {}}));

import {StorageQuota} from '@components/sidebarLeft/tabs/dataAndStorage/storageQuota';

beforeEach(() => {
  vi.stubGlobal('caches', createFakeCacheStorage().caches);
  mocks.clearAll = undefined;
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function open(settings: {cacheTTL: number, cacheSize: number}) {
  const [appSettings, setAppSettings] = createStore(settings);
  const Row: any = (props: any) => props.children;
  for(const part of ['Icon', 'Title', 'Subtitle', 'RightContent']) Row[part] = Row;
  mocks.guard = {
    Row,
    i18n: (key: string) => key,
    useAppSettings: () => [appSettings, async(...args: [any, any]) => setAppSettings(...args)],
    confirmationPopup: async() => {},
    apiManagerProxy: createCacheStorageThreadedControls({
      apiManagerProxy: {invoke: async() => {}, tellServiceWorker: async() => {}} as any
    }),
    rootScope: {managers: {
      appWidgetsManager: {clearWidgetStorage: async() => true},
      appMessagesManager: {clearLocalTranscriptions: async() => true}
    }}
  };

  mocks.sliders = [];
  let controls!: StorageQuotaControls;
  const dispose = render(() => <StorageQuota controlsRef={(ref) => controls = ref} />, document.createElement('div'));
  const [time, size] = mocks.sliders;
  return {appSettings, setAppSettings, controls, time, size, dispose};
}

test('Clear All removes chat wallpapers, keeps the app theme', async() => {
  const previews = await caches.open('cachedChatBackgrounds');
  const themes = await caches.open('cachedBackgrounds');
  await previews.put('/backgrounds/preview', new Response('preview'));
  await themes.put('/backgrounds/theme', new Response('theme'));

  const {dispose} = open({cacheTTL: oneWeekInSeconds, cacheSize: 0});
  try {
    await mocks.clearAll!();
    expect(await (await caches.open('cachedChatBackgrounds')).match('/backgrounds/preview')).toBeUndefined();
    expect(await (await caches.open('cachedBackgrounds')).match('/backgrounds/theme')).toBeDefined();
  } finally {
    dispose();
  }
});

test('a slider not touched saves nothing over what another tab set since the screen opened', async() => {
  const {appSettings, setAppSettings, controls, time, size, dispose} = open({cacheTTL: oneWeekInSeconds, cacheSize: 500 * MB});
  setAppSettings({cacheTTL: oneDayInSeconds, cacheSize: 100 * MB});
  await controls.save();
  expect({...appSettings}).toEqual({cacheTTL: oneDayInSeconds, cacheSize: 100 * MB});
  // both sliders show it: the first of their options
  expect([time.value, size.value]).toEqual([0, 0]);
  dispose();
});

test('opening the screen does not round a limit that lies between the options', async() => {
  const settings = {cacheTTL: oneDayInSeconds * 10, cacheSize: 250 * MB};
  const {appSettings, controls, dispose} = open({...settings});
  await controls.save();
  expect({...appSettings}).toEqual(settings);
  dispose();
});

test('the slider moved is saved, the other one is left alone', async() => {
  const {appSettings, setAppSettings, controls, size, dispose} = open({cacheTTL: oneWeekInSeconds, cacheSize: 500 * MB});
  size.onChange(1);
  setAppSettings({cacheTTL: oneDayInSeconds, cacheSize: 100 * MB});
  await controls.save();
  expect({...appSettings}).toEqual({cacheTTL: oneDayInSeconds, cacheSize: 200 * MB});
  dispose();
});
