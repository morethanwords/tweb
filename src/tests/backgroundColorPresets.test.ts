// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputEditorNodes';
import '@helpers/peerIdPolyfill';
import {render} from 'solid-js/web';
import BackgroundColor from '@components/sidebarLeft/tabs/backgroundColor';
import {simulateClickEvent} from '@helpers/dom/clickEvent';
import ListenerSetter from '@helpers/listenerSetter';
import {getMiddleware} from '@helpers/middleware';

const tab = {
  container: document.createElement('div'),
  listenerSetter: new ListenerSetter(),
  middlewareHelper: getMiddleware()
};
const save = vi.fn();

vi.mock('@components/solidJsTabs/superTabProvider', () => ({useSuperTab: () => [tab]}));
vi.mock('@lib/solidjs/hotReloadGuard', () => ({
  useHotReloadGuard: () => ({
    themeController: {
      getTheme: () => ({name: 'day'}),
      getThemeSettings: () => ({wallpaper: save.mock.lastCall?.[0]}),
      setWallpaperForCurrentTheme: save
    },
    appImManager: {applyCurrentTheme() {}}
  })
}));

afterEach(() => vi.useRealTimers());

test('choosing wallpaper presets saves each colour once and leaves no running timers', () => {
  vi.useFakeTimers();
  const dispose = render(BackgroundColor, tab.container);
  vi.advanceTimersByTime(0);

  const presets = tab.container.querySelectorAll<HTMLElement>('.grid-item');
  for(let i = 0; i < 3; ++i) {
    simulateClickEvent(presets[i]);
    vi.advanceTimersByTime(500);
    expect(tab.container.querySelector('.grid-item.active')).toBe(presets[i]);
  }

  dispose();
  tab.listenerSetter.removeAll();
  tab.middlewareHelper.destroy();
  vi.advanceTimersByTime(1000);

  expect(save).toHaveBeenCalledTimes(3);
  expect(vi.getTimerCount()).toBe(0);
});
