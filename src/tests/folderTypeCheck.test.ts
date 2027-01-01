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

test.each(['row', 'chip', 'filtered chip'])('the search keeps focus after a mouse pick and removal via the %s', (via) => {
  registerHotReloadGuard({appDialogsManager: {createChatList: () => document.createElement('ul')} as any});
  const middleware = getMiddleware();
  const selector = new AppSelectPeers({
    appendTo: document.body,
    middleware: middleware.get(),
    managers: {} as any,
    noInstantLoad: true,
    noPlaceholder: true
  });
  onTestFinished(() => {
    middleware.destroy();
    selector.container.remove();
  });

  const row = document.createElement('a');
  row.className = 'row';
  row.dataset.peerId = 'groups';
  row.append(selector.checkbox());
  selector.list.append(row);
  const {input} = selector;
  const pick = (target: HTMLElement) => {
    // jsdom leaves focus in place even when the browser would take it away.
    if(target.dispatchEvent(new MouseEvent('mousedown', {bubbles: true, cancelable: true, detail: 1}))) input.blur();
    target.dispatchEvent(new MouseEvent('click', {bubbles: true, detail: 1}));
    expect(document.activeElement).toBe(input);
  };

  row.tabIndex = 0;
  row.focus();
  row.click();
  expect(document.activeElement).toBe(row);
  simulateClickEvent(row);
  expect(document.activeElement).toBe(row);

  input.focus();
  pick(row);
  expect(selector.getSelected()).toEqual(['groups']);
  if(via === 'filtered chip') row.remove();
  input.value = 'em';
  pick(via === 'row' ? row : selector.container.querySelector<HTMLElement>('.selector-user-avatar')!);
  expect(selector.getSelected()).toEqual([]);
  expect(input.value).toBe('em');
});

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
