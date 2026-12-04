/*
 * A worker makes the managers of every slot once, for the account each slot holds as it starts, and Web A signs accounts
 * in and out of the same slots while the worker lives on. Managers made for an account that has left its slot since keep
 * all of it - its chats, its state, the key it talked over - so a tab uses a slot's managers only while they act for the
 * session the slot holds now: nobody, in a slot nobody is signed in to. Otherwise they go as a session the server refused
 * goes, with nothing signed out and no slot touched, and every tab of the worker starts again with a worker that reads the
 * slot as it is: the tab that asked where it was going, and one that was adding an account goes on with it once back.
 */
import {storage, clearStorage} from '@/tests/helpers/sessionStorageFake';
import pause from '@helpers/schedulers/pause';
import deferredPromise from '@helpers/cancellablePromise';
import noop from '@helpers/noop';
import {setCurrentAccount, type AccountSession} from '@lib/accounts/getCurrentAccount';
import rootScope from '@lib/rootScope';
import makeAccountApiManager from '@/tests/helpers/accountApiManager';
import {AUTH_KEY, OTHER_AUTH_KEY, slotRecord as record} from '@/tests/fixtures/authKey';
import isSlotServed, {takeAddAccountAfterStart} from '@lib/accounts/slotManagers';
import type {ActiveAccountNumber} from '@lib/accounts/types';
import {setURLAccount} from '@lib/accounts/constants';

const tab = vi.hoisted(() => ({
  // * the slots' restarts the tab has made just now (appNavigationController.takeReloadTurn, by key)
  reloadTurnsTaken: new Set<string>(),
  // * where the tab starts again as the managers of a slot go, and the account session it asked in
  // * (apiManagerProxy.startAgainAt)
  startsAgainAt: undefined as {url: string, session: AccountSession},
  // * the tab is on its way to start again (apiManagerProxy.isStartingAgain)
  startingAgain: false,
  // * where the tab has started again itself (appNavigationController.reload)
  reloads: [] as string[],
  // * whether the passcode is on cannot be read: a sign-out fails half way
  passcodeUnread: false
}));

vi.mock('@lib/passcode/deferredIsUsingPasscode', () => ({
  default: {
    isUsingPasscode: async() => {
      if(tab.passcodeUnread) throw new Error('the passcode is out of reach');
      return false;
    },
    isUsingPasscodeUndeferred: () => false,
    resolveDeferred: () => {},
    resetDeferred: () => {}
  }
}));
vi.mock('@components/appNavigationController', () => ({
  default: {
    takeReloadTurn: (key: string) => !tab.reloadTurnsTaken.has(key) && !!tab.reloadTurnsTaken.add(key),
    releaseReloadTurn: (key: string) => {
      tab.reloadTurnsTaken.delete(key);
    },
    reload: (url?: URL) => tab.reloads.push(url?.toString())
  }
}));
vi.mock('@lib/apiManagerProxy', () => ({
  default: {
    startAgainAt: (url: URL, session: AccountSession, starting: boolean) => {
      if(starting) {
        url && (tab.startsAgainAt = {url: url.toString(), session});
      } else if(url && tab.startsAgainAt?.url === url.toString()) {
        tab.startsAgainAt = undefined;
      }
    },
    isStartingAgain: () => tab.startingAgain
  }
}));

const ALICE = 1000;
const BOB = 2000;
const CAROL = 3000;
// * whom the tab shows
const OWN = 4000;
const SLOT = 2 as ActiveAccountNumber;
// * the tab's address on the slot
const SLOT_URL = (() => {
  const url = new URL('https://web.telegram.org/k/');
  setURLAccount(url, SLOT);
  return url.href;
})();
// * the sign-in screens of the account being added are up
const STILL_ADDING = () => true;

/**
 * The worker's managers of the slot, made for `userId` (nobody: undefined) as the worker started, talking over its key:
 * `startedAgain`, the sign-outs they have told the tabs of; `requests`, what they have sent
 */
async function managersMadeFor(userId?: number, accountNumber = SLOT) {
  const startedAgain: object[] = [];
  const requests: string[] = [];
  const {apiManager} = await makeAccountApiManager(accountNumber, {
    rootScope: {
      myId: userId ?? 0,
      dispatchEvent: (name: string, details: object) => name === 'logging_out' && startedAgain.push(details)
    },
    baseDcId: 2,
    permAuthKeysInUse: new Map(userId ? [[2, AUTH_KEY]] : []),
    getNetworker: async() => {},
    invokeApi: async(method: string) => requests.push(method)
  });
  return {apiManager, startedAgain, requests, userId};
}

/** Alice in the slot, and the worker's managers of it made for her */
function managersOfAliceInSlot() {
  storage.values[`account${SLOT}`] = record(ALICE);
  return managersMadeFor(ALICE);
}

/** Alice's managers of the slot, with Web A having signed her out of it */
async function managersOfAliceSignedOut() {
  const alices = await managersOfAliceInSlot();
  delete storage.values[`account${SLOT}`];
  return alices;
}

/** The managers have gone as nothing signed out: every tab of the worker starts again, from the slot where they were */
const wentFromSlot = (managers: {startedAgain: object[], userId: number}, accountNumber = SLOT) => vi.waitFor(() => {
  expect(managers.startedAgain).toEqual([{accountNumber, userId: managers.userId, slotsStay: true, slotLeft: true}]);
});

/** The tab has let go of Alice's managers of the slot, Web A having signed her out of it: every tab has started again */
async function startedAgainForAlice() {
  const alices = await managersOfAliceSignedOut();
  expect(await isSlotServed(SLOT, alices as any)).toBe(false);
  await wentFromSlot(alices);
  return alices;
}

/** Nothing for the tab to go on with after a start, nor a minute to wait for one */
function nothingAfterStart() {
  expect(tab.startsAgainAt).toBeUndefined();
  expect(takeAddAccountAfterStart()).toBe(false);
  expect(tab.reloadTurnsTaken.size).toBe(0);
}

// * as the storage fake writes
const write = storage.set.getMockImplementation();

beforeEach(() => {
  // * a new worker for each test
  vi.resetModules();
  clearStorage();
  // * a write reaches the tabs a moment later than a read
  storage.set.mockImplementation(async(obj) => {
    await pause(10);
    await write(obj);
  });
  tab.reloadTurnsTaken.clear();
  tab.startsAgainAt = undefined;
  tab.passcodeUnread = false;
  tab.reloads.length = 0;
  tab.startingAgain = false;
  setCurrentAccount(1);
  rootScope.myId = OWN;
  window.sessionStorage.clear();
});

describe('the managers of a slot serve it', () => {
  test('while they act for the session the slot holds - its user and the key they talk over - and not once Web A has signed that user in anew', async() => {
    const {apiManager} = await managersOfAliceInSlot();
    expect(await apiManager.servesSlot()).toBe(true);

    storage.values[`account${SLOT}`] = record(ALICE, {dc2_auth_key: OTHER_AUTH_KEY});
    expect(await apiManager.servesSlot()).toBe(false);
  });

  test('not once Web A has signed that user out of the slot', async() => {
    const {apiManager} = await managersOfAliceSignedOut();
    expect(await apiManager.servesSlot()).toBe(false);
  });

  test('not once Web A has put another user in that user\'s place', async() => {
    const {apiManager} = await managersOfAliceInSlot();
    storage.values[`account${SLOT}`] = record(BOB);
    expect(await apiManager.servesSlot()).toBe(false);
  });

  test('of nobody while the slot holds nobody, and not once Web A has signed someone in to it', async() => {
    const {apiManager} = await managersMadeFor();
    expect(await apiManager.servesSlot()).toBe(true);

    // * a sign-in begun here keeps its DC apart, with no user yet
    storage.values[`account${SLOT}`] = {sign_in_dc_id: 2};
    expect(await apiManager.servesSlot()).toBe(true);

    storage.values[`account${SLOT}`] = record(BOB);
    expect(await apiManager.servesSlot()).toBe(false);
  });

  test('of nobody in a slot that holds Web A\'s account of the other servers, which is nobody\'s here', async() => {
    storage.values[`account${SLOT}`] = record(BOB, {isTest: true});
    const {apiManager} = await managersMadeFor();
    expect(await apiManager.servesSlot()).toBe(true);
  });

  test('of a user signed in through them, as the sign-in is being recorded', async() => {
    const {apiManager} = await managersMadeFor();
    const {default: AccountController} = await import('@lib/accounts/accountController');

    // * as ApiManager.setUserAuth goes: the user is announced, and the slot is written
    (apiManager as any).rootScope.myId = BOB;
    const recorded = AccountController.update(SLOT, {userId: BOB, dcId: 2});
    expect(await apiManager.servesSlot()).toBe(true);
    await recorded;
  });

  test('says neither while the slot\'s account signs out here: every tab starts again once it has', async() => {
    const {apiManager} = await managersOfAliceInSlot();
    (apiManager as any).loggingOut = true;
    expect(await apiManager.servesSlot()).toBeUndefined();
  });

  test('that go when told to, as a session the server refused goes - with nothing signed out, wherever the session stands now', async() => {
    // * Alice signed out elsewhere: Web A has put Bob in her slot... while a sign-out in another worker moved her session
    // * into the first slot, where it lives on
    storage.values.account1 = record(ALICE);
    storage.values[`account${SLOT}`] = record(BOB, {dc2_auth_key: OTHER_AUTH_KEY});
    const alices = await managersMadeFor(ALICE);

    expect(await alices.apiManager.servesSlot(true)).toBe(false);
    await wentFromSlot(alices);
    expect(alices.requests).toEqual([]);
    expect(storage.values.account1).toEqual(record(ALICE));
    expect(storage.values[`account${SLOT}`]).toEqual(record(BOB, {dc2_auth_key: OTHER_AUTH_KEY}));
  });

  test('that go when told to start every tab again all the same when letting them go fails half way', async() => {
    const alices = await managersOfAliceSignedOut();
    tab.passcodeUnread = true;
    expect(await alices.apiManager.servesSlot(true)).toBe(false);
    await wentFromSlot(alices);
  });

  test('that go when told to while another account of the worker signs out, start the tabs again once that one is done too', async() => {
    storage.values.account1 = record(CAROL);
    const carols = await managersMadeFor(CAROL, 1);
    // * the server does not answer Carol's sign-out: it is done without it a while later
    (carols.apiManager as any).invokeApi = () => new Promise(noop);
    const alices = await managersOfAliceSignedOut();

    carols.apiManager.logOut();
    expect(await alices.apiManager.servesSlot(true)).toBe(false);
    await pause(300);
    expect(alices.startedAgain).toEqual([]);

    // * Web A has signed Carol out meanwhile: her sign-out moves no slot either
    delete storage.values.account1;
    await vi.waitFor(() => expect(carols.startedAgain).toHaveLength(1), {timeout: 3000});
    await wentFromSlot(alices);
  });

  test('that go only once, and stay while they serve the slot', async() => {
    const alices = await managersOfAliceInSlot();
    expect(await alices.apiManager.servesSlot(true)).toBe(true);

    delete storage.values[`account${SLOT}`];
    expect(await alices.apiManager.servesSlot(true)).toBe(false);
    expect(await alices.apiManager.servesSlot(true)).toBeUndefined();
    await wentFromSlot(alices);
  });
});

describe('a tab', () => {
  test('goes on with managers that serve the slot, which stay', async() => {
    const alices = await managersOfAliceInSlot();
    expect(await isSlotServed(SLOT, alices as any, {addAccount: STILL_ADDING})).toBe(true);
    await pause(10);
    expect(alices.startedAgain).toEqual([]);
    expect(takeAddAccountAfterStart()).toBe(false);
  });

  test('lets go of managers made for a user Web A has signed out of the slot since, and goes on adding the account once every tab is back', async() => {
    const alices = await managersOfAliceSignedOut();

    expect(await isSlotServed(SLOT, alices as any, {addAccount: STILL_ADDING})).toBe(false);
    await wentFromSlot(alices);
    // * where any tab goes: its own account stays
    expect(tab.startsAgainAt).toBeUndefined();

    // * back: the account is added on, once
    expect(takeAddAccountAfterStart()).toBe(true);
    expect(takeAddAccountAfterStart()).toBe(false);
  });

  test('adding an account, does not go on with it once back when the user has closed the sign-in before the managers went', async() => {
    const alices = await managersOfAliceSignedOut();
    let adding = true;
    const served = isSlotServed(SLOT, alices as any, {addAccount: () => adding});
    adding = false;

    expect(await served).toBe(false);
    await wentFromSlot(alices);
    expect(takeAddAccountAfterStart()).toBe(false);
  });

  test('letting go of managers another tab of the worker lets go of meanwhile, starts again with the rest where it was going', async() => {
    const managers = {apiManager: {servesSlot: async(go?: boolean): Promise<boolean> => go ? undefined : false}};

    expect(await isSlotServed(SLOT, managers as any, {addAccount: STILL_ADDING, url: new URL(SLOT_URL)})).toBe(false);
    expect(tab.startsAgainAt?.url).toBe(SLOT_URL);
    expect(takeAddAccountAfterStart()).toBe(true);
  });

  test('goes on with what it was doing after the restart only in the account it showed as it asked: a switch made since stays', async() => {
    const answer = deferredPromise<boolean>();
    const managers = {apiManager: {servesSlot: (go?: boolean) => go ? Promise.resolve(false) : answer}};

    const served = isSlotServed(SLOT, managers as any, {addAccount: STILL_ADDING, url: new URL(SLOT_URL)});
    // * the tab switches to another account before the worker's answer
    setCurrentAccount(3);
    answer.resolve(false);

    expect(await served).toBe(false);
    expect(tab.startsAgainAt.session.ended).toBe(true);
    expect(takeAddAccountAfterStart()).toBe(false);
  });

  test('adding an account, goes on with it once back only over the user it was being added over - not another one the slots have moved there', async() => {
    const alices = await managersOfAliceSignedOut();
    expect(await isSlotServed(SLOT, alices as any, {addAccount: STILL_ADDING})).toBe(false);
    await wentFromSlot(alices);

    rootScope.myId = BOB;
    expect(takeAddAccountAfterStart()).toBe(false);
  });

  test('switching to a user Web A has put in place of the one the managers were made for, lets go of them and starts again into that account', async() => {
    const alices = await managersOfAliceInSlot();
    storage.values[`account${SLOT}`] = record(BOB);

    expect(await isSlotServed(SLOT, alices as any, {url: new URL(SLOT_URL)})).toBe(false);
    await wentFromSlot(alices);
    expect(tab.startsAgainAt?.url).toBe(SLOT_URL);
    expect(takeAddAccountAfterStart()).toBe(false);
  });

  test('goes on with managers found serving the slot again as it lets go of them: nothing to go on with after a start, nor to wait for', async() => {
    let letGo = 0;
    const managers = {apiManager: {servesSlot: async(go?: boolean) => go ? !!++letGo : false}};

    expect(await isSlotServed(SLOT, managers as any, {addAccount: STILL_ADDING, url: new URL(SLOT_URL)})).toBe(true);
    expect(letGo).toBe(1);
    nothingAfterStart();
  });

  test('does nothing through managers it cannot let go of - and goes on, starting', async() => {
    const managers = {apiManager: {servesSlot: async(go?: boolean) => {
      if(go) throw new Error('the worker is gone');
      return false;
    }}};

    expect(await isSlotServed(SLOT, managers as any, {addAccount: STILL_ADDING, url: new URL(SLOT_URL)})).toBe(false);
    expect(await isSlotServed(SLOT, managers as any, {starting: true})).toBe(true);
    nothingAfterStart();
  });

  test('does nothing through managers that go already - it starts again with the rest, where it was going, and goes on with what it was doing once back', async() => {
    const alices = await managersOfAliceSignedOut();
    (alices.apiManager as any).loggingOut = true;

    expect(await isSlotServed(SLOT, alices as any, {addAccount: STILL_ADDING, url: new URL(SLOT_URL)})).toBe(false);
    await pause(10);
    expect(alices.startedAgain).toEqual([]);
    expect(tab.reloadTurnsTaken.size).toBe(0);
    expect(tab.startsAgainAt?.url).toBe(SLOT_URL);
    expect(takeAddAccountAfterStart()).toBe(true);
  });

  test('started again for the slot just now and still finding its managers another account\'s, does nothing through them - and goes on, starting', async() => {
    await startedAgainForAlice();

    // * the managers a worker started since has made for the slot, still not of the account it holds
    const alices = await managersMadeFor(ALICE);
    expect(await isSlotServed(SLOT, alices as any, {addAccount: STILL_ADDING})).toBe(false);
    expect(await isSlotServed(SLOT, alices as any, {url: new URL(SLOT_URL)})).toBe(false);
    expect(await isSlotServed(SLOT, alices as any, {starting: true})).toBe(true);
    await pause(10);
    expect(alices.startedAgain).toEqual([]);
    expect(tab.startsAgainAt).toBeUndefined();
    expect(takeAddAccountAfterStart()).toBe(false);
  });

  test('started again for one slot just now, lets go of another one\'s managers made for an account gone from it', async() => {
    await startedAgainForAlice();

    storage.values.account3 = record(BOB);
    const bobs = await managersMadeFor(BOB, 3);
    storage.values.account3 = record(CAROL);
    expect(await isSlotServed(3, bobs as any)).toBe(false);
    await wentFromSlot(bobs, 3);
  });

  describe('with a worker slow to answer', () => {
    beforeEach(() => {
      vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']});
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    test('goes on after a while, and lets go of the managers all the same once the worker says they are another account\'s', async() => {
      const servesSlot = deferredPromise<boolean>();
      let letGo = 0;
      const managers = {apiManager: {servesSlot: (go?: boolean) => go ? Promise.resolve(!++letGo) : servesSlot}};

      let served: boolean;
      isSlotServed(SLOT, managers as any, {starting: true}).then((value) => served = value);
      await vi.advanceTimersByTimeAsync(10e3);
      expect(served).toBe(true);
      expect(letGo).toBe(0);

      servesSlot.resolve(false);
      await vi.waitFor(() => expect(letGo).toBe(1));
    });

    test('once told in time the managers are another account\'s, does nothing through them while the worker does not let go of them in time - and has nothing left to go on with once it says they serve the slot after all', async() => {
      const servesAfterAll = deferredPromise<boolean>();
      const managers = {apiManager: {servesSlot: (go?: boolean) => go ? servesAfterAll : Promise.resolve(false)}};

      let served: boolean;
      isSlotServed(SLOT, managers as any, {addAccount: STILL_ADDING, url: new URL(SLOT_URL)}).then((value) => served = value);
      await vi.advanceTimersByTimeAsync(5e3);
      expect(served).toBe(false);

      servesAfterAll.resolve(true);
      await vi.waitFor(() => expect(tab.reloadTurnsTaken.size).toBe(0));
      nothingAfterStart();
    });

    test('starting, waits for the restart of every tab its managers go with a while - then starts again itself, where it was going, once within a minute: then it goes on as before', async() => {
      const going = {apiManager: {servesSlot: async(): Promise<boolean> => undefined}};
      const letGo = {apiManager: {servesSlot: async() => false}};
      const silent = {apiManager: {servesSlot: (go?: boolean) => go ? new Promise<boolean>(noop) : Promise.resolve(false)}};

      for(const managers of [going, letGo, silent]) {
        tab.reloadTurnsTaken.clear();
        tab.reloads.length = 0;
        let served: boolean;
        const starting = () => isSlotServed(SLOT, managers as any, {url: new URL(SLOT_URL), starting: true}).then((value) => served = value);

        starting();
        await vi.advanceTimersByTimeAsync(29e3);
        expect(tab.reloads).toEqual([]);
        await vi.advanceTimersByTimeAsync(2e3);
        expect(tab.reloads).toEqual([SLOT_URL]);
        expect(served).toBeUndefined();

        // * started again itself, and still no restart
        starting();
        await vi.advanceTimersByTimeAsync(31e3);
        expect(tab.reloads).toEqual([SLOT_URL]);
        expect(served).toBe(true);
      }
    });

    test('starting, does not start again itself as the restart is under way, nor over another account it has gone on to show', async() => {
      const letGo = {apiManager: {servesSlot: async() => false}};
      isSlotServed(SLOT, letGo as any, {url: new URL(SLOT_URL), starting: true});
      await vi.advanceTimersByTimeAsync(20e3);
      tab.startingAgain = true;
      await vi.advanceTimersByTimeAsync(20e3);
      expect(tab.reloads).toEqual([]);

      // * told late, after the tab went on - and switched to another account
      tab.reloadTurnsTaken.clear();
      tab.startingAgain = false;
      const answer = deferredPromise<boolean>();
      const late = {apiManager: {servesSlot: (go?: boolean) => go ? Promise.resolve(false) : answer}};
      let served: boolean;
      isSlotServed(SLOT, late as any, {url: new URL(SLOT_URL), starting: true}).then((value) => served = value);
      await vi.advanceTimersByTimeAsync(5e3);
      expect(served).toBe(true);
      answer.resolve(false);
      setCurrentAccount(3);
      await vi.advanceTimersByTimeAsync(40e3);
      expect(tab.reloads).toEqual([]);
    });

    test('starting, goes on once the worker says the managers serve the slot after all, and does not start again itself', async() => {
      const servesAfterAll = deferredPromise<boolean>();
      const found = {apiManager: {servesSlot: (go?: boolean) => go ? servesAfterAll : Promise.resolve(false)}};

      let served: boolean;
      isSlotServed(SLOT, found as any, {url: new URL(SLOT_URL), starting: true}).then((value) => served = value);
      await vi.advanceTimersByTimeAsync(20e3);
      expect(served).toBeUndefined();

      servesAfterAll.resolve(true);
      await vi.waitFor(() => expect(served).toBe(true));
      await vi.advanceTimersByTimeAsync(20e3);
      expect(tab.reloads).toEqual([]);
      nothingAfterStart();
    });
  });
});
