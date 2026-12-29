import '@helpers/peerIdPolyfill';
import deferredPromise from '@helpers/cancellablePromise';
import noop from '@helpers/noop';
import pause from '@helpers/schedulers/pause';
import {AppProfileManager} from '@appManagers/appProfileManager';
import {SEND_PAID_WITH_STARS_DELAY} from '@appManagers/constants';
import RepayRequestHandler from '@appManagers/utils/repayRequestHandler';
import {ChatType} from '@components/chat/chatType';
import type {ConfirmedPaymentResult} from '@components/chat/paidMessagesInterceptor';
import type {PopupStarsOptions} from '@components/popups/stars';
import type {InputMedia, Message, PaymentsStarsStatus, User} from '@layer';
import apiError from '@/tests/helpers/apiError';
import {makeUserSavingManager} from '@/tests/helpers/contactsManager';
import dispatchedEvents from '@/tests/helpers/dispatchedEvents';
import {makeMessagesManager, peerId as sendPeerId} from '@/tests/helpers/messageSending';
import makeStarsBalance, {starsStatus} from '@/tests/helpers/starsBalance';
import {joinDeepPath} from '@helpers/object/setDeepProperty';

const fake = vi.hoisted(() => ({
  rootScope: undefined as any
}));

vi.mock('@components/chat/undoablePaidTooltip', () => ({default: vi.fn(), paidMessagesLangKeys: {}}));
const confirmationPopup = vi.hoisted(() => vi.fn());
vi.mock('@components/confirmationPopup', () => ({default: confirmationPopup}));
vi.mock('@components/wrappers/peerTitle', () => ({default: vi.fn(async() => 'Anna')}));
vi.mock('@lib/langPack', async(importOriginal) => ({...await importOriginal<object>(), i18n: vi.fn()}));

vi.mock('@lib/rootScope', async() => {
  const {default: makeStarsRootScope} = await import('@/tests/helpers/starsRootScope');
  fake.rootScope = makeStarsRootScope({stars: '100', ton: '0'});
  return {default: fake.rootScope};
});

describe('A refused paid message', () => {
  const STARS = 10;
  const RESERVATION = 'reservation';

  function harness() {
    const balance = makeStarsBalance();
    const dispatchEvent = vi.fn();
    const handler = new RepayRequestHandler({rootScope: {dispatchEvent} as any, apiUpdatesManager: balance.updates});
    const refuse = (error: ApiError, reservationId: string | null = RESERVATION, canResend?: boolean) => handler.tryRegisterRequest({
      error,
      messageCount: 1,
      repayCallback: vi.fn(),
      paidStars: STARS,
      reservationId: reservationId ?? undefined,
      canResend
    });

    return {...balance, refuse, repayAsks: () => dispatchedEvents(dispatchEvent, 'insufficent_stars_for_message')};
  }

  let h: ReturnType<typeof harness>;
  beforeEach(async() => {
    h = harness();
    await h.loadBalance(100);
  });

  it('gives back the stars held back for it, with nothing taken off the balance', () => {
    h.refuse(apiError('CHAT_WRITE_FORBIDDEN', 403));

    expect(h.balanceEvents()).toEqual([{balance: 100, fulfilledReservedStars: {[RESERVATION]: STARS}, ton: false}]);
  });

  it('that asks for more stars leaves them to the tab, which asks to pay again', () => {
    const invokeApiArgs: Parameters<typeof RepayRequestHandler.attachInvokeArgsToError>[1] = ['messages.sendMessage', {} as any];
    const repay = h.refuse(RepayRequestHandler.attachInvokeArgsToError(apiError('ALLOW_PAYMENT_REQUIRED_20', 403), invokeApiArgs));

    expect(repay).toEqual({id: 1, messageCount: 1});
    expect(h.repayAsks()).toEqual([{messageCount: 1, requestId: 1, invokeApiArgs, reservedStars: STARS, reservationId: RESERVATION}]);
    expect(h.balanceEvents()).toEqual([]);
  });

  it('refused for another reason can be sent again, with nobody asked to pay', () => {
    expect(h.refuse(apiError('CHAT_WRITE_FORBIDDEN', 403))).toEqual({id: 1, messageCount: 1});

    expect(h.repayAsks()).toEqual([]);
  });

  it('that cannot be sent again is only asked to be paid for', () => {
    expect(h.refuse(apiError('CHAT_WRITE_FORBIDDEN', 403), RESERVATION, false)).toBeUndefined();
    const error = RepayRequestHandler.attachInvokeArgsToError(apiError('ALLOW_PAYMENT_REQUIRED_20', 403), ['messages.sendMedia', {} as any]);
    expect(h.refuse(error, RESERVATION, false)).toEqual({id: 1, messageCount: 1});
  });

  it('that may have gone is not offered to be sent again', () => {
    expect(h.refuse(apiError('RANDOM_ID_DUPLICATE'))).toBeUndefined();
    expect(h.refuse(new TypeError('of the answer') as any)).toBeUndefined();
    expect(h.refuse(apiError('NETWORK_RESULT_UNREADABLE'))).toBeUndefined();
  });

  it('held nothing back when it could not be undone', () => {
    h.refuse(apiError('MESSAGE_TOO_LONG'), null);

    expect(h.balanceEvents()).toEqual([]);
  });
});

describe.each([
  ['for its price', () => apiError('ALLOW_PAYMENT_REQUIRED_20', 403)],
  ['for another reason', () => apiError('CHAT_WRITE_FORBIDDEN', 403)]
])('a message that costs, refused %s', (_reason, makeError) => {
  const SENT_AT = 1000;
  const typed = {_: 'draftMessage', message: 'next', date: SENT_AT - 1, pFlags: {}};

  function setup(getDraft: () => unknown) {
    const {manager, invokeApiAfter} = makeMessagesManager();
    const syncDraft = vi.fn();
    Object.assign(manager as any, {
      appDraftsManager: {getDraft, syncDraft},
      timeManager: {getServerTime: () => SENT_AT},
      repayRequestHandler: new RepayRequestHandler({
        rootScope: {dispatchEvent: vi.fn()} as any,
        apiUpdatesManager: {releaseReservedStars: vi.fn()} as any
      })
    });
    vi.spyOn(manager, 'cancelPendingMessage').mockReturnValue(true);
    vi.spyOn(manager as any, 'stripStaleEphemeralReply').mockImplementation(noop);
    vi.spyOn(manager as any, 'getCommonThingsForSending').mockResolvedValue({
      config: {message_length_max: 4},
      appConfig: {emojies_send_dice: ['🎲']}
    });
    Object.assign((manager as any).appPeersManager, {isBotforum: () => false, canManageDirectMessages: () => false});
    vi.mocked(manager.checkSendOptions).mockRestore();
    return {manager, invokeApiAfter, syncDraft};
  }

  async function payAgain(send: (manager: ReturnType<typeof makeMessagesManager>['manager']) => Promise<unknown>, draft: unknown) {
    const {manager, invokeApiAfter, syncDraft} = setup(() => draft);
    const composerClears: boolean[] = [];
    vi.mocked(manager.beforeMessageSending).mockImplementation((message, options) => {
      composerClears.push(!!options?.clearDraft);
      message.send!().catch(noop);
      return undefined;
    });
    invokeApiAfter.mockImplementationOnce(async(method, params) => {
      const error = makeError();
      throw RepayRequestHandler.canHandleError(error) ? RepayRequestHandler.attachInvokeArgsToError(error, [method, params]) : error;
    });

    await send(manager).catch(noop);
    expect(manager.repayRequestHandler.confirmRepayRequest(1, {starsAmount: 20, canUndo: false})).toBe(1);
    await vi.waitFor(() => expect(invokeApiAfter).toHaveBeenCalledTimes(2));

    return {
      composerClears,
      sendClears: invokeApiAfter.mock.calls.map(([, params]) => !!params.clear_draft),
      draftsCleared: syncDraft.mock.calls.map(([{localDraft}]) => localDraft._)
    };
  }

  const sends: [string, Parameters<typeof payAgain>[0]][] = [
    ['text', (manager) => manager.sendText({peerId: sendPeerId, text: 'ab', clearDraft: true, forceOrdinary: true})],
    ['media', (manager) => manager.sendOther({
      peerId: sendPeerId,
      inputMedia: {_: 'inputMediaGeoPoint', geo_point: {_: 'inputGeoPoint', lat: 1, long: 2}},
      clearDraft: true,
      forceOrdinary: true
    })]
  ];

  test.each(sends)('%s: refused and paid again, leaves the composer and the draft typed since alone', async(_name, send) => {
    expect(await payAgain(send, typed)).toEqual({composerClears: [true, false], sendClears: [true, false], draftsCleared: []});
  });

  test.each(sends)('%s: sent once its Undo is over, leaves the draft typed meanwhile alone', async(_name, send) => {
    let draft: unknown = undefined;
    const {manager, invokeApiAfter} = setup(() => draft);
    const held: Message.message[] = [];
    vi.mocked(manager.beforeMessageSending).mockImplementation((message) => {
      held.push(message as Message.message);
      return undefined;
    });
    void send(manager).catch(noop);
    await vi.waitFor(() => expect(held).toHaveLength(1));
    draft = {...typed, date: SENT_AT};
    held[0].send!().catch(noop);
    expect(!!invokeApiAfter.mock.calls[0][1].clear_draft).toBe(false);
  });

  test.each(sends)('%s: refused and paid again, still clears its own draft on the server when no other was typed', async(_name, send) => {
    expect(await payAgain(send, undefined)).toEqual({composerClears: [true, false], sendClears: [true, false], draftsCleared: ['draftMessageEmpty']});
  });
});

test('a place refused can be sent again', async() => {
  const inputMedia: InputMedia = {_: 'inputMediaGeoPoint', geo_point: {_: 'inputGeoPoint', lat: 1, long: 2}};
  const {manager, invokeApiAfter} = makeMessagesManager();
  const tryRegisterRequest = vi.fn();
  Object.assign(manager as any, {repayRequestHandler: {tryRegisterRequest}});
  vi.spyOn(manager as any, 'stripStaleEphemeralReply').mockImplementation(noop);
  vi.mocked(manager.beforeMessageSending).mockImplementation((message) => {
    message.send!().catch(noop);
    return undefined;
  });
  invokeApiAfter.mockRejectedValue(apiError('INTERNAL', 500));

  manager.sendOther({peerId: sendPeerId, inputMedia, forceOrdinary: true}).catch(noop);
  await vi.waitFor(() => expect(tryRegisterRequest).toHaveBeenCalledOnce());
  expect(tryRegisterRequest.mock.lastCall![0].canResend).toBe(true);
});

describe('a user whose messages start to cost', () => {
  const USER_ID = 10 as UserId;

  function setup(hasFull: boolean) {
    const getProfile = vi.fn().mockResolvedValue({});
    const {manager} = makeUserSavingManager();
    Object.assign(manager as any, {
      appStoriesManager: {saveApiPeerStories: noop},
      appProfileManager: Object.assign(Object.create(AppProfileManager.prototype), {
        usersFull: hasFull ? {[USER_ID]: {_: 'userFull', id: USER_ID, pFlags: {}}} : {},
        getProfile
      })
    });

    const user = (stars?: number): User.user => ({_: 'user', id: USER_ID, access_hash: '1', first_name: 'Anna', send_paid_messages_stars: stars, pFlags: {}});
    manager.saveApiUser(user());
    return {manager, user, getProfile};
  }

  it('has their full profile asked for again', () => {
    const {manager, user, getProfile} = setup(true);
    manager.saveApiUser(user(10));
    expect(getProfile).toHaveBeenCalledWith(USER_ID, true);
  });

  it('is not asked about again while the price stays', () => {
    const {manager, user, getProfile} = setup(true);
    manager.saveApiUser(user());
    expect(getProfile).not.toHaveBeenCalled();
  });

  it('is not asked about when no full profile of them is here', () => {
    const {manager, user, getProfile} = setup(false);
    manager.saveApiUser(user(10));
    expect(getProfile).not.toHaveBeenCalled();
  });
});

describe('a user who pays for writing to me', () => {
  const USER_ID = 10 as UserId;

  async function toggle(options: {requirePayment?: boolean} = {}) {
    const {manager, invokeApi} = makeUserSavingManager();
    invokeApi.mockResolvedValue(true);
    const dispatchEvent = vi.fn();
    const userFull = {
      _: 'userFull',
      id: USER_ID,
      pFlags: {},
      settings: {_: 'peerSettings', pFlags: {add_contact: true}, charge_paid_message_stars: 50}
    };
    Object.assign(manager as any, {
      appStoriesManager: {saveApiPeerStories: noop},
      appProfileManager: Object.assign(Object.create(AppProfileManager.prototype), {
        usersFull: {[USER_ID]: userFull},
        rootScope: {dispatchEvent}
      })
    });
    manager.saveApiUser({_: 'user', id: USER_ID, access_hash: '1', first_name: 'Anna', pFlags: {}});
    await manager.toggleNoPaidMessagesException({userId: USER_ID, ...options});
    return {settings: userFull.settings, dispatchEvent};
  }

  it('is not shown as paying once the fee is removed, the rest of the bar kept', async() => {
    const {settings, dispatchEvent} = await toggle();
    expect(settings.charge_paid_message_stars).toBeUndefined();
    expect(settings.pFlags).toEqual({add_contact: true});
    expect(dispatchedEvents(dispatchEvent, 'user_full_update')).toEqual([USER_ID]);
  });

  it('stays shown as paying when the fee is charged again', async() => {
    const {settings} = await toggle({requirePayment: true});
    expect(settings.charge_paid_message_stars).toBe(50);
  });
});

describe('a paid text confirmed by a short sent message', () => {
  test('takes its stars off the balance', async() => {
    const {manager, invokeApiAfter} = makeMessagesManager();
    invokeApiAfter.mockResolvedValue({
      _: 'updateShortSentMessage',
      pFlags: {},
      id: 5,
      pts: 10,
      pts_count: 1,
      date: 1
    });
    const {processPaidMessageUpdate, processLocalUpdate} = (manager as any).apiUpdatesManager;

    await manager.sendText({
      peerId: sendPeerId,
      text: 'aa',
      forceOrdinary: true,
      confirmedPaymentResult: {starsAmount: 7, reservationId: 'r1'} as any
    });
    await pause(0);

    expect(processLocalUpdate).toHaveBeenCalled();
    expect(processPaidMessageUpdate).toHaveBeenCalledWith({paidStars: 7, reservationId: 'r1'});
  });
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
    expect(h.payments.getCachedStarsStatus()!.balance).toEqual(starsStatus(80).balance);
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
      expect(h.payments.getCachedStarsStatus()!.balance).toEqual(starsStatus(90).balance);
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

    fake.rootScope.dispatchEvent('stars_balance', {balance: 10.3, ton: false});
    expect(stars()).toBe(0.3);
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
    confirm = (id: number, result: ConfirmedPaymentResult) => Promise.resolve(repay.confirmRepayRequest(id, result)),
    type = ChatType.Chat
  ) {
    const tab = await openTab();
    const {registerHotReloadGuard} = await import('@lib/solidjs/hotReloadGuardProvider');
    const showStarsPopup = vi.fn(({onCancel}: PopupStarsOptions) => onCancel!());
    registerHotReloadGuard({showStarsPopup} as any);
    const {PENDING_PAID_MESSAGES} = await import('@components/chat/pendingUndoableMessage');
    const {default: PaidMessagesInterceptor} = await import('@components/chat/paidMessagesInterceptor');
    const peerId = (2 as UserId).toPeerId(false);
    tab.rootScope.managers.appStateManager = {getState: async() => ({trustedPaidMessagePrices: {[peerId]: 100}})};
    const sendQueuedPaidMessages = vi.fn();
    const interceptor = new PaidMessagesInterceptor({peerId, type, starsAmount: 100} as any, {
      appMessagesManager: {
        confirmRepayRequest: confirm,
        sendQueuedPaidMessages,
        cancelQueuedPaidMessages: vi.fn()
      }
    } as any);
    return {...tab, interceptor, sendQueuedPaidMessages, showStarsPopup, pending: PENDING_PAID_MESSAGES};
  }

  it.each([
    ['after the question about the price', 100, 1],
    ['at once for a price trusted', 1000, 0]
  ])('that are missing are offered %s, and the send goes on once they are bought', async(_, trustedPrice, questions) => {
    const starsAmount = 1000;
    const {interceptor, rootScope, showStarsPopup} = await openPayingTab(makeRepay().repay);
    rootScope.dispatchEvent('stars_balance', {balance: 40, ton: false});
    const chat = (interceptor as any).chat as {peerId: PeerId, starsAmount: number};
    chat.starsAmount = starsAmount;
    rootScope.managers.appStateManager = {getState: async() => ({trustedPaidMessagePrices: {[chat.peerId]: trustedPrice}})} as any;
    confirmationPopup.mockReset().mockResolvedValue(false);
    showStarsPopup.mockImplementation(({onTopup}) => {
      expect(confirmationPopup).toHaveBeenCalledTimes(questions);
      onTopup!(starsAmount);
    });

    expect(await interceptor.prepareStarsForPayment(1)).toMatchObject({starsAmount});
    expect(showStarsPopup).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({itemPrice: starsAmount}));
    expect(confirmationPopup).toHaveBeenCalledTimes(questions);
    (interceptor as any).pendingUndoableMessage.abort();
  });

  it('that are missing are not offered when the price is turned down', async() => {
    const {interceptor, rootScope, showStarsPopup} = await openPayingTab(makeRepay().repay);
    rootScope.dispatchEvent('stars_balance', {balance: 40, ton: false});
    (interceptor as any).chat.starsAmount = 1000;
    confirmationPopup.mockReset().mockRejectedValue(undefined);

    expect(typeof await interceptor.prepareStarsForPayment(1)).toBe('symbol');
    expect(showStarsPopup).not.toHaveBeenCalled();
  });

  it.each([
    ['go with the message when more were bought on another device', 500, 0],
    ['are offered when the server has no more of them', 100, 1]
  ])('fewer than its price, as far as the tab knows, %s', async(_, server, offers) => {
    const {interceptor, rootScope, showStarsPopup} = await openPayingTab(makeRepay().repay);
    confirmationPopup.mockReset().mockResolvedValue(false);
    rootScope.managers.appPaymentsManager.getStarsStatus = async() => starsStatus(server);
    vi.useFakeTimers();

    try {
      const paid = await interceptor.prepareStarsForPayment(3);
      expect(showStarsPopup).toHaveBeenCalledTimes(offers);
      if(offers) expect(typeof paid).toBe('symbol');
      else expect(paid).toMatchObject({starsAmount: 100});
      (interceptor as any).pendingUndoableMessage.abort();
    } finally {
      vi.useRealTimers();
    }
  });

  it('a reply to a story, whose Undo nobody would see, goes at once', async() => {
    const {interceptor, pending} = await openPayingTab(makeRepay().repay, undefined, ChatType.Stories);

    expect(await interceptor.prepareStarsForPayment(1)).toMatchObject({starsAmount: 100, canUndo: false});
    expect(pending.size).toBe(0);
    interceptor.dispose();
  });

  it('a price raised over the one trusted is asked about again', async() => {
    const {interceptor, rootScope} = await openPayingTab(makeRepay().repay);
    rootScope.dispatchEvent('stars_balance', {balance: 5000, ton: false});
    const chat = (interceptor as any).chat as {starsAmount: number};
    confirmationPopup.mockReset().mockRejectedValue(undefined);

    chat.starsAmount = 50;
    expect(await interceptor.prepareStarsForPayment(1)).toMatchObject({starsAmount: 50});
    expect(confirmationPopup).not.toHaveBeenCalled();

    chat.starsAmount = 1000;
    expect(typeof await interceptor.prepareStarsForPayment(1)).toBe('symbol');
    expect(confirmationPopup).toHaveBeenCalledOnce();

    const setByKey = vi.fn();
    rootScope.managers.appStateManager.setByKey = setByKey;
    (await import('@stores/appState')).setAppStateSilent('trustedPaidMessagePrices', {});
    confirmationPopup.mockResolvedValue(true);
    expect(await interceptor.prepareStarsForPayment(1)).toMatchObject({starsAmount: 1000});
    expect(setByKey).toHaveBeenCalledWith(joinDeepPath('trustedPaidMessagePrices', (interceptor as any).chat.peerId), 1000);
  });

  function makeRepay() {
    const repay = new RepayRequestHandler({rootScope: {dispatchEvent: vi.fn()} as any, apiUpdatesManager: {releaseReservedStars: vi.fn()} as any});
    const repayCallback = vi.fn();
    const register = (messageCount: number) => {
      const request = repay.tryRegisterRequest({
        error: {code: 403, type: 'ALLOW_PAYMENT_REQUIRED_100', invokeApiArgs: ['messages.sendMessage', {}]} as any,
        messageCount,
        repayCallback,
        paidStars: 100 * messageCount,
        reservationId: undefined
      });
      if(!request) throw new Error('expected repay request');
      return request;
    };
    return {repay, repayCallback, register};
  }

  it('for those of messages refused together that were deleted since are let go, and not told of as sent', async() => {
    const {repay, register} = makeRepay();
    const {interceptor, stars, rootScope} = await openPayingTab(repay, async() => 2);
    rootScope.dispatchEvent('stars_balance', {balance: 300, ton: false});

    const paid = await interceptor.prepareStarsForPayment(3) as ConfirmedPaymentResult;
    expect(stars()).toBe(0);
    await interceptor.confirmRepayRequests([register(3)], paid);

    const undoable = (interceptor as any).pendingUndoableMessage;
    expect(stars()).toBe(100);
    expect(undoable.messageCount()).toBe(2);
    undoable.abort();
  });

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
      expect(repayCallback).toHaveBeenCalledWith(expect.objectContaining({confirmedPaymentResult: paidA}));
      expect(a.stars()).toBe(0);
      expect(b.stars()).toBe(100);

      await vi.advanceTimersByTimeAsync(SEND_PAID_WITH_STARS_DELAY);
      expect(a.sendQueuedPaidMessages).toHaveBeenCalledTimes(1);
      expect(b.sendQueuedPaidMessages).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    ['the same chat', 2],
    ['another chat', 3]
  ])('for a message said to be sent are not let go when the next one, in %s, is beyond the balance', async(_, nextUserId) => {
    const {interceptor, sendQueuedPaidMessages, rootScope} = await openPayingTab(makeRepay().repay);
    const chat = (interceptor as any).chat as {peerId: PeerId};
    const first = chat.peerId;
    rootScope.dispatchEvent('stars_balance', {balance: 150, ton: false});
    vi.useFakeTimers();

    try {
      await interceptor.prepareStarsForPayment(1);
      chat.peerId = (nextUserId as UserId).toPeerId(false);
      expect(typeof await interceptor.prepareStarsForPayment(1)).toBe('symbol');

      await vi.advanceTimersByTimeAsync(SEND_PAID_WITH_STARS_DELAY);
      expect(sendQueuedPaidMessages.mock.calls).toEqual([[first]]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('are asked about once more when the price rose over the one agreed to for a recording', async() => {
    const {interceptor, rootScope} = await openPayingTab(makeRepay().repay);
    rootScope.dispatchEvent('stars_balance', {balance: 5000, ton: false});
    const chat = (interceptor as any).chat as {starsAmount: number};
    chat.starsAmount = 200;
    confirmationPopup.mockReset().mockResolvedValue(false);
    const agreed = await interceptor.confirmPayment(1);
    expect(confirmationPopup).toHaveBeenCalledTimes(1);

    chat.starsAmount = 150;
    expect(await interceptor.prepareStarsForPayment(1, agreed)).toMatchObject({starsAmount: 150});
    expect(confirmationPopup).toHaveBeenCalledTimes(1);

    chat.starsAmount = 250;
    confirmationPopup.mockRejectedValue(undefined);
    expect(typeof await interceptor.prepareStarsForPayment(1, agreed)).toBe('symbol');
    expect(confirmationPopup).toHaveBeenCalledTimes(2);
  });

  it('for a message the tab sends as it is left are sent once, and never when it was undone', async() => {
    const {interceptor, sendQueuedPaidMessages, rootScope, pending} = await openPayingTab(makeRepay().repay);
    rootScope.dispatchEvent('stars_balance', {balance: 300, ton: false});
    vi.useFakeTimers();

    try {
      await interceptor.prepareStarsForPayment(1);
      await interceptor.prepareStarsForPayment(1);
      expect(pending.size).toBe(1);
      pending.forEach((batch) => batch.sendNow());
      await vi.advanceTimersByTimeAsync(SEND_PAID_WITH_STARS_DELAY);
      expect(sendQueuedPaidMessages).toHaveBeenCalledTimes(1);
      expect(pending.size).toBe(0);

      await interceptor.prepareStarsForPayment(1);
      (interceptor as any).pendingUndoableMessage.abort();
      expect(pending.size).toBe(0);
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

  it('a batch still waiting for its undo is sent when the tab goes on to pay in another chat', async() => {
    const {interceptor, sendQueuedPaidMessages, rootScope} = await openPayingTab(makeRepay().repay);
    rootScope.dispatchEvent('stars_balance', {balance: 300, ton: false});
    const chat = (interceptor as any).chat as {peerId: PeerId};
    const first = chat.peerId;
    const second = (3 as UserId).toPeerId(false);
    rootScope.managers.appStateManager = {getState: async() => ({trustedPaidMessagePrices: {[first]: 100, [second]: 100}})} as any;
    vi.useFakeTimers();

    try {
      await interceptor.prepareStarsForPayment(1);
      chat.peerId = second;
      await interceptor.prepareStarsForPayment(1);
      expect(sendQueuedPaidMessages.mock.calls).toEqual([[first]]);

      await vi.advanceTimersByTimeAsync(SEND_PAID_WITH_STARS_DELAY);
      expect(sendQueuedPaidMessages.mock.calls).toEqual([[first], [second]]);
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
