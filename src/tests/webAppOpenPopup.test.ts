import '@helpers/peerIdPolyfill';
import {importWebApp, resetWebAppBridge, webAppBridge} from '@/tests/mocks/webAppBridge';
import type {TelegramWebViewEventMap} from '@types';

const mocks = vi.hoisted(() => ({
  // * the user closes the popup as soon as it is there
  showWebAppAlert: vi.fn(async(): Promise<{buttonId?: string}> => ({}))
}));

vi.mock('@components/popups/webAppAlert', () => ({default: mocks.showWebAppAlert}));

let WebApp: typeof import('@components/webApp')['default'];

beforeAll(async() => {
  WebApp = await importWebApp();
}, 120_000);

beforeEach(() => {
  vi.clearAllMocks();
  resetWebAppBridge();
});

function openPopup(params: TelegramWebViewEventMap['web_app_open_popup']) {
  // * built whole: the handler of the event is one of its fields
  const webApp = new WebApp({
    webViewResultUrl: {_: 'webViewResultUrl', url: 'https://bot.example/', pFlags: {}} as any,
    webViewOptions: {botId: 777 as BotId} as any,
    header: document.createElement('div'),
    title: document.createElement('div'),
    body: document.createElement('div'),
    forceHide: () => {},
    onBackStatus: () => {}
  });
  (webApp as any).createWebView();
  return webAppBridge.listeners.web_app_open_popup(params);
}

const OK = {type: 'ok' as const, text: '', id: 'ok'};

describe('a popup a mini app asks for', () => {
  test('is shown while it holds what a popup may', async() => {
    await openPopup({title: 'T'.repeat(64), message: 'M'.repeat(256), buttons: [OK, {type: 'default', text: 'B'.repeat(64), id: 'b'}]});
    expect(mocks.showWebAppAlert).toHaveBeenCalledTimes(1);
    expect(webAppBridge.dispatched).toEqual([{type: 'popup_closed', data: {}}]);
  });

  // * laid out in the tab whatever its size: one of a hundred thousand characters held the tab for seconds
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
