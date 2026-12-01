import {Accessor, createMemo, createSignal} from 'solid-js';
import type {PrepaidGiveaway, PremiumGiftCodeOption} from '@layer';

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
 * The option a prepaid Premium giveaway is launched with: the one of the months it was paid for, as tdesktop does
 * (create_giveaway_box: prepaid->months) - not the duration form's default pick, which a prepaid one never shows
 */
export function findPrepaidPremiumOption(prepaidGiveaway: PrepaidGiveaway | undefined, options: PremiumGiftCodeOption[]) {
  if(prepaidGiveaway?._ !== 'prepaidGiveaway') {
    return;
  }

  return options.find((option) => option.months === prepaidGiveaway.months);
}
