import '@helpers/peerIdPolyfill';
import deferredPromise from '@helpers/cancellablePromise';
import pause from '@helpers/schedulers/pause';
import {importWebApp, MINI_APP_BOT_ID as BOT_ID, openWebApp, webAppBridge} from '@/tests/mocks/webAppBridge';

const mocks = vi.hoisted(() => ({
  confirmationPopup: vi.fn()
}));

vi.mock('@components/confirmationPopup', () => ({default: mocks.confirmationPopup}));

let WebApp: typeof import('@components/webApp')['default'];

beforeAll(async() => {
  WebApp = await importWebApp();
}, 120_000);

beforeEach(() => {
  vi.clearAllMocks();
});

function openMiniApp(canSendMessage: () => Promise<boolean>) {
  const managers = {
    appBotsManager: {
      canSendMessage: vi.fn(canSendMessage),
      allowSendMessage: vi.fn(async() => true)
    }
  };

  openWebApp(WebApp, BOT_ID, managers);

  const requestWriteAccess = async() => {
    // The real bridge ignores the handler's promise, so a rejection here would go unhandled.
    const rejection = await webAppBridge.listeners.web_app_request_write_access(undefined).then((): unknown => undefined, (err: unknown): unknown => err);
    expect(rejection).toBeUndefined();
    return webAppBridge.dispatched.filter(({type}) => type === 'write_access_requested').map(({data}) => data);
  };

  return {managers, requestWriteAccess};
}

describe('a mini app asking for the right to write to the user', () => {
  test('hears it was cancelled when the check itself fails', async() => {
    const {requestWriteAccess} = openMiniApp(() => Promise.reject({type: 'FLOOD_WAIT_5'}));

    expect(await requestWriteAccess()).toEqual([{status: 'cancelled'}]);
    expect(mocks.confirmationPopup).not.toHaveBeenCalled();
  });

  test('is told it is allowed when the bot can already write', async() => {
    const {requestWriteAccess} = openMiniApp(async() => true);

    expect(await requestWriteAccess()).toEqual([{status: 'allowed'}]);
  });

  test('asks the user otherwise, and is told it is allowed once they agree', async() => {
    const answer = deferredPromise<void>();
    mocks.confirmationPopup.mockReturnValue(answer);
    const {managers, requestWriteAccess} = openMiniApp(async() => false);

    const requested = requestWriteAccess();
    await pause(0);
    expect(mocks.confirmationPopup).toHaveBeenCalledTimes(1);
    expect(managers.appBotsManager.allowSendMessage).not.toHaveBeenCalled();

    answer.resolve();
    expect(await requested).toEqual([{status: 'allowed'}]);
    expect(managers.appBotsManager.allowSendMessage).toHaveBeenCalledWith(BOT_ID);
  });
});
