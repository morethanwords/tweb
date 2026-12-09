// A tab opened with nobody signed in lets go of what the browser keeps for the last account (the push subscription,
// t.me's sign-in mark) in the background. Another tab - or Web A - that signs in meanwhile writes its account to the
// stored records, which this tab's cached copy does not see yet: the subscription's removal reads the records afresh
// right before it. t.me is told at once, as before.

const storage = vi.hoisted(() => ({
  // * what is stored now
  fresh: new Map<string, any>(),
  // * what the tab read at its start and keeps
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
  told: undefined as boolean,
  // * the subscription's removal, which waits for the service worker before it asks whether it still should
  unsubscribe: vi.fn(async(shouldRemove?: () => Promise<boolean>) => {
    await cleanups.serviceWorkerReady;
    cleanups.removed = shouldRemove ? await shouldRemove() : true;
  }),
  serviceWorkerReady: undefined as Promise<void>,
  removed: undefined as boolean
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

  test('another tab signs in while the service worker is awaited: the subscription stays', async() => {
    const ready = deferredPromise<void>();
    cleanups.serviceWorkerReady = ready;
    const cleaning = cleanUpSignedOut();
    await vi.waitFor(() => expect(cleanups.unsubscribe).toHaveBeenCalled());

    // * written by the other tab: this one's copy still has the slot empty
    storage.fresh.set('account1', signedInRecord);
    ready.resolve();
    await cleaning;
    expect(cleanups.removed).toBe(false);
  });

  test('another tab signed in before the cleanup ran: the subscription stays', async() => {
    storage.fresh.set('account2', signedInRecord);
    await cleanUpSignedOut();
    expect(cleanups.removed).toBe(false);
    // * t.me is told as the tab starts, as it always was: its next sign-in tells it again
    expect(cleanups.told).toBe(false);
  });
});

// * The last account signed out: the page reloads once the cleanups are done (or their time is up), so what t.me is told
// * is part of what is waited for, as the push subscription's removal is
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
