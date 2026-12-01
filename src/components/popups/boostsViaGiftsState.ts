import {Accessor, createMemo, createSignal} from 'solid-js';
import type {PrepaidGiveaway, PremiumGiftCodeOption, StarsGiveawayOption, StarsGiveawayWinnersOption} from '@layer';

export type BoostsViaGiftsType = 'premium' | 'specific' | 'stars';

export default function createBoostsViaGiftsState(initialType: BoostsViaGiftsType) {
  const [type, setType] = createSignal(initialType);
  const stars = createMemo(() => type() === 'stars');
  const specific = createMemo(() => type() === 'specific');

  const getPurposeFactory = <T>(factories: {
    giveaway: () => T,
    specific: () => T
  }): (() => T) => {
    return specific() ? factories.specific : factories.giveaway;
  };

  return {
    type,
    stars,
    specific,
    selectPremium: () => setType('premium'),
    selectSpecific: () => setType('specific'),
    selectStars: () => setType('stars'),
    getPurposeFactory
  };
}

/**
 * What a Stars giveaway gives away and what it brings. A prepaid one is launched with the stars and the winners it
 * was paid for, as tdesktop does (create_giveaway_box: prepaid->credits, prepaid->quantity) - not with an option of
 * the catalogue, which it never picks
 */
export function getStarsGiveawayPrize(
  prepaidGiveaway: PrepaidGiveaway | undefined,
  option: StarsGiveawayOption,
  winner: StarsGiveawayWinnersOption
) {
  if(prepaidGiveaway?._ === 'prepaidStarsGiveaway') {
    return {
      stars: prepaidGiveaway.stars,
      users: prepaidGiveaway.quantity,
      boosts: prepaidGiveaway.boosts,
      currency: '',
      amount: 0 as number | string
    };
  }

  return {
    stars: option.stars,
    users: winner.users,
    boosts: option.yearly_boosts,
    currency: option.currency,
    amount: option.amount
  };
}

/**
 * The option a prepaid Premium giveaway is launched with: the one of the months it was paid for, as tdesktop does
 * (create_giveaway_box: prepaid->months) - not the duration form's default pick, which a prepaid one never shows
 */
export function findPrepaidPremiumOption(prepaidGiveaway: PrepaidGiveaway | undefined, options: PremiumGiftCodeOption[]) {
  if(prepaidGiveaway?._ !== 'prepaidGiveaway') {
    return;
  }

  return options.find((option) => option.months === prepaidGiveaway.months);
}
