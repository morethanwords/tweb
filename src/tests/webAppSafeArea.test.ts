import '@helpers/peerIdPolyfill';
import {importWebApp, MINI_APP_BOT_ID as BOT_ID, resetWebAppBridge, webAppBridge} from '@/tests/mocks/webAppBridge';

// A mini app asks for the safe areas when it starts and is answered with them, as in tdesktop.

let WebApp: typeof import('@components/webApp')['default'];

beforeAll(async() => {
  WebApp = await importWebApp();
}, 120_000);

beforeEach(() => {
  resetWebAppBridge();
});

afterEach(() => {
  delete (document as any).fullscreenElement;
});

function openMiniApp() {
  const webApp = Object.assign(Object.create(WebApp.prototype), {
    webViewResultUrl: {_: 'webViewResultUrl', url: 'https://bot.example/', pFlags: {}},
    webViewOptions: {botId: BOT_ID},
    body: document.createElement('div'),
    managers: {}
  });
  webApp.createWebView();
  return webApp;
}

describe('a mini app asking for the safe areas', () => {
  test('is answered with the safe area and the content safe area', () => {
    openMiniApp();

    webAppBridge.listeners.web_app_request_safe_area?.(undefined);
    webAppBridge.listeners.web_app_request_content_safe_area?.(undefined);

    const zero = {top: 0, left: 0, right: 0, bottom: 0};
    expect(webAppBridge.dispatched).toEqual([
      {type: 'safe_area_changed', data: zero},
      {type: 'content_safe_area_changed', data: zero}
    ]);
  });

  test('is told the full screen takes the top of the page', () => {
    const webApp = openMiniApp();
    // * jsdom has no full screen
    Object.defineProperty(document, 'fullscreenElement', {configurable: true, get: () => webApp.body});

    webAppBridge.listeners.web_app_request_content_safe_area?.(undefined);

    expect(webAppBridge.dispatched).toEqual([
      {type: 'content_safe_area_changed', data: {top: 56, left: 0, right: 0, bottom: 0}}
    ]);
  });
});
