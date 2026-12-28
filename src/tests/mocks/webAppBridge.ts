import {stubComponentGlobals} from '@/tests/helpers/browserGlobals';

// * a mini app's frame bridge: what the app asks for (`listeners`) and what it is answered (`dispatched`, and a test's
// * own record of the answers, among the other steps it keeps: `onDispatch`)
// * read by the mock below only once the mini app's component is imported (importWebApp), by when it is made
export const webAppBridge = {
  listeners: undefined as unknown as Record<string, (...args: any[]) => any>,
  dispatched: [] as Array<{type: string, data: any}>,
  onDispatch: undefined as ((type: string, data: any) => void) | undefined,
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

// a mini app's starting needs the bot's camera and microphone decisions: none taken
export const NO_MEDIA_ACCESS_BOTS_MANAGER = {getBotFrameAccess: async() => ({})};

export async function importWebApp() {
  stubComponentGlobals();
  return (await import('@components/webApp')).default;
}

export function resetWebAppBridge() {
  webAppBridge.listeners = undefined as unknown as Record<string, (...args: any[]) => any>;
  webAppBridge.dispatched.length = 0;
  webAppBridge.frames.length = 0;
}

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
