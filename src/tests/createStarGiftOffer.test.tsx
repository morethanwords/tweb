import {popupElement} from '@/tests/mocks/popupElement';
import {JSX} from 'solid-js';
import {describe, expect, it, vi, beforeAll, beforeEach} from 'vitest';
import '@helpers/peerIdPolyfill';
import deferred from '@/tests/helpers/deferred';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';

const mocks = vi.hoisted(() => ({
  // * a part of the form that draws nothing here
  none: (): any => undefined,
  price: undefined as any,
  tabs: undefined as any,
  createGiftOffer: vi.fn(),
  showStarsPopup: vi.fn(),
  toastError: vi.fn(),
  // * a localized line: what it says is read from its props
  i18n: vi.fn((): any => undefined)
}));

vi.mock('@components/rowTsx', () => ({default: mocks.none}));
vi.mock('@components/checkboxFieldTsx', () => ({default: mocks.none}));
vi.mock('@components/inputFieldTsx', () => ({InputFieldTsx: mocks.none}));
vi.mock('@components/section', () => ({default: (props: {children?: JSX.Element}) => props.children}));
vi.mock('@components/chipTabs', () => ({
  ChipTabs: (props: any): JSX.Element => {
    mocks.tabs = props;
    return undefined;
  },
  ChipTab: mocks.none
}));
vi.mock('@components/stargifts/stargiftPriceInputField', () => ({
  StarGiftPriceInputField: (props: any): JSX.Element => {
    mocks.price = props;
    return undefined;
  }
}));
vi.mock('@components/sidebarLeft/tabs/passcodeLock/inlineSelect', () => ({default: mocks.none}));
vi.mock('@components/peerTitleTsx', () => ({PeerTitleTsx: mocks.none}));
vi.mock('@components/wrappers/peerTitle', () => ({default: async(): Promise<string> => 'owner'}));
vi.mock('@components/popups/floatingStarsBalance', () => ({FloatingStarsBalance: mocks.none}));
vi.mock('@components/toastError', () => ({default: mocks.toastError}));
vi.mock('@helpers/solid/i18n', () => ({I18nTsx: mocks.i18n}));
vi.mock('@lib/langPack', () => ({i18n: mocks.none, default: {format: (key: string) => key}}));
vi.mock('@stores/appState', () => ({
  useAppConfig: () => ({
    stars_stargift_resale_amount_max: 100000,
    stars_usd_sell_rate_x1000: 1000,
    ton_usd_rate: 1,
    ton_stargift_resale_amount_min: '2223900000',
    ton_stargift_resale_amount_max: '1000000000000'
  })
}));
vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));
vi.mock('@lib/rootScope', () => ({
  default: {managers: {appGiftsManager: {createGiftOffer: mocks.createGiftOffer}}, addEventListener: vi.fn(), removeEventListener: vi.fn()}
}));
vi.mock('@lib/solidjs/hotReloadGuardProvider', () => ({hotReloadGuard: {showStarsPopup: mocks.showStarsPopup}}));

stubBrowserGlobals();
let showCreateStarGiftOfferPopup: typeof import('@components/popups/createStarGiftOffer').showCreateStarGiftOfferPopup;
beforeAll(async() => {
  ({showCreateStarGiftOfferPopup} = await import('@components/popups/createStarGiftOffer'));
});

const gift = {raw: {_: 'starGiftUnique', slug: 'a-1', offer_min_stars: 10, owner_id: {_: 'peerUser', user_id: 5}}} as any;

async function open(onFinish = vi.fn()) {
  await showCreateStarGiftOfferPopup({gift, onFinish});
  return onFinish;
}

// * an offer of 100 Stars the balance is short of: what its press gave, and the top-up's retry
async function failForBalance() {
  const onFinish = await open();
  mocks.price.onValueChange('100');
  mocks.createGiftOffer.mockRejectedValueOnce({type: 'BALANCE_TOO_LOW'});
  const pressed = await popupElement.footerButton.callback();
  return {onFinish, pressed, onTopup: mocks.showStarsPopup.mock.calls[0][0].onTopup as () => Promise<void>};
}

// * the same, with the top-up done and its retry on its way until the test answers it
async function retryOnItsWay() {
  const {onFinish, onTopup} = await failForBalance();
  const offer = deferred();
  mocks.createGiftOffer.mockReturnValueOnce(offer.promise);
  return {onFinish, offer, retry: onTopup()};
}

beforeEach(() => {
  mocks.createGiftOffer.mockReset();
  mocks.showStarsPopup.mockReset();
  mocks.toastError.mockReset();
});

describe('the offer for a gift', () => {
  it('says the smallest amount in TON as it is, not rounded down below it', async() => {
    await open();
    mocks.tabs.onChange('ton');
    mocks.price.onValueChange('2.01');

    expect(mocks.price.errorLabelOptions).toEqual(['2.2239']);
  });

  it('names on its button the amount in TON as it is sent, to the last of its decimals', async() => {
    await open();
    mocks.tabs.onChange('ton');
    mocks.price.onValueChange('2.2239');
    void popupElement.footerButton.children; // * its label, drawn as the button would draw it
    const label = mocks.i18n.mock.calls.map(([props]: any[]) => props).filter((props: any) => props.key === 'StarGiftOffer.CreateOfferSubmit').pop();

    expect((label.args[0] as HTMLElement).textContent).toContain('2.2239');
  });

  it('is not closed by an error but a lack of Stars, and is not reported as cancelled', async() => {
    const onFinish = await open();
    mocks.price.onValueChange('100');
    mocks.createGiftOffer.mockRejectedValue({type: 'OFFER_FAILED'});

    expect(await popupElement.footerButton.callback()).toBe(false);
    expect(mocks.toastError).toHaveBeenCalled();
    expect(onFinish).not.toHaveBeenCalled();
  });

  it('sends again from the open popup after a top-up and closes it', async() => {
    const {onFinish, onTopup, pressed} = await failForBalance();
    mocks.createGiftOffer.mockResolvedValueOnce(undefined);

    expect(pressed).toBe(false);
    expect(mocks.showStarsPopup).toHaveBeenCalledTimes(1);
    expect(popupElement.props.show).toBe(true);

    await onTopup();
    expect(mocks.createGiftOffer).toHaveBeenCalledTimes(2);
    expect(onFinish).toHaveBeenCalledWith('created');
    expect(popupElement.props.show).toBe(false);
  });
});

describe('the offer for a gift, sent again after a top-up', () => {
  it('is not sent twice while the retry is on its way', async() => {
    const {offer, retry} = await retryOnItsWay();
    expect(await popupElement.footerButton.callback()).toBe(false);
    offer.resolve();
    await retry;

    expect(mocks.createGiftOffer).toHaveBeenCalledTimes(2);
  });

  it('is not sent once the popup was closed meanwhile', async() => {
    const {onFinish, onTopup} = await failForBalance();
    popupElement.props.onClose();

    await onTopup();

    expect(mocks.createGiftOffer).toHaveBeenCalledTimes(1);
    expect(onFinish).toHaveBeenCalledWith('cancel');
    expect(onFinish).not.toHaveBeenCalledWith('created');
  });

  it('is not sent again once it went, whatever asks for it', async() => {
    const {onTopup} = await failForBalance();
    mocks.createGiftOffer.mockResolvedValueOnce(undefined);
    await onTopup();

    expect(await popupElement.footerButton.callback()).toBe(false);
    await onTopup();

    expect(mocks.createGiftOffer).toHaveBeenCalledTimes(2);
  });

  it('is not sent once the form was changed meanwhile', async() => {
    const {onFinish, onTopup} = await failForBalance();
    mocks.price.onValueChange('200');

    await onTopup();

    expect(mocks.createGiftOffer).toHaveBeenCalledTimes(1);
    expect(onFinish).not.toHaveBeenCalled();
  });

  it('closed while it is on its way is reported as made once it went, not as cancelled', async() => {
    const {onFinish, offer, retry} = await retryOnItsWay();
    popupElement.props.onClose();
    offer.resolve();
    await retry;

    expect(onFinish.mock.calls).toEqual([['created']]);
  });

  it('closed while it is on its way is reported as cancelled once it failed', async() => {
    const {onFinish, offer, retry} = await retryOnItsWay();
    popupElement.props.onClose();
    offer.reject({type: 'OFFER_FAILED'});
    await retry;

    expect(onFinish.mock.calls).toEqual([['cancel']]);
  });
});

describe('the top-up the offer for a gift asks for', () => {
  const hides: Array<ReturnType<typeof vi.fn>> = [];
  beforeEach(() => {
    hides.length = 0;
    mocks.showStarsPopup.mockImplementation(() => {
      const hide = vi.fn();
      hides.push(hide);
      return {hide};
    });
  });

  it('goes with the form', async() => {
    await failForBalance();
    popupElement.props.onClose();

    expect(hides[0]).toHaveBeenCalled();
  });

  it('goes once the form holds another offer', async() => {
    await failForBalance();
    mocks.price.onValueChange('200');

    expect(hides[0]).toHaveBeenCalled();
  });

  it('stays while the form holds the same offer, written another way', async() => {
    await failForBalance();
    mocks.price.onValueChange('0100');

    expect(hides[0]).not.toHaveBeenCalled();
  });

  it('is one at a time: pressed again while it loads, the new one takes its place', async() => {
    await failForBalance();
    mocks.createGiftOffer.mockRejectedValueOnce({type: 'BALANCE_TOO_LOW'});
    await popupElement.footerButton.callback();

    expect(hides).toHaveLength(2);
    expect(hides[0]).toHaveBeenCalled();
    expect(hides[1]).not.toHaveBeenCalled();
  });

  it('goes as soon as the offer is pressed again, before that press is answered', async() => {
    await failForBalance();
    mocks.createGiftOffer.mockReturnValueOnce(new Promise(() => {}));
    void popupElement.footerButton.callback();

    expect(hides[0]).toHaveBeenCalled();
  });

  // * the chooser closed while its checkout was on its way, which then was paid: the offer is not sent unasked
  it('sends nothing once it was dismissed, even topped up after', async() => {
    const {onTopup} = await failForBalance();
    mocks.showStarsPopup.mock.calls[0][0].onCancel?.();
    await onTopup();

    expect(mocks.createGiftOffer).toHaveBeenCalledTimes(1);
  });

  it('sends nothing once another took its place; the one that did sends', async() => {
    const {onTopup} = await failForBalance();
    mocks.createGiftOffer.mockRejectedValueOnce({type: 'BALANCE_TOO_LOW'});
    await popupElement.footerButton.callback();
    await onTopup();
    expect(mocks.createGiftOffer).toHaveBeenCalledTimes(2);

    mocks.createGiftOffer.mockResolvedValueOnce(undefined);
    await mocks.showStarsPopup.mock.calls[1][0].onTopup();
    expect(mocks.createGiftOffer).toHaveBeenCalledTimes(3);
  });

  it('leaves the button busy while its retry is on its way', async() => {
    const {offer, retry} = await retryOnItsWay();
    expect(popupElement.footerButton.pending).toBe(true);
    expect(popupElement.footerButton.disabled).toBe(true);
    offer.reject({type: 'OFFER_FAILED'});
    await retry;

    expect(popupElement.footerButton.pending).toBe(false);
    expect(popupElement.footerButton.disabled).toBe(false);
  });
});

describe('the offer for a gift, short of Stars', () => {
  // * the form changed while the offer was on its way: what it shows now was not sent, so nothing is topped up for it
  it('asks for no top-up for an offer the form no longer shows', async() => {
    await open();
    mocks.price.onValueChange('100');
    const offer = deferred();
    mocks.createGiftOffer.mockReturnValueOnce(offer.promise);

    const sent = popupElement.footerButton.callback();
    mocks.price.onValueChange('200');
    offer.reject({type: 'BALANCE_TOO_LOW'});

    expect(await sent).toBe(false);
    expect(mocks.showStarsPopup).not.toHaveBeenCalled();
  });
});
