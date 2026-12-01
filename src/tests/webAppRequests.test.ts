/*
 * What a mini app asks for is done as the user was shown it, and only where the user agreed to it: the emoji status
 * the popup draws is the one set, for the period it names; a button draws only an emoji an id names; a file to
 * download is shown under the name it is saved under. An emoji id that is not a string of digits names no emoji, and a period that is not a number of
 * seconds from now that the request can carry is refused before anything is shown, as tdesktop refuses them
 * (SUGGESTED_EMOJI_INVALID, DURATION_INVALID); the direction marks of a file name are drawn and saved as `_`, as in
 * tdesktop's download box.
 */

import '@helpers/peerIdPolyfill';
import {importWebApp, MINI_APP_BOT_ID as BOT_ID, resetWebAppBridge, webAppBridge} from '@/tests/mocks/webAppBridge';

const mocks = vi.hoisted(() => ({
  emojiStatusPopup: vi.fn(),
  peerPopup: vi.fn((_type: string, _options: any) => ({show: vi.fn()})),
  downloadToDisc: vi.fn(async(_options: any) => {}),
  buttonEmoji: vi.fn((_options: {docId: any}) => ({container: document.createElement('span')}))
}));

vi.mock('@components/popups/webAppEmojiStatusAccess', () => ({default: mocks.emojiStatusPopup}));
vi.mock('@components/toast', () => ({toastNew: vi.fn()}));
vi.mock('@components/popups/peer', () => ({default: mocks.peerPopup}));
vi.mock('@lib/appDownloadManager', () => ({default: {downloadToDisc: mocks.downloadToDisc}}));
vi.mock('@components/wrappers/customEmojiSimple', () => ({wrapAdaptiveCustomEmoji: mocks.buttonEmoji}));

const NOW = 1796083368; // 2026-12-01
const EMOJI_ID = '5368324170671202286';
const EMOJI = {_: 'document', id: EMOJI_ID};
const HOUR = 3600;

let WebApp: typeof import('@components/webApp')['default'];

beforeAll(async() => {
  WebApp = await importWebApp();
});

beforeEach(() => {
  vi.clearAllMocks();
  resetWebAppBridge();
  vi.spyOn(Date, 'now').mockReturnValue(NOW * 1000);
});

afterEach(() => {
  vi.restoreAllMocks();
});

function openMiniApp(webViewOptions: object = {botId: BOT_ID}) {
  const managers = {
    // * the documents the client knows, looked up the way the worker does: any value is a key
    appEmojiManager: {getCustomEmojiDocument: vi.fn(async(id: any) => typeof(id) === 'object' ? id : (id === EMOJI_ID ? EMOJI : undefined))},
    appUsersManager: {updateEmojiStatus: vi.fn(async(_status: any) => {})},
    appBotsManager: {checkDownloadFileParams: vi.fn(async(_botId: BotId, _fileName: string, _url: string) => true)},
    rootScope: {getPremium: vi.fn(async() => true)}
  };

  // * the handler is a field of the instance, so the mini app's window is made whole
  const webApp: any = new WebApp({
    webViewResultUrl: {_: 'webViewResultUrl', url: 'https://bot.example/', pFlags: {}},
    webViewOptions,
    header: document.createElement('div'),
    title: document.createElement('div'),
    body: document.createElement('div'),
    forceHide: () => {},
    onBackStatus: () => {}
  } as any);
  webApp.managers = managers;
  webApp.createWebView();

  /** what the mini app asks, the popup the user sees (if any), and the status that goes out once they confirm */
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

  /** the name the download prompt shows, and the one the file is saved under once the user agrees */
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


  return {ask, download};
}

describe('a mini app\'s button', () => {
  test.each([
    ['web_app_setup_main_button'],
    ['web_app_setup_secondary_button']
  ])('%s: draws the emoji an id names, and nothing for what is not an id', async(eventType) => {
    openMiniApp();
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
    const {ask} = openMiniApp();

    expect(await ask({custom_emoji_id: EMOJI_ID, duration: HOUR})).toEqual({
      popup: {sticker: EMOJI, period: HOUR},
      sent: {_: 'emojiStatus', document_id: EMOJI_ID, until: NOW + HOUR},
      answer: {type: 'emoji_status_set', data: undefined}
    });
  });

  test('with no period gets a status with no end, as shown', async() => {
    const {ask} = openMiniApp();

    const {popup, sent} = await ask({custom_emoji_id: EMOJI_ID});

    expect(popup.period).toBeFalsy();
    expect(sent.until).toBeUndefined();
  });

  test('ends a period of a fraction of a second at the whole second shown', async() => {
    const {ask} = openMiniApp();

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
    const {ask} = openMiniApp();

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
    const {ask} = openMiniApp();

    expect(await ask({custom_emoji_id: EMOJI_ID, duration})).toEqual({
      popup: undefined,
      sent: undefined,
      answer: {type: 'emoji_status_failed', data: {error: 'DURATION_INVALID'}}
    });
  });
});

describe('a mini app asking to download a file', () => {
  test('shows the name it is saved under, its direction marks drawn as `_`', async() => {
    const {download} = openMiniApp();

    expect(await download({url: 'https://bot.example/program', file_name: 'Invoice-2026-\u202efdp.exe'})).toEqual({
      shown: 'Invoice-2026-_fdp.exe',
      saved: 'Invoice-2026-_fdp.exe',
      asked: 'Invoice-2026-\u202efdp.exe'
    });
  });

  test('keeps a name of a right-to-left script as it is', async() => {
    const {download} = openMiniApp();

    const {shown, saved} = await download({url: 'https://bot.example/doc', file_name: 'فاتورة.pdf'});

    expect(shown).toBe('فاتورة.pdf');
    expect(saved).toBe('فاتورة.pdf');
  });
});
