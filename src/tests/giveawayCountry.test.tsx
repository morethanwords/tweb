import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';

const mocks = vi.hoisted(() => ({
  countriesList: [{iso2: 'PL', name: 'Poland', default_name: 'Poland'}] as any[]
}));

vi.mock('@lib/apiManagerProxy', () => ({default: {getState: vi.fn(), getAppConfig: vi.fn(), getCacheContext: vi.fn()}}));
vi.mock('@lib/rootScope', () => ({default: {managers: {}, addEventListener: vi.fn(), removeEventListener: vi.fn()}}));
vi.mock('@lib/appImManager', () => ({default: {}}));
vi.mock('@components/appSelectPeers', () => ({default: {renderEntity: vi.fn()}}));
vi.mock('@components/confirmationPopup', () => ({default: vi.fn()}));
vi.mock('@components/popups/giftLink', () => ({default: vi.fn()}));
vi.mock('@components/peerColors', () => ({setPeerColorToElement: vi.fn()}));
vi.mock('@components/wrappers/localSticker', () => ({default: vi.fn(async() => ({container: document.createElement('div'), promise: Promise.resolve()}))}));
vi.mock('@components/wrappers/peerTitle', () => ({default: vi.fn()}));
vi.mock('@lib/langPack', () => ({
  default: {
    countriesList: mocks.countriesList,
    format: (key: string) => key,
    IntlDateElement: class {
      element = document.createElement('span');
    }
  },
  i18n: (key: string, args?: any[]) => {
    const span = document.createElement('span');
    span.textContent = key;
    args?.forEach((arg) => arg instanceof Node && span.append(arg));
    return span;
  },
  join: (elements: any[]) => {
    const fragment = document.createDocumentFragment();
    fragment.append(...elements);
    return fragment;
  }
}));

let Giveaway: typeof import('@components/chat/giveaway')['default'];
beforeAll(async() => {
  stubBrowserGlobals();
  Giveaway = (await import('@components/chat/giveaway')).default;
}, 60_000);

describe('Giveaway bubble', () => {
  it('renders a country the client does not know', () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const giveaway: any = {
      _: 'messageMediaGiveaway',
      pFlags: {},
      channels: [],
      quantity: 1,
      months: 3,
      until_date: 2000000000,
      countries_iso2: ['PL', 'ZZ']
    };

    let element: HTMLElement;
    let error: unknown;
    try {
      element = Giveaway({giveaway, loadPromises: []}) as HTMLElement;
    } catch(err) {
      error = err;
    }

    expect(error).toBeUndefined();
    expect(logged).not.toHaveBeenCalled();

    const countries = Array.from(element.querySelectorAll('.bubble-giveaway-country')).map((el) => el.textContent);
    expect(countries).toHaveLength(2);
    expect(countries[0]).toContain('Poland');
    expect(countries[1]).toBe('ZZ');
  });
});
