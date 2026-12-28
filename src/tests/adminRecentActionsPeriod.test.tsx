// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import {render} from 'solid-js/web';
import type {JSX} from 'solid-js';
import type {AdminLog} from '@appManagers/appChatsManager';
import type {CommittedFilters} from '@components/sidebarRight/tabs/adminRecentActions/filters';
import {installLocalStrings} from '@/tests/helpers/localLangPack';

const mocks = vi.hoisted(() => ({
  tab: undefined as any,
  getAdminLogs: vi.fn(),
  commit: undefined as unknown as (filters: CommittedFilters | null) => void
}));

// * no workers to start for what only lays text out
vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));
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
vi.mock('@components/buttonIconTsx', () => ({ButtonIconTsx: (): null => null}));
vi.mock('@components/dynamicVirtualList', () => ({
  DynamicVirtualList: (props: {list: AdminLog[]}) => <div class="log">{props.list.length}</div>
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
vi.mock('@components/sidebarRight/tabs/adminRecentActions/noActionsPlaceholder', () => ({
  NoActionsPlaceholder: () => <div class="placeholder" />
}));
vi.mock('@components/sidebarRight/tabs/adminRecentActions/utils', () => ({useParticipantClickHandler: vi.fn()}));

import AdminRecentActionsTab from '@components/sidebarRight/tabs/adminRecentActions';

let root: HTMLElement;
let dispose: VoidFunction;

const open = (isBroadcast: boolean, count: number) => {
  mocks.getAdminLogs.mockImplementation(async() => ({
    items: Array.from({length: count}, (_, idx) => ({id: count - idx}) as unknown as AdminLog)
  }));
  mocks.tab = {
    payload: {channelId: 100 as ChatId, isBroadcast},
    header: document.body.appendChild(document.createElement('div')),
    content: document.body.appendChild(document.createElement('div')),
    scrollable: {container: document.createElement('div'), updateThumb: vi.fn()}
  };
  root = document.body.appendChild(document.createElement('div'));
  dispose = render(() => <AdminRecentActionsTab />, root);
};

const waitFor = (selector: string) => vi.waitFor(() => expect(root.querySelector(selector)).not.toBeNull());

beforeAll(() => installLocalStrings());

afterEach(() => {
  dispose?.();
  document.body.replaceChildren();
  vi.clearAllMocks();
});

test.each([
  [false, 'This is a list of all service actions taken by the group\'s members and admins in the last 48 hours.'],
  [true, 'This is a list of all service actions taken by the channel\'s admins in the last 48 hours.']
])('a log with entries says after them how far back it goes (a channel: %s)', async(isBroadcast, text) => {
  open(isBroadcast, 2);
  await waitFor('.log');
  const log = root.querySelector('.log')!;
  expect(root.textContent).toContain(text);
  expect(log.nextElementSibling?.textContent).toBe(text);
});

test('a filtered log is not called a list of all actions', async() => {
  open(false, 2);
  await waitFor('.log');
  mocks.commit({search: 'pinned'});
  await vi.waitFor(() => expect(mocks.getAdminLogs).toHaveBeenCalledTimes(2));
  await waitFor('.log');
  expect(root.textContent).not.toContain('48 hours');
});

test('an empty log leaves the period to its placeholder', async() => {
  open(false, 0);
  await waitFor('.placeholder');
  expect(root.textContent).not.toContain('48 hours');
});
