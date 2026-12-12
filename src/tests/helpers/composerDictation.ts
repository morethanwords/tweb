import {useChatInputEditorHarness, TiptapEditorInternals} from '@/tests/helpers/chatInputEditorHarness';
import ComposerDictation, {type ComposerDictationOptions} from '@components/chat/dictation';
import type {DictationEffectOptions} from '@components/chat/dictation/dictationEffect';
import ListenerSetter from '@helpers/listenerSetter';
import {getMiddleware} from '@helpers/middleware';
import pause from '@helpers/schedulers/pause';
import getStream from '@lib/calls/helpers/getStream';
import {onTestFinished} from 'vitest';

export class FakeTrack extends EventTarget {
  public kind = 'audio';
  public readyState = 'live';
  public stop = vi.fn(() => this.readyState = 'ended');
}

export function installFakeMicrophone() {
  const track = new FakeTrack();
  const stream = {getAudioTracks: () => [track], getTracks: () => [track]};
  vi.mocked(getStream).mockReset().mockResolvedValue(stream as unknown as MediaStream);
  return track;
}

/** the browser's model (`LanguageModel`) the dictation asks for punctuation, answering with `prompt` */
export const promptApi = (prompt: unknown) => ({
  availability: async() => 'available',
  create: async() => {
    const session = {prompt, clone: async() => session, destroy: () => {}};
    return session;
  }
});

/** the browser's model puts a period after what it is asked to punctuate once `release` is called; gone with the test */
export function installDeferredPunctuation() {
  let release: () => void;
  (globalThis as any).LanguageModel = promptApi((text: string) => new Promise((resolve) => release = () => resolve(text + '.')));
  onTestFinished(() => {delete (globalThis as any).LanguageModel;});
  return {
    isAsked: () => !!release,
    release: () => release()
  };
}

export type ComposerDictationMountOptions = {
  canStart?: () => boolean,
  visuals?: boolean,
  screen?: boolean,
  onActiveChange?: (active: boolean) => void,
  onSendHeldChange?: (held: boolean) => void,
  managers?: ComposerDictationOptions['managers'],
  enhance?: ComposerDictationOptions['enhance'],
  setPlaceholder?: (placeholder: HTMLElement | undefined) => void,
  mayFocusField?: ComposerDictationOptions['mayFocusField'],
  onAvailabilityChange?: () => void,
  onKeyDown?: (event: KeyboardEvent) => boolean
};

/** `button` stands for the mic's menu row and the screen's Stop: a press starts the dictation where idle, else stops it. */
export function useComposerDictation() {
  const {mountEditor} = useChatInputEditorHarness();
  const mounted: (() => void)[] = [];

  afterEach(() => {
    mounted.splice(0).forEach((cleanup) => cleanup());
  });

  async function mount(value = 'Hi', options: ComposerDictationMountOptions = {}) {
    const {editor, input} = mountEditor(undefined, options.onKeyDown ? {onKeyDown: options.onKeyDown} : undefined);
    editor.setTextWithEntities(value);
    editor.focusAtEnd();
    const button = document.createElement('button');
    button.classList.add('hide');
    document.body.append(button);
    const listenerSetter = new ListenerSetter();
    const middlewareHelper = getMiddleware();
    let visuals: Pick<DictationEffectOptions, 'field' | 'textBox' | 'input' | 'holdHeight'>;
    let field: HTMLElement;
    if(options.visuals || options.screen) {
      field = document.createElement('div');
      field.append(input);
      document.body.append(field);
      if(options.visuals) visuals = {field, textBox: field, input, holdHeight: () => {}};
    }

    let screen: ComposerDictationOptions['screen'];
    if(options.screen) {
      const sendButton = document.createElement('button');
      const emojiButton = document.createElement('button');
      field.append(emojiButton, sendButton);
      screen = {field, sendButton, emojiButton};
    }

    const made: {dictation?: ComposerDictation} = {};
    const sync = () => {
      const {dictation} = made;
      const state = (dictation as any)?.state as string;
      const listening = state === 'listening' || state === 'stopping';
      button.setAttribute('aria-pressed', '' + listening);
      if(state === 'preparing' || state === 'stopping') button.setAttribute('aria-busy', 'true');
      else button.removeAttribute('aria-busy');
      button.classList.toggle('hide', !dictation?.isAvailable());
    };
    const dictation = made.dictation = new ComposerDictation({
      getEditor: () => editor,
      middleware: middlewareHelper.get(),
      canStart: options.canStart,
      onActiveChange: options.onActiveChange,
      onSendHeldChange: options.onSendHeldChange,
      onStateChange: sync,
      managers: options.managers,
      enhance: options.enhance,
      setPlaceholder: options.setPlaceholder,
      mayFocusField: options.mayFocusField,
      onAvailabilityChange: () => {
        sync();
        options.onAvailabilityChange?.();
      },
      visuals,
      screen
    });
    button.addEventListener('click', () => {
      if(dictation.isActive) dictation.pressStop();
      else void dictation.start();
    });
    const detachMenu = dictation.attachLanguageMenu(button, false);
    sync();
    mounted.push(() => {
      detachMenu();
      middlewareHelper.destroy();
      listenerSetter.removeAll();
      button.remove();
      field?.remove();
    });
    await pause(0);
    const text = () => editor.getRichValue(false, false).value;
    const tiptap = (editor as TiptapEditorInternals).editor;
    return {editor, tiptap, button, dictation, middlewareHelper, listenerSetter, text, screen};
  }

  return {mount};
}

export async function openDictationLanguageMenu(button: HTMLElement) {
  button.dispatchEvent(new MouseEvent('contextmenu', {bubbles: true, cancelable: true}));
  for(let i = 0; i < 3; ++i) await pause(0);
  const menus = document.querySelectorAll<HTMLElement>('.btn-menu');
  const menu = menus[menus.length - 1];
  return {menu, items: [...menu.querySelectorAll<HTMLElement>('.btn-menu-item')]};
}
