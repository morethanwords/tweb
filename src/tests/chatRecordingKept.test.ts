// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputIntegrationUi';
import ChatInput from '@components/chat/input';
import {ChatType} from '@components/chat/chatType';
import ChatRecording from '@components/chat/recording/chatRecording';
import {PaymentConfirmation, UserConfirmationResult} from '@components/chat/paidMessagesInterceptor';
import deferred from '@/tests/helpers/deferred';
import pause from '@helpers/schedulers/pause';
import {getMiddleware} from '@helpers/middleware';

function setup(options: {starsAmount?: number, ephemeral?: boolean} = {}) {
  let answer: ReturnType<typeof deferred<PaymentConfirmation>>;
  const confirmPayment = vi.fn(() => (answer = deferred<PaymentConfirmation>()).promise);
  const recorder = {pause: vi.fn(async() => {}), stop: vi.fn()};
  const input = {
    chat: {starsAmount: options.starsAmount, getMessageSendingParams: () => ({}), middlewareHelper: getMiddleware()},
    getDictationTurn: () => 0,
    isInputEmpty: () => true,
    announceActivity: vi.fn(),
    paidMessageInterceptor: {confirmPayment},
    resetSendingFlags: vi.fn()
  };
  const recording = Object.assign(Object.create(ChatRecording.prototype), {
    active: true,
    recordingType: 'voice',
    recordPaused: false,
    recordAccumulatedMs: 60e3,
    recordStartTime: Date.now(),
    recordingEphemeral: !!options.ephemeral,
    recorder,
    input,
    stopPlayback: () => {},
    stopVideoPlayback: () => {},
    getActiveRecorder: () => recorder,
    onPauseToggleClick() {
      this.recordPaused = true;
      recorder.pause();
    }
  });
  const settle = async(result: UserConfirmationResult) => {
    answer.resolve({result, starsAmount: options.starsAmount!});
    await pause(0);
  };
  return {recording, recorder, input, confirmPayment, settle};
}

describe.each(['handleSendButtonClick', 'finishRecordingFromMenu'] as const)('%s in a chat that charges for messages', (send) => {
  test('the price refused: the recording stays, paused, and can be sent again', async() => {
    const {recording, recorder, input, confirmPayment, settle} = setup({starsAmount: 10});
    recording[send]();
    recording[send]();
    expect(confirmPayment).toHaveBeenCalledOnce();
    expect(recorder.pause).toHaveBeenCalledOnce();
    await settle(UserConfirmationResult.Rejected);
    expect(recorder.stop).not.toHaveBeenCalled();
    expect(input.resetSendingFlags).toHaveBeenCalledOnce();

    recording[send]();
    expect(confirmPayment).toHaveBeenCalledTimes(2);
    await settle(UserConfirmationResult.Confirmed);
    expect(recorder.stop).toHaveBeenCalledOnce();
  });

  test.each([{}, {starsAmount: 10, ephemeral: true}])('nothing to pay (%o): it is sent at once', (options) => {
    const {recording, recorder, confirmPayment} = setup(options);
    recording[send]();
    expect(confirmPayment).not.toHaveBeenCalled();
    expect(recorder.stop).toHaveBeenCalledOnce();
  });
});

function snapshot(paymentConfirmation?: PaymentConfirmation) {
  const prepareStarsForPayment = vi.fn(async(): Promise<undefined> => undefined);
  const middlewareHelper = getMiddleware();
  const chat = {starsAmount: 10, peerId: 1, getMessageSendingParams: () => ({peerId: chat.peerId}), middlewareHelper};
  const recording = Object.assign(Object.create(ChatRecording.prototype), {
    recordPaused: true,
    recordAccumulatedMs: 60e3,
    input: {
      chat,
      paidMessageInterceptor: {prepareStarsForPayment},
      getDictationTurn: () => 0,
      isDictationNewerThan: () => false,
      isInputEmpty: () => true
    }
  });
  const leave = () => {
    chat.peerId = 2;
    middlewareHelper.clean();
  };
  return {recording, prepareStarsForPayment, leave, ...recording.takeSendSnapshot(paymentConfirmation)};
}

const AGREED = {result: UserConfirmationResult.Confirmed, starsAmount: 10};

test('a recording goes at the price it was asked about', async() => {
  const {prepareStarsForPayment, preparePayment, clearsDraft} = snapshot(AGREED);
  expect(await preparePayment()).toBe(true);
  expect(prepareStarsForPayment).toHaveBeenCalledWith(1, AGREED);
  expect(clearsDraft()).toBe(true);
});

test.each([
  ['agreed to', AGREED, true],
  ['not asked about', undefined, false]
])('left for another chat before it is ready, a recording goes at the price %s, and clears no draft written since', async(_, confirmation, isSent) => {
  const {prepareStarsForPayment, preparePayment, sendingParams, clearsDraft, leave} = snapshot(confirmation);
  leave();
  expect(await preparePayment()).toBe(isSent);
  expect(prepareStarsForPayment).not.toHaveBeenCalled();
  expect(sendingParams).toEqual({peerId: 1, ...(isSent && {confirmedPaymentResult: {starsAmount: 10, canUndo: false}})});
  expect(clearsDraft()).toBe(false);
});

test('the chat it goes to is the one shown as Send is pressed, not as the recorder gives its data', () => {
  const {recording, recorder, input} = setup();
  const chat = Object.assign(input.chat, {peerId: 1, getMessageSendingParams: () => ({peerId: (input.chat as any).peerId})});
  recording.handleSendButtonClick();
  chat.peerId = 2;
  expect(recorder.stop).toHaveBeenCalledOnce();
  expect(recording.sendSnapshot.sendingParams.peerId).toBe(1);
});

test('nothing is sent while the chat it was recorded in is on its way to another one', () => {
  const {recording, recorder} = setup();
  recording.recordingTarget = () => false;
  recording.handleSendButtonClick();
  expect(recorder.stop).not.toHaveBeenCalled();
  expect(recording.sendSnapshot).toBeUndefined();
});

test('a story\'s question about the send is asked though its viewer is closed before the recorder gives its data', async() => {
  const {recording} = setup();
  const confirmSending = vi.fn(async() => false);
  Object.assign(recording.input, {confirmSending, isSendingConfirmed: ChatInput.prototype.isSendingConfirmed});
  recording.handleSendButtonClick();
  recording.input.confirmSending = undefined;
  expect(await recording.sendSnapshot.isConfirmed()).toBe(false);
  expect(confirmSending).toHaveBeenCalledOnce();
});

test.each([
  [ChatType.Chat, false],
  [ChatType.Scheduled, true],
  [ChatType.Stories, true],
  [ChatType.Welcome, true]
])('what is sent from a chat of type %s leaves the draft of the chat itself alone: %s', (type, keeps) => {
  const {recording} = snapshot(AGREED);
  recording.input = Object.create(ChatInput.prototype, Object.getOwnPropertyDescriptors(recording.input));
  recording.input.chat.type = type;
  expect(recording.takeSendSnapshot(AGREED).clearsDraft()).toBe(!keeps);
});
