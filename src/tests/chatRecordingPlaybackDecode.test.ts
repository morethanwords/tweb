import {describe, it, expect, vi, beforeEach, afterEach} from 'vitest';
import ListenerSetter from '@helpers/listenerSetter';

const videoRecorders: any[] = [];

vi.mock('@helpers/videoRecorder/nativeVideoRecorder', () => ({
  isNativeVideoRecorderSupported: () => true,
  default: class {
    stream = {getAudioTracks: (): any[] => []};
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
// every method of a panel is a no-op, its fields are what the recording code reads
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
const decodes: Array<{resolve: (value: {blob: Blob}) => void}> = [];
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
    updateSendBtn: vi.fn()
  } as any;
}


describe('ChatRecording voice preview playback', () => {
  const audios: any[] = [];
  const revoked: string[] = [];
  let urlCounter = 0;
  // what the next play() calls do, one entry each
  let playBehavior: Array<() => Promise<void>> = [];

  beforeEach(() => {
    decodes.length = 0;
    audios.length = 0;
    revoked.length = 0;
    urlCounter = 0;
    playBehavior = [];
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
    // the older one's URL is let go, the playing one's is not
    expect(revoked).toEqual(['blob:1']);
    expect(audios[0].src).toBe('blob:2');
  });

  it('keeps a preview playing when the one it replaced rejects its play()', async() => {
    const recording = await setup();
    let rejectOld: (reason: unknown) => void;
    playBehavior.push(() => new Promise((_, reject) => rejectOld = reject));
    const first = recording.startPlaybackFromSnapshot();
    decodes[0].resolve({blob: new Blob()});
    await first;
    recording.startPlaybackFromSnapshot();
    // the old audio is torn down for the new preview, which makes its play() fail
    expect(recording.playbackAudio).toBeUndefined();
    decodes[1].resolve({blob: new Blob()});
    await vi.waitFor(() => expect(audios.length).toBe(2));
    rejectOld(new DOMException('aborted', 'AbortError'));
    await Promise.resolve();
    expect(recording.playbackAudio).toBe(audios[1]);
  });
});
