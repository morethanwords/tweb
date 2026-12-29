// @vitest-environment ./src/tests/domEnv.ts
import {typeTextThroughEditorView} from '@/tests/helpers/chatInputEditorHarness';
import {FakeTrack, installDeferredPunctuation, installFakeMicrophone, openDictationLanguageMenu, promptApi, useComposerDictation, type ComposerDictationMountOptions} from '@/tests/helpers/composerDictation';
import {FakeSpeechRecognition, useFakeSpeechRecognition} from '@/tests/helpers/fakeSpeechRecognition';
import askDictationViaGoogle from '@components/chat/dictation/askDictationViaGoogle';
import {createDictationSubmenu, getDictationLanguageButtons} from '@components/chat/dictation/languagePill';
import {getAppWindow} from '@helpers/appWindow';
import {DEFAULT_MENU_WINDOW_MARGIN} from '@helpers/positionMenu';
import {toastNew} from '@components/toast';
import appMediaPlaybackController from '@components/appMediaPlaybackController';
import contextMenuController from '@helpers/contextMenuController';
import getStream from '@lib/calls/helpers/getStream';
import pause from '@helpers/schedulers/pause';
import liteMode from '@helpers/liteMode';
import DictationEffect from '@components/chat/dictation/dictationEffect';
import {selectDictationLanguage} from '@lib/dictation/dictationPreferences';
import isSendShortcutPressed from '@helpers/dom/isSendShortcutPressed';
import {setAppSettingsSilent} from '@stores/appSettings';

vi.mock('@helpers/appWindow', async(importOriginal) => {
  const actual = await importOriginal<typeof import('@helpers/appWindow')>();
  return {...actual, getAppWindow: vi.fn(actual.getAppWindow)};
});
vi.mock('@components/toast', async() => (await import('@/tests/helpers/composerDictationMocks')).toast());
vi.mock('@lib/calls/helpers/getStream', async() => (await import('@/tests/helpers/composerDictationMocks')).getStream());
vi.mock('@components/appMediaPlaybackController', async() => (await import('@/tests/helpers/composerDictationMocks')).mediaPlayback());
vi.mock('@lib/dictation/speechAvailability', async() => (await import('@/tests/helpers/composerDictationMocks')).speechAvailability());
vi.mock('@components/chat/dictation/askDictationViaGoogle', () => ({default: vi.fn()}));
vi.mock('@lib/dictation/tinyasr', async() => (await import('@/tests/helpers/composerDictationMocks')).tinyAsr());

describe('dictation: the composer button', () => {
  const browser = useFakeSpeechRecognition();
  const {mount} = useComposerDictation();
  let track: FakeTrack;

  beforeEach(() => {
    track = installFakeMicrophone();
    vi.mocked(toastNew).mockClear();
    localStorage.removeItem('tweb-dictation-auto');
    localStorage.removeItem('tweb-dictation-langs');
    localStorage.removeItem('tweb-dictation-google');
    vi.mocked(askDictationViaGoogle).mockReset();
  });

  async function startListening(value?: string, options?: ComposerDictationMountOptions) {
    const context = await mount(value, options);
    context.button.click();
    await pause(0);
    const {instances} = FakeSpeechRecognition;
    const recognition = instances[instances.length - 1];
    return {...context, recognition};
  }

  const toastKeys = () => vi.mocked(toastNew).mock.calls.map(([options]) => options.langPackKey);

  test('is shown only where one of the person\'s languages can be recognised', async() => {
    const {button} = await mount();
    expect(button.classList.contains('hide')).toBe(false);
    expect(button.getAttribute('aria-pressed')).toBe('false');

    FakeSpeechRecognition.available.mockResolvedValue('unavailable');
    expect((await mount()).button.classList.contains('hide')).toBe(false);
    browser.brands = [{brand: 'Microsoft Edge'}, {brand: 'Chromium'}];
    expect((await mount()).button.classList.contains('hide')).toBe(true);

    FakeSpeechRecognition.available.mockResolvedValue('available');
    browser.userAgent += ' Electron/38.2.0';
    expect((await mount()).button.classList.contains('hide')).toBe(true);
  });

  test('a language with no model on the device goes to Google once the person agrees, and only then', async() => {
    browser.languages = ['uk-UA', 'en-US'];
    FakeSpeechRecognition.available.mockImplementation(async({langs: [lang]}) => lang.startsWith('uk') ? 'unavailable' : 'available');
    selectDictationLanguage('uk-UA');

    vi.mocked(askDictationViaGoogle).mockResolvedValue(false);
    const declined = await startListening();
    expect(askDictationViaGoogle).toHaveBeenCalledTimes(1);
    expect(declined.recognition).toBeUndefined();
    expect(getStream).not.toHaveBeenCalled();
    expect(declined.button.getAttribute('aria-pressed')).toBe('false');
    expect(localStorage.getItem('tweb-dictation-google')).toBeNull();

    vi.mocked(askDictationViaGoogle).mockResolvedValue(true);
    const agreed = await startListening();
    expect(agreed.recognition.lang).toBe('uk-UA');
    expect(agreed.recognition.processLocally).toBe(false);
    agreed.recognition.emit([['привіт', true]]);
    expect(agreed.text()).toBe('Hi привіт');
    agreed.dictation.cancel();

    const again = await startListening();
    expect(askDictationViaGoogle).toHaveBeenCalledTimes(2);
    expect(again.recognition.processLocally).toBe(false);
    expect(FakeSpeechRecognition.install).not.toHaveBeenCalled();
  });

  test('a language the browser failed to answer about never goes to Google, consent or not', async() => {
    browser.languages = ['uk-UA', 'en-US'];
    selectDictationLanguage('uk-UA');
    localStorage.setItem('tweb-dictation-google', '1');
    FakeSpeechRecognition.available.mockImplementation(async({langs: [lang]}) => lang.startsWith('uk') ? 'unavailable' : 'available');
    const context = await mount();
    FakeSpeechRecognition.available.mockImplementation(async({langs: [lang]}) => {
      if(lang.startsWith('uk')) throw new Error('probe failed');
      return 'available';
    });
    context.button.click();
    await pause(0);
    expect(FakeSpeechRecognition.instances).toHaveLength(0);
    expect(FakeSpeechRecognition.install).not.toHaveBeenCalled();
    expect(askDictationViaGoogle).not.toHaveBeenCalled();
    expect(toastKeys()).toEqual(['Dictation.Unavailable']);
  });

  test('a lost connection to Google is said as such', async() => {
    FakeSpeechRecognition.available.mockResolvedValue('unavailable');
    localStorage.setItem('tweb-dictation-google', '1');
    const {recognition} = await startListening();
    expect(recognition.processLocally).toBe(false);
    recognition.fail('network');
    expect(toastKeys()).toEqual(['Dictation.Network']);
  });

  test('types what is said, on the microphone the person chose, until pressed again', async() => {
    const {button, recognition, text} = await startListening();
    expect(getStream).toHaveBeenCalledTimes(1);
    expect(recognition.startArgs).toEqual([track]);
    expect(recognition.processLocally).toBe(true);
    expect(button.getAttribute('aria-pressed')).toBe('true');

    recognition.emit([['how', false]]);
    recognition.emit([['how are you', true], ['fine', false]]);
    expect(text()).toBe('Hi how are you fine');

    button.click();
    expect(recognition.stop).toHaveBeenCalled();
    recognition.end();
    expect(text()).toBe('Hi how are you fine');
    expect(button.getAttribute('aria-pressed')).toBe('false');
    expect(track.stop).toHaveBeenCalled();
    expect(toastKeys()).toEqual([]);
  });

  test('a recognizer that never says it ended is let go of, and heard no more', async() => {
    const {button, recognition, text} = await startListening();
    recognition.emit([['almost', false]]);
    vi.useFakeTimers();
    try {
      button.click();
      vi.advanceTimersByTime(3e3);
    } finally {
      vi.useRealTimers();
    }

    expect(button.getAttribute('aria-pressed')).toBe('false');
    expect(recognition.abort).toHaveBeenCalled();
    expect(track.stop).toHaveBeenCalled();
    expect(text()).toBe('Hi almost');
    recognition.emit([['almost done', true]]);
    expect(text()).toBe('Hi almost');
  });

  test('punctuation said aloud is typed as marks', async() => {
    const {recognition, text} = await startListening();
    recognition.emit([['how are you question mark', true], ['new line fine comma', false]]);
    expect(text()).toBe('Hi how are you?\nFine,');
  });

  describe('once the listening ends, the browser\'s own model', () => {
    let answer: (text: string) => Promise<string>;

    beforeEach(() => {
      (globalThis as any).LanguageModel = promptApi((text: string) => answer(text));
    });

    afterEach(() => {
      delete (globalThis as any).LanguageModel;
    });

    test('puts in what was not said, as a step Undo takes back', async() => {
      answer = async() => 'And so, my fellow Americans, ask not.';
      const {recognition, button, text, editor} = await startListening('');
      recognition.emit([['and so my fellow Americans ask not', true]]);
      expect(text()).toBe('And so my fellow Americans ask not');
      button.click();
      recognition.end();
      await pause(0);
      expect(text()).toBe('And so, my fellow Americans, ask not.');
      editor.undo();
      expect(text()).toBe('And so my fellow Americans ask not');
    });

    test('is not listened to once the person has typed', async() => {
      let resolve!: (text: string) => void;
      answer = () => new Promise((r) => resolve = r);
      const {recognition, button, text, tiptap} = await startListening('');
      recognition.emit([['hello there', true]]);
      button.click();
      recognition.end();
      await pause(0);
      typeTextThroughEditorView(tiptap, '!');
      resolve('Hello, there.');
      await pause(0);
      expect(text()).toBe('Hello there!');
    });

    test('is not put in once the dictation was cancelled or started again', async() => {
      const resolves: ((text: string) => void)[] = [];
      answer = () => new Promise((r) => resolves.push(r));
      const {recognition, button, text, dictation} = await startListening('');
      recognition.emit([['hello there', true]]);
      button.click();
      recognition.end();
      await pause(0);
      dictation.cancel();
      resolves[0]('Hello, there.');
      await pause(0);
      expect(text()).toBe('Hello there');

      const restarted = await startListening('');
      restarted.recognition.emit([['good morning', true]]);
      restarted.button.click();
      restarted.recognition.end();
      await pause(0);
      restarted.button.click();
      await pause(0);
      resolves[resolves.length - 1]('Good morning.');
      await pause(0);
      expect(restarted.text()).toBe('Good morning');
    });

    test('is not put in once the message is being sent', async() => {
      let resolve!: (text: string) => void;
      answer = () => new Promise((r) => resolve = r);
      const {recognition, button, text, dictation} = await startListening('');
      recognition.emit([['hello there', true]]);
      button.click();
      recognition.end();
      await pause(0);
      dictation.finishForSend();
      resolve('Hello, there.');
      await pause(0);
      expect(text()).toBe('Hello there');
    });
  });

  test('a message sent while it listens goes with the words the field shows, and nothing changes them after', async() => {
    const {recognition, button, text, dictation} = await startListening();
    recognition.emit([['how are', true], ['you', false]]);
    dictation.finishForSend();
    expect(recognition.abort).toHaveBeenCalled();
    expect(track.stop).toHaveBeenCalled();
    expect(button.getAttribute('aria-pressed')).toBe('false');
    expect(text()).toBe('Hi how are you');
    recognition.emit([['how are you doing', true]]);
    recognition.end();
    expect(text()).toBe('Hi how are you');
  });

  test('a send that began before this dictation (a voice message decoded late) leaves it listening', async() => {
    const context = await mount('');
    const turn = context.dictation.turn;
    context.button.click();
    await pause(0);
    const {instances} = FakeSpeechRecognition;
    const recognition = instances[instances.length - 1];
    recognition.emit([['next message', false]]);
    context.dictation.finishForSend(turn);
    expect(recognition.abort).not.toHaveBeenCalled();
    expect(context.button.getAttribute('aria-pressed')).toBe('true');
    context.dictation.finishForSend(context.dictation.turn);
    expect(recognition.abort).toHaveBeenCalled();
  });

  test('a cancel that starts nothing (an availability refresh of an idle composer) leaves the draft to a send that began before it', async() => {
    const context = await mount('');
    const turn = context.dictation.turn;
    context.dictation.cancel();
    context.dictation.cancel();
    expect(context.dictation.turn).toBe(turn);
    context.button.click();
    await pause(0);
    expect(context.dictation.turn).not.toBe(turn);
  });

  describe('the provisional words shown are in the history, a recognition result one step with its final words', () => {
    test('on a send', async() => {
      const {recognition, dictation, text, editor} = await startListening('');
      recognition.emit([['hello there', false]]);
      expect(text()).toBe('Hello there');
      dictation.finishForSend();
      expect(text()).toBe('Hello there');
      expect(editor.undo()).toBe(true);
      expect(text()).toBe('');
    });

    test('when cancelled', async() => {
      const {recognition, dictation, text, editor} = await startListening('');
      recognition.emit([['hello there', false]]);
      dictation.cancel();
      expect(recognition.abort).toHaveBeenCalled();
      expect(text()).toBe('Hello there');
      expect(editor.undo()).toBe(true);
      expect(text()).toBe('');
    });

    test('when the person is about to type in the field', async() => {
      for(const event of [
        new KeyboardEvent('keydown', {key: 'a', bubbles: true}),
        new InputEvent('beforeinput', {bubbles: true, cancelable: true, inputType: 'insertText', data: 'x'})
      ]) {
        const {recognition, text, editor, button} = await startListening('');
        recognition.emit([['hello there', false]]);
        editor.input.dispatchEvent(event);
        expect(recognition.abort).toHaveBeenCalled();
        expect(button.getAttribute('aria-pressed')).toBe('false');
        expect(text()).toBe('Hello there');
        expect(editor.undo()).toBe(true);
        expect(text()).toBe('');
      }
    });

    test('on any undo or redo of the editor, a toolbar button\'s included', async() => {
      const {recognition, text, editor, button} = await startListening('');
      recognition.emit([['one', true], ['two', false]]);
      expect(text()).toBe('One two');
      expect(editor.undo()).toBe(true);
      await pause(0);
      expect(recognition.abort).toHaveBeenCalled();
      expect(button.getAttribute('aria-pressed')).toBe('false');
      expect(text()).toBe('One');
      expect(editor.undo()).toBe(true);
      expect(text()).toBe('');
    });

    test('an emoji picked from the panel goes after them, as an Undo step of its own', async() => {
      const {recognition, text, editor, button} = await startListening('');
      recognition.emit([['hello there', false]]);
      editor.replaceSelection('😀');
      expect(text()).toBe('Hello there😀');
      await pause(0);
      expect(recognition.abort).toHaveBeenCalled();
      expect(button.getAttribute('aria-pressed')).toBe('false');
      expect(editor.undo()).toBe(true);
      expect(text()).toBe('Hello there');
      expect(editor.undo()).toBe(true);
      expect(text()).toBe('');
    });

    test('the provisional words alone can be undone (the toolbar\'s Undo is on), which ends the listening', async() => {
      const {recognition, text, editor, button} = await startListening('');
      recognition.emit([['hello', false]]);
      expect(text()).toBe('Hello');
      expect(editor.canUndo()).toBe(true);
      expect(editor.undo()).toBe(true);
      expect(text()).toBe('');
      await pause(0);
      expect(recognition.abort).toHaveBeenCalled();
      expect(button.getAttribute('aria-pressed')).toBe('false');
    });

    test('a result revised and then final is one step', async() => {
      const {recognition, text, editor} = await startListening('');
      recognition.emit([['hello', true], ['wor', false]]);
      expect(text()).toBe('Hello wor');
      recognition.emit([['world', false]]);
      recognition.emit([['world', true]]);
      expect(text()).toBe('Hello world');
      expect(editor.undo()).toBe(true);
      expect(text()).toBe('Hello');
      expect(editor.undo()).toBe(true);
      expect(text()).toBe('');
    });

    test('but not on a touch that only scrolls the draft; a tap (its mousedown) ends it', async() => {
      const {recognition, editor, button, text} = await startListening('');
      recognition.emit([['hello there', false]]);
      const touch = (type: string) => {
        const event = Object.assign(new Event(type, {bubbles: true, cancelable: true}), {touches: [] as Touch[]});
        editor.input.dispatchEvent(event);
      };
      touch('touchstart');
      touch('touchmove');
      editor.input.dispatchEvent(new Event('scroll'));
      touch('touchend');
      await pause(0);
      expect(recognition.abort).not.toHaveBeenCalled();
      expect(button.getAttribute('aria-pressed')).toBe('true');

      touch('touchstart');
      touch('touchend');
      // * the editor places the caret from the point pressed, which jsdom does not lay out
      (document as any).elementFromPoint = (): null => null;
      try {
        editor.input.dispatchEvent(new MouseEvent('mousedown', {bubbles: true, cancelable: true}));
      } finally {
        delete (document as any).elementFromPoint;
      }
      expect(recognition.abort).toHaveBeenCalled();
      expect(button.getAttribute('aria-pressed')).toBe('false');
      expect(text()).toBe('Hello there');
    });

    test('but not on a key that changes nothing', async() => {
      const {recognition, editor, button} = await startListening('');
      recognition.emit([['hello there', false]]);
      editor.input.dispatchEvent(new KeyboardEvent('keydown', {key: 'Shift', bubbles: true}));
      editor.input.dispatchEvent(new KeyboardEvent('keydown', {key: 'c', ctrlKey: true, bubbles: true}));
      expect(recognition.abort).not.toHaveBeenCalled();
      expect(button.getAttribute('aria-pressed')).toBe('true');
    });

    test('the same in Document PiP, where the keys are not this window\'s KeyboardEvent', async() => {
      const {recognition, editor, button} = await startListening('');
      recognition.emit([['hello there', false]]);
      const pip = document.createElement('iframe');
      document.body.append(pip);
      const PipKeyboardEvent = (pip.contentWindow as any).KeyboardEvent as typeof KeyboardEvent;
      expect(PipKeyboardEvent).not.toBe(KeyboardEvent);
      editor.input.dispatchEvent(new PipKeyboardEvent('keydown', {key: 'Shift', bubbles: true}));
      editor.input.dispatchEvent(new PipKeyboardEvent('keydown', {key: 'c', ctrlKey: true, bubbles: true}));
      expect(recognition.abort).not.toHaveBeenCalled();
      expect(button.getAttribute('aria-pressed')).toBe('true');

      editor.input.dispatchEvent(new PipKeyboardEvent('keydown', {key: 'a', bubbles: true}));
      await pause(0);
      expect(recognition.abort).toHaveBeenCalled();
      pip.remove();
    });
  });

  test('the send shortcut is not an edit: it goes through the send button\'s guard, which waits for the last words; a new line still is one', async() => {
    const presses: string[] = [];
    const made: {dictation?: {onSendPress(): boolean}} = {};
    setAppSettingsSilent('sendShortcut', 'enter');
    const onKeyDown = (e: KeyboardEvent) => {
      if(!isSendShortcutPressed(e)) return false;
      presses.push(made.dictation!.onSendPress() ? 'held' : 'sent');
      return true;
    };
    const enter = (init: KeyboardEventInit = {}) => new KeyboardEvent('keydown', {key: 'Enter', bubbles: true, cancelable: true, ...init});
    const {recognition, editor, button, dictation, text} = await startListening('', {onKeyDown});
    made.dictation = dictation;
    recognition.emit([['hello there', false]]);
    editor.input.dispatchEvent(enter());
    expect(presses).toEqual(['sent']);
    expect(recognition.abort).not.toHaveBeenCalled();
    expect(button.getAttribute('aria-pressed')).toBe('true');

    button.click();
    editor.input.dispatchEvent(enter());
    expect(presses).toEqual(['sent', 'held']);
    expect(recognition.abort).not.toHaveBeenCalled();
    recognition.emit([['hello there friend', true]]);
    recognition.end();
    await pause(0);
    expect(text()).toBe('Hello there friend');

    const next = await startListening('');
    next.recognition.emit([['hi', false]]);
    next.editor.input.dispatchEvent(enter({shiftKey: true}));
    await pause(0);
    expect(next.recognition.abort).toHaveBeenCalled();
  });

  test('does not start while the field is not its to type in', async() => {
    let canStart = false;
    const {button} = await mount('Hi', {canStart: () => canStart});
    button.click();
    await pause(0);
    expect(FakeSpeechRecognition.instances).toHaveLength(0);
    expect(button.getAttribute('aria-pressed')).toBe('false');

    canStart = true;
    button.click();
    await pause(0);
    expect(FakeSpeechRecognition.instances).toHaveLength(1);
  });

  test('a composer that takes no plain text has no dictation, and one that stops taking it while it gets ready never listens', async() => {
    const {button, dictation} = await mount();
    dictation.setAllowed(false);
    expect(button.classList.contains('hide')).toBe(true);
    button.click();
    await pause(0);
    expect(FakeSpeechRecognition.instances).toHaveLength(0);

    dictation.setAllowed(true);
    expect(button.classList.contains('hide')).toBe(false);

    let canStart = true;
    FakeSpeechRecognition.available.mockResolvedValue('downloadable');
    FakeSpeechRecognition.install.mockImplementation(async() => {
      canStart = false;
      return true;
    });
    const downloading = await startListening('Hi', {canStart: () => canStart});
    expect(downloading.recognition).toBeUndefined();
    expect(getStream).not.toHaveBeenCalled();
    expect(downloading.button.getAttribute('aria-pressed')).toBe('false');

    const listening = await startListening();
    listening.dictation.setAllowed(false);
    expect(listening.recognition.abort).toHaveBeenCalled();
    expect(track.stop).toHaveBeenCalled();
  });

  test('a language that went to Google is recognised on the device once the device has it', async() => {
    let ukrainian = 'unavailable';
    browser.languages = ['uk-UA', 'en-US'];
    FakeSpeechRecognition.available.mockImplementation(async({langs: [lang]}) => lang.startsWith('uk') ? ukrainian : 'available');
    selectDictationLanguage('uk-UA');
    const {button} = await mount();
    ukrainian = 'available';
    button.click();
    await pause(0);
    const {instances} = FakeSpeechRecognition;
    expect(instances[instances.length - 1]).toMatchObject({lang: 'uk-UA', processLocally: true});
    expect(askDictationViaGoogle).not.toHaveBeenCalled();
  });

  test('downloads the language first, and says so', async() => {
    FakeSpeechRecognition.available.mockResolvedValue('downloadable');
    const {recognition} = await startListening();
    expect(FakeSpeechRecognition.install).toHaveBeenCalledWith({langs: ['en-US'], processLocally: true});
    expect(toastKeys()).toEqual(['Dictation.Downloading']);
    expect(recognition).toBeDefined();
  });

  test('a download that fails is said, and nothing listens', async() => {
    FakeSpeechRecognition.available.mockResolvedValue('downloadable');
    FakeSpeechRecognition.install.mockResolvedValue(false);
    const {button, recognition} = await startListening();
    expect(recognition).toBeUndefined();
    expect(getStream).not.toHaveBeenCalled();
    expect(toastKeys()).toEqual(['Dictation.Downloading', 'Dictation.DownloadFailed']);
    expect(button.getAttribute('aria-pressed')).toBe('false');
  });

  test('a denied microphone is said, and nothing listens', async() => {
    vi.mocked(getStream).mockRejectedValue(Object.assign(new Error('denied'), {name: 'NotAllowedError'}));
    const {recognition} = await startListening();
    expect(recognition).toBeUndefined();
    expect(toastKeys()).toEqual(['NoMicrophoneAccess']);
  });

  describe('what plays (a song, a voice message)', () => {
    const {setSingleMedia} = appMediaPlaybackController;
    const release = vi.fn();

    beforeEach(() => {
      release.mockReset();
      vi.mocked(setSingleMedia).mockReset().mockReturnValue(release);
    });

    test.each([
      ['Stop', ({button, recognition}: Awaited<ReturnType<typeof startListening>>) => {
        button.click();
        recognition.end();
      }],
      ['a cancel', ({dictation}: Awaited<ReturnType<typeof startListening>>) => dictation.cancel()],
      ['the recognizer failing', ({recognition}: Awaited<ReturnType<typeof startListening>>) => recognition.fail('network')],
      ['the composer going', ({middlewareHelper}: Awaited<ReturnType<typeof startListening>>) => middlewareHelper.destroy()]
    ])('waits while it listens, and is given back once by %s', async(_, end) => {
      const context = await startListening();
      expect(setSingleMedia).toHaveBeenCalledOnce();
      expect(setSingleMedia).toHaveBeenCalledWith();
      context.recognition.emit([['hello', true]]);
      expect(release).not.toHaveBeenCalled();
      end(context);
      expect(release).toHaveBeenCalledOnce();
      expect(release).toHaveBeenCalledWith();
      context.dictation.cancel();
      expect(release).toHaveBeenCalledOnce();
    });

    test('is not given back over what was turned on meanwhile', async() => {
      const {dictation} = await startListening();
      vi.mocked(appMediaPlaybackController.getPlayingMedia).mockReturnValueOnce(document.createElement('audio'));
      dictation.cancel();
      expect(release).not.toHaveBeenCalled();
      expect(appMediaPlaybackController.toggleSwitchers).toHaveBeenCalledExactlyOnceWith(true);
    });

    test('plays on where the microphone is denied', async() => {
      vi.mocked(getStream).mockRejectedValue(Object.assign(new Error('denied'), {name: 'NotAllowedError'}));
      await startListening();
      expect(toastKeys()).toEqual(['NoMicrophoneAccess']);
      expect(setSingleMedia).not.toHaveBeenCalled();
    });
  });

  test('says when it is under way and when it is over, each way it ends (a story waits while it is)', async() => {
    const changes: boolean[] = [];
    const onActiveChange = (active: boolean) => changes.push(active);
    const stopped = await startListening('Hi', {onActiveChange});
    expect(changes).toEqual([true]);
    stopped.button.click();
    stopped.recognition.end();
    expect(changes).toEqual([true, false]);

    changes.length = 0;
    const cancelled = await startListening('Hi', {onActiveChange});
    cancelled.dictation.cancel();
    expect(changes).toEqual([true, false]);

    changes.length = 0;
    const typed = await startListening('Hi', {onActiveChange});
    typeTextThroughEditorView(typed.tiptap, '!');
    await pause(0);
    expect(changes).toEqual([true, false]);
  });

  test('the person typing ends it at once, keeping what was typed', async() => {
    const {recognition, tiptap, text, button} = await startListening();
    recognition.emit([['one', false]]);
    typeTextThroughEditorView(tiptap, '!');
    recognition.emit([['one two', false]]);
    expect(recognition.abort).toHaveBeenCalled();
    expect(track.stop).toHaveBeenCalled();
    expect(text()).toBe('Hi one!');
    expect(button.getAttribute('aria-pressed')).toBe('false');
  });

  test('the person typing ends it at once with animations off too, with nothing more heard', async() => {
    const level = vi.spyOn(liteMode, 'getAnimationLevel').mockReturnValue(0);
    onTestFinished(() => level.mockRestore());
    const {recognition, tiptap, text, button} = await startListening('Hi', {visuals: true});
    recognition.emit([['one', false]]);
    typeTextThroughEditorView(tiptap, '!');
    await pause(0);
    expect(recognition.abort).toHaveBeenCalled();
    expect(track.stop).toHaveBeenCalled();
    expect(text()).toBe('Hi one!');
    expect(button.getAttribute('aria-pressed')).toBe('false');
  });

  test('once the microphone is let go, the field is still watched while the light over the last words runs: typing settles it', async() => {
    const level = vi.spyOn(liteMode, 'getAnimationLevel').mockReturnValue(0);
    onTestFinished(() => level.mockRestore());
    const punctuation = installDeferredPunctuation();
    const settle = vi.spyOn(DictationEffect.prototype, 'settle');
    const {recognition, tiptap, button, dictation} = await startListening('Hi', {visuals: true});
    recognition.emit([['hello there', true]]);
    button.click();
    recognition.end();
    await vi.waitFor(() => expect(punctuation.isAsked()).toBe(true));
    expect(dictation.isActive).toBe(false);
    expect(track.stop).toHaveBeenCalled();
    settle.mockClear();
    typeTextThroughEditorView(tiptap, '!');
    await pause(0);
    expect(settle).toHaveBeenCalled();
    punctuation.release();
    await pause(0);
    settle.mockClear();
    typeTextThroughEditorView(tiptap, '?');
    await pause(0);
    expect(settle).not.toHaveBeenCalled();
  });

  test('leaving the chat ends it at once', async() => {
    const {recognition, dictation} = await startListening();
    dictation.cancel();
    expect(recognition.abort).toHaveBeenCalled();
    expect(track.stop).toHaveBeenCalled();

    const destroyed = await startListening();
    destroyed.middlewareHelper.destroy();
    expect(destroyed.recognition.abort).toHaveBeenCalled();
  });

  test('a composer torn down has no dictation: a press that comes after it (a long press pending) starts none', async() => {
    const {dictation, middlewareHelper} = await mount();
    expect(dictation.isAvailable()).toBe(true);
    middlewareHelper.destroy();
    expect(dictation.isAvailable()).toBe(false);
    await dictation.start();
    await pause(0);
    expect(getStream).not.toHaveBeenCalled();
    expect(FakeSpeechRecognition.instances).toHaveLength(0);
  });

  test('a cancel while it gets ready (before any result) never listens, and one while it listens keeps the words', async() => {
    const context = await mount();
    context.button.click();
    expect(context.button.getAttribute('aria-busy')).toBe('true');
    context.dictation.cancel();
    await pause(0);
    expect(FakeSpeechRecognition.instances).toHaveLength(0);
    expect(context.button.getAttribute('aria-pressed')).toBe('false');
    expect(context.button.hasAttribute('aria-busy')).toBe(false);

    const {recognition, dictation, text, button} = await startListening();
    recognition.emit([['one', false]]);
    dictation.cancel();
    expect(recognition.abort).toHaveBeenCalled();
    expect(text()).toBe('Hi one');
    expect(button.getAttribute('aria-pressed')).toBe('false');
  });

  test('the draft handed to another surface (the media popup, a poll, the AI editor…) stops it, keeping the words', async() => {
    const {recognition, dictation, text, button} = await startListening();
    recognition.emit([['one', false]]);
    dictation.stopForHandOff();
    expect(recognition.abort).toHaveBeenCalled();
    expect(track.stop).toHaveBeenCalled();
    expect(text()).toBe('Hi one');
    expect(button.getAttribute('aria-pressed')).toBe('false');
    expect(dictation.isActive).toBe(false);

    const context = await mount();
    context.button.click();
    const before = FakeSpeechRecognition.instances.length;
    context.dictation.stopForHandOff();
    await pause(0);
    expect(FakeSpeechRecognition.instances).toHaveLength(before);
    expect(context.dictation.isActive).toBe(false);
  });

  test('each dictation\'s screen and its language menu go with it: nothing of them stays on the composer\'s middleware', async() => {
    const context = await mount('', {screen: true});
    const composer = context.middlewareHelper as any;
    const registered = () => [composer.onDestroyCallbacks.length, composer.details.inner.length];
    const before = registered();
    for(let i = 0; i < 3; ++i) {
      context.button.click();
      await pause(0);
      expect(context.dictation.isActive).toBe(true);
      context.dictation.cancel();
      await pause(0);
    }

    expect(registered()).toEqual(before);
  });

  test('while a press of send does nothing (getting ready, nothing heard yet, the last words coming), the button says so', async() => {
    const held: boolean[] = [];
    const context = await mount('', {onSendHeldChange: (value) => held.push(value)});
    context.button.click();
    expect(held).toEqual([true]);
    expect(context.dictation.onSendPress()).toBe(true);
    await pause(0);
    const {instances} = FakeSpeechRecognition;
    const recognition = instances[instances.length - 1];
    expect(held).toEqual([true]);
    recognition.emit([['hello', false]]);
    expect(held).toEqual([true, false]);
    expect(context.dictation.onSendPress()).toBe(false);
    context.dictation.cancel();
    expect(held[held.length - 1]).toBe(false);
  });

  test('a recognizer error is said, but silence and an abort are not', async() => {
    const failed = await startListening();
    failed.recognition.fail('audio-capture');
    expect(toastKeys()).toEqual(['CallSettings.MicrophoneUnavailable']);
    expect(failed.button.getAttribute('aria-pressed')).toBe('false');

    const silent = await startListening();
    silent.recognition.emit([['kept', false]]);
    silent.recognition.fail('no-speech');
    expect(toastKeys()).toEqual(['CallSettings.MicrophoneUnavailable']);
    expect(silent.text()).toBe('Hi kept');
  });

  const openMenu = openDictationLanguageMenu;

  test('the menu offers Auto-Detect, the person\'s languages, then every other one recognised on the device', async() => {
    const onDevice = new Set(['en', 'en-US', 'ru', 'de']);
    FakeSpeechRecognition.available.mockImplementation(async({langs: [lang]}) => onDevice.has(lang) ? 'downloadable' : 'unavailable');
    const {button} = await mount();
    const {menu, items} = await openMenu(button);
    expect(items.map((item) => item.textContent)).toEqual([
      'SpeechToText.AutoDetect', 'American English', 'German', 'Russian', 'Dictation.MoreViaGoogle'
    ]);
    expect(items[0].querySelector('.btn-menu-item-icon')).not.toBeNull();
    expect(items[1].querySelector('.btn-menu-item-icon')).toBeNull();
    expect(menu.querySelectorAll('hr, .btn-menu-items-separator').length).toBe(3);

    items[3].click();
    contextMenuController.close();
    button.click();
    await pause(0);
    const {instances} = FakeSpeechRecognition;
    expect(instances[instances.length - 1].lang).toBe('ru');
    expect(localStorage.getItem('tweb-dictation-langs')).toBe('ru');
    expect(localStorage.getItem('tweb-dictation-auto')).toBe('0');
  });

  test('every submenu of the dictation\'s menus is held to the window\'s height and scrolls', async() => {
    const menu = await createDictationSubmenu([{regularText: 'Egyptian Arabic', onClick: () => {}}]);
    expect(menu.style.overflowY).toBe('auto');
    expect(menu.style.maxHeight).toBe(`${getAppWindow().innerHeight - DEFAULT_MENU_WINDOW_MARGIN * 2}px`);
  });

  test('the menu keeps every regional variant the browser recognises, and lists no tag twice', async() => {
    const onDevice = new Set(['zh-CN', 'zh-TW', 'zh', 'en', 'en-US', 'en-GB']);
    FakeSpeechRecognition.available.mockImplementation(async({langs: [lang]}) => onDevice.has(lang) ? 'available' : 'unavailable');

    browser.languages = ['zh-CN'];
    const chinese = await openMenu((await mount()).button);
    const names = chinese.items.map((item) => item.textContent);
    expect(names).toContain('Chinese (China)');
    expect(names).toContain('Chinese (Taiwan)');
    expect(new Set(names).size).toBe(names.length);
    contextMenuController.close();

    browser.languages = ['en-US', 'en'];
    const english = await openMenu((await mount()).button);
    const englishNames = english.items.map((item) => item.textContent);
    expect(new Set(englishNames).size).toBe(englishNames.length);
    expect(englishNames.filter((name) => /English/.test(name)).length).toBe(1);
    contextMenuController.close();
  });

  test('the languages only Google recognises open from the menu, and one picked there goes to Google', async() => {
    const onDevice = new Set(['en', 'en-US', 'ru']);
    FakeSpeechRecognition.available.mockImplementation(async({langs: [lang]}) => onDevice.has(lang) ? 'available' : 'unavailable');
    vi.mocked(askDictationViaGoogle).mockResolvedValue(true);
    const {button} = await mount();
    const {items} = await openMenu(button);
    items[items.length - 1].click();
    await pause(0);
    await pause(0);
    const submenu = document.querySelector<HTMLElement>('.btn-menu-submenu')!;
    const ukrainian = [...submenu.querySelectorAll<HTMLElement>('.btn-menu-item')].find((item) => item.textContent === 'Ukrainian');
    expect(ukrainian).toBeDefined();
    expect(submenu.textContent).not.toContain('Russian');

    ukrainian!.click();
    contextMenuController.close();
    button.click();
    await pause(0);
    const {instances} = FakeSpeechRecognition;
    expect(instances[instances.length - 1]).toMatchObject({lang: 'uk', processLocally: false});
    expect(vi.mocked(askDictationViaGoogle).mock.calls.map(([name]) => name)).toEqual(['Ukrainian']);
  });

  test('a language checked in the Google submenu is told checked to assistive technology, as the menu\'s own rows are', async() => {
    const buttonMenuModule = await import('@components/buttonMenu');
    const {ButtonMenuSync} = buttonMenuModule as unknown as {ButtonMenuSync: (options: {buttons: any[]}) => HTMLElement};
    const spy = vi.spyOn(buttonMenuModule, 'default').mockImplementation(async({buttons}) => {
      const hooks = buttons.map((button) => button.onOpen);
      buttons.forEach((button) => button.onOpen = undefined);
      const menu = ButtonMenuSync({buttons});
      buttons.forEach((button, i) => button.onOpen = hooks[i]);
      return menu;
    });
    onTestFinished(() => spy.mockRestore());
    const buttons = await getDictationLanguageButtons({
      own: ['en'],
      onDevice: [],
      server: ['uk', 'de'],
      autoDetect: false,
      chosen: ['uk'],
      onAutoDetect: () => {},
      onPick: () => {},
      onPickVariant: () => {}
    });
    const menu = await buttonMenuModule.default({buttons});
    document.body.append(menu);
    buttons.forEach((button) => button.onOpen?.());
    buttons[buttons.length - 1].element!.click();
    await pause(0);
    await pause(0);
    const submenu = document.querySelector<HTMLElement>('.btn-menu-submenu')!;
    const rows = [...submenu.querySelectorAll<HTMLElement>('.btn-menu-item')];
    const row = (name: string) => rows.find((item) => item.textContent.trim() === name);
    expect(row('Ukrainian')!.getAttribute('role')).toBe('menuitemcheckbox');
    expect(row('Ukrainian')!.getAttribute('aria-checked')).toBe('true');
    expect(row('German')!.getAttribute('aria-checked')).toBe('false');
    submenu.remove();
    menu.remove();
  });

  test('the submenu\'s height follows the window the app is in (a Document PiP window), not the tab', async() => {
    const onDevice = new Set(['en', 'en-US', 'ru']);
    FakeSpeechRecognition.available.mockImplementation(async({langs: [lang]}) => onDevice.has(lang) ? 'available' : 'unavailable');
    const actual = getAppWindow();
    const pip = Object.create(actual, {innerHeight: {value: 300}});
    vi.mocked(getAppWindow).mockReturnValue(pip);
    try {
      const {button} = await mount();
      const {items} = await openMenu(button);
      items[items.length - 1].click();
      await pause(0);
      await pause(0);
      const submenu = document.querySelector<HTMLElement>('.btn-menu-submenu')!;
      expect(submenu.style.maxHeight).toBe(`${300 - DEFAULT_MENU_WINDOW_MARGIN * 2}px`);
    } finally {
      vi.mocked(getAppWindow).mockReset().mockReturnValue(actual);
    }
  });

  test('outside Google Chrome the menu has nothing that goes to Google', async() => {
    browser.brands = [{brand: 'Microsoft Edge'}, {brand: 'Chromium'}];
    const onDevice = new Set(['en', 'en-US', 'de']);
    FakeSpeechRecognition.available.mockImplementation(async({langs: [lang]}) => onDevice.has(lang) ? 'available' : 'unavailable');
    const {menu, items} = await openMenu((await mount()).button);
    expect(items.map((item) => item.textContent)).toEqual(['SpeechToText.AutoDetect', 'American English', 'German']);
    expect(menu.querySelectorAll('hr, .btn-menu-items-separator').length).toBe(2);
  });

  test('listens in the language the person picked last', async() => {
    selectDictationLanguage('ru-RU');
    const {recognition} = await startListening();
    expect(recognition.lang).toBe('ru-RU');
  });

  test.each(['the microphone permission', 'the language download'])('the person\'s edit while it waits for %s calls the start off', async(waiting) => {
    const stream = {getAudioTracks: () => [track], getTracks: () => [track]};
    for(const act of [
      (editor: any) => editor.input.dispatchEvent(new KeyboardEvent('keydown', {key: 'a', bubbles: true})),
      (editor: any) => editor.input.dispatchEvent(new Event('cut', {bubbles: true})),
      (editor: any) => editor.input.dispatchEvent(new Event('compositionstart', {bubbles: true})),
      (editor: any) => editor.undo(),
      (editor: any) => editor.replaceSelection('😀')
    ]) {
      FakeSpeechRecognition.instances.length = 0;
      let resolve!: (value: boolean) => void;
      const pending = new Promise<boolean>((r) => resolve = r);
      if(waiting === 'the language download') {
        FakeSpeechRecognition.available.mockResolvedValue('downloadable');
        FakeSpeechRecognition.install.mockReturnValue(pending);
      } else {
        vi.mocked(getStream).mockReturnValue(pending.then(() => stream) as Promise<MediaStream>);
      }

      const {button, editor} = await mount('Hi');
      editor.replaceSelection('!');
      await pause(0);
      button.click();
      await pause(0);
      expect(button.getAttribute('aria-busy')).toBe('true');
      act(editor);
      await pause(0);
      expect(button.getAttribute('aria-busy')).toBeNull();
      resolve(true);
      await pause(0);
      expect(FakeSpeechRecognition.instances.length).toBe(0);
      expect(button.getAttribute('aria-pressed')).toBe('false');
      expect(button.getAttribute('aria-busy')).toBeNull();
      if(waiting === 'the microphone permission') expect(track.stop).toHaveBeenCalled();
      track.stop.mockClear();
    }
  });

  describe('once the listening ends, nothing asks the AI editor', () => {
    let prompt: ReturnType<typeof vi.fn>;

    beforeEach(() => {
      prompt = vi.fn(async(text: string) => text + '.');
      (globalThis as any).LanguageModel = promptApi(prompt);
    });

    afterEach(() => {
      delete (globalThis as any).LanguageModel;
    });

    test('the server is not asked, the browser\'s model puts the punctuation in, and the menu has no switch for it', async() => {
      const compose = vi.fn();
      const managers = {aiTonesManager: {composeMessageWithAi: compose, getTones: vi.fn(async(): Promise<unknown[]> => [])}} as any;
      const context = await startListening('Note', {managers});
      context.recognition.emit([['the cat sat', true]]);
      context.button.click();
      context.recognition.end();
      await pause(0);
      await pause(0);
      expect(compose).not.toHaveBeenCalled();
      expect(prompt).toHaveBeenCalled();
      expect(context.text()).toBe('Note the cat sat.');

      const {items} = await openMenu(context.button);
      expect(items.map((item) => item.textContent)).not.toContain('Dictation.FixWithAI');
      contextMenuController.close();
    });
  });
});
