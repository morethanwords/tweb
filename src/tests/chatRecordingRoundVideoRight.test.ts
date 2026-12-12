import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import ChatRecording from '@components/chat/recording/chatRecording';

const mocks = vi.hoisted(() => ({toast: vi.fn()}));
vi.mock('@components/toast', () => ({toast: mocks.toast, toastNew: mocks.toast}));

async function start(rights: Partial<Record<string, boolean>>) {
  const canSend = vi.fn(async(action: string) => rights[action] ?? true);
  const showSlowModeTooltipIfNeeded = vi.fn(async() => true);
  const host = {
    videoRecorder: {},
    isRecordingTargetGone: () => false,
    input: {
      chat: {peerId: (-5) as PeerId, canSend},
      isEphemeralComposerMode: () => false,
      showSlowModeTooltipIfNeeded
    }
  };
  await (ChatRecording.prototype as any).startVideoRecording.call(host);
  return {canSend, showSlowModeTooltipIfNeeded};
}

beforeEach(() => mocks.toast.mockReset());

test('the video message is gated by the right to send them, not the right to send voice messages', async() => {
  const {canSend, showSlowModeTooltipIfNeeded} = await start({send_voices: false, send_roundvideos: true});
  expect(canSend).toHaveBeenCalledWith('send_roundvideos');
  expect(canSend).not.toHaveBeenCalledWith('send_voices');
  expect(showSlowModeTooltipIfNeeded).toHaveBeenCalled();
});

test('a group that forbids video messages says so', async() => {
  const {showSlowModeTooltipIfNeeded} = await start({send_voices: true, send_roundvideos: false});
  expect(mocks.toast).toHaveBeenCalledWith({langPackKey: 'GlobalAttachRoundRestricted'});
  expect(showSlowModeTooltipIfNeeded).not.toHaveBeenCalled();
});

test('a round video let go because its chat went while the camera was asked for frees the next press at once', async() => {
  vi.useFakeTimers();
  try {
    let gone = false;
    // * as the native video recorder: its end (onstop) comes after stop(), unless the stream's release detached it
    const videoRecorder = {
      state: 'inactive',
      detached: false,
      onstop: vi.fn(),
      setDeviceIds: vi.fn(),
      start: vi.fn(async() => {
        videoRecorder.state = 'recording';
        gone = true;
      }),
      stop: vi.fn(() => {
        videoRecorder.state = 'inactive';
        setTimeout(() => !videoRecorder.detached && videoRecorder.onstop());
      }),
      releaseStream: vi.fn(() => videoRecorder.detached = true)
    };
    const chatInput = document.createElement('div');
    const host: any = {
      videoRecorder,
      isRecordingTargetGone: () => gone,
      input: {
        chat: {peerId: (-5) as PeerId, canSend: async() => true},
        chatInput,
        isEphemeralComposerMode: () => false,
        showSlowModeTooltipIfNeeded: async() => false
      }
    };
    host.stopStaleRecorder = (ChatRecording.prototype as any).stopStaleRecorder.bind(host);
    let settled = false;
    (ChatRecording.prototype as any).startVideoRecording.call(host).then(() => settled = true);
    await vi.advanceTimersByTimeAsync(100);
    expect(settled).toBe(true);
    expect(host.recordCanceled).toBe(true);
    expect(videoRecorder.state).toBe('inactive');
    expect(videoRecorder.releaseStream).toHaveBeenCalled();
    expect(chatInput.classList.contains('is-locked')).toBe(false);
  } finally {
    vi.useRealTimers();
  }
});
