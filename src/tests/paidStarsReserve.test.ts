import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import AppPaymentsManager from '@appManagers/appPaymentsManager';
import {ApiUpdatesManager} from '@appManagers/apiUpdatesManager';
import {PaymentsStarsStatus} from '@layer';
import createDeferredCalls from '@/tests/helpers/deferredCalls';
import makeApiManagerMethods from '@/tests/helpers/apiManagerMethods';
import dispatchedEvents from '@/tests/helpers/dispatchedEvents';
import '@helpers/peerIdPolyfill';

/**
 * A paid message or a paid reaction that can still be undone holds its stars back in the tab
 * (`reserveStars`): the balance shown is the balance less what is held back. Once the payment
 * has gone through, the stars are no longer held back but spent — the tab is told so by the
 * `fulfilledReservedStars` of the `stars_balance` event, and nothing else ever lets them go. Lost,
 * they stay held back for the rest of the session: the balance shows too little, and a send the
 * user has the stars for is turned away to the top-up screen.
 *
 * Every tab of the account hears every payment: each lets go only of what it held back itself, by
 * the reservation the payment names.
 */

const fake = vi.hoisted(() => ({
  rootScope: undefined as any
}));

vi.mock('@lib/rootScope', async() => {
  const {default: makeStarsRootScope} = await import('@/tests/helpers/starsRootScope');
  fake.rootScope = makeStarsRootScope({stars: '100', ton: '0'});
  return {default: fake.rootScope};
});

function starsStatus(amount: number): PaymentsStarsStatus {
  return {
    _: 'payments.starsStatus',
    balance: {_: 'starsAmount', amount: '' + amount, nanos: 0},
    chats: [],
    users: []
  };
}

function harness() {
  const dispatchEvent = vi.fn();
  const {calls, invokeApi} = createDeferredCalls();

  const payments = new AppPaymentsManager();
  Object.assign(payments, {
    rootScope: {myId: (1 as UserId).toPeerId(false), dispatchEvent},
    // * the API manager's own joining of asks: one on its way is joined, unless asked anew
    apiManager: makeApiManagerMethods(invokeApi),
    appPeersManager: {saveApiPeers: vi.fn()}
  });

  const updates = new ApiUpdatesManager() as any;
  Object.assign(updates, {appPaymentsManager: payments});

  const answer = (status: PaymentsStarsStatus, index = calls.length - 1) => calls[index].deferred.resolve(status);

  return {
    payments,
    updates: updates as ApiUpdatesManager,
    balanceEvents: () => dispatchedEvents(dispatchEvent, 'stars_balance'),
    requestCount: () => calls.length,
    answer,
    async loadBalance(amount: number) {
      const loading = payments.getStarsStatus();
      answer(starsStatus(amount));
      await loading;
    }
  };
}

describe('Stars held back for an undoable paid send', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('are let go with the balance once the payment has gone through', async() => {
    const h = harness();
    await h.loadBalance(100);

    h.updates.processPaidMessageUpdate({paidStars: 10, reservationId: 'r1'});

    expect(h.balanceEvents()).toEqual([{balance: 90, fulfilledReservedStars: {r1: 10}, ton: false}]);
  });

  it('stay as they are for a payment that held nothing back', async() => {
    const h = harness();
    await h.loadBalance(100);

    h.updates.processPaidMessageUpdate({paidStars: 10, reservationId: undefined});

    expect(h.balanceEvents()).toEqual([{balance: 90, fulfilledReservedStars: undefined, ton: false}]);
  });

  it('are let go with the next balance when the payment goes through while the balance is being asked for', async() => {
    const h = harness();
    h.payments.getStarsStatus(); // * on its way: nothing to count the payment from

    h.updates.processPaidMessageUpdate({paidStars: 10, reservationId: 'r1'});
    expect(h.balanceEvents()).toEqual([]);

    h.answer(starsStatus(100)); // * the answer to the first ask
    await vi.advanceTimersByTimeAsync(1_000); // * the refresh goes out after it
    h.answer(starsStatus(90));
    await vi.advanceTimersByTimeAsync(0);

    expect(h.balanceEvents()).toEqual([{balance: 90, fulfilledReservedStars: {r1: 10}, ton: false}]);
  });

  it('are not given back by an older ask answered while a later refresh is on its way', async() => {
    const h = harness();
    const older = h.payments.getStarsStatus(true) as Promise<PaymentsStarsStatus>; // * request 0

    h.updates.processPaidMessageUpdate({paidStars: 10, reservationId: 'r1'});
    await vi.advanceTimersByTimeAsync(1_000); // * request 1
    h.answer(starsStatus(90), 1);
    await vi.advanceTimersByTimeAsync(0);

    h.updates.processPaidMessageUpdate({paidStars: 10, reservationId: 'r1'});
    await vi.advanceTimersByTimeAsync(1_000); // * request 2
    h.answer(starsStatus(100), 0); // * the balance before both payments
    await vi.advanceTimersByTimeAsync(0);
    h.answer(starsStatus(80), 2);
    await vi.advanceTimersByTimeAsync(0);

    expect(h.balanceEvents()).toEqual([
      {balance: 90, fulfilledReservedStars: {r1: 10}, ton: false},
      {balance: 80, fulfilledReservedStars: {r1: 10}, ton: false},
      {balance: 80, fulfilledReservedStars: undefined, ton: false}
    ]);
    expect(h.payments.getCachedStarsStatus().balance).toEqual(starsStatus(80).balance);
    expect((await older).balance).toEqual(starsStatus(80).balance);
  });

  it('are let go once, by the refresh asked for after they went through', async() => {
    const h = harness();
    await h.loadBalance(100);

    h.updates.processPaidMessageUpdate({paidStars: 10, reservationId: 'r1'});
    await vi.advanceTimersByTimeAsync(1_000);
    h.answer(starsStatus(90));
    await vi.advanceTimersByTimeAsync(0);

    expect(h.balanceEvents()).toEqual([
      {balance: 90, fulfilledReservedStars: {r1: 10}, ton: false},
      {balance: 90, fulfilledReservedStars: undefined, ton: false}
    ]);
  });

  for(const olderFirst of [true, false]) {
    it(`are let go with a balance asked for after the payment, not with an older ask's (${olderFirst ? 'older' : 'later'} answer first)`, async() => {
      const h = harness();
      // * asked before the payment, still on its way after the refresh's wait: the tab's own fetch
      const older = h.payments.getStarsStatus(true) as Promise<PaymentsStarsStatus>;

      h.updates.processPaidMessageUpdate({paidStars: 10, reservationId: 'r1'});
      await vi.advanceTimersByTimeAsync(1_000);

      const answerOlder = () => h.answer(starsStatus(100), 0); // * the balance before the payment
      const answerRefresh = () => h.requestCount() > 1 && h.answer(starsStatus(90), 1);
      for(const answer of olderFirst ? [answerOlder, answerRefresh] : [answerRefresh, answerOlder]) {
        answer();
        await vi.advanceTimersByTimeAsync(0);
      }

      expect(h.balanceEvents()).toEqual([{balance: 90, fulfilledReservedStars: {r1: 10}, ton: false}]);
      // * neither the balance kept nor the one the older ask hands its asker goes back to before the payment
      expect(h.payments.getCachedStarsStatus().balance).toEqual(starsStatus(90).balance);
      expect((await older).balance).toEqual(starsStatus(90).balance);
    });
  }
});

describe('The tab\'s held-back stars', () => {
  it('are let go once when both the stars and the TON balances are shown', async() => {
    const {default: useStars, reserveStars} = await import('@stores/stars');
    const stars = useStars();
    useStars(true); // * Settings shows both
    await vi.waitFor(() => expect(stars()).toBe(100));

    const first = reserveStars(10); // * two undoable sends of 10
    reserveStars(10);
    expect(stars()).toBe(80);

    fake.rootScope.dispatchEvent('stars_balance', {balance: 90, fulfilledReservedStars: {[first]: 10}, ton: false});

    expect(stars()).toBe(80); // * 90 less the 10 still held back
  });
});

describe('Stars held back in one tab of the account', () => {
  // * a tab of the account: a stars store of its own, and the root scope it hears
  async function openTab() {
    vi.resetModules();
    const {default: makeStarsRootScope} = await import('@/tests/helpers/starsRootScope');
    const rootScope: any = makeStarsRootScope({stars: '100', ton: '0'});
    vi.doMock('@lib/rootScope', () => ({default: rootScope}));
    const store = await import('@stores/stars');
    const stars = store.default();
    await vi.waitFor(() => expect(stars()).toBe(100));
    return {store, rootScope, stars};
  }

  // * the worker: what it tells the account, every tab of it hears
  async function openTabs() {
    const tabs = [await openTab(), await openTab()];
    expect(tabs[0].rootScope).not.toBe(tabs[1].rootScope);
    const h = harness();
    (h.payments as any).rootScope.dispatchEvent = (name: string, data: any) => {
      tabs.forEach((tab) => tab.rootScope.dispatchEvent(name, data));
    };
    await h.loadBalance(100);
    return {tabs, h};
  }

  it('are let go by the payment that held them back alone, not by another tab\'s', async() => {
    const {tabs: [a, b], h} = await openTabs();
    const reservationA = a.store.reserveStars(10);
    b.store.reserveStars(10);
    expect([a.stars(), b.stars()]).toEqual([90, 90]);

    h.updates.processPaidMessageUpdate({paidStars: 10, reservationId: reservationA});

    expect(a.stars()).toBe(90); // * spent
    expect(b.stars()).toBe(80); // * 90 less the 10 it still holds back
  });

  it('are let go by a send of their own turned away for want of stars, not by another tab\'s', async() => {
    const {tabs: [a, b]} = await openTabs();
    const reservationA = a.store.reserveStars(10);
    b.store.reserveStars(10);

    // * what the worker tells the account of a send it could not pay for (RepayRequestHandler)
    for(const tab of [a, b]) {
      tab.rootScope.dispatchEvent('insufficent_stars_for_message', {
        messageCount: 1,
        requestId: 1,
        invokeApiArgs: ['messages.sendMessage', {} as any],
        reservedStars: 10,
        reservationId: reservationA
      });
    }

    expect(a.stars()).toBe(100);
    expect(b.stars()).toBe(90);
  });

  it('of an undone batch of sends are let go, and those of no other', async() => {
    const a = await openTab();
    // * of this tab: the batch lets go in the store it was loaded with
    const {default: createPendingUndoableMessage} = await import('@components/chat/pendingUndoableMessage');
    const batch = createPendingUndoableMessage();
    batch.addReservation(a.store.reserveStars(10));
    batch.addReservation(a.store.reserveStars(20));
    a.store.reserveStars(5); // * a paid reaction's, say
    expect(a.stars()).toBe(65);

    batch.resetGlobalReserved();
    expect(a.stars()).toBe(95);
    batch.dispose();
  });

  it('of an album are let go part by part, as its parts go through', async() => {
    const {tabs: [a], h} = await openTabs();
    const reservation = a.store.reserveStars(30); // * three messages of 10

    h.updates.processPaidMessageUpdate({paidStars: 20, reservationId: reservation});
    expect(a.stars()).toBe(80 - 10);

    h.updates.processPaidMessageUpdate({paidStars: 10, reservationId: reservation});
    expect(a.stars()).toBe(70);
  });
});
