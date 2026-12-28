// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import deferredPromise from '@helpers/cancellablePromise';
import pause from '@helpers/schedulers/pause';
import {setURLAccount} from '@lib/accounts/constants';
import {getCurrentAccountFromURL} from '@lib/accounts/getCurrentAccountFromURL';
import type {ActiveAccountNumber} from '@lib/accounts/types';
import type {BroadcastEvents} from '@lib/rootScope';
import {emitOnMainChannel, MainBroadcastChannelEvents, unversionedMainBroadcastChannelName} from '@config/broadcastChannel';
import {createBroadcastChannelWrapper} from '@lib/broadcastChannelWrapper';

const HANDOFF = 'encryption_key_handoff';

const loading = vi.hoisted(() => ({states: undefined as Promise<any> | undefined}));
vi.mock('@appManagers/utils/state/loadState', () => ({default: () => loading.states}));
vi.mock('@lib/accounts/accountController', () => ({default: {get: async() => ({})}}));
vi.mock('@helpers/toggleStorages', () => ({default: async() => {}}));
vi.stubGlobal('fetch', () => new Promise(() => {}));

const ALICE = 1000;
const BOB = 2000;
const CAROL = 3000;
const DAN = 4000;

type Slots = (number | undefined)[];

const address = (accountNumber: ActiveAccountNumber) => {
  const url = new URL('/', location.href);
  setURLAccount(url, accountNumber);
  return url.href;
};

async function openTab(href: string, userId?: number) {
  vi.resetModules();
  history.replaceState(null, '', href);
  const [{default: apiManagerProxy}, {default: appNavigationController}, {default: rootScope}] = await Promise.all([
    import('@lib/apiManagerProxy'),
    import('@components/appNavigationController'),
    import('@lib/rootScope')
  ]);

  if(userId) {
    rootScope.myId = userId.toPeerId(false);
  }

  const reloads: string[] = [], reloading = deferredPromise<void>();
  vi.spyOn(appNavigationController, 'reload').mockImplementation((url) => {
    appNavigationController.replaceState(url instanceof URL ? url : undefined);
    reloads.push(location.href);
    reloading.resolve();
  });
  const reloaded = reloading.then(() => pause(15)).then(() => reloads[reloads.length - 1]);

  return {apiManagerProxy, rootScope, reloaded};
}

async function startsAgainWith(tab: Awaited<ReturnType<typeof openTab>>, slots: Slots, slotsLater = slots) {
  const read = (slots: Slots) => Promise.resolve(Object.fromEntries([1, 2, 3, 4].map((accountNumber) => {
    return [accountNumber, {userId: slots[accountNumber - 1], state: {}, common: {settings: {}}}];
  })));

  let href = await Promise.race([tab.reloaded, pause(4000).then(() => location.href)]);
  for(let starts = 0; starts < 3; ++starts) {
    loading.states = read(starts ? slotsLater : slots);
    const {apiManagerProxy, reloaded} = await openTab(href);
    const started = apiManagerProxy.loadAllStates().then(() => undefined, () => undefined);
    const nextHref = await Promise.race([started, reloaded]);
    if(!nextHref) {
      return getCurrentAccountFromURL(location.href);
    }
    href = nextHref;
  }

  throw new Error('the tab keeps starting again');
}

afterEach(() => {
  window.sessionStorage.clear();
});

const hearLocks = () => {
  const channel = createBroadcastChannelWrapper<MainBroadcastChannelEvents>(unversionedMainBroadcastChannelName);
  const locks: string[] = [];
  channel.on('reload', (payload) => {
    payload?.lock && locks.push(payload.lock);
  });
  onTestFinished(() => channel.close());
  return locks;
};

const signOut = (tab: Awaited<ReturnType<typeof openTab>>, ...loggedOut: BroadcastEvents['logging_out'][]) => {
  loggedOut.forEach((event) => tab.rootScope.dispatchEventSingle('logging_out', event));
};

describe('a tab whose worker signed accounts out', () => {
  test.each([
    ['Carol\'s, moved by another worker too', CAROL, 3, [{accountNumber: 1}], [CAROL, DAN], 1],
    ['Dan\'s, moved by another worker too', DAN, 4, [{accountNumber: 1}], [CAROL, DAN], 2],
    ['moved by one', CAROL, 3, [{accountNumber: 1}], [BOB, CAROL], 2],
    ['moved by both of two sign-outs', CAROL, 3, [{accountNumber: 1}, {accountNumber: 3}], [BOB, CAROL], 2],
    ['the first account, its own signed out second', DAN, 4, [{accountNumber: 1}, {accountNumber: 3}], [BOB, CAROL], 1],
    ['Carol\'s session she had, moved by a sign-out after', CAROL, 3, [{accountNumber: 3, migrateTo: 2}, {accountNumber: 1}], [CAROL], 1],
    ['where the address says, its account nowhere', CAROL, 3, [{accountNumber: 1}], [BOB, DAN], 2],
    ['Carol\'s, a sign-out after that moved nothing', CAROL, 3, [{accountNumber: 1}, {accountNumber: 2, slotsStay: true}], [BOB, CAROL], 2],
    ['Carol\'s, another account signed out of the slot of her number', CAROL, 3, [{accountNumber: 3, userId: DAN}], [BOB, CAROL], 2],
    ['Carol\'s session she had, her second sign-in gone from its slot already', CAROL, 3, [{accountNumber: 3, userId: CAROL, migrateTo: 2, slotsStay: true}], [BOB, CAROL], 2]
  ] as [string, number, ActiveAccountNumber, BroadcastEvents['logging_out'][], Slots, number][])(
    'starts again with %s',
    async(_, userId, accountNumber, loggedOut, slots, slotNow) => {
      const tab = await openTab(address(accountNumber), userId);
      signOut(tab, ...loggedOut);
      expect(await startsAgainWith(tab, slots)).toBe(slotNow);
    }
  );
});

describe('a tab whose worker another worker of the site has stopped', () => {
  test.each([
    ['as it moved the slots', 'slotsMovedElsewhere'],
    ['as it changed the passcode: the slots may have moved before', 'passcodeChangedElsewhere']
  ])('%s, starts again with its own account', async(_, told) => {
    const tab = await openTab(address(3), CAROL);
    tab.apiManagerProxy.dispatchEvent(told as any, undefined);
    expect(await startsAgainWith(tab, [BOB, CAROL, DAN])).toBe(2);
  });
});

test('a tab told its account is signed out, and then that another worker moved the slots, goes as signed out', async() => {
  const tab = await openTab(address(2) + '#@chat', BOB);
  const {default: webPushApiManager} = await import('@lib/webPushApiManager');
  vi.spyOn(webPushApiManager, 'unsubscribe').mockImplementation(() => pause(25) as any);
  tab.rootScope.dispatchEventSingle('logging_out', {accountNumber: 2});
  tab.apiManagerProxy.dispatchEvent('slotsMovedElsewhere' as any, undefined);
  expect(new URL(await tab.reloaded).hash).toBe('');
});

describe('a tab handing the passcode\'s key to its start', () => {
  test.each([
    ['before', false],
    ['after', true]
  ])('hands none over once the site is locked %s it is written: every tab starts again locked', async(_, waitWritten) => {
    const tab = await openTab(address(3), CAROL);
    const {default: EncryptionKeyStore} = await import('@lib/passcode/keyStore');
    EncryptionKeyStore.save(await crypto.subtle.importKey('raw', new Uint8Array(32).fill(1), 'AES-GCM', true, ['encrypt', 'decrypt']));

    tab.apiManagerProxy.dispatchEvent('slotsMovedElsewhere' as any, undefined);
    if(waitWritten) {
      await vi.waitFor(() => expect(window.sessionStorage.getItem(HANDOFF)).not.toBeNull());
    }

    emitOnMainChannel('reload', undefined);
    await tab.reloaded;
    await pause(15);
    expect(window.sessionStorage.getItem(HANDOFF)).toBeNull();
  });

  test('hands none over once the user has asked to lock the client, and locks every tab of the site at once', async() => {
    const tab = await openTab(address(3), CAROL);
    const {default: EncryptionKeyStore} = await import('@lib/passcode/keyStore');
    EncryptionKeyStore.save(await crypto.subtle.importKey('raw', new Uint8Array(32).fill(1), 'AES-GCM', true, ['encrypt', 'decrypt']));
    const locks = hearLocks();

    (tab.apiManagerProxy as Partial<typeof tab.apiManagerProxy>).willLock?.();
    tab.apiManagerProxy.dispatchEvent('slotsMovedElsewhere' as any, undefined);
    await tab.reloaded;
    await pause(15);

    expect(window.sessionStorage.getItem(HANDOFF)).toBeNull();
    expect(locks).toHaveLength(1);
    tab.apiManagerProxy.lock();
    await pause(15);
    expect(locks).toHaveLength(1);
  });
});

describe('a tab switching to another account in place - the account is the tab\'s before its address is', () => {
  const switchToBob = async(tab: Awaited<ReturnType<typeof openTab>>) => {
    const {setCurrentAccount} = await import('@lib/accounts/getCurrentAccount');
    setCurrentAccount(2);
    tab.rootScope.myId = BOB.toPeerId(false);
  };

  test('starts again with that account, as its worker signs out another one after it', async() => {
    const tab = await openTab(address(3), CAROL);
    await switchToBob(tab);
    tab.rootScope.dispatchEventSingle('logging_out', {accountNumber: 4, userId: DAN});
    expect(await startsAgainWith(tab, [ALICE, BOB, CAROL])).toBe(2);
  });

  const slowKey = async() => {
    const {default: EncryptionKeyStore} = await import('@lib/passcode/keyStore');
    EncryptionKeyStore.save(await crypto.subtle.importKey('raw', new Uint8Array(32).fill(1), 'AES-GCM', true, ['encrypt', 'decrypt']));
    const getAsBase64 = EncryptionKeyStore.getAsBase64.bind(EncryptionKeyStore);
    vi.spyOn(EncryptionKeyStore, 'getAsBase64').mockImplementation(() => pause(20).then(getAsBase64));
  };

  test('begun as another worker moved the slots, starts again with the account it was', async() => {
    const tab = await openTab(address(3), CAROL);
    await slowKey();
    tab.apiManagerProxy.dispatchEvent('slotsMovedElsewhere' as any, undefined);
    const {setCurrentAccount} = await import('@lib/accounts/getCurrentAccount');
    setCurrentAccount(1);
    tab.rootScope.myId = ALICE.toPeerId(false);

    expect(await startsAgainWith(tab, [BOB, CAROL, DAN])).toBe(2);
  });

  test('starting again as the user asks to lock the client, locks every tab of the site', async() => {
    const tab = await openTab(address(3), CAROL);
    await slowKey();
    const locks = hearLocks();

    tab.apiManagerProxy.dispatchEvent('slotsMovedElsewhere' as any, undefined);
    (tab.apiManagerProxy as Partial<typeof tab.apiManagerProxy>).willLock?.();
    await tab.reloaded;

    expect(locks).toHaveLength(1);
    expect(window.sessionStorage.getItem(HANDOFF)).toBeNull();
  });
});

test('a start of the user\'s own goes where the address says', async() => {
  const tab = await openTab(address(3), CAROL);
  tab.apiManagerProxy.dispatchEvent('passcodeChangedElsewhere' as any, undefined);
  expect(await startsAgainWith(tab, [BOB, CAROL, DAN])).toBe(2);

  const own = await openTab(address(2), CAROL);
  own.reloaded = Promise.resolve(address(3));
  expect(await startsAgainWith(own, [BOB, CAROL, DAN])).toBe(3);
});

test('a start that goes to its account looks for it there again: the slots may move once more meanwhile', async() => {
  const tab = await openTab(address(3), CAROL);
  tab.apiManagerProxy.dispatchEvent('passcodeChangedElsewhere' as any, undefined);
  expect(await startsAgainWith(tab, [BOB, CAROL, DAN], [CAROL, DAN])).toBe(1);
});

test('an account found in its slot is not looked for', async() => {
  const tab = await openTab(address(2), BOB);
  tab.apiManagerProxy.dispatchEvent('passcodeChangedElsewhere' as any, undefined);
  expect(await startsAgainWith(tab, [ALICE, BOB, BOB])).toBe(2);
});

describe('a tab whose worker\'s managers of a slot go for serving it no more (`slotLeft`), with nothing signed out', () => {
  const slotLeft: BroadcastEvents['logging_out'] = {accountNumber: 2, userId: BOB, slotsStay: true, slotLeft: true};

  test('starts again leaving the accounts\' own as they are - the push subscription, the service worker, t.me\'s word that one is signed in - as a sign-out does not', async() => {
    for(const event of [slotLeft, {...slotLeft, slotLeft: undefined}]) {
      const tab = await openTab(address(1), ALICE);
      const [{default: webPushApiManager}, {default: telegramMeWebManager}] = await Promise.all([
        import('@lib/webPushApiManager'),
        import('@lib/telegramMeWebManager')
      ]);
      const unregister = vi.fn(async() => true);
      (tab.apiManagerProxy as any).serviceWorkerRegistration = {unregister};
      const letGo = [
        vi.spyOn(webPushApiManager, 'unsubscribe').mockResolvedValue(undefined),
        vi.spyOn(telegramMeWebManager, 'setAuthorized').mockResolvedValue(undefined),
        unregister
      ];

      signOut(tab, event);
      expect(getCurrentAccountFromURL(await tab.reloaded)).toBe(1);
      expect(letGo.map((spy) => spy.mock.calls.length > 0)).toEqual([!event.slotLeft, !event.slotLeft, !event.slotLeft]);
    }
  });

  test('starts again where it was going as it let them go - while the account it showed then lasts, and nothing else went', async() => {
    const goingTo = async(to: ActiveAccountNumber) => {
      const tab = await openTab(address(1), ALICE);
      const accounts = await import('@lib/accounts/getCurrentAccount');
      const url = new URL(address(to));
      tab.apiManagerProxy.startAgainAt(url, accounts.getAccountSession(), true);
      return {...tab, ...accounts, url};
    };

    let tab = await goingTo(2);
    signOut(tab, slotLeft);
    expect(getCurrentAccountFromURL(await tab.reloaded)).toBe(2);

    tab = await goingTo(2);
    signOut(tab, slotLeft, {accountNumber: 3, userId: CAROL});
    expect(getCurrentAccountFromURL(await tab.reloaded)).toBe(1);

    tab = await goingTo(2);
    tab.setCurrentAccount(3);
    signOut(tab, slotLeft);
    expect(getCurrentAccountFromURL(await tab.reloaded)).toBe(3);
  });

  test('starts again where the last check that let them go was going: one found serving takes back only its own', async() => {
    const tab = await openTab(address(1), ALICE);
    const {getAccountSession} = await import('@lib/accounts/getCurrentAccount');
    const [toTwo, toThree] = [address(2), address(3)].map((href) => new URL(href));
    tab.apiManagerProxy.startAgainAt(toTwo, getAccountSession(), true);
    tab.apiManagerProxy.startAgainAt(toThree, getAccountSession(), true);
    tab.apiManagerProxy.startAgainAt(toTwo, getAccountSession(), false);

    signOut(tab, {...slotLeft, accountNumber: 3});
    expect(getCurrentAccountFromURL(await tab.reloaded)).toBe(3);
  });

  test('showing the slot itself, starts again with its account - nobody was signed out', async() => {
    const tab = await openTab(address(2), BOB);
    signOut(tab, slotLeft);
    expect(await startsAgainWith(tab, [ALICE, BOB])).toBe(2);
  });
});
