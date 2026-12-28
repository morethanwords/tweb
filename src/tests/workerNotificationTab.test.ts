import '@helpers/peerIdPolyfill';
import type {TabState} from '@lib/apiManagerProxy';

const settings = {notifyAllAccounts: true};
vi.mock('@lib/commonStateStorage', () => ({
  default: {get: async() => settings}
}));

const sent: {type: string, port: unknown}[] = [];
vi.mock('@lib/mainWorker/mainMessagePort', () => ({
  default: {
    getInstance: () => ({
      invokeVoid: (type: string, _payload: unknown, port?: unknown) => {
        sent.push({type, port});
      }
    })
  }
}));

import appTabsManager from '@appManagers/appTabsManager';
import {AppNotificationsManager} from '@appManagers/appNotificationsManager';

const ACCOUNT = 2;
const OTHER_ACCOUNT = 1;
const peerId = (100).toPeerId();

const tabs = [1, 2].map((id) => ({
  source: {name: `tab${id}`} as any as MessageEventSource,
  state: {id, accountNumber: OTHER_ACCOUNT, chatPeerIds: [], idleStartTime: id === 1 ? 0 : Date.now()} as TabState
}));

function makeNotificationsManager() {
  const manager: AppNotificationsManager = Object.create(AppNotificationsManager.prototype);
  Object.assign(manager, {
    getAccountNumber: () => ACCOUNT,
    appPeersManager: {isPeerRestricted: async() => false}
  });
  return manager;
}

describe('a message notification of an account no tab shows', () => {
  beforeEach(() => {
    sent.length = 0;
    vi.spyOn(appTabsManager, 'getTabs').mockReturnValue(tabs as any);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('goes to the tab the user is in, with notifications of all accounts on', async() => {
    settings.notifyAllAccounts = true;
    await makeNotificationsManager().routeNotification(peerId, {message: {peerId}} as any, false);
    expect(sent).toEqual([{type: 'notificationBuild', port: tabs[0].source}]);
  });

  test('goes to no tab with them off, rather than to every tab', async() => {
    settings.notifyAllAccounts = false;
    await makeNotificationsManager().routeNotification(peerId, {message: {peerId}} as any, false);
    expect(sent).toEqual([]);
  });
});

describe('a message notification with every tab left', () => {
  const makeTab = (id: number, idleStartTime: number, chatPeerIds: PeerId[] = []) => ({
    source: {name: `left${id}`} as any as MessageEventSource,
    state: {id, accountNumber: ACCOUNT, chatPeerIds, idleStartTime} as TabState
  });

  const goesTo = async(...left: ReturnType<typeof makeTab>[]) => {
    sent.length = 0;
    vi.spyOn(appTabsManager, 'getTabs').mockReturnValue([...left] as any);
    await makeNotificationsManager().routeNotification(peerId, {message: {peerId}} as any, false);
    expect(sent).toHaveLength(1);
    return left.findIndex((tab) => tab.source === sent[0].port);
  };

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('goes to the one left last', async() => {
    expect(await goesTo(makeTab(1, 1000), makeTab(2, 2000))).toBe(1);
  });

  test('goes to the one left last of those the chat is open in', async() => {
    expect(await goesTo(makeTab(1, 1000, [peerId]), makeTab(2, 2000, [peerId]), makeTab(3, 3000))).toBe(1);
  });
});
