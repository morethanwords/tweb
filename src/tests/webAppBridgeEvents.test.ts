// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import pause from '@helpers/schedulers/pause';
import {simulateClickEvent} from '@helpers/dom/clickEvent';
import I18n from '@lib/langPack';
import {makePaymentForm} from '@/tests/mocks/paymentForm';
import {registerHotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import deferred from '@/tests/helpers/deferred';
import {
  constructWebApp,
  importWebApp,
  MINI_APP_BOT_ID as BOT_ID,
  openWebApp,
  resetWebAppBridge,
  webAppBridge
} from '@/tests/mocks/webAppBridge';

const mocks = vi.hoisted(() => ({
  processInvoiceLink: vi.fn(),
  steps: [] as string[]
}));

let WebApp: typeof import('@components/webApp')['default'];
let DEVICEMOTION_TIMEOUT: number;

beforeAll(async() => {
  registerHotReloadGuard({
    internalLinkProcessor: {processInvoiceLink: mocks.processInvoiceLink} as any,
    appImManager: {openUrl: (url: string, newWindowIfNoClick?: boolean) => mocks.steps.push((newWindowIfNoClick ? 'open ' : 'open in the app only ') + url)} as any
  });
  WebApp = await importWebApp();
  ({DEVICEMOTION_TIMEOUT} = await import('@components/webApp'));
}, 120_000);

beforeEach(() => {
  resetWebAppBridge();
  webAppBridge.onDispatch = undefined;
});

describe('mini app invoice', () => {
  beforeEach(() => {
    mocks.processInvoiceLink.mockReset();
  });

  test('a mini app asking twice for a form still open is told once of its end', async() => {
    const form = makePaymentForm();
    mocks.processInvoiceLink.mockReturnValue(Promise.resolve(form));
    openWebApp(WebApp, BOT_ID, {});

    webAppBridge.listeners.web_app_open_invoice({slug: 'abc'});
    webAppBridge.listeners.web_app_open_invoice({slug: 'abc'});
    await pause(0);
    form.dispatchEvent('finish', 'cancelled');

    expect(webAppBridge.dispatched.filter(({type}) => type === 'invoice_closed')).toEqual([
      {type: 'invoice_closed', data: {slug: 'abc', status: 'cancelled'}}
    ]);
  });
});

describe('a mini app asking for the safe areas', () => {
  afterEach(() => {
    delete (document as any).fullscreenElement;
  });

  function openSafeAreaMiniApp() {
    const webApp = Object.assign(Object.create(WebApp.prototype), {
      webViewResultUrl: {_: 'webViewResultUrl', url: 'https://bot.example/', pFlags: {}},
      webViewOptions: {botId: BOT_ID},
      body: document.createElement('div'),
      managers: {}
    });
    webApp.createWebView();
    return webApp;
  }

  test('is answered with the safe area and the content safe area', () => {
    openSafeAreaMiniApp();

    webAppBridge.listeners.web_app_request_safe_area?.(undefined);
    webAppBridge.listeners.web_app_request_content_safe_area?.(undefined);

    const zero = {top: 0, left: 0, right: 0, bottom: 0};
    expect(webAppBridge.dispatched).toEqual([
      {type: 'safe_area_changed', data: zero},
      {type: 'content_safe_area_changed', data: zero}
    ]);
  });

  test('is told the full screen takes the top of the page', () => {
    const webApp = openSafeAreaMiniApp();
    Object.defineProperty(document, 'fullscreenElement', {configurable: true, get: () => webApp.body});

    webAppBridge.listeners.web_app_request_content_safe_area?.(undefined);

    expect(webAppBridge.dispatched).toEqual([
      {type: 'content_safe_area_changed', data: {top: 56, left: 0, right: 0, bottom: 0}}
    ]);
  });
});

describe('the sandbox of a mini app', () => {
  const makeWebApp = (url: string) => {
    const webApp = Object.assign(Object.create(WebApp.prototype), {
      webViewResultUrl: {_: 'webViewResultUrl', url, pFlags: {}},
      webViewOptions: {botId: 1 as BotId},
      managers: {},
      forceHide: vi.fn()
    });
    webApp.createWebView();
    return webApp;
  };

  const sandboxOf = () => webAppBridge.frames[0].options.sandbox as string;

  it('lets another site\'s page keep its own origin', () => {
    makeWebApp('https://bot.example/app');
    expect(sandboxOf().split(' ')).toContain('allow-same-origin');
    expect(sandboxOf().split(' ')).toContain('allow-scripts');
  });

  it.each([
    ['a page of the app itself', location.origin + '/k/'],
    ['a script URL', 'javascript:alert(1)'],
    ['a data URL', 'data:text/html,<script></script>']
  ])('does not give %s the origin it runs as', (_, url) => {
    makeWebApp(url);
    expect(sandboxOf().split(' ')).not.toContain('allow-same-origin');
    expect(sandboxOf().split(' ')).toContain('allow-scripts');
  });

  it('is set again for the page a bot sends the mini app on to', () => {
    const webApp = makeWebApp('https://bot.example/app');
    const iframe = webAppBridge.frames[0].iframe;
    expect(iframe.getAttribute('sandbox')).toBeNull();

    webApp.loadExternal(location.origin + '/k/');
    expect(iframe.getAttribute('sandbox')!.split(' ')).not.toContain('allow-same-origin');

    webApp.loadExternal('https://other.example/');
    expect(iframe.getAttribute('sandbox')!.split(' ')).toContain('allow-same-origin');
  });
});

describe('the sandbox of a payment confirmation', () => {
  it.each([
    ['another site\'s page', 'https://bank.example/3ds', true],
    ['a page of the app itself', location.origin + '/k/', false]
  ])('for %s', async(_, url, same) => {
    const {createVerificationIframe} = await import('@components/popups/paymentVerification');
    createVerificationIframe({url});

    const sandbox = webAppBridge.frames[0].options.sandbox.split(' ');
    expect(sandbox.includes('allow-same-origin')).toBe(same);
    expect(sandbox).toContain('allow-forms');
  });
});

describe('a mini app reading the motion sensors', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    // * the page has been open a while (the fake clock starts at 0): the first reading is not too soon after the last
    vi.advanceTimersByTime(5000);
    constructWebApp(WebApp);
    webAppBridge.listeners.web_app_start_gyroscope({refresh_rate: 50});
  });

  afterEach(() => {
    webAppBridge.listeners.web_app_stop_gyroscope();
    webAppBridge.listeners.web_app_stop_accelerometer();
    vi.useRealTimers();
  });

  function deviceMotion(fields: {rotationRate: any, acceleration: any}) {
    const event = new Event('devicemotion');
    Object.assign(event, fields);
    window.dispatchEvent(event);
  }

  const ROTATION = {alpha: 1, beta: 2, gamma: 3};
  const NO_SENSORS = {rotationRate: null as any, acceleration: null as any};
  const GYROSCOPE_ONLY = {rotationRate: ROTATION, acceleration: null as any};
  const sent = () => webAppBridge.dispatched.map(({type, data}) => data?.error ? `${type}:${data.error}` : type);

  test('a gyroscope the device has not fails once its time is up, and its empty readings are not passed on', () => {
    deviceMotion(NO_SENSORS);
    vi.advanceTimersByTime(DEVICEMOTION_TIMEOUT);
    deviceMotion(NO_SENSORS);
    vi.advanceTimersByTime(DEVICEMOTION_TIMEOUT);

    expect(sent()).toEqual(['gyroscope_failed:UNSUPPORTED']);
  });

  test('a gyroscope whose first sample is incomplete starts with its first whole reading', () => {
    deviceMotion({rotationRate: {alpha: null, beta: null, gamma: null}, acceleration: null});
    deviceMotion(GYROSCOPE_ONLY);
    vi.advanceTimersByTime(DEVICEMOTION_TIMEOUT);

    expect(sent()).toEqual(['gyroscope_started', 'gyroscope_changed']);
  });

  test('the accelerometer it has not fails, while the gyroscope it has starts and goes on', () => {
    webAppBridge.listeners.web_app_start_accelerometer({refresh_rate: 50});

    deviceMotion(GYROSCOPE_ONLY);
    vi.advanceTimersByTime(DEVICEMOTION_TIMEOUT);
    deviceMotion(GYROSCOPE_ONLY);

    expect(sent()).toEqual(['gyroscope_started', 'gyroscope_changed', 'accelerometer_failed:UNSUPPORTED', 'gyroscope_changed']);
  });

  test('a gyroscope that failed for want of readings starts when one comes later', () => {
    vi.advanceTimersByTime(DEVICEMOTION_TIMEOUT);
    deviceMotion(GYROSCOPE_ONLY);

    expect(sent()).toEqual(['gyroscope_failed:UNSUPPORTED', 'gyroscope_started', 'gyroscope_changed']);
  });

  test('an accelerometer asked for with no rate starts like any other', () => {
    webAppBridge.listeners.web_app_start_accelerometer({});
    deviceMotion({rotationRate: null, acceleration: {x: 1, y: 2, z: 3}});

    expect(sent()).toEqual(['accelerometer_started', 'accelerometer_changed']);
  });

  test('starting the accelerometer leaves the gyroscope its own time to answer', () => {
    vi.advanceTimersByTime(DEVICEMOTION_TIMEOUT - 200);
    webAppBridge.listeners.web_app_start_accelerometer({refresh_rate: 50});
    vi.advanceTimersByTime(200);

    expect(sent()).toEqual(['gyroscope_failed:UNSUPPORTED']);
  });
});

describe('mini app custom method concurrency limit', () => {
  const LIMIT = 128;

  function openCustomMethodMiniApp() {
    const answers: Array<ReturnType<typeof deferred<any>>> = [];
    const invokeWebViewCustomMethod = vi.fn((_botId: BotId, _method: string, _params: any) => {
      const answer = deferred<any>();
      answers.push(answer);
      return answer.promise;
    });

    const webApp = openWebApp(WebApp, BOT_ID, {appAttachMenuBotsManager: {invokeWebViewCustomMethod}});
    webApp.setupBackButton = () => {};

    const call = (count: number) => {
      for(let i = 0; i < count; ++i) {
        webAppBridge.listeners.web_app_invoke_custom_method({req_id: 'r' + i, method: 'getStorageKeys', params: {n: i}});
      }
    };

    const answered = () => webAppBridge.dispatched.filter(({type}) => type === 'custom_method_invoked').map(({data}) => data.req_id);
    return {webApp, invokeWebViewCustomMethod, answers, call, answered};
  }

  test('no more than 128 calls are unanswered at once, the rest go in order as answers come', async() => {
    const {invokeWebViewCustomMethod, answers, call, answered} = openCustomMethodMiniApp();

    call(300);
    await pause(0);
    expect(invokeWebViewCustomMethod).toHaveBeenCalledTimes(LIMIT);

    answers[0].resolve({_: 'dataJSON', data: '1'});
    await pause(0);
    expect(answered()).toEqual(['r0']);
    expect(invokeWebViewCustomMethod).toHaveBeenCalledTimes(LIMIT + 1);
    expect(invokeWebViewCustomMethod.mock.calls[LIMIT][2]).toEqual({n: LIMIT});

    answers[1].reject({type: 'METHOD_INVALID'});
    await pause(0);
    expect(invokeWebViewCustomMethod).toHaveBeenCalledTimes(LIMIT + 2);

    for(let i = 2; i < 300; ++i) {
      answers[i].resolve({_: 'dataJSON', data: '1'});
      await pause(0);
    }

    expect(invokeWebViewCustomMethod).toHaveBeenCalledTimes(300);
    expect(invokeWebViewCustomMethod.mock.calls.map(([, , params]) => params.n)).toEqual([...Array(300).keys()]);
    expect(answered()).toHaveLength(300);
  });

  test('calls still waiting when the app reloads itself are not made', async() => {
    const {invokeWebViewCustomMethod, answers, call} = openCustomMethodMiniApp();

    call(200);
    await pause(0);
    expect(invokeWebViewCustomMethod).toHaveBeenCalledTimes(LIMIT);

    webAppBridge.listeners.iframe_will_reload();
    for(const answer of answers) {
      answer.resolve({_: 'dataJSON', data: '1'});
    }

    await pause(0);
    expect(invokeWebViewCustomMethod).toHaveBeenCalledTimes(LIMIT);
  });

  test('calls still waiting when the app is closed are not made', async() => {
    const {webApp, invokeWebViewCustomMethod, answers, call} = openCustomMethodMiniApp();

    call(200);
    await pause(0);
    expect(invokeWebViewCustomMethod).toHaveBeenCalledTimes(LIMIT);

    webApp.destroyed = true;
    for(const answer of answers) {
      answer.resolve({_: 'dataJSON', data: '1'});
    }

    await pause(0);
    expect(invokeWebViewCustomMethod).toHaveBeenCalledTimes(LIMIT);
  });
});

describe('the buttons of a mini app in full screen', () => {
  const exitFullscreen = vi.fn(async() => {});

  beforeEach(() => {
    exitFullscreen.mockClear();
    document.exitFullscreen = exitFullscreen;
  });

  afterEach(() => {
    delete (document as {exitFullscreen?: () => Promise<void>}).exitFullscreen;
  });

  test('Back is there while the app asks for it, and the cross closes the app all the same', () => {
    const webApp = constructWebApp(WebApp);
    webApp.forceHide = vi.fn();
    const back = webApp.body.querySelector('.web-app-fullscreen-back') as HTMLElement;
    const close = webApp.body.querySelector('.web-app-fullscreen-close') as HTMLElement;
    const isBackShown = () => !back.classList.contains('hide');
    expect(isBackShown()).toBe(false);

    webAppBridge.listeners.web_app_setup_back_button({is_visible: true});
    expect(isBackShown()).toBe(true);
    simulateClickEvent(back);
    expect(webAppBridge.dispatched).toEqual([{type: 'back_button_pressed', data: undefined}]);
    expect(webApp.forceHide).not.toHaveBeenCalled();
    expect(exitFullscreen).not.toHaveBeenCalled();

    simulateClickEvent(close);
    expect(webAppBridge.dispatched).toHaveLength(1);
    expect(webApp.forceHide).toHaveBeenCalledTimes(1);
    expect(exitFullscreen).toHaveBeenCalledTimes(1);
  });

  test('Back goes with the page that asked for it', () => {
    const webApp = constructWebApp(WebApp);
    webAppBridge.listeners.web_app_setup_back_button({is_visible: true});
    webAppBridge.listeners.iframe_will_reload();
    expect(webApp.body.querySelector('.web-app-fullscreen-back').classList.contains('hide')).toBe(true);
  });
});

describe('mini app foreground actions', () => {
  beforeEach(() => {
    webAppBridge.onDispatch = (type, data) => mocks.steps.push(type + ' ' + JSON.stringify(data));
    mocks.steps.length = 0;
    document.exitFullscreen = async() => {
      mocks.steps.push('exit full screen');
    };
  });

  afterEach(() => {
    webAppBridge.onDispatch = undefined;
    delete (document as {fullscreenElement?: Element}).fullscreenElement;
    delete (document as {exitFullscreen?: () => Promise<void>}).exitFullscreen;
  });

  function openForegroundMiniApp({inBrowser = true, onScreen = true}: {inBrowser?: boolean, onScreen?: boolean} = {}) {
    const body = document.createElement('div');
    body.requestFullscreen = async() => {
      mocks.steps.push('full screen');
    };
    const webApp = Object.assign(Object.create(WebApp.prototype), {
      webViewResultUrl: {_: 'webViewResultUrl', url: 'https://bot.example/', pFlags: {}},
      webViewOptions: {botId: BOT_ID},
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
      openForegroundMiniApp();
      openTgLink();
      expect(mocks.steps).toEqual(['minimize', 'open https://t.me/alice?text=hello']);
    });

    test('leaves its full screen first, whether the app or its frame took it', () => {
      for(const fullScreen of ['body', 'iframe'] as const) {
        mocks.steps.length = 0;
        const miniApp = openForegroundMiniApp();
        miniApp.inFullScreen(miniApp[fullScreen]);
        openTgLink();
        expect(mocks.steps).toEqual(['exit full screen', 'minimize', 'open https://t.me/alice?text=hello']);
      }
    });

    test('out of sight - another page shown in its place, or the browser minimized - follows nothing', () => {
      openForegroundMiniApp({onScreen: false});
      openTgLink();
      expect(mocks.steps).toEqual([]);
    });

    test('in a popup only follows the link, and leaves the full screen of something else alone', () => {
      const {inFullScreen} = openForegroundMiniApp({inBrowser: false});
      inFullScreen(document.createElement('video'));
      openTgLink();
      expect(mocks.steps).toEqual(['open https://t.me/alice?text=hello']);
    });
  });

  describe('a mini app asking for full screen', () => {
    test('gets it on screen', async() => {
      openForegroundMiniApp();
      webAppBridge.listeners.web_app_request_fullscreen();
      expect(mocks.steps).toEqual(['full screen']);
    });

    test('is refused out of sight', () => {
      openForegroundMiniApp({onScreen: false});
      webAppBridge.listeners.web_app_request_fullscreen();
      expect(mocks.steps).toEqual(['fullscreen_failed {"error":"UNSUPPORTED"}']);
    });
  });
});
