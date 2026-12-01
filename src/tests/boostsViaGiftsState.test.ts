import {createRoot} from 'solid-js';
import {describe, expect, test, vi} from 'vitest';
import createBoostsViaGiftsState, {getStarsGiveawayPrize} from '@components/popups/boostsViaGiftsState';
import type {PrepaidGiveaway, StarsGiveawayOption} from '@layer';

describe('boosts via gifts type state', () => {
  test('switches from specific Premium recipients to Stars and back', () => {
    createRoot((dispose) => {
      const state = createBoostsViaGiftsState('premium');

      state.selectSpecific();
      expect(state.type()).toBe('specific');
      expect(state.specific()).toBe(true);
      expect(state.stars()).toBe(false);

      state.selectStars();
      expect(state.type()).toBe('stars');
      expect(state.specific()).toBe(false);
      expect(state.stars()).toBe(true);

      state.selectPremium();
      expect(state.type()).toBe('premium');
      expect(state.specific()).toBe(false);
      expect(state.stars()).toBe(false);

      dispose();
    });
  });

  test('selects the purpose factory from the current type', () => {
    createRoot((dispose) => {
      const state = createBoostsViaGiftsState('premium');
      const createGiveaway = vi.fn(() => 'giveaway');
      const createSpecific = vi.fn(() => 'specific');
      const factories = {
        giveaway: createGiveaway,
        specific: createSpecific
      };

      state.selectSpecific();
      expect(state.getPurposeFactory(factories)()).toBe('specific');

      state.selectStars();
      expect(state.getPurposeFactory(factories)()).toBe('giveaway');

      state.selectPremium();
      expect(state.getPurposeFactory(factories)()).toBe('giveaway');
      expect(createSpecific).toHaveBeenCalledTimes(1);
      expect(createGiveaway).toHaveBeenCalledTimes(2);

      dispose();
    });
  });
});

// * A prepaid Stars giveaway was launched with the first option of the catalogue - its stars and its first count of
// * winners - and not with what had been paid for
describe('a Stars giveaway\'s prize', () => {
  const option: StarsGiveawayOption = {
    _: 'starsGiveawayOption',
    pFlags: {},
    stars: 500,
    yearly_boosts: 5,
    currency: 'USD',
    amount: 999,
    winners: [{_: 'starsGiveawayWinnersOption', pFlags: {}, users: 1, per_user_stars: 500}]
  };

  test('of a prepaid giveaway is what was paid for', () => {
    const prepaid: PrepaidGiveaway = {_: 'prepaidStarsGiveaway', id: 1, stars: 10000, quantity: 20, boosts: 50, date: 0};
    expect(getStarsGiveawayPrize(prepaid, option, option.winners[0])).toEqual({
      stars: 10000, users: 20, boosts: 50, currency: '', amount: 0
    });
  });

  test('of a new one is the option and the winners picked', () => {
    expect(getStarsGiveawayPrize(undefined, option, option.winners[0])).toEqual({
      stars: 500, users: 1, boosts: 5, currency: 'USD', amount: 999
    });
  });
});

describe('prepaid Premium giveaway option', () => {
  test('takes the option of the months it was prepaid for', async() => {
    const state = await import('@components/popups/boostsViaGiftsState');
    const options = [12, 6, 3].map((months) => ({months, users: 10})) as any[];
    const prepaid = {_: 'prepaidGiveaway', months: 3, quantity: 10} as any;

    expect(state.findPrepaidPremiumOption?.(prepaid, options)?.months).toBe(3);
    expect(state.findPrepaidPremiumOption?.({_: 'prepaidStarsGiveaway'} as any, options)).toBeUndefined();
    expect(state.findPrepaidPremiumOption?.(undefined, options)).toBeUndefined();
  });
});
