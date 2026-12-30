import {createRoot} from 'solid-js';
import {describe, expect, it, onTestFinished, vi} from 'vitest';
import type {AccountGetPrivacy, AccountSetGlobalPrivacySettings, AccountSetPrivacy, GlobalPrivacySettings, InputPrivacyRule, InputUser, PrivacyRule} from '@layer';
import {AppPrivacyManager} from '@appManagers/appPrivacyManager';
import {MessagesPrivacyOption as Mode} from '@components/sidebarLeft/tabs/privacy/messages/config';
import useSettings from '@components/sidebarLeft/tabs/privacy/messages/useSettings';
import useStateStore from '@components/sidebarLeft/tabs/privacy/messages/useStateStore';
import useSaveSettings from '@components/sidebarLeft/tabs/privacy/messages/useSaveSettings';
import noop from '@helpers/noop';
import '@helpers/peerIdPolyfill';
import apiError from '@/tests/helpers/apiError';
import deferred from '@/tests/helpers/deferred';
import settled from '@/tests/helpers/settled';

const context = vi.hoisted(() => ({
  useHotReloadGuard: vi.fn(),
  useSuperTab: vi.fn(),
  usePromiseCollector: vi.fn()
}));
vi.mock('@lib/solidjs/hotReloadGuard', () => context);
vi.mock('@components/solidJsTabs/superTabProvider', () => context);
vi.mock('@components/solidJsTabs/promiseCollector', () => context);
vi.mock('@components/toastError', () => ({default: vi.fn()}));

function serverRule(rule: InputPrivacyRule): PrivacyRule {
  switch(rule._) {
    case 'inputPrivacyValueAllowContacts':
      return {_: 'privacyValueAllowContacts'};
    case 'inputPrivacyValueAllowChatParticipants':
      return {_: 'privacyValueAllowChatParticipants', chats: rule.chats};
    case 'inputPrivacyValueAllowUsers':
      return {_: 'privacyValueAllowUsers', users: rule.users.map((user) => {
        if(user._ !== 'inputUser' || !user.access_hash) throw new Error('Expected the selected user with an access hash');
        return user.user_id;
      })};
    default:
      throw new Error('Unexpected fee exemption ' + rule._);
  }
}

type Request =
  | ['account.getGlobalPrivacySettings']
  | ['account.setGlobalPrivacySettings', AccountSetGlobalPrivacySettings]
  | ['account.getPrivacy', AccountGetPrivacy]
  | ['account.setPrivacy', AccountSetPrivacy];

function createServer(settings: Partial<GlobalPrivacySettings> = {}, rules: PrivacyRule[] = [{_: 'privacyValueAllowContacts'}]) {
  const global: GlobalPrivacySettings = {_: 'globalPrivacySettings', pFlags: {}, ...settings};
  const account = {global, rules};
  const invokeApi = vi.fn(async(...[method, params]: Request) => {
    if(method === 'account.setGlobalPrivacySettings') account.global = structuredClone(params.settings);
    if(method === 'account.getGlobalPrivacySettings' || method === 'account.setGlobalPrivacySettings') {
      return structuredClone(account.global);
    }

    expect(params.key._).toBe('inputPrivacyKeyNoPaidMessages');
    if(method === 'account.setPrivacy') account.rules = structuredClone(params.rules.map(serverRule));
    return {_: 'account.privacyRules', rules: structuredClone(account.rules), users: [], chats: []};
  });
  return {account, invokeApi};
}

async function open(server: ReturnType<typeof createServer>) {
  const appPrivacyManager = new AppPrivacyManager();
  Object.assign(appPrivacyManager, {
    apiManager: server,
    rootScope: {dispatchEvent: noop},
    apiUpdatesManager: {processLocalUpdate: noop},
    appUsersManager: {saveApiUsers: noop},
    appChatsManager: {saveApiChats: noop}
  });
  const managers = {
    appPrivacyManager,
    appUsersManager: {getUserInput: async(id: UserId): Promise<InputUser> => ({_: 'inputUser', user_id: id, access_hash: '123'})}
  };
  const navigation = {closed: false, parentSettings: undefined as Promise<GlobalPrivacySettings> | undefined};
  const onSaved = (settings: Promise<GlobalPrivacySettings>) => { navigation.parentSettings = settings; };
  const close = () => { navigation.closed = true; };
  const pending: Promise<unknown>[] = [];
  context.useHotReloadGuard.mockReturnValue({rootScope: {managers}, usePremium: () => () => true});
  context.useSuperTab.mockReturnValue([{payload: {onSaved}, close}]);
  context.usePromiseCollector.mockReturnValue({collect: (promise: Promise<unknown>) => pending.push(promise)});

  const screen = createRoot((dispose) => {
    onTestFinished(dispose);
    const settings = useSettings();
    const [store, setStore, state] = useStateStore(settings);
    const save = useSaveSettings({store, globalPrivacy: settings.globalPrivacy, ...state});
    return {store, setStore, hasChanges: state.hasChanges, save, navigation};
  });
  await Promise.all(pending);
  return screen;
}

async function saveAndReopen(server: ReturnType<typeof createServer>, tab: Awaited<ReturnType<typeof open>>) {
  expect(tab.hasChanges()).toBe(true);
  await tab.save();
  expect(tab.navigation.closed).toBe(true);
  return open(server);
}

const id = 3_123_456_789;
const exceptions: PrivacyRule[] = [
  {_: 'privacyValueAllowContacts'},
  {_: 'privacyValueAllowUsers', users: [id]},
  {_: 'privacyValueAllowChatParticipants', chats: [id]}
];

describe('message privacy for a Premium account', () => {
  const modes = {
    Everybody: {stars: 0, premium: undefined},
    ContactsAndPremium: {stars: 0, premium: true},
    Paid: {stars: 10_000, premium: undefined}
  } as const;

  it.each([
    ['Everybody', 'Paid'], ['ContactsAndPremium', 'Paid'],
    ['Paid', 'Everybody'], ['ContactsAndPremium', 'Everybody'],
    ['Paid', 'ContactsAndPremium'], ['Everybody', 'ContactsAndPremium']
  ] as const)('saves and reopens %s → %s', async(from, to) => {
    const server = createServer({
      noncontact_peers_paid_stars: modes[from].stars || undefined,
      pFlags: {new_noncontact_peers_require_premium: modes[from].premium, hide_read_marks: true}
    }, from === 'Paid' ? exceptions : undefined);
    const tab = await open(server);
    tab.setStore(to === 'Paid' ? {option: Mode.Paid, stars: modes.Paid.stars, chosenPeers: [-id, id]} : {option: Mode[to]});
    const reopened = await saveAndReopen(server, tab);

    expect(Number(server.account.global.noncontact_peers_paid_stars ?? 0)).toBe(modes[to].stars);
    expect(!!server.account.global.pFlags.new_noncontact_peers_require_premium).toBe(!!modes[to].premium);
    expect(server.account.global.pFlags.hide_read_marks).toBe(true);
    expect(await tab.navigation.parentSettings).toEqual(server.account.global);
    expect(reopened.store.option).toBe(Mode[to]);
    if(to === 'Paid') expect(reopened.store.stars).toBe(modes[to].stars);
    if(from === 'Paid') reopened.setStore('option', Mode.Paid);
    if(to === 'Paid' || from === 'Paid') {
      // Android PrivacyControlActivity.java:963–984 sends positive chat IDs. Reading them back masks a wrong sign.
      expect(server.account.rules).toEqual(expect.arrayContaining(exceptions));
      expect(new Set(reopened.store.chosenPeers)).toEqual(new Set([id, -id]));
    }
  });

  it('removes the user and group independently without overwriting a price changed on another device', async() => {
    const server = createServer({noncontact_peers_paid_stars: 10}, exceptions);
    let tab = await open(server);
    server.account.global.noncontact_peers_paid_stars = 250;
    for(const peers of [[-id], [id], []]) {
      tab.setStore('chosenPeers', peers);
      tab = await saveAndReopen(server, tab);
      expect(tab.store.chosenPeers).toEqual(peers);
      expect(tab.store.stars).toBe(250);
    }
  });

  it('keeps existing exceptions when changing only the price', async() => {
    const server = createServer({noncontact_peers_paid_stars: 10}, [
      {_: 'privacyValueAllowContacts'},
      {_: 'privacyValueAllowUsers', users: [id, 42]},
      {_: 'privacyValueAllowChatParticipants', chats: [id, 73]}
    ]);
    const tab = await open(server);
    tab.setStore('stars', 1);
    const reopened = await saveAndReopen(server, tab);
    expect(reopened.store.stars).toBe(1);
    expect(new Set(reopened.store.chosenPeers)).toEqual(new Set([id, 42, -id, -73]));
  });

  it('lets the user retry a failed change to the exemptions without selecting them again', async() => {
    const server = createServer({noncontact_peers_paid_stars: 10});
    const tab = await open(server);
    tab.setStore('chosenPeers', [id, -id]);
    server.invokeApi.mockRejectedValueOnce(apiError('NETWORK_BAD_RESPONSE'));
    await tab.save().catch(noop);
    expect(tab.navigation.closed).toBe(false);
    const reopened = await saveAndReopen(server, tab);
    expect(new Set(reopened.store.chosenPeers)).toEqual(new Set([id, -id]));
  });

  it.each(['account.setPrivacy', 'account.setGlobalPrivacySettings'])('waits for a slow %s before closing', async(method) => {
    const server = createServer();
    const tab = await open(server);
    const response = deferred();
    const send = server.invokeApi.getMockImplementation()!;
    server.invokeApi.mockImplementation(async(...request) => {
      if(request[0] === method) await response.promise;
      return send(...request);
    });
    tab.setStore({option: Mode.Paid, stars: 10, chosenPeers: [id, -id]});
    const saving = tab.save();
    const finished = await settled(saving);
    const closed = tab.navigation.closed;
    response.resolve();
    await saving;
    expect(finished).toBe(false);
    expect(closed).toBe(false);
    expect(tab.navigation.closed).toBe(true);
    const reopened = await open(server);
    expect(reopened.store.stars).toBe(10);
    expect(new Set(reopened.store.chosenPeers)).toEqual(new Set([id, -id]));
  });
});
