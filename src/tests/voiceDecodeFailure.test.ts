// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import ListenerSetter from '@helpers/listenerSetter';
import {SEND_PAID_WITH_STARS_DELAY} from '@appManagers/constants';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';

const mocks = vi.hoisted(() => ({
  decode: vi.fn(),
  setKeepAlive: vi.fn(),
  recorder: undefined as {ondataavailable?: (bytes: Uint8Array) => Promise<void>, onstop?: () => void} | undefined,
  video: false,
  videoRecorder: undefined as {ondataavailable?: (blob: Blob) => Promise<void>} | undefined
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
  isNativeVideoRecorderSupported: () => mocks.video,
  default: class {
    constructor() {
      mocks.videoRecorder = this;
    }
  }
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
const DICTATION_TURN = 7;

function setup(prepareStarsForPayment = async(): Promise<any> => undefined, starsAmount = 0) {
  const sendFile = vi.fn();
  const onMessageSent = vi.fn();
  const expectOwnDraftClears = vi.fn();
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
    getDictationTurn: () => DICTATION_TURN,
    isDictationNewerThan: (turn: number) => turn !== undefined && turn !== DICTATION_TURN,
    helperType: undefined as string | undefined,
    replyToMsgId: undefined as number | undefined,
    isSendingConfirmed: async() => true,
    paidMessageInterceptor: {prepareStarsForPayment: vi.fn(prepareStarsForPayment)},
    managers: {appMessagesManager: {sendFile}},
    onMessageSent,
    expectOwnDraftClears,
    keepsChatDraft: false
  };
  const recording = Object.create(ChatRecording.prototype);
  Object.assign(recording, {input, recordAccumulatedMs: 3000, recordPaused: true});
  recording.constructRecorder();
  const recorded = () => mocks.recorder!.ondataavailable!(new Uint8Array([1, 2, 3]));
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
  return {recording, recorded, sendRecording, sendFile, onMessageSent, expectOwnDraftClears, input, leave, begin};
}

const HOUR = 3600e3;

describe('a recorded voice message', () => {
  test('is sent as recorded when it cannot be decoded for its preview', async() => {
    const {sendRecording, onMessageSent} = setup();
    mocks.decode.mockRejectedValue('timeout');

    const options = await sendRecording();
    expect(options).toMatchObject({isVoiceMessage: true, duration: 3});
    expect(options.file.type).toBe('audio/ogg');
    expect(onMessageSent).toHaveBeenCalledWith(true, true, false, DICTATION_TURN, false);
    expect(options.clearDraft).toBe(true);
    expect(mocks.setKeepAlive).toHaveBeenLastCalledWith(false);
  });

  test('is as long as its sound, not as the hour the device slept through it', async() => {
    const {recording, sendRecording} = setup();
    mocks.decode.mockRejectedValue('timeout');
    Object.assign(recording, {recordAccumulatedMs: 0, recordPaused: false, recordStartTime: Date.now() - HOUR});
    Object.assign(mocks.recorder!, {recordedMs: 20e3});

    expect((await sendRecording()).duration).toBe(20);
  });

  test('is sent with its WAV for the preview when it is decoded', async() => {
    const {sendRecording} = setup();
    const wav = new Blob(['wav'], {type: 'audio/wav'});
    mocks.decode.mockResolvedValue({blob: wav});

    expect((await sendRecording()).objectURLBlob).toBe(wav);
  });

  test('paid for with an Undo is in the queue Undo cancels before the Undo is over, though the decoder took 10 s to fail', async() => {
    vi.useFakeTimers();
    let undoEndsAt!: number;
    const {recorded, sendFile} = setup(async() => {
      undoEndsAt = Date.now() + SEND_PAID_WITH_STARS_DELAY;
      return {starsAmount: 100, canUndo: true};
    });
    let queuedAt!: number;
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
    let fail!: (reason: string) => void;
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
    let fail!: (reason: string) => void;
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
    let fail!: (reason: string) => void;
    mocks.decode.mockReturnValue(new Promise((resolve, reject) => fail = reject));

    const sending = recorded();
    begin[what]();
    fail('timeout');
    await sending;

    expect(sendFile).toHaveBeenCalledOnce();
    expect(sendFile.mock.calls[0][0].clearDraft).toBe(false);
    expect(onMessageSent).toHaveBeenCalledWith(false, false, false, DICTATION_TURN, false);
  });

  test('the draft clear it asks for is its own: it comes back after the field moved on (a dictation begun since)', async() => {
    const {sendRecording, expectOwnDraftClears} = setup();
    mocks.decode.mockRejectedValue('timeout');

    expect((await sendRecording()).clearDraft).toBe(true);
    expect(expectOwnDraftClears).toHaveBeenCalledExactlyOnceWith(1);
  });

  test('a draft from another device that filled the field as it was recorded goes from the field with the server\'s', async() => {
    const {sendRecording, onMessageSent, expectOwnDraftClears, begin} = setup();
    begin.draft();
    mocks.decode.mockRejectedValue('timeout');

    expect((await sendRecording()).clearDraft).toBe(true);
    expect(expectOwnDraftClears).toHaveBeenCalledExactlyOnceWith(1);
    expect(onMessageSent).toHaveBeenCalledWith(true, true, false, DICTATION_TURN, false);
  });

  test('a dictation begun while it was decoded: no clear asked for, none expected', async() => {
    const {recorded, sendFile, expectOwnDraftClears, input} = setup();
    let fail!: (reason: string) => void;
    mocks.decode.mockReturnValue(new Promise((resolve, reject) => fail = reject));

    const sending = recorded();
    input.isDictationNewerThan = () => true;
    fail('timeout');
    await sending;

    expect(sendFile.mock.calls[0][0].clearDraft).toBe(false);
    expect(expectOwnDraftClears).not.toHaveBeenCalled();
  });

  test('sent after another chat was opened: what that chat\'s composer expects is untouched', async() => {
    const {recorded, sendFile, expectOwnDraftClears, leave} = setup();
    let fail!: (reason: string) => void;
    mocks.decode.mockReturnValue(new Promise((resolve, reject) => fail = reject));

    const sending = recorded();
    leave.openAnotherChat();
    fail('timeout');
    await sending;

    expect(sendFile).toHaveBeenCalledOnce();
    expect(expectOwnDraftClears).not.toHaveBeenCalled();
  });
});

describe('a recorded round video', () => {
  afterEach(() => {
    mocks.video = false;
  });

  test.each(['voice', 'round'])('and a voice message sent in reply to a story leave the chat\'s draft be, the reply\'s field emptied: %s', async(what) => {
    mocks.video = true;
    mocks.decode.mockRejectedValue('timeout');
    const {recorded, sendFile, input} = setup();
    input.keepsChatDraft = true;

    if(what === 'voice') await recorded();
    else await mocks.videoRecorder!.ondataavailable!(new Blob(['round'], {type: 'video/mp4'}));

    expect(sendFile).toHaveBeenCalledOnce();
    expect(sendFile.mock.calls[0][0].clearDraft).toBe(false);
    expect(input.onMessageSent).toHaveBeenCalledWith(true, true, false, DICTATION_TURN, false);
  });

  test('is no longer than the minute it may last, though the device slept through it for an hour', async() => {
    mocks.video = true;
    const {recording, sendFile} = setup();
    Object.assign(recording, {recordingType: 'video', recordAccumulatedMs: 0, recordPaused: false, recordStartTime: Date.now() - HOUR});

    await mocks.videoRecorder!.ondataavailable!(new Blob(['round'], {type: 'video/mp4'}));

    expect(sendFile.mock.calls[0][0].duration).toBe(60);
  });

  test.each([
    ['its own', false, 1],
    ['a dictation\'s begun since', true, 0]
  ] as const)('clears the draft as %s: the composer expects that clear accordingly', async(_, newerDictation, expected) => {
    mocks.video = true;
    const {sendFile, expectOwnDraftClears, input} = setup();
    input.isDictationNewerThan = () => newerDictation;

    await mocks.videoRecorder!.ondataavailable!(new Blob(['round'], {type: 'video/mp4'}));

    expect(sendFile).toHaveBeenCalledOnce();
    expect(sendFile.mock.calls[0][0]).toMatchObject({isRoundMessage: true, clearDraft: !newerDictation});
    expect(expectOwnDraftClears).toHaveBeenCalledTimes(expected);
    if(expected) expect(expectOwnDraftClears).toHaveBeenCalledWith(1);
    expect(input.onMessageSent).toHaveBeenCalledWith(!newerDictation, !newerDictation, false, DICTATION_TURN, false);
  });
});
