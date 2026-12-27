// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import ChatInput from '@components/chat/input';
import ChatRecording from '@components/chat/recording/chatRecording';
import noop from '@helpers/noop';
import {ChatType} from '@components/chat/chatType';
import {PAYMENT_REJECTED} from '@components/chat/paidMessagesInterceptor';
import {DATE_PICKER_POPUP_KIND} from '@components/popups/datePicker';
import PopupElement from '@components/popups/indexTsx';
import {getMiddleware} from '@helpers/middleware';
import rootScope from '@lib/rootScope';

vi.mock('@lib/appImManager', () => ({AppImManager: class {}, APP_TABS: {}, default: {}}));
const schedulePopup = vi.hoisted(() => vi.fn());
vi.mock('@components/popups/scheduleSendingPopup', async(original) => ({...await original<object>(), default: schedulePopup}));
const createPollPopup = vi.hoisted(() => vi.fn());
vi.mock('@components/popups/createPoll', () => ({openCreatePollPopup: createPollPopup}));

const PAYLOAD = {pollOptions: [] as any[]};
const PICKED = 1e10;

let closePicker: () => void;
beforeEach(() => {
  rootScope.managers = {} as any;
  createPollPopup.mockReset();
  schedulePopup.mockReset().mockImplementation(() => {
    const middlewareHelper = getMiddleware();
    const popup = {kind: DATE_PICKER_POPUP_KIND, middlewareHelper} as any;
    PopupElement.POPUPS.push(popup);
    closePicker = () => {
      PopupElement.POPUPS.splice(PopupElement.POPUPS.indexOf(popup), 1);
      middlewareHelper.destroy();
    };
  });
});

afterEach(() => {
  PopupElement.POPUPS.length = 0;
});

async function setup(type: ChatType) {
  const sendPollMessage = vi.fn(async() => {});
  const host = Object.assign(Object.create(ChatInput.prototype), {
    chat: {
      type,
      peerId: 42,
      canSend: async() => true,
      middlewareHelper: getMiddleware(),
      getMessageSendingParams: () => ({peerId: 42, scheduleDate: host.scheduleDate, silent: host.sendSilent})
    },
    managers: {appPollsManager: {sendPollMessage}},
    paidMessageInterceptor: {prepareStarsForPayment: vi.fn(async(): Promise<any> => undefined)},
    getMiddleware: () => () => true,
    canSendWhenOnline: async() => false
  }) as any;
  host.chat.input = host;
  await host.openPollCreation();
  const submit = (): Promise<boolean | void> => createPollPopup.mock.lastCall![0].onSubmit(PAYLOAD, () => false);
  return {host, sendPollMessage, submit};
}

test('a poll made in Scheduled Messages goes at the time picked for it, and leaves the time to no other message', async() => {
  const {host, sendPollMessage, submit} = await setup(ChatType.Scheduled);
  const submitted = submit();
  await vi.waitFor(() => expect(schedulePopup).toHaveBeenCalledOnce());
  expect(sendPollMessage).not.toHaveBeenCalled();

  schedulePopup.mock.lastCall![0].onPick(PICKED);
  closePicker();
  expect(await submitted).not.toBe(false);
  expect(sendPollMessage).toHaveBeenCalledOnce();
  expect(sendPollMessage).toHaveBeenCalledWith(expect.objectContaining({scheduleDate: PICKED}), PAYLOAD);
  expect(host.scheduleDate).toBeUndefined();
});

test('the time picker closed without a time: the poll is not sent and stays, to be sent again', async() => {
  const {sendPollMessage, submit} = await setup(ChatType.Scheduled);
  const submitted = submit();
  await vi.waitFor(() => expect(schedulePopup).toHaveBeenCalledOnce());
  closePicker();
  expect(await submitted).toBe(false);
  expect(sendPollMessage).not.toHaveBeenCalled();

  const again = submit();
  await vi.waitFor(() => expect(schedulePopup).toHaveBeenCalledTimes(2));
  schedulePopup.mock.lastCall![0].onPick(PICKED);
  closePicker();
  await again;
  expect(sendPollMessage).toHaveBeenCalledOnce();
});

test('a payment declined after the time was picked leaves the time to no other message', async() => {
  const {host, sendPollMessage, submit} = await setup(ChatType.Scheduled);
  host.paidMessageInterceptor.prepareStarsForPayment.mockResolvedValue(PAYMENT_REJECTED);
  const submitted = submit();
  await vi.waitFor(() => expect(schedulePopup).toHaveBeenCalledOnce());
  schedulePopup.mock.lastCall![0].onPick(PICKED);
  closePicker();
  await submitted;
  expect(sendPollMessage).not.toHaveBeenCalled();
  expect(host.scheduleDate).toBeUndefined();
});

test('a poll made in the chat itself goes at once, no time asked', async() => {
  const {sendPollMessage, submit} = await setup(ChatType.Chat);
  await submit();
  expect(schedulePopup).not.toHaveBeenCalled();
  expect(sendPollMessage).toHaveBeenCalledWith(expect.objectContaining({peerId: 42, scheduleDate: undefined}), PAYLOAD);
});

test('a recording made in Scheduled Messages is paused, and goes at the time picked for it', () => {
  const scheduleSending = vi.fn();
  const stop = vi.fn();
  const recording = Object.assign(Object.create(ChatRecording.prototype), {
    active: true,
    recordPaused: false,
    recordAccumulatedMs: 60e3,
    recordStartTime: Date.now(),
    input: {
      chat: {type: ChatType.Scheduled, getMessageSendingParams: () => ({}), middlewareHelper: getMiddleware()},
      scheduleSending,
      getDictationTurn: () => 0,
      isInputEmpty: () => true
    },
    stopPlayback: noop,
    getActiveRecorder: () => ({stop}),
    onPauseToggleClick() {
      this.recordPaused = true;
    }
  });
  recording.handleSendButtonClick();
  expect(recording.recordPaused).toBe(true);
  expect(stop).not.toHaveBeenCalled();

  scheduleSending.mock.lastCall![0]();
  expect(stop).toHaveBeenCalledOnce();
});
