// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import captureChatSending from '@components/chat/captureChatSending';
import {ChatType} from '@components/chat/chatType';
import rootScope from '@lib/rootScope';

const payment = {starsAmount: 50, canUndo: false};

beforeAll(() => {
  stubBrowserGlobals();
  rootScope.managers = {} as any;
});

// * what a window of the chat sends with: a file, a list, the die thrown in answer to one
test.each([
  ['a message', ChatType.Chat, {}, true],
  ['what only a bot sees', ChatType.Chat, {ephemeral: {}}, false],
  ['a scheduled message', ChatType.Scheduled, {}, false]
])('the price of %s', async(_, type, params, asks) => {
  const prepareStarsForPayment = vi.fn(async() => payment);
  const chat: any = {
    type,
    peerId: 7,
    getMessageSendingParams: () => params,
    input: {takeSendingParams: async() => params, paidMessageInterceptor: {prepareStarsForPayment}}
  };

  expect(await captureChatSending(chat).prepareParams(() => false)).toEqual(asks ? {confirmedPaymentResult: payment} : params);
  expect(prepareStarsForPayment).toHaveBeenCalledTimes(asks ? 1 : 0);
});
