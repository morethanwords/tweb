// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import {compile} from 'sass';
import noop from '@helpers/noop';
import pause from '@helpers/schedulers/pause';
import deferredPromise from '@helpers/cancellablePromise';
import rootScope from '@lib/rootScope';
import {setAppStateSilent} from '@stores/appState';
import {registerHotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {ChatType} from '@components/chat/chatType';
import {makePreparedInlineMessage} from '@components/popupSandbox/fixtures';
import {startAccountSwitch} from '@/tests/helpers/accountSwitch';
import {appendFrame} from '@/tests/helpers/appWindowFrame';
import {
  constructWebApp,
  importWebApp,
  MINI_APP_BOT_ID as BOT_ID,
  openWebApp,
  resetWebAppBridge,
  webAppBridge,
  NO_MEDIA_ACCESS_BOTS_MANAGER
} from '@/tests/mocks/webAppBridge';
import type {MTAppConfig} from '@/appConfig';
import type {RequestWebViewOptions} from '@appManagers/appAttachMenuBotsManager';
import type {BotApp} from '@layer';
import type {TelegramWebViewEventMap} from '@types';

const BOT_NAME = 'Shop Bot';
const APP_NAME = 'Daily Quiz';
const MENU_NAME = 'Shop';

const mocks = vi.hoisted(() => ({
  showWebAppAlert: vi.fn(async(): Promise<{buttonId?: string}> => ({})),
  safeWindowOpen: vi.fn(),
  confirmationPopup: vi.fn(),
  pickUser: vi.fn(),
  toastNew: vi.fn(),
  emojiStatusPopup: vi.fn(),
  preparedMessagePopup: vi.fn(),
  peerPopup: vi.fn((_type: string, _options: any) => ({show: vi.fn()})),
  downloadToDisc: vi.fn(async(_options: any) => {}),
  buttonEmoji: vi.fn((_options: {docId: any}) => ({container: document.createElement('span')}))
}));

vi.mock('@components/popups/webAppAlert', () => ({default: mocks.showWebAppAlert}));
vi.mock('@helpers/dom/safeWindowOpen', () => ({default: mocks.safeWindowOpen}));
vi.mock('@helpers/themeController', () => ({
  default: {
    isNight: () => false,
    getThemeParamsForWebView: () => ({bg_color: '#ffffff'}),
    applyAppColor() {}
  }
}));
vi.mock('@components/wrappers/getPeerTitle', () => ({default: async() => BOT_NAME}));
vi.mock('@components/wrappers/peerTitle', async() => {
  const {textSpan} = await import('@/tests/helpers/domMocks');
  return {default: async() => Object.assign(textSpan(BOT_NAME), {dir: 'auto'})};
});
vi.mock('@components/confirmationPopup', () => ({default: mocks.confirmationPopup}));
vi.mock('@components/popups/pickUser', () => ({showPickUser3Popup: mocks.pickUser}));
vi.mock('@components/toast', async(importOriginal) => ({
  ...(await importOriginal<typeof import('@components/toast')>()),
  toastNew: mocks.toastNew
}));
vi.mock('@components/popups/webAppEmojiStatusAccess', () => ({default: mocks.emojiStatusPopup}));
vi.mock('@components/popups/webAppPreparedMessage', () => ({default: mocks.preparedMessagePopup}));
vi.mock('@components/popups/peer', () => ({default: mocks.peerPopup}));
vi.mock('@lib/appDownloadManager', () => ({default: {downloadToDisc: mocks.downloadToDisc}}));
vi.mock('@components/wrappers/customEmojiSimple', () => ({wrapAdaptiveCustomEmoji: mocks.buttonEmoji}));

let WebApp: typeof import('@components/webApp')['default'];

beforeAll(async() => {
  WebApp = await importWebApp();
}, 120_000);

beforeEach(() => {
  vi.clearAllMocks();
  mocks.confirmationPopup.mockReset();
  mocks.pickUser.mockReset();
  resetWebAppBridge();
});

describe('a popup a mini app asks for', () => {
  const OK = {type: 'ok' as const, text: '', id: 'ok'};

  function openPopup(params: TelegramWebViewEventMap['web_app_open_popup']) {
    constructWebApp(WebApp);
    return webAppBridge.listeners.web_app_open_popup(params);
  }

  test('is shown while it holds what a popup may', async() => {
    await openPopup({title: 'T'.repeat(64), message: 'M'.repeat(256), buttons: [OK, {type: 'default', text: 'B'.repeat(64), id: 'b'}]});
    expect(mocks.showWebAppAlert).toHaveBeenCalledTimes(1);
    expect(webAppBridge.dispatched).toEqual([{type: 'popup_closed', data: {}}]);
  });

  test.each([
    ['a message', {message: 'AV'.repeat(50000), buttons: [OK]}],
    ['a title', {title: 'AV'.repeat(50000), message: 'M', buttons: [OK]}],
    ['a button', {message: 'M', buttons: [{type: 'default' as const, text: 'AV'.repeat(50000), id: 'b'}]}],
    ['buttons', {message: 'M', buttons: Array.from({length: 20000}, (_, i) => ({...OK, id: '' + i}))}]
  ])('is not shown with %s longer than a popup may hold', async(_, params) => {
    await openPopup(params);
    expect(mocks.showWebAppAlert).not.toHaveBeenCalled();
  });
});

test('sharing a prepared message reports success and leaves the mini app open', async() => {
  const forceHide = vi.fn();
  const message = makePreparedInlineMessage({send_message: {_: 'botInlineMessageText', pFlags: {}, message: 'A trip'}});
  openWebApp(WebApp, BOT_ID, {appBotsManager: {getPreparedMessage: async() => message}}, {forceHide});

  await webAppBridge.listeners.web_app_send_prepared_message({id: 'prepared'});
  mocks.preparedMessagePopup.mock.calls[0][0].onFinish();

  expect(webAppBridge.dispatched).toEqual([{type: 'prepared_message_sent', data: undefined}]);
  expect(forceHide).not.toHaveBeenCalled();
});

test('a prepared message that cannot be had is answered as an expired one', async() => {
  const getPreparedMessage = vi.fn(async() => {
    throw {type: 'MESSAGE_ID_INVALID', code: 400};
  });
  openWebApp(WebApp, BOT_ID, {appBotsManager: {getPreparedMessage}});

  await webAppBridge.listeners.web_app_send_prepared_message({id: 'prepared'});

  expect(getPreparedMessage).toHaveBeenCalled();
  await vi.waitFor(() => expect(webAppBridge.dispatched).toEqual([{type: 'prepared_message_failed', data: {error: 'MESSAGE_EXPIRED'}}]));
});

describe('a mini app opening a link', () => {
  async function openLink(url: string, appConfig: Pick<MTAppConfig, 'web_app_allowed_protocols'>) {
    const getAppConfig = vi.fn(async() => appConfig);
    openWebApp(WebApp, BOT_ID, {apiManager: {getAppConfig}});

    webAppBridge.listeners.web_app_open_link({url});
    await vi.waitFor(() => expect(getAppConfig).toHaveBeenCalled());
    await pause(0);
  }

  test('opens an https link when the server names no protocols, as the official clients do', async() => {
    await openLink('https://example.com/a', {});
    expect(mocks.safeWindowOpen).toHaveBeenCalledWith('https://example.com/a');
  });

  test('opens a link of a protocol the server allows', async() => {
    await openLink('tonconnect://x', {web_app_allowed_protocols: ['tonconnect']});
    expect(mocks.safeWindowOpen).toHaveBeenCalledWith('tonconnect://x');
  });

  test('refuses a protocol that is not in the server\'s list', async() => {
    await openLink('https://example.com/a', {web_app_allowed_protocols: ['tonconnect']});
    expect(mocks.safeWindowOpen).not.toHaveBeenCalled();
  });

  test('refuses a script link when the server names no protocols', async() => {
    await openLink('javascript:alert(1)', {});
    expect(mocks.safeWindowOpen).not.toHaveBeenCalled();
  });

  test('refuses a shorthand that the browser would read as a path of the app when the server names no protocols', async() => {
    await openLink('https:example.com', {});
    expect(mocks.safeWindowOpen).not.toHaveBeenCalled();
  });
});

describe('a mini app reading the clipboard', () => {
  const readText = vi.fn(async() => 'secret');

  beforeEach(() => {
    Object.assign(navigator, {permissions: {query: async() => ({state: 'prompt'})}, clipboard: {readText}});
  });

  afterEach(() => {
    delete (navigator as any).permissions;
    delete (navigator as any).clipboard;
    delete (navigator as any).userActivation;
    document.body.replaceChildren();
    setAppStateSilent('appConfig', {});
  });

  const setPressed = (win: Window, isActive: boolean) => {
    Object.defineProperty(win.navigator, 'userActivation', {configurable: true, value: {isActive}});
  };

  async function read(whitelisted_bots: BotId[], prepare?: (webApp: any) => void) {
    setAppStateSilent('appConfig', {whitelisted_bots});
    const webApp = constructWebApp(WebApp);
    webApp.body.append(webApp.telegramWebView.iframe);
    document.body.append(webApp.body);
    webApp.telegramWebView.iframe.focus();
    prepare?.(webApp);
    await webAppBridge.listeners.web_app_read_text_from_clipboard({req_id: '1'});
    return webAppBridge.dispatched;
  }

  test('gets it when the server vouches for the bot', async() => {
    expect(await read([BOT_ID])).toEqual([{type: 'clipboard_text_received', data: {req_id: '1', data: 'secret'}}]);
  });

  test('gets nothing when the browser does not let it', async() => {
    readText.mockRejectedValueOnce(new DOMException('Read permission denied.', 'NotAllowedError'));
    expect(await read([BOT_ID])).toEqual([{type: 'clipboard_text_received', data: {req_id: '1'}}]);
  });

  test('gets nothing with no press just made, though the bot is in the attachment menu', async() => {
    readText.mockClear();
    setPressed(window, false);
    expect(await read([], (webApp) => webApp.attachMenuBot = {bot_id: BOT_ID, pFlags: {}})).toEqual([{type: 'clipboard_text_received', data: {req_id: '1'}}]);
    expect(readText).not.toHaveBeenCalled();
  });

  test('gets it by a press in the other window its frame is in', async() => {
    const other = appendFrame();
    readText.mockClear();
    const readOther = vi.fn(async() => 'other secret');
    Object.assign(other.contentWindow!.navigator, {clipboard: {readText: readOther}});
    setPressed(window, false);
    setPressed(other.contentWindow!, true);
    expect(await read([], (webApp) => {
      webApp.attachMenuBot = {bot_id: BOT_ID, pFlags: {}};
      other.contentDocument!.body.append(webApp.body);
      webApp.telegramWebView.iframe.focus();
    })).toEqual([{type: 'clipboard_text_received', data: {req_id: '1', data: 'other secret'}}]);
    expect(readText).not.toHaveBeenCalled();
  });

  test('gets nothing by a press in the chat beside it', async() => {
    readText.mockClear();
    setPressed(window, true);
    const field = document.body.appendChild(document.createElement('input'));
    expect(await read([BOT_ID], () => field.focus())).toEqual([{type: 'clipboard_text_received', data: {req_id: '1'}}]);
    expect(readText).not.toHaveBeenCalled();
  });

  test('gets nothing, and the clipboard is not touched, for any other bot', async() => {
    readText.mockClear();
    expect(await read([])).toEqual([{type: 'clipboard_text_received', data: {req_id: '1'}}]);
    expect(readText).not.toHaveBeenCalled();
  });
});

describe('a mini app that opens in full screen', () => {
  const requestFullscreen = vi.fn(function(this: HTMLElement) {
    return this.isConnected ? Promise.resolve() : Promise.reject(new TypeError('Element not in the document'));
  });

  beforeEach(() => {
    requestFullscreen.mockClear();
    (HTMLElement.prototype as any).requestFullscreen = requestFullscreen;
  });

  afterEach(() => {
    delete (HTMLElement.prototype as any).requestFullscreen;
  });

  test('asks for it once its page is in the document, not before', async() => {
    const body = document.createElement('div');
    const webApp = Object.assign(Object.create(WebApp.prototype), {
      attachMenuBot: {_: 'attachMenuBot', bot_id: BOT_ID, short_name: 'app', pFlags: {}, icons: []},
      webViewResultUrl: {_: 'webViewResultUrl', url: 'https://bot.example/', pFlags: {}},
      webViewOptions: {botId: BOT_ID, fullscreen: true},
      managers: {
        appAttachMenuBotsManager: {getAttachMenuBot: async(): Promise<undefined> => undefined},
        appBotsManager: NO_MEDIA_ACCESS_BOTS_MANAGER
      },
      title: document.createElement('div'),
      header: document.createElement('div'),
      body,
      getBotInfo: async() => ({}),
      setBodyColor: noop,
      setHeaderColor: noop,
      listenerSetter: {add: () => noop}
    });

    const mounted = deferredPromise<void>();
    const inited = webApp.init(() => mounted);
    await vi.waitFor(() => expect(webApp.telegramWebView).toBeTruthy());
    await pause(0);

    document.body.append(body);
    mounted.resolve();
    await inited;
    await pause(0);

    expect(requestFullscreen).toHaveBeenCalledTimes(1);
    expect(webAppBridge.dispatched.filter(({type}) => type === 'fullscreen_failed')).toEqual([]);
    body.remove();
  });
});

describe('mini app title', () => {
  const namedApp = (title: string) => ({_: 'botApp', id: '1', title, short_name: 'quiz'} as BotApp.botApp);

  test.each([
    ['a named app, by its own name', {webViewOptions: {app: namedApp(APP_NAME)}}, APP_NAME],
    ['a named app with no name, by the bot\'s name', {webViewOptions: {app: namedApp('')}}, BOT_NAME],
    [
      'a named app with no name of a bot in the attachment menu, by the bot\'s name',
      {webViewOptions: {app: namedApp('')}, attachMenuBot: {bot_id: BOT_ID, short_name: MENU_NAME}},
      BOT_NAME
    ],
    ['the bot\'s main app, by the bot\'s name', {}, BOT_NAME],
    ['an app from the attachment menu, by the menu\'s name', {attachMenuBot: {bot_id: BOT_ID, short_name: MENU_NAME}}, MENU_NAME]
  ])('%s', async(_, fields, title) => {
    expect(await openWebApp(WebApp, BOT_ID, {}, fields).getTitle(true)).toBe(title);
  });

  test('a named app\'s title in its header is in a direction of its own, as a bot\'s name is', async() => {
    const title = await openWebApp(WebApp, BOT_ID, {}, {webViewOptions: {app: namedApp(APP_NAME)}}).getTitle(false) as HTMLElement;

    expect(title.textContent).toBe(APP_NAME);
    expect(title.getAttribute('dir')).toBe('auto');
  });

  describe('the frame of a mini app', () => {
    const initWith = async(plainTitle?: string) => {
      const webApp = openWebApp(WebApp, BOT_ID, {
        appAttachMenuBotsManager: {getAttachMenuBot: async(): Promise<void> => {}},
        appBotsManager: NO_MEDIA_ACCESS_BOTS_MANAGER
      }, {
        webViewOptions: {app: namedApp(APP_NAME)},
        header: document.createElement('div'),
        title: document.createElement('div'),
        body: document.createElement('div'),
        listenerSetter: {add: () => noop},
        getBotInfo: async() => ({}),
        setBodyColor: noop,
        setHeaderColor: noop
      });
      const getTitle = vi.spyOn(webApp, 'getTitle');
      await webApp.init(() => {}, plainTitle);
      return {frame: webApp.body.querySelector('iframe'), titlesAsked: getTitle.mock.calls.map(([plain]) => plain)};
    };

    test('is named by the title its opener hands over, not looked up again', async() => {
      const {frame, titlesAsked} = await initWith('Quiz from the tab');
      expect(frame.title).toBe('Quiz from the tab');
      expect(titlesAsked).not.toContain(true);
    });

    test('is named by its own title when its opener has none', async() => {
      const {frame} = await initWith();
      expect(frame.title).toBe(APP_NAME);
    });
  });
});

describe('a mini app asking for the right to write to the user', () => {
  function openWriteAccessMiniApp(canSendMessage: () => Promise<boolean>) {
    const managers = {
      appBotsManager: {
        canSendMessage: vi.fn(canSendMessage),
        allowSendMessage: vi.fn(async() => true)
      }
    };

    openWebApp(WebApp, BOT_ID, managers);

    const requestWriteAccess = async() => {
      // The real bridge ignores the handler's promise, so a rejection here would go unhandled.
      const rejection = await webAppBridge.listeners.web_app_request_write_access(undefined).then((): unknown => undefined, (err: unknown): unknown => err);
      expect(rejection).toBeUndefined();
      return webAppBridge.dispatched.filter(({type}) => type === 'write_access_requested').map(({data}) => data);
    };

    return {managers, requestWriteAccess};
  }

  test('hears it was cancelled when the check itself fails', async() => {
    const {requestWriteAccess} = openWriteAccessMiniApp(() => Promise.reject({type: 'FLOOD_WAIT_5'}));

    expect(await requestWriteAccess()).toEqual([{status: 'cancelled'}]);
    expect(mocks.confirmationPopup).not.toHaveBeenCalled();
  });

  test('is told it is allowed when the bot can already write', async() => {
    const {requestWriteAccess} = openWriteAccessMiniApp(async() => true);

    expect(await requestWriteAccess()).toEqual([{status: 'allowed'}]);
  });

  test('asks the user otherwise, and is told it is allowed once they agree', async() => {
    const answer = deferredPromise<void>();
    mocks.confirmationPopup.mockReturnValue(answer);
    const {managers, requestWriteAccess} = openWriteAccessMiniApp(async() => false);

    const requested = requestWriteAccess();
    await pause(0);
    expect(mocks.confirmationPopup).toHaveBeenCalledTimes(1);
    expect(managers.appBotsManager.allowSendMessage).not.toHaveBeenCalled();

    answer.resolve();
    expect(await requested).toEqual([{status: 'allowed'}]);
    expect(managers.appBotsManager.allowSendMessage).toHaveBeenCalledWith(BOT_ID);
  });
});

describe('mini app phone and data requests', () => {
  const MY_ID = (42 as UserId).toPeerId(false);
  let previousMyId: PeerId;

  beforeEach(() => {
    previousMyId = rootScope.myId;
    rootScope.myId = MY_ID;
  });

  afterEach(() => {
    rootScope.myId = previousMyId;
  });

  function openPhoneMiniApp({isBotBlocked = true, webViewOptions = {}}: {
    isBotBlocked?: boolean,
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
      const {managers, requestPhone} = openPhoneMiniApp();

      const requested = requestPhone();
      await pause(0);
      expect(managers.appMessagesManager.unblockBot).not.toHaveBeenCalled();
      expect(mocks.confirmationPopup).toHaveBeenCalledTimes(1);

      answer.reject();
      await requested;
    });

    test('a cancel or a closed popup unblocks nothing and sends nothing', async() => {
      mocks.confirmationPopup.mockRejectedValue(undefined);
      const {managers, requestPhone} = openPhoneMiniApp();

      expect(await requestPhone()).toEqual([{status: 'cancelled'}]);
      expect(managers.appMessagesManager.unblockBot).not.toHaveBeenCalled();
      expect(managers.appMessagesManager.sendContact).not.toHaveBeenCalled();
    });

    test('agreeing unblocks the bot first, then sends it the contact', async() => {
      mocks.confirmationPopup.mockResolvedValue(undefined);
      const {managers, calls, requestPhone} = openPhoneMiniApp();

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
      const {managers, requestPhone} = openPhoneMiniApp();

      await requestPhone();
      expect(managers.appProfileManager.isUserBlocked).toHaveBeenCalledWith(BOT_ID);
      const [{description, descriptionLangKey}] = mocks.confirmationPopup.mock.calls[0];
      expect(descriptionLangKey).toBeUndefined();
      expect(description.textContent).toBe('AreYouSureShareMyContactInfoBot\n\nAreYouSureShareMyContactInfoBotUnblock');
    });

    test('a bot that is not blocked is asked about the number alone, and nothing is unblocked', async() => {
      mocks.confirmationPopup.mockResolvedValue(undefined);
      const {managers, calls, requestPhone} = openPhoneMiniApp({isBotBlocked: false});

      expect(await requestPhone()).toEqual([{status: 'sent'}]);
      const [{description, descriptionLangKey}] = mocks.confirmationPopup.mock.calls[0];
      expect(descriptionLangKey).toBe('AreYouSureShareMyContactInfoBot');
      expect(description).toBeUndefined();
      expect(managers.appMessagesManager.unblockBot).not.toHaveBeenCalled();
      expect(calls).toEqual(['send']);
    });

    test('a bot that could not be unblocked gets no contact, and the app hears the request was cancelled', async() => {
      mocks.confirmationPopup.mockResolvedValue(undefined);
      const {managers, requestPhone} = openPhoneMiniApp();
      managers.appMessagesManager.unblockBot.mockRejectedValue({type: 'FLOOD_WAIT_5'});

      expect(await requestPhone()).toEqual([{status: 'cancelled'}]);
      expect(managers.appMessagesManager.sendContact).not.toHaveBeenCalled();
    });
  });

  describe('a mini app sending data to its bot', () => {
    const BOT_PEER_ID = BOT_ID.toPeerId(false);

    test('opened by a keyboard button in the bot\'s chat, sends it once, as that button, and closes', async() => {
      const {managers, sendData, webApp} = openPhoneMiniApp({
        webViewOptions: {isSimpleWebView: true, buttonText: 'Order', peerId: BOT_PEER_ID}
      });

      sendData('first');
      sendData('second');

      expect(managers.appAttachMenuBotsManager.sendWebViewData).toHaveBeenCalledTimes(1);
      expect(managers.appAttachMenuBotsManager.sendWebViewData).toHaveBeenCalledWith(BOT_ID, 'Order', 'first');
      expect(webApp.forceHide).toHaveBeenCalledTimes(1);
    });

    const button = {botId: BOT_ID, url: 'https://bot.example/', isSimpleWebView: true, buttonText: 'Order', peerId: BOT_PEER_ID};
    const namedApp = (id: string) => ({botId: BOT_ID, startParam: 'go', app: {_: 'botApp', id} as BotApp.botApp});
    test.each([
      ['opened by a keyboard button, is another app than the one an inline result\'s switch opens: only it sends', button, {...button, buttonText: 'Open', fromSwitchWebView: true}],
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
      const {managers, sendData, webApp} = openPhoneMiniApp({webViewOptions});

      sendData('data');

      expect(managers.appAttachMenuBotsManager.sendWebViewData).not.toHaveBeenCalled();
      expect(webApp.forceHide).not.toHaveBeenCalled();
    });
  });
});

test('both mini app buttons keep room for the spinner when it replaces the label', () => {
  const {body, footer} = constructWebApp(WebApp);
  const style = document.createElement('style');
  style.textContent = compile('src/scss/partials/_webApp.scss').css;
  body.append(style);
  document.body.append(body);
  onTestFinished(() => body.remove());

  const button = {is_visible: true, is_active: false, text: 'Book', is_progress_visible: true};
  webAppBridge.listeners.web_app_setup_main_button(button);
  webAppBridge.listeners.web_app_setup_secondary_button({...button, position: 'left'});

  const spinners = footer.querySelectorAll('.preloader');
  expect(spinners).toHaveLength(2);
  for(const spinner of spinners) {
    // The absolute spinner cannot give its overflow-hidden parent any height.
    expect(getComputedStyle(spinner.parentElement).minHeight).toBe('100%');
  }
});

test.each([
  ['top', 'position-top'],
  ['left popup active whole', 'position-left']
])('the second button placed at "%s" puts no other class on the app\'s footer', (position, className) => {
  const webApp = constructWebApp(WebApp);
  const button = {is_visible: true, is_active: true, text: 'Go', color: '#ffffff', text_color: '#000000'};
  webAppBridge.listeners.web_app_setup_main_button(button);
  webAppBridge.listeners.web_app_setup_secondary_button({...button, position});

  expect([...webApp.footer.classList].sort()).toEqual(['has-two-buttons', 'is-visible', className, 'web-app-footer']);
});

describe('a question of a mini app', () => {
  const SAID_NO = {
    web_app_request_phone: {type: 'phone_requested', data: {status: 'cancelled'}},
    web_app_request_write_access: {type: 'write_access_requested', data: {status: 'cancelled'}},
    web_app_open_popup: {type: 'popup_closed', data: {}},
    web_app_request_emoji_status_access: {type: 'emoji_status_access_requested', data: {status: 'cancelled'}},
    web_app_request_chat: {type: 'requested_chat_failed', data: {req_id: 'r1'}},
    web_app_open_invoice: {type: 'invoice_closed', data: {slug: 's1', status: 'cancelled'}},
    web_app_request_location: {type: 'location_requested', data: {available: false}},
    web_app_request_file_download: {type: 'file_download_requested', data: {status: 'cancelled'}},
    web_app_read_text_from_clipboard: {type: 'clipboard_text_received', data: {req_id: 'r1'}}
  };
  const managers = {
    appProfileManager: {isUserBlocked: async() => false, getCachedFullUser: async() => ({pFlags: {}})},
    appStickersManager: {getLocalStickerSet: async(): Promise<undefined> => undefined},
    appBotsManager: {
      canSendMessage: async() => false,
      readBotInternalStorage: async(): Promise<undefined> => undefined,
      checkDownloadFileParams: async() => true
    },
    appMessagesManager: {sendContact: async() => {}},
    appAttachMenuBotsManager: {getRequestedWebViewButton: vi.fn(async(): Promise<undefined> => undefined)}
  };

  // * a site the user already let read the clipboard
  beforeEach(() => {
    Object.defineProperty(navigator, 'permissions', {configurable: true, value: {query: async() => ({state: 'granted'})}});
    Object.defineProperty(navigator, 'clipboard', {configurable: true, value: {readText: async() => 'a password'}});
  });

  afterEach(() => {
    delete (navigator as any).permissions;
    delete (navigator as any).clipboard;
  });

  test.each(Object.entries(SAID_NO))('out of sight, %s is refused without asking', async(event, answer) => {
    const webApp = constructWebApp(WebApp, {botId: BOT_ID}, managers);
    Object.assign(webApp, {isInForeground: () => false, attachMenuBot: {pFlags: {}}});
    await webAppBridge.listeners[event]({
      req_id: 'r1',
      slug: 's1',
      message: 'Hi',
      buttons: [{type: 'ok', id: 'ok', text: ''}],
      file_name: 'a.pdf',
      url: 'https://bot.example/a.pdf'
    });

    expect(webAppBridge.dispatched).toEqual([answer]);
    expect(mocks.confirmationPopup).not.toHaveBeenCalled();
    expect(mocks.showWebAppAlert).not.toHaveBeenCalled();
    expect(mocks.emojiStatusPopup).not.toHaveBeenCalled();
    expect(managers.appAttachMenuBotsManager.getRequestedWebViewButton).not.toHaveBeenCalled();
    expect(mocks.peerPopup).not.toHaveBeenCalled();
  });

  test.each([
    'web_app_request_phone',
    'web_app_request_write_access',
    'web_app_request_chat',
    'web_app_request_emoji_status_access'
  ] as const)('put away while %s waits for the server, it is refused too', async(event) => {
    const webApp = constructWebApp(WebApp, {botId: BOT_ID}, managers);
    let isInForeground = true;
    Object.assign(webApp, {isInForeground: () => isInForeground});
    managers.appAttachMenuBotsManager.getRequestedWebViewButton.mockResolvedValueOnce({type: {_: 'buttonTypeRequestPeer', button_id: 1, peer_type: {_: 'requestPeerTypeUser'}}} as any);
    const asked = webAppBridge.listeners[event]({req_id: 'r1'});
    isInForeground = false;
    await asked;

    expect(webAppBridge.dispatched).toEqual([SAID_NO[event]]);
    expect(mocks.confirmationPopup).not.toHaveBeenCalled();
    expect(mocks.emojiStatusPopup).not.toHaveBeenCalled();
  });

  test.each([[false, 1], [true, 0]])('a location found after the app restarted without the access to it is not given: %s', async(restarted, answers) => {
    let found!: PositionCallback;
    Object.defineProperty(navigator, 'geolocation', {configurable: true, value: {getCurrentPosition: (callback: PositionCallback) => found = callback}});
    const webApp = constructWebApp(WebApp, {botId: BOT_ID}, {...managers, appBotsManager: {...managers.appBotsManager, readBotInternalStorage: async() => 'true'}});
    await webAppBridge.listeners['web_app_request_location'](undefined);
    if(restarted) webApp.telegramWebView = {...webApp.telegramWebView};
    found({coords: {latitude: 1, longitude: 2}} as GeolocationPosition);
    delete (navigator as any).geolocation;

    expect(webAppBridge.dispatched).toHaveLength(answers);
  });

  test.each(['web_app_request_phone', 'web_app_request_write_access'])('%s takes no key pressed for the app itself', async(event) => {
    mocks.confirmationPopup.mockRejectedValue(undefined);
    openWebApp(WebApp, BOT_ID, managers);
    await webAppBridge.listeners[event](undefined);

    expect(mocks.confirmationPopup).toHaveBeenCalledWith(expect.objectContaining({holdPresses: true}));
  });

  test('neither does the one about a file to download', async() => {
    const webApp = constructWebApp(WebApp, {botId: BOT_ID}, managers);
    await webApp.handleFileDownload({file_name: 'a.pdf', url: 'https://bot.example/a.pdf'});

    expect(mocks.peerPopup).toHaveBeenCalledWith('popup-confirmation', expect.objectContaining({holdPresses: true}));
  });
});

describe('mini app switch inline query', () => {
  const CHAT_A = (100 as ChatId).toPeerId(true);
  const CHAT_B = (200 as ChatId).toPeerId(true);
  const CHAT_C = (300 as ChatId).toPeerId(true);
  const QUERY = 'cats';

  function openSwitchInlineMiniApp(
    opened: {peerId?: PeerId, threadId?: number},
    openChat: {peerId: PeerId, threadId?: number, type?: ChatType},
    {migratedTo, canSendInline = true, onMigratedLookup, onOpen, isChatColumnShown = true, joinChat}: {
      joinChat?: object,
      migratedTo?: PeerId,
      canSendInline?: boolean,
      onMigratedLookup?: () => void,
      onOpen?: () => void,
      isChatColumnShown?: boolean
    } = {}
  ) {
    const switchInlineQuery = vi.fn();
    const setInnerPeer = vi.fn(async() => onOpen?.());
    const canSendToPeer = vi.fn(async() => canSendInline);
    registerHotReloadGuard({appImManager: {
      chat: {type: ChatType.Chat, ...openChat},
      setInnerPeer,
      isChatColumnShown: () => isChatColumnShown
    }} as any);

    const webApp = constructWebApp(WebApp, {botId: BOT_ID, ...opened}, {
      appUsersManager: {getUser: async() => ({_: 'user', id: BOT_ID, bot_inline_placeholder: 'Search…'})},
      appPeersManager: {getPeerMigratedTo: async(): Promise<PeerId | undefined> => {
        onMigratedLookup?.();
        return migratedTo;
      }},
      appMessagesManager: {canSendToPeer},
      appInlineBotsManager: {switchInlineQuery}
    });
    webApp.joinChat = joinChat;

    return {
      switchInlineQuery,
      setInnerPeer,
      canSendToPeer,
      ask: (chatTypes?: string[]) => webAppBridge.listeners.web_app_switch_inline_query({query: QUERY, chat_types: chatTypes})
    };
  }

  test('the query goes to the chat the app was opened in, which is opened for it, not to the chat open now', async() => {
    const {switchInlineQuery, setInnerPeer, canSendToPeer, ask} = openSwitchInlineMiniApp({peerId: CHAT_A, threadId: 3}, {peerId: CHAT_B});
    await ask();
    expect(canSendToPeer).toHaveBeenCalledWith(CHAT_A, 3, 'send_inline');
    expect(switchInlineQuery).toHaveBeenCalledWith(CHAT_A, 3, BOT_ID, QUERY);
    expect(setInnerPeer).toHaveBeenCalledWith({peerId: CHAT_A, threadId: 3});
  });

  test('an app opened from no chat has none to put the query in', async() => {
    const {switchInlineQuery, setInnerPeer, ask} = openSwitchInlineMiniApp({}, {peerId: CHAT_B});
    await ask();
    expect(switchInlineQuery).not.toHaveBeenCalled();
    expect(setInnerPeer).not.toHaveBeenCalled();
  });

  test('an invite\'s check has no chat to put the query in, not even its bot\'s', async() => {
    const {switchInlineQuery, setInnerPeer, ask} = openSwitchInlineMiniApp({peerId: BOT_ID.toPeerId(false)}, {peerId: CHAT_B}, {joinChat: {queryIds: ['1']}});
    await ask();
    expect(switchInlineQuery).not.toHaveBeenCalled();
    expect(setInnerPeer).not.toHaveBeenCalled();
  });

  test('in the chat it was opened in, the query goes there as before', async() => {
    const {switchInlineQuery, setInnerPeer, ask} = openSwitchInlineMiniApp({peerId: CHAT_A}, {peerId: CHAT_A});
    await ask();
    expect(switchInlineQuery).toHaveBeenCalledWith(CHAT_A, undefined, BOT_ID, QUERY);
    expect(setInnerPeer).not.toHaveBeenCalled();
  });

  test('kinds of chat to pick from: the picked chat, as before', async() => {
    mocks.pickUser.mockResolvedValue(CHAT_B);
    const {switchInlineQuery, setInnerPeer, ask} = openSwitchInlineMiniApp({}, {peerId: CHAT_A, threadId: 3});
    await ask(['groups']);
    expect(mocks.pickUser).toHaveBeenCalledWith(['groups'], ['send_inline']);
    expect(setInnerPeer).toHaveBeenCalledWith({peerId: CHAT_B, threadId: undefined});
    expect(switchInlineQuery).toHaveBeenCalledWith(CHAT_B, undefined, BOT_ID, QUERY);
  });

  test('a basic group upgraded while the app was open gets the query in its supergroup', async() => {
    const {switchInlineQuery, setInnerPeer, ask} = openSwitchInlineMiniApp({peerId: CHAT_A}, {peerId: CHAT_C}, {migratedTo: CHAT_C});
    await ask();
    expect(switchInlineQuery).toHaveBeenCalledWith(CHAT_C, undefined, BOT_ID, QUERY);
    expect(setInnerPeer).not.toHaveBeenCalled();
  });

  test('a chat that takes no inline results is said so, and neither opened nor written into', async() => {
    const {switchInlineQuery, setInnerPeer, ask} = openSwitchInlineMiniApp({peerId: CHAT_A}, {peerId: CHAT_B}, {canSendInline: false});
    await ask();
    expect(mocks.toastNew).toHaveBeenCalledWith({langPackKey: 'GlobalAttachInlineRestricted'});
    expect(setInnerPeer).not.toHaveBeenCalled();
    expect(switchInlineQuery).not.toHaveBeenCalled();
  });

  test('the chat open in another view (its scheduled messages) is opened for it', async() => {
    const {switchInlineQuery, setInnerPeer, ask} = openSwitchInlineMiniApp({peerId: CHAT_A}, {peerId: CHAT_A, type: ChatType.Scheduled});
    await ask();
    expect(setInnerPeer).toHaveBeenCalledWith({peerId: CHAT_A, threadId: undefined});
    expect(switchInlineQuery).toHaveBeenCalledWith(CHAT_A, undefined, BOT_ID, QUERY);
  });

  test('the chat covered by another column of a phone (the bot\'s profile) is brought back for it', async() => {
    const {switchInlineQuery, setInnerPeer, ask} = openSwitchInlineMiniApp({peerId: CHAT_A}, {peerId: CHAT_A}, {isChatColumnShown: false});
    await ask();
    expect(setInnerPeer).toHaveBeenCalledWith({peerId: CHAT_A, threadId: undefined});
    expect(switchInlineQuery).toHaveBeenCalledWith(CHAT_A, undefined, BOT_ID, QUERY);
  });

  test('a switch of the account while the chat opens writes no query', async() => {
    const {switchInlineQuery, setInnerPeer, ask} = openSwitchInlineMiniApp({peerId: CHAT_A}, {peerId: CHAT_B}, {onOpen: startAccountSwitch});
    await ask();
    expect(setInnerPeer).toHaveBeenCalled();
    expect(switchInlineQuery).not.toHaveBeenCalled();
  });

  test('a switch of the account while the chat is looked up opens nothing', async() => {
    const {switchInlineQuery, setInnerPeer, ask} = openSwitchInlineMiniApp({peerId: CHAT_A}, {peerId: CHAT_B}, {onMigratedLookup: startAccountSwitch});
    await ask();
    expect(setInnerPeer).not.toHaveBeenCalled();
    expect(switchInlineQuery).not.toHaveBeenCalled();
  });
});

describe('mini app requests', () => {
  const NOW = 1796083368;
  const EMOJI_ID = '5368324170671202286';
  const EMOJI = {_: 'document', id: EMOJI_ID};
  const HOUR = 3600;
  let dateNowSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    dateNowSpy = vi.spyOn(Date, 'now').mockReturnValue(NOW * 1000);
  });

  afterEach(() => {
    dateNowSpy.mockRestore();
  });

  function openRequestsMiniApp(webViewOptions: object = {botId: BOT_ID}) {
    const managers = {
      appEmojiManager: {getCustomEmojiDocument: vi.fn(async(id: any) => typeof(id) === 'object' ? id : (id === EMOJI_ID ? EMOJI : undefined))},
      appUsersManager: {updateEmojiStatus: vi.fn(async(_status: any) => {})},
      appBotsManager: {checkDownloadFileParams: vi.fn(async(_botId: BotId, _fileName: string, _url: string) => true)},
      rootScope: {getPremium: vi.fn(async() => true)}
    };

    // * the handler is a field of the instance, so the mini app's window is made whole
    const webApp = constructWebApp(WebApp, webViewOptions, managers);

    const ask = async(eventData: any) => {
      mocks.emojiStatusPopup.mockClear();
      await webAppBridge.listeners.web_app_set_emoji_status(eventData);
      const popup = mocks.emojiStatusPopup.mock.calls[0]?.[0];
      if(popup) {
        await popup.onFinish(true);
      }

      return {
        popup: popup && {sticker: popup.sticker, period: popup.period},
        sent: managers.appUsersManager.updateEmojiStatus.mock.calls[0]?.[0],
        answer: webAppBridge.dispatched[webAppBridge.dispatched.length - 1]
      };
    };

    const download = async(eventData: any) => {
      await webAppBridge.listeners.web_app_request_file_download(eventData);
      const [, options] = mocks.peerPopup.mock.calls.find(([type]) => type === 'popup-confirmation') || [];
      options?.buttons[0].callback();
      return {
        shown: options?.descriptionLangArgs[1],
        saved: mocks.downloadToDisc.mock.calls[0]?.[0].fileName,
        asked: managers.appBotsManager.checkDownloadFileParams.mock.calls[0]?.[1]
      };
    };

    return {ask, download, managers, webApp};
  }

  describe('a mini app\'s button', () => {
    test.each([
      ['web_app_setup_main_button'],
      ['web_app_setup_secondary_button']
    ])('%s: draws the emoji an id names, and nothing for what is not an id', async(eventType) => {
      openRequestsMiniApp();
      const setUp = (icon: any) => webAppBridge.listeners[eventType]({is_visible: true, is_active: true, text: 'Go', icon_custom_emoji_id: icon});

      setUp([1249910372, 8174]);
      setUp(undefined);
      setUp(EMOJI);
      setUp(undefined);
      expect(mocks.buttonEmoji).not.toHaveBeenCalled();

      setUp(EMOJI_ID);
      expect(mocks.buttonEmoji).toHaveBeenCalledWith(expect.objectContaining({docId: EMOJI_ID}));
    });
  });

  describe('a mini app asking for an emoji status', () => {
    test('gets the emoji it named for the period it named, both as shown', async() => {
      const {ask} = openRequestsMiniApp();

      expect(await ask({custom_emoji_id: EMOJI_ID, duration: HOUR})).toEqual({
        popup: {sticker: EMOJI, period: HOUR},
        sent: {_: 'emojiStatus', document_id: EMOJI_ID, until: NOW + HOUR},
        answer: {type: 'emoji_status_set', data: undefined}
      });
    });

    test('put away while the emoji it named is looked up, asks nothing', async() => {
      const {ask, managers, webApp} = openRequestsMiniApp();
      let isInForeground = true;
      Object.assign(webApp, {isInForeground: () => isInForeground});
      managers.appEmojiManager.getCustomEmojiDocument.mockImplementationOnce(async() => {
        isInForeground = false;
        return EMOJI;
      });

      expect(await ask({custom_emoji_id: EMOJI_ID, duration: HOUR})).toEqual({
        popup: undefined,
        sent: undefined,
        answer: {type: 'emoji_status_failed', data: {error: 'USER_DECLINED'}}
      });
    });

    test('with no period gets a status with no end, as shown', async() => {
      const {ask} = openRequestsMiniApp();

      const {popup, sent} = await ask({custom_emoji_id: EMOJI_ID});

      expect(popup.period).toBeFalsy();
      expect(sent.until).toBeUndefined();
    });

    test('ends a period of a fraction of a second at the whole second shown', async() => {
      const {ask} = openRequestsMiniApp();

      const {popup, sent} = await ask({custom_emoji_id: EMOJI_ID, duration: HOUR + 0.4});

      expect(popup.period).toBe(HOUR);
      expect(sent.until).toBe(NOW + HOUR);
    });

    test.each([
      ['a list of the halves of the id', [1249910372, 8174]],
      ['a document', EMOJI],
      ['a number', 5368324170671202286],
      ['no id', undefined]
    ])('naming the emoji by %s shows nothing and sets nothing', async(_, customEmojiId) => {
      const {ask} = openRequestsMiniApp();

      expect(await ask({custom_emoji_id: customEmojiId, duration: HOUR})).toEqual({
        popup: undefined,
        sent: undefined,
        answer: {type: 'emoji_status_failed', data: {error: 'SUGGESTED_EMOJI_INVALID'}}
      });
    });

    test.each([
      ['digits in a string', '0003600'],
      ['a list', ['0003600']],
      ['below zero', -4231895296],
      ['past the last date a request can carry', 2 ** 32 + 60],
      ['not a number of anything', NaN]
    ])('asking for a period of %s shows nothing and sets nothing', async(_, duration) => {
      const {ask} = openRequestsMiniApp();

      expect(await ask({custom_emoji_id: EMOJI_ID, duration})).toEqual({
        popup: undefined,
        sent: undefined,
        answer: {type: 'emoji_status_failed', data: {error: 'DURATION_INVALID'}}
      });
    });
  });

  describe('a mini app asking to download a file', () => {
    test('shows the name it is saved under, its direction marks drawn as `_`', async() => {
      const {download} = openRequestsMiniApp();

      expect(await download({url: 'https://bot.example/program', file_name: 'Invoice-2026-\u202efdp.exe'})).toEqual({
        shown: 'Invoice-2026-_fdp.exe',
        saved: 'Invoice-2026-_fdp.exe',
        asked: 'Invoice-2026-\u202efdp.exe'
      });
    });

    test('keeps a name of a right-to-left script as it is', async() => {
      const {download} = openRequestsMiniApp();

      const {shown, saved} = await download({url: 'https://bot.example/doc', file_name: 'فاتورة.pdf'});

      expect(shown).toBe('فاتورة.pdf');
      expect(saved).toBe('فاتورة.pdf');
    });
  });
});
