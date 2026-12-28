import {StarsAmount} from '@layer';
import {SUGGESTED_POST_DEFAULT_COMMISSION} from '@appManagers/constants';
import roundToHundredths from '@helpers/number/roundToHundredths';
import {useHotReloadGuard} from '@lib/solidjs/hotReloadGuard';
import wrapStarsAmount from '@components/wrappers/starsAmount';

export function useFormattedCommission() {
  const {useAppConfig} = useHotReloadGuard();
  const appConfig = useAppConfig();

  const permille = (price: StarsAmount) => (price._ === 'starsTonAmount' ?
    appConfig.ton_suggested_post_commission_permille :
    appConfig.stars_suggested_post_commission_permille) ?? SUGGESTED_POST_DEFAULT_COMMISSION;

  const formattedCommission = (price: StarsAmount) => `${permille(price) / 10}%`;
  const wrapPriceAfterCommission = (price: StarsAmount) => {
    const amount = +price.amount * permille(price) / 1000;
    return wrapStarsAmount({...price, amount: price._ === 'starsTonAmount' ? Math.round(amount) : roundToHundredths(amount)});
  };

  return {formattedCommission, wrapPriceAfterCommission};
}
