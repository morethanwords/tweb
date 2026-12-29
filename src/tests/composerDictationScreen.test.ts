// @vitest-environment ./src/tests/domEnv.ts
import {useComposerDictation, installDeferredPunctuation, installFakeMicrophone, type ComposerDictationMountOptions} from '@/tests/helpers/composerDictation';
import {FakeSpeechRecognition, useFakeSpeechRecognition} from '@/tests/helpers/fakeSpeechRecognition';
import {installLocalStrings} from '@/tests/helpers/localLangPack';
import createEnhanceControl from '@components/chat/dictation/enhance/control';
import getStream from '@lib/calls/helpers/getStream';
import pause from '@helpers/schedulers/pause';
import Modes from '@config/modes';
import DictationWriter, {type DictationWrite} from '@components/chat/dictation/dictationWriter';
import liteMode from '@helpers/liteMode';
import appNavigationController, {type NavigationItem} from '@components/appNavigationController';
import {isOnDeviceSpeechAvailable} from '@lib/dictation/speechAvailability';
import {changeSpeechAvailability} from '@/tests/helpers/composerDictationMocks';
import {emitResize, findResizeObserver, ResizeObserverMock} from '@/tests/mocks/resizeObserver';
import {setAppWindow} from '@helpers/appWindow';
import DictationScreen from '@components/chat/dictation/screen';
import AiRewriteEffect from '@components/chat/aiRewriteEffect';
import {getIconContent} from '@components/icon';
import {SILENCE_HOLD} from '@components/chat/dictation/liveTextSend';

vi.mock('@components/toast', async() => (await import('@/tests/helpers/composerDictationMocks')).toast());
vi.mock('@lib/calls/helpers/getStream', async() => (await import('@/tests/helpers/composerDictationMocks')).getStream());
vi.mock('@components/appMediaPlaybackController', async() => (await import('@/tests/helpers/composerDictationMocks')).mediaPlayback());
vi.mock('@lib/dictation/speechAvailability', async() => (await import('@/tests/helpers/composerDictationMocks')).speechAvailability());
vi.mock('@lib/dictation/tinyasr', async() => (await import('@/tests/helpers/composerDictationMocks')).tinyAsr());
const enhanceControls: {element: HTMLElement, reset: ReturnType<typeof vi.fn>, refresh: ReturnType<typeof vi.fn>, leave: ReturnType<typeof vi.fn>, dispose: ReturnType<typeof vi.fn>, target: any}[] = [];
vi.mock('@components/chat/dictation/enhance/control', () => ({
  default: vi.fn((target: any) => {
    const element = document.createElement('div');
    element.dataset.enhance = '';
    const control = {element, reset: vi.fn(), refresh: vi.fn(), leave: vi.fn(async() => {}), dispose: vi.fn(), target};
    enhanceControls.push(control);
    return control;
  })
}));

const lastRecognition = () => FakeSpeechRecognition.instances[FakeSpeechRecognition.instances.length - 1];

describe('dictation: the composer\'s dictation screen', () => {
  useFakeSpeechRecognition();
  const {mount} = useComposerDictation();
  const managers = {aiTonesManager: {}} as any;
  const enhance = (allowed = true): ComposerDictationMountOptions['enhance'] => ({
    root: document.body,
    isAllowed: () => allowed,
    peerId: () => 1 as PeerId
  });

  beforeAll(() => {
    installLocalStrings();
  });

  beforeEach(() => {
    installFakeMicrophone();
    vi.mocked(createEnhanceControl).mockClear();
    enhanceControls.length = 0;
    localStorage.removeItem('tweb-dictation-auto');
    localStorage.removeItem('tweb-dictation-langs');
  });

  async function listen(value = 'Hi', options: ComposerDictationMountOptions = {}) {
    const context = await mount(value, {screen: true, managers, enhance: enhance(), ...options});
    context.button.click();
    await pause(0);
    const {instances} = FakeSpeechRecognition;
    const recognition = instances[instances.length - 1];
    const {field, sendButton} = context.screen!;
    const emojiButton = context.screen!.emojiButton!;
    const byLabel = (label: string) => field.parentElement!.querySelector<HTMLElement>(`[aria-label="${label}"]`);
    return {...context, recognition, field, sendButton, emojiButton, byLabel};
  }

  const stopAndEnd = async(context: Awaited<ReturnType<typeof listen>>) => {
    context.byLabel('Stop Dictation')!.click();
    context.recognition.end();
    await pause(0);
  };

  test('while it listens: the Stop, the bin in the emoji button\'s place, ⚙ and the language pill, the wave in the send button', async() => {
    const {byLabel, emojiButton, sendButton, field} = await listen();
    const stop = byLabel('Stop Dictation');
    const bin = byLabel('Delete');
    const gear = byLabel('Speech to Text Settings');
    expect(stop).not.toBeNull();
    expect(gear).not.toBeNull();
    expect(bin).not.toBeNull();
    expect(bin!.nextElementSibling).toBe(emojiButton);
    expect(emojiButton.classList).toHaveLength(1);
    const pill = field.querySelector<HTMLElement>('[aria-haspopup="menu"]');
    expect(pill!.getAttribute('aria-label')).toBe('Change Language, American English');
    expect(sendButton.querySelectorAll('svg line')).toHaveLength(3);
    const controls = [...field.querySelectorAll<HTMLElement>('[aria-label]')];
    expect(controls.indexOf(gear!)).toBeLessThan(controls.indexOf(pill!));
    expect(controls.indexOf(pill!)).toBeLessThan(controls.indexOf(stop!));
  });

  test('no ⚙ where the Transcription settings are not there to open (the browser\'s recognizer only): the pill stays', async() => {
    vi.mocked(isOnDeviceSpeechAvailable).mockReturnValue(false);
    try {
      const {byLabel, field} = await listen();
      expect(byLabel('Speech to Text Settings')).toBeNull();
      expect(field.querySelector('[aria-haspopup="menu"]')).not.toBeNull();
      expect(byLabel('Stop Dictation')).not.toBeNull();

      vi.mocked(isOnDeviceSpeechAvailable).mockReturnValue(true);
      changeSpeechAvailability();
      const gear = byLabel('Speech to Text Settings');
      expect(gear).not.toBeNull();
      expect(gear!.nextElementSibling).toBe(field.querySelector('[aria-haspopup="menu"]'));
      vi.mocked(isOnDeviceSpeechAvailable).mockReturnValue(false);
      changeSpeechAvailability();
      expect(byLabel('Speech to Text Settings')).toBeNull();
    } finally {
      vi.mocked(isOnDeviceSpeechAvailable).mockReturnValue(true);
    }
  });

  test('the wave sends nothing while nothing is heard; once words are in the field, it sends them', async() => {
    const {dictation, recognition} = await listen('');
    expect(dictation.onSendPress()).toBe(true);
    recognition.emit([['hello', true]]);
    expect(dictation.onSendPress()).toBe(false);
  });

  test('the Stop: the last words come in, the caret goes to the end, the Stop and the bin go and Enhance stands by the pill', async() => {
    const context = await listen('Hi');
    context.recognition.emit([['hello there', false]]);
    await stopAndEnd(context);
    expect(context.text()).toBe('Hi hello there');
    expect(context.byLabel('Stop Dictation')).toBeNull();
    expect(context.byLabel('Delete')).toBeNull();
    expect(context.emojiButton.classList).toHaveLength(0);
    const gear = context.byLabel('Speech to Text Settings');
    expect(gear).not.toBeNull();
    expect(enhanceControls).toHaveLength(1);
    expect(gear!.parentElement!.lastElementChild).toBe(enhanceControls[0].element);
    expect(enhanceControls[0].target.getText().text).toBe('Hi hello there');
    const {value, caretPos} = context.editor.getRichValue(false, true);
    expect(caretPos).toBe(value.length);
    expect(context.dictation.onSendPress()).toBe(false);
  });

  test('where the field is not the dictation\'s to focus (a story reply it alone held), its end puts the caret at the end without focusing it', async() => {
    const context = await listen('Hi', {mayFocusField: () => false});
    context.editor.input.blur();
    context.recognition.emit([['hello there', true]]);
    await stopAndEnd(context);
    expect(document.activeElement).not.toBe(context.editor.input);
    const {value, caretPos} = context.editor.getRichValue(false, true);
    expect(caretPos).toBe(value.length);
  });

  test('where the field is not the dictation\'s to focus (a story reply), the Stop going with the focus on it hands the focus to the send button, never to the field', async() => {
    const a11y = Modes.a11y;
    Modes.a11y = true;
    try {
      const context = await listen('Hi', {mayFocusField: () => false});
      context.recognition.emit([['hello there', true]]);
      const stop = context.byLabel('Stop Dictation')!;
      stop.focus();
      expect(document.activeElement).toBe(stop);
      await stopAndEnd(context);
      expect(document.activeElement).not.toBe(context.editor.input);
      expect(document.activeElement).toBe(context.sendButton);
      const {value, caretPos} = context.editor.getRichValue(false, true);
      expect(caretPos).toBe(value.length);
    } finally {
      Modes.a11y = a11y;
    }
  });

  test('Enhance takes the draft as it is shown: the punctuation still to be put in is not put in over it any more', async() => {
    const punctuation = installDeferredPunctuation();
    const context = await listen('Hi');
    context.recognition.emit([['hello there', true]]);
    await stopAndEnd(context);
    await vi.waitFor(() => expect(punctuation.isAsked()).toBe(true));
    const [{target}] = enhanceControls;
    expect(target.takeText().text).toBe('Hi hello there');
    const isUnchanged = target.capture();
    punctuation.release();
    await pause(0);
    await pause(0);
    expect(context.text()).toBe('Hi hello there');
    expect(isUnchanged()).toBe(true);
  });

  test('Enhance refuses the draft while a medium of it still uploads, saying why; and writes nothing over it then', async() => {
    const {toastNew} = await import('@components/toast');
    const context = await listen('Hi');
    context.recognition.emit([['hello there', true]]);
    await stopAndEnd(context);
    const [{target}] = enhanceControls;
    vi.mocked(toastNew).mockClear();
    const uploading = vi.spyOn(context.editor, 'hasPendingRichMediaUploads').mockReturnValue(true);
    expect(target.refuses()).toBe(true);
    expect(toastNew).toHaveBeenCalledWith({langPackKey: 'RichMessage.Error.MediaUploading'});
    expect(await target.applyText({_: 'textWithEntities', text: 'Styled.', entities: []}, 'enhance', target.getText())).toBe(false);
    expect(context.text()).toBe('Hi hello there');

    uploading.mockReturnValue(false);
    expect(target.refuses()).toBe(false);
  });

  test('a style\'s text coming in holds the send until it shows (the old words still there)', async() => {
    const held: boolean[] = [];
    const context = await listen('Hi', {visuals: true, onSendHeldChange: (value) => held.push(value)});
    context.recognition.emit([['hello there', true]]);
    await stopAndEnd(context);
    let shown!: () => void;
    const spies = [
      vi.spyOn(AiRewriteEffect.prototype, 'start').mockImplementation(() => {}),
      vi.spyOn(AiRewriteEffect.prototype, 'stop').mockImplementation(() => {}),
      vi.spyOn(AiRewriteEffect.prototype, 'reveal').mockImplementation(async(replace) => {
        const applied = replace();
        await new Promise<void>((resolve) => shown = resolve);
        return applied;
      })
    ];
    onTestFinished(() => spies.forEach((spy) => spy.mockRestore()));
    const [{target}] = enhanceControls;
    target.setBusy(true);
    expect(context.dictation.onSendPress()).toBe(true);
    target.setBusy(false);
    const applied = target.applyText({_: 'textWithEntities', text: 'Styled.', entities: []}, 'enhance', target.getText());
    expect(context.text()).toBe('Styled.');
    expect(context.dictation.onSendPress()).toBe(true);
    expect(context.dictation.holdsSendButton).toBe(true);
    expect(held[held.length - 1]).toBe(true);

    shown();
    expect(await applied).toBe(true);
    expect(context.dictation.onSendPress()).toBe(false);
    expect(context.dictation.holdsSendButton).toBe(false);
    expect(held[held.length - 1]).toBe(false);
  });

  test('Enhance only where the chat takes the AI editor\'s styles', async() => {
    const context = await listen('', {enhance: enhance(false)});
    context.recognition.emit([['hello', true]]);
    await stopAndEnd(context);
    expect(createEnhanceControl).not.toHaveBeenCalled();
    expect(context.byLabel('Speech to Text Settings')).not.toBeNull();
  });

  test('Enhance comes and goes as the AI editor is offered for the draft, the screen staying', async() => {
    let allowed = false;
    const context = await listen('', {enhance: {root: document.body, isAllowed: () => allowed, peerId: () => 1 as PeerId}});
    context.recognition.emit([['hello', true]]);
    await stopAndEnd(context);
    expect(createEnhanceControl).not.toHaveBeenCalled();

    allowed = true;
    context.dictation.refreshEnhance();
    await pause(0);
    await pause(0);
    expect(enhanceControls).toHaveLength(1);
    expect(enhanceControls[0].element.isConnected).toBe(true);

    allowed = false;
    context.dictation.refreshEnhance();
    expect(enhanceControls[0].dispose).toHaveBeenCalled();
    expect(enhanceControls[0].element.isConnected).toBe(false);
    expect(context.byLabel('Speech to Text Settings')).not.toBeNull();
  });

  test('nothing heard: the Stop takes the whole screen away', async() => {
    const context = await listen('Hi');
    await stopAndEnd(context);
    await pause(0);
    expect(context.byLabel('Speech to Text Settings')).toBeNull();
    expect(createEnhanceControl).not.toHaveBeenCalled();
  });

  test('Enhance goes once the field is empty (sent, cleared), and when another dictation starts', async() => {
    const context = await listen('');
    context.recognition.emit([['hello', true]]);
    await stopAndEnd(context);
    const [first] = enhanceControls;
    context.editor.replaceAllText('');
    context.editor.input.dispatchEvent(new Event('input'));
    await pause(0);
    expect(first.leave).toHaveBeenCalled();
    expect(context.byLabel('Speech to Text Settings')).toBeNull();

    context.editor.replaceAllText('Again');
    await pause(0);
    context.button.click();
    await pause(0);
    lastRecognition().emit([['more', true]]);
    context.byLabel('Stop Dictation')!.click();
    lastRecognition().end();
    await pause(0);
    const second = enhanceControls[1];
    context.button.click();
    await pause(0);
    expect(second.dispose).toHaveBeenCalled();
  });

  test('a field the app empties without an input event (its value set silently): the ready controls go with the next value change', async() => {
    const context = await listen('');
    context.recognition.emit([['hello', true]]);
    await stopAndEnd(context);
    const [first] = enhanceControls;
    context.editor.replaceAllText('');
    context.dictation.refreshEnhance();
    expect(first.leave).toHaveBeenCalled();
    expect(context.byLabel('Speech to Text Settings')).toBeNull();
  });

  test('a send while it is offered takes Enhance away', async() => {
    const context = await listen('');
    context.recognition.emit([['hello', true]]);
    await stopAndEnd(context);
    context.dictation.finishForSend();
    expect(enhanceControls[0].leave).toHaveBeenCalled();
  });

  test('a send pressed while it is offered leaves Enhance until the message goes (the checks before it may keep the draft)', async() => {
    const context = await listen('');
    context.recognition.emit([['hello', true]]);
    await stopAndEnd(context);
    context.dictation.settleForSend();
    expect(enhanceControls[0].leave).not.toHaveBeenCalled();
    expect(enhanceControls[0].dispose).not.toHaveBeenCalled();
    expect(enhanceControls[0].element.isConnected).toBe(true);
    context.dictation.finishForSend();
    expect(enhanceControls[0].leave).toHaveBeenCalled();
  });

  test('a send pressed while it listens stops it keeping the words, and offers Enhance for them as the Stop does', async() => {
    const context = await listen('');
    context.recognition.emit([['hello there', true], ['and', false]]);
    context.dictation.settleForSend();
    expect(context.recognition.abort).toHaveBeenCalled();
    expect(context.text()).toBe('Hello there and');
    expect(context.byLabel('Stop Dictation')).toBeNull();
    await pause(0);
    await pause(0);
    expect(enhanceControls).toHaveLength(1);
    expect(enhanceControls[0].element.isConnected).toBe(true);
  });

  test('the bin takes away what this dictation typed, and only that, and the screen with it', async() => {
    const context = await listen('Hi');
    context.recognition.emit([['hello there', true], ['and', false]]);
    expect(context.text()).toBe('Hi hello there and');
    context.byLabel('Delete')!.click();
    await pause(0);
    expect(context.text()).toBe('Hi');
    expect(context.recognition.abort).toHaveBeenCalled();
    expect(context.byLabel('Stop Dictation')).toBeNull();
    expect(createEnhanceControl).not.toHaveBeenCalled();
    context.editor.undo();
    expect(context.text()).toBe('Hi hello there and');
  });

  describe('the bin\'s exit', () => {
    const animations: {element: Element, keyframes: Keyframe[], options: KeyframeAnimationOptions}[] = [];
    let level: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
      animations.length = 0;
      level = vi.spyOn(liteMode, 'getAnimationLevel').mockReturnValue(2);
      Object.assign(Element.prototype, {
        animate(this: Element, keyframes: Keyframe[], options: KeyframeAnimationOptions) {
          animations.push({element: this, keyframes, options});
          return {finished: new Promise(() => {}), cancel: () => {}} as unknown as Animation;
        }
      });
    });

    afterEach(() => {
      level.mockRestore();
      delete (Element.prototype as any).animate;
    });

    const fadesOut = (element: Element) => animations.find((animation) => animation.element === element && animation.keyframes[1]?.opacity === 0);

    test('at the full level: the bin and the emoji button crossfade in one place, the islands fade after them', async() => {
      const context = await listen('Hi');
      context.recognition.emit([['hello there', true]]);
      const bin = context.byLabel('Delete')!;
      const gear = context.byLabel('Speech to Text Settings')!;
      animations.length = 0;
      bin.click();
      await pause(0);
      expect(context.text()).toBe('Hi');
      expect(context.emojiButton.classList).toHaveLength(0);
      expect(animations.find((animation) => animation.element === context.emojiButton)?.keyframes).toEqual([{opacity: 0}, {opacity: 1}]);
      expect(bin.isConnected).toBe(true);
      expect(bin.style.position).toBe('absolute');
      expect(fadesOut(bin)!.options).toMatchObject({duration: 240});
      expect(fadesOut(bin)!.keyframes).toEqual([{opacity: 1}, {opacity: 0}]);
      expect(fadesOut(gear)!.keyframes).toEqual([{opacity: 1}, {opacity: 0}]);
      expect(fadesOut(gear)!.options).toMatchObject({duration: 240, delay: 30, easing: 'cubic-bezier(0, 0, .58, 1)'});
    });

    test('the controls going are inert at once', async() => {
      const context = await listen('Hi');
      context.recognition.emit([['hello there', true]]);
      const bin = context.byLabel('Delete')!;
      const gear = context.byLabel('Speech to Text Settings')!;
      const stop = context.byLabel('Stop Dictation')!;
      bin.click();
      await pause(0);
      expect([bin, gear, stop].map((element) => element.isConnected && element.inert)).toEqual([true, true, true]);
    });

    test('with animations off: everything goes at once', async() => {
      level.mockReturnValue(0);
      const context = await listen('Hi');
      context.recognition.emit([['hello there', true]]);
      const bin = context.byLabel('Delete')!;
      bin.click();
      await pause(0);
      expect(context.text()).toBe('Hi');
      expect(bin.isConnected).toBe(false);
      expect(context.byLabel('Speech to Text Settings')).toBeNull();
      expect(animations).toHaveLength(0);
    });
  });

  test('typing stops the listening, keeping the text, and Enhance is offered for it', async() => {
    const context = await listen('Hi');
    context.recognition.emit([['hello', true]]);
    context.editor.input.dispatchEvent(new KeyboardEvent('keydown', {key: 'a', bubbles: true}));
    await pause(0);
    expect(context.recognition.abort).toHaveBeenCalled();
    expect(context.text()).toBe('Hi hello');
    expect(context.byLabel('Stop Dictation')).toBeNull();
    expect(enhanceControls).toHaveLength(1);
  });

  test('with the keyboard layer, Escape in the field is the Stop', async() => {
    const a11y = Modes.a11y;
    Modes.a11y = true;
    try {
      const context = await listen('Hi');
      context.recognition.emit([['hello', true]]);
      const escape = new KeyboardEvent('keydown', {key: 'Escape', bubbles: true, cancelable: true});
      context.editor.input.dispatchEvent(escape);
      expect(escape.defaultPrevented).toBe(true);
      expect(context.recognition.stop).toHaveBeenCalled();
      expect(context.text()).toBe('Hi hello');
    } finally {
      Modes.a11y = a11y;
    }
  });

  test('with the keyboard layer, Escape is the Stop wherever the focus is, and is taken by it', async() => {
    const a11y = Modes.a11y;
    Modes.a11y = true;
    const chat: NavigationItem = {type: 'chat', onPop: vi.fn(() => false)};
    appNavigationController.pushItem(chat);
    try {
      const context = await listen('Hi');
      context.recognition.emit([['hello', true]]);
      (document.activeElement as HTMLElement)?.blur?.();
      const escape = new KeyboardEvent('keydown', {key: 'Escape', bubbles: true, cancelable: true});
      document.body.dispatchEvent(escape);
      expect(context.recognition.stop).toHaveBeenCalled();
      expect(chat.onPop).not.toHaveBeenCalled();
      expect(context.text()).toBe('Hi hello');
    } finally {
      appNavigationController.removeItem(chat);
      Modes.a11y = a11y;
    }
  });

  test('the focus a closing language menu gives back to the pill, going with the screen, goes to the field', () => {
    const level = vi.spyOn(liteMode, 'getAnimationLevel').mockReturnValue(0);
    onTestFinished(() => level.mockRestore());
    const a11y = Modes.a11y;
    Modes.a11y = true;
    onTestFinished(() => {Modes.a11y = a11y;});
    const field = document.createElement('div');
    const sendButton = document.createElement('button');
    const menuItem = document.createElement('button');
    field.append(sendButton);
    document.body.append(field, menuItem);
    onTestFinished(() => {
      field.remove();
      menuItem.remove();
    });
    const onFocusLost = vi.fn();
    const screen = new DictationScreen({field, sendButton}, {
      onStop: () => {},
      onDiscard: () => {},
      onSettings: () => {},
      hasSettings: () => false,
      attachLanguageMenu: (pill) => () => pill.focus(),
      onFocusLost
    });
    screen.setPhase('listening');
    menuItem.focus();
    void screen.hide();
    expect(onFocusLost).toHaveBeenCalledOnce();
  });

  test('once it stops listening, Escape is not its any more', async() => {
    const a11y = Modes.a11y;
    Modes.a11y = true;
    try {
      const context = await listen('Hi');
      context.recognition.emit([['hello', true]]);
      await stopAndEnd(context);
      expect(appNavigationController.findItemByType('dictation')).toBeUndefined();
    } finally {
      Modes.a11y = a11y;
    }
  });

  test('the bin, and the screen going, leave the composer\'s own listeners as they were', async() => {
    const context = await listen('Hi');
    const composerListener = vi.fn();
    context.listenerSetter.add(document.body)('composer-press', composerListener);
    context.recognition.emit([['hello', true]]);
    context.byLabel('Delete')!.click();
    await pause(0);
    await pause(0);
    document.body.dispatchEvent(new Event('composer-press'));
    expect(composerListener).toHaveBeenCalledTimes(1);
  });

  test('a caret moved by the person stops the listening and stays where they put it', async() => {
    const context = await listen('Hello');
    context.recognition.emit([['world', true]]);
    expect(context.text()).toBe('Hello world');
    const selection = context.editor.captureSelection();
    context.editor.restoreSelection({...selection, from: 2, to: 2}, false);
    await pause(0);
    expect(context.recognition.abort).toHaveBeenCalled();
    expect(context.text()).toBe('Hello world');
    expect(context.editor.captureSelection()).toMatchObject({from: 2, to: 2});
  });

  test('the field says "Listening…" while it listens', async() => {
    const placeholder = vi.fn<(placeholder: HTMLElement | undefined) => void>();
    await listen('', {setPlaceholder: placeholder});
    expect(placeholder.mock.lastCall?.[0]?.textContent).toBe('Listening…');
  });

  test('a change of availability is told to the composer; a start while unavailable does nothing', async() => {
    const listener = vi.fn();
    const context = await mount('Hi', {screen: true, onAvailabilityChange: listener});
    expect(context.dictation.isAvailable()).toBe(true);
    listener.mockClear();
    context.dictation.setAllowed(false);
    expect(listener).toHaveBeenCalled();
    expect(context.dictation.isAvailable()).toBe(false);
    void context.dictation.start();
    await pause(0);
    expect(context.dictation.isActive).toBe(false);
    context.dictation.setAllowed(true);
    void context.dictation.start();
    await pause(0);
    expect(context.dictation.isActive).toBe(true);
  });

  test('the words go at the end of the draft whatever the caret (the send button menu\'s entry)', async() => {
    const context = await mount('Hello world', {screen: true});
    context.editor.replaceSelection('');
    const selection = context.editor.captureSelection();
    context.editor.restoreSelection({...selection, from: 1, to: 1}, false);
    void context.dictation.start();
    await pause(0);
    lastRecognition().emit([['again', true]]);
    expect(context.text()).toBe('Hello world again');
  });
});

describe('dictation: the words not final yet', () => {
  const {mount} = useComposerDictation();

  test('each write says how much of its end is not final, and none once it all is', async() => {
    const {editor} = await mount('Hi');
    const writes: DictationWrite[] = [];
    const writer = new DictationWriter(editor, undefined, (write) => writes.push(write));
    writer.update(editor, 'hello', 'the');
    expect(writes[writes.length - 1].after).toBe(' hello the');
    expect(writes[writes.length - 1].volatile).toBe(4);
    writer.update(editor, 'the cat', '');
    expect(writes[writes.length - 1].volatile).toBe(0);
  });
});

describe('dictation: the Stop over the send button', () => {
  useFakeSpeechRecognition();
  const {mount} = useComposerDictation();

  beforeEach(() => {
    installFakeMicrophone();
  });

  test.each([['ltr', 400 - 370], ['rtl', 30 - 0]] as const)('%s', async(dir, inset) => {
    const context = await mount('Hi', {screen: true});
    const {field, sendButton} = context.screen!;
    field.style.direction = dir;
    const rect = (left: number, width: number) => ({left, right: left + width, width, top: 0, bottom: 40, height: 40, x: left, y: 0}) as DOMRect;
    field.getBoundingClientRect = () => rect(0, 400);
    sendButton.getBoundingClientRect = () => dir === 'ltr' ? rect(350, 40) : rect(10, 40);
    context.button.click();
    await pause(0);
    await new Promise((resolve) => requestAnimationFrame(resolve));
    await pause(0);
    const overlay = field.lastElementChild as HTMLElement;
    expect(overlay.style.getPropertyValue('--dictation-stop-inset')).toBe(`${inset.toFixed(1)}px`);
  });
});

describe('dictation: the islands without room above the field', () => {
  useFakeSpeechRecognition();
  const {mount} = useComposerDictation();
  const observers: {callback: IntersectionObserverCallback, targets: Element[], disconnected: boolean}[] = [];

  beforeEach(() => {
    installFakeMicrophone();
    observers.length = 0;
    vi.stubGlobal('IntersectionObserver', class {
      private entry: typeof observers[number];
      constructor(callback: IntersectionObserverCallback) {
        observers.push(this.entry = {callback, targets: [], disconnected: false});
      }

      public observe(target: Element) {
        this.entry.targets.push(target);
      }

      public disconnect() {
        this.entry.disconnected = true;
      }
    });
  });

  afterEach(() => vi.unstubAllGlobals());

  test('in the field\'s top while the band above it is not all in sight; above it again once it is; nothing watched once gone', async() => {
    const {default: styles} = await import('@components/chat/dictation/screen.module.scss');
    const context = await mount('Hi', {screen: true});
    context.button.click();
    await pause(0);
    const overlay = context.screen!.field.lastElementChild as HTMLElement;
    expect(overlay.querySelector('[aria-label="Stop Dictation"]')).not.toBeNull();
    const [observer] = observers;
    const [room] = observer.targets;
    expect(room.parentElement).toBe(overlay);
    expect(room.getAttribute('aria-hidden')).toBe('true');
    const see = (ratio: number) => observer.callback([{target: room, intersectionRatio: ratio, isIntersecting: ratio > 0} as IntersectionObserverEntry], undefined as unknown as IntersectionObserver);

    see(1);
    expect(overlay.classList.contains(styles.inside)).toBe(false);
    see(.4);
    expect(overlay.classList.contains(styles.inside)).toBe(true);
    see(0);
    expect(overlay.classList.contains(styles.inside)).toBe(true);
    see(1);
    expect(overlay.classList.contains(styles.inside)).toBe(false);

    context.screen!.field.parentElement!.querySelector<HTMLElement>('[aria-label="Delete"]')!.click();
    await pause(0);
    expect(observer.disconnected).toBe(true);
  });

  test('the app moved into a Document PiP: the room is watched in its viewport', async() => {
    const {default: styles} = await import('@components/chat/dictation/screen.module.scss');
    const context = await mount('Hi', {screen: true});
    context.button.click();
    await pause(0);
    const overlay = context.screen!.field.lastElementChild as HTMLElement;
    const [tab] = observers;
    const [room] = tab.targets;
    const iframe = document.createElement('iframe');
    document.body.append(iframe);
    const pip = iframe.contentWindow as Window & typeof globalThis;
    const inPip: typeof observers = [];
    pip.IntersectionObserver = class {
      private entry: typeof observers[number];
      constructor(callback: IntersectionObserverCallback) {
        inPip.push(this.entry = {callback, targets: [], disconnected: false});
      }

      public observe(target: Element) {
        this.entry.targets.push(target);
      }

      public disconnect() {
        this.entry.disconnected = true;
      }
    } as any;
    try {
      setAppWindow(pip);
      expect(tab.disconnected).toBe(true);
      const moved = inPip.filter(({targets}) => targets.includes(room));
      expect(moved).toHaveLength(1);
      expect(moved[0].targets).toEqual([room]);
      moved[0].callback([{target: room, intersectionRatio: 0} as IntersectionObserverEntry], undefined as unknown as IntersectionObserver);
      expect(overlay.classList.contains(styles.inside)).toBe(true);
      tab.callback([{target: room, intersectionRatio: 1} as IntersectionObserverEntry], undefined as unknown as IntersectionObserver);
      expect(overlay.classList.contains(styles.inside)).toBe(true);
    } finally {
      setAppWindow(window);
      iframe.remove();
    }
  });

  test('in the expanded composer\'s toolbar where they fit it, under it with room made in the text otherwise', async() => {
    const {default: styles} = await import('@components/chat/dictation/screen.module.scss');
    // * the setup's, taken back by the previous test's unstubbing
    vi.stubGlobal('ResizeObserver', ResizeObserverMock);
    const context = await mount('Hi', {screen: true});
    context.button.click();
    await pause(0);
    const {field} = context.screen!;
    const overlay = field.lastElementChild as HTMLElement;
    const slot = [...overlay.children].find((child) => child.classList.contains(styles.slot)) as HTMLElement;
    const row = [...overlay.children].find((child) => child.classList.contains(styles.row)) as HTMLElement;
    expect(slot.getAttribute('aria-hidden')).toBe('true');
    const sizes = (free: number, islands: number) => {
      emitResize(slot, {borderBoxSize: [{inlineSize: free}]});
      emitResize(row, {borderBoxSize: [{inlineSize: islands}]});
    };
    const [room] = observers[0].targets;
    observers[0].callback([{target: room, intersectionRatio: 0} as IntersectionObserverEntry], undefined as unknown as IntersectionObserver);

    sizes(500, 360);
    expect([overlay.classList.contains(styles.fits), field.classList.contains(styles.reserveRoom)]).toEqual([true, false]);
    sizes(300, 360);
    expect([overlay.classList.contains(styles.fits), field.classList.contains(styles.reserveRoom)]).toEqual([false, true]);
    observers[0].callback([{target: room, intersectionRatio: 1} as IntersectionObserverEntry], undefined as unknown as IntersectionObserver);
    expect(field.classList.contains(styles.reserveRoom)).toBe(false);
    observers[0].callback([{target: room, intersectionRatio: 0} as IntersectionObserverEntry], undefined as unknown as IntersectionObserver);
    expect(field.classList.contains(styles.reserveRoom)).toBe(true);

    field.parentElement!.querySelector<HTMLElement>('[aria-label="Delete"]')!.click();
    await pause(0);
    expect(field.classList.contains(styles.reserveRoom)).toBe(false);
    expect(findResizeObserver(slot)).toBeUndefined();
    expect(findResizeObserver(row)).toBeUndefined();
  });
});

describe('dictation: the send button\'s face (the live card\'s wave)', () => {
  useFakeSpeechRecognition();
  const {mount} = useComposerDictation();
  const animations: {element: Element, keyframes: Keyframe[], options: KeyframeAnimationOptions, animation: any}[] = [];
  let level: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    installFakeMicrophone();
    animations.length = 0;
    level = vi.spyOn(liteMode, 'getAnimationLevel').mockReturnValue(2);
    Object.assign(Element.prototype, {
      animate(this: Element, keyframes: Keyframe[], options: KeyframeAnimationOptions) {
        const animation = {playbackRate: 1, play: vi.fn(), finish: vi.fn(), cancel: vi.fn(), finished: new Promise(() => {})};
        animations.push({element: this, keyframes, options, animation});
        return animation as unknown as Animation;
      }
    });
  });

  afterEach(() => {
    level.mockRestore();
    delete (Element.prototype as any).animate;
  });

  async function listen(type?: 'schedule' | 'edit') {
    const context = await mount('', {screen: true});
    const {sendButton, field} = context.screen!;
    if(type) sendButton.classList.add(type);
    const own = document.createElement('span');
    own.className = 'animated-button-icon-icon';
    sendButton.append(own);
    context.button.click();
    await pause(0);
    const face = sendButton.querySelector<HTMLElement>('[aria-hidden="true"]:has(svg)');
    return {...context, sendButton, field, own, face, recognition: FakeSpeechRecognition.instances[FakeSpeechRecognition.instances.length - 1]};
  }

  test.each([[2, [{opacity: 0, scale: .6}], 200], [1, [{opacity: 0}], 150]] as const)('level %s: the button\'s own glyph makes way for the wave and comes back once the dictation is done', async(animationLevel, keyframes, duration) => {
    level.mockReturnValue(animationLevel);
    const {own, face, recognition, field, sendButton} = await listen();
    const hold = animations.find((animation) => animation.element === own)!;
    expect(hold.keyframes).toEqual(keyframes);
    expect(hold.options).toEqual({duration, easing: 'ease-in-out', fill: 'forwards'});
    expect(face).not.toBeNull();
    recognition.emit([['hello', true]]);
    field.parentElement!.querySelector<HTMLElement>('[aria-label="Stop Dictation"]')!.click();
    recognition.end();
    await pause(0);
    expect(hold.animation.playbackRate).toBe(-1);
    expect(animations.filter((animation) => animation.element === own)).toHaveLength(1);
    const out = animations.find((animation) => animation.element === face && animation.options.fill === 'forwards')!;
    expect(out.options.duration).toBe(duration);
    expect(sendButton.hasAttribute('aria-busy')).toBe(false);
  });

  test.each([[undefined, 'logo'], ['schedule', 'schedule'], ['edit', 'check']] as const)('the button as %s: the glyph the wave gathers into is its own', async(type, icon) => {
    const {face} = await listen(type);
    const glyph = face!.querySelector<HTMLElement>('.tgico')!;
    expect(glyph.textContent).toBe(getIconContent(icon));
  });

  test('a take starting within the fade of the last one\'s face leaves one face in the button', async() => {
    const {face, dictation, recognition, field, sendButton} = await listen();
    const faces = () => sendButton.querySelectorAll('[aria-hidden="true"]:has(svg)');
    field.parentElement!.querySelector<HTMLElement>('[aria-label="Stop Dictation"]')!.click();
    recognition.end();
    await pause(0);
    expect(face!.isConnected).toBe(true);
    expect(faces()).toHaveLength(1);
    (dictation as any).screen.buildWave(true);
    expect(face!.isConnected).toBe(false);
    expect(faces()).toHaveLength(1);
  });

  test('quiet and with nothing in the field, it settles on the glyph; Send stays held until there are words', async() => {
    level.mockReturnValue(1);
    const now = vi.spyOn(performance, 'now').mockReturnValue(1000);
    try {
      const {face, dictation, recognition} = await listen();
      const glyph = face!.querySelector<HTMLElement>('.tgico')!;
      const wave = face!.querySelector<SVGElement>('svg')!;
      now.mockReturnValue(1000 + (SILENCE_HOLD + .1) * 1000);
      (dictation as any).screen.setLevel(0);
      expect([glyph.style.opacity, wave.style.opacity]).toEqual(['1', '0']);
      expect(dictation.onSendPress()).toBe(true);
      recognition.emit([['hello', true]]);
      expect(dictation.onSendPress()).toBe(false);
    } finally {
      now.mockRestore();
    }
  });

  test.each([[2, 200], [1, 150], [0, 0]] as const)('level %s: settled on the glyph, the wave crossfades to the button\'s own glyph (its decorations show) and takes it again with the voice', async(animationLevel, duration) => {
    level.mockReturnValue(animationLevel);
    const now = vi.spyOn(performance, 'now').mockReturnValue(1000);
    try {
      const {face, own, dictation} = await listen();
      const hold = animations.find((animation) => animation.element === own)!.animation;
      const glyph = face!.querySelector<HTMLElement>('.tgico')!;
      const screen = (dictation as any).screen;
      expect([hold.playbackRate, glyph.style.visibility]).toEqual([1, '']);
      const before = animations.length;
      screen.wave.morph = 1;
      screen.syncSendFace();
      expect(hold.playbackRate).toBe(-1);
      const fade = animations.slice(before).find((animation) => animation.element === glyph && animation.options.fill === 'forwards');
      if(duration) {
        // the real icon fades in while the temporary glyph is still there: never a button without a glyph
        expect(fade!.keyframes).toEqual([{opacity: 1}, {opacity: 0}]);
        expect(fade!.options).toEqual({duration, easing: 'ease-in-out', fill: 'forwards'});
        expect(glyph.style.visibility).toBe('');
      } else {
        expect(fade).toBeUndefined();
        expect(glyph.style.visibility).toBe('hidden');
      }

      screen.wave.morph = 0;
      screen.syncSendFace();
      expect([hold.playbackRate, glyph.style.visibility]).toEqual([1, '']);
      if(fade) expect(fade.animation.cancel).toHaveBeenCalled();
    } finally {
      now.mockRestore();
    }
  });

  test('busy (the last words, a style asked for): the app\'s spinner in the face, and the button says so', async() => {
    const {face, recognition, field, sendButton, dictation} = await listen();
    recognition.emit([['hello', false]]);
    field.parentElement!.querySelector<HTMLElement>('[aria-label="Stop Dictation"]')!.click();
    expect(face!.querySelector('spinner-element')).not.toBeNull();
    expect(sendButton.getAttribute('aria-busy')).toBe('true');
    expect(dictation.onSendPress()).toBe(true);
    recognition.end();
    await pause(0);
    expect(sendButton.hasAttribute('aria-busy')).toBe(false);
    const screen = (dictation as any).screen;
    screen.setBusy(true);
    const busyFace = sendButton.querySelector<HTMLElement>('[aria-hidden="true"]:has(spinner-element)');
    expect(busyFace).not.toBeNull();
    expect(sendButton.getAttribute('aria-busy')).toBe('true');
    screen.setBusy(false);
    expect(sendButton.hasAttribute('aria-busy')).toBe(false);
  });
});
