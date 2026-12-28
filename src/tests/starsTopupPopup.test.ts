// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import {stubComponentGlobals} from '@/tests/helpers/browserGlobals';

// * the 3D star needs WebGL
vi.mock('@components/popups/starsHero', () => ({
  default: (): any => undefined,
  createStarsParticles: async(): Promise<undefined> => undefined
}));
// * the transactions under the packages
vi.mock('@components/tabs', () => ({default: {Simple: (): any => undefined}}));

let showStarsPopup: typeof import('@components/popups/stars')['default'];
let rootScope: typeof import('@lib/rootScope')['default'];
let PopupElement: typeof import('@components/popups/indexTsx')['default'];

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
      getStarsStatus: async() => ({balance: {_: 'starsAmount', amount: 0, nanos: 0}}),
      getStarsTopupOptions: async() => [50, 100, 150].map((stars) => ({
        _: 'starsTopupOption', pFlags: {}, stars, currency: 'USD', amount: stars * 2
      })),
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
  const open = async(itemPrice: number, balance: number) => {
    rootScope.dispatchEventSingle('stars_balance', {balance, ton: false});
    showStarsPopup({itemPrice, purpose: 'reaction'});
    await vi.waitFor(() => expect(title()).toContain('Needed'));
  };

  it('offers the package of exactly what is missing, and none smaller', async() => {
    await open(100, 0);

    expect(packages()).toEqual(['+100', '+150']);
  });
});
