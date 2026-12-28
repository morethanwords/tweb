// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import ChatInput from '@components/chat/input';
import {ChatType} from '@components/chat/chatType';
import PaidMessagesInterceptor, {PAYMENT_REJECTED} from '@components/chat/paidMessagesInterceptor';
import rootScope from '@lib/rootScope';
import {getMiddleware} from '@helpers/middleware';

vi.mock('@lib/appImManager', () => ({AppImManager: class {}, APP_TABS: {}, default: {}}));
vi.mock('@components/toast', () => ({toast: vi.fn(), toastNew: vi.fn()}));
const createPollPopup = vi.hoisted(() => vi.fn());
vi.mock('@components/popups/createPoll', () => ({openCreatePollPopup: createPollPopup}));

const PEER_ID = 42, THREAD_ID = 3, REPLY_TO = 7, SEND_AS = 9;
const PAYLOAD = {pollOptions: [] as any[]};
const PHOTO_PAYLOAD = {...PAYLOAD, descriptionAttachment: {type: 'photo'}};

const canSendToPeer = vi.fn();

beforeEach(() => {
  createPollPopup.mockReset();
  canSendToPeer.mockReset().mockResolvedValue(true);
  rootScope.managers = {appMessagesManager: {canSendToPeer}} as any;
});

afterEach(() => {
  vi.restoreAllMocks();
});

async function setup() {
  const sendPollMessage = vi.fn(async() => {});
  const prepareInChat = vi.fn(async(): Promise<any> => undefined);
  const prepareWithoutChat = vi.spyOn(PaidMessagesInterceptor, 'prepareStarsForPayment').mockResolvedValue(undefined);
  const host = Object.assign(Object.create(ChatInput.prototype), {
    chat: {
      type: ChatType.Chat,
      peerId: PEER_ID,
      threadId: THREAD_ID,
      canSend: vi.fn(async() => true),
      middlewareHelper: getMiddleware(),
      getMessageSendingParams: () => ({
        peerId: host.chat.peerId,
        threadId: host.chat.threadId,
        ...(host.chat.input && {
          replyToMsgId: host.replyToMsgId,
          silent: host.sendSilent,
          sendAsPeerId: host.sendAsPeerId
        })
      })
    },
    btnSendContainer: document.createElement('div'),
    replyToMsgId: REPLY_TO,
    sendSilent: true,
    sendAsPeerId: SEND_AS,
    managers: {appPollsManager: {sendPollMessage}},
    paidMessageInterceptor: {prepareStarsForPayment: prepareInChat}
  }) as any;
  host.chat.input = host;
  await host.openPollCreation();
  const submit = (payload: object = PAYLOAD, isDiscarded = () => false): Promise<unknown> => createPollPopup.mock.lastCall![0].onSubmit(payload, isDiscarded);
  // * as Chat.destroy leaves it; what the chat's managers answer from then on is dropped
  const closeChat = () => {
    host.chat.input = undefined;
    host.chat.canSend = () => Promise.reject(new Error('MIDDLEWARE'));
  };
  const moveChat = () => {
    host.chat.peerId = 43;
    host.chat.threadId = host.replyToMsgId = host.sendSilent = host.sendAsPeerId = undefined;
  };
  return {host, sendPollMessage, prepareInChat, prepareWithoutChat, submit, closeChat, moveChat};
}

const OPENED_WITH = {peerId: PEER_ID, threadId: THREAD_ID, replyToMsgId: REPLY_TO, silent: true, sendAsPeerId: SEND_AS};

test.each(['closeChat', 'moveChat'] as const)('a poll made while its chat went (%s) goes to that chat, as it was to go', async(leave) => {
  const poll = await setup();
  poll[leave]();
  await poll.submit(PHOTO_PAYLOAD);
  expect(canSendToPeer).toHaveBeenCalledExactlyOnceWith(PEER_ID, THREAD_ID, 'send_photos');
  expect(poll.sendPollMessage).toHaveBeenCalledExactlyOnceWith(expect.objectContaining(OPENED_WITH), PHOTO_PAYLOAD);
});

test.each(['closeChat', 'moveChat'] as const)('its payment is still asked for, by the price of that chat (%s)', async(leave) => {
  const {[leave]: go, prepareInChat, prepareWithoutChat, sendPollMessage, submit} = await setup();
  const payment = {starsAmount: 10, canUndo: false};
  go();
  prepareWithoutChat.mockResolvedValueOnce(PAYMENT_REJECTED);
  expect(await submit()).toBe(false);
  expect(prepareWithoutChat).toHaveBeenCalledExactlyOnceWith({messageCount: 1, peerId: PEER_ID});
  expect(sendPollMessage).not.toHaveBeenCalled();

  prepareWithoutChat.mockResolvedValueOnce(payment);
  await submit();
  expect(prepareInChat).not.toHaveBeenCalled();
  expect(sendPollMessage).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({confirmedPaymentResult: payment}), PAYLOAD);
});

test('in a chat still open the poll goes as the chat has it by then', async() => {
  const {host, prepareInChat, prepareWithoutChat, sendPollMessage, submit} = await setup();
  host.replyToMsgId = undefined;
  await submit();
  expect(prepareInChat).toHaveBeenCalledExactlyOnceWith(1);
  expect(prepareWithoutChat).not.toHaveBeenCalled();
  expect(sendPollMessage).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({...OPENED_WITH, replyToMsgId: undefined}), PAYLOAD);
});

test('its window is not opened once the chat it was asked for in is left', async() => {
  const {host} = await setup();
  createPollPopup.mockClear();
  const opening = host.openPollCreation();
  host.chat.middlewareHelper.clean();
  await opening;
  expect(createPollPopup).not.toHaveBeenCalled();
});

test('its window is not opened in slow mode: a poll made there could not be sent', async() => {
  const {host} = await setup();
  createPollPopup.mockClear();
  host.showSlowModeTooltipIfNeeded = async() => true;
  await host.openPollCreation();
  expect(createPollPopup).not.toHaveBeenCalled();
});

test('an ephemeral command in the chat shown since does not hold it back', async() => {
  const {host, sendPollMessage, submit, moveChat} = await setup();
  moveChat();
  host.ephemeralComposer = true;
  await submit();
  expect(sendPollMessage).toHaveBeenCalledOnce();
});

test('a poll discarded while its payment is prepared is not sent, the stars held for it let go', async() => {
  const {host, prepareInChat, sendPollMessage, submit} = await setup();
  const payment = {starsAmount: 10, canUndo: true, reservationId: 'held'};
  const takeBackPayment = host.paidMessageInterceptor.takeBackPayment = vi.fn();
  let isDiscarded = false;
  prepareInChat.mockImplementationOnce(async() => {
    isDiscarded = true;
    return payment;
  });
  expect(await submit(PAYLOAD, () => isDiscarded)).toBe(false);
  expect(sendPollMessage).not.toHaveBeenCalled();
  expect(takeBackPayment).toHaveBeenCalledExactlyOnceWith(payment, 1);
});

test('a poll sent drops the reply it went with', async() => {
  const {host, submit} = await setup();
  Object.assign(host, {helperType: 'reply', clearHelper: vi.fn()});
  await submit();
  expect(host.clearHelper).toHaveBeenCalledOnce();
});

test('a poll sent under the preview of a link typed since drops the reply, and the preview stays', async() => {
  const {host, submit} = await setup();
  const webPage = {_: 'webPage'};
  Object.assign(host, {
    helperType: 'reply', helperFunc: vi.fn(), willSendWebPage: webPage, clearHelper: vi.fn(), saveDraftDebounced: vi.fn(),
    inputState: {set: vi.fn()}, updateEphemeralComposer: vi.fn(), updateKeyboardPlaceholder: vi.fn(), center: vi.fn()
  });
  await submit();
  expect(host).toMatchObject({replyToMsgId: undefined, helperType: undefined, helperFunc: undefined, willSendWebPage: webPage});
  expect(host.clearHelper).not.toHaveBeenCalled();
});
