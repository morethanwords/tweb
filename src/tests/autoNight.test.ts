// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import {SETTINGS_INIT} from '@config/state';
import contextMenuController from '@helpers/contextMenuController';
import {simulateClickEvent} from '@helpers/dom/clickEvent';
import mediaSizes from '@helpers/mediaSizes';
import {getMiddleware} from '@helpers/middleware';
import noop from '@helpers/noop';
import copy from '@helpers/object/copy';
import themeController from '@helpers/themeController';
import appImManager from '@lib/appImManager';
import rootScope from '@lib/rootScope';
import {appSettings, setAppSettingsSilent} from '@stores/appSettings';
import {stubComponentGlobals} from '@/tests/helpers/browserGlobals';
import {installLocalStrings} from '@/tests/helpers/localLangPack';
import {stubSystemDark} from '@/tests/helpers/systemColorScheme';

vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));
vi.mock('@lib/appDialogsManager', () => import('@/tests/mocks/stubModule'));
vi.mock('@lib/appImManager', () => ({default: {openUrl: vi.fn()}}));
vi.mock('@lib/uiNotificationsManager', () => import('@/tests/mocks/stubModule'));
vi.mock('@lib/accounts/switchAccount', () => ({}));
vi.mock('@components/slider', () => ({default: class {}, SliderSuperTab: class {}}));
vi.mock('@components/dialogsContextMenu', () => ({}));
vi.mock('@components/appSearchSuper', () => ({}));
vi.mock('@components/sidebarLeft/emojiStatusPicker', () => ({}));

let sidebar: typeof import('@components/sidebarLeft').default;

beforeAll(async() => {
  stubComponentGlobals();
  installLocalStrings();
  rootScope.managers = {appStateManager: {setByKey: vi.fn()}, apiManager: {setThemeParams: vi.fn()}} as any;
  vi.spyOn(rootScope, 'dispatchEvent').mockImplementation(rootScope.dispatchEventSingle.bind(rootScope));
  sidebar = (await import('@components/sidebarLeft')).default;
}, 30000);

beforeEach(() => {
  setAppSettingsSilent(copy(SETTINGS_INIT));
  mediaSizes.isMobile = false;
});

async function toggleDarkMode(systemDark = false) {
  stubSystemDark(window, systemDark);
  themeController.setThemeListener();
  const menu = await sidebar['createMoreSubmenu']({middleware: getMiddleware().get()}, noop);
  document.body.append(menu);
  contextMenuController.openBtnMenu(menu, () => menu.remove());
  simulateClickEvent(menu.querySelector<HTMLElement>('[role="menuitem"]')!);
  await vi.waitFor(() => expect(contextMenuController.isOpened()).toBe(false));
}

test.each([
  [false, 'night', false],
  [true, 'day', false],
  [false, 'night', true]
] as const)('the More menu switches at once and tells how to get System Default back (system dark: %s, to %s, mobile: %s)', async(dark, expected, mobile) => {
  mediaSizes.isMobile = mobile;
  await toggleDarkMode(dark);
  expect(appSettings.theme).toBe(expected);
  expect(document.querySelector('.popup-confirmation')).toBeNull();
  const toast = document.querySelector('.toast.is-visible');
  expect(toast?.textContent).toBe('System Default theme is disabled. Settings');
  toast!.querySelector('a')!.click();
  expect(appImManager.openUrl).toHaveBeenLastCalledWith('tg://settings/appearance/auto-night-mode');
});

test('a manual theme switches immediately to the remembered variant', async() => {
  setAppSettingsSilent('theme', 'night');
  setAppSettingsSilent('lastThemeNames', 'light', 'light');
  await toggleDarkMode();
  expect(appSettings.theme).toBe('light');
  expect(document.querySelector('.toast.is-visible')).toBeNull();
});
