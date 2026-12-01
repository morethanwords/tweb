import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import ChatRecording from '@components/chat/recording/chatRecording';

const mocks = vi.hoisted(() => ({toast: vi.fn()}));
vi.mock('@components/toast', () => ({toast: mocks.toast, toastNew: mocks.toast}));

// A video message (round video) is its own right of a group's members, apart from voice messages.
async function start(rights: Partial<Record<string, boolean>>) {
  const canSend = vi.fn(async(action: string) => rights[action] ?? true);
  const showSlowModeTooltipIfNeeded = vi.fn(async() => true);
  const host = {
    videoRecorder: {},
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
