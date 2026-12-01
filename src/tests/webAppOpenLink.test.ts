import '@helpers/peerIdPolyfill';
import pause from '@helpers/schedulers/pause';
import type {MTAppConfig} from '@/appConfig';
import {importWebApp, MINI_APP_BOT_ID as BOT_ID, openWebApp, webAppBridge} from '@/tests/mocks/webAppBridge';

const mocks = vi.hoisted(() => ({
  safeWindowOpen: vi.fn()
}));

vi.mock('@helpers/dom/safeWindowOpen', () => ({default: mocks.safeWindowOpen}));

let WebApp: typeof import('@components/webApp')['default'];

beforeAll(async() => {
  WebApp = await importWebApp();
}, 120_000);

beforeEach(() => {
  vi.clearAllMocks();
});

async function openLink(url: string, appConfig: Pick<MTAppConfig, 'web_app_allowed_protocols'>) {
  const getAppConfig = vi.fn(async() => appConfig);
  openWebApp(WebApp, BOT_ID, {apiManager: {getAppConfig}});

  webAppBridge.listeners.web_app_open_link({url});
  await vi.waitFor(() => expect(getAppConfig).toHaveBeenCalled());
  await pause(0);
}

describe('a mini app opening a link', () => {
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
