// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import Modes from '@config/modes';
import {onTestFinished} from 'vitest';
import {createRoot, createSignal} from 'solid-js';
import {getMiddleware} from '@helpers/middleware';
import {simulateClickEvent} from '@helpers/dom/clickEvent';
import pause from '@helpers/schedulers/pause';
import {MESSAGE_ID_OFFSET} from '@appManagers/constants';
import {registerHotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import rootScope from '@lib/rootScope';
import Chat from '@components/chat/chat';
import {ChatType} from '@components/chat/chatType';
import messagePage from '@/tests/helpers/messagePage';
import pressKey from '@/tests/helpers/pressKey';

const {part, stub} = vi.hoisted(() => ({
  part: () => ({default: class {
    container = document.createElement('div');
    chatInput = document.createElement('div');
    listenerSetter = {add: () => vi.fn()};
    scrollable = {container: this.container};
    construct() {}
    constructUtils() {}
    constructPeerHelpers() {}
    setReactionsHoverListeners() {}
    attachContainerListeners() {}
    init() {}
    setInChatQuery() {}
    updateGoDownVisibility() {}
    setFloating() {}
    createScrollSaver() {return {save() {}, restore() {}};}
  }}),
  stub: () => ({default: {}})
}));
vi.mock('@components/chat/topbar', part);
vi.mock('@components/chat/bubbles', part);
vi.mock('@components/chat/input', part);
vi.mock('@components/chat/selection', part);
vi.mock('@components/chat/contextMenu', part);
vi.mock('@components/chat/priceChangedInterceptor', part);
vi.mock('@components/sidebarRight/tabs/sharedMediaTab', stub);
vi.mock('@components/chat/undoablePaidTooltip', stub);
vi.mock('@components/popups/newMedia', stub);
vi.mock('@components/chat/bubbles/chatBackground', stub);
vi.mock('@components/chat/bubblelessBackground', stub);
vi.mock('@helpers/themeController', stub);
vi.mock('@helpers/solid/animations', () => ({default: (props: {children: HTMLElement}) => () => props.children}));
vi.mock('@components/appNavigationController', () => ({default: {pushItem() {}, removeItem() {}}}));
vi.mock('@lib/apiManagerProxy', () => ({default: {getPeer: () => ({_: 'user'})}}));
vi.mock('@environment/overlayScrollSupport', () => ({IS_OVERLAY_SCROLL_SUPPORTED: () => true}));
vi.mock('@helpers/liteMode', () => ({default: {getAnimationLevel: () => 0, isAvailable: () => false}}));
vi.mock('@helpers/canvas/getTextWidth', () => ({default: () => 10}));
vi.mock('@helpers/mediaSizes', () => ({default: {}, ScreenSize: {mobile: 1}, useMediaSizes: () => ({get activeScreen() {return screenSize();}})}));
vi.mock('@lib/langPack', () => ({
  default: {format: (key: string) => key},
  i18n: (key: string, args = []) => Object.assign(document.createElement('span'), {textContent: [key, ...args].join(' ')}),
  _i18n: vi.fn()
}));
vi.mock('@components/inputField', () => ({default: class {
  container = document.createElement('div');
  input = this.container.appendChild(document.createElement('input'));
  get value() {return this.input.value;}
  set value(value: string) {this.input.value = value;}
  isEmpty() {return !this.input.value;}
}}));
vi.mock('@components/connectionStatus', () => ({default: {ANIMATION_DURATION: 0}}));
vi.mock('@components/popups/datePicker', stub);
vi.mock('@components/stories/openStoriesSearch', stub);
vi.mock('@components/stackedAvatars', stub);
vi.mock('@components/chat/reactions', stub);
vi.mock('@components/chat/reaction', stub);
vi.mock('@stores/premium', () => ({default: () => () => false}));
vi.mock('@lib/richTextProcessor/wrapEmojiText', () => ({default: (text: string) => text}));
vi.mock('@components/appSelectPeers', () => ({default: {renderEntity: () => ({element: document.createElement('div'), promises: []})}}));
vi.mock('@components/peerTitle', () => ({default: class {element = document.createElement('b');}}));
vi.mock('@components/avatarNew', () => import('@/tests/mocks/avatarNew'));
vi.mock('@components/wrappers/peerTitle', () => ({default: () => 'Bob'}));
vi.mock('@components/rowTsx', () => ({default: (props: {class: string}) => Object.assign(document.createElement('div'), {className: props.class})}));

const [screenSize, setScreenSize] = createSignal(1);
const peerId = (105).toPeerId(true);
const threadId = MESSAGE_ID_OFFSET + 9;
const author = (8).toPeerId();
const word = 'invoice';
const get = (selector: string) => document.querySelector<HTMLElement>(selector)!;
const toggleList = () => get('.chat-search-footer-type').click();

async function openSearch(options: Parameters<Chat['initSearch']>[0], mobile = true) {
  setScreenSize(mobile ? 1 : 2);
  Element.prototype.animate = vi.fn(() => ({finished: Promise.resolve()})) as any;
  const messages = messagePage(peerId, MESSAGE_ID_OFFSET + 74, 3);
  const getHistory = vi.fn(async({query}: {query: string}) => {
    const found = query === 'absent' ? [] : messages;
    return {messages: found, count: found.length, isEnd: {top: true}};
  });
  const getParticipants = vi.fn(async() => ({participants: [{_: 'channelParticipant', user_id: 9}], count: 1}));
  rootScope.managers = {
    appMessagesManager: {getHistory, toggleHistoryKeySubscription() {}},
    appProfileManager: {getParticipants}
  } as any;
  const chat = Object.assign(Object.create(Chat.prototype), {
    peerId, threadId, type: ChatType.Chat, isForum: true, isAnyGroup: true,
    middlewareHelper: getMiddleware(), container: document.createElement('div'), setMessageId: vi.fn()
  });
  registerHotReloadGuard({
    appImManager: {chat} as any,
    appDialogsManager: {addDialogAndSetLastMessage: ({message}: {message: {mid: number}}) => ({
      dom: {containerEl: Object.assign(document.createElement('div'), {className: 'chatlist-chat', textContent: String(message.mid)})}
    })} as any
  });

  document.body.append(chat.container);
  createRoot((dispose) => {
    onTestFinished(dispose);
    chat.init();
  });
  onTestFinished(() => {
    chat.middlewareHelper.destroy();
    chat.container.remove();
  });
  chat.initSearch(options);
  await pause(0);
  const input = get('.topbar-search-input') as HTMLInputElement;
  input.focus();
  return {chat, input, getHistory, getParticipants};
}

test('Enter opens a match and leaves the next arrow in chat search', async() => {
  const {chat, input} = await openSearch({query: word}, false);
  const hits = document.querySelectorAll<HTMLElement>('.topbar-search-left-results-list .chatlist-chat');
  pressKey(input, 'Enter');
  await pause(0);
  expect(chat.setMessageId).toHaveBeenCalledWith(expect.objectContaining({lastMsgId: Number(hits[0].textContent)}));
  expect(document.activeElement).toBe(input);
  pressKey(input, 'ArrowUp');
  expect(hits[2].classList.contains('menu-open')).toBe(true);
  simulateClickEvent(hits[2]);
  expect(document.activeElement).not.toBe(input);
});

test('Up with the mobile results collapsed does not reach the chat shortcut', async() => {
  const {input} = await openSearch({query: word});
  toggleList();
  pressKey(input, 'Enter');
  expect(get('.chat-search-results.active')).toBeNull();
  const shortcut = vi.fn();
  document.body.addEventListener('keydown', shortcut);
  onTestFinished(() => document.body.removeEventListener('keydown', shortcut));
  pressKey(document.activeElement!, 'ArrowUp');
  expect(shortcut).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(input);
});

test('an empty search by author and word on desktop names the word', async() => {
  const {input, getHistory} = await openSearch({filterPeerId: author}, false);
  expect(get('.topbar-search-left-results-list .chatlist-chat')).toBeTruthy();
  input.value = 'absent';
  input.dispatchEvent(new Event('input'));
  const empty = '.topbar-search-left-results-empty';
  await vi.waitFor(() => expect(get(empty)).toBeTruthy());
  expect(getHistory).toHaveBeenLastCalledWith(expect.objectContaining({query: 'absent', fromPeerId: author}));
  expect(get(empty).textContent).toBe('Search.Empty absent');
});

test('Enter submits an edited chat search before it can select a result', async() => {
  const {chat, input, getHistory} = await openSearch({query: word, filterPeerId: author}, false);
  const match = messagePage(peerId, MESSAGE_ID_OFFSET + 73, 1);
  getHistory.mockResolvedValueOnce({messages: match, count: 1, isEnd: {top: true}});
  const enter = () => input.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true, cancelable: true}));
  input.value = 'invoice March';
  input.dispatchEvent(new Event('input'));
  enter();
  await pause(0);
  expect(chat.setMessageId).not.toHaveBeenCalled();
  expect(getHistory).toHaveBeenLastCalledWith(expect.objectContaining({query: input.value, fromPeerId: author}));
  expect(document.activeElement).toBe(input);

  enter();
  await pause(0);
  expect(chat.setMessageId).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    lastMsgId: match[0].mid, highlight: {type: 'search', query: input.value}
  }));
});

test('desktop search disables up at the oldest match and down at the newest', async() => {
  const {chat} = await openSearch({query: word}, false);
  const up = get('[aria-label="Chat.Search.PreviousResult"]') as HTMLButtonElement;
  const down = get('[aria-label="Chat.Search.NextResult"]') as HTMLButtonElement;
  const hits = document.querySelectorAll<HTMLElement>('.topbar-search-left-results-list .chatlist-chat');
  expect(up.disabled).toBe(false);
  expect(down.disabled).toBe(false);
  simulateClickEvent(hits[2]);
  await pause(0);
  expect(chat.setMessageId).toHaveBeenLastCalledWith(expect.objectContaining({lastMsgId: Number(hits[2].textContent)}));
  expect(up.disabled).toBe(true);
  down.click();
  await pause(0);
  expect(chat.setMessageId).toHaveBeenLastCalledWith(expect.objectContaining({lastMsgId: Number(hits[1].textContent)}));
  expect(up.disabled).toBe(false);
  down.click();
  await pause(0);
  expect(chat.setMessageId).toHaveBeenLastCalledWith(expect.objectContaining({lastMsgId: Number(hits[0].textContent)}));
  expect(down.disabled).toBe(true);
  up.click();
  expect(down.disabled).toBe(false);
});

test('removing the author on desktop goes on looking for the word among everybody', async() => {
  const {getHistory, getParticipants, input} = await openSearch({query: word, filterPeerId: author}, false);
  getHistory.mockClear();
  simulateClickEvent(get('.topbar-search-input-entity'));
  await vi.waitFor(() => expect(getHistory).toHaveBeenCalledWith(expect.objectContaining({query: word, fromPeerId: undefined})));
  expect(getParticipants).not.toHaveBeenCalled();
  expect(input.value).toBe(word);
});

test('removing the author on desktop with no word opens the choice of another', async() => {
  const {getHistory, getParticipants, input} = await openSearch({query: '', filterPeerId: author}, false);
  getHistory.mockClear();
  simulateClickEvent(get('.topbar-search-input-entity'));
  expect(getParticipants).toHaveBeenCalledWith(expect.objectContaining({filter: {_: 'channelParticipantsSearch', q: ''}}));
  expect(getHistory).not.toHaveBeenCalled();
  expect(input.value).toBe('');
});

test('the author can be removed from the keyboard in RTL', async() => {
  const dir = document.documentElement.dir;
  const a11y = Modes.a11y;
  document.documentElement.dir = 'rtl';
  Modes.a11y = true;
  onTestFinished(() => {
    document.documentElement.dir = dir;
    Modes.a11y = a11y;
  });
  const {input, getParticipants} = await openSearch({query: '', filterPeerId: author}, false);
  const chip = get('.topbar-search-input-entity');
  expect(chip.tabIndex).toBe(0);
  chip.focus();
  chip.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true, cancelable: true}));
  expect(getParticipants).toHaveBeenCalledWith(expect.objectContaining({filter: {_: 'channelParticipantsSearch', q: ''}}));
  expect(document.activeElement).toBe(input);
});

test('closing search on a phone restores the pinned message', async() => {
  const {chat} = await openSearch({});
  const header = chat.topbar.container;
  expect(header.classList.contains('hide-pinned')).toBe(true);
  setScreenSize(2);
  expect.soft(header.classList.contains('hide-pinned')).toBe(false);
  setScreenSize(1);
  expect(header.classList.contains('hide-pinned')).toBe(true);
  simulateClickEvent(get('.input-search-back'));
  await pause(0);
  expect(get('.topbar-search-container')).toBeNull();
  expect(header.classList.contains('hide-pinned')).toBe(false);
});

test.each(['absent', ''])('an expanded list gives way to the chat when the new query is "%s"', async(query) => {
  const {input} = await openSearch({query: word, filterPeerId: query ? author : undefined});
  toggleList();
  expect(get('.chat-search-results.active')).toBeTruthy();
  input.value = query;
  input.dispatchEvent(new Event('input'));
  expect(get('.chat-search-results.active')).toBeNull();
  await vi.waitFor(() => expect(get('.chat-search-footer-count').textContent).toBe(query ? 'NoResult' : ''));
  expect(get('.chat-search-results.active')).toBeNull();
  expect(input.isConnected).toBe(true);
});

const memberButton = '.chat-search-footer [aria-label="Search.Member"]';

test('editing a mobile search hides old matches before the next answer', async() => {
  const {input, getHistory} = await openSearch({query: word});
  toggleList();
  input.value = 'receipt';
  input.dispatchEvent(new Event('input'));
  expect(get('.chat-search-results.active')).toBeNull();
  expect(getHistory).toHaveBeenLastCalledWith(expect.objectContaining({query: word}));
});

test('the mobile member button starts with an empty member query', async() => {
  const {input, getParticipants} = await openSearch({query: word});
  simulateClickEvent(get(memberButton));
  expect(input.value).toBe('');
  expect(getParticipants).toHaveBeenCalledWith(expect.objectContaining({filter: {_: 'channelParticipantsSearch', q: ''}}));
  input.value = 'Bo';
  input.dispatchEvent(new Event('input'));
  expect(get('.chat-search-results.active')).toBeTruthy();
});

test('the mobile footer keeps the calendar alone while a sender is selected, as the wide window does', async() => {
  await openSearch({query: word, filterPeerId: author});
  expect(get(memberButton)).toBeNull();
  expect(get('.chat-search-footer [aria-label="JumpToDate"]')).toBeTruthy();
});

test('removing the author on mobile goes on looking for the word among everybody', async() => {
  const {getHistory, getParticipants, input} = await openSearch({query: word, filterPeerId: author});
  getHistory.mockClear();
  simulateClickEvent(get('.topbar-search-input-entity'));
  await vi.waitFor(() => expect(getHistory).toHaveBeenCalledWith(expect.objectContaining({query: word, fromPeerId: undefined})));
  expect(getParticipants).not.toHaveBeenCalled();
  expect(input.value).toBe(word);
});

test('removing the author on mobile with no word opens the choice of another', async() => {
  const {getHistory, getParticipants, input} = await openSearch({query: '', filterPeerId: author});
  getHistory.mockClear();
  simulateClickEvent(get('.topbar-search-input-entity'));
  expect(getParticipants).toHaveBeenCalledWith(expect.objectContaining({filter: {_: 'channelParticipantsSearch', q: ''}}));
  expect(getHistory).not.toHaveBeenCalled();
  expect(input.value).toBe('');
  await pause(0);
  simulateClickEvent(get('.chat-search-results.active .topbar-search-left-sender'));
  expect(getHistory).toHaveBeenLastCalledWith(expect.objectContaining({threadId, fromPeerId: 9, query: ''}));
  expect(get('.chat-search-results.active')).toBeNull();
  await pause(0);
  expect(get(memberButton)).toBeNull();
  input.dispatchEvent(new KeyboardEvent('keydown', {key: 'Backspace'}));
  expect(get('.chat-search-results.active')).toBeTruthy();
  input.dispatchEvent(new KeyboardEvent('keydown', {key: 'Backspace'}));
  expect(get('.chat-search-results.active')).toBeNull();
  expect(get(memberButton)).toBeTruthy();
  expect(get('.chat-search-footer [aria-label="JumpToDate"]')).toBeTruthy();
});
