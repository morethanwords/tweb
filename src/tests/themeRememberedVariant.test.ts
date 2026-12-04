// The Dark Mode switch goes back to the dark or light theme picked last: a pick is remembered (`lastThemeNames`) by
// the thread of the site it was made in. A theme picked in another thread comes with what that thread remembered.
import themeController from '@helpers/themeController';
import rootScope from '@lib/rootScope';
import {joinDeepPath} from '@helpers/object/setDeepProperty';
import {setAppSettingsSilent} from '@stores/appSettings';

const setByKey = vi.fn(() => Promise.resolve());
const THEME = joinDeepPath('settings', 'theme');
const REMEMBERED_DARK = joinDeepPath('settings', 'lastThemeNames', 'dark');

beforeAll(() => {
  void themeController;
  rootScope.managers = {appStateManager: {setByKey}} as any;
});

beforeEach(() => setAppSettingsSilent({lastThemeNames: {dark: 'night', light: 'day'}} as any));

beforeEach(() => setByKey.mockClear());

const picked = (theme: string, writtenElsewhere?: boolean) => {
  rootScope.dispatchEventSingle('settings_updated', {key: THEME, value: theme, settings: {} as any, writtenElsewhere});
};

const remembered = () => (setByKey.mock.calls as unknown as [string, unknown][]).filter(([key]) => key === REMEMBERED_DARK);

test('a theme picked here is remembered', () => {
  picked('tinted');
  expect(remembered()).toEqual([[REMEMBERED_DARK, 'tinted']]);
});

test('a theme another thread picked is not remembered again here', () => {
  picked('tinted', true);
  expect(remembered()).toEqual([]);
});
