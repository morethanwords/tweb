import type {Component} from 'solid-js';
import '@helpers/peerIdPolyfill';
import type {GlobalPrivacySettings} from '@layer';
import EventListenerBase from '@helpers/eventListenerBase';
import ListenerSetter from '@helpers/listenerSetter';
import {getMiddleware} from '@helpers/middleware';
import noop from '@helpers/noop';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';

// * the worker side of the read time popup: which Premium offer to show, and the name of the user
vi.mock('@lib/apiManagerProxy', () => ({
  default: {
    isPremiumFeaturesHidden: async() => false,
    isPremiumPurchaseBlocked: async() => false,
    getUser: () => ({_: 'user', id: 777, first_name: 'Bob', pFlags: {}})
  }
}));
// * the popup's sticker
vi.mock('@components/wrappers/localSticker', () => ({
  default: async() => ({container: document.createElement('div'), promise: Promise.resolve()})
}));

let rootScope: typeof import('@lib/rootScope')['default'];
let renderSolidJSTab: typeof import('@components/solidJsTabs/scaffoldSolidJSTab')['renderSolidJSTab'];
let PrivacyLastSeen: Component;
let PrivacyAndSecurity: Component;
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
    import('@components/popups/toggleReadDate'),
    import('@appManagers/appPrivacyManager')
  ]);

  // * the events stay in this page: there is no worker to forward them to
  rootScope.dispatchEvent = rootScope.dispatchEventSingle;
  // * English strings: rows and buttons are found by the label the user reads
  await langPack.getCacheLangPackAndApply();
  // * what the app's root registers, as far as these screens use it
  registerHotReloadGuard({Row, i18n, toastNew});
}, 120_000);

afterEach(() => {
  document.body.replaceChildren();
});

// * an account that charges for messages from people it does not know and refuses some gifts, with "Nobody" in every
// * other privacy setting (Last Seen & Online offers "Hide Read Time" only then)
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
    // * what the other rows of Privacy and Security read
    appUsersManager: {getBlocked: async() => ({count: 0, peerIds: [] as PeerId[]}), isTopPeersEnabled: async() => true},
    passwordManager: {getState: async() => ({_: 'account.password', pFlags: {}})},
    appStateManager: {getState: async() => ({settings: {}})},
    appSeamlessLoginManager: {getWebAuthorizations: async(): Promise<any[]> => []},
    appAccountManager: {getPasskeys: async() => ({passkeys: [] as any[]}), getAccountTTL: async() => 180}
  };
  rootScope.managers = managers as any;
  rootScope.premium = true;

  return {managers, sent};
}

type Session = ReturnType<typeof signIn>;

// * mounted as a settings tab is
async function openTab(Screen: Component, payload: any, {managers}: Session) {
  const tab: any = {
    payload,
    managers,
    eventListener: new EventListenerBase(),
    container: document.createElement('div'),
    scrollable: document.createElement('div'),
    listenerSetter: new ListenerSetter(),
    middlewareHelper: getMiddleware(),
    slider: {createTab: vi.fn()}
  };
  const content = document.body.appendChild(document.createElement('div'));
  const {dispose, ready} = renderSolidJSTab(Screen, tab, content);
  await ready;

  return {
    toggle: (title: string) => {
      const row = Array.from(content.querySelectorAll('.row')).find((row) => row.querySelector('.row-title')?.textContent === title);
      const input = row.querySelector<HTMLInputElement>('input[type=checkbox]');
      input.checked = !input.checked;
      input.dispatchEvent(new Event('change', {bubbles: true}));
    },
    // * a tab saves what was changed as it closes
    back: async() => {
      await Promise.all(tab.eventListener.dispatchResultableEvent('destroy'));
      dispose();
    }
  };
}

// * a switch changes its own flag: the price of a message and the gifts refused go to the server as they were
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
    .find((button) => button.textContent === 'Show My Read Time')
    .click();

    await vi.waitFor(() => expect(session.sent).toHaveLength(1));
    expectTheRestKept(session.sent, {});
    expect(session.sent[0].pFlags.hide_read_marks).toBeFalsy();
  });
});
