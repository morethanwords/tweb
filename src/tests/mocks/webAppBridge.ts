import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';

// * a mini app's frame bridge: what the app asks for (`listeners`) and what it is answered (`dispatched`, and a test's
// * own record of the answers, among the other steps it keeps: `onDispatch`)
// * read by the mock below only once the mini app's component is imported (importWebApp), by when it is made
export const webAppBridge = {
  listeners: undefined as Record<string, (...args: any[]) => any>,
  dispatched: [] as Array<{type: string, data: any}>,
  onDispatch: undefined as (type: string, data: any) => void,
  // * what each frame was made with
  frames: [] as Array<{options: any, iframe: HTMLIFrameElement}>
};

vi.mock('@components/telegramWebView', () => ({
  default: class {
    public iframe = document.createElement('iframe');
    public lastDispatchedWebViewEvent: any;
    constructor(options: any) {
      webAppBridge.frames.push({options, iframe: this.iframe});
    }
    public setOrigin() {}
    public onMount() {}
    public addMultipleEventsListeners(listeners: typeof webAppBridge.listeners) {
      webAppBridge.listeners = listeners;
    }
    public dispatchWebViewEvent(type: string, data: any) {
      webAppBridge.dispatched.push({type, data});
      webAppBridge.onDispatch?.(type, data);
    }
  }
}));

export const MINI_APP_BOT_ID = 777 as BotId;

/** The mini app's component, imported once the browser globals its imports touch are there */
export async function importWebApp() {
  stubBrowserGlobals();
  // * what the mini app's imports load on their own (language data, emoji) is not a test's business
  vi.stubGlobal('fetch', vi.fn(async() => new Response('', {status: 404})));
  return (await import('@components/webApp')).default;
}

export function resetWebAppBridge() {
  webAppBridge.listeners = undefined;
  webAppBridge.dispatched.length = 0;
  webAppBridge.frames.length = 0;
}

/**
 * A bot's mini app, open, that reaches the worker through `managers`: opened as `webViewOptions` say, with the rest of
 * `fields` standing in for what of the window a test looks at (`forceHide`)
 */
const webViewResultUrl = {_: 'webViewResultUrl', url: 'https://bot.example/', pFlags: {}};

export function openWebApp(
  WebApp: typeof import('@components/webApp')['default'],
  botId: BotId,
  managers: Record<string, any>,
  {webViewOptions, ...fields}: {webViewOptions?: object, [field: string]: any} = {}
) {
  resetWebAppBridge();

  const webApp = Object.assign(Object.create(WebApp.prototype), {
    webViewResultUrl,
    webViewOptions: {botId, ...webViewOptions},
    managers,
    ...fields
  });
  webApp.createWebView();
  return webApp;
}

/**
 * A bot's mini app made whole, by its constructor: what a test looks at is handled by its instance's fields (the
 * bridge's handlers, the motion sensors'), which `openWebApp` does not make. It reaches the worker through `managers`
 */
export function constructWebApp(
  WebApp: typeof import('@components/webApp')['default'],
  webViewOptions: object = {botId: MINI_APP_BOT_ID},
  managers?: Record<string, any>
) {
  resetWebAppBridge();

  const webApp: any = new WebApp({
    webViewResultUrl,
    webViewOptions,
    header: document.createElement('div'),
    title: document.createElement('div'),
    body: document.createElement('div'),
    forceHide: () => {},
    onBackStatus: () => {}
  } as any);
  if(managers) {
    webApp.managers = managers;
  }

  webApp.createWebView();
  return webApp;
}
