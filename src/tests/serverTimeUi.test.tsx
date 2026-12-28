// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/langPackKeys';
import {render} from 'solid-js/web';
import type * as PublishTimeFieldModule from '@components/chat/suggestPostPopup/publishTimeField';
import type * as PostsSearch from '@components/sidebarLeft/globalPostsSearch';
import pause from '@helpers/schedulers/pause';
import type {SearchPostsFlood} from '@layer';
import {oneDayInSeconds as DAY, oneHourInSeconds as HOUR} from '@lib/constants';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import {restoreDeviceClock, SERVER_NOW, skewDeviceClock} from '@/tests/helpers/serverClock';

const mocks = vi.hoisted(() => ({
  flood: undefined as SearchPostsFlood | undefined,
  showDatePickerPopup: vi.fn()
}));

vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));
vi.mock('@stores/premium', () => ({default: () => () => true}));
// * jsdom runs no animation: what the crossfade would show is shown at once
vi.mock('@helpers/solid/animations', () => ({default: (props: {children: any}) => props.children}));
vi.mock('@components/popups/datePicker', () => ({default: mocks.showDatePickerPopup}));

let GlobalPostsSearch: typeof PostsSearch.GlobalPostsSearch;
let PublishTimeField: typeof PublishTimeFieldModule.default;

beforeAll(async() => {
  stubBrowserGlobals();
  const [{default: rootScope}, {setAppStateSilent}] = await Promise.all([import('@lib/rootScope'), import('@stores/appState')]);
  setAppStateSilent({appConfig: {}});
  rootScope.managers = {appMessagesManager: {
    checkSearchPostsFlood: async() => mocks.flood,
    getHistory: async(): Promise<never> => {
      throw {type: 'FLOOD_WAIT_60_OR_STARS_10'};
    }
  }} as any;
  [{GlobalPostsSearch}, {default: PublishTimeField}] = await Promise.all([
    import('@components/sidebarLeft/globalPostsSearch'),
    import('@components/chat/suggestPostPopup/publishTimeField')
  ]);
}, 60_000);

afterEach(() => {
  restoreDeviceClock();
  document.body.replaceChildren();
});

describe('global posts search wait on the server\'s clock', () => {
  async function searchButton(wait_till: number, skew: number) {
    mocks.flood = {_: 'searchPostsFlood', pFlags: {}, total_daily: 10, remains: 0, wait_till, stars_amount: 10};
    skewDeviceClock(skew);
    const container = document.createElement('div');
    document.body.append(container);
    render(() => <GlobalPostsSearch query="cats" />, container);
    await vi.waitFor(() => expect(container.querySelector('button')).not.toBeNull());
    await pause(0);
    return container.querySelector('button')!;
  }

  test('counts the wait on the server\'s clock, with the device\'s an hour ahead', async() => {
    const button = await searchButton(SERVER_NOW + HOUR / 2, HOUR);
    expect(button.textContent).toContain('PostsSearch.FreeUnlocksIn');
  });

  test('offers the free search again once the server\'s clock is past the wait, with the device\'s an hour behind', async() => {
    const button = await searchButton(SERVER_NOW - 60, -HOUR);
    expect(button.textContent).not.toContain('PostsSearch.FreeUnlocksIn');
    expect(button.querySelector('[data-key="Search"]')).not.toBeNull();
  });

  test('counts a wait a refused search gave on this device\'s clock, the server\'s set right meanwhile', async() => {
    const button = await searchButton(SERVER_NOW + HOUR / 2, 0);
    button.click();
    await vi.waitFor(() => expect(document.body.querySelector('button')?.textContent).toContain('PostsSearch.FreeUnlocksIn'));

    const {default: rootScope} = await import('@lib/rootScope');
    rootScope.dispatchEventSingle('server_time_offset', 120);
    await pause(1100);
    expect(document.body.querySelector('button')!.textContent).toContain('PostsSearch.FreeUnlocksIn');
  });
});

describe('suggested post publish time picker on the server\'s clock', () => {
  function openPicker() {
    const container = document.createElement('div');
    document.body.append(container);
    const dispose = render(() => <PublishTimeField value={undefined as unknown as number} onChange={() => {}} noTimeLangKey="SuggestedPosts.PublishingTime.Label" />, container);
    (container.firstElementChild as HTMLElement).click();
    dispose();
    return mocks.showDatePickerPopup.mock.lastCall![0];
  }

  test('the earliest time offered is ten minutes ahead by the server\'s clock, with the device\'s an hour behind', () => {
    skewDeviceClock(-HOUR);
    const {minTimeDate, now} = openPicker();
    expect(minTimeDate.getTime() / 1000).toBe(SERVER_NOW + 10 * 60);
    expect(now?.()).toBe(SERVER_NOW * 1000);
  });

  test.each([
    ['31 days unless the server says otherwise', undefined, 31],
    ['as many days as the server says', 10 * DAY, 10]
  ])('any time of the last day offered is within the term: %s', async(_, stars_suggested_post_future_max, days) => {
    const {setAppStateSilent} = await import('@stores/appState');
    setAppStateSilent('appConfig', {stars_suggested_post_future_max});
    try {
      skewDeviceClock(DAY);
      const lastDayEnd = new Date(openPicker().maxDate).setHours(24, 0, 0, 0) / 1000;
      expect(lastDayEnd).toBeLessThanOrEqual(SERVER_NOW + days * DAY);
      expect(lastDayEnd).toBeGreaterThan(SERVER_NOW + (days - 1) * DAY);
    } finally {
      setAppStateSilent('appConfig', {});
    }
  });

  test('the earliest time offered is ten minutes ahead to the millisecond', () => {
    skewDeviceClock(-HOUR);
    vi.setSystemTime((SERVER_NOW - HOUR) * 1000 + 500);
    expect(openPicker().minTimeDate.getTime() / 1000).toBe(SERVER_NOW + 11 * 60);
  });

  test('the picker keeps the server\'s clock to the millisecond', () => {
    skewDeviceClock(-HOUR);
    vi.setSystemTime((SERVER_NOW - HOUR) * 1000 + 500);
    expect(openPicker().now?.()).toBe(SERVER_NOW * 1000 + 500);
  });

  test.each([
    ['the first 1:40, the device\'s an hour behind', Date.UTC(2026, 10, 1, 5, 40), -HOUR, Date.UTC(2026, 10, 1, 5, 50)],
    ['the first 1:49:30, the device\'s an hour behind', Date.UTC(2026, 10, 1, 5, 49, 30), -HOUR, Date.UTC(2026, 10, 1, 7)],
    ['the first 1:55, the device\'s an hour behind', Date.UTC(2026, 10, 1, 5, 55), -HOUR, Date.UTC(2026, 10, 1, 7)],
    ['the second 1:15, the device\'s an hour ahead', Date.UTC(2026, 10, 1, 6, 15), HOUR, Date.UTC(2026, 10, 1, 7)]
  ])('the earliest time offered where the clocks go back, at %s', (_, serverNow, skew, earliest) => {
    const tz = process.env.TZ;
    process.env.TZ = 'America/New_York';
    try {
      skewDeviceClock(skew, serverNow / 1000);
      expect(openPicker().minTimeDate.getTime()).toBe(earliest);
    } finally {
      if(tz === undefined) delete process.env.TZ;
      else process.env.TZ = tz;
    }
  });
});
