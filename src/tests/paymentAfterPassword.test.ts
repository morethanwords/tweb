// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import {stubComponentGlobals} from '@/tests/helpers/browserGlobals';
import pause from '@helpers/schedulers/pause';
import deferredPromise from '@helpers/cancellablePromise';

const mocks = vi.hoisted(() => ({
  confirmCard: undefined as ((tmpPassword: any) => void) | undefined,
  enterCard: undefined as ((entered: any) => void) | undefined,
  toastNew: vi.fn()
}));

vi.mock('@components/toast', async(importOriginal) => ({
  ...await importOriginal<typeof import('@components/toast')>(),
  toastNew: mocks.toastNew
}));
vi.mock('@environment/touchSupport', () => ({default: true}));
vi.mock('@components/popups/paymentCardConfirmation', () => ({
  default: (options: any) => {
    mocks.confirmCard = options.onFinish;
  }
}));
vi.mock('@components/popups/paymentCard', () => ({
  default: (options: any) => {
    mocks.enterCard = options.onFinish;
  }
}));
vi.mock('@components/wrappers/peerTitle', () => ({default: async() => document.createElement('span')}));

let showPaymentPopup: typeof import('@components/popups/payment')['default'];
let rootScope: typeof import('@lib/rootScope')['default'];

beforeAll(async() => {
  stubComponentGlobals();
  HTMLImageElement.prototype.decode = () => Promise.resolve();
  showPaymentPopup = (await import('@components/popups/payment')).default;
  rootScope = (await import('@lib/rootScope')).default;
}, 120_000);

afterEach(() => {
  mocks.confirmCard = undefined;
  document.body.replaceChildren();
});

/** Pays by a saved card up to the password */
async function pay(sendPaymentForm: (...args: any[]) => Promise<any>) {
  rootScope.managers = {
    passwordManager: {getState: async() => ({_: 'account.password', pFlags: {}})},
    appPaymentsManager: {sendPaymentForm}
  } as any;

  const popup = showPaymentPopup({
    paymentForm: {
      _: 'payments.paymentForm',
      bot_id: 777,
      provider_id: 778,
      form_id: '5',
      saved_credentials: [{_: 'paymentSavedCredentialsCard', id: 'card', title: 'Visa *4242'}],
      invoice: {_: 'invoice', currency: 'USD', prices: [{_: 'labeledPrice', label: 'Thing', amount: 100}], pFlags: {}},
      pFlags: {}
    } as any,
    inputInvoice: {_: 'inputInvoiceSlug', slug: 'abc'}
  });
  const button = await vi.waitFor(() => {
    const element = document.querySelector<HTMLButtonElement>('.popup-payment.active .popup-footer-button');
    expect(element?.disabled).toBe(false);
    return element!;
  });
  button.click();
  await vi.waitFor(() => expect(mocks.confirmCard).toBeDefined());
  return popup;
}

const tmp_password = new Uint8Array([1]);
const enterPassword = async() => {
  const {confirmCard} = mocks;
  mocks.confirmCard = undefined;
  confirmCard!({_: 'account.tmpPassword', tmp_password, valid_until: Math.floor(Date.now() / 1000) + 60});
  await pause(50);
};

test('a saved card is charged once its password is given, with no second press, on a touch screen', async() => {
  const sendPaymentForm = vi.fn((..._args: any[]) => new Promise(() => {}));
  await pay(sendPaymentForm);
  expect(sendPaymentForm).not.toHaveBeenCalled();
  await enterPassword();

  expect(sendPaymentForm).toHaveBeenCalledOnce();
  expect(sendPaymentForm.mock.calls[0][4]).toEqual(expect.objectContaining({id: 'card', tmp_password}));
});

test('a password that is no longer good is asked for again at once', async() => {
  await pay(async() => Promise.reject({code: 400, type: 'TMP_PASSWORD_INVALID'}));
  await enterPassword();
  await vi.waitFor(() => expect(mocks.confirmCard).toBeDefined());
});

test('a bot that did not answer in time: the card is said not to have been billed', async() => {
  await pay(async() => Promise.reject({code: 400, type: 'BOT_PRECHECKOUT_TIMEOUT'}));
  await enterPassword();
  expect(mocks.toastNew).toHaveBeenCalledWith(expect.objectContaining({langPackKey: 'PaymentPrecheckoutTimeoutCard'}));
});

test('a card entered while the saved one was being refused is not charged without a press', async() => {
  const refusal = deferredPromise<never>();
  const sendPaymentForm = vi.fn((..._args: any[]): Promise<any> => refusal);
  await pay(sendPaymentForm);
  await enterPassword();
  expect(sendPaymentForm).toHaveBeenCalledOnce();

  [...document.querySelectorAll<HTMLElement>('.popup-payment .row-clickable')].find((row) => row.textContent!.includes('4242'))!.click();
  await vi.waitFor(() => expect(mocks.enterCard).toBeDefined());
  mocks.enterCard!({token: {type: 'card', id: 'new'}, card: {title: 'Visa *1111'}});
  refusal.reject({code: 400, type: 'TMP_PASSWORD_INVALID'});
  await pause(50);
  expect(sendPaymentForm).toHaveBeenCalledOnce();
});
