import {StarsAmount} from '@layer';
import {i18n} from '@lib/langPack';
import {formatNanoton, NANOTON_DECIMALS} from '@helpers/nanoton';
import {numberThousandSplitterForStars} from '@helpers/number/numberThousandSplitter';

export default function wrapStarsAmount(price: StarsAmount) {
  return price._ === 'starsTonAmount' ?
    i18n('SuggestedPosts.TONAmount', [formatNanoton(price.amount, NANOTON_DECIMALS)]) :
    i18n('Stars', [numberThousandSplitterForStars(price.amount)]);
}
