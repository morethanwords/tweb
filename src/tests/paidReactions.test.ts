// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';

vi.mock('@components/chat/undoablePaidTooltip', () => ({default: vi.fn(), paidReactionLangKeys: {}}));

import bigInt from 'big-integer';
import {SEND_PAID_REACTION_ANONYMOUS_PEER_ID} from '@appManagers/constants';
import {oneHourInSeconds as HOUR} from '@lib/constants';
import getPaidReactionSendAsPeerId from '@appManagers/utils/reactions/getPaidReactionSendAsPeerId';
import Chat from '@components/chat/chat';
import {cancelPendingPaidReactions, PENDING_PAID_REACTIONS} from '@components/chat/reactions';
import type {Message, MessageReactions, MessageReactor, PaidReactionPrivacy, ReactionCount} from '@layer';
import rootScope from '@lib/rootScope';
import {registerHotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import useStars, {releaseReservedStars} from '@stores/stars';
import makeChannelPostReactions, {chosenOf as chosen, heart, liked} from '@/tests/helpers/channelPostReactions';
import {makeUpdates} from '@/tests/helpers/messageSending';
import {makeTimeManager, SERVER_NOW} from '@/tests/helpers/deviceClock';
import {chosenCount, count as countOf, paid} from '@/tests/helpers/reactions';
import makeStarsBalance, {starsStatus} from '@/tests/helpers/starsBalance';
import makeStarsRootScope from '@/tests/helpers/starsRootScope';

describe('stars sent to a post', () => {
  function setupLiked() {
    return makeChannelPostReactions(1, liked());
  }

  test('keep the reaction the user chose, at the limit of one', async() => {
    const {manager, message} = setupLiked();

    const reactions = await manager.sendReaction({message, reaction: paid, count: 5, onlyReturn: true});

    expect(chosen(reactions)).toEqual([['👍', 3]]);
    expect(reactions.results.find((reactionCount: ReactionCount) => reactionCount.reaction._ === 'reactionPaid').count).toBe(5);
  });

  test('keep both the user chose, at the limit of two', async() => {
    const {manager, message} = makeChannelPostReactions(2, [...liked(), chosenCount(heart, 1, 1)]);

    const reactions = await manager.sendReaction({message, reaction: paid, count: 1, onlyReturn: true});

    expect(chosen(reactions).sort()).toEqual([['❤', 1], ['👍', 3]]);
  });

  test('a new reaction at the limit still takes the place of the old one', async() => {
    const {manager, message} = setupLiked();

    const reactions = await manager.sendReaction({message, reaction: heart, onlyReturn: true});

    expect(chosen(reactions)).toEqual([['❤', 1]]);
  });
});

describe('Stars sent to a post that the server turns away', () => {
  const STARS = 5;
  const RESERVATION = 'reservation';

  function harness() {
    const balance = makeStarsBalance();
    const {manager, message, showLocalUpdate} = makeChannelPostReactions(1, [countOf(paid, 10)]);
    const processLocalUpdate = vi.fn(showLocalUpdate);
    Object.assign(balance.updates, {processLocalUpdate, processUpdateMessage: vi.fn()});
    Object.assign(balance.apiManager, {getLimit: manager.apiManager.getLimit});
    Object.assign(manager, {apiManager: balance.apiManager, apiUpdatesManager: balance.updates});

    return {
      ...balance,
      manager,
      message,
      paidShown: () => message.reactions?.results.find(({reaction}) => reaction._ === 'reactionPaid')?.count,
      async sendStars() {
        await manager.sendReaction({message, reaction: paid, count: STARS, reservationId: RESERVATION});
        const [send] = balance.callsOf('messages.sendPaidReaction');
        expect(send.params.count).toBe(STARS);
        return send; // * not its promise: an async function would wait for it
      },
      async refusedWith(type: string) {
        await balance.loadBalance(100);
        const send = await this.sendStars();
        send.deferred.reject({type});
        await vi.advanceTimersByTimeAsync(0);
      },
      answerBalance(amount: number) {
        const asked = balance.callsOf('payments.getStarsStatus');
        expect(asked).toHaveLength(1);
        asked[0].deferred.resolve(starsStatus(amount));
      }
    };
  }

  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('are the user\'s again, with nothing taken off the balance', async() => {
    const h = harness();
    await h.refusedWith('MESSAGE_ID_INVALID');

    expect(h.balanceEvents()).toEqual([{balance: 100, fulfilledReservedStars: {[RESERVATION]: STARS}, ton: false}]);
  });

  it('are let go with the balance asked for, when it is not known yet', async() => {
    const h = harness();

    const send = await h.sendStars();
    send.deferred.reject({type: 'BALANCE_TOO_LOW'});
    await vi.advanceTimersByTimeAsync(1_000);
    h.answerBalance(3);
    await vi.advanceTimersByTimeAsync(0);

    expect(h.balanceEvents()).toEqual([{balance: 3, fulfilledReservedStars: {[RESERVATION]: STARS}, ton: false}]);
  });

  it('are the user\'s again when the post was deleted before they were sent', async() => {
    const h = harness();
    await h.loadBalance(100);
    h.manager.appMessagesManager.getMessageByPeer = (): undefined => undefined;
    await h.manager.sendReaction({message: h.message, reaction: paid, count: STARS, reservationId: RESERVATION});

    expect(h.callsOf('messages.sendPaidReaction')).toHaveLength(0);
    expect(h.balanceEvents()).toEqual([{balance: 100, fulfilledReservedStars: {[RESERVATION]: STARS}, ton: false}]);
  });

  it('leave the post with the stars it really has', async() => {
    const h = harness();
    const before = h.message.reactions;
    await h.refusedWith('REACTION_INVALID');

    expect(h.message.reactions).toBe(before);
    expect(h.paidShown()).toBe(10);
    expect(h.callsOf('messages.getMessagesReactions').map(({params}) => params.id)).toEqual([[7]]);
  });

  it('leave a post whose reactions came meanwhile to them and the server\'s answer', async() => {
    const h = harness();
    await h.loadBalance(100);
    const send = await h.sendStars();
    expect(h.paidShown()).toBe(15);
    const meanwhile = {_: 'messageReactions', pFlags: {}, results: [countOf(paid, 12)]} as MessageReactions;
    h.message.reactions = meanwhile;
    send.deferred.reject({type: 'REACTION_INVALID'});
    await vi.advanceTimersByTimeAsync(0);

    expect(h.message.reactions).toBe(meanwhile);
    expect(h.callsOf('messages.getMessagesReactions').map(({params}) => params.id)).toEqual([[7]]);
  });

  it('sent twice, the second while the first is on its way, leave the post with the stars it had when both are turned away', async() => {
    const h = harness();
    const before = h.message.reactions;
    await h.loadBalance(100);
    await h.sendStars();
    await h.manager.sendReaction({message: h.message, reaction: paid, count: STARS, reservationId: 'second'});
    const [first, second] = h.callsOf('messages.sendPaidReaction');
    expect(h.paidShown()).toBe(20);

    first.deferred.reject({type: 'REACTION_INVALID'});
    await vi.advanceTimersByTimeAsync(0);
    expect(h.paidShown()).toBe(20);

    second.deferred.reject({type: 'REACTION_INVALID'});
    await vi.advanceTimersByTimeAsync(0);
    expect(h.message.reactions).toBe(before);
    expect(h.paidShown()).toBe(10);
  });

  it('are spent, and let go as such, when the payment goes through', async() => {
    const h = harness();
    await h.loadBalance(100);

    const send = await h.sendStars();
    expect(h.manager.paidReactionsUnanswered).toBe(1);
    send.deferred.resolve(makeUpdates());
    await vi.advanceTimersByTimeAsync(0);
    expect(h.manager.paidReactionsUnanswered).toBe(0);

    expect(h.balanceEvents()).toEqual([{balance: 95, fulfilledReservedStars: {[RESERVATION]: STARS}, ton: false}]);
    expect(h.callsOf('messages.getMessagesReactions')).toEqual([]);
  });
});

it.each([['ahead', HOUR], ['behind', -HOUR]])('stars are sent by the server\'s clock, this device\'s an hour %s', async(_, deviceOffset) => {
  vi.useFakeTimers();
  onTestFinished(() => void vi.useRealTimers());
  vi.setSystemTime((SERVER_NOW + deviceOffset) * 1000);
  const {manager, message} = makeChannelPostReactions(1, [countOf(paid, 10)]);
  const invokeApi = vi.fn((_method: string, _params: any) => new Promise(() => {}));
  Object.assign(manager, {
    timeManager: makeTimeManager(-deviceOffset),
    apiManager: {getLimit: manager.apiManager.getLimit, invokeApi},
    apiUpdatesManager: {processLocalUpdate: vi.fn()}
  });

  await manager.sendReaction({message, reaction: paid, count: 1});

  const [method, params] = invokeApi.mock.calls[0];
  expect(method).toBe('messages.sendPaidReaction');
  expect(bigInt(params.random_id).shiftRight(32).toJSNumber()).toBe(SERVER_NOW);
});

describe('whom a paid reaction is sent as', () => {
  const ME = (5 as UserId).toPeerId(false);
  const CHANNEL_ID = 900 as ChatId;
  const CHANNEL = CHANNEL_ID.toPeerId(true);

  const reactor = (pFlags: MessageReactor['pFlags'], peer?: MessageReactor['peer_id']): MessageReactor => ({
    _: 'messageReactor',
    pFlags: {my: true, ...pFlags},
    peer_id: peer,
    count: 1
  });
  const remembered: Record<string, PaidReactionPrivacy> = {
    byName: {_: 'paidReactionPrivacyDefault'},
    anonymous: {_: 'paidReactionPrivacyAnonymous'},
    channel: {_: 'paidReactionPrivacyPeer', peer: {_: 'inputPeerChannel', channel_id: CHANNEL_ID, access_hash: '0'}},
    self: {_: 'paidReactionPrivacyPeer', peer: {_: 'inputPeerSelf'}}
  };

  it('follows the user\'s own reaction on the post, whatever the account remembers', () => {
    for(const privacy of Object.values(remembered)) {
      expect(getPaidReactionSendAsPeerId(reactor({anonymous: true}, {_: 'peerUser', user_id: ME.toUserId()}), privacy, ME))
      .toBe(SEND_PAID_REACTION_ANONYMOUS_PEER_ID);
      expect(getPaidReactionSendAsPeerId(reactor({}, {_: 'peerChannel', channel_id: CHANNEL_ID}), privacy, ME)).toBe(CHANNEL);
    }
  });

  it('follows what the account remembers on a post without the user\'s reaction', () => {
    expect(getPaidReactionSendAsPeerId(undefined, remembered.byName, ME)).toBe(ME);
    expect(getPaidReactionSendAsPeerId(undefined, remembered.anonymous, ME)).toBe(SEND_PAID_REACTION_ANONYMOUS_PEER_ID);
    expect(getPaidReactionSendAsPeerId(undefined, remembered.channel, ME)).toBe(CHANNEL);
    expect(getPaidReactionSendAsPeerId(undefined, remembered.self, ME)).toBe(ME);
    expect(getPaidReactionSendAsPeerId(undefined, undefined, ME)).toBe(ME);
  });
});

describe('Chat.sendReaction: a star tap', () => {
  const BALANCE = 10;
  const showStarsPopup = vi.fn();
  registerHotReloadGuard({showStarsPopup} as any);

  const peerId = (-100).toPeerId();
  const message = {_: 'message', peerId, mid: 7, pFlags: {}} as any as Message.message;

  function tap(chat: Chat, count = 1, sendAsPeerId?: PeerId) {
    return chat.sendReaction({message, reaction: paid, count, sendAsPeerId});
  }

  function sent() {
    const {sendReaction} = chat.managers.appReactionsManager as any as {sendReaction: ReturnType<typeof vi.fn>};
    return sendReaction.mock.calls.map(([options]) => options).filter((options) => !options.onlyReturn);
  }

  let chat: Chat;
  beforeEach(async() => {
    vi.useFakeTimers();
    showStarsPopup.mockClear();
    rootScope.managers = makeStarsRootScope({stars: '' + BALANCE, ton: '0'}).managers as any;
    const stars = useStars();
    await vi.waitFor(() => expect(+stars()).toBe(BALANCE));
    chat = Object.assign(Object.create(Chat.prototype), {
      peerId,
      stars,
      getMessageByPeer: () => message,
      managers: {appReactionsManager: {sendReaction: vi.fn(async(options: {onlyReturn?: boolean, reservationId?: string}) => {
        if(!options.onlyReturn) releaseReservedStars(options.reservationId!);
        return {_: 'messageReactions', pFlags: {}, results: [{}]};
      })}}
    }) as Chat;
  });

  afterEach(() => {
    cancelPendingPaidReactions();
    vi.useRealTimers();
  });

  it('is taken while the balance covers it, the taps waiting to be sent counted once', async() => {
    for(let i = 0; i < BALANCE; ++i) {
      await tap(chat);
    }

    expect(showStarsPopup).not.toHaveBeenCalled();
    expect(PENDING_PAID_REACTIONS.values().next().value!.count()).toBe(BALANCE);

    await tap(chat);
    expect(showStarsPopup).toHaveBeenCalledOnce();
  });

  it('beyond the balance offers to buy stars once, however fast it is repeated', async() => {
    await Promise.all([tap(chat, 20), tap(chat, 20), tap(chat, 20)]);
    expect(showStarsPopup).toHaveBeenCalledOnce();
  });

  it('beyond the balance known here is taken when more stars were bought on another device', async() => {
    rootScope.managers = makeStarsRootScope({stars: '50', ton: '0'}).managers as any;
    await tap(chat, 20);

    expect(showStarsPopup).not.toHaveBeenCalled();
    expect(PENDING_PAID_REACTIONS.values().next().value?.count()).toBe(20);

    // * the store lives as long as the tab: the next test starts with its own balance
    rootScope.dispatchEventSingle('stars_balance', {balance: BALANCE, ton: false});
  });

  it('is given up when the account is left while the balance is asked for', async() => {
    const error = {type: 'MIDDLEWARE'};
    rootScope.managers = {appPaymentsManager: {getStarsStatus: async() => {
      rootScope.dispatchEventSingle('stars_balance', {balance: 70, ton: false});
      throw error;
    }}} as any;

    await expect(tap(chat, 20)).rejects.toBe(error);
    expect(PENDING_PAID_REACTIONS.size).toBe(0);
    rootScope.dispatchEventSingle('stars_balance', {balance: BALANCE, ton: false});
  });

  it('the balance does not cover leaves the ones before it to be sent', async() => {
    await tap(chat, BALANCE);
    await tap(chat);
    vi.runOnlyPendingTimers();
    expect(sent()).toEqual([expect.objectContaining({count: BALANCE})]);
  });

  it('added to stars picked to be sent anonymously sends them all anonymously', async() => {
    await tap(chat, 5, SEND_PAID_REACTION_ANONYMOUS_PEER_ID);
    await tap(chat);
    vi.runOnlyPendingTimers();
    expect(sent()).toEqual([expect.objectContaining({count: 6, sendAsPeerId: SEND_PAID_REACTION_ANONYMOUS_PEER_ID})]);
  });
});
