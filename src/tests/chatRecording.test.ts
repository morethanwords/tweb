// @vitest-environment ./src/tests/domEnv.ts
import {afterEach, beforeEach, describe, expect, it, test, vi} from 'vitest';
import ListenerSetter from '@helpers/listenerSetter';

const videoRecorders: any[] = [];
const decodes: Array<{resolve: (value: {blob: Blob}) => void}> = [];

vi.mock('@helpers/videoRecorder/nativeVideoRecorder', () => ({
  isNativeVideoRecorderSupported: () => true,
  default: class {
    stream = {getAudioTracks: (): any[] => []};
    state = 'inactive';
    releaseStream = vi.fn();
    setDeviceIds = vi.fn();
    start = vi.fn(async() => {});
    stop = vi.fn();
    constructor() {
      videoRecorders.push(this);
    }
  }
}));
vi.mock('@helpers/voiceRecorder/nativeVoiceRecorder', () => ({
  isNativeVoiceRecorderSupported: () => true,
  default: class {
    getSnapshot = () => new Uint8Array([1, 2, 3]);
  }
}));
function fakePanel(fields: Record<string, any>) {
  return new Proxy(fields, {get: (target, key: string) => key in target ? target[key] : vi.fn()});
}
vi.mock('@components/chat/recording/videoRecordingPanel', () => ({
  createVideoRecordingPanel: () => fakePanel({
    element: document.createElement('div'),
    previewVideo: document.createElement('video')
  })
}));
vi.mock('@components/chat/voiceRecording/voiceRecordingPanel', () => ({
  default: class {
    constructor() {
      return fakePanel({element: document.createElement('div')});
    }
  }
}));
vi.mock('@components/appMediaPlaybackController', () => ({default: {setSingleMedia: () => () => {}}}));
vi.mock('@components/appNavigationController', () => ({default: {pushItem: vi.fn(), removeItem: vi.fn()}}));
vi.mock('@components/popups/peer', () => ({default: vi.fn()}));
vi.mock('@components/toast', () => ({toast: vi.fn(), toastNew: vi.fn()}));
vi.mock('@helpers/dom/createContextMenu', () => ({default: vi.fn()}));
vi.mock('@helpers/contextMenuController', () => ({default: {}}));
vi.mock('@lib/opusDecodeController', () => ({
  default: {
    decode: () => new Promise((resolve) => decodes.push({resolve: resolve as any})),
    setKeepAlive: vi.fn()
  }
}));
vi.mock('@components/wrappers/peerTitle', () => ({default: vi.fn()}));
vi.mock('@components/chat/paidMessagesInterceptor', () => ({PAYMENT_REJECTED: {}}));
vi.mock('@helpers/createPoster', () => ({createPosterFromMedia: vi.fn()}));
vi.mock('@helpers/voiceWaveformAnalyser', () => ({default: class {}}));
vi.mock('@helpers/voiceRecorder/liveWaveformAnalyser', () => ({default: class {}}));
vi.mock('@stores/appSettings', () => ({appSettings: {callDevices: {}}}));

function createInput() {
  const newMessageWrapper = document.createElement('div');
  const btnSendContainer = document.createElement('div');
  newMessageWrapper.append(btnSendContainer);
  return {
    chat: {
      type: 0,
      peerId: {isAnyChat: () => false},
      canSend: async() => true,
      getMessageSendingParams: () => ({}),
      bubbles: {}
    },
    isEphemeralComposerMode: () => true,
    showSlowModeTooltipIfNeeded: async() => false,
    chatInput: document.createElement('div'),
    newMessageWrapper,
    btnSendContainer,
    btnCancelRecord: document.createElement('div'),
    btnSend: document.createElement('div'),
    listenerSetter: new ListenerSetter(),
    inputState: {set: vi.fn()},
    setMessageInputExpanded: vi.fn(),
    setShrinking: vi.fn(),
    onRecordingChange: vi.fn(),
    announceActivity: vi.fn(),
    updateSendBtn: vi.fn()
  } as any;
}

describe('ChatRecording voice preview playback', () => {
  const audios: any[] = [];
  const revoked: string[] = [];
  let urlCounter = 0;
  let playBehavior: Array<() => Promise<void>> = [];
  let origCreateObjectURL: typeof URL.createObjectURL;
  let origRevokeObjectURL: typeof URL.revokeObjectURL;
  let origAudio: typeof globalThis.Audio;

  beforeEach(() => {
    decodes.length = 0;
    audios.length = 0;
    revoked.length = 0;
    urlCounter = 0;
    playBehavior = [];
    origCreateObjectURL = URL.createObjectURL;
    origRevokeObjectURL = URL.revokeObjectURL;
    origAudio = globalThis.Audio;
    URL.createObjectURL = vi.fn(() => 'blob:' + ++urlCounter);
    URL.revokeObjectURL = vi.fn((url: string) => revoked.push(url));
    (globalThis as any).Audio = class {
      listeners: Record<string, Function> = {};
      constructor(public src: string) {
        audios.push(this);
      }
      addEventListener() {}
      removeEventListener() {}
      pause() {}
      play() {
        return playBehavior.shift()?.() ?? Promise.resolve();
      }
    };
  });

  afterEach(() => {
    URL.createObjectURL = origCreateObjectURL;
    URL.revokeObjectURL = origRevokeObjectURL;
    globalThis.Audio = origAudio;
  });

  async function setup() {
    const ChatRecording = (await import('@components/chat/recording/chatRecording')).default;
    const recording: any = new ChatRecording(createInput());
    recording.recordPaused = true;
    return recording;
  }

  it('does not play a preview whose recording was cancelled while it decoded', async() => {
    const recording = await setup();
    const started = recording.startPlaybackFromSnapshot();
    recording.stopPlayback();
    decodes[0].resolve({blob: new Blob()});
    await started;

    expect(audios.length).toBe(0);
    expect(recording.playbackObjectUrl).toBeUndefined();
    expect(revoked).toContain('blob:1');
  });

  it('plays only the newest preview when decodes finish in the order they were asked', async() => {
    const recording = await setup();
    const first = recording.startPlaybackFromSnapshot();
    const second = recording.startPlaybackFromSnapshot();
    decodes[0].resolve({blob: new Blob()});
    await first;
    expect(audios.length).toBe(0);

    decodes[1].resolve({blob: new Blob()});
    await second;

    expect(audios.length).toBe(1);
    expect(recording.playbackAudio).toBe(audios[0]);
    expect(recording.playbackObjectUrl).toBe(audios[0].src);
    expect(revoked).toEqual(['blob:1']);
    expect(audios[0].src).toBe('blob:2');
  });

  it('keeps a preview playing when the one it replaced rejects its play()', async() => {
    const recording = await setup();
    let rejectOld!: (reason: unknown) => void;
    playBehavior.push(() => new Promise((_, reject) => rejectOld = reject));
    const first = recording.startPlaybackFromSnapshot();
    decodes[0].resolve({blob: new Blob()});
    await first;
    recording.startPlaybackFromSnapshot();
    expect(recording.playbackAudio).toBeUndefined();
    decodes[1].resolve({blob: new Blob()});
    await vi.waitFor(() => expect(audios.length).toBe(2));
    rejectOld(new DOMException('aborted', 'AbortError'));
    await Promise.resolve();
    expect(recording.playbackAudio).toBe(audios[1]);
  });
});

test('a voice recording whose encoder breaks is discarded, and says why', async() => {
  const ChatRecording = (await import('@components/chat/recording/chatRecording')).default;
  const {toast} = await import('@components/toast');
  const input = createInput();
  const recording: any = new ChatRecording(input);
  const {recorder} = recording;
  recorder.stop = vi.fn(() => {
    recorder.ondataavailable(new Uint8Array([1]));
    recorder.onstop();
  });
  recording.setRecording(true);
  input.chatInput.classList.add('is-locked');

  recorder.onerror(new DOMException('Encoding error', 'EncodingError'));

  expect(toast).toHaveBeenCalledWith('Encoding error');
  expect(recorder.stop).toHaveBeenCalledOnce();
  expect(recording.recordCanceled).toBe(true);
  expect(recording.active).toBe(false);
  expect(input.chatInput.classList.contains('is-locked')).toBe(false);
});

test('leaving the chat asks about what is recorded, and goes on only once it is discarded', async() => {
  const ChatRecording = (await import('@components/chat/recording/chatRecording')).default;
  const showPeerPopup = vi.mocked((await import('@components/popups/peer')).default);
  showPeerPopup.mockClear();
  const recording: any = new ChatRecording(createInput());
  recording.recorder.stop = vi.fn();
  const leave = vi.fn();
  expect(recording.preventsClose(leave)).toBe(false);

  recording.setRecording(true);
  const hide = vi.fn();
  showPeerPopup.mockReturnValue({show: vi.fn(), hide});
  expect(recording.preventsClose(vi.fn())).toBe(true);
  expect(recording.preventsClose(leave)).toBe(true);
  expect(hide, 'the question asked before').toHaveBeenCalledOnce();
  expect(leave).not.toHaveBeenCalled();
  expect(recording.recorder.stop).not.toHaveBeenCalled();

  showPeerPopup.mock.lastCall![1]!.buttons![0].callback!({} as MouseEvent);
  expect(recording.recordCanceled).toBe(true);
  expect(recording.recorder.stop).toHaveBeenCalledOnce();
  expect(leave).toHaveBeenCalledOnce();
  expect(recording.preventsClose(leave), 'stopping already').toBe(false);
  showPeerPopup.mockReset();
});

test.each([
  ['voice', 'DiscardVoiceMessageTitle', 'DiscardVoiceMessageDescription'],
  ['video', 'DiscardVideoMessageTitle', 'DiscardVideoMessageDescription']
])('the question about a %s message being recorded names what is lost', async(recordingType, titleLangKey, descriptionLangKey) => {
  const ChatRecording = (await import('@components/chat/recording/chatRecording')).default;
  const showPeerPopup = vi.mocked((await import('@components/popups/peer')).default);
  showPeerPopup.mockClear();
  const recording: any = new ChatRecording(createInput());
  recording.recordingType = recordingType;
  recording.active = true;
  recording.preventsClose(vi.fn());
  expect(showPeerPopup.mock.lastCall![1]).toMatchObject({titleLangKey, descriptionLangKey});
});

test('a recording that does not start says so in words, and lets the composer go', async() => {
  const ChatRecording: any = (await import('@components/chat/recording/chatRecording')).default;
  const {toast, toastNew} = await import('@components/toast');
  vi.mocked(toast).mockClear();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const input = createInput();
  const recording = new ChatRecording(input);
  input.chatInput.classList.add('is-locked');

  ChatRecording.onRecordingStartFailed(recording, new Error('AudioContext is suspended'));
  expect(toastNew).toHaveBeenCalledWith({langPackKey: 'Rtmp.RecordPopup.Failed'});
  expect(toast).not.toHaveBeenCalled();
  expect(input.chatInput.classList.contains('is-locked')).toBe(false);

  ChatRecording.onRecordingStartFailed(recording, new DOMException('Requested device not found', 'NotFoundError'));
  expect(toast).toHaveBeenCalledWith('Requested device not found');
});

describe('ChatRecording round video', () => {
  beforeEach(() => {
    videoRecorders.length = 0;
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('a new recording keeps its camera when the previous one\'s delayed release comes due', async() => {
    const ChatRecording = (await import('@components/chat/recording/chatRecording')).default;
    const recording: any = new ChatRecording(createInput());
    const recorder = videoRecorders[0];
    expect(recorder).toBeTruthy();

    let cameraReady!: () => void;
    recorder.start.mockImplementation(() => new Promise<void>((resolve) => cameraReady = resolve));

    recorder.onstop();
    const started = recording.startVideoRecording();
    await vi.advanceTimersByTimeAsync(0);
    expect(recorder.start).toHaveBeenCalled();
    recorder.releaseStream.mockClear();

    await vi.advanceTimersByTimeAsync(1000);
    expect(recorder.releaseStream).not.toHaveBeenCalled();

    cameraReady();
    await started;
  });

  it('keeps the previous camera\'s release when the recorder is still taken and the new start cannot begin', async() => {
    const ChatRecording = (await import('@components/chat/recording/chatRecording')).default;
    const recording: any = new ChatRecording(createInput());
    const recorder = videoRecorders[0];

    recorder.state = 'recording';
    recorder.onstop();
    await recording.startVideoRecording();
    recorder.releaseStream.mockClear();

    await vi.advanceTimersByTimeAsync(1000);
    expect(recorder.releaseStream).toHaveBeenCalled();
  });

  test('a chat that goes in the middle of a round video hands the player back', async() => {
    const ChatRecording = (await import('@components/chat/recording/chatRecording')).default;
    const releaseMediaPlayback = vi.fn();
    const recording = Object.assign(Object.create(ChatRecording.prototype), {
      active: true,
      recordingType: 'video',
      releaseMediaPlayback,
      onCancelRecordClick: vi.fn(),
      videoRecorder: {releaseStream: vi.fn()}
    });

    recording.destroy();

    expect(releaseMediaPlayback).toHaveBeenCalledOnce();
  });
});
