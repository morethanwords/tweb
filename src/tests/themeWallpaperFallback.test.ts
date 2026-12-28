// @vitest-environment ./src/tests/domEnv.ts
import {SETTINGS_INIT} from '@config/state';
import {getCloudThemeWallpaper} from '@config/themePresets';
import themeController from '@helpers/themeController';
import type {Theme} from '@layer';
import copy from '@helpers/object/copy';
import rootScope from '@lib/rootScope';
import {appSettings, setAppSettingsSilent} from '@stores/appSettings';

const factory = SETTINGS_INIT.themes.find((theme) => theme.name === 'light')!;
const factoryWallpaper = factory.settings!.find((settings) => settings.base_theme._ === 'baseThemeDay')!.wallpaper!;

const makeTheme = (wallpaper?: NonNullable<Theme['settings']>[number]['wallpaper']) => ({
  _: 'theme',
  id: '1',
  access_hash: '',
  slug: 'theme',
  title: 'Theme',
  pFlags: {},
  settings: [{_: 'themeSettings', pFlags: {}, base_theme: {_: 'baseThemeDay'}, accent_color: 0x7e5fe5, message_colors: [0x7e5fe5, 0x2d7ed5], wallpaper}]
} as Theme);

describe('the plain white the server gives the Day base of a cloud theme', () => {
  const white = {_: 'wallPaperNoFile', id: 1, pFlags: {}, settings: {_: 'wallPaperSettings', pFlags: {}, background_color: 0xffffff, second_background_color: 0}} as const;
  const classic = {...factoryWallpaper, slug: 'classic'};
  const make = (base: 'baseThemeDay' | 'baseThemeNight', wallpaper: any) => {
    const entry = {_: 'themeSettings', pFlags: {}, base_theme: {_: base}, accent_color: 0, wallpaper} as any;
    return {...makeTheme(), settings: [entry, {...entry, base_theme: {_: 'baseThemeClassic'}, wallpaper: classic}]} as Theme & {settings: NonNullable<Theme['settings']>};
  };

  test('gives way to the wallpaper of the theme\'s Classic base', () => {
    const theme = make('baseThemeDay', white);
    expect(getCloudThemeWallpaper(theme, theme.settings[0])).toBe(classic);
  });

  test('another colour, a gradient from white, or another base, stays', () => {
    const colored = {...white, settings: {...white.settings, background_color: 0xff0000}};
    const day = make('baseThemeDay', colored);
    expect(getCloudThemeWallpaper(day, day.settings[0])).toBe(colored);
    const gradient = {...white, settings: {...white.settings, second_background_color: 0x2d7ed5}};
    const gradientDay = make('baseThemeDay', gradient);
    expect(getCloudThemeWallpaper(gradientDay, gradientDay.settings[0])).toBe(gradient);
    const night = make('baseThemeNight', white);
    expect(getCloudThemeWallpaper(night, night.settings[0])).toBe(white);
  });

  test('a white picked for an AppTheme stays, a chat\'s theme gets the wallpaper', () => {
    vi.spyOn(themeController as any, 'getResolvedThemeName').mockReturnValue('light');
    const theme = make('baseThemeDay', white);
    expect(themeController.getThemeWallpaper({...theme, name: 'light'} as any)).toBe(white);
    expect(themeController.getThemeWallpaper(theme)).toBe(classic);
    vi.restoreAllMocks();
  });
});

describe('a theme without a wallpaper of its own', () => {
  beforeEach(() => {
    vi.spyOn(themeController as any, 'getResolvedThemeName').mockReturnValue('light');
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('keeps the current wallpaper', () => {
    const current = {...makeTheme(factoryWallpaper), name: 'light'} as any;
    vi.spyOn(themeController, 'getTheme').mockReturnValue(current);
    expect(themeController.getThemeWallpaper(makeTheme())).toBe(factoryWallpaper);
  });

  test('saved as the current theme, it gets the factory wallpaper', () => {
    const current = {...makeTheme(), name: 'light'} as any;
    vi.spyOn(themeController, 'getTheme').mockReturnValue(current);
    expect(themeController.getThemeWallpaper(current)).toBe(factoryWallpaper);
  });

  test('a wallpaper of its own stays', () => {
    const own = {...factoryWallpaper, slug: 'own'};
    vi.spyOn(themeController, 'getTheme').mockReturnValue(factory);
    expect(themeController.getThemeWallpaper(makeTheme(own))).toBe(own);
  });
});

test.each(['tinted', 'light'] as const)('a wallpaper picked under "%s" is kept, though the settings were saved before that theme was added', async(name) => {
  const {managers} = rootScope;
  rootScope.managers = {appStateManager: {setByKey: vi.fn(async() => {})}} as any;
  const init = copy(SETTINGS_INIT.themes);
  setAppSettingsSilent('theme', name);
  setAppSettingsSilent('themes', copy(SETTINGS_INIT.themes.filter((theme) => theme.name === 'day' || theme.name === 'night')));

  try {
    const own = {...factoryWallpaper, slug: 'own'};
    await themeController.setWallpaperForCurrentTheme(own, 'hsla(0, 0%, 0%, .5)');
    expect(themeController.getThemeSettings(themeController.getTheme())!.wallpaper).toEqual(own);
    expect(appSettings.themes.map((theme) => theme.name)).toEqual(['day', 'night', name]);
    expect(SETTINGS_INIT.themes).toEqual(init);
  } finally {
    rootScope.managers = managers;
  }
});
