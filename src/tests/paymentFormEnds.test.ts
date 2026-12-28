// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import {stubComponentGlobals} from '@/tests/helpers/browserGlobals';
import deferred from '@/tests/helpers/deferred';
import pause from '@helpers/schedulers/pause';

const mocks = vi.hoisted(() => ({
  drawPopups: true,
  toastNew: vi.fn(),
  content: undefined as Promise<{title: HTMLElement, media: HTMLElement}> | undefined,
  pickGift: undefined as ((gift: any) => unknown) | undefined
}));

vi.mock('@components/toast', async(importOriginal) => ({
  ...await importOriginal<typeof import('@components/toast')>(),
  toastNew: mocks.toastNew
}));
vi.mock('@components/popups/stars', async(importOriginal) => ({
  ...await importOriginal<typeof import('@components/popups/stars')>(),
  getStarsTransactionTitleAndMedia: () => mocks.content || Promise.reject(new Error('no picture'))
}));

// * the picture over a Stars form: an image the test's browser cannot decode
vi.mock('@components/popups/starsHero', async(importOriginal) => ({
  ...await importOriginal<typeof import('@components/popups/starsHero')>(),
  createStarsParticles: (): HTMLElement | undefined => undefined
}));

// * what the popups that pay draw around their button
vi.mock('@components/stargifts/transferPreview', () => ({StarGiftTransferPreview: (): any => undefined}));
vi.mock('@components/stargifts/stargiftBackdrop', () => ({StarGiftBackdrop: (): any => undefined}));
vi.mock('@components/popups/floatingStarsBalance', () => ({FloatingStarsBalance: (): any => undefined}));
vi.mock('@components/inputFieldTsx', () => ({InputFieldTsx: (): any => undefined}));
vi.mock('@components/peerTitleTsx', () => ({PeerTitleTsx: (): any => undefined}));
vi.mock('@components/chipTabs', () => ({
  // * the popup measures the tabs as it is scrolled
  ChipTabs: (props: any): any => {
    const element = document.createElement('div');
    props.ref?.(element);
    return element;
  },
  ChipTab: (): any => undefined
}));
vi.mock('@components/chat/bubbles/fakeBubbles', () => ({FakeBubbles: (): any => undefined}));
vi.mock('@components/avatarNew', async(importOriginal) => ({
  ...await importOriginal<typeof import('@components/avatarNew')>(),
  AvatarNewTsx: (): any => undefined
}));
vi.mock('@components/stargifts/stargiftsGrid', () => ({
  StarGiftsGrid: (props: any): any => {
    mocks.pickGift = props.onClick;
    return undefined;
  }
}));
vi.mock('@components/stargifts/profileStore', async(importOriginal) => ({
  ...await importOriginal<typeof import('@components/stargifts/profileStore')>(),
  createProfileGiftsStore: () => [{items: [], loading: false}, {loadNext: async() => {}}]
}));
// * a slide between the pages of a popup that never ends: both pages stay mounted
vi.mock('@components/transitionTsx', () => ({TransitionSliderTsx: (props: any) => props.children}));
vi.mock('@components/wrappers/peerTitle', () => ({default: async() => document.createElement('span')}));
vi.mock('@components/wrappers/sticker', async(importOriginal) => ({
  ...await importOriginal<typeof import('@components/wrappers/sticker')>(),
  default: async() => ({render: Promise.resolve({playOrRestart: () => {}, addEventListener: () => {}})})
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
let rootScope: typeof import('@lib/rootScope')['default'];
let PopupElement: typeof import('@components/popups/indexTsx')['default'];
let showSendGiftPopup: typeof import('@components/popups/sendGift')['default'];

beforeAll(async() => {
  stubComponentGlobals();
  payment = await import('@components/popups/payment');
  showStarsPayPopup = (await import('@components/popups/starsPay')).default;
  rootScope = (await import('@lib/rootScope')).default;
  PopupElement = (await import('@components/popups/indexTsx')).default;
  showSendGiftPopup = (await import('@components/popups/sendGift')).default;
  rootScope.dispatchEvent = rootScope.dispatchEventSingle;
}, 120_000);

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  mocks.toastNew.mockClear();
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
  showStarsPayPopup({paymentForm: starsForm, inputInvoice});

  content.resolve({title: document.createElement('span'), media: document.createElement('div')});
  await vi.waitFor(() => expect(document.querySelector('.popup-stars-pay')).not.toBeNull());

  expect(document.querySelectorAll('.popup-stars-pay')).toHaveLength(1);
  expect(finish).toHaveBeenCalledWith('cancelled');
});

test('a card form taken back before it shows never shows, and ends cancelled; one on screen stays', async() => {
  const shown = cardForm();
  await vi.waitFor(() => expect(document.querySelector('.popup-payment.active')).not.toBeNull());
  shown.cancelIfUnshown?.();
  await pause(50);
  expect(document.querySelector('.popup-payment.active')).not.toBeNull();
  document.body.replaceChildren();

  const form = cardForm();
  const finish = vi.fn();
  form.addEventListener('finish', finish);
  expect(document.querySelector('.popup-payment')).not.toBeNull();
  form.cancelIfUnshown?.();

  await vi.waitFor(() => expect(finish).toHaveBeenCalledWith('cancelled'));
  expect(document.querySelector('.popup-payment.active')).toBeNull();
});

describe.each([
  {currency: 'XTR', method: 'getStarsStatus'},
  {currency: 'TON', method: 'getStarsStatusTon'}
])('a purchase in $currency for which too little is known to be left', ({currency, method}) => {
  const PRICE = 100;
  const showStarsPopup = vi.fn();
  let before: typeof rootScope.managers;
  beforeEach(async() => {
    before = rootScope.managers;
    showStarsPopup.mockClear();
    const {hotReloadGuard} = await import('@lib/solidjs/hotReloadGuardProvider');
    Object.assign(hotReloadGuard, {showStarsPopup});
  });
  afterEach(() => {
    rootScope.managers = before;
  });

  // * `known` is the balance the worker keeps, `server` the one it gets when it asks anew
  function buy(known: number, server: number | Promise<number>, isCancelled?: () => boolean) {
    mocks.content = Promise.resolve({title: document.createElement('span'), media: document.createElement('div')});
    const getStatus = vi.fn(async(overwrite?: boolean) => {
      if(overwrite) known = await server;
      return {balance: {_: currency === 'TON' ? 'starsTonAmount' : 'starsAmount', amount: known, nanos: 0}};
    });
    const sendStarsForm = vi.fn(async() => ({}));
    rootScope.managers = {appPaymentsManager: {[method]: getStatus, sendStarsForm}} as any;

    const finish = vi.fn();
    const handle = showStarsPayPopup({
      paymentForm: {...starsForm, form_id: '5', invoice: {currency, prices: [{_: 'labeledPrice', label: '', amount: PRICE}]}},
      inputInvoice,
      noShowIfStars: true,
      isCancelled
    });
    handle.addEventListener('finish', finish);
    return {finish, getStatus, sendStarsForm};
  }

  test('goes through when more was bought on another device', async() => {
    const {finish, sendStarsForm} = buy(PRICE - 1, PRICE);
    await vi.waitFor(() => expect(finish).toHaveBeenCalledWith('paid'));

    expect(sendStarsForm.mock.calls).toEqual([[inputInvoice, '5']]);
    expect(showStarsPopup).not.toHaveBeenCalled();
  });

  test('offers a top-up when the server has no more either, for what is missing from its balance', async() => {
    const {default: useStars} = await import('@stores/stars');
    const {sendStarsForm} = buy(PRICE - 1, PRICE - 1);
    const stars = useStars(currency === 'TON');
    await vi.waitFor(() => expect(showStarsPopup).toHaveBeenCalledOnce());
    expect(sendStarsForm).not.toHaveBeenCalled();

    rootScope.dispatchEventSingle('stars_balance', {balance: 1, ton: currency === 'TON'});
    expect(Number(stars())).toBe(1);
    buy(1, PRICE - 2);
    await vi.waitFor(() => expect(showStarsPopup).toHaveBeenCalledTimes(2));
    expect(Number(stars())).toBe(PRICE - 2);
  });

  test('is not paid when it was taken back while the balance was asked for', async() => {
    const server = deferred<number>();
    let cancelled = false;
    const {finish, getStatus, sendStarsForm} = buy(PRICE - 1, server.promise, () => cancelled);
    await vi.waitFor(() => expect(getStatus).toHaveBeenCalledWith(true));
    cancelled = true;
    server.resolve(PRICE);
    await vi.waitFor(() => expect(finish).toHaveBeenCalledWith('cancelled'));

    expect(sendStarsForm).not.toHaveBeenCalled();
    expect(showStarsPopup).not.toHaveBeenCalled();
  });
});

test('an invoice of a subscription says it is paid every month', async() => {
  const title = document.createElement('span');
  mocks.content = Promise.resolve({title, media: document.createElement('div')});
  showStarsPayPopup({
    paymentForm: {...starsForm, title: 'Gold plan', invoice: {...starsForm.invoice, subscription_period: 2592000}},
    inputInvoice
  });

  await vi.waitFor(() => expect(document.querySelector('.popup-stars-pay')).not.toBeNull());
  const popup = document.querySelector('.popup-stars-pay')!;
  expect(popup.textContent).toContain('Stars.Subscribe.BotDescription');
  expect(popup.textContent).not.toContain('StarsConfirmPurchaseTitle');
});

test('a subscription that has ended is bought anew by its link, not cancelled', async() => {
  const {hotReloadGuard} = await import('@lib/solidjs/hotReloadGuardProvider');
  const openUrl = vi.fn();
  Object.assign(hotReloadGuard, {appImManager: {openUrl}});
  mocks.content = Promise.resolve({title: document.createElement('span'), media: document.createElement('div')});
  showStarsPayPopup({
    subscription: {
      _: 'starsSubscription',
      id: 's',
      pFlags: {},
      peer: {_: 'peerUser', user_id: 777},
      title: 'Gold plan',
      invoice_slug: 'gold',
      until_date: 1,
      pricing: {_: 'starsSubscriptionPricing', period: 2592000, amount: 10}
    }
  });

  await vi.waitFor(() => expect(document.querySelector('.popup-stars-pay')).not.toBeNull());
  const button = [...document.querySelectorAll<HTMLButtonElement>('.popup-stars-pay button')]
  .find((button) => button.textContent!.includes('Stars.Subscription.Renew'))!;
  button.click();

  await vi.waitFor(() => expect(openUrl).toHaveBeenCalledWith('https://t.me/$gold'));
});

describe('a payment made with no window of its own', () => {
  const recipientId = (5 as UserId).toPeerId(false);
  const uniqueGift = {_: 'starGiftUnique', slug: 'gift-1', title: 'Gift', num: 1, pFlags: {}};
  const input = {_: 'inputSavedStarGiftUser', msg_id: 1};
  const gifts = ['1', '2'].map((id) => ({type: 'stargift', raw: {_: 'starGift', id, stars: 100, pFlags: {}}}));
  let originalManagers: typeof rootScope.managers;
  let form: ReturnType<typeof deferred<any>>;
  let balance: ReturnType<typeof deferred<any>>;
  let getPaymentForm: ReturnType<typeof vi.fn>;
  let getStarsStatus: ReturnType<typeof vi.fn>;
  let sendStarsForm: ReturnType<typeof vi.fn>;

  beforeEach(async() => {
    form = deferred();
    balance = deferred();
    getPaymentForm = vi.fn().mockReturnValue(form.promise);
    getStarsStatus = vi.fn().mockReturnValue(balance.promise);
    sendStarsForm = vi.fn().mockResolvedValue(undefined);
    mocks.content = Promise.resolve({title: document.createElement('span'), media: document.createElement('div')});
    originalManagers = rootScope.managers;
    rootScope.managers = {
      appPaymentsManager: {getPaymentForm, getStarsStatus, sendStarsForm},
      appPeersManager: {
        getInputPeerById: async() => ({_: 'inputPeerSelf'}),
        getPeer: async() => ({_: 'user', id: 5, first_name: 'Name', pFlags: {}})
      },
      appPromoManager: {isCachedBirthdayNearby: async() => false},
      appProfileManager: {getProfile: async(): Promise<undefined> => undefined},
      appGiftsManager: {
        getPremiumGiftOptions: async(): Promise<any[]> => [],
        getStarGiftOptions: async() => gifts,
        getUpgradePreview: async() => ({
          models: [{document: {}}],
          backdrops: [{}],
          patterns: [{document: {}}],
          next_prices: [{date: 0, upgrade_stars: 100}]
        })
      }
    } as any;
    (await import('@stores/appState')).setAppStateSilent({appConfig: {}});
  });

  afterEach(() => {
    closeAll();
    rootScope.managers = originalManagers;
  });

  const answerForm = () => form.resolve({...starsForm, form_id: '1'});
  const answerBalance = () => balance.resolve({balance: {_: 'starsAmount', amount: '1000', nanos: 0}});
  const closeAll = () => PopupElement.POPUPS.slice().forEach((popup) => popup.destroy());

  const openSendGift = async() => {
    await showSendGiftPopup({peerId: recipientId});
    await mocks.pickGift!(gifts[0]);
  };

  const openers: [string, () => Promise<unknown>][] = [
    ['the purchase of a gift on resale', async() => {
      (await import('@components/popups/buyResaleGift')).default({
        recipientId,
        gift: {type: 'stargift', raw: uniqueGift, resellPriceStars: 100} as any
      });
    }],
    ['the paid transfer of a gift', async() => {
      void (await import('@components/popups/transferStarGift')).default(
        {type: 'stargift', raw: uniqueGift, input, saved: {transfer_stars: 100}} as any,
        recipientId
      );
    }],
    ['the upgrade of a gift', async() => {
      await (await import('@components/popups/starGiftUpgrade')).default({
        gift: {type: 'stargift', raw: {_: 'starGift', id: '1'}, input, saved: {msg_id: 1}} as any
      });
    }],
    ['the upgrade of a gift paid for its owner', async() => {
      await (await import('@components/popups/starGiftUpgrade')).default({
        gift: {type: 'stargift', raw: {_: 'starGift', id: '1'}, saved: {prepaid_upgrade_hash: 'hash'}} as any,
        descriptionForPeerId: recipientId
      });
    }],
    ['a gift sent to a user', openSendGift]
  ];

  // * up to the payment form being asked for
  const press = async(open: () => Promise<unknown>) => {
    await open();
    const button = await vi.waitFor(() => {
      const button = document.querySelector<HTMLElement>('.popup-button, .btn-color-primary');
      expect(button).not.toBeNull();
      return button!;
    });
    button.click();
    await vi.waitFor(() => expect(getPaymentForm).toHaveBeenCalledTimes(1));
    return button;
  };

  test.each(openers)('%s is paid, its popup left alone', async(_name, open) => {
    await press(open);
    answerForm();
    await vi.waitFor(() => expect(getStarsStatus).toHaveBeenCalled());
    // * the transfer's popup closes by itself once its payment is under way
    await pause(20);
    answerBalance();

    await vi.waitFor(() => expect(sendStarsForm).toHaveBeenCalledTimes(1));
  });

  test.each(openers)('%s is not paid once its popup was closed while the form was on its way', async(_name, open) => {
    await press(open);
    closeAll();
    answerForm();
    answerBalance();
    await pause(50);

    expect(sendStarsForm).not.toHaveBeenCalled();
    expect(mocks.toastNew.mock.calls).toEqual([[{langPackKey: 'PaymentCancelled'}]]);
  });

  test('a gift is not sent once its page was left while the form was on its way', async() => {
    const button = await press(openSendGift);
    button.parentElement!.querySelector<HTMLElement>('.btn-icon')!.click();
    answerForm();
    answerBalance();
    await pause(50);

    expect(sendStarsForm).not.toHaveBeenCalled();
    expect(mocks.toastNew.mock.calls).toEqual([[{langPackKey: 'PaymentCancelled'}]]);
  });

  test('a gift left for another one is not sent by the other\'s page, which sends its own', async() => {
    const button = await press(openSendGift);
    button.parentElement!.querySelector<HTMLElement>('.btn-icon')!.click();
    await mocks.pickGift!(gifts[1]);
    answerForm();
    answerBalance();
    await pause(50);
    expect(sendStarsForm).not.toHaveBeenCalled();

    button.click();
    await vi.waitFor(() => expect(sendStarsForm).toHaveBeenCalledTimes(1));
    expect(sendStarsForm.mock.calls[0][0].gift_id).toBe('2');
  });

  test('is paid with no question when it costs less than agreed', async() => {
    answerForm();
    answerBalance();
    await payment.createPaymentPopup({inputInvoice, noShowIfStars: true, expectedPrice: {amount: 1e6, currency: 'XTR'}});

    await vi.waitFor(() => expect(sendStarsForm).toHaveBeenCalledTimes(1));
    expect(document.querySelector('.popup-confirmation')).toBeNull();
  });

  test('is not paid by a form of several prices, though the first is no higher than agreed', async() => {
    getPaymentForm.mockResolvedValue({...starsForm, form_id: '5001', invoice: {...starsForm.invoice, prices: [100, 50].map((amount) => ({_: 'labeledPrice', label: '', amount}))}});
    answerBalance();
    const popup = await payment.createPaymentPopup({inputInvoice, noShowIfStars: true, expectedPrice: {amount: 100, currency: 'XTR'}});
    const finish = vi.fn();
    popup.addEventListener('finish', finish);

    await vi.waitFor(() => expect(finish).toHaveBeenCalledWith('failed'));
    expect(sendStarsForm).not.toHaveBeenCalled();
  });

  test('is not asked about at a new price once its opener was closed while its picture loaded', async() => {
    const content = deferred<{title: HTMLElement, media: HTMLElement}>();
    mocks.content = content.promise;
    let closed = false;
    answerForm();
    const popup = await payment.createPaymentPopup({
      inputInvoice,
      noShowIfStars: true,
      expectedPrice: {amount: 1, currency: 'XTR'},
      isCancelled: () => closed
    });
    const finish = vi.fn();
    popup.addEventListener('finish', finish);
    closed = true;
    content.resolve({title: document.createElement('span'), media: document.createElement('div')});

    await vi.waitFor(() => expect(finish).toHaveBeenCalledWith('cancelled'));
    expect(document.querySelector('.popup-confirmation')).toBeNull();
    expect(getStarsStatus).not.toHaveBeenCalled();
    expect(mocks.toastNew.mock.calls).toEqual([[{langPackKey: 'PaymentCancelled'}]]);
  });

  test('is not sent, and ends cancelled, once its opener was closed while the balance was on its way', async() => {
    let closed = false;
    answerForm();
    const popup = await payment.createPaymentPopup({inputInvoice, noShowIfStars: true, isCancelled: () => closed});
    const finish = vi.fn();
    popup.addEventListener('finish', finish);
    await vi.waitFor(() => expect(getStarsStatus).toHaveBeenCalled());
    closed = true;
    answerBalance();

    await vi.waitFor(() => expect(finish).toHaveBeenCalledWith('cancelled'));
    expect(sendStarsForm).not.toHaveBeenCalled();
  });

  test.each(['BALANCE_TOO_LOW', 'FORM_EXPIRED'])('refused as %s after its opener was closed, it asks for nothing more', async(type) => {
    const {hotReloadGuard} = await import('@lib/solidjs/hotReloadGuardProvider');
    const showStarsPopup = vi.fn();
    Object.assign(hotReloadGuard, {showStarsPopup});
    const refusal = deferred<void>();
    sendStarsForm.mockReturnValue(refusal.promise);
    let closed = false;
    answerForm();
    answerBalance();
    const popup = await payment.createPaymentPopup({inputInvoice, noShowIfStars: true, isCancelled: () => closed});
    const finish = vi.fn();
    popup.addEventListener('finish', finish);
    await vi.waitFor(() => expect(sendStarsForm).toHaveBeenCalledTimes(1));
    closed = true;
    refusal.reject({type});

    await vi.waitFor(() => expect(finish).toHaveBeenCalledTimes(1));
    expect(showStarsPopup).not.toHaveBeenCalled();
    expect(getPaymentForm).toHaveBeenCalledTimes(1);
  });
});
