// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import {render} from 'solid-js/web';
import type {JSX} from 'solid-js';
import type {AdminLog} from '@appManagers/appChatsManager';

const mocks = vi.hoisted(() => ({
  tab: undefined as any,
  getAdminLogs: vi.fn(),
  confirmationPopup: vi.fn(async(_options: object) => {})
}));

vi.mock('@components/confirmationPopup', () => ({default: mocks.confirmationPopup}));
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
vi.mock('@components/buttonIconTsx', () => ({
  ButtonIconTsx: (props: {icon: string, onClick: () => void}) => <button class={props.icon} onClick={() => props.onClick()} />
}));
vi.mock('@components/dynamicVirtualList', () => ({
  DynamicVirtualList: (props: {list: AdminLog[]}) => <div class="log">{props.list.length}</div>
}));
vi.mock('@components/sidebarRight/tabs/adminRecentActions/expandToggleButton', () => ({ExpandToggleButton: (): null => null}));
vi.mock('@components/sidebarRight/tabs/adminRecentActions/filters', () => ({
  Filters: (): null => null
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

afterEach(() => {
  dispose?.();
  document.body.replaceChildren();
  vi.clearAllMocks();
});

test.each([
  ['a group', false, 2, '.log', 'EventLogInfoDetail'],
  ['a channel', true, 2, '.log', 'EventLogInfoDetailChannel'],
  ['a group with nothing done in it', false, 0, '.placeholder', 'EventLogInfoDetail']
])('how far back the log of %s goes is said by the button in its header', async(_name, isBroadcast, count, shown, text) => {
  open(isBroadcast, count);
  await waitFor(shown);
  expect(root.querySelector(shown)!.nextElementSibling).toBeNull();
  expect(mocks.confirmationPopup).not.toHaveBeenCalled();

  mocks.tab.header.querySelector('.help').click();
  expect(mocks.confirmationPopup).toHaveBeenCalledExactlyOnceWith({descriptionLangKey: text, button: {langKey: 'OK', isCancel: true}});
});
