// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputIntegrationUi';
import {describe, expect, test, vi} from 'vitest';
import ChatRecording from '@components/chat/recording/chatRecording';
import {getMiddleware} from '@helpers/middleware';
import Modes from '@config/modes';

const liveTexts = vi.hoisted(() => [] as {
  options: {onSend: (text: string, focused?: boolean) => void, onEdit: (text: string, focused?: boolean) => void},
  paused: boolean,
  started: any[]
}[]);
const prewarm = vi.hoisted(() => ({fn: vi.fn()}));
vi.mock('@components/chat/dictation/liveText', () => ({
  prewarmLiveText: prewarm.fn,
  default: class {
    public paused = false;
    public started: any[] = [];
    constructor(public options: any) {
      liveTexts.push(this as any);
    }

    public async start(source: any) {
      this.started.push(source);
    }

    public pause() {
      this.paused = true;
    }

    public close() {}
  }
}));

async function recordingWithLiveText(options: {active?: boolean, recordPaused?: boolean, ownSamples?: boolean, canSendPlain?: boolean} = {}) {
  liveTexts.length = 0;
  const chatMiddleware = getMiddleware();
  const node = {} as AudioNode;
  const afterStop: (() => void)[] = [];
  const input = {
    chat: {type: 'chat', middlewareHelper: chatMiddleware, getMessageSendingParams: () => ({})},
    announceActivity: vi.fn(),
    getDictationTurn: () => 0,
    isInputEmpty: () => true,
    canSendPlain: () => options.canSendPlain ?? true,
    inputContainer: document.createElement('div'),
    managers: {},
    appendInputValue: vi.fn((..._args: unknown[]) => true),
    sendMessage: vi.fn(),
    focusMessageInput: vi.fn()
  };
  const recorder = options.ownSamples === false ? {sourceNode: node} : {
    sourceNode: node,
    sampleRate: 48000,
    listenSamples: vi.fn(() => () => {}),
    dropKeptSamples: vi.fn()
  };
  const recording = Object.assign(Object.create(ChatRecording.prototype), {
    active: options.active ?? true,
    recordPaused: !!options.recordPaused,
    destroyed: false,
    recordingType: 'voice',
    recordingEphemeral: false,
    recorder,
    afterStop,
    input,
    onCancelRecordClick: vi.fn()
  }) as ChatRecording;
  await (recording as any).startLiveText(node);
  const stopped = () => afterStop.splice(0).forEach((callback) => callback());
  return {recording, input, chatMiddleware, liveText: liveTexts[0], stopped, node, recorder: recorder as any};
}

describe('where its listening starts', () => {
  test('once it records: on the recorder\'s own samples, those it kept from its first one included', async() => {
    const {liveText, recorder} = await recordingWithLiveText();
    expect(liveText.started).toHaveLength(1);
    const [source] = liveText.started;
    expect(source).toMatchObject({kind: 'samples', sampleRate: 48000});
    const listener = () => {};
    source.listen(listener);
    expect(recorder.listenSamples).toHaveBeenCalledWith(listener);
  });

  test('a recorder that keeps no samples of its own: its graph\'s node, from then on', async() => {
    const {liveText, node} = await recordingWithLiveText({ownSamples: false});
    expect(liveText.started).toEqual([{kind: 'node', node}]);
  });

  test('the recording begun on the node it listens on already: not started again', async() => {
    const {recording, liveText, node} = await recordingWithLiveText();
    await (recording as any).startLiveText(node);
    expect(liveTexts).toHaveLength(1);
    expect(liveText.started).toHaveLength(1);
  });

  test('the recording paused while it was loading: it starts paused', async() => {
    expect((await recordingWithLiveText({recordPaused: true})).liveText.paused).toBe(true);
  });

  test('no recording going: nothing, and what the recorder kept for it goes', async() => {
    const {recorder} = await recordingWithLiveText({active: false});
    expect(liveTexts).toHaveLength(0);
    expect(recorder.dropKeptSamples).toHaveBeenCalled();
  });

  test('where the chat takes no text: nothing, and what the recorder kept for it goes', async() => {
    const {recorder} = await recordingWithLiveText({canSendPlain: false});
    expect(liveTexts).toHaveLength(0);
    expect(recorder.dropKeptSamples).toHaveBeenCalled();
  });
});

describe('the focus after Send, the card gone', () => {
  afterEach(() => {
    Modes.a11y = false;
  });

  test('with the a11y layer, the focus on the card goes to the composer\'s field', async() => {
    Modes.a11y = true;
    const {input, liveText, stopped} = await recordingWithLiveText();
    liveText.options.onSend('hello', true);
    stopped();
    expect(input.focusMessageInput).toHaveBeenCalledOnce();
  });

  test('the focus elsewhere, or no a11y layer: left where it is', async() => {
    Modes.a11y = true;
    let context = await recordingWithLiveText();
    context.liveText.options.onSend('hello', false);
    context.stopped();
    expect(context.input.focusMessageInput).not.toHaveBeenCalled();
    Modes.a11y = false;
    context = await recordingWithLiveText();
    context.liveText.options.onSend('hello', true);
    context.stopped();
    expect(context.input.focusMessageInput).not.toHaveBeenCalled();
  });
});

test.each([
  ['Send', 'onSend'],
  ['Edit', 'onEdit']
] as const)('%s while the composer shows the chat it was recorded in: the text goes through it', async(_, action) => {
  const {input, liveText, stopped} = await recordingWithLiveText();
  liveText.options[action]('hello');
  stopped();
  expect(input.appendInputValue).toHaveBeenCalledOnce();
  expect(input.appendInputValue.mock.calls[0][0]).toBe('hello');
});

test.each([
  ['Send', 'onSend'],
  ['Edit', 'onEdit']
] as const)('%s, and the composer moved to another chat before the recording was done: the text goes nowhere', async(_, action) => {
  const {input, chatMiddleware, liveText, stopped} = await recordingWithLiveText();
  liveText.options[action]('hello');
  chatMiddleware.clean();
  stopped();
  expect(input.appendInputValue).not.toHaveBeenCalled();
  expect(input.sendMessage).not.toHaveBeenCalled();
});

test.each([
  ['Send', 'onSend'],
  ['Edit', 'onEdit']
] as const)('the recording bar\'s Send pressed, the recorder still flushing: the card\'s %s takes nothing over', async(_, action) => {
  const {recording, input, liveText, stopped, recorder} = await recordingWithLiveText();
  recorder.stop = vi.fn();
  Object.assign(recording, {getRecordingElapsedMs: () => 60e3, stopPlayback: vi.fn(), stopVideoPlayback: vi.fn()});
  recording.handleSendButtonClick();
  expect(recorder.stop).toHaveBeenCalledOnce();
  liveText.options[action]('hello');
  expect((recording as any).onCancelRecordClick).not.toHaveBeenCalled();
  expect((recording as any).recordCanceled).toBeFalsy();
  stopped();
  expect(input.appendInputValue).not.toHaveBeenCalled();
  expect(input.sendMessage).not.toHaveBeenCalled();
});

describe('the press of a voice recording', () => {
  function press(options: {chatType?: string, ephemeral?: boolean, canSendPlain?: boolean} = {}) {
    prewarm.fn.mockClear();
    const recording = Object.assign(Object.create(ChatRecording.prototype), {
      destroyed: false,
      recordingEphemeral: !!options.ephemeral,
      input: {
        chat: {
          type: options.chatType ?? 'chat',
          peerId: {isAnyChat: () => true},
          middlewareHelper: getMiddleware(),
          canSend: () => new Promise(() => {})
        },
        canSendPlain: () => options.canSendPlain ?? true,
        isEphemeralComposerMode: () => false
      }
    });
    void (recording as any).startVoiceRecording();
  }

  test('starts the live text\'s recognizer loading at once', async() => {
    press();
    await vi.waitFor(() => expect(prewarm.fn).toHaveBeenCalledOnce());
  });

  test.each([
    ['over a story', {chatType: 'stories'}],
    ['for an ephemeral message', {ephemeral: true}],
    ['where the chat takes no text', {canSendPlain: false}]
  ])('not %s', async(_, options) => {
    press(options);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(prewarm.fn).not.toHaveBeenCalled();
  });
});

describe('a voice press waiting for its microphone', () => {
  function pressable() {
    const chatMiddleware = getMiddleware();
    let resolveStart: () => void;
    let resolveStop: () => void;
    const recorder = {
      start: vi.fn(() => new Promise<void>((resolve) => resolveStart = resolve)),
      stop: vi.fn(() => new Promise<void>((resolve) => resolveStop = resolve)),
      onstop: vi.fn()
    };
    const recording = Object.assign(Object.create(ChatRecording.prototype), {
      destroyed: false,
      active: false,
      isStartingRecording: false,
      recorder,
      prewarmLiveText: () => {},
      getVoiceRestriction: async(): Promise<undefined> => undefined,
      input: {
        chat: {peerId: 1, middlewareHelper: chatMiddleware, getMessageSendingParams: () => ({})},
        chatInput: document.createElement('div'),
        verifyEphemeralCommand: () => true,
        isEphemeralComposerMode: () => true
      }
    });
    return {recording, recorder, chatMiddleware, resolveStart: () => resolveStart(), resolveStop: () => resolveStop()};
  }

  test('a second press while it waits: the recorder is started once, the guard held till it settles', async() => {
    const {recording, recorder, chatMiddleware, resolveStart, resolveStop} = pressable();
    (recording as any).startRecordingNow('voice');
    await vi.waitFor(() => expect(recorder.start).toHaveBeenCalledOnce());
    await new Promise((resolve) => setTimeout(resolve, 0));
    (recording as any).startRecordingNow('voice');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(recorder.start).toHaveBeenCalledOnce();
    expect((recording as any).isStartingRecording).toBe(true);
    chatMiddleware.clean();
    resolveStart();
    await vi.waitFor(() => expect(recorder.stop).toHaveBeenCalledOnce());
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect((recording as any).isStartingRecording).toBe(true);
    (recording as any).startRecordingNow('voice');
    expect(recorder.start).toHaveBeenCalledOnce();
    resolveStop();
    await vi.waitFor(() => expect((recording as any).isStartingRecording).toBe(false));
  });

  test('its stop never over: after a while the recorder is retired, its late end and data go nowhere, the next take gets a new one', async() => {
    vi.useFakeTimers();
    try {
      const {recording, recorder} = pressable();
      const fresh = {start: vi.fn(), stop: vi.fn()} as any;
      Object.assign(recording, {createVoiceRecorder: () => fresh});
      (recording as any).wireVoiceRecorder(recorder);
      const {onstop, ondataavailable} = recorder as any;
      const stopping = (recording as any).stopStaleRecorder(recorder);
      expect(recorder.stop).toHaveBeenCalledOnce();
      await vi.advanceTimersByTimeAsync(5000);
      await stopping;

      expect((recording as any).recorder).toBe(fresh);
      expect(fresh.onstop).toEqual(expect.any(Function));
      expect(fresh.ondataavailable).toEqual(expect.any(Function));
      expect((recorder as any).onstop).not.toBe(onstop);
      expect((recorder as any).ondataavailable).not.toBe(ondataavailable);
      const setRecording = vi.spyOn(recording as any, 'setRecording');
      (recorder as any).onstop();
      await (recorder as any).ondataavailable(new Uint8Array([1]));
      expect(setRecording).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  test('its chat gone as the microphone comes, and its stop never acknowledged: the composer is let go at once', async() => {
    const {recording, recorder, chatMiddleware, resolveStart} = pressable();
    const {chatInput} = (recording as any).input as {chatInput: HTMLElement};
    (recording as any).startRecordingNow('voice');
    await vi.waitFor(() => expect(recorder.start).toHaveBeenCalledOnce());
    expect(chatInput.classList.contains('is-locked')).toBe(true);
    chatMiddleware.clean();
    resolveStart();
    await vi.waitFor(() => expect(recorder.stop).toHaveBeenCalledOnce());
    expect(chatInput.classList.contains('is-locked')).toBe(false);
  });

  test('the mic menu\'s Dictation while a press waits for its microphone: not offered, nor started by a click', async() => {
    const {recording, recorder, resolveStart, resolveStop} = pressable();
    const startDictation = vi.fn();
    Object.assign((recording as any).input, {
      isInputEmpty: () => true,
      isDictationAvailable: () => true,
      startDictation
    });
    expect((recording as any).canDictateFromMenu()).toBe(true);
    (recording as any).startRecordingNow('voice');
    await vi.waitFor(() => expect(recorder.start).toHaveBeenCalledOnce());
    expect((recording as any).canDictateFromMenu()).toBe(false);
    Object.assign(recording, {isDictationInstead: () => true, refreshVoiceForbidden: vi.fn()});
    recording.startActive();
    expect(startDictation).not.toHaveBeenCalled();
    ((recording as any).input.chat.middlewareHelper as ReturnType<typeof getMiddleware>).clean();
    resolveStart();
    await vi.waitFor(() => expect(recorder.stop).toHaveBeenCalledOnce());
    resolveStop();
    await vi.waitFor(() => expect((recording as any).isStartingRecording).toBe(false));
  });

  test('its stop over in time: the same recorder records the next take', async() => {
    const {recording, recorder, resolveStop} = pressable();
    const createVoiceRecorder = vi.fn();
    Object.assign(recording, {createVoiceRecorder});
    const stopping = (recording as any).stopStaleRecorder(recorder);
    resolveStop();
    await stopping;
    expect((recording as any).recorder).toBe(recorder);
    expect(createVoiceRecorder).not.toHaveBeenCalled();
  });
});

test('the composer leaving what it shows closes the record button\'s menu, open or still being built', () => {
  const close = vi.fn();
  const recording = Object.assign(Object.create(ChatRecording.prototype), {
    active: false,
    targetGeneration: 0,
    recordingModeMenu: {close}
  }) as ChatRecording;
  recording.onTargetLeaving();
  expect(close).toHaveBeenCalledOnce();
});

test.each([
  ['Send', 'onSend'],
  ['Edit', 'onEdit']
] as const)('%s after the chat stopped taking text: the voice is kept, the card goes', async(_, action) => {
  let canSendPlain = true;
  const {recording, input, liveText, stopped} = await recordingWithLiveText();
  input.canSendPlain = () => canSendPlain;
  const close = vi.spyOn(liveText as any, 'close');
  canSendPlain = false;
  liveText.options[action]('hello');
  expect((recording as any).onCancelRecordClick).not.toHaveBeenCalled();
  expect(close).toHaveBeenCalledOnce();
  stopped();
  expect(input.appendInputValue).not.toHaveBeenCalled();
  expect(input.sendMessage).not.toHaveBeenCalled();
});

describe('a press that dictates instead of recording', () => {
  function forbidden() {
    const getProfile = vi.fn(async(): Promise<any> => ({pFlags: {}}));
    const startDictation = vi.fn();
    const recording = Object.assign(Object.create(ChatRecording.prototype), {
      destroyed: false,
      voiceForbidden: 'privacy',
      voiceForbiddenRequest: 0,
      startRecordingNow: vi.fn(),
      getActiveRecordingMediaType: () => 'voice',
      input: {
        chat: {peerId: {isAnyChat: () => false, toUserId: () => 1}},
        managers: {appProfileManager: {getProfile}},
        isEphemeralComposerMode: () => false,
        isDictationAvailable: () => true,
        startDictation,
        updateSendBtn: vi.fn()
      }
    }) as ChatRecording;
    return {recording, getProfile, startDictation};
  }

  test('the voice allowed since: this press dictates, the next one records', async() => {
    const {recording, getProfile, startDictation} = forbidden();
    recording.startActive();
    expect(startDictation).toHaveBeenCalledOnce();
    expect(recording.isDictationInstead()).toBe(true);
    await vi.waitFor(() => expect(getProfile).toHaveBeenCalledOnce());
    await vi.waitFor(() => expect(recording.isDictationInstead()).toBe(false));
    recording.startActive();
    expect(startDictation).toHaveBeenCalledOnce();
    expect((recording as any).startRecordingNow).toHaveBeenCalledWith('voice');
  });

  test('still forbidden: the button is not touched again', async() => {
    const {recording, getProfile} = forbidden();
    getProfile.mockResolvedValue({pFlags: {voice_messages_forbidden: true}});
    recording.startActive();
    await vi.waitFor(() => expect(getProfile).toHaveBeenCalledOnce());
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(recording.isDictationInstead()).toBe(true);
    expect((recording as any).input.updateSendBtn).not.toHaveBeenCalled();
  });
});

describe('what a chat allows, the composer given another chat', () => {
  function inChat(forbidden: 'privacy' | false) {
    const startDictation = vi.fn();
    let answer: (value: any) => void;
    const getProfile = vi.fn(() => new Promise<any>((resolve) => answer = resolve));
    const recording = Object.assign(Object.create(ChatRecording.prototype), {
      destroyed: false,
      active: false,
      voiceForbidden: forbidden,
      voiceForbiddenRequest: 0,
      startRecordingNow: vi.fn(),
      getActiveRecordingMediaType: () => 'voice',
      input: {
        chat: {peerId: {isAnyChat: () => false, toUserId: () => 1}},
        managers: {appProfileManager: {getProfile}},
        isEphemeralComposerMode: () => false,
        isDictationAvailable: () => true,
        startDictation,
        updateSendBtn: vi.fn()
      }
    }) as ChatRecording;
    return {recording, startDictation, answer: (value: any) => answer(value)};
  }

  test('the chat before kept voice messages out: a press in the new one goes the voice way', () => {
    const {recording, startDictation} = inChat('privacy');
    recording.onChatTargetChange();
    expect(recording.isDictationInstead()).toBe(false);
    recording.startActive();
    expect(startDictation).not.toHaveBeenCalled();
    expect((recording as any).startRecordingNow).toHaveBeenCalledWith('voice');
  });

  test('an answer still asked for the chat before is dropped when it comes', async() => {
    const {recording, answer} = inChat(false);
    const asked = recording.refreshVoiceForbidden();
    recording.onChatTargetChange();
    answer({pFlags: {voice_messages_forbidden: true}});
    await asked;
    expect(recording.isDictationInstead()).toBe(false);
  });
});
