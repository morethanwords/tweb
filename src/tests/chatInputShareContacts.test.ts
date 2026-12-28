// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import ChatInput from '@components/chat/input';
import {ChatType} from '@components/chat/chatType';
import {PAYMENT_REJECTED} from '@components/chat/paidMessagesInterceptor';
import rootScope from '@lib/rootScope';
import {makeMessageMediaInputForSuggestedPost} from '@appManagers/utils/messages/makeMessageMediaInput';

const mocks = vi.hoisted(() => ({pickUser: vi.fn()}));
vi.mock('@lib/appImManager', () => ({AppImManager: class {}, APP_TABS: {}, default: {}}));
vi.mock('@components/popups/pickUser', async(original) => ({...await original<object>(), default: mocks.pickUser}));
vi.mock('@components/chat/followTopicCreation', () => ({default: vi.fn()}));

const ANN = 7 as PeerId, BOB = 8 as PeerId, GROUP = -42 as PeerId;

let sendContact: ReturnType<typeof vi.fn>;
beforeEach(() => {
  vi.restoreAllMocks();
  mocks.pickUser.mockReset();
  sendContact = vi.fn();
  const phones: Record<UserId, string | undefined> = {7: '100', 8: undefined, 9: '300'};
  rootScope.managers = {
    appMessagesManager: {sendContact},
    appChatsManager: {getChat: async() => ({_: 'channel', pFlags: {}})},
    appPeersManager: {isContact: async(peerId: PeerId) => peerId !== 9, getStarsAmount: async() => 0},
    appUsersManager: {getUser: async(id: UserId) => ({_: 'user', id, phone: phones[id]})}
  } as any;
});

function setup(suggestedPost?: object) {
  const getMessageSendingParams = () => ({peerId: GROUP, threadId: 5, replyToMsgId: 9, sendAsPeerId: GROUP, suggestedPost});
  const host = Object.assign(Object.create(ChatInput.prototype), {
    suggestedPost,
    paidMessageInterceptor: {prepareStarsForPayment: vi.fn(async(): Promise<any> => undefined), takeBackPayment: vi.fn()},
    takeSendingParams: vi.fn(async(): Promise<any> => getMessageSendingParams()),
    onMessageSent: vi.fn(),
    dropReply: vi.fn(),
    helperType: 'reply'
  }) as any;
  host.chat = {type: ChatType.Chat, peerId: GROUP, threadId: 5, input: host, canSend: vi.fn(async() => true), getMessageSendingParams};
  const selected: PeerId[] = [];
  const setLimit = vi.fn();
  mocks.pickUser.mockReturnValue({selector: {getSelected: () => selected, setLimit}});

  return {
    host,
    setLimit,
    open() {
      host.shareContacts();
      const options = mocks.pickUser.mock.lastCall![0];
      const button = document.createElement('button');
      document.body.append(button);
      options.footerButtonProps.ref(button);
      return {
        options,
        send: (...peerIds: PeerId[]): Promise<boolean | void> => {
          selected.splice(0, Infinity, ...peerIds);
          return options.footerButtonProps.callback();
        }
      };
    }
  };
}

test('sends every contact picked into the open topic, as the reply and the sender chosen there', async() => {
  const {host, setLimit, open} = setup();
  const {options, send} = open();
  expect(options).toMatchObject({peerType: ['contacts'], multiSelect: true});
  expect(setLimit).not.toHaveBeenCalled();

  expect(await send(ANN, BOB)).toBe(true);
  expect(sendContact.mock.calls.map(([sent]) => sent)).toEqual([ANN, BOB].map((contactPeerId) => expect.objectContaining({
    peerId: GROUP,
    threadId: 5,
    replyToMsgId: 9,
    sendAsPeerId: GROUP,
    contactPeerId
  })));
  // the text in the field stays, the reply was used
  expect(host.onMessageSent).toHaveBeenCalledExactlyOnceWith(false, false);
  expect(host.dropReply).toHaveBeenCalledOnce();
});

test('a forward waiting over the field stays: it did not go with the contacts', async() => {
  const {host, open} = setup();
  host.helperType = 'forward';
  await open().send(ANN);
  expect(host.onMessageSent).toHaveBeenCalledExactlyOnceWith(false, false);
  expect(host.dropReply).not.toHaveBeenCalled();
});

test('takes the stars of every contact, and sends none when they are refused', async() => {
  const {host, open} = setup();
  const {send} = open();
  const {prepareStarsForPayment} = host.paidMessageInterceptor;
  prepareStarsForPayment.mockResolvedValueOnce(PAYMENT_REJECTED);
  expect(await send(ANN, BOB)).toBe(false);
  expect(prepareStarsForPayment).toHaveBeenCalledWith(2);
  expect(sendContact).not.toHaveBeenCalled();

  const confirmedPaymentResult = {starsAmount: 10, canUndo: false};
  prepareStarsForPayment.mockResolvedValueOnce(confirmedPaymentResult);
  await send(ANN);
  expect(sendContact).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({confirmedPaymentResult}));
});

test('a suggested post takes one contact: each would be an offer of its own', async() => {
  const suggestedPost = {stars: 50};
  const {host, setLimit, open} = setup(suggestedPost);
  host.helperType = 'suggested';
  const {options, send} = open();
  expect(setLimit).toHaveBeenCalledExactlyOnceWith(1, expect.any(Function));
  // the phone number goes by Send only, not by the press on a name
  expect(options).toMatchObject({multiSelect: true});
  expect(options.onSelect).toBeUndefined();

  await send(ANN);
  expect(sendContact).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({contactPeerId: ANN, suggestedPost}));
  expect(host.onMessageSent).toHaveBeenCalledExactlyOnceWith(false, true);
});

test('the contacts go to the chat they were picked for, though it was closed under the picker', async() => {
  const {host, open} = setup();
  const {send} = open();
  host.chat.input = undefined;
  expect(await send(ANN)).toBe(true);
  expect(sendContact).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({peerId: GROUP, threadId: 5, replyToMsgId: 9, contactPeerId: ANN}));
});

test('slow mode holds several contacts and keeps the picker', async() => {
  const showSlowMode = vi.spyOn(ChatInput, 'showSlowModeTooltipIfNeeded').mockResolvedValue(true);
  const {send} = setup().open();
  expect(await send(ANN, BOB)).toBe(false);
  expect(showSlowMode).toHaveBeenCalledWith(expect.objectContaining({peerId: GROUP, sendingFew: true}));
  expect(sendContact).not.toHaveBeenCalled();
});

test('nothing goes with no one picked, or with no time picked in Scheduled Messages', async() => {
  const {host, open} = setup();
  const {send} = open();
  expect(await send()).toBe(false);

  host.takeSendingParams.mockResolvedValue(undefined);
  expect(await send(ANN)).toBe(false);
  expect(sendContact).not.toHaveBeenCalled();
});

test('contacts are offered where text may be sent, and not while a message is edited', async() => {
  const {host} = setup();
  expect(await host.canShareContacts()).toBe(true);

  host.chat.canSend.mockImplementation(async(action: string) => action !== 'send_plain');
  expect(await host.canShareContacts()).toBe(false);

  host.chat.canSend.mockImplementation(async() => true);
  host.editMsgId = 3;
  expect(await host.canShareContacts()).toBe(false);
});

test('offers only contacts whose number is known', async() => {
  const {options} = setup().open();
  const offered = await Promise.all([7, 8, 9].map((id) => options.filterPeerTypeBy({_: 'user', id})));
  expect(offered).toEqual([true, false, false]);
});

test('slow mode does not hold contacts sent to the scheduled messages', async() => {
  const showSlowMode = vi.spyOn(ChatInput, 'showSlowModeTooltipIfNeeded').mockResolvedValue(true);
  const {host, open} = setup();
  host.chat.type = ChatType.Scheduled;
  expect(await open().send(ANN, BOB)).toBe(true);
  expect(showSlowMode).not.toHaveBeenCalled();
  expect(sendContact).toHaveBeenCalledTimes(2);
});

test('a contact stays in a suggested post whose terms are changed', () => {
  const contact = {user_id: 7, phone_number: '100', first_name: 'Ann', last_name: '', vcard: ''};
  expect(makeMessageMediaInputForSuggestedPost({_: 'messageMediaContact', ...contact})).toEqual({_: 'inputMediaContact', ...contact});
});
