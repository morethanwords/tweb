import {StarsAmount} from '@layer';
import {i18n} from '@lib/langPack';
import {formatNanoton} from '@helpers/nanoton';
import {numberThousandSplitterForStars} from '@helpers/number/numberThousandSplitter';

/** A price in Stars or in TON, as a chat words it: a TON amount comes in nanotons. */
export default function wrapStarsAmount(price: StarsAmount) {
  return price._ === 'starsTonAmount' ?
    i18n('SuggestedPosts.TONAmount', [formatNanoton(price.amount, 2)]) :
    i18n('Stars', [numberThousandSplitterForStars(price.amount)]);
}
