import {describe, it, expect, vi, beforeEach, afterEach} from 'vitest';
import ListenerSetter from '@helpers/listenerSetter';

const videoRecorders: any[] = [];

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
  default: class {}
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
vi.mock('@lib/opusDecodeController', () => ({default: {}}));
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

    // the camera is still being acquired when the previous release comes due
    let cameraReady: () => void;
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

    // * its encoder failed with the camera on: the wrapper still says it records, and start() returns at once
    recorder.state = 'recording';
    recorder.onstop();
    await recording.startVideoRecording();
    recorder.releaseStream.mockClear();

    await vi.advanceTimersByTimeAsync(1000);
    expect(recorder.releaseStream).toHaveBeenCalled();
  });
});
