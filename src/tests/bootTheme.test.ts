import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {SETTINGS_INIT} from '@config/state';
import themeController, {BOOT_THEME_KEY} from '@helpers/themeController';
import {setAppSettingsSilent} from '@stores/appSettings';
import {inlineScriptsForTest} from '@/tests/helpers/inlineScript';
import {stubSystemDark} from '@/tests/helpers/systemColorScheme';

// * index.html as served: its inline scripts are all a page runs before the app is loaded - those written in its text,
// * and those built into it from their sources (scripts/inline-scripts-plugin.ts), as the page gets them; but the boot
// * snapshot's reader (the one with an id), which paints nothing of the theme
const html = inlineScriptsForTest(readFileSync(resolve(__dirname, '../../index.html'), 'utf8'));
const inlineScripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((match) => match[1]);
const META_NAMES = ['theme-color', 'color-scheme'] as const;
const servedMeta = (name: typeof META_NAMES[number]) => html.match(new RegExp(`<meta name="${name}" content="([^"]*)">`))[1];

const getMeta = (name: typeof META_NAMES[number]) => document.head.querySelector(`meta[name="${name}"]`);
const whatIsPainted = () => ({
  background: document.documentElement.style.getPropertyValue('--body-background-color'),
  scheme: getMeta('color-scheme').getAttribute('content'),
  themeColor: getMeta('theme-color').getAttribute('content')
});

/** The app paints a theme — or one that follows the system's, which is `system` now */
function paint(theme: 'day' | 'night' | 'system', system?: 'day' | 'night') {
  setAppSettingsSilent({themes: SETTINGS_INIT.themes, theme});
  (themeController as any).systemTheme = system;
  themeController._setTheme(true);
  return whatIsPainted();
}

/** The tab is opened again: what the page paints before the app is loaded */
function openPage() {
  document.documentElement.removeAttribute('style');
  META_NAMES.forEach((name) => getMeta(name).setAttribute('content', servedMeta(name)));
  inlineScripts.forEach((script) => new Function(script)());
  return whatIsPainted();
}

const setSystemDark = (dark: boolean) => stubSystemDark(window, dark);

const asServed = {background: '', scheme: servedMeta('color-scheme'), themeColor: servedMeta('theme-color')};

beforeAll(() => {
  document.head.innerHTML = META_NAMES.map((name) => `<meta name="${name}" content="${servedMeta(name)}">`).join('');
  // * a browser the app works in: jsdom has no `CSS.supports` and no workers, and the page would put its notice for an
  // * unsupported browser in place of itself
  vi.stubGlobal('CSS', {supports: () => true, registerProperty: () => {}});
  vi.stubGlobal('Worker', function(url: string, options: WorkerOptions) {
    options.type;
    throw new SyntaxError(`Invalid URL: ${url}`);
  });
});

afterAll(() => {
  vi.unstubAllGlobals();
});

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

describe('a tab opened again, before the app is loaded', () => {
  test('a dark theme opens dark, without a white frame', () => {
    setSystemDark(false);
    const painted = paint('night');
    expect(painted).toMatchObject({background: '#181818', scheme: 'dark'});
    expect(openPage()).toEqual(painted);
  });

  test('the light theme after the dark one opens light', () => {
    setSystemDark(false);
    paint('night');
    const painted = paint('day');
    expect(painted.scheme).toBe('light');
    expect(openPage()).toEqual(painted);
  });

  test('a theme that follows the system\'s opens in the scheme the system has now', () => {
    setSystemDark(true);
    const dark = paint('system', 'night');
    setSystemDark(false);
    const light = paint('system', 'day');
    expect(dark.scheme).toBe('dark');
    expect(light.scheme).toBe('light');

    setSystemDark(true);
    expect(openPage()).toEqual(dark);
    setSystemDark(false);
    expect(openPage()).toEqual(light);
  });

  test('a scheme the app has not painted in yet is left as served', () => {
    setSystemDark(true);
    paint('system', 'night');
    setSystemDark(false);
    expect(openPage()).toEqual(asServed);
  });

  test('without a theme kept, or with one it cannot read, the page is as served', () => {
    setSystemDark(true);
    expect(openPage()).toEqual(asServed);
    localStorage.setItem(BOOT_THEME_KEY, '{not json');
    expect(openPage()).toEqual(asServed);
  });
});
