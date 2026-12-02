// * The paid global posts search tells how long until the free searches come back, by the date the server gave
// * (`wait_till`, a date of the server's): counted on the server's clock, and once it is past the free search is back,
// * whatever this device's clock says. A wait a refused search gives is a period, counted on this device's clock.

import '@/tests/mocks/langPackKeys';
import {render} from 'solid-js/web';
import type {SearchPostsFlood} from '@layer';
import type * as PostsSearch from '@components/sidebarLeft/globalPostsSearch';
import {SERVER_NOW, restoreDeviceClock, skewDeviceClock} from '@/tests/helpers/serverClock';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import {oneHourInSeconds as HOUR} from '@lib/constants';
import pause from '@helpers/schedulers/pause';

const mocks = vi.hoisted(() => ({flood: undefined as SearchPostsFlood}));

vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));
vi.mock('@stores/premium', () => ({default: () => () => true}));
// * jsdom runs no animation: what the crossfade would show is shown at once
vi.mock('@helpers/solid/animations', () => ({default: (props: {children: any}) => props.children}));

let GlobalPostsSearch: typeof PostsSearch.GlobalPostsSearch;
beforeAll(async() => {
  stubBrowserGlobals();
  const {default: rootScope} = await import('@lib/rootScope');
  rootScope.managers = {appMessagesManager: {
    checkSearchPostsFlood: async() => mocks.flood,
    // * the paid search refused: only after a while, or for Stars
    getHistory: async(): Promise<never> => {
      throw {type: 'FLOOD_WAIT_60_OR_STARS_10'};
    }
  }} as any;
  ({GlobalPostsSearch} = await import('@components/sidebarLeft/globalPostsSearch'));
}, 60_000);

afterEach(() => {
  restoreDeviceClock();
  document.body.replaceChildren();
});

/** The button under the query, the device's clock `skew` seconds off the server's */
async function searchButton(wait_till: number, skew: number) {
  mocks.flood = {_: 'searchPostsFlood', pFlags: {}, total_daily: 10, remains: 0, wait_till, stars_amount: 10};
  skewDeviceClock(skew);
  const container = document.createElement('div');
  document.body.append(container);
  render(() => <GlobalPostsSearch query="cats" />, container);
  await vi.waitFor(() => expect(container.querySelector('button')).not.toBeNull());
  await pause(0);
  return container.querySelector('button');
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

  // * a minute to wait; the server's clock turns out two minutes ahead
  const {default: rootScope} = await import('@lib/rootScope');
  rootScope.dispatchEventSingle('server_time_offset', 120);
  await pause(1100);
  expect(document.body.querySelector('button').textContent).toContain('PostsSearch.FreeUnlocksIn');
});
