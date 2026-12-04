// A tab starts again on its own - its worker signed another account out, or another worker of the site moved the slots
// or changed the passcode - with the account it is of, in whatever slot that account is by then: a slot's number is
// not the account, and more than one worker of the site may have moved the slots. A start of the user's own goes where
// the address says.
import '@helpers/peerIdPolyfill';
import deferredPromise from '@helpers/cancellablePromise';
import pause from '@helpers/schedulers/pause';
import {setURLAccount} from '@lib/accounts/constants';
import {getCurrentAccountFromURL} from '@lib/accounts/getCurrentAccountFromURL';
import type {ActiveAccountNumber} from '@lib/accounts/types';
import type {BroadcastEvents} from '@lib/rootScope';
import {emitOnMainChannel} from '@config/broadcastChannel';

const HANDOFF = 'encryption_key_handoff';

const loading = vi.hoisted(() => ({states: undefined as Promise<any>}));
vi.mock('@appManagers/utils/state/loadState', () => ({default: () => loading.states}));
vi.mock('@lib/accounts/accountController', () => ({default: {get: async() => ({})}}));
// * the tab's storages, which it stops using as it goes
vi.mock('@helpers/toggleStorages', () => ({default: async() => {}}));
vi.stubGlobal('fetch', () => new Promise(() => {}));

const ALICE = 1000;
const BOB = 2000;
const CAROL = 3000;
const DAN = 4000;

// * the accounts in slots 1 to 4
type Slots = (number | undefined)[];

const address = (accountNumber: ActiveAccountNumber) => {
  const url = new URL('/', location.href);
  setURLAccount(url, accountNumber);
  return url.href;
};

/** The tab's page at `href`, of the account `userId` (none: before it knows): the address it reloads to, once it does */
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

  // * the page goes to the address it was last told to
  const reloads: string[] = [], reloading = deferredPromise<void>();
  // * where it goes as the app's reload takes it there: the address given, or the one it makes of the tab's account
  vi.spyOn(appNavigationController, 'reload').mockImplementation((url) => {
    appNavigationController.replaceState(url instanceof URL ? url : undefined);
    reloads.push(location.href);
    reloading.resolve();
  });
  const reloaded = reloading.then(() => pause(100)).then(() => reloads[reloads.length - 1]);

  return {apiManagerProxy, rootScope, reloaded};
}

/**
 * The tab, once told what it is told, starts with the slots holding `slots`: the account it shows once it no longer
 * starts again. One that is not told to start again stays as it is
 */
async function startsAgainWith(tab: Awaited<ReturnType<typeof openTab>>, slots: Slots, slotsLater = slots) {
  const read = (slots: Slots) => Promise.resolve(Object.fromEntries([1, 2, 3, 4].map((accountNumber) => {
    return [accountNumber, {userId: slots[accountNumber - 1], state: {}, common: {settings: {}}}];
  })));

  let href = await Promise.race([tab.reloaded, pause(4000).then(() => location.href)]);
  for(let starts = 0; starts < 3; ++starts) {
    // * from the second start on, as the slots are by then
    loading.states = read(starts ? slotsLater : slots);
    const {apiManagerProxy, reloaded} = await openTab(href);
    const started = apiManagerProxy.loadAllStates().then(() => undefined as string, () => undefined as string);
    href = await Promise.race([started, reloaded]);
    if(!href) {
      return getCurrentAccountFromURL(location.href);
    }
  }

  throw new Error('the tab keeps starting again');
}

afterEach(() => {
  window.sessionStorage.clear();
});

// * its worker signs the accounts out, one after another
const signOut = (tab: Awaited<ReturnType<typeof openTab>>, ...loggedOut: BroadcastEvents['logging_out'][]) => {
  loggedOut.forEach((event) => tab.rootScope.dispatchEventSingle('logging_out', event));
};

describe('a tab whose worker signed accounts out', () => {
  test.each([
    // * the worker found Bob's session in the first slot by its key: another worker had moved the slots before, as it
    // * signed Alice out there (Bob 1, Carol 2, Dan 3), and this worker's tabs were not told
    ['Carol\'s, moved by another worker too', CAROL, 3, [{accountNumber: 1}], [CAROL, DAN], 1],
    ['Dan\'s, moved by another worker too', DAN, 4, [{accountNumber: 1}], [CAROL, DAN], 2],
    ['moved by one', CAROL, 3, [{accountNumber: 1}], [BOB, CAROL], 2],
    // * Alice signed out of the first slot and then Dan of the third, where the first sign-out had put him
    ['moved by both of two sign-outs', CAROL, 3, [{accountNumber: 1}, {accountNumber: 3}], [BOB, CAROL], 2],
    ['the first account, its own signed out second', DAN, 4, [{accountNumber: 1}, {accountNumber: 3}], [BOB, CAROL], 1],
    // * Carol signed in once more, to the third slot: that session goes, and the tab goes to the one she had - which
    // * Alice's sign-out after moves to the first slot
    ['Carol\'s session she had, moved by a sign-out after', CAROL, 3, [{accountNumber: 3, migrateTo: 2}, {accountNumber: 1}], [CAROL], 1],
    ['where the address says, its account nowhere', CAROL, 3, [{accountNumber: 1}], [BOB, DAN], 2],
    // * the second slot's account had gone from it already (Web A): that sign-out moved nothing
    ['Carol\'s, a sign-out after that moved nothing', CAROL, 3, [{accountNumber: 1}, {accountNumber: 2, slotsStay: true}], [BOB, CAROL], 2],
    // * another worker signed Alice out (Bob 1, Carol 2, Dan 3), and this one then Dan, whom it found in the third slot by
    // * his session: the slot the tab's number names, not its account
    ['Carol\'s, another account signed out of the slot of her number', CAROL, 3, [{accountNumber: 3, userId: DAN}], [BOB, CAROL], 2],
    // * Carol signed in once more, to the third slot, and Web A took that sign-in out of it before this worker did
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
  // * Alice signed out by another worker: Bob 1, Carol 2, Dan 3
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
  // * what it lets go of first takes a while: its pushes, say
  const {default: webPushApiManager} = await import('@lib/webPushApiManager');
  vi.spyOn(webPushApiManager, 'unsubscribe').mockImplementation(() => pause(500) as any);
  tab.rootScope.dispatchEventSingle('logging_out', {accountNumber: 2});
  tab.apiManagerProxy.dispatchEvent('slotsMovedElsewhere' as any, undefined);
  // * not into whoever has its slot now, at its chat
  expect(new URL(await tab.reloaded).hash).toBe('');
});

describe('a tab handing the passcode\'s key to its start', () => {
  test.each([
    ['before', 0],
    ['after', 50]
  ])('hands none over once the site is locked %s it is written: every tab starts again locked', async(_, lockedAfter) => {
    const tab = await openTab(address(3), CAROL);
    const {default: EncryptionKeyStore} = await import('@lib/passcode/keyStore');
    EncryptionKeyStore.save(await crypto.subtle.importKey('raw', new Uint8Array(32).fill(1), 'AES-GCM', true, ['encrypt', 'decrypt']));

    tab.apiManagerProxy.dispatchEvent('slotsMovedElsewhere' as any, undefined);
    if(lockedAfter) {
      await pause(lockedAfter);
      expect(window.sessionStorage.getItem(HANDOFF)).not.toBeNull();
    }

    // * a tab locks the site: every tab starts again
    emitOnMainChannel('reload', undefined);
    await tab.reloaded;
    await pause(50);
    expect(window.sessionStorage.getItem(HANDOFF)).toBeNull();
  });

  test('hands none over once the user has asked to lock the client, and locks every tab of the site at once', async() => {
    const tab = await openTab(address(3), CAROL);
    const {default: EncryptionKeyStore} = await import('@lib/passcode/keyStore');
    EncryptionKeyStore.save(await crypto.subtle.importKey('raw', new Uint8Array(32).fill(1), 'AES-GCM', true, ['encrypt', 'decrypt']));
    const lockedSite = vi.spyOn(tab.apiManagerProxy, 'reloadEveryTab');

    // * the lock screen comes in, and the site is to be locked once it is in: the tab starts again meanwhile
    (tab.apiManagerProxy as Partial<typeof tab.apiManagerProxy>).willLock?.();
    tab.apiManagerProxy.dispatchEvent('slotsMovedElsewhere' as any, undefined);
    await tab.reloaded;
    await pause(50);

    expect(window.sessionStorage.getItem(HANDOFF)).toBeNull();
    expect(lockedSite).toHaveBeenCalledTimes(1);
    // * and once only, as the lock screen is in
    tab.apiManagerProxy.lock();
    expect(lockedSite).toHaveBeenCalledTimes(1);
  });
});

describe('a tab switching to another account in place - the account is the tab\'s before its address is', () => {
  // * Bob's, in the second slot, from Carol's in the third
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

  // * the key takes a while to be handed over
  const slowKey = async() => {
    const {default: EncryptionKeyStore} = await import('@lib/passcode/keyStore');
    EncryptionKeyStore.save(await crypto.subtle.importKey('raw', new Uint8Array(32).fill(1), 'AES-GCM', true, ['encrypt', 'decrypt']));
    const getAsBase64 = EncryptionKeyStore.getAsBase64.bind(EncryptionKeyStore);
    vi.spyOn(EncryptionKeyStore, 'getAsBase64').mockImplementation(() => pause(100).then(getAsBase64));
  };

  test('begun as another worker moved the slots, starts again with the account it was', async() => {
    const tab = await openTab(address(3), CAROL);
    await slowKey();
    // * Alice signed out by another worker: Bob 1, Carol 2, Dan 3 - and the tab goes to Alice's account as it starts again
    tab.apiManagerProxy.dispatchEvent('slotsMovedElsewhere' as any, undefined);
    const {setCurrentAccount} = await import('@lib/accounts/getCurrentAccount');
    setCurrentAccount(1);
    tab.rootScope.myId = ALICE.toPeerId(false);

    expect(await startsAgainWith(tab, [BOB, CAROL, DAN])).toBe(2);
  });

  test('starting again as the user asks to lock the client, locks every tab of the site', async() => {
    const tab = await openTab(address(3), CAROL);
    await slowKey();
    const lockedSite = vi.spyOn(tab.apiManagerProxy, 'reloadEveryTab');

    tab.apiManagerProxy.dispatchEvent('slotsMovedElsewhere' as any, undefined);
    (tab.apiManagerProxy as Partial<typeof tab.apiManagerProxy>).willLock?.();
    await tab.reloaded;

    expect(lockedSite).toHaveBeenCalledTimes(1);
    expect(window.sessionStorage.getItem(HANDOFF)).toBeNull();
  });
});

test('a start of the user\'s own goes where the address says', async() => {
  const tab = await openTab(address(3), CAROL);
  tab.apiManagerProxy.dispatchEvent('passcodeChangedElsewhere' as any, undefined);
  expect(await startsAgainWith(tab, [BOB, CAROL, DAN])).toBe(2);

  // * the user opens the third account
  const own = await openTab(address(2), CAROL);
  own.reloaded = Promise.resolve(address(3));
  expect(await startsAgainWith(own, [BOB, CAROL, DAN])).toBe(3);
});

test('a start that goes to its account looks for it there again: the slots may move once more meanwhile', async() => {
  const tab = await openTab(address(3), CAROL);
  tab.apiManagerProxy.dispatchEvent('passcodeChangedElsewhere' as any, undefined);
  // * Alice is signed out elsewhere, and then Bob, as the tab goes to Carol's second slot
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
    // * the tab, as it lets them go on its way to `to`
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

    // * a sign-out told with them, which moves the slots
    tab = await goingTo(2);
    signOut(tab, slotLeft, {accountNumber: 3, userId: CAROL});
    expect(getCurrentAccountFromURL(await tab.reloaded)).toBe(1);

    // * a switch to another account made since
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
    // * Web A has signed Bob in anew there
    const tab = await openTab(address(2), BOB);
    signOut(tab, slotLeft);
    expect(await startsAgainWith(tab, [ALICE, BOB])).toBe(2);
  });
});
