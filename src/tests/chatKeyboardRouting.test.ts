// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/appImManagerUi';
import {AppImManager} from '@lib/appImManager';
import appDialogsManager from '@lib/appDialogsManager';
import Modes from '@config/modes';
import {attachClickEvent} from '@helpers/dom/clickEvent';
import contextMenuController from '@helpers/contextMenuController';
import createElementFromMarkup from '@helpers/createElementFromMarkup';
import flushTimers from '@/tests/helpers/flushTimers';

const callbacks = vi.hoisted(() => [] as Array<(event: KeyboardEvent) => Promise<void>>);
const browser = vi.hoisted(() => ({shown: false}));
const platform = vi.hoisted(() => ({isApple: false}));
vi.mock('@environment/userAgent', async(importOriginal) => {
  const original = await importOriginal<typeof import('@environment/userAgent')>();
  return {...original, get IS_APPLE() { return platform.isApple; }};
});
vi.mock('@components/browser', async(importOriginal) => ({
  ...await importOriginal<typeof import('@components/browser')>(),
  isInAppBrowserShown: () => browser.shown
}));
vi.mock('@helpers/appWindow', async(importOriginal) => ({
  ...await importOriginal<typeof import('@helpers/appWindow')>(),
  bindActiveWindowListener: (_target: unknown, type: string, callback: (event: KeyboardEvent) => Promise<void>) => {
    if(type === 'keydown') callbacks.push(callback);
    return () => {};
  }
}));

afterEach(() => {
  Modes.a11y = false;
});

test('Alt+Down while a voice message is recorded opens the next chat only once the recording is discarded', async() => {
  const {handler, host} = attachHandler();
  const setPeer = vi.fn();
  let discard: (() => void) | undefined;
  Object.assign(host, {
    managers: {dialogsStorage: {getNextDialog: async() => ({peerId: 5})}},
    setPeer,
    leaveRecording: AppImManager.prototype.leaveRecording
  });
  Object.assign(host.chat.input, {
    recordingController: {preventsClose: (proceed: () => void) => !!(discard = proceed)}
  });
  const pressAltDown = async(repeat = false) => {
    await press(handler, document.body, {key: 'ArrowDown', code: 'ArrowDown', altKey: true, repeat});
    await flushTimers();
  };

  await pressAltDown();
  expect(setPeer).not.toHaveBeenCalled();
  discard!();
  expect(setPeer).toHaveBeenCalledWith({peerId: 5});

  discard = undefined;
  Object.assign(host.chat.input, {recording: true});
  await pressAltDown(true);
  expect(discard, 'held down, it does not ask again').toBeUndefined();

  setPeer.mockClear();
  Object.assign(host.chat.input, {recording: false, recordingController: {preventsClose: () => false}});
  await pressAltDown();
  expect(setPeer).toHaveBeenCalledWith({peerId: 5});
});

let lastHost: {chat: {input: object}};
function attachHandler(chat: Record<string, unknown> = {}) {
  const redirect = vi.fn();
  const input = document.createElement('div');
  Object.defineProperty(input, 'isContentEditable', {value: true});
  const columnEl = document.createElement('div');
  columnEl.append(input);
  const host = {
    columnEl,
    chat: {input: {messageInput: input, passEventToInput: redirect}, selection: {isSelecting: false} as {isSelecting: boolean, selectionDeleteBtn?: HTMLElement}},
    isChatColumnShown: AppImManager.prototype.isChatColumnShown
  };
  lastHost = host;
  callbacks.length = 0;
  (AppImManager.prototype as unknown as {attachKeydownListener(): void}).attachKeydownListener.call(host);
  const handler = callbacks[callbacks.length - 1];
  expect(handler).toBeDefined();
  return {handler, host, redirect, input, columnEl, chatInput: host.chat.input as typeof host.chat.input & {isFieldReplaced?: boolean}};
}

const press = (handler: (event: KeyboardEvent) => Promise<void>, target: Element, init: Partial<KeyboardEvent>) =>
  handler({code: '', target, isTrusted: true, defaultPrevented: false, ...init} as unknown as KeyboardEvent);

const CONTROLS = ['<button>Bold</button>', '<input type="checkbox">', '<a href="#">Link</a>'];

test('native controls retain keyboard activation instead of sending the chat draft', async() => {
  Modes.a11y = true;
  const {handler, redirect} = attachHandler();
  for(const html of [...CONTROLS, '<button><span>Icon</span></button>', '<select><option>Language</option></select>', '<div role="button">Action</div>']) {
    const container = document.createElement('div');
    container.innerHTML = html;
    const target = container.querySelector('span') || container.firstElementChild;
    await handler({key: 'Enter', code: 'Enter', target, isTrusted: true, defaultPrevented: false} as unknown as KeyboardEvent);
    expect(redirect).not.toHaveBeenCalled();
  }
  const target = document.createElement('div');
  await handler({key: 'Enter', code: 'Enter', target, isTrusted: true, defaultPrevented: true} as unknown as KeyboardEvent);
  expect(redirect).not.toHaveBeenCalled();
  await handler({key: 'Enter', code: 'Enter', target, isTrusted: true, defaultPrevented: false} as unknown as KeyboardEvent);
  expect(redirect).toHaveBeenCalledTimes(1);
});

describe('without the a11y layer', () => {
  test('the keys still go to the composer from a control focused in the chat, as before it', async() => {
    const {handler, redirect, columnEl} = attachHandler();
    const button = document.createElement('button');
    columnEl.append(button);
    await press(handler, button, {key: 'Enter'});
    expect(redirect).toHaveBeenCalledTimes(1);
  });

  test.each([...CONTROLS, '<input type="radio">'])('%s beside the chat keeps the keys it is operated with, not what is typed', async(html) => {
    const {handler, redirect} = attachHandler();
    const target = createElementFromMarkup(html);
    for(const init of [
      {key: 'Enter'}, {key: 'Enter', altKey: true}, {key: 'Tab'}, {key: 'Shift', shiftKey: true}, {key: ' '}, {key: 'ArrowLeft'}
    ]) await press(handler, target, init);
    expect(redirect).not.toHaveBeenCalled();
    await press(handler, target, {key: 'a'});
    expect(redirect).toHaveBeenCalledTimes(1);
  });

  test('an arrow in a field beside the chat does not reach the shortcut that edits the last message', async() => {
    const {handler, chatInput} = attachHandler();
    // the shortcut asks it first
    const canTypePlain = vi.fn(() => false);
    Object.assign(chatInput, {canTypePlain});
    await press(handler, document.createElement('input'), {key: 'ArrowUp'});
    expect(canTypePlain).not.toHaveBeenCalled();
    await press(handler, document.createElement('div'), {key: 'ArrowUp'});
    expect(canTypePlain).toHaveBeenCalledTimes(1);
  });
});

describe('an arrow with a modifier in the message field', () => {
  const pressArrow = async(init: Partial<KeyboardEvent>, isInputEmpty = false) => {
    const {handler, input} = attachHandler();
    const preventDefault = vi.fn();
    Object.assign(lastHost.chat.input, {
      canTypePlain: () => true,
      isInputEmpty: () => isInputEmpty,
      getDictationTurn: (): undefined => undefined,
      replyToMsgId: 5
    });
    Object.assign(lastHost.chat, {canSend: async() => false, bubbles: {getMiddleware: () => () => true}});
    await handler({code: init.key, target: input, isTrusted: true, defaultPrevented: false, preventDefault, stopPropagation: vi.fn(), ...init} as unknown as KeyboardEvent);
    return !!preventDefault.mock.calls.length;
  };

  beforeAll(() => {
    Object.assign(appDialogsManager, {selection: {hasAddToFolderOpen: () => false}});
  });

  afterEach(() => {
    platform.isApple = false;
  });

  test.each([
    ['Ctrl+Shift+Up', {key: 'ArrowUp', ctrlKey: true, shiftKey: true}],
    ['Cmd+Shift+Down', {key: 'ArrowDown', metaKey: true, shiftKey: true}],
    ['Alt+Shift+Up', {key: 'ArrowUp', altKey: true, shiftKey: true}]
  ])('%s selects the text being typed: neither a reply nor another chat comes of it', async(_name, init) => {
    expect(await pressArrow(init)).toBe(false);
  });

  test('Ctrl+Up replies, over a text being typed too', async() => {
    expect(await pressArrow({key: 'ArrowUp', ctrlKey: true})).toBe(true);
  });

  test('on a Mac Cmd+Up moves the caret in a text and replies from an empty field', async() => {
    platform.isApple = true;
    expect(await pressArrow({key: 'ArrowUp', metaKey: true})).toBe(false);
    expect(await pressArrow({key: 'ArrowUp', metaKey: true}, true)).toBe(true);
  });
});

test('copying leaves the selection on the page where it is, pasting goes to the composer', async() => {
  const {handler, redirect} = attachHandler();
  const target = document.createElement('div');
  await press(handler, target, {key: 'c', code: 'KeyC', ctrlKey: true});
  await press(handler, target, {key: 'c', code: 'KeyC', metaKey: true});
  await press(handler, target, {key: 'Insert', code: 'Insert', ctrlKey: true});
  await press(handler, target, {key: 'Insert', code: 'Numpad0', ctrlKey: true});
  expect(redirect).not.toHaveBeenCalled();
  await press(handler, target, {key: 'Insert', code: 'Insert', shiftKey: true});
  expect(redirect).toHaveBeenCalledTimes(1);
});

describe('no key on the page reaches a composer that may be covered', () => {
  afterEach(() => {
    browser.shown = false;
    delete (document as {fullscreenElement?: Element}).fullscreenElement;
  });

  test('by the in-app browser open over the chat', async() => {
    const {handler, redirect} = attachHandler();
    browser.shown = true;
    await press(handler, document.body, {key: 'Enter'});
    await press(handler, document.body, {key: 'a', code: 'KeyA'});
    expect(redirect).not.toHaveBeenCalled();

    browser.shown = false;
    await press(handler, document.body, {key: 'Enter'});
    expect(redirect).toHaveBeenCalledTimes(1);
  });

  test('by a button in its place, like Join', async() => {
    const {handler, redirect, chatInput} = attachHandler();
    chatInput.isFieldReplaced = true;
    await press(handler, document.body, {key: 'Enter'});
    await press(handler, document.body, {key: 'a', code: 'KeyA'});
    expect(redirect).not.toHaveBeenCalled();

    chatInput.isFieldReplaced = false;
    await press(handler, document.body, {key: 'Enter'});
    expect(redirect).toHaveBeenCalledTimes(1);
  });

  test('by what is in full screen', async() => {
    const {handler, redirect, input} = attachHandler();
    const fullScreen = document.createElement('div');
    Object.defineProperty(document, 'fullscreenElement', {value: fullScreen, configurable: true});
    await press(handler, document.body, {key: 'Enter'});
    await press(handler, document.body, {key: 'a', code: 'KeyA'});
    expect(redirect).not.toHaveBeenCalled();

    fullScreen.append(input);
    await press(handler, document.body, {key: 'Enter'});
    expect(redirect).toHaveBeenCalledTimes(1);
  });
});

describe('Delete with messages selected', () => {
  const press = async(options: {selecting?: boolean, disabled?: boolean, target?: HTMLElement, event?: Partial<KeyboardEvent>} = {}) => {
    const onDelete = vi.fn();
    const button = document.createElement('button');
    button.toggleAttribute('disabled', !!options.disabled);
    attachClickEvent(button, onDelete);
    const {handler, host} = attachHandler();
    host.chat.selection = {isSelecting: options.selecting ?? true, selectionDeleteBtn: button};
    await handler({
      key: 'Delete',
      code: 'Delete',
      target: options.target ?? document.body,
      isTrusted: true,
      defaultPrevented: false,
      preventDefault: () => {},
      stopPropagation: () => {},
      stopImmediatePropagation: () => {},
      ...options.event
    } as unknown as KeyboardEvent);
    return onDelete;
  };

  test('asks to delete them, as the button does', async() => {
    expect(await press()).toHaveBeenCalledTimes(1);
    expect(await press({event: {key: 'Backspace', code: 'Backspace'}})).toHaveBeenCalledTimes(1);
  });

  test('works from the checkbox a message was selected with', async() => {
    Modes.a11y = true;
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    expect(await press({target: checkbox})).toHaveBeenCalledTimes(1);
  });

  test('does nothing when some cannot be deleted, or while the key is held down', async() => {
    expect(await press({disabled: true})).not.toHaveBeenCalled();
    expect(await press({event: {repeat: true}})).not.toHaveBeenCalled();
  });

  test('does nothing over an open menu', async() => {
    const isOpened = vi.spyOn(contextMenuController, 'isOpened').mockReturnValue(true);
    expect(await press()).not.toHaveBeenCalled();
    isOpened.mockRestore();
  });

  test('stays with a field being typed in, and with a chat where nothing is selected', async() => {
    expect(await press({target: document.createElement('input')})).not.toHaveBeenCalled();
    expect(await press({selecting: false})).not.toHaveBeenCalled();
  });
});
