import '@helpers/peerIdPolyfill';
import {stubComponentGlobals} from '@/tests/helpers/browserGlobals';
import deferred from '@/tests/helpers/deferred';
import pause from '@helpers/schedulers/pause';

/*
 * Every payment form ends, and its opener hears it - a mini app for its invoice, the link for its slug, which keep it
 * until then; a Stars window, which lets another package be picked once its checkout has ended - even one that shows
 * nothing: a Stars form whose content cannot be made (failed), a card form that threw as it was drawn (which ends before
 * its opener has listened), and one its opener takes back before it shows (a Stars package's checkout whose window
 * closed), at whatever stage of opening it was - a Stars form whose content is still loading, a card form drawn but not
 * shown yet (cancelled). One already on screen is the payer's
 */

const mocks = vi.hoisted(() => ({
  drawPopups: true,
  content: undefined as Promise<{title: HTMLElement, media: HTMLElement}>
}));

vi.mock('@components/popups/stars', async(importOriginal) => ({
  ...await importOriginal<typeof import('@components/popups/stars')>(),
  getStarsTransactionTitleAndMedia: () => mocks.content || Promise.reject(new Error('no picture'))
}));

// * the picture over a Stars form: an image the test's browser cannot decode
vi.mock('@components/popups/starsHero', async(importOriginal) => ({
  ...await importOriginal<typeof import('@components/popups/starsHero')>(),
  createStarsParticles: (): HTMLElement => undefined
}));

vi.mock('@components/popups/indexTsx', async(importOriginal) => {
  const original = await importOriginal<typeof import('@components/popups/indexTsx')>();
  return {
    ...original,
    createPopup: (callback: Parameters<typeof original.createPopup>[0]) => {
      if(!mocks.drawPopups) throw new Error('drawn badly');
      return original.createPopup(callback);
    }
  };
});

let payment: typeof import('@components/popups/payment');
let showStarsPayPopup: typeof import('@components/popups/starsPay')['default'];

beforeAll(async() => {
  stubComponentGlobals();
  payment = await import('@components/popups/payment');
  showStarsPayPopup = (await import('@components/popups/starsPay')).default;
}, 120_000);

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  mocks.drawPopups = true;
  mocks.content = undefined;
  document.body.replaceChildren();
});

const starsForm = {
  _: 'payments.paymentFormStars',
  bot_id: 777,
  title: 'Stars',
  invoice: {currency: 'XTR', prices: [{_: 'labeledPrice', label: 'Stars', amount: 100}]}
} as any;
const inputInvoice = {_: 'inputInvoiceSlug', slug: 'abc'} as const;

const cardForm = () => payment.default({
  paymentForm: {
    _: 'payments.paymentForm',
    bot_id: 777,
    provider_id: 778,
    invoice: {_: 'invoice', currency: 'USD', prices: [{_: 'labeledPrice', label: 'Stars', amount: 100}], pFlags: {}},
    pFlags: {}
  } as any,
  inputInvoice
});

test('a Stars payment form that cannot be made ends as failed', async() => {
  const finish = vi.fn();
  showStarsPayPopup({paymentForm: starsForm, inputInvoice}).addEventListener('finish', finish);

  await vi.waitFor(() => expect(finish).toHaveBeenCalledWith('failed'));
  expect(document.querySelector('.popup-stars-pay')).toBeNull();
});

test('a card payment form that threw as it was drawn ends, told to an opener that listens after', async() => {
  mocks.drawPopups = false;
  const form = cardForm();
  await pause(0);
  const finish = vi.fn();
  form.addEventListener('finish', finish);

  expect(finish).toHaveBeenCalledWith('cancelled');
});

test('a Stars form taken back while its content loads never opens, and ends cancelled', async() => {
  const content = deferred<{title: HTMLElement, media: HTMLElement}>();
  mocks.content = content.promise;
  const hidden = showStarsPayPopup({paymentForm: starsForm, inputInvoice});
  const finish = vi.fn();
  hidden.addEventListener('finish', finish);
  hidden.cancelIfUnshown?.();
  // * one asked for after it and left alone: once it is there, the hidden one has had its turn to open
  showStarsPayPopup({paymentForm: starsForm, inputInvoice});

  content.resolve({title: document.createElement('span'), media: document.createElement('div')});
  await vi.waitFor(() => expect(document.querySelector('.popup-stars-pay')).not.toBeNull());

  expect(document.querySelectorAll('.popup-stars-pay')).toHaveLength(1);
  expect(finish).toHaveBeenCalledWith('cancelled');
});

test('a card form taken back before it shows never shows, and ends cancelled; one on screen stays', async() => {
  // * left alone, the same form shows
  const shown = cardForm();
  await vi.waitFor(() => expect(document.querySelector('.popup-payment.active')).not.toBeNull());
  shown.cancelIfUnshown?.();
  await pause(50);
  expect(document.querySelector('.popup-payment.active')).not.toBeNull();
  document.body.replaceChildren();

  const form = cardForm();
  const finish = vi.fn();
  form.addEventListener('finish', finish);
  expect(document.querySelector('.popup-payment')).not.toBeNull(); // * drawn, not shown yet
  form.cancelIfUnshown?.();

  await vi.waitFor(() => expect(finish).toHaveBeenCalledWith('cancelled'));
  expect(document.querySelector('.popup-payment.active')).toBeNull();
});
