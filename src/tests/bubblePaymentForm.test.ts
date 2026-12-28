// @vitest-environment ./src/tests/domEnv.ts
import {toastNew} from '@/tests/mocks/toastSpy';
import {constructChatBubbles, loadChatBubbles, LOAD_CHAT_BUBBLES_TIMEOUT, orAnything} from '@/tests/helpers/chatBubbles';
import {makePaymentForm} from '@/tests/mocks/paymentForm';
import {startAccountSwitch} from '@/tests/helpers/accountSwitch';
import {logger, LogTypes} from '@lib/logger';
import {ChatType} from '@components/chat/chatType';
import pause from '@helpers/schedulers/pause';
import '@helpers/peerIdPolyfill';

const PEER_ID = 100 as PeerId;

let bubbles: ReturnType<typeof constructChatBubbles>;
let createPaymentPopup: ReturnType<typeof vi.fn>;

beforeAll(async() => {
  const ChatBubbles = (await loadChatBubbles()).bubbles.default;
  createPaymentPopup = (await import('@components/popups/payment')).createPaymentPopup as any;
  bubbles = constructChatBubbles(ChatBubbles, {
    type: ChatType.Chat,
    peerId: PEER_ID,
    isPreview: false,
    container: document.createElement('div'),
    selection: orAnything({isSelecting: false}),
    getMessage: (fullMid: string) => ({_: 'message', pFlags: {}, peerId: PEER_ID, mid: +fullMid.split('_')[1], media: {_: 'messageMediaInvoice'}}),
    log: logger('test', LogTypes.None)
  });
  (bubbles as any).managers = {appPaymentsManager: {getInputInvoiceByPeerId: async() => ({_: 'inputInvoiceMessage'})}};
}, LOAD_CHAT_BUBBLES_TIMEOUT);

beforeEach(() => {
  createPaymentPopup.mockReset().mockImplementation(async() => makePaymentForm());
  toastNew.mockClear();
});

function makeBuyButton(mid: number, className = 'is-buy') {
  const bubble = document.createElement('div');
  bubble.className = 'bubble';
  bubble.dataset.mid = '' + mid;
  bubble.dataset.peerId = '' + PEER_ID;
  const button = document.createElement('button');
  button.className = className;
  bubble.append(button);
  return button;
}

async function click(button: HTMLElement) {
  const event = new MouseEvent('click', {bubbles: true, cancelable: true});
  Object.defineProperty(event, 'target', {value: button});
  void bubbles.onBubblesClick(event);
  await pause(0);
}

describe('the pay button of a message', () => {
  test.each([
    ['form', 1, 'is-buy'],
    ['receipt', 2, 'is-buy is-receipt']
  ])('opens one %s until it ends', async(_, mid, className) => {
    const button = makeBuyButton(mid, className);
    void click(button);
    await click(button);
    await click(button);
    expect(createPaymentPopup).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({isReceipt: className.includes('is-receipt')}));

    const form: ReturnType<typeof makePaymentForm> = await createPaymentPopup.mock.results[0].value;
    form.dispatchEvent('finish', 'cancelled');
    await pause(0);
    await click(button);
    expect(createPaymentPopup).toHaveBeenCalledTimes(2);
  });

  test('a receipt link opens one receipt', async() => {
    (bubbles as any).managers.appMessagesManager = {
      getMessageByPeer: async(peerId: PeerId, mid: number) => ({_: 'message', pFlags: {}, peerId, mid})
    };
    const link = makeBuyButton(6, 'is-receipt-link');
    link.dataset.savedFrom = `${PEER_ID}_7`;
    void click(link);
    await click(link);
    expect(createPaymentPopup).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({isReceipt: true}));
  });

  test.each<[ErrorType, number]>([['INVOICE_ALREADY_PAID', 8], ['MEDIA_ALREADY_PAID', 9]])('says that it is paid already: %s', async(type, mid) => {
    createPaymentPopup.mockRejectedValueOnce({type});
    await click(makeBuyButton(mid));
    expect(toastNew).toHaveBeenCalledExactlyOnceWith({langPackKey: 'PaymentAlreadyPaid'});
  });

  test('says nothing of the account the tab is leaving', async() => {
    createPaymentPopup.mockRejectedValueOnce({type: 'INVOICE_ALREADY_PAID'});
    startAccountSwitch();
    await click(makeBuyButton(10));
    expect(createPaymentPopup).toHaveBeenCalledOnce();
    expect(toastNew).not.toHaveBeenCalled();
  });

  test('opens a form for each message', async() => {
    await click(makeBuyButton(3));
    await click(makeBuyButton(4));
    expect(createPaymentPopup).toHaveBeenCalledTimes(2);
  });

  test('opens a form again after one that did not open', async() => {
    vi.spyOn(console, 'error').mockImplementationOnce(() => {});
    createPaymentPopup.mockRejectedValueOnce({type: 'MESSAGE_ID_INVALID'});
    const button = makeBuyButton(5);
    await click(button);
    await click(button);
    expect(createPaymentPopup).toHaveBeenCalledTimes(2);
  });
});
