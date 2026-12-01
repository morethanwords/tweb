import '@helpers/peerIdPolyfill';
import {registerHotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {importWebApp, resetWebAppBridge, webAppBridge} from '@/tests/mocks/webAppBridge';

const mocks = vi.hoisted(() => ({
  steps: [] as string[]
}));

let WebApp: typeof import('@components/webApp')['default'];

beforeAll(async() => {
  registerHotReloadGuard({appImManager: {openUrl: (url: string) => mocks.steps.push('open ' + url)} as any});
  WebApp = await importWebApp();
}, 120_000); // * the client's whole module graph, the first time it is transformed

beforeEach(() => {
  resetWebAppBridge();
  // * the frame's bridge: what the mini app is answered goes among the other steps
  webAppBridge.onDispatch = (type, data) => mocks.steps.push(type + ' ' + JSON.stringify(data));
  mocks.steps.length = 0;
  document.exitFullscreen = async() => {
    mocks.steps.push('exit full screen');
  };
});

afterEach(() => {
  delete (document as {fullscreenElement?: Element}).fullscreenElement;
  delete (document as {exitFullscreen?: () => Promise<void>}).exitFullscreen;
});

/** A mini app as a page of the in-app browser (`onScreen` says whether that page is the one shown), or in a popup. */
function openMiniApp({inBrowser = true, onScreen = true}: {inBrowser?: boolean, onScreen?: boolean} = {}) {
  const body = document.createElement('div');
  body.requestFullscreen = async() => {
    mocks.steps.push('full screen');
  };
  const webApp = Object.assign(Object.create(WebApp.prototype), {
    webViewResultUrl: {_: 'webViewResultUrl', url: 'https://bot.example/', pFlags: {}},
    webViewOptions: {botId: 777 as BotId},
    managers: {},
    body,
    ...(inBrowser && {
      isInForeground: () => onScreen,
      collapse: () => mocks.steps.push('minimize')
    })
  });
  webApp.createWebView();
  body.append(webApp.telegramWebView.iframe);

  const inFullScreen = (element: Element) => {
    Object.defineProperty(document, 'fullscreenElement', {value: element, configurable: true});
  };
  return {body, iframe: webApp.telegramWebView.iframe as HTMLIFrameElement, inFullScreen};
}

const openTgLink = () => webAppBridge.listeners.web_app_open_tg_link({path_full: '/alice?text=hello'});

describe('a mini app following a t.me link', () => {
  test('gives way to what it opens: the browser is minimized before the link is followed', () => {
    openMiniApp();
    openTgLink();
    expect(mocks.steps).toEqual(['minimize', 'open https://t.me/alice?text=hello']);
  });

  test('leaves its full screen first, whether the app or its frame took it', () => {
    for(const fullScreen of ['body', 'iframe'] as const) {
      mocks.steps.length = 0;
      const miniApp = openMiniApp();
      miniApp.inFullScreen(miniApp[fullScreen]);
      openTgLink();
      expect(mocks.steps).toEqual(['exit full screen', 'minimize', 'open https://t.me/alice?text=hello']);
    }
  });

  test('out of sight - another page shown in its place, or the browser minimized - follows nothing', () => {
    openMiniApp({onScreen: false});
    openTgLink();
    expect(mocks.steps).toEqual([]);
  });

  test('in a popup only follows the link, and leaves the full screen of something else alone', () => {
    const {inFullScreen} = openMiniApp({inBrowser: false});
    inFullScreen(document.createElement('video'));
    openTgLink();
    expect(mocks.steps).toEqual(['open https://t.me/alice?text=hello']);
  });
});

describe('a mini app asking for full screen', () => {
  test('gets it on screen', async() => {
    openMiniApp();
    webAppBridge.listeners.web_app_request_fullscreen();
    expect(mocks.steps).toEqual(['full screen']);
  });

  test('is refused out of sight', () => {
    openMiniApp({onScreen: false});
    webAppBridge.listeners.web_app_request_fullscreen();
    expect(mocks.steps).toEqual(['fullscreen_failed {"error":"UNSUPPORTED"}']);
  });
});
