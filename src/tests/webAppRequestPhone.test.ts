import '@helpers/peerIdPolyfill';
import {importWebApp, MINI_APP_BOT_ID as BOT_ID, openWebApp, webAppBridge} from '@/tests/mocks/webAppBridge';
import deferredPromise from '@helpers/cancellablePromise';
import pause from '@helpers/schedulers/pause';
import rootScope from '@lib/rootScope';
import type {RequestWebViewOptions} from '@appManagers/appAttachMenuBotsManager';
import type {BotApp} from '@layer';

const mocks = vi.hoisted(() => ({
  confirmationPopup: vi.fn()
}));

vi.mock('@components/confirmationPopup', () => ({default: mocks.confirmationPopup}));

const MY_ID = (42 as UserId).toPeerId(false);

let WebApp: typeof import('@components/webApp')['default'];

beforeAll(async() => {
  WebApp = await importWebApp();
}, 120_000);

let previousMyId: PeerId;
beforeEach(() => {
  vi.clearAllMocks();
  previousMyId = rootScope.myId;
  rootScope.myId = MY_ID;
});

afterEach(() => {
  rootScope.myId = previousMyId;
});

function openMiniApp({isBotBlocked = true, webViewOptions = {}}: {
  isBotBlocked?: boolean,
  // * how it was opened
  webViewOptions?: Partial<RequestWebViewOptions>
} = {}) {
  const calls: string[] = [];
  const managers = {
    appProfileManager: {
      isUserBlocked: vi.fn(async(_userId: UserId) => isBotBlocked)
    },
    appMessagesManager: {
      unblockBot: vi.fn(async(_botId: BotId) => {
        calls.push('unblock');
      }),
      sendContact: vi.fn(async(_options: any) => {
        calls.push('send');
      })
    },
    appAttachMenuBotsManager: {
      sendWebViewData: vi.fn(async(_botId: BotId, _buttonText: string, _data: string) => {})
    }
  };

  const webApp = openWebApp(WebApp, BOT_ID, managers, {webViewOptions, forceHide: vi.fn()});

  const requestPhone = async() => {
    await webAppBridge.listeners.web_app_request_phone(undefined);
    return webAppBridge.dispatched.filter(({type}) => type === 'phone_requested').map(({data}) => data);
  };

  const sendData = (data: string) => webAppBridge.listeners.web_app_data_send({data});

  return {managers, calls, requestPhone, sendData, webApp};
}

describe('a mini app asking for the phone number', () => {
  test('leaves a blocked bot blocked while the user has not answered', async() => {
    const answer = deferredPromise<void>();
    mocks.confirmationPopup.mockReturnValue(answer);
    const {managers, requestPhone} = openMiniApp();

    const requested = requestPhone();
    await pause(0);
    expect(managers.appMessagesManager.unblockBot).not.toHaveBeenCalled();
    expect(mocks.confirmationPopup).toHaveBeenCalledTimes(1);

    answer.reject();
    await requested;
  });

  test('a cancel or a closed popup unblocks nothing and sends nothing', async() => {
    mocks.confirmationPopup.mockRejectedValue(undefined);
    const {managers, requestPhone} = openMiniApp();

    expect(await requestPhone()).toEqual([{status: 'cancelled'}]);
    expect(managers.appMessagesManager.unblockBot).not.toHaveBeenCalled();
    expect(managers.appMessagesManager.sendContact).not.toHaveBeenCalled();
  });

  test('agreeing unblocks the bot first, then sends it the contact', async() => {
    mocks.confirmationPopup.mockResolvedValue(undefined);
    const {managers, calls, requestPhone} = openMiniApp();

    expect(await requestPhone()).toEqual([{status: 'sent'}]);
    expect(managers.appMessagesManager.unblockBot).toHaveBeenCalledWith(BOT_ID);
    expect(managers.appMessagesManager.sendContact).toHaveBeenCalledWith({
      peerId: BOT_ID.toPeerId(false),
      contactPeerId: MY_ID
    });
    expect(calls).toEqual(['unblock', 'send']);
  });

  test('the question says a blocked bot will be unblocked too', async() => {
    mocks.confirmationPopup.mockRejectedValue(undefined);
    const {managers, requestPhone} = openMiniApp();

    await requestPhone();
    expect(managers.appProfileManager.isUserBlocked).toHaveBeenCalledWith(BOT_ID);
    const [{description, descriptionLangKey}] = mocks.confirmationPopup.mock.calls[0];
    expect(descriptionLangKey).toBeUndefined();
    // * no language pack is loaded here: a string renders as its key
    expect(description.textContent).toBe('AreYouSureShareMyContactInfoBot\n\nAreYouSureShareMyContactInfoBotUnblock');
  });

  test('a bot that is not blocked is asked about the number alone, and nothing is unblocked', async() => {
    mocks.confirmationPopup.mockResolvedValue(undefined);
    const {managers, calls, requestPhone} = openMiniApp({isBotBlocked: false});

    expect(await requestPhone()).toEqual([{status: 'sent'}]);
    const [{description, descriptionLangKey}] = mocks.confirmationPopup.mock.calls[0];
    expect(descriptionLangKey).toBe('AreYouSureShareMyContactInfoBot');
    expect(description).toBeUndefined();
    expect(managers.appMessagesManager.unblockBot).not.toHaveBeenCalled();
    expect(calls).toEqual(['send']);
  });

  test('a bot that could not be unblocked gets no contact, and the app hears the request was cancelled', async() => {
    mocks.confirmationPopup.mockResolvedValue(undefined);
    const {managers, requestPhone} = openMiniApp();
    managers.appMessagesManager.unblockBot.mockRejectedValue({type: 'FLOOD_WAIT_5'});

    expect(await requestPhone()).toEqual([{status: 'cancelled'}]);
    expect(managers.appMessagesManager.sendContact).not.toHaveBeenCalled();
  });
});

// * what a mini app sends back (Telegram.WebApp.sendData) reaches its bot as a press of the keyboard button that opened
// * it in the bot's chat, and once: tdesktop's WebViewInstance::botSendData (inline_bots/bot_attach_web_view.cpp)
describe('a mini app sending data to its bot', () => {
  const BOT_PEER_ID = BOT_ID.toPeerId(false);

  test('opened by a keyboard button in the bot\'s chat, sends it once, as that button, and closes', async() => {
    const {managers, sendData, webApp} = openMiniApp({
      webViewOptions: {isSimpleWebView: true, buttonText: 'Order', peerId: BOT_PEER_ID}
    });

    sendData('first');
    sendData('second');

    expect(managers.appAttachMenuBotsManager.sendWebViewData).toHaveBeenCalledTimes(1);
    expect(managers.appAttachMenuBotsManager.sendWebViewData).toHaveBeenCalledWith(BOT_ID, 'Order', 'first');
    expect(webApp.forceHide).toHaveBeenCalledTimes(1);
  });

  // * opened again the same way it is the same app (its page is shown), opened another way another one
  const button = {botId: BOT_ID, url: 'https://bot.example/', isSimpleWebView: true, buttonText: 'Order', peerId: BOT_PEER_ID};
  const namedApp = (id: string) => ({botId: BOT_ID, startParam: 'go', app: {_: 'botApp', id} as BotApp.botApp});
  test.each([
    ['opened by a keyboard button, is another app than the one an inline result\'s switch opens: only it sends', button, {...button, buttonText: 'Open', fromSwitchWebView: true}],
    // * two named apps of one bot (t.me/bot/app) asked for with the same start: the second is opened, not the first one's page shown
    ['a named app is another app than another named app of its bot', namedApp('1'), namedApp('2')]
  ])('%s', async(_, launch, another) => {
    const {getWebAppCacheKey} = await import('@components/webApp');

    expect(getWebAppCacheKey({...launch}), 'the same again').toBe(getWebAppCacheKey(launch));
    expect(getWebAppCacheKey(another), 'another').not.toBe(getWebAppCacheKey(launch));
  });

  test.each([
    ['from the side menu', {isSimpleWebView: true, fromSideMenu: true, peerId: MY_ID}],
    ['by a keyboard button outside the bot\'s chat', {isSimpleWebView: true, buttonText: 'Order', peerId: (100 as ChatId).toPeerId(true)}],
    ['by an inline result\'s switch', {isSimpleWebView: true, buttonText: 'Open', fromSwitchWebView: true, peerId: BOT_PEER_ID}],
    ['as a full mini app', {buttonText: 'Open', peerId: BOT_PEER_ID}]
  ] as [string, Partial<RequestWebViewOptions>][])('opened %s, sends nothing and stays open', async(_, webViewOptions) => {
    const {managers, sendData, webApp} = openMiniApp({webViewOptions});

    sendData('data');

    expect(managers.appAttachMenuBotsManager.sendWebViewData).not.toHaveBeenCalled();
    expect(webApp.forceHide).not.toHaveBeenCalled();
  });
});
