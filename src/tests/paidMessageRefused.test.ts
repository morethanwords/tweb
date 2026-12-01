import {beforeEach, describe, expect, it, vi} from 'vitest';
import '@helpers/peerIdPolyfill';
import RepayRequestHandler from '@appManagers/utils/repayRequestHandler';
import dispatchedEvents from '@/tests/helpers/dispatchedEvents';
import makeStarsBalance from '@/tests/helpers/starsBalance';
import apiError from '@/tests/helpers/apiError';

/**
 * A paid message that can still be undone holds its stars back in the tab, and only the payment going through lets
 * them go (`fulfilledReservedStars`). Every way of sending hands a refusal to `tryRegisterRequest`: one that asks for
 * more stars goes back to the tab to be paid again, and the tab lets go of what it held back itself
 * (`insufficent_stars_for_message`). Any other refusal - the chat closed to the user meanwhile, the message too long,
 * a flood - spent nothing: the stars held back are the user's again. Before, they stayed held back till a reload.
 */

const STARS = 10;
// * what the tab that confirmed the payment held the stars back under (ConfirmedPaymentResult)
const RESERVATION = 'reservation';

function harness() {
  const balance = makeStarsBalance();
  const dispatchEvent = vi.fn();
  const handler = new RepayRequestHandler({rootScope: {dispatchEvent} as any, apiUpdatesManager: balance.updates});
  const refuse = (error: ApiError, reservationId = RESERVATION) => handler.tryRegisterRequest({
    error,
    messageCount: 1,
    repayCallback: vi.fn(),
    paidStars: STARS,
    reservationId
  });

  return {...balance, refuse, repayAsks: () => dispatchedEvents(dispatchEvent, 'insufficent_stars_for_message')};
}

describe('A refused paid message', () => {
  let h: ReturnType<typeof harness>;
  beforeEach(async() => {
    h = harness();
    await h.loadBalance(100);
  });

  it('gives back the stars held back for it, with nothing taken off the balance', () => {
    expect(h.refuse(apiError('CHAT_WRITE_FORBIDDEN', 403))).toBeUndefined();

    expect(h.balanceEvents()).toEqual([{balance: 100, fulfilledReservedStars: {[RESERVATION]: STARS}, ton: false}]);
  });

  it('that asks for more stars leaves them to the tab, which asks to pay again', () => {
    const invokeApiArgs: Parameters<typeof RepayRequestHandler.attachInvokeArgsToError>[1] = ['messages.sendMessage', {} as any];
    const repay = h.refuse(RepayRequestHandler.attachInvokeArgsToError(apiError('ALLOW_PAYMENT_REQUIRED_20', 403), invokeApiArgs));

    expect(repay).toEqual({id: 1, messageCount: 1});
    expect(h.repayAsks()).toEqual([{messageCount: 1, requestId: 1, invokeApiArgs, reservedStars: STARS, reservationId: RESERVATION}]);
    expect(h.balanceEvents()).toEqual([]);
  });

  it('held nothing back when it could not be undone', () => {
    h.refuse(apiError('MESSAGE_TOO_LONG'), null);

    expect(h.balanceEvents()).toEqual([]);
  });
});
