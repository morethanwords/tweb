import '@helpers/peerIdPolyfill';
import noop from '@helpers/noop';
import pause from '@helpers/schedulers/pause';
import deferredPromise from '@helpers/cancellablePromise';
import {importWebApp, MINI_APP_BOT_ID as BOT_ID, resetWebAppBridge, webAppBridge} from '@/tests/mocks/webAppBridge';

vi.mock('@helpers/themeController', () => ({
  default: {
    isNight: () => false,
    getThemeParamsForWebView: () => ({bg_color: '#ffffff'}),
    applyAppColor() {}
  }
}));

let WebApp: typeof import('@components/webApp')['default'];

beforeAll(async() => {
  WebApp = await importWebApp();
}, 120_000);

// * a browser refuses the full screen to an element that is not in the document
const requestFullscreen = vi.fn(function(this: HTMLElement) {
  return this.isConnected ? Promise.resolve() : Promise.reject(new TypeError('Element not in the document'));
});

beforeEach(() => {
  vi.clearAllMocks();
  resetWebAppBridge();
  (HTMLElement.prototype as any).requestFullscreen = requestFullscreen;
});

afterEach(() => {
  delete (HTMLElement.prototype as any).requestFullscreen;
});

describe('a mini app that opens in full screen', () => {
  test('asks for it once its page is in the document, not before', async() => {
    const body = document.createElement('div');
    const webApp = Object.assign(Object.create(WebApp.prototype), {
      attachMenuBot: {_: 'attachMenuBot', bot_id: BOT_ID, short_name: 'app', pFlags: {}, icons: []},
      webViewResultUrl: {_: 'webViewResultUrl', url: 'https://bot.example/', pFlags: {}},
      webViewOptions: {botId: BOT_ID, fullscreen: true},
      managers: {appAttachMenuBotsManager: {getAttachMenuBot: async(): Promise<undefined> => undefined}},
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

    // * the browser puts the page in the document once the app has been prepared
    document.body.append(body);
    mounted.resolve();
    await inited;
    await pause(0);

    expect(requestFullscreen).toHaveBeenCalledTimes(1);
    expect(webAppBridge.dispatched.filter(({type}) => type === 'fullscreen_failed')).toEqual([]);
    body.remove();
  });
});
