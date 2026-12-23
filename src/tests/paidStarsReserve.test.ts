import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {PaymentsStarsStatus} from '@layer';
import makeStarsBalance, {starsStatus} from '@/tests/helpers/starsBalance';
import '@helpers/peerIdPolyfill';
import RepayRequestHandler from '@appManagers/utils/repayRequestHandler';
import {SEND_PAID_WITH_STARS_DELAY} from '@appManagers/constants';
import type {ConfirmedPaymentResult} from '@components/chat/paidMessagesInterceptor';
import deferredPromise from '@helpers/cancellablePromise';

const fake = vi.hoisted(() => ({
  rootScope: undefined as any
}));

vi.mock('@components/confirmationPopup', () => ({default: vi.fn()}));
vi.mock('@components/wrappers/peerTitle', () => ({default: vi.fn()}));
vi.mock('@components/chat/undoablePaidTooltip', () => ({default: vi.fn(), paidMessagesLangKeys: {}}));

vi.mock('@lib/rootScope', async() => {
  const {default: makeStarsRootScope} = await import('@/tests/helpers/starsRootScope');
  fake.rootScope = makeStarsRootScope({stars: '100', ton: '0'});
  return {default: fake.rootScope};
});

describe('Stars held back for an undoable paid send', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('are let go with the balance once the payment has gone through', async() => {
    const h = makeStarsBalance();
    await h.loadBalance(100);

    h.updates.processPaidMessageUpdate({paidStars: 10, reservationId: 'r1'});

    expect(h.balanceEvents()).toEqual([{balance: 90, fulfilledReservedStars: {r1: 10}, ton: false}]);
  });

  it('stay as they are for a payment that held nothing back', async() => {
    const h = makeStarsBalance();
    await h.loadBalance(100);

    h.updates.processPaidMessageUpdate({paidStars: 10, reservationId: undefined});

    expect(h.balanceEvents()).toEqual([{balance: 90, fulfilledReservedStars: undefined, ton: false}]);
  });

  it('are let go with the next balance when the payment goes through while the balance is being asked for', async() => {
    const h = makeStarsBalance();
    h.payments.getStarsStatus();

    h.updates.processPaidMessageUpdate({paidStars: 10, reservationId: 'r1'});
    expect(h.balanceEvents()).toEqual([]);

    h.answer(starsStatus(100));
    await vi.advanceTimersByTimeAsync(1_000);
    h.answer(starsStatus(90));
    await vi.advanceTimersByTimeAsync(0);

    expect(h.balanceEvents()).toEqual([{balance: 90, fulfilledReservedStars: {r1: 10}, ton: false}]);
  });

  it('are not given back by an older ask answered while a later refresh is on its way', async() => {
    const h = makeStarsBalance();
    const older = h.payments.getStarsStatus(true) as Promise<PaymentsStarsStatus>;

    h.updates.processPaidMessageUpdate({paidStars: 10, reservationId: 'r1'});
    await vi.advanceTimersByTimeAsync(1_000);
    h.answer(starsStatus(90), 1);
    await vi.advanceTimersByTimeAsync(0);

    h.updates.processPaidMessageUpdate({paidStars: 10, reservationId: 'r1'});
    await vi.advanceTimersByTimeAsync(1_000);
    h.answer(starsStatus(100), 0);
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
    const h = makeStarsBalance();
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
      const h = makeStarsBalance();
      const older = h.payments.getStarsStatus(true) as Promise<PaymentsStarsStatus>;

      h.updates.processPaidMessageUpdate({paidStars: 10, reservationId: 'r1'});
      await vi.advanceTimersByTimeAsync(1_000);

      const answerOlder = () => h.answer(starsStatus(100), 0);
      const answerRefresh = () => h.requestCount() > 1 && h.answer(starsStatus(90), 1);
      for(const answer of olderFirst ? [answerOlder, answerRefresh] : [answerRefresh, answerOlder]) {
        answer();
        await vi.advanceTimersByTimeAsync(0);
      }

      expect(h.balanceEvents()).toEqual([{balance: 90, fulfilledReservedStars: {r1: 10}, ton: false}]);
      expect(h.payments.getCachedStarsStatus().balance).toEqual(starsStatus(90).balance);
      expect((await older).balance).toEqual(starsStatus(90).balance);
    });
  }
});

describe('The tab\'s held-back stars', () => {
  it('are let go once when both the stars and the TON balances are shown', async() => {
    const {default: useStars, reserveStars} = await import('@stores/stars');
    const stars = useStars();
    useStars(true);
    await vi.waitFor(() => expect(stars()).toBe(100));

    const first = reserveStars(10);
    reserveStars(10);
    expect(stars()).toBe(80);

    fake.rootScope.dispatchEvent('stars_balance', {balance: 90, fulfilledReservedStars: {[first]: 10}, ton: false});

    expect(stars()).toBe(80);
  });
});

describe('Stars held back in one tab of the account', () => {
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

  async function openTabs() {
    const tabs = [await openTab(), await openTab()];
    expect(tabs[0].rootScope).not.toBe(tabs[1].rootScope);
    const h = makeStarsBalance();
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

    expect(a.stars()).toBe(90);
    expect(b.stars()).toBe(80);
  });

  it('are let go by a send of their own turned away for want of stars, not by another tab\'s', async() => {
    const {tabs: [a, b]} = await openTabs();
    const reservationA = a.store.reserveStars(10);
    b.store.reserveStars(10);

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
    const {default: createPendingUndoableMessage} = await import('@components/chat/pendingUndoableMessage');
    const batch = createPendingUndoableMessage();
    batch.addReservation(a.store.reserveStars(10));
    batch.addReservation(a.store.reserveStars(20));
    a.store.reserveStars(5);
    expect(a.stars()).toBe(65);

    batch.resetGlobalReserved();
    expect(a.stars()).toBe(95);
    batch.dispose();
  });

  async function openPayingTab(
    repay: RepayRequestHandler,
    confirm = (id: number, result: ConfirmedPaymentResult) => Promise.resolve(repay.confirmRepayRequest(id, result))
  ) {
    const tab = await openTab();
    const {default: PaidMessagesInterceptor} = await import('@components/chat/paidMessagesInterceptor');
    const peerId = (2 as UserId).toPeerId(false);
    tab.rootScope.managers.appStateManager = {getState: async() => ({dontShowPaidMessageWarningFor: [peerId]})};
    const sendQueuedPaidMessages = vi.fn();
    const interceptor = new PaidMessagesInterceptor({peerId, starsAmount: 100} as any, {
      appMessagesManager: {
        confirmRepayRequest: confirm,
        sendQueuedPaidMessages,
        cancelQueuedPaidMessages: vi.fn()
      }
    } as any);
    return {...tab, interceptor, sendQueuedPaidMessages};
  }

  function makeRepay() {
    const repay = new RepayRequestHandler({rootScope: {dispatchEvent: vi.fn()} as any, apiUpdatesManager: {releaseReservedStars: vi.fn()} as any});
    const repayCallback = vi.fn();
    const register = (messageCount: number) => repay.tryRegisterRequest({
      error: {code: 403, type: 'ALLOW_PAYMENT_REQUIRED_100', invokeApiArgs: ['messages.sendMessage', {}]} as any,
      messageCount,
      repayCallback,
      paidStars: 100 * messageCount,
      reservationId: undefined
    });
    return {repay, repayCallback, register};
  }

  it('for a send another tab paid again first are let go, its batch ended as it stands', async() => {
    const {repay, repayCallback, register} = makeRepay();
    const request = register(1);
    const a = await openPayingTab(repay);
    const b = await openPayingTab(repay);
    vi.useFakeTimers();

    try {
      const paidA = await a.interceptor.prepareStarsForPayment(1);
      const paidB = await b.interceptor.prepareStarsForPayment(1);
      expect([a.stars(), b.stars()]).toEqual([0, 0]);

      await a.interceptor.confirmRepayRequests([request], paidA as ConfirmedPaymentResult);
      await b.interceptor.confirmRepayRequests([request], paidB as ConfirmedPaymentResult);

      expect(repayCallback).toHaveBeenCalledTimes(1);
      expect(repayCallback).toHaveBeenCalledWith({confirmedPaymentResult: paidA});
      expect(a.stars()).toBe(0);
      expect(b.stars()).toBe(100);

      await vi.advanceTimersByTimeAsync(SEND_PAID_WITH_STARS_DELAY);
      expect(a.sendQueuedPaidMessages).toHaveBeenCalledTimes(1);
      expect(b.sendQueuedPaidMessages).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('for the part of a batch another tab paid again first are let go, the rest still held back', async() => {
    const {repay, register} = makeRepay();
    const first = register(1);
    const second = register(1);
    const a = await openPayingTab(repay);
    const b = await openPayingTab(repay);
    a.rootScope.dispatchEvent('stars_balance', {balance: 300, ton: false});
    b.rootScope.dispatchEvent('stars_balance', {balance: 300, ton: false});
    vi.useFakeTimers();

    try {
      await a.interceptor.confirmRepayRequests([first], await a.interceptor.prepareStarsForPayment(1) as ConfirmedPaymentResult);
      const paidB = await b.interceptor.prepareStarsForPayment(2);
      expect(b.stars()).toBe(100);

      await b.interceptor.confirmRepayRequests([first, second], paidB as ConfirmedPaymentResult);
      expect(b.stars()).toBe(200);

      await vi.advanceTimersByTimeAsync(SEND_PAID_WITH_STARS_DELAY);
      expect(b.sendQueuedPaidMessages).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('for a send another tab paid again first are let go, a later batch left as it is', async() => {
    const {repay, register} = makeRepay();
    const request = register(1);
    const a = await openPayingTab(repay);
    const late = deferredPromise<boolean>();
    const b = await openPayingTab(repay, (id, result) => late.then(() => repay.confirmRepayRequest(id, result)));
    b.rootScope.dispatchEvent('stars_balance', {balance: 300, ton: false});
    vi.useFakeTimers();

    try {
      await a.interceptor.confirmRepayRequests([request], await a.interceptor.prepareStarsForPayment(1) as ConfirmedPaymentResult);
      const confirming = b.interceptor.confirmRepayRequests([request], await b.interceptor.prepareStarsForPayment(1) as ConfirmedPaymentResult);

      (b.interceptor as any).pendingUndoableMessage.abort();
      expect(b.stars()).toBe(300);
      await b.interceptor.prepareStarsForPayment(1);
      expect(b.stars()).toBe(200);

      late.resolve(true);
      await confirming;

      expect(b.stars()).toBe(200);
      await vi.advanceTimersByTimeAsync(SEND_PAID_WITH_STARS_DELAY);
      expect(b.sendQueuedPaidMessages).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('of an album are let go part by part, as its parts go through', async() => {
    const {tabs: [a], h} = await openTabs();
    const reservation = a.store.reserveStars(30);

    h.updates.processPaidMessageUpdate({paidStars: 20, reservationId: reservation});
    expect(a.stars()).toBe(80 - 10);

    h.updates.processPaidMessageUpdate({paidStars: 10, reservationId: reservation});
    expect(a.stars()).toBe(70);
  });
});
