import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';

vi.mock('@lib/apiManagerProxy', () => ({default: {getState: vi.fn(), getAppConfig: vi.fn(), getCacheContext: vi.fn()}}));
vi.mock('@lib/rootScope', () => ({default: {managers: {}, addEventListener: vi.fn(), removeEventListener: vi.fn()}}));

let getBoostsOverviewItems: typeof import('@components/sidebarRight/tabs/boosts')['getBoostsOverviewItems'];
beforeAll(async() => {
  stubBrowserGlobals();
  getBoostsOverviewItems = (await import('@components/sidebarRight/tabs/boosts')).getBoostsOverviewItems;
}, 60_000);

describe('getBoostsOverviewItems', () => {
  const status: any = {_: 'premium.boostsStatus', level: 1, boosts: 3, next_level_boosts: 5};

  it('leaves out the premium audience the server did not send', () => {
    const titles = getBoostsOverviewItems(status).map((item) => item.title);

    expect(titles).toEqual(['BoostsLevel2', 'BoostsExisting', 'BoostsToLevel']);
  });

  it('keeps the premium audience when it is sent', () => {
    const premium_audience = {_: 'statsPercentValue', part: 1, total: 10};

    const items = getBoostsOverviewItems({...status, premium_audience});

    expect(items.map((item) => item.title)).toContain('PremiumSubscribers');
  });
});
