// @vitest-environment ./src/tests/domEnv.ts
import {popupElement} from '@/tests/mocks/popupElement';
import '@helpers/peerIdPolyfill';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';

const mocks = vi.hoisted(() => ({
  none: (): any => undefined,
  updateResalePrice: vi.fn(),
  toastNew: vi.fn(),
  toastError: vi.fn()
}));

vi.mock('@components/rowTsx', () => ({default: mocks.none}));
vi.mock('@components/checkboxFieldTsx', () => ({default: mocks.none}));
vi.mock('@components/inputFieldTsx', () => ({InputFieldTsx: mocks.none}));
vi.mock('@components/section', () => ({default: mocks.none}));
vi.mock('@components/stargifts/stargiftPriceInputField', () => ({StarGiftPriceInputField: mocks.none}));
vi.mock('@components/toast', () => ({toastNew: mocks.toastNew}));
vi.mock('@components/toastError', () => ({default: mocks.toastError}));
vi.mock('@components/wrappers/wrapDuration', () => ({
  wrapFormattedDuration: (parts: {type: string, duration: number}[]) => parts.map(({duration, type}) => `${duration} ${type}`).join(' ')
}));
vi.mock('@helpers/solid/i18n', () => ({I18nTsx: mocks.none}));
vi.mock('@lib/langPack', () => ({i18n: mocks.none, default: {format: (key: string) => key}}));
vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));
vi.mock('@lib/rootScope', () => ({default: {
  managers: {
    apiManager: {getAppConfig: async() => ({})},
    appGiftsManager: {updateResalePrice: mocks.updateResalePrice}
  },
  addEventListener: vi.fn(),
  removeEventListener: vi.fn()
}}));

test('a gift that cannot be sold yet says when it can, any other refusal is an error', async() => {
  stubBrowserGlobals();
  const {default: showSellStarGiftPopup} = await import('@components/popups/sellStarGift');
  const gift = {
    raw: {_: 'starGiftUnique', slug: 'a-1', resell_amount: [{_: 'starsAmount', amount: 500, nanos: 0}]},
    saved: {_: 'savedStarGift', pFlags: {}, msg_id: 5},
    isIncoming: true
  } as any;
  await showSellStarGiftPopup({gift, allowUnlist: true});

  mocks.updateResalePrice.mockRejectedValueOnce({type: 'STARGIFT_RESELL_TOO_EARLY_93600'});
  popupElement.footerButton.callback();
  await vi.waitFor(() => expect(mocks.toastNew).toHaveBeenCalledOnce());
  const {langPackKey, langPackArguments} = mocks.toastNew.mock.calls[0][0];
  expect(langPackKey).toBe('StarGiftResaleCooldown');
  expect(langPackArguments[0]).toMatch(/^1 \S+ 2 \S+$/);
  expect(mocks.toastError).not.toHaveBeenCalled();

  const refusal = {type: 'STARGIFT_INVALID'};
  mocks.updateResalePrice.mockRejectedValueOnce(refusal);
  popupElement.footerButton.callback();
  await vi.waitFor(() => expect(mocks.toastError).toHaveBeenCalledOnce());
  expect(mocks.toastError.mock.calls[0][0]).toBe(refusal);
});

test('a gift that cannot be given yet says when it can', async() => {
  mocks.toastNew.mockClear();
  const {toastGiftRefusal} = await import('@components/popups/toastGiftCooldown');
  toastGiftRefusal({type: 'STARGIFT_TRANSFER_TOO_EARLY_7200'} as any, 'transfer', {});
  expect(mocks.toastNew.mock.calls[0][0].langPackKey).toBe('StarGiftTransferCooldown');
});
