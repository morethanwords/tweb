// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import {render} from 'solid-js/web';
import type {JSX} from 'solid-js';
import pause from '@helpers/schedulers/pause';
import type {AdminLog} from '@appManagers/appChatsManager';
import type {CommittedFilters} from '@components/sidebarRight/tabs/adminRecentActions/filters';
import deferred from '@/tests/helpers/deferred';

type Page = {items: AdminLog[]};

const mocks = vi.hoisted(() => ({
  tab: undefined as any,
  getAdminLogs: vi.fn(),
  // the props of what is on the screen: the list's change along with it
  list: undefined as unknown as {list: AdminLog[], onNearBottom: () => void},
  commit: undefined as unknown as (filters: CommittedFilters | null) => void
}));

vi.mock('solid-transition-group', () => ({
  Transition: (props: {children: JSX.Element}) => props.children
}));
vi.mock('@lib/solidjs/hotReloadGuard', () => ({
  useHotReloadGuard: () => ({
    rootScope: {managers: {appChatsManager: {getAdminLogs: mocks.getAdminLogs}}},
    apiManagerProxy: {isForum: () => false},
    I18n: {format: (key: string) => key}
  })
}));
vi.mock('@components/solidJsTabs/superTabProvider', () => ({useSuperTab: () => [mocks.tab]}));
vi.mock('@stores/appSettings', () => ({setAppSettings: vi.fn()}));
vi.mock('@helpers/liteMode', () => ({default: {isAvailable: () => false}}));
vi.mock('@components/ripple', () => ({default: vi.fn()}));
vi.mock('@components/confirmationPopup', () => ({default: vi.fn()}));
vi.mock('@components/buttonIconTsx', () => ({ButtonIconTsx: (): null => null}));
vi.mock('@components/dynamicVirtualList', () => ({
  DynamicVirtualList: (props: typeof mocks.list): null => {
    mocks.list = props;
    return null;
  }
}));
vi.mock('@components/sidebarRight/tabs/adminRecentActions/expandToggleButton', () => ({ExpandToggleButton: (): null => null}));
vi.mock('@components/sidebarRight/tabs/adminRecentActions/filters', () => ({
  Filters: (props: {onCommit: typeof mocks.commit}): null => {
    mocks.commit = props.onCommit;
    return null;
  }
}));
vi.mock('@components/sidebarRight/tabs/adminRecentActions/logEntriesResolver', () => ({groupToIconMap: {}, resolveLogEntry: vi.fn()}));
vi.mock('@components/sidebarRight/tabs/adminRecentActions/logEntry', () => ({LogEntry: (): null => null}));
vi.mock('@components/sidebarRight/tabs/adminRecentActions/noActionsPlaceholder', () => ({NoActionsPlaceholder: (): null => null}));
vi.mock('@components/sidebarRight/tabs/adminRecentActions/utils', () => ({useParticipantClickHandler: vi.fn()}));

import AdminRecentActionsTab from '@components/sidebarRight/tabs/adminRecentActions';

const page = (...ids: number[]): Page => ({items: ids.map((id) => ({id}) as unknown as AdminLog)});
const shownIds = () => mocks.list.list.map((log) => log.id);

let requests: {offsetId?: number, resolve: (page: Page) => void}[];
let dispose: VoidFunction;

const waitForRequest = (count: number) => vi.waitFor(() => expect(requests.length).toBe(count));

// a filtered log whose next page is on its way while the filter is reset and the whole log is shown
beforeEach(async() => {
  requests = [];
  mocks.getAdminLogs.mockImplementation(({offsetId}: {offsetId?: number}) => {
    const {promise, resolve} = deferred<Page>();
    requests.push({offsetId, resolve});
    return promise;
  });
  mocks.tab = {
    payload: {channelId: 100 as ChatId, isBroadcast: false},
    header: document.body.appendChild(document.createElement('div')),
    content: document.body.appendChild(document.createElement('div')),
    scrollable: {container: document.createElement('div'), updateThumb: vi.fn()}
  };
  dispose = render(() => <AdminRecentActionsTab />, document.body.appendChild(document.createElement('div')));

  mocks.commit({search: 'pinned'});
  requests[1].resolve(page(20, 10));
  await vi.waitFor(() => expect(shownIds()).toEqual([20, 10]));

  mocks.list.onNearBottom();
  await waitForRequest(3);
  expect(requests[2].offsetId).toBe(10);

  mocks.commit(null);
  requests[3].resolve(page(30, 29));
  await vi.waitFor(() => expect(shownIds()).toEqual([30, 29]));
});

afterEach(() => {
  dispose?.();
  document.body.replaceChildren();
});

test('a page of the last filter does not go into the next one\'s log, which goes on from its own last entry', async() => {
  requests[2].resolve(page(8, 5));
  await pause(0);
  expect(shownIds()).toEqual([30, 29]);

  mocks.list.onNearBottom();
  await waitForRequest(5);
  expect(requests[4].offsetId).toBe(29);
  requests[4].resolve(page(28, 27));
  await vi.waitFor(() => expect(shownIds()).toEqual([30, 29, 28, 27]));
});

test('the end of the last filter\'s log is not the end of the next one\'s', async() => {
  requests[2].resolve(page());
  await pause(0);
  mocks.list.onNearBottom();
  await waitForRequest(5);
  expect(requests[4].offsetId).toBe(29);
});
