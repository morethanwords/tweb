/*
 * A bot's page asks what it has to ask before it loads.
 *
 * A game learns who opens it: the first game of a bot asks whether the bot may pass the user's name and id to its
 * pages, as tdesktop (BotGameUrlClickHandler) and Android (showOpenGameAlert) ask - once per bot, never for a verified
 * one, and nothing of the page loads before the user agrees.
 *
 * A bot of the side menu that asks for the terms of mini apps (side_menu_disclaimer_needed) has them agreed to before
 * its app opens, whether or not it is in the menu already, as Android's side menu has it; the server is told as the
 * bot is added.
 */

import '@/tests/mocks/chatInputIntegrationUi';

const mocks = vi.hoisted(() => ({
  confirmationPopup: vi.fn(),
  openGameInAppBrowser: vi.fn(),
  openWebApp: vi.fn()
}));

vi.mock('@components/confirmationPopup', () => ({default: mocks.confirmationPopup}));
vi.mock('@components/wrappers/peerTitle', () => ({default: async() => document.createElement('span')}));
vi.mock('@components/browser', () => ({
  openGameInAppBrowser: mocks.openGameInAppBrowser,
  openWebAppInAppBrowser: mocks.openWebApp
}));
vi.mock('@components/popups/webApp', () => ({default: mocks.openWebApp}));

import {AppImManager} from '@lib/appImManager';
import apiManagerProxy from '@lib/apiManagerProxy';
import rootScope from '@lib/rootScope';
import {setAppStateSilent} from '@stores/appState';
import '@helpers/peerIdPolyfill';
import noop from '@helpers/noop';
import type {Message} from '@layer';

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
        requestWebView: vi.fn(async() => ({_: 'webViewResultUrl', url: 'https://bot.example/', pFlags: {}}))
      }
    },
    confirmBotWebView: prototype.confirmBotWebView,
    confirmBotWebViewInner: prototype.confirmBotWebViewInner,
    pushBotIdAsConfirmed: prototype.pushBotIdAsConfirmed,
    toggleBotInAttachMenu: prototype.toggleBotInAttachMenu,
    acceptAttachMenuBotDisclaimer: prototype.acceptAttachMenuBotDisclaimer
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
    const {getCurrentAccount, setAccountSwitchingTo} = await import('@lib/accounts/getCurrentAccount');
    const host = makeHost();
    mocks.confirmationPopup.mockImplementation(async() => {
      setAccountSwitchingTo(getCurrentAccount() === 1 ? 2 : 1);
    });
    try {
      await play(host);
    } finally {
      setAccountSwitchingTo(undefined);
    }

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
});
