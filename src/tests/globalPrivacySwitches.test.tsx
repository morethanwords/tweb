// @vitest-environment ./src/tests/domEnv.ts
import {Show, type Component} from 'solid-js';
import '@helpers/peerIdPolyfill';
import type {GlobalPrivacySettings} from '@layer';
import EventListenerBase from '@helpers/eventListenerBase';
import ListenerSetter from '@helpers/listenerSetter';
import {getMiddleware} from '@helpers/middleware';
import noop from '@helpers/noop';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';

vi.mock('@lib/apiManagerProxy', () => ({
  default: {
    isPremiumFeaturesHidden: async() => false,
    isPremiumPurchaseBlocked: async() => false,
    getUser: () => ({_: 'user', id: 777, first_name: 'Bob', pFlags: {}})
  }
}));
vi.mock('@components/wrappers/localSticker', () => ({
  default: async() => ({container: document.createElement('div'), promise: Promise.resolve()})
}));
vi.mock('@components/saveButton', () => ({
  default: (props: {hasChanges: boolean, onClick: () => void}) => (
    <Show when={props.hasChanges}>
      <button onClick={() => props.onClick()} />
    </Show>
  )
}));

let rootScope: typeof import('@lib/rootScope')['default'];
let renderSolidJSTab: typeof import('@components/solidJsTabs/scaffoldSolidJSTab')['renderSolidJSTab'];
let PrivacyLastSeen: Component;
let PrivacyAndSecurity: Component;
let PrivacyGifts: Component;
let ArchiveSettings: Component;
let showToggleReadDatePopup: typeof import('@components/popups/toggleReadDate')['default'];
let AppPrivacyManager: typeof import('@appManagers/appPrivacyManager')['AppPrivacyManager'];

// * the screens' graph wants the browser APIs jsdom lacks on import
beforeAll(async() => {
  stubBrowserGlobals();
  let langPack: typeof import('@lib/langPack')['default'], i18n: typeof import('@lib/langPack')['i18n'];
  let registerHotReloadGuard: typeof import('@lib/solidjs/hotReloadGuardProvider')['registerHotReloadGuard'];
  let Row: typeof import('@components/rowTsx')['default'], toastNew: typeof import('@components/toast')['toastNew'];
  [
    {default: rootScope},
    {default: langPack, i18n},
    {registerHotReloadGuard},
    {renderSolidJSTab},
    {default: Row},
    {toastNew},
    {default: PrivacyLastSeen},
    {default: PrivacyAndSecurity},
    {default: PrivacyGifts},
    {default: ArchiveSettings},
    {default: showToggleReadDatePopup},
    {AppPrivacyManager}
  ] = await Promise.all([
    import('@lib/rootScope'),
    import('@lib/langPack'),
    import('@lib/solidjs/hotReloadGuardProvider'),
    import('@components/solidJsTabs/scaffoldSolidJSTab'),
    import('@components/rowTsx'),
    import('@components/toast'),
    import('@components/sidebarLeft/tabs/privacy/lastSeen'),
    import('@components/sidebarLeft/tabs/privacyAndSecurity'),
    import('@components/sidebarLeft/tabs/privacy/gifts'),
    import('@components/sidebarLeft/tabs/archiveSettingsTab'),
    import('@components/popups/toggleReadDate'),
    import('@appManagers/appPrivacyManager')
  ]);

  rootScope.dispatchEvent = rootScope.dispatchEventSingle;
  await langPack.getCacheLangPackAndApply();
  registerHotReloadGuard({Row, i18n, toastNew, rootScope, usePremium: () => () => true});
}, 120_000);

afterEach(() => {
  document.body.replaceChildren();
});

function signIn(pFlags: GlobalPrivacySettings['pFlags'] = {}) {
  const account: GlobalPrivacySettings = {
    _: 'globalPrivacySettings',
    pFlags: {keep_archived_unmuted: true, display_gifts_button: true, ...pFlags},
    noncontact_peers_paid_stars: 250,
    disallowed_gifts: {
      _: 'disallowedGiftsSettings',
      pFlags: {disallow_unlimited_stargifts: true, disallow_stargifts_from_channels: true}
    }
  };

  const sent: GlobalPrivacySettings[] = [];
  const apiManager = {
    invokeApi: async(method: string, params: any) => {
      switch(method) {
        case 'account.getGlobalPrivacySettings':
          return structuredClone(account);
        case 'account.getPrivacy':
          return {_: 'account.privacyRules', rules: [{_: 'privacyValueDisallowAll'}], users: [], chats: []};
        case 'messages.getDefaultHistoryTTL':
          return {_: 'defaultHistoryTTL', period: 0};
        case 'account.setGlobalPrivacySettings':
          sent.push(params.settings);
          return params.settings;
      }

      throw new Error('unexpected request ' + method);
    },
    getAppConfig: async() => ({})
  };

  const appPrivacyManager = new AppPrivacyManager();
  Object.assign(appPrivacyManager, {
    apiManager,
    rootScope: {dispatchEvent: noop},
    apiUpdatesManager: {processLocalUpdate: noop},
    appUsersManager: {saveApiUsers: noop},
    appChatsManager: {saveApiChats: noop}
  });

  const managers = {
    apiManager,
    appPrivacyManager,
    appUsersManager: {getBlocked: async() => ({count: 0, peerIds: [] as PeerId[]}), isTopPeersEnabled: async() => true},
    passwordManager: {getState: async() => ({_: 'account.password', pFlags: {}})},
    appStateManager: {getState: async() => ({settings: {}})},
    appSeamlessLoginManager: {getWebAuthorizations: async(): Promise<any[]> => []},
    appAccountManager: {getPasskeys: async() => ({passkeys: [] as any[]}), getAccountTTL: async() => 180}
  };
  rootScope.managers = managers as any;
  rootScope.premium = true;

  return {managers, sent, account};
}

type Session = ReturnType<typeof signIn>;

async function openTab(Screen: Component, payload: any, {managers}: Session) {
  const tab: any = {
    payload,
    managers,
    eventListener: new EventListenerBase(),
    container: document.createElement('div'),
    header: document.createElement('div'),
    close: noop,
    scrollable: document.createElement('div'),
    listenerSetter: new ListenerSetter(),
    middlewareHelper: getMiddleware(),
    slider: {createTab: vi.fn()}
  };
  const content = document.body.appendChild(document.createElement('div'));
  // * its clicks are heard on the document
  document.body.append(tab.header);
  const {dispose, ready} = renderSolidJSTab(Screen, tab, content);
  await ready;

  const input = (title: string) => {
    const row = Array.from(content.querySelectorAll('.row')).find((row) => row.querySelector('.row-title')?.textContent === title);
    const checkbox = row?.querySelector<HTMLInputElement>('input[type=checkbox]');
    if(!checkbox) throw new Error(`Checkbox in row "${title}" not found`);
    return checkbox;
  };

  return {
    save: () => tab.header.querySelector('button')!.click(),
    isOn: (title: string) => input(title).checked,
    toggle: (title: string) => {
      const checkbox = input(title);
      checkbox.checked = !checkbox.checked;
      checkbox.dispatchEvent(new Event('change', {bubbles: true}));
    },
    back: async() => {
      await Promise.all(tab.eventListener.dispatchResultableEvent('destroy'));
      dispose();
    }
  };
}

const expectTheRestKept = (sent: GlobalPrivacySettings[], pFlags: GlobalPrivacySettings['pFlags']) => {
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({
    noncontact_peers_paid_stars: 250,
    disallowed_gifts: {pFlags: {disallow_unlimited_stargifts: true, disallow_stargifts_from_channels: true}},
    pFlags: {keep_archived_unmuted: true, display_gifts_button: true, ...pFlags}
  });
};

describe('a switch of the global privacy settings, saved', () => {
  test('"Hide Read Time" keeps the rest of the settings', async() => {
    const session = signIn();
    const tab = await openTab(PrivacyLastSeen, await session.managers.appPrivacyManager.getGlobalPrivacySettings(), session);
    tab.toggle('Hide Read Time');
    await tab.back();
    expectTheRestKept(session.sent, {hide_read_marks: true});
  });

  test('"Archive and Mute" keeps the rest of the settings', async() => {
    const session = signIn();
    const {apiManager, appPrivacyManager, appSeamlessLoginManager} = session.managers;
    const tab = await openTab(PrivacyAndSecurity, {
      appConfig: apiManager.getAppConfig(),
      globalPrivacy: appPrivacyManager.getGlobalPrivacySettings(),
      webAuthorizations: appSeamlessLoginManager.getWebAuthorizations()
    }, session);
    tab.toggle('Archive and Mute');
    await tab.back();
    expectTheRestKept(session.sent, {archive_and_mute_new_noncontact_peers: true});
  });

  test('"Show My Read Time" keeps the rest of the settings', async() => {
    const session = signIn({hide_read_marks: true});
    await showToggleReadDatePopup((777 as UserId).toPeerId(false), 'readTime');
    Array.from(document.querySelectorAll<HTMLButtonElement>('.popup-toggle-read-date-button'))
    .find((button) => button.textContent === 'Show My Read Time')!
    .click();

    await vi.waitFor(() => expect(session.sent).toHaveLength(1));
    expectTheRestKept(session.sent, {});
    expect(session.sent[0].pFlags.hide_read_marks).toBeFalsy();
  });

  test('the gifts screen keeps the accepted types changed on another device since it was opened', async() => {
    const session = signIn();
    const tab = await openTab(PrivacyGifts, await session.managers.appPrivacyManager.getGlobalPrivacySettings(), session);
    session.account.disallowed_gifts = {_: 'disallowedGiftsSettings', pFlags: {disallow_premium_gifts: true}};
    tab.toggle('Show Gift Icon in Chats');
    tab.toggle('Unique');
    await tab.back();

    expect(session.sent).toHaveLength(1);
    expect(session.sent[0].disallowed_gifts?.pFlags).toEqual({disallow_premium_gifts: true, disallow_unique_stargifts: true});
    expect(session.sent[0].pFlags.display_gifts_button).toBeFalsy();
  });

  test('the archive screen keeps the switch changed on another device since it was opened', async() => {
    const session = signIn();
    const tab = await openTab(ArchiveSettings, undefined, session);
    await vi.waitFor(() => expect(tab.isOn('Always keep archived')).toBe(true));
    session.account.pFlags.archive_and_mute_new_noncontact_peers = true;
    tab.toggle('Always keep archived');
    tab.save();

    await vi.waitFor(() => expect(session.sent).toHaveLength(1));
    expect(session.sent[0].pFlags.archive_and_mute_new_noncontact_peers).toBe(true);
    expect(session.sent[0].pFlags.keep_archived_unmuted).toBeFalsy();
  });
});
