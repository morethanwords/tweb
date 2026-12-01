import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {count as countOf, paid} from '@/tests/helpers/reactions';
import makeChannelPostReactions from '@/tests/helpers/channelPostReactions';
import makeStarsBalance, {starsStatus} from '@/tests/helpers/starsBalance';
import {makeUpdates} from '@/tests/helpers/messageSending';
import type {MessageReactions, Update} from '@layer';

/**
 * Stars sent to a post wait five seconds to be taken back, held back from the balance the tab shows; then they go out
 * (`messages.sendPaidReaction`), and the post shows them at once. Only the payment going through lets them go — as
 * spent. A payment the server turns away (the post deleted meanwhile, the stars spent on another device, paid
 * reactions turned off) spent nothing: the stars held back are the user's again, and the post shows the stars it
 * really has, as in tdesktop (`MessageReactions::finishPaidSending`: `credits->unlock`, the local count dropped).
 * Before, both stayed until a reload: the balance showed too little, and the post stars nobody had paid.
 */

const STARS = 5;
// * what the chat held the stars back under while they could be taken back
const RESERVATION = 'reservation';

function harness() {
  const balance = makeStarsBalance();
  const {manager, message} = makeChannelPostReactions(1, [countOf(paid, 10)]);
  // * a local update of the post's reactions is what it shows, as onUpdateMessageReactions puts it
  const processLocalUpdate = vi.fn((update: Update.updateMessageReactions) => message.reactions = update.reactions);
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
    /** stars sent to the post on a known balance of 100, turned away with `type` */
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

describe('Stars sent to a post that the server turns away', () => {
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
    h.answerBalance(3); // * spent on another device
    await vi.advanceTimersByTimeAsync(0);

    expect(h.balanceEvents()).toEqual([{balance: 3, fulfilledReservedStars: {[RESERVATION]: STARS}, ton: false}]);
  });

  it('leave the post with the stars it really has', async() => {
    const h = harness();
    const before = h.message.reactions;
    await h.refusedWith('REACTION_INVALID');

    // * as it was before them - the server leaves a post with no reactions out of its answer - and as the server has it
    expect(h.message.reactions).toBe(before);
    expect(h.paidShown()).toBe(10);
    expect(h.callsOf('messages.getMessagesReactions').map(({params}) => params.id)).toEqual([[7]]);
  });

  it('leave a post whose reactions came meanwhile to them and the server\'s answer', async() => {
    const h = harness();
    await h.loadBalance(100);
    const send = await h.sendStars();
    expect(h.paidShown()).toBe(15);
    // * someone else's stars came meanwhile, without ours: what the post shows now is the server's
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
    // * the second's still on its way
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
    send.deferred.resolve(makeUpdates());
    await vi.advanceTimersByTimeAsync(0);

    expect(h.balanceEvents()).toEqual([{balance: 95, fulfilledReservedStars: {[RESERVATION]: STARS}, ton: false}]);
    expect(h.callsOf('messages.getMessagesReactions')).toEqual([]);
  });
});
