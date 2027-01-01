// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import ChatInput from '@components/chat/input';
import ChatRecording from '@components/chat/recording/chatRecording';
import {ChatType} from '@components/chat/chatType';
import ListenerSetter from '@helpers/listenerSetter';
import {getMiddleware} from '@helpers/middleware';
import noop from '@helpers/noop';

const mocks = vi.hoisted(() => {
  const recorder = {
    sourceNode: {},
    stream: {getAudioTracks: () => [{clone: () => ({stop: () => {}})}]},
    state: 'inactive',
    setDeviceIds: () => {},
    releaseStream: () => {},
    start: async() => {},
    // * the end of a recording is reported later: till then its sound still comes
    stop: () => {},
    pause: () => {},
    resume: () => {}
  };
  return {recorder, sound: undefined as undefined | {onpeak: (peak: number) => void, paused: boolean}};
});

vi.mock('@lib/appImManager', () => ({AppImManager: class {}, APP_TABS: {}, default: {}}));
vi.mock('@helpers/voiceRecorder/nativeVoiceRecorder', () => ({
  isNativeVoiceRecorderSupported: () => true,
  default: class {constructor() {return Object.create(mocks.recorder);}}
}));
vi.mock('@helpers/videoRecorder/nativeVideoRecorder', () => ({
  isNativeVideoRecorderSupported: () => true,
  default: class {constructor() {return Object.create(mocks.recorder);}}
}));
vi.mock('@helpers/voiceRecorder/liveWaveformAnalyser', () => ({
  default: class {
    paused = false;
    onpeak = () => {};
    constructor() {mocks.sound = this;}
    setPaused(paused: boolean) {this.paused = paused;}
    destroy() {mocks.sound = undefined;}
  }
}));
vi.mock('@helpers/voiceWaveformAnalyser', () => ({default: class {
  setPaused() {}
  finish() {}
  getCurrentPeaks() {}
}}));
vi.mock('@helpers/startAudioContext', () => ({default: async() => {}}));
vi.mock('@components/appMediaPlaybackController', () => ({default: {setSingleMedia: () => () => {}}}));
vi.mock('@lib/opusDecodeController', () => ({default: {setKeepAlive: () => {}}}));

const NOON = new Date(2026, 5, 15, 12).getTime();

async function record(type: 'voice' | 'video' = 'voice', options: {chatType?: ChatType, ephemeral?: boolean, sendAsPeerId?: PeerId} = {}) {
  const setTyping = vi.fn();
  const peerId = (options.sendAsPeerId ? -42 : 42) as PeerId;
  const chat = {
    type: options.chatType ?? ChatType.Chat,
    peerId,
    threadId: 7,
    canSend: async() => true,
    middlewareHelper: getMiddleware(),
    getMessageSendingParams: () => ({ephemeral: options.ephemeral, peerId, sendAsPeerId: options.sendAsPeerId})
  };
  const managers = {appMessagesManager: {setTyping}, appProfileManager: {getProfile: async(): Promise<undefined> => undefined}};
  const input: any = new ChatInput(chat as any, {} as any, managers as any, '');
  const newMessageWrapper = document.createElement('div');
  const btnSendContainer = document.createElement('div');
  newMessageWrapper.append(btnSendContainer);
  Object.assign(input, {
    sendAsPeerId: options.sendAsPeerId,
    listenerSetter: new ListenerSetter(),
    newMessageWrapper,
    btnSendContainer,
    btnSend: document.createElement('div'),
    btnCancelRecord: document.createElement('div'),
    chatInput: document.createElement('div'),
    inputState: {set: noop},
    canSendPlain: () => false,
    verifyEphemeralCommand: () => true,
    isEphemeralComposerMode: () => !!options.ephemeral,
    showSlowModeTooltipIfNeeded: async() => false,
    setMessageInputExpanded: noop,
    setShrinking: noop,
    onRecordingChange: noop,
    updateSendBtn: noop
  });
  const recording: any = input.recordingController = new ChatRecording(input);
  recording.startRecordingNow(type);
  await vi.advanceTimersByTimeAsync(0);
  expect(recording.active).toBe(true);

  /** what a microphone gives: a piece of sound 20 times a second, none on a pause */
  const hear = async(ms: number) => {
    for(let passed = 0; passed < ms; passed += 50) {
      if(!mocks.sound?.paused) mocks.sound?.onpeak(0.5);
      await vi.advanceTimersByTimeAsync(50);
    }
  };
  const said = () => setTyping.mock.calls.map(([targetId, action, , threadId]) => {
    expect([targetId, threadId]).toEqual([peerId, 7]);
    return action._;
  });
  return {input, chat, recording, setTyping, hear, said};
}

const VOICE = 'sendMessageRecordAudioAction', ROUND = 'sendMessageRecordRoundAction', CANCEL = 'sendMessageCancelAction';

beforeEach(() => {
  vi.useFakeTimers({now: NOON});
  vi.stubGlobal('requestAnimationFrame', () => 0);
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  vi.stubGlobal('AudioContext', class {
    createMediaStreamSource() {}
    async close() {}
  });
  vi.stubGlobal('MediaStream', class {getTracks(): any[] {return [];}});
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('what the other side is shown while a message is recorded', () => {
  test.each([['voice', VOICE], ['video', ROUND]] as const)('a %s message: never goes out for the other side, who shows it for 6 seconds', async(type, action) => {
    const {setTyping, said, hear} = await record(type);
    const at: number[] = [];
    setTyping.mockImplementation(() => at.push(Date.now() - NOON));
    await hear(16_000);
    expect(said()).toEqual([action, action, action, action]);
    expect(at).toEqual([0, 5000, 10_000, 15_000]);
    // * else the manager drops one that repeats the last
    setTyping.mock.calls.forEach(([, , force]) => expect(force).toBe(true));
  });

  test.each([['voice', VOICE], ['video', ROUND]] as const)('a %s message: taken back on a pause, shown again as it goes on', async(type, action) => {
    const {recording, said, hear} = await record(type);
    await hear(1000);
    recording.onPauseToggleClick();
    await hear(8000);
    expect(said()).toEqual([action, CANCEL]);
    recording.onPauseToggleClick();
    await hear(1000);
    expect(said()).toEqual([action, CANCEL, action]);
  });

  test.each([
    ['sent', 'handleSendButtonClick'],
    ['deleted', 'onCancelRecordClick']
  ])('taken back at once when it is %s, though the recorder still gives its last sound', async(_, press) => {
    const {input, recording, said, hear} = await record();
    recording.takeSendSnapshot = noop;
    input.chat.starsAmount = undefined;
    await hear(1000);
    recording[press]();
    await hear(8000);
    expect(said()).toEqual([VOICE, CANCEL]);
  });

  test('nothing is told to the chat opened over the one it was recorded in', async() => {
    const {input, chat, said, hear} = await record();
    await hear(1000);
    chat.peerId = 43 as PeerId;
    chat.middlewareHelper.clean();
    await hear(6000);
    input.onTargetLeaving = noop;
    input.cleanup(false);
    await hear(6000);
    expect(said()).toEqual([VOICE]);
  });

  test.each([
    ['a scheduled one', {chatType: ChatType.Scheduled}],
    ['one recorded as a channel', {sendAsPeerId: (-9).toPeerId()}],
    ['one only a bot will see', {ephemeral: true}]
  ])('nothing is told of %s', async(_, options) => {
    const {recording, said, hear} = await record('voice', options);
    await hear(6000);
    recording.onCancelRecordClick();
    expect(said()).toEqual([]);
  });
});
