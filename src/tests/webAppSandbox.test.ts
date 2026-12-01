import '@helpers/peerIdPolyfill';
import {importWebApp, resetWebAppBridge, webAppBridge} from '@/tests/mocks/webAppBridge';

// A mini app's and a payment form's frame runs scripts, so the sandbox keeps it off the app's own origin - except that
// "allow-same-origin" with a page of the app's own origin (or a URL that runs as it: javascript:, data:) lets its
// scripts reach the parent and lift the sandbox. The attribute goes only to another site's page.

let WebApp: typeof import('@components/webApp')['default'];

beforeAll(async() => {
  WebApp = await importWebApp();
}, 120_000);

beforeEach(() => {
  resetWebAppBridge();
});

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

describe('the sandbox of a mini app', () => {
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
    expect(iframe.getAttribute('sandbox').split(' ')).not.toContain('allow-same-origin');

    webApp.loadExternal('https://other.example/');
    expect(iframe.getAttribute('sandbox').split(' ')).toContain('allow-same-origin');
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
