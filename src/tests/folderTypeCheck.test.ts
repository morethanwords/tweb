// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import {getMiddleware} from '@helpers/middleware';
import {simulateClickEvent} from '@helpers/dom/clickEvent';
import ListenerSetter from '@helpers/listenerSetter';
import {registerHotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import AppSelectPeers from '@components/appSelectPeers';
import IncludedChats from '@components/sidebarLeft/tabs/includedChats';
import {renderSolidJSTab} from '@components/solidJsTabs/scaffoldSolidJSTab';
import makeDialogFilter from '@/tests/helpers/dialogFilter';

vi.mock('@components/popups/limit', () => ({default: vi.fn()}));
vi.mock('@components/avatarNew', () => ({avatarNew: () => ({node: document.createElement('span'), setIcon() {}})}));
vi.mock('@helpers/liteMode', () => ({default: {isAvailable: () => false}}));

test.each([
  ['included', 'groups', 'bots'],
  ['excluded', 'exclude_read', 'exclude_muted']
])('removing the %s chip for %s clears its checkbox and keeps %s', async(type, key, kept) => {
  registerHotReloadGuard({appDialogsManager: {createChatList: () => document.createElement('ul')} as any});
  vi.spyOn(AppSelectPeers.prototype, 'loadFirst').mockImplementation(() => {});
  const onSetFilter = vi.fn();
  const tab = {
    payload: {type, filter: makeDialogFilter(2, 4, {pFlags: {[key]: true, [kept]: true}}), onSetFilter},
    container: document.createElement('div'),
    header: document.createElement('div'),
    content: document.createElement('div'),
    middlewareHelper: getMiddleware(),
    listenerSetter: new ListenerSetter(),
    close: vi.fn(),
    managers: {
      appUsersManager: {getContacts: async() => []},
      filtersStorage: {getDialogFilters: async() => []},
      apiManager: {getAppConfig: async() => ({})}
    }
  };
  const rendered = renderSolidJSTab(IncludedChats, tab as any, tab.content);
  try {
    await rendered.ready;
    const checkbox = tab.container.querySelector<HTMLInputElement>(`.folder-category-button[data-peer-id="${key}"] input`)!;
    expect(checkbox.checked).toBe(true);
    simulateClickEvent(tab.container.querySelector<HTMLElement>(`.selector-user[data-key="${key}"]`)!);
    expect(checkbox.checked).toBe(false);
    simulateClickEvent(tab.header.querySelector<HTMLElement>('.btn-confirm')!);
    await vi.waitFor(() => expect(onSetFilter).toHaveBeenCalledWith(expect.objectContaining({pFlags: {[kept]: true}})));
  } finally {
    rendered.dispose();
    tab.listenerSetter.removeAll();
    tab.middlewareHelper.destroy();
    vi.restoreAllMocks();
  }
});
