// @vitest-environment ./src/tests/domEnv.ts
import {SETTINGS_INIT, type AppThemeSettings} from '@config/state';
import themeController from '@helpers/themeController';
import makeColorWallPaper from '@helpers/makeColorWallPaper';
import copy from '@helpers/object/copy';
import {joinDeepPath} from '@helpers/object/setDeepProperty';
import pause from '@helpers/schedulers/pause';
import rootScope from '@lib/rootScope';
import {setAppSettingsSilent} from '@stores/appSettings';
import type {WallPaper} from '@layer';
import {reconcile} from 'solid-js/store';

const THEMES = joinDeepPath('settings', 'themes');
const accent = () => document.documentElement.style.getPropertyValue('--primary-color');
const applied = vi.fn();

const tellOfWrite = (themes: unknown) => rootScope.dispatchEventSingle('settings_updated', {key: THEMES, value: themes, settings: {} as any});
const save = vi.fn(async(_key: string, themes: unknown) => {
  await pause(0);
  tellOfWrite(themes);
});

/** The settings store merges the write in after the theme has heard of it, as in the app */
function pickInAnotherTab(change: Partial<AppThemeSettings>) {
  const themes = copy(SETTINGS_INIT.themes);
  themes.find((theme) => theme.name === 'day')!.settings!.forEach((settings) => Object.assign(settings, change));
  tellOfWrite(themes);
  setAppSettingsSilent('themes', reconcile(themes));
  return pause(0);
}

const getWallpaper = () => themeController.getThemeSettings(themeController.getTheme()).wallpaper;

beforeAll(() => rootScope.addEventListener('theme_changed', applied));

beforeEach(() => {
  save.mockClear();
  rootScope.managers = {appStateManager: {setByKey: save}, apiManager: {setThemeParams: vi.fn()}} as any;
  setAppSettingsSilent({...copy(SETTINGS_INIT), theme: 'day'});
  themeController.setTheme();
  applied.mockClear();
});

test('a colour theme picked in another tab is put on here, once', async() => {
  const before = accent();
  await pickInAnotherTab({accent_color: 0xd02020});
  expect(applied).toHaveBeenCalledTimes(1);
  expect(accent()).not.toBe(before);
});

test('a wallpaper picked here is not put on again as its write is told of, and another tab\'s next pick is', async() => {
  const settings = themeController.getThemeSettings(themeController.getTheme());
  await themeController.setWallpaperForCurrentTheme(copy(settings.wallpaper), 'hsla(1, 2%, 3%, .4)');
  await pause(0);
  expect(save).toHaveBeenCalledTimes(1);
  expect(applied).not.toHaveBeenCalled();

  await pickInAnotherTab({accent_color: 0x20a020});
  expect(applied).toHaveBeenCalledTimes(1);
});

test('a colour picked in another tab after another colour is a new wallpaper to the chat background', async() => {
  await pickInAnotherTab({wallpaper: makeColorWallPaper(0xff0000)});
  const red = getWallpaper();
  await pickInAnotherTab({wallpaper: makeColorWallPaper(0x0000ff)});
  // * the chat background draws again only for another object
  expect(getWallpaper()).not.toBe(red);
  expect(getWallpaper()?.settings?.background_color).toBe(0x0000ff);
});

test('blur taken off a picture in another tab is taken off here, with the animations off too', async() => {
  const picture = (blur?: true) => ({
    _: 'wallPaper', id: '7', access_hash: '1', slug: 'picture', pFlags: {}, settings: {_: 'wallPaperSettings', pFlags: {blur}}
  }) as any as WallPaper;
  setAppSettingsSilent('liteMode', 'all', true);
  await pickInAnotherTab({wallpaper: picture(true)});
  const blurred = getWallpaper();
  expect(blurred?.settings?.pFlags.blur).toBe(true);

  await pickInAnotherTab({wallpaper: picture()});
  expect(getWallpaper()).not.toBe(blurred);
  expect(getWallpaper()?.settings?.pFlags.blur).toBeFalsy();
});
