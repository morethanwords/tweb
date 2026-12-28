// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/appImManagerUi';

const mocks = vi.hoisted(() => ({
  isBrowserShown: vi.fn(() => false),
  confirmationPopup: vi.fn(),
  openGameInAppBrowser: vi.fn(),
  openInBrowser: vi.fn(),
  openInPopup: vi.fn(),
  toastError: vi.fn(),
  openKeys: new Set<string>()
}));

vi.mock('@components/confirmationPopup', () => ({default: mocks.confirmationPopup}));
vi.mock('@components/wrappers/peerTitle', () => ({default: async() => document.createElement('span')}));
vi.mock('@components/browser', () => ({
  openGameInAppBrowser: mocks.openGameInAppBrowser,
  openWebAppInAppBrowser: mocks.openInBrowser,
  isInAppBrowserShown: mocks.isBrowserShown,
  launchWebAppOnce: (key: string, launch: (release: () => void) => Promise<unknown>) => {
    if(mocks.openKeys.has(key)) return Promise.resolve();
    mocks.openKeys.add(key);
    return launch(() => {}).finally(() => mocks.openKeys.delete(key));
  }
}));
vi.mock('@components/popups/webApp', () => ({default: mocks.openInPopup}));
vi.mock('@components/toastError', () => ({default: mocks.toastError}));

import {AppImManager} from '@lib/appImManager';
import apiManagerProxy from '@lib/apiManagerProxy';
import rootScope from '@lib/rootScope';
import {setAppStateSilent} from '@stores/appState';
import '@helpers/peerIdPolyfill';
import noop from '@helpers/noop';
import deferredPromise from '@helpers/cancellablePromise';
import type {Message} from '@layer';
import {switchAccountOnCall} from '@/tests/helpers/accountSwitch';

const BOT_ID = 7 as BotId;
const VIA_BOT_ID = 8 as BotId;
const CHAT_PEER_ID = (3 as UserId).toPeerId(false);
const GAME_URL = 'https://game.example/play';

const prototype = AppImManager.prototype as any;
let users: {[userId: UserId]: any};

function makeHost() {
  return {
    managers: {
      appInlineBotsManager: {callbackButtonClick: vi.fn(async() => ({_: 'messages.botCallbackAnswer', url: GAME_URL}))},
      appPeersManager: {isBroadcast: vi.fn(async() => false)},
      appMessagesManager: {setTyping: vi.fn()}
    },
    confirmBotGame: prototype.confirmBotGame,
    pushBotIdAsConfirmed: prototype.pushBotIdAsConfirmed
  };
}

function makeSideMenuHost(pFlags: object) {
  const attachMenuBot = {_: 'attachMenuBot', bot_id: BOT_ID, short_name: 'Bot', pFlags: {show_in_side_menu: true, ...pFlags}, peer_types: [] as any[]};
  return {
    attachMenuBot,
    managers: {
      appAttachMenuBotsManager: {
        getAttachMenuBot: vi.fn(async() => attachMenuBot),
        toggleBotInAttachMenu: vi.fn(async(_botId: BotId, _enabled: boolean, _writeAllowed?: boolean) => true),
        requestWebView: vi.fn(async(_options: any) => ({_: 'webViewResultUrl', url: 'https://bot.example/', pFlags: {}}))
      },
      appBotsManager: {allowSendMessage: vi.fn(async() => ({_: 'updates', updates: [], users: [], chats: []}))}
    },
    confirmBotWebView: prototype.confirmBotWebView,
    confirmBotWebViewInner: prototype.confirmBotWebViewInner,
    pushBotIdAsConfirmed: prototype.pushBotIdAsConfirmed,
    toggleBotInAttachMenu: prototype.toggleBotInAttachMenu,
    acceptAttachMenuBotDisclaimer: prototype.acceptAttachMenuBotDisclaimer,
    acceptAttachMenuBotTerms: prototype.acceptAttachMenuBotTerms,
    launchWebApp: prototype.launchWebApp,
    dispatchEvent: vi.fn()
  };
}

function openFromSideMenu(host: ReturnType<typeof makeSideMenuHost>) {
  return prototype.openWebApp.call(host, {
    attachMenuBot: host.attachMenuBot,
    botId: BOT_ID,
    isSimpleWebView: true,
    fromSideMenu: true,
    themeParams: {_: 'dataJSON', data: '{}'}
  });
}

function gameMessage(fromId: BotId = BOT_ID, viaBotId?: BotId) {
  return {
    _: 'message',
    peerId: CHAT_PEER_ID,
    mid: 1,
    fromId: fromId.toPeerId(false),
    viaBotId: viaBotId?.toPeerId(false),
    media: {_: 'messageMediaGame', game: {_: 'game', id: '1', title: 'A game'}}
  } as any as Message.message;
}

function play(host: ReturnType<typeof makeHost>, message = gameMessage()) {
  return prototype.playGame.call(host, message);
}

beforeEach(() => {
  users = {};
  (apiManagerProxy as any).getUser = (userId: UserId) => users[userId];
  rootScope.managers = {appStateManager: {setByKey: vi.fn()}} as any;
  setAppStateSilent('confirmedGames', []);
  setAppStateSilent('confirmedWebViews', []);
});

afterEach(() => {
  vi.clearAllMocks();
  mocks.openKeys.clear();
});

describe('a game', () => {
  test('asks about its bot before its page loads, and loads nothing when the user declines', async() => {
    mocks.confirmationPopup.mockRejectedValue(undefined);

    await play(makeHost());

    expect(mocks.confirmationPopup).toHaveBeenCalledWith(expect.objectContaining({
      descriptionLangKey: 'BotPermissionGameAlert',
      peerId: BOT_ID.toPeerId(false)
    }));
    expect(mocks.openGameInAppBrowser).not.toHaveBeenCalled();
  });

  test('opens once the user agrees, and its bot is not asked about again', async() => {
    mocks.confirmationPopup.mockResolvedValue(undefined);
    const host = makeHost();

    await play(host);
    await play(host);

    expect(mocks.confirmationPopup).toHaveBeenCalledTimes(1);
    expect(mocks.openGameInAppBrowser).toHaveBeenCalledTimes(2);
    expect(mocks.openGameInAppBrowser).toHaveBeenCalledWith(expect.objectContaining({url: GAME_URL}));
  });

  test('asks about the bot it came through', async() => {
    mocks.confirmationPopup.mockRejectedValue(undefined);

    await play(makeHost(), gameMessage(BOT_ID, VIA_BOT_ID));

    expect(mocks.confirmationPopup).toHaveBeenCalledWith(expect.objectContaining({peerId: VIA_BOT_ID.toPeerId(false)}));
  });

  test('opens nothing, and keeps no answer, once the tab is leaving the account it was pressed on', async() => {
    const host = makeHost();
    switchAccountOnCall(mocks.confirmationPopup);
    await play(host);

    expect(mocks.confirmationPopup).toHaveBeenCalled();
    expect(mocks.openGameInAppBrowser).not.toHaveBeenCalled();
    expect(rootScope.managers.appStateManager.setByKey).not.toHaveBeenCalled();
  });

  test('of a verified bot opens without asking', async() => {
    users[BOT_ID] = {_: 'user', id: BOT_ID, pFlags: {bot: true, verified: true}};

    await play(makeHost());

    expect(mocks.confirmationPopup).not.toHaveBeenCalled();
    expect(mocks.openGameInAppBrowser).toHaveBeenCalled();
  });

  test('asks though the user launched a mini app of the same bot: that is another question', async() => {
    setAppStateSilent('confirmedWebViews', [BOT_ID]);
    mocks.confirmationPopup.mockRejectedValue(undefined);

    await play(makeHost());

    expect(mocks.confirmationPopup).toHaveBeenCalled();
    expect(mocks.openGameInAppBrowser).not.toHaveBeenCalled();
  });
});

describe('a bot of the side menu that asks for the terms of mini apps', () => {
  test.each([
    ['in the menu already', {side_menu_disclaimer_needed: true}],
    ['not added yet', {side_menu_disclaimer_needed: true, inactive: true}]
  ])('%s: opens nothing while they are not agreed to', async(_, pFlags) => {
    mocks.confirmationPopup.mockRejectedValue(undefined);
    const host = makeSideMenuHost(pFlags);

    await openFromSideMenu(host).catch(noop);

    expect(mocks.confirmationPopup).toHaveBeenCalledWith(expect.objectContaining({titleLangKey: 'TermsOfUse'}));
    expect(host.managers.appAttachMenuBotsManager.requestWebView).not.toHaveBeenCalled();
    expect(host.managers.appAttachMenuBotsManager.toggleBotInAttachMenu).not.toHaveBeenCalled();
  });

  test('in the menu already: opens once they are, and the server is told', async() => {
    mocks.confirmationPopup.mockResolvedValue(true);
    const host = makeSideMenuHost({side_menu_disclaimer_needed: true});

    await openFromSideMenu(host);

    expect(host.managers.appAttachMenuBotsManager.toggleBotInAttachMenu).toHaveBeenCalledWith(BOT_ID, true, true);
    expect(host.managers.appAttachMenuBotsManager.requestWebView).toHaveBeenCalled();
    expect(host.attachMenuBot.pFlags).not.toHaveProperty('side_menu_disclaimer_needed');
  });

  test('of a bot that does not ask for them opens with no question', async() => {
    const host = makeSideMenuHost({});

    await openFromSideMenu(host);

    expect(mocks.confirmationPopup).not.toHaveBeenCalled();
    expect(host.managers.appAttachMenuBotsManager.requestWebView).toHaveBeenCalled();
  });

  test('asks them though its app is open or opening from the bot\'s own menu, and then is that app', async() => {
    const {getWebAppCacheKey} = await import('@components/webApp');
    mocks.openKeys.add(getWebAppCacheKey({botId: BOT_ID, fromBotMenu: true}));
    mocks.confirmationPopup.mockResolvedValue(true);
    const host = makeSideMenuHost({side_menu_disclaimer_needed: true});

    await openFromSideMenu(host);

    expect(mocks.confirmationPopup).toHaveBeenCalledWith(expect.objectContaining({titleLangKey: 'TermsOfUse'}));
    expect(host.managers.appAttachMenuBotsManager.toggleBotInAttachMenu).toHaveBeenCalledWith(BOT_ID, true, true);
    expect(host.managers.appAttachMenuBotsManager.requestWebView).not.toHaveBeenCalled();
    expect(mocks.openInBrowser).not.toHaveBeenCalled();
  });

  test('asked for twice while they are asked, asks them once', async() => {
    const terms = deferredPromise<boolean>();
    mocks.confirmationPopup.mockReturnValue(terms);
    const host = makeSideMenuHost({side_menu_disclaimer_needed: true});

    const opened = Promise.all([openFromSideMenu(host), openFromSideMenu(host)]);
    terms.resolve(true);
    await opened;

    expect(mocks.confirmationPopup).toHaveBeenCalledTimes(1);
    expect(host.managers.appAttachMenuBotsManager.requestWebView).toHaveBeenCalledTimes(1);
  });

  test('with none to ask, shows its app open from the bot\'s own menu, asking nothing', async() => {
    const {getWebAppCacheKey} = await import('@components/webApp');
    mocks.openKeys.add(getWebAppCacheKey({botId: BOT_ID, fromBotMenu: true}));
    const host = makeSideMenuHost({});

    await openFromSideMenu(host);

    expect(mocks.confirmationPopup).not.toHaveBeenCalled();
    expect(host.managers.appAttachMenuBotsManager.requestWebView).not.toHaveBeenCalled();
  });
});

describe('a mini app that does not open', () => {
  test('because the server refuses it, says so', async() => {
    const host = makeSideMenuHost({});
    const error = {type: 'BOT_INVALID'};
    host.managers.appAttachMenuBotsManager.requestWebView.mockRejectedValue(error);

    await openFromSideMenu(host);

    expect(mocks.toastError).toHaveBeenCalledExactlyOnceWith(error, expect.any(String), host.managers);
    expect(mocks.openInBrowser).not.toHaveBeenCalled();
  });

  test('because the user declined its question, says nothing', async() => {
    mocks.confirmationPopup.mockRejectedValue(undefined);

    await openFromSideMenu(makeSideMenuHost({side_menu_disclaimer_needed: true})).catch(noop);

    expect(mocks.confirmationPopup).toHaveBeenCalled();
    expect(mocks.toastError).not.toHaveBeenCalled();
  });
});

describe('a named mini app asked for with the bot allowed to write', () => {
  const APP = {_: 'botApp', id: 5, short_name: 'app', title: 'App'} as any;
  const openApp = (host: ReturnType<typeof makeSideMenuHost>, writeAllowed: boolean) => prototype.openWebApp.call(host, {
    botId: BOT_ID,
    app: APP,
    writeAllowed,
    noConfirmation: true,
    themeParams: {_: 'dataJSON', data: '{}'}
  });

  test.each([
    ['open already', true],
    ['not open', false]
  ])('allows it, %s, once', async(_, isOpen) => {
    if(isOpen) {
      const {getWebAppCacheKey} = await import('@components/webApp');
      mocks.openKeys.add(getWebAppCacheKey({botId: BOT_ID, app: APP}));
    }

    const host = makeSideMenuHost({});
    await openApp(host, true);

    const {requestWebView} = host.managers.appAttachMenuBotsManager;
    expect(requestWebView.mock.calls.map(([options]) => options.writeAllowed)).toEqual(isOpen ? [] : [true]);
    expect(host.managers.appBotsManager.allowSendMessage.mock.calls).toEqual(isOpen ? [[BOT_ID]] : []);
  });

  test('open already and asked for without it, allows nothing', async() => {
    const {getWebAppCacheKey} = await import('@components/webApp');
    mocks.openKeys.add(getWebAppCacheKey({botId: BOT_ID, app: APP}));
    const host = makeSideMenuHost({});

    await openApp(host, false);

    expect(host.managers.appBotsManager.allowSendMessage).not.toHaveBeenCalled();
  });
});

describe('what lies over the page is told of a mini app opened under it', () => {
  const openMainApp = (host: ReturnType<typeof makeSideMenuHost>) => prototype.openWebApp.call(host, {
    botId: BOT_ID,
    main: true,
    noConfirmation: true,
    themeParams: {_: 'dataJSON', data: '{}'}
  });

  test('once its page is there', async() => {
    const host = makeSideMenuHost({});
    await openMainApp(host);
    expect(host.dispatchEvent.mock.calls).toEqual([['web_app_opened']]);
  });

  test('also when it was open already', async() => {
    const {getWebAppCacheKey} = await import('@components/webApp');
    mocks.openKeys.add(getWebAppCacheKey({botId: BOT_ID, main: true}));
    mocks.isBrowserShown.mockReturnValueOnce(true);
    const host = makeSideMenuHost({});
    await openMainApp(host);
    expect(host.dispatchEvent.mock.calls).toEqual([['web_app_opened']]);
  });

  test('not when the server gives no page', async() => {
    const host = makeSideMenuHost({});
    host.managers.appAttachMenuBotsManager.requestWebView.mockRejectedValueOnce({type: 'BOT_INVALID'});
    await openMainApp(host);
    expect(host.dispatchEvent).not.toHaveBeenCalled();
  });
});

describe('a mini app opened in a popup of its own', () => {
  const openAgeCheck = (host: ReturnType<typeof makeSideMenuHost>, onClose: () => void) => prototype.openWebApp.call(host, {
    botId: BOT_ID,
    main: true,
    noConfirmation: true,
    forcePopup: true,
    onClose,
    themeParams: {_: 'dataJSON', data: '{}'}
  });

  test('opens though the same app is open in the browser, and is closed to its caller', async() => {
    const {getWebAppCacheKey} = await import('@components/webApp');
    mocks.openKeys.add(getWebAppCacheKey({botId: BOT_ID, main: true}));
    const host = makeSideMenuHost({});
    const onClose = vi.fn();

    await openAgeCheck(host, onClose);

    expect(mocks.openInPopup).toHaveBeenCalledTimes(1);
    mocks.openInPopup.mock.calls[0][0].onClose();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test('asked for twice, is opened for each caller', async() => {
    const host = makeSideMenuHost({});
    const [first, second] = [vi.fn(), vi.fn()];

    await Promise.all([openAgeCheck(host, first), openAgeCheck(host, second)]);

    expect(mocks.openInPopup).toHaveBeenCalledTimes(2);
    mocks.openInPopup.mock.calls.forEach(([options]) => options.onClose());
    expect([first, second].map((onClose) => onClose.mock.calls.length)).toEqual([1, 1]);
  });
});

describe('the question before a bot\'s first page', () => {
  const confirm = (options: object = {}) => prototype.confirmBotWebView.call(makeSideMenuHost({}), {botId: BOT_ID, ...options});

  afterEach(() => setAppStateSilent('appConfig', {}));

  test('is not asked for a bot the server vouches for, whichever way its id comes', async() => {
    for(const whitelisted_bots of [[+BOT_ID], ['' + BOT_ID]]) {
      setAppStateSilent('appConfig', {whitelisted_bots});
      await confirm();
    }

    expect(mocks.confirmationPopup).not.toHaveBeenCalled();
  });

  test('is asked for any other bot, and for a vouched one when the caller must ask', async() => {
    mocks.confirmationPopup.mockResolvedValue(undefined);
    setAppStateSilent('appConfig', {whitelisted_bots: [+VIA_BOT_ID]});
    await confirm();
    expect(mocks.confirmationPopup).toHaveBeenCalledTimes(1);

    setAppStateSilent('appConfig', {whitelisted_bots: [+BOT_ID]});
    await confirm({ignoreConfirmedState: true});
    expect(mocks.confirmationPopup).toHaveBeenCalledTimes(2);
  });
});
