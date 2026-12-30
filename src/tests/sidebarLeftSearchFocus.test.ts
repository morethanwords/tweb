// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import {getMiddleware} from '@helpers/middleware';
import {stubComponentGlobals} from '@/tests/helpers/browserGlobals';
import pressKey from '@/tests/helpers/pressKey';

vi.mock('@lib/accounts/switchAccount', () => ({}));
vi.mock('@lib/accounts/addAccount', () => ({}));
vi.mock('@lib/uiNotificationsManager', () => ({}));
vi.mock('@components/sidebarLeft/emojiStatusPicker', () => ({}));
vi.mock('@components/sidebarLeft/foldersSidebarContent', () => ({}));
vi.mock('@components/sidebarLeft/tabs/createNewGroupTab', () => ({}));
vi.mock('@components/sidebarLeft/lockButton', () => ({}));
vi.mock('@components/appSelectPeers', () => ({}));
vi.mock('@components/clientPip', () => ({}));
vi.mock('@components/chat/reaction', () => ({}));
vi.mock('@helpers/dom/inputModality', () => ({default: () => true}));
vi.mock('@environment/touchSupport', () => ({default: true}));
vi.mock('@lib/appImManager', () => import('@/tests/mocks/stubModule'));
vi.mock('@lib/appDialogsManager', () => ({default: {selection: {isSelecting: false}}}));
vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));
vi.mock('@components/solidJsTabs', () => ({}));
vi.mock('@components/solidJsTabs/tabs', () => ({}));
vi.mock('@components/slider', () => ({default: class {}}));
vi.mock('@components/transition', () => ({default: () => vi.fn()}));
vi.mock('@components/appNavigationController', () => import('@/tests/mocks/stubModule'));
vi.mock('@components/dialogsContextMenu', () => ({default: class {attach() {}}}));
vi.mock('@components/searchGroup', () => ({
  createSearchGroup: () => ({setNameRight: vi.fn()})
}));
vi.mock('@components/scrollable', () => ({default: class {
  constructor(public element: HTMLElement) {}
  append(node: HTMLElement) {this.element.append(node);}
}}));
vi.mock('@components/appSearchSuper', () => ({default: class {
  container = document.createElement('div');
  nav = document.createElement('div');
  tabs = {inputMessagesFilterEmpty: document.createElement('div')};
  mediaTab = {type: 'chats'};
  mediaTabs = [this.mediaTab];
  mediaTabsMap = new Map();
  changeQuery = vi.fn();
  constructor() {this.container.append(this.nav);}
}}));

test.each(['ltr', 'rtl'])('a mouse pick of a global search filter or tab keeps typing in search (%s)', async(dir) => {
  stubComponentGlobals();
  const {AppSidebarLeft} = await import('@components/sidebarLeft');
  const {default: ChatTypeMenu} = await import('@components/chatTypeMenu');
  const feed = vi.spyOn(ChatTypeMenu.prototype, 'feedProps');
  const {default: I18n} = await import('@lib/langPack');
  I18n.forceRTL(dir === 'rtl');
  const sidebarEl = document.createElement('div');
  onTestFinished(() => {
    feed.mockRestore();
    sidebarEl.remove();
    I18n.forceRTL(undefined);
  });
  const search = document.createElement('div');
  search.id = 'search-container';
  sidebarEl.append(search);
  const input = document.createElement('input');
  sidebarEl.prepend(input);
  document.body.append(sidebarEl);
  const sidebar = {
    sidebarEl,
    inputSearch: {input, container: sidebarEl, value: ''},
    middlewareHelper: getMiddleware(),
    watchChannelsTabVisibility: vi.fn(),
    onSomethingOpenInsideChange: vi.fn(),
    backBtn: document.createElement('button'),
    newBtnMenu: document.createElement('div'),
    updateBtn: document.createElement('div'),
    buttonsContainer: document.createElement('div'),
    searchTriggerWhenCollapsed: document.createElement('div')
  };
  AppSidebarLeft.prototype.initSearch.call(sidebar as any).open();
  const helper = sidebarEl.querySelector('.search-helper')!;
  const tab = document.createElement('div');
  helper.previousElementSibling!.append(tab);
  const clickWithMouse = (target: HTMLElement) => {
    input.focus();
    target.dispatchEvent(new PointerEvent('pointerdown', {bubbles: true, pointerType: 'mouse'}));
    // jsdom does not move focus on an uncancelled mouse press.
    if(target.dispatchEvent(new MouseEvent('mousedown', {bubbles: true, cancelable: true}))) input.blur();
    target.dispatchEvent(new MouseEvent('click', {bubbles: true, detail: 1}));
    expect(document.activeElement).toBe(input);
  };
  clickWithMouse(tab);
  input.blur();
  feed.mock.calls[0][0].onChange!('groups');
  await Promise.resolve();
  expect(document.activeElement).toBe(input);

  const peer = document.createElement('div');
  peer.className = 'selector-user';
  peer.dataset.key = '42';
  helper.append(peer);
  clickWithMouse(peer);
  expect(peer.parentElement).toBe(sidebarEl);
  clickWithMouse(peer);
  expect(peer.isConnected).toBe(false);

  helper.append(peer);
  clickWithMouse(peer);
  expect(peer.parentElement).toBe(sidebarEl);
  sidebar.inputSearch.value = 'a';
  pressKey(input, 'Backspace');
  expect(peer.isConnected).toBe(true);
  sidebar.inputSearch.value = '';
  pressKey(input, 'Backspace');
  expect(peer.isConnected).toBe(false);

  tab.tabIndex = 0;
  tab.focus();
  tab.click();
  expect(document.activeElement).toBe(tab);

  input.blur();
  tab.dispatchEvent(new PointerEvent('pointerdown', {bubbles: true, pointerType: 'touch'}));
  tab.dispatchEvent(new MouseEvent('click', {bubbles: true, detail: 1}));
  expect(document.activeElement).not.toBe(input);
}, 60_000);
