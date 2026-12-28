// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import {stubComponentGlobals} from '@/tests/helpers/browserGlobals';
import {PRESS_HOLD_DURATION} from '@helpers/dom/pressHold';
import pause from '@helpers/schedulers/pause';
import rootScope from '@lib/rootScope';
import deferred from '@/tests/helpers/deferred';
import {starsStatus} from '@/tests/helpers/starsBalance';

vi.mock('@components/popups/stars', async(importOriginal) => ({
  ...await importOriginal<typeof import('@components/popups/stars')>(),
  getStarsTransactionTitleAndMedia: async() => ({title: document.createElement('span'), media: document.createElement('div')})
}));

// * an image the test's browser cannot decode
vi.mock('@components/popups/starsHero', async(importOriginal) => ({
  ...await importOriginal<typeof import('@components/popups/starsHero')>(),
  createStarsParticles: (): HTMLElement | undefined => undefined
}));

const sendStarsForm = vi.fn(async() => ({_: 'payments.paymentResult'}));
const getStarsStatus = vi.fn(async() => starsStatus(1000));

let showStarsPayPopup: typeof import('@components/popups/starsPay')['default'];

beforeAll(async() => {
  stubComponentGlobals();
  rootScope.managers = {
    appPaymentsManager: {
      getStarsStatus,
      sendStarsForm
    }
  } as any;
  showStarsPayPopup = (await import('@components/popups/starsPay')).default;
}, 120_000);

const payButton = () => document.querySelector<HTMLElement>('.popup-stars-pay.active .popup-footer-button');

async function openInvoice() {
  const popup = showStarsPayPopup({
    paymentForm: {
      _: 'payments.paymentFormStars',
      form_id: '5001',
      bot_id: 777,
      title: 'Stars',
      invoice: {currency: 'XTR', prices: [{_: 'labeledPrice', label: 'Stars', amount: 100}]}
    } as any,
    inputInvoice: {_: 'inputInvoiceSlug', slug: 'abc'}
  });
  await vi.waitFor(() => expect(payButton()).not.toBeNull());
  return popup;
}

test('a Stars invoice closed while the balance is asked for is not paid', async() => {
  const balance = deferred<ReturnType<typeof starsStatus>>();
  const finish = vi.fn();
  (await openInvoice()).addEventListener('finish', finish);
  await pause(PRESS_HOLD_DURATION + 50);
  getStarsStatus.mockClear().mockReturnValueOnce(balance.promise);
  payButton()!.click();
  await vi.waitFor(() => expect(getStarsStatus).toHaveBeenCalled());

  document.querySelector<HTMLElement>('.popup-stars-pay .popup-close')!.click();
  await pause(50);
  balance.resolve(starsStatus(1000));
  await vi.waitFor(() => expect(finish).toHaveBeenCalledWith('cancelled'));
  expect(sendStarsForm).not.toHaveBeenCalled();
  document.body.replaceChildren();
});

test('a Stars invoice that came up under a press is not paid by it, and is by one made after a moment', async() => {
  await openInvoice();

  payButton()!.click();
  await pause(50);
  expect(sendStarsForm).not.toHaveBeenCalled();

  await pause(PRESS_HOLD_DURATION);
  payButton()!.click();
  await vi.waitFor(() => expect(sendStarsForm).toHaveBeenCalledTimes(1));
});

test('Stars missing for the media of a paid post are asked for as such', async() => {
  document.body.replaceChildren();
  const showStarsPopup = vi.fn();
  const {registerHotReloadGuard} = await import('@lib/solidjs/hotReloadGuardProvider');
  registerHotReloadGuard({showStarsPopup} as any);
  getStarsStatus.mockResolvedValue(starsStatus(3));

  showStarsPayPopup({
    noShowIfStars: true,
    paidMedia: {_: 'messageMediaPaidMedia', stars_amount: 25, extended_media: []},
    inputInvoice: {_: 'inputInvoiceMessage', peer: {_: 'inputPeerSelf'}, msg_id: 1},
    paymentForm: {
      _: 'payments.paymentFormStars',
      form_id: '5002',
      bot_id: 777,
      title: 'Media',
      invoice: {currency: 'XTR', prices: [{_: 'labeledPrice', label: 'Stars', amount: 25}]}
    } as any
  });

  await vi.waitFor(() => expect(showStarsPopup).toHaveBeenCalledWith(expect.objectContaining({itemPrice: 25, purpose: 'media'})));
});
