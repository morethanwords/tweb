/*
 * The AI translate plugin end to end against a stand-in ChatInput that
 * mirrors the real one's shape (see contracts.ts) — in particular that core's
 * editor binds its own Enter-to-send keydown on the input element when it is
 * created, i.e. BEFORE the plugin gets a chance to add anything.
 */

vi.hoisted(() => {
  // the real helper graph (rich text → custom emoji) builds one at import
  globalThis.IntersectionObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as any;
});

const mocks = vi.hoisted(() => ({
  setByKey: vi.fn(() => Promise.resolve()),
  translateText: vi.fn(),
  gatherContext: vi.fn(async(): Promise<any[]> => [{sender: 'Ann', text: 'hi'}]),
  confirmationPopup: vi.fn(() => Promise.resolve()),
  openSettingsTab: vi.fn(),
  toastNew: vi.fn()
}));

vi.mock('@lib/rootScope', () => ({default: {managers: {appStateManager: {setByKey: mocks.setByKey}}}}));
vi.mock('@environment/touchSupport', () => ({default: false}));
vi.mock('@environment/userAgent', async(orig) => ({...(await orig<object>()), IS_MOBILE: false, IS_APPLE: false}));
vi.mock('@components/confirmationPopup', () => ({default: mocks.confirmationPopup}));
vi.mock('@components/toast', () => ({toastNew: mocks.toastNew}));
vi.mock('@components/putPreloader', () => ({putPreloader: vi.fn()}));
vi.mock('@/plugins/sdk/ui', () => ({openSettingsTab: mocks.openSettingsTab}));
vi.mock('@/plugins/aiTranslate/settingsTab', () => ({AiTranslateSettingsTab: class {}}));
vi.mock('@/plugins/aiTranslate/settingsEntry', () => ({default: (): null => null}));
vi.mock('@/plugins/aiTranslate/contextGatherer', () => ({gatherContext: mocks.gatherContext}));
vi.mock('@/plugins/aiTranslate/translateService', () => ({translateText: mocks.translateText}));
vi.mock('@helpers/dom/getRichValueWithCaret', () => ({
  default: (el: HTMLElement) => ({value: el.textContent, entities: [] as any[], caretPos: -1})
}));
vi.mock('@lib/tinyld/detect', () => ({default: vi.fn(async() => 'ru')}));

vi.mock('@components/chat/input', async() => {
  const {default: ListenerSetter} = await import('@helpers/listenerSetter');
  const {default: isSendShortcutPressed} = await import('@helpers/dom/isSendShortcutPressed');

  class FakeChatInput {
    public listenerSetter = new ListenerSetter();
    public chat = {peerId: 100 as PeerId, threadId: undefined as number};
    public managers = {};
    public chatInput = document.createElement('div');
    public messageInput = document.createElement('div');
    public inputMessageContainer = document.createElement('div');
    public btnSend = document.createElement('button');
    public btnSendContainer: HTMLDivElement;
    public editMsgId: number;
    public onUpdateSendBtn = vi.fn();
    public sendMessage = vi.fn();

    constructor() {
      // core's editor: Enter-to-send bound on the input itself, first
      this.listenerSetter.add(this.messageInput)('keydown', (e: KeyboardEvent) => {
        if(isSendShortcutPressed(e)) this.sendMessage();
      });
      this.inputMessageContainer.append(this.messageInput);
      this.chatInput.append(this.inputMessageContainer);
      document.body.append(this.chatInput);
      this.constructPeerHelpers();
    }

    public constructPeerHelpers() {
      this.btnSendContainer = document.createElement('div');
      this.btnSendContainer.append(this.btnSend);
      this.chatInput.append(this.btnSendContainer);
    }

    public createButtonIcon(className = '') {
      const button = document.createElement('button');
      button.classList.add(...className.split(' ').filter(Boolean));
      return button;
    }

    public isInputEmpty() {
      return !this.messageInput.textContent.trim();
    }

    public setInputValue(value: string) {
      this.messageInput.textContent = value;
    }

    public updateSendBtn() {}
  }

  return {default: FakeChatInput};
});

import ChatInput from '@components/chat/input';
import {setAppSettingsSilent} from '@stores/appSettings';
import {applyFilter, resetHooks, getSlotComponents} from '@/plugins/sdk/hooks';
import {disposeAllPlugins, installPlugins} from '@/plugins/sdk/plugin';
import aiTranslatePlugin from '@/plugins/aiTranslate';
import {getTranslateButton, translateAndSend} from '@/plugins/aiTranslate/chatInput';
import {aiTranslateSettings, AI_TRANSLATE_DEFAULTS} from '@/plugins/aiTranslate/settings';

type Fake = ChatInput & {sendMessage: ReturnType<typeof vi.fn>, updateSendBtn(): void};
const newInput = () => new (ChatInput as any)() as Fake;
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

const pressEnter = (input: Fake) => {
  const e = new KeyboardEvent('keydown', {key: 'Enter', bubbles: true, cancelable: true});
  input.messageInput.dispatchEvent(e);
  return e;
};

function configure(values: Partial<typeof AI_TRANSLATE_DEFAULTS>) {
  setAppSettingsSilent({
    sendShortcut: 'enter',
    plugins: {aiTranslate: {...AI_TRANSLATE_DEFAULTS, apiKey: 'sk', ...values}}
  } as any);
}

describe('aiTranslate plugin', () => {
  beforeEach(async() => {
    vi.clearAllMocks();
    mocks.translateText.mockResolvedValue('hola');
    configure({});
    await installPlugins([aiTranslatePlugin]);
  });

  afterEach(() => {
    disposeAllPlugins();
    resetHooks();
  });

  describe('filters', () => {
    test('outgoing messages become translatable', () => {
      expect(applyFilter('translation.includeOutgoing', false, {message: {pFlags: {out: true}} as any})).toBe(true);
    });

    test('text translations get the AI fallback; rich and summary do not', async() => {
      const unchanged = {_: 'textWithEntities', text: 'привет', entities: []} as any;
      const ctx = {text: 'привет', lang: 'en'};

      expect(applyFilter('translation.result', unchanged, {...ctx, kind: 'rich'})).toBe(unchanged);
      expect(applyFilter('translation.result', unchanged, {...ctx, kind: 'summary'})).toBe(unchanged);
      expect(await applyFilter('translation.result', unchanged, {...ctx, kind: 'text'})).toEqual(
        {_: 'textWithEntities', text: 'hola', entities: []}
      );
    });

    test('a cache-only miss stays a miss', () => {
      expect(applyFilter('translation.result', undefined, {kind: 'text', text: 'x', lang: 'en', onlyCache: true})).toBeUndefined();
    });

    test('registers the settings entry', () => {
      expect(getSlotComponents('settings.sections')()).toHaveLength(1);
    });
  });

  describe('composer', () => {
    test('adds a translate button that follows the input being empty', () => {
      const input = newInput();
      const button = getTranslateButton(input);
      expect(button.parentElement).toBe(input.btnSendContainer);
      expect(button.classList.contains('hide')).toBe(true);

      input.messageInput.textContent = 'hi';
      input.updateSendBtn();
      expect(button.classList.contains('hide')).toBe(false);

      input.editMsgId = 5;
      input.updateSendBtn();
      expect(button.classList.contains('hide')).toBe(true);
    });

    test('Enter sends normally while "Enter translates" is off', async() => {
      const input = newInput();
      input.messageInput.textContent = 'hello';
      pressEnter(input);
      await flush();
      expect(input.sendMessage).toHaveBeenCalledOnce();
      expect(mocks.translateText).not.toHaveBeenCalled();
    });

    test('Enter translates instead of sending the original when enabled', async() => {
      configure({enterTranslates: true});
      const input = newInput();
      input.messageInput.textContent = 'hello';

      const e = pressEnter(input);
      expect(e.defaultPrevented).toBe(true);
      await flush();

      expect(mocks.translateText).toHaveBeenCalledOnce();
      expect(mocks.translateText.mock.calls[0][0]).toMatchObject({
        text: 'hello',
        targetLanguage: 'Spanish',
        context: [{sender: 'Ann', text: 'hi'}]
      });
      expect(input.messageInput.textContent).toBe('hola');
      // exactly one send — the translated one; core's listener never fired
      expect(input.sendMessage).toHaveBeenCalledOnce();
    });

    test('without auto-send the translation replaces the input for review', async() => {
      configure({autoSend: false});
      const input = newInput();
      input.messageInput.textContent = 'hello';
      await translateAndSend(input);
      expect(input.messageInput.textContent).toBe('hola');
      expect(input.sendMessage).not.toHaveBeenCalled();
      expect(input.chatInput.classList.contains('is-locked')).toBe(false);
    });

    test('switching chats mid-translation restores the text and does not send', async() => {
      let resolve: (v: string) => void;
      mocks.translateText.mockReturnValue(new Promise((r) => resolve = r));
      const input = newInput();
      input.messageInput.textContent = 'hello';

      const done = translateAndSend(input);
      await flush();
      input.chat.peerId = 200 as PeerId;
      resolve('hola');
      await done;

      expect(input.messageInput.textContent).toBe('hello');
      expect(input.sendMessage).not.toHaveBeenCalled();
      expect(mocks.toastNew).toHaveBeenCalled();
    });

    test('shows a translating overlay while in flight, and removes it after', async() => {
      let resolve: (v: string) => void;
      mocks.translateText.mockReturnValue(new Promise((r) => resolve = r));
      configure({autoSend: false});
      const input = newInput();
      input.messageInput.textContent = 'hello';

      const done = translateAndSend(input);
      await flush();
      expect(input.inputMessageContainer.querySelector('.translating-indicator')).not.toBeNull();
      expect(input.messageInput.textContent).toBe('');
      expect(input.chatInput.classList.contains('is-locked')).toBe(true);

      resolve('hola');
      await done;
      expect(input.inputMessageContainer.querySelector('.translating-indicator')).toBeNull();
      expect(input.messageInput.textContent).toBe('hola');
    });

    test('a failure restores the original text and reports it', async() => {
      mocks.translateText.mockRejectedValue(new Error('EMPTY_RESPONSE'));
      const input = newInput();
      input.messageInput.textContent = 'hello';
      await translateAndSend(input);

      expect(input.messageInput.textContent).toBe('hello');
      expect(mocks.confirmationPopup).toHaveBeenCalledWith(expect.objectContaining({
        description: 'Translation returned empty result'
      }));
      expect(input.btnSend.classList.contains('hide')).toBe(false);
    });

    test('unconfigured: points at settings and never calls the model', async() => {
      configure({apiKey: ''});
      const input = newInput();
      input.messageInput.textContent = 'hello';
      await translateAndSend(input);
      await flush();

      expect(mocks.translateText).not.toHaveBeenCalled();
      expect(mocks.openSettingsTab).toHaveBeenCalledOnce();
    });

    test('a second trigger while one is in flight is ignored', async() => {
      let resolve: (v: string) => void;
      mocks.translateText.mockReturnValue(new Promise((r) => resolve = r));
      const input = newInput();
      input.messageInput.textContent = 'hello';

      const first = translateAndSend(input);
      await translateAndSend(input);
      resolve('hola');
      await first;
      expect(mocks.translateText).toHaveBeenCalledOnce();
    });

    test('uninstalling the plugin leaves new inputs untouched', () => {
      disposeAllPlugins();
      const input = newInput();
      expect(getTranslateButton(input)).toBeUndefined();
      input.messageInput.textContent = 'hello';
      pressEnter(input);
      expect(input.sendMessage).toHaveBeenCalledOnce();
    });
  });

  test('migrates settings stored by the pre-SDK version', async() => {
    disposeAllPlugins();
    setAppSettingsSilent({plugins: undefined, aiTranslate: {apiKey: 'old', model: 'm/x', bogus: 1}} as any);
    await installPlugins([aiTranslatePlugin]);
    expect(aiTranslateSettings.get('apiKey')).toBe('old');
    expect(aiTranslateSettings.get('model')).toBe('m/x');
    expect((aiTranslateSettings.values as any).bogus).toBeUndefined();
  });
});
