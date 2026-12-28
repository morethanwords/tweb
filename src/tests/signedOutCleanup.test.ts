const storage = vi.hoisted(() => ({
  fresh: new Map<string, any>(),
  cached: new Map<string, any>()
}));
vi.mock('@lib/sessionStorage', () => ({
  default: {
    get: async(key: string, useCache?: boolean) => (useCache === false ? storage.fresh : storage.cached).get(key)
  }
}));

const cleanups = vi.hoisted(() => ({
  setAuthorized: vi.fn(async(canRedirect: boolean) => {
    cleanups.told = canRedirect;
  }),
  told: undefined as boolean | undefined,
  unsubscribe: vi.fn(async(shouldRemove?: () => Promise<boolean>) => {
    await cleanups.serviceWorkerReady;
    cleanups.removed = shouldRemove ? await shouldRemove() : true;
  }),
  serviceWorkerReady: undefined as Promise<void> | undefined,
  removed: undefined as boolean | undefined
}));
vi.mock('@lib/telegramMeWebManager', () => ({default: {setAuthorized: cleanups.setAuthorized}}));
vi.mock('@lib/webPushApiManager', () => ({default: {unsubscribe: cleanups.unsubscribe}}));

import deferredPromise from '@helpers/cancellablePromise';
import cleanUpSignedOut, {cleanUpLastAccount} from '@lib/accounts/signedOutCleanup';

const signedInRecord = {userId: 5, push_key: 'ab', auth_key_fingerprint: 'cd'};

describe('the cleanup of a tab opened with nobody signed in', () => {
  beforeEach(() => {
    storage.fresh.clear();
    storage.cached.clear();
    cleanups.setAuthorized.mockClear();
    cleanups.told = undefined;
    cleanups.removed = undefined;
    cleanups.serviceWorkerReady = Promise.resolve();
  });

  test('nobody signs in: both go', async() => {
    await cleanUpSignedOut();
    expect(cleanups.told).toBe(false);
    expect(cleanups.removed).toBe(true);
  });

  test('the installed app\'s icon keeps no count of the account that is gone', async() => {
    const setAppBadge = vi.fn(async() => {});
    vi.stubGlobal('navigator', {setAppBadge});
    onTestFinished(() => void vi.unstubAllGlobals());
    await cleanUpSignedOut();
    expect(setAppBadge.mock.calls).toEqual([[0]]);
  });

  test('another tab signs in while the service worker is awaited: the subscription stays', async() => {
    const ready = deferredPromise<void>();
    cleanups.serviceWorkerReady = ready;
    const cleaning = cleanUpSignedOut();
    await vi.waitFor(() => expect(cleanups.unsubscribe).toHaveBeenCalled());

    storage.fresh.set('account1', signedInRecord);
    ready.resolve();
    await cleaning;
    expect(cleanups.removed).toBe(false);
  });

  test('another tab signed in before the cleanup ran: the subscription stays', async() => {
    storage.fresh.set('account2', signedInRecord);
    await cleanUpSignedOut();
    expect(cleanups.removed).toBe(false);
    expect(cleanups.told).toBe(false);
  });
});

describe('the cleanup of the last account\'s sign-out', () => {
  test('waits for t.me to be told of it', async() => {
    const told = deferredPromise<void>();
    cleanups.setAuthorized.mockImplementationOnce(() => told);
    cleanups.serviceWorkerReady = Promise.resolve();

    let done = false;
    const cleaning = cleanUpLastAccount().then(() => done = true);
    await vi.waitFor(() => expect(cleanups.setAuthorized).toHaveBeenCalledWith(false));
    await vi.waitFor(() => expect(cleanups.removed).toBe(true));
    await Promise.resolve();
    expect(done, 'not before t.me is told').toBe(false);

    told.resolve();
    await cleaning;
    expect(done).toBe(true);
  });
});
