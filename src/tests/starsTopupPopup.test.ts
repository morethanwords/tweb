// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import {stubComponentGlobals} from '@/tests/helpers/browserGlobals';
import {toastNew} from '@/tests/mocks/toastSpy';
import {makePaymentForm} from '@/tests/mocks/paymentForm';
import pause from '@helpers/schedulers/pause';
import type {PopupPaymentResult} from '@components/popups/payment';

// * the 3D star needs WebGL
vi.mock('@components/popups/starsHero', () => ({
  default: (): any => undefined,
  createStarsParticles: async(): Promise<undefined> => undefined
}));
// * the transactions under the packages
vi.mock('@components/tabs', () => ({default: {Simple: (): any => undefined}}));

const checkout = vi.hoisted(() => ({form: undefined as undefined | ReturnType<typeof makePaymentForm>}));
vi.mock('@components/popups/payment', async(importOriginal) => ({
  ...await importOriginal<typeof import('@components/popups/payment')>(),
  createPaymentPopup: async() => checkout.form = makePaymentForm()
}));

let showStarsPopup: typeof import('@components/popups/stars')['default'];
let rootScope: typeof import('@lib/rootScope')['default'];
let PopupElement: typeof import('@components/popups/indexTsx')['default'];
let balance: number;

beforeAll(async() => {
  stubComponentGlobals();
  (await import('@/tests/helpers/localLangPack')).applyLocalLangPack();
  showStarsPopup = (await import('@components/popups/stars')).default;
  rootScope = (await import('@lib/rootScope')).default;
  PopupElement = (await import('@components/popups/indexTsx')).default;
}, 120_000);

beforeEach(() => {
  rootScope.managers = {
    apiManager: {getAppConfig: async() => ({})},
    appPaymentsManager: {
      getStarsStatus: async() => ({balance: {_: 'starsAmount', amount: Math.floor(balance), nanos: balance % 1 * 1e9}}),
      getStarsTopupOptions: async() => [50, 100, 150].map((stars) => ({
        _: 'starsTopupOption', pFlags: {}, stars, currency: 'USD', amount: stars * 2
      })),
      getPaymentForm: async() => ({_: 'payments.paymentForm'}),
      getStarsSubscriptions: async() => ({subscriptions: [] as any[]}),
      getStarsTransactions: async() => ({history: [] as any[]})
    }
  } as any;
});

afterEach(() => {
  PopupElement.POPUPS.slice().forEach((popup) => popup.destroy());
  document.body.replaceChildren();
});

const title = () => document.querySelector('.popup-stars .popup-stars-intro')?.textContent ?? '';
const packages = () => [...document.querySelectorAll('.popup-stars-option-title > span')].map((span) => span.textContent);

describe('a top-up for a price above the balance', () => {
  const open = async(itemPrice: number, stars: number, purpose = 'reaction') => {
    balance = stars;
    // * the store asks for it once: the next test's is told of
    rootScope.dispatchEventSingle('stars_balance', {balance, ton: false});
    showStarsPopup({itemPrice, purpose});
    await vi.waitFor(() => expect(title()).toContain('Needed'));
  };

  it('offers the package of exactly what is missing, and none smaller', async() => {
    await open(100, 0);

    expect(packages()).toEqual(['+100', '+150']);
  });

  it('names what is missing for paid messages', async() => {
    await open(100, 40, 'paid_messages');

    expect(title()).toBe('60 Stars NeededBuy Stars to send messages.');
  });

  it('counts whole stars of a balance with a fraction', async() => {
    await open(100, 10.5);

    expect(title()).toContain('90');
  });
});

describe('Stars that were bought', () => {
  const buy = async(options: Parameters<typeof showStarsPopup>[0], result: PopupPaymentResult) => {
    toastNew.mockClear();
    checkout.form = undefined;
    showStarsPopup(options);
    await vi.waitFor(() => expect(packages().length).toBeGreaterThan(0));
    document.querySelector<HTMLElement>('.popup-stars-option')!.click();
    await vi.waitFor(() => expect(checkout.form).toBeDefined());
    await pause(0);
    checkout.form!.dispatchEvent('finish', result);
  };

  it('are told of when nothing goes on by itself after them', async() => {
    await buy({}, 'paid');
    expect(toastNew).toHaveBeenCalledWith({langPackKey: 'Stars.TopUp.Acquired', langPackArguments: [50]});
  });

  it('are left to the action they were bought for', async() => {
    const onTopup = vi.fn();
    await buy({onTopup}, 'paid');
    expect(onTopup).toHaveBeenCalledWith(50);
    expect(toastNew).not.toHaveBeenCalled();
  });

  it('are not told of when the payment was called off', async() => {
    await buy({}, 'cancelled');
    expect(toastNew).not.toHaveBeenCalled();
  });
});
