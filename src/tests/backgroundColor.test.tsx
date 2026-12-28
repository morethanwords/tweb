// @vitest-environment ./src/tests/domEnv.ts
import {render} from 'solid-js/web';
import '@helpers/peerIdPolyfill';
import {getMiddleware} from '@helpers/middleware';
import ListenerSetter from '@helpers/listenerSetter';
import makeColorWallPaper from '@helpers/makeColorWallPaper';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';

const mocks = vi.hoisted(() => ({
  tab: undefined as any,
  shown: vi.fn(),
  themeController: {
    getTheme: () => ({name: 'day'}),
    getThemeSettings: vi.fn(),
    setWallpaperForCurrentTheme: vi.fn()
  }
}));

vi.mock('@components/colorPicker', () => ({
  default: class {
    public container = document.createElement('div');
    public onChange?: (color: {hex: string}) => void;
    public attachAutoResize() {
      return () => {};
    }
    public setColor(hex: string) {
      mocks.shown(hex);
      this.onChange?.({hex});
    }
  }
}));
vi.mock('@components/solidJsTabs/superTabProvider', () => ({useSuperTab: () => [mocks.tab]}));
vi.mock('@lib/solidjs/hotReloadGuard', () => ({
  useHotReloadGuard: () => ({themeController: mocks.themeController, appImManager: {applyCurrentTheme: () => {}}})
}));
vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));

let BackgroundColor: typeof import('@components/sidebarLeft/tabs/backgroundColor')['default'];
beforeAll(async() => {
  stubBrowserGlobals();
  BackgroundColor = (await import('@components/sidebarLeft/tabs/backgroundColor')).default;
}, 60e3);

test.each([
  [0x008dd0, '#008dd0', true],
  [0x0000ff, '#0000ff', false],
  [0x000000, '#000000', false]
])('opening the screen shows the saved colour %i and saves nothing', async(color, hex, isPreset) => {
  mocks.shown.mockClear();
  mocks.themeController.setWallpaperForCurrentTheme.mockClear();
  mocks.themeController.getThemeSettings.mockReturnValue({wallpaper: makeColorWallPaper(color)});
  mocks.tab = {
    container: document.createElement('div'),
    middlewareHelper: getMiddleware(),
    listenerSetter: new ListenerSetter()
  };
  const root = document.body.appendChild(document.createElement('div'));
  const dispose = render(() => <BackgroundColor />, root);

  await vi.waitFor(() => expect(mocks.shown).toHaveBeenCalledExactlyOnceWith(hex));
  await new Promise((resolve) => setTimeout(resolve, 40));
  expect(mocks.themeController.setWallpaperForCurrentTheme).not.toHaveBeenCalled();
  expect(root.querySelector<HTMLElement>('.grid-item.active')?.dataset.color).toBe(isPreset ? hex : undefined);

  dispose();
  root.remove();
});
