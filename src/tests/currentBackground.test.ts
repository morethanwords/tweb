// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/appImManagerUi';
import {AppImManager} from '@lib/appImManager';
import ChatBackgroundStore from '@lib/chatBackgroundStore';
import rootScope from '@lib/rootScope';
import makeColorWallPaper from '@helpers/makeColorWallPaper';
import themeController from '@helpers/themeController';
import {SETTINGS_INIT} from '@config/state';
import copy from '@helpers/object/copy';
import type {WallPaper} from '@layer';
import type {MockInstance} from 'vitest';
import {setAppSettingsSilent} from '@stores/appSettings';

function mockCacheMisses() {
  let calls = 0;
  return vi.spyOn(ChatBackgroundStore, 'getBackground').mockImplementation(() => {
    return ++calls > 20 ? Promise.resolve('blob:found') : Promise.reject(new Error('NO_ENTRY_FOUND'));
  });
}

function setUp(wallPaperSlug?: string) {
  const theme = copy(SETTINGS_INIT.themes.find((t) => t.name === 'day')!);
  if(wallPaperSlug) {
    theme.settings!.forEach((settings) => {
      settings.wallpaper = {...settings.wallpaper, slug: wallPaperSlug} as WallPaper.wallPaper;
    });
  }

  setAppSettingsSilent({theme: 'day', themes: [theme]});
  const host = {
    managers: {},
    setBackground: vi.fn(() => Promise.resolve()),
    setCurrentBackground: AppImManager.prototype.setCurrentBackground
  };

  return {theme: themeController.getTheme(), host};
}

function expectPutOn(
  getBackground: MockInstance,
  host: ReturnType<typeof setUp>['host'],
  lookups: number,
  ...setBackgroundArgs: unknown[]
) {
  expect(getBackground).toHaveBeenCalledTimes(lookups);
  expect(host.setBackground).toHaveBeenCalledTimes(1);
  expect(host.setBackground).toHaveBeenCalledWith(...setBackgroundArgs);
}

function getWallPaperSlug(theme: ReturnType<typeof setUp>['theme']) {
  return (themeController.getThemeSettings(theme).wallpaper as WallPaper.wallPaper).slug;
}

afterEach(() => {
  vi.restoreAllMocks();
});

test('the default pattern is not looked up in the cache: it comes with the app', async() => {
  const getBackground = mockCacheMisses();
  const {theme, host} = setUp();
  const settings = theme.settings;

  await host.setCurrentBackground(false, true);

  expectPutOn(getBackground, host, 0, false, true);
  expect(theme.settings).toBe(settings);
});

test('a wallpaper that cannot be had is looked up once, and the one chosen stays', async() => {
  const getBackground = mockCacheMisses();
  const {theme, host} = setUp('custom-wallpaper');

  await host.setCurrentBackground(false, true);

  expectPutOn(getBackground, host, 1, true, undefined);
  expect(getWallPaperSlug(theme)).toBe('custom-wallpaper');
});

test('a wallpaper in the cache is put on as it is', async() => {
  const getBackground = vi.spyOn(ChatBackgroundStore, 'getBackground').mockResolvedValue('blob:found');
  const {theme, host} = setUp('custom-wallpaper');

  await host.setCurrentBackground(true);

  expectPutOn(getBackground, host, 1, true, undefined);
  expect(getWallPaperSlug(theme)).toBe('custom-wallpaper');
});

test('changing the global background keeps the open chat’s own wallpaper', {timeout: 60_000}, async() => {
  const {default: Chat} = await vi.importActual<typeof import('@components/chat/chat')>('@components/chat/chat');
  const {default: appChatBackground} = await vi.importActual<typeof import('@components/chat/bubbles/chatBackground')>('@components/chat/bubbles/chatBackground');
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({fillRect() {}} as any);
  const broadcast = vi.spyOn(rootScope, 'dispatchEvent').mockImplementation(() => {});
  const managers = rootScope.managers;
  onTestFinished(() => {rootScope.managers = managers;});
  rootScope.managers = {appStateManager: {setByKey: vi.fn(async() => {})}, apiManager: {setThemeParams: vi.fn()}} as any;
  setAppSettingsSilent({...copy(SETTINGS_INIT), theme: 'day'});
  themeController.setTheme();
  const highlight = 'hsla(1, 2%, 3%, .4)';
  await themeController.setWallpaperForCurrentTheme(makeColorWallPaper(0xff0000), highlight);

  appChatBackground.attach(document.createElement('div'));
  const chat = Object.create(Chat.prototype) as InstanceType<typeof Chat>;
  chat.appImManager = Object.assign(Object.create(AppImManager.prototype), {chats: [chat], log: vi.fn(), appChatBackground});
  const color = () => Array.from(chat.gradientRenderer!.getAverageColor());
  chat.currentWallPaper = makeColorWallPaper(0x00ff00);
  await chat.publishBackground();
  expect(color()).toEqual([0, 255, 0, 255]);

  await themeController.setWallpaperForCurrentTheme(makeColorWallPaper(0x0000ff), highlight);
  await chat.appImManager.applyCurrentTheme({broadcastEvent: true});
  expect(broadcast).toHaveBeenCalledWith('background_change');
  expect(color()).toEqual([0, 255, 0, 255]);

  chat.currentWallPaper = undefined;
  await chat.publishBackground();
  expect(color()).toEqual([0, 0, 255, 255]);
});
