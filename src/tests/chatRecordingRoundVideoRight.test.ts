// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import ChatRecording from '@components/chat/recording/chatRecording';
import ChatInput from '@components/chat/input';
import {getMiddleware} from '@helpers/middleware';

vi.mock('@lib/appImManager', () => ({AppImManager: class {}, APP_TABS: {}, default: {}}));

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

describe('a round video recorded in a hidden tab, where no frame comes', () => {
  function record() {
    vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout', 'Date']});
    vi.stubGlobal('requestAnimationFrame', () => 0);
    onTestFinished(() => {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    });
    const recording = Object.assign(Object.create(ChatRecording.prototype), {
      active: true,
      recordingType: 'video',
      recordPaused: false,
      recordAccumulatedMs: 0,
      recordStartTime: Date.now(),
      videoLimitReached: false,
      onVideoPauseToggleClick: vi.fn(() => {
        recording.recordAccumulatedMs += Date.now() - recording.recordStartTime;
        recording.recordPaused = true;
      })
    });
    recording.startVideoRecordingTimerLoop();
    return recording;
  }

  test('stops at a minute', async() => {
    const recording = record();
    await vi.advanceTimersByTimeAsync(59_000);
    expect(recording.onVideoPauseToggleClick).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1_100);
    expect(recording.onVideoPauseToggleClick).toHaveBeenCalledOnce();
  });

  test('stops at a minute of what was recorded, a pause not counted', async() => {
    const recording = record();
    await vi.advanceTimersByTimeAsync(20_000);
    recording.onVideoPauseToggleClick();
    await vi.advanceTimersByTimeAsync(30_000);
    recording.recordPaused = false;
    recording.recordStartTime = Date.now();
    recording.startVideoRecordingTimerLoop();
    recording.onVideoPauseToggleClick.mockClear();

    await vi.advanceTimersByTimeAsync(39_000);
    expect(recording.onVideoPauseToggleClick).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1_100);
    expect(recording.onVideoPauseToggleClick).toHaveBeenCalledOnce();
  });
});

describe('a round video sent after its waits', () => {
  function recorded(options: {starsAmount?: number} = {}) {
    const chatMiddleware = getMiddleware();
    let resolveThumb: (thumb: undefined) => void;
    let resolveConfirmed: (confirmed: boolean) => void;
    const input = {
      chat: {
        type: 'chat',
        peerId: 5,
        starsAmount: options.starsAmount,
        middlewareHelper: chatMiddleware,
        getMessageSendingParams: () => ({peerId: 5})
      },
      helperType: undefined as string | undefined,
      replyToMsgId: undefined as number | undefined,
      isInputEmpty: () => true,
      getDictationTurn: (): number | undefined => undefined,
      isDictationNewerThan: () => false,
      isSendingConfirmed: () => new Promise<boolean>((resolve) => resolveConfirmed = resolve),
      paidMessageInterceptor: {prepareStarsForPayment: vi.fn(async() => ({}))},
      managers: {appMessagesManager: {sendFile: vi.fn()}},
      expectOwnDraftClears: vi.fn(),
      onMessageSent: vi.fn()
    };
    const recording = Object.assign(Object.create(ChatRecording.prototype), {
      destroyed: false,
      recordCanceled: false,
      input,
      removeOutsideGuard: () => {},
      getRecordingElapsedMs: () => 3000,
      captureVideoPoster: () => new Promise((resolve) => resolveThumb = resolve)
    });
    const sending = (recording as any).sendRoundVideo(new Blob(['video']));
    return {
      input,
      chatMiddleware,
      sending,
      confirm: () => resolveConfirmed(true),
      thumb: () => resolveThumb(undefined)
    };
  }

  test('its chat still shown: the draft it went with is cleared, the field let go without its draft refilled', async() => {
    const {input, sending, confirm, thumb} = recorded();
    confirm();
    thumb();
    await sending;
    expect(input.managers.appMessagesManager.sendFile).toHaveBeenCalledWith(expect.objectContaining({clearDraft: true}));
    expect(input.expectOwnDraftClears).toHaveBeenCalledWith(1);
    expect(input.onMessageSent).toHaveBeenCalledWith(true, true, false, undefined, false);
  });

  test('another chat shown meanwhile: it goes where it was recorded, the composer\'s draft and reply untouched', async() => {
    const {input, chatMiddleware, sending, confirm, thumb} = recorded();
    confirm();
    await new Promise((resolve) => setTimeout(resolve, 0));
    chatMiddleware.clean();
    thumb();
    await sending;
    expect(input.managers.appMessagesManager.sendFile).toHaveBeenCalledWith(expect.objectContaining({clearDraft: false, peerId: 5}));
    expect(input.expectOwnDraftClears).not.toHaveBeenCalled();
    expect(input.onMessageSent).not.toHaveBeenCalled();
  });

  test('a paid chat left before it was paid for: nothing is paid through the composer showing another, nothing sent', async() => {
    const {input, chatMiddleware, sending, confirm, thumb} = recorded({starsAmount: 10});
    chatMiddleware.clean();
    confirm();
    thumb();
    await sending;
    expect(input.paidMessageInterceptor.prepareStarsForPayment).not.toHaveBeenCalled();
    expect(input.managers.appMessagesManager.sendFile).not.toHaveBeenCalled();
  });
});

test('a send that let go of the field without its draft: the field is cleared, not refilled', () => {
  const host = Object.assign(Object.create(ChatInput.prototype), {
    chat: {type: 'chat'},
    resetSendingFlags: () => {},
    getValueAndEntities: (): {totalEntities: unknown[]} => ({totalEntities: []}),
    pushRecentEmoji: () => {},
    forgetWebPage: () => {},
    clearInput: vi.fn(),
    clearHelper: () => {},
    setMessageInputExpanded: () => {},
    updateSendBtn: () => {}
  });
  host.onMessageSent(true, true, true, undefined, false);
  expect(host.clearInput).toHaveBeenCalledWith(false);
  host.onMessageSent(true, true, true);
  expect(host.clearInput).toHaveBeenLastCalledWith(true);
});
