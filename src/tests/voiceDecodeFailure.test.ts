import '@helpers/peerIdPolyfill';
import ListenerSetter from '@helpers/listenerSetter';
import {SEND_PAID_WITH_STARS_DELAY} from '@appManagers/constants';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';

const mocks = vi.hoisted(() => ({
  decode: vi.fn(),
  setKeepAlive: vi.fn(),
  recorder: undefined as {ondataavailable?: (bytes: Uint8Array) => Promise<void>, onstop?: () => void}
}));

vi.mock('@lib/opusDecodeController', () => ({
  default: {decode: mocks.decode, setKeepAlive: mocks.setKeepAlive, isPlaySupported: () => true}
}));
vi.mock('@helpers/voiceRecorder/nativeVoiceRecorder', () => ({
  isNativeVoiceRecorderSupported: () => true,
  default: class {
    constructor() {
      mocks.recorder = this;
    }
  }
}));
vi.mock('@helpers/videoRecorder/nativeVideoRecorder', () => ({
  isNativeVideoRecorderSupported: () => false,
  default: class {}
}));
vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));

let ChatRecording: typeof import('@components/chat/recording/chatRecording').default;
let PaidMessagesInterceptor: typeof import('@components/chat/paidMessagesInterceptor').default;
beforeAll(async() => {
  stubBrowserGlobals();
  ChatRecording = (await import('@components/chat/recording/chatRecording')).default;
  PaidMessagesInterceptor = (await import('@components/chat/paidMessagesInterceptor')).default;
}, 120e3);

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const PEER_ID = (1 as UserId).toPeerId(false);

function setup(prepareStarsForPayment = async(): Promise<any> => undefined, starsAmount = 0) {
  const sendFile = vi.fn();
  const onMessageSent = vi.fn();
  let chatShown = true, bubblesShown = true;
  const input = {
    btnCancelRecord: document.createElement('button'),
    chatInput: document.createElement('div'),
    listenerSetter: new ListenerSetter(),
    chat: {
      getMessageSendingParams: () => ({peerId: PEER_ID}),
      middlewareHelper: {get: () => () => chatShown},
      starsAmount
    },
    getMiddleware: () => () => bubblesShown,
    isInputEmpty: () => true,
    helperType: undefined as string,
    replyToMsgId: undefined as number,
    isSendingConfirmed: async() => true,
    paidMessageInterceptor: {prepareStarsForPayment: vi.fn(prepareStarsForPayment)},
    managers: {appMessagesManager: {sendFile}},
    onMessageSent
  };
  const recording = Object.create(ChatRecording.prototype);
  Object.assign(recording, {input, recordAccumulatedMs: 3000, recordPaused: true});
  recording.constructRecorder();
  const recorded = () => mocks.recorder.ondataavailable(new Uint8Array([1, 2, 3]));
  const sendRecording = async() => {
    await recorded();
    await vi.waitFor(() => expect(sendFile).toHaveBeenCalledOnce());
    return sendFile.mock.calls[0][0];
  };
  const leave = {
    openAnotherChat: () => chatShown = false,
    switchAccount: () => chatShown = bubblesShown = false
  };
  const begin = {
    draft: () => input.isInputEmpty = () => false,
    reply: () => Object.assign(input, {helperType: 'reply', replyToMsgId: 5})
  };
  return {recorded, sendRecording, sendFile, onMessageSent, input, leave, begin};
}

describe('a recorded voice message', () => {
  test('is sent as recorded when it cannot be decoded for its preview', async() => {
    const {sendRecording, onMessageSent} = setup();
    mocks.decode.mockRejectedValue('timeout');

    const options = await sendRecording();
    expect(options).toMatchObject({isVoiceMessage: true, duration: 3});
    expect(options.file.type).toBe('audio/ogg');
    expect(onMessageSent).toHaveBeenCalledWith(false, true, false);
    expect(options.clearDraft).toBe(true);
    expect(mocks.setKeepAlive).toHaveBeenLastCalledWith(false);
  });

  test('is sent with its WAV for the preview when it is decoded', async() => {
    const {sendRecording} = setup();
    const wav = new Blob(['wav'], {type: 'audio/wav'});
    mocks.decode.mockResolvedValue({blob: wav});

    expect((await sendRecording()).objectURLBlob).toBe(wav);
  });

  test('paid for with an Undo is in the queue Undo cancels before the Undo is over, though the decoder took 10 s to fail', async() => {
    vi.useFakeTimers();
    let undoEndsAt: number;
    const {recorded, sendFile} = setup(async() => {
      undoEndsAt = Date.now() + SEND_PAID_WITH_STARS_DELAY;
      return {starsAmount: 100, canUndo: true};
    });
    let queuedAt: number;
    sendFile.mockImplementation(() => queuedAt = Date.now());
    mocks.decode.mockImplementation(() => new Promise((resolve, reject) => setTimeout(() => reject('timeout'), 10e3)));

    const sending = recorded();
    await vi.advanceTimersByTimeAsync(10e3);
    await sending;

    expect(sendFile).toHaveBeenCalledOnce();
    expect(sendFile.mock.calls[0][0].confirmedPaymentResult).toMatchObject({canUndo: true});
    expect(queuedAt).toBeLessThan(undoEndsAt);
  });

  test.each([
    ['another chat was opened', 'openAnotherChat'],
    ['the account was switched', 'switchAccount']
  ] as const)('to a chat that charges for messages is neither paid for nor sent when %s while it was decoded', async(_, how) => {
    const {recorded, sendFile, onMessageSent, input, leave} = setup(undefined, 10);
    const byPeersPrice = vi.spyOn(PaidMessagesInterceptor, 'prepareStarsForPayment');
    let fail: (reason: string) => void;
    mocks.decode.mockReturnValue(new Promise((resolve, reject) => fail = reject));

    const sending = recorded();
    leave[how]();
    fail('timeout');
    await sending;

    expect(input.paidMessageInterceptor.prepareStarsForPayment).not.toHaveBeenCalled();
    expect(byPeersPrice).not.toHaveBeenCalled();
    expect(sendFile).not.toHaveBeenCalled();
    expect(onMessageSent).not.toHaveBeenCalled();
  });

  test.each([
    ['another chat was opened', 'openAnotherChat'],
    ['the account was switched', 'switchAccount']
  ] as const)('to a chat that does not charge goes to that chat all the same when %s while it was decoded', async(_, how) => {
    const {recorded, sendFile, onMessageSent, input, leave} = setup();
    let fail: (reason: string) => void;
    mocks.decode.mockReturnValue(new Promise((resolve, reject) => fail = reject));

    const sending = recorded();
    leave[how]();
    fail('timeout');
    await sending;

    expect(sendFile).toHaveBeenCalledOnce();
    expect(sendFile.mock.calls[0][0]).toMatchObject({peerId: PEER_ID, isVoiceMessage: true});
    expect(input.paidMessageInterceptor.prepareStarsForPayment).not.toHaveBeenCalled();
    expect(onMessageSent).not.toHaveBeenCalled();
  });

  test.each([
    ['a draft typed', 'draft'],
    ['a reply picked', 'reply']
  ] as const)('leaves %s while it was decoded to the next message', async(_, what) => {
    const {recorded, sendFile, onMessageSent, begin} = setup();
    let fail: (reason: string) => void;
    mocks.decode.mockReturnValue(new Promise((resolve, reject) => fail = reject));

    const sending = recorded();
    begin[what]();
    fail('timeout');
    await sending;

    expect(sendFile).toHaveBeenCalledOnce();
    expect(sendFile.mock.calls[0][0].clearDraft).toBe(false);
    expect(onMessageSent).toHaveBeenCalledWith(false, false, false);
  });
});
