// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/appImManagerUi';
import {AppImManager} from '@lib/appImManager';
import Modes from '@config/modes';

const callbacks = vi.hoisted(() => [] as Array<(event: KeyboardEvent) => Promise<void>>);
const browser = vi.hoisted(() => ({shown: false}));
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

function attachHandler() {
  const redirect = vi.fn();
  const input = document.createElement('div');
  Object.defineProperty(input, 'isContentEditable', {value: true});
  const host = {
    chat: {input: {messageInput: input, passEventToInput: redirect}, selection: {isSelecting: false}},
    isChatColumnShown: AppImManager.prototype.isChatColumnShown
  };
  callbacks.length = 0;
  (AppImManager.prototype as unknown as {attachKeydownListener(): void}).attachKeydownListener.call(host);
  const handler = callbacks[callbacks.length - 1];
  expect(handler).toBeDefined();
  return {handler, redirect, input, chatInput: host.chat.input as typeof host.chat.input & {isFieldReplaced?: boolean}};
}

test('native controls retain keyboard activation instead of sending the chat draft', async() => {
  Modes.a11y = true;
  const {handler, redirect} = attachHandler();
  for(const html of ['<button>Bold</button>', '<button><span>Icon</span></button>', '<select><option>Language</option></select>', '<input type="checkbox">', '<a href="#">Link</a>', '<div role="button">Action</div>']) {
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

test('without the a11y layer the keys still go to the composer from a focused control, as before it', async() => {
  const {handler, redirect} = attachHandler();
  const container = document.createElement('div');
  container.innerHTML = '<button>Bold</button>';
  await handler({key: 'Enter', code: 'Enter', target: container.firstElementChild, isTrusted: true, defaultPrevented: false} as unknown as KeyboardEvent);
  expect(redirect).toHaveBeenCalledTimes(1);
});

test('copying leaves the selection on the page where it is, pasting goes to the composer', async() => {
  const {handler, redirect} = attachHandler();
  const target = document.createElement('div');
  const press = (init: Partial<KeyboardEvent>) => handler({target, isTrusted: true, defaultPrevented: false, ...init} as unknown as KeyboardEvent);
  await press({key: 'c', code: 'KeyC', ctrlKey: true});
  await press({key: 'c', code: 'KeyC', metaKey: true});
  await press({key: 'Insert', code: 'Insert', ctrlKey: true});
  await press({key: 'Insert', code: 'Numpad0', ctrlKey: true});
  expect(redirect).not.toHaveBeenCalled();
  await press({key: 'Insert', code: 'Insert', shiftKey: true});
  expect(redirect).toHaveBeenCalledTimes(1);
});

describe('no key on the page reaches a composer that may be covered', () => {
  const press = (handler: (event: KeyboardEvent) => Promise<void>, key: string) => handler({
    key,
    code: key === 'Enter' ? 'Enter' : 'KeyA',
    target: document.body,
    isTrusted: true,
    defaultPrevented: false
  } as unknown as KeyboardEvent);

  afterEach(() => {
    browser.shown = false;
    delete (document as {fullscreenElement?: Element}).fullscreenElement;
  });

  test('by the in-app browser open over the chat', async() => {
    const {handler, redirect} = attachHandler();
    browser.shown = true;
    await press(handler, 'Enter');
    await press(handler, 'a');
    expect(redirect).not.toHaveBeenCalled();

    browser.shown = false;
    await press(handler, 'Enter');
    expect(redirect).toHaveBeenCalledTimes(1);
  });

  test('by a button in its place, like Join', async() => {
    const {handler, redirect, chatInput} = attachHandler();
    chatInput.isFieldReplaced = true;
    await press(handler, 'Enter');
    await press(handler, 'a');
    expect(redirect).not.toHaveBeenCalled();

    chatInput.isFieldReplaced = false;
    await press(handler, 'Enter');
    expect(redirect).toHaveBeenCalledTimes(1);
  });

  test('by what is in full screen', async() => {
    const {handler, redirect, input} = attachHandler();
    const fullScreen = document.createElement('div');
    Object.defineProperty(document, 'fullscreenElement', {value: fullScreen, configurable: true});
    await press(handler, 'Enter');
    await press(handler, 'a');
    expect(redirect).not.toHaveBeenCalled();

    fullScreen.append(input);
    await press(handler, 'Enter');
    expect(redirect).toHaveBeenCalledTimes(1);
  });
});
