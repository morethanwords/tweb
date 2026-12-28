import Icon from '@components/icon';
import Currencies, {Currency} from '@config/currencies';
import I18n from '@lib/langPack';
import {STARS_CURRENCY, TON_CURRENCY} from '@appManagers/constants';
import {numberThousandSplitterForStars} from '@helpers/number/numberThousandSplitter';
import {formatNanoton, GRAM_CURRENCY_SYMBOL, NANOTON_DECIMALS} from '@helpers/nanoton';
import wrapLeftToRight from '@helpers/dom/wrapLeftToRight';
import {MOUNT_CLASS_TO} from '@config/debug';

function number_format(number: any, decimals: any, dec_point: any, thousands_sep: any): string {
  number = (number + '').replace(/[^0-9+\-Ee.]/g, '');
  var n = !isFinite(+number) ? 0 : +number,
    prec = !isFinite(+decimals) ? 0 : Math.abs(decimals),
    sep = (typeof thousands_sep === 'undefined') ? ',' : thousands_sep,
    dec = (typeof dec_point === 'undefined') ? '.' : dec_point,
    s: any = '',
    toFixedFix = function(n: number, prec: number) {
      var k = Math.pow(10, prec);
      return '' + Math.round(n * k) / k;
    };
  s = (prec ? toFixedFix(n, prec) : '' + Math.round(n)).split('.');
  if(s[0].length > 3) {
    s[0] = s[0].replace(/\B(?=(?:\d{3})+(?!\d))/g, sep);
  }
  if((s[1] || '').length < prec) {
    s[1] = s[1] || '';
    s[1] += new Array(prec - s[1].length + 1).join('0');
  }
  return s.join(dec);
}

export {GRAM_CURRENCY_SYMBOL, formatNanoton, nanotonToJsNumber, parseNanotonFromDecimal} from '@helpers/nanoton';

/** A currency added to the server's list later than to ours is shown by its code */
export function getCurrencyData(currency: string): Currency {
  return Currencies[currency] ?? {
    ...Currencies.USD,
    symbol: currency,
    native: currency,
    space_between: true
  };
}

/** What is paid or asked for: a price in TON is not rounded, as it is elsewhere */
export function paymentsWrapExactPrice<T extends boolean = false>(amount: number | string, currency: string, plain?: T) {
  return paymentsWrapCurrencyAmount(amount, currency, false, false, plain, NANOTON_DECIMALS);
}

export default function paymentsWrapCurrencyAmount<T extends boolean = false>(
  amount: number | string,
  currency: string,
  skipSymbol?: boolean,
  useNative?: boolean,
  plain?: T,
  fractionDigits?: number
): T extends true ? string : HTMLElement | string {
  if(currency === TON_CURRENCY) {
    const str = formatNanoton(amount, fractionDigits);
    if(plain) return `${str} ${GRAM_CURRENCY_SYMBOL}`;
    const out = document.createElement('span');
    out.classList.add('ton-amount');
    out.dir = 'ltr';
    out.append(Icon('gram_filled', 'ton-amount-icon'), ' ', str);
    return out as any;
  }

  amount = +amount;

  if(currency === STARS_CURRENCY) {
    if(plain) {
      return I18n.format('StarsCount', true, [amount]);
    }

    const out = document.createElement('span');
    out.classList.add('xtr');
    out.dir = 'ltr';
    out.append(Icon('star', 'xtr-icon'), ' ', numberThousandSplitterForStars(amount));
    return out as any;
  }

  const isNegative = amount < 0;

  const currencyData = getCurrencyData(currency);

  const amountExp = amount / Math.pow(10, currencyData.exp);

  let decimals = fractionDigits ?? currencyData.exp;
  if(fractionDigits === undefined && currency == 'IRR' && Math.floor(amountExp) == amountExp) {
    decimals = 0;
  }

  let formatted = number_format(amountExp, decimals, currencyData.decimal_sep, currencyData.thousands_sep);
  if(skipSymbol) {
    return formatted;
  }

  let symbol = useNative ? currencyData.native || currencyData.symbol : currencyData.symbol;
  if(isNegative && !currencyData.space_between && currencyData.symbol_left) {
    symbol = '-' + symbol;
    formatted = formatted.replace('-', '');
  }

  let out: string;
  const splitter = currencyData.space_between ? ' ' : '';
  if(currencyData.symbol_left) {
    out = symbol + splitter + formatted;
  } else {
    out = formatted + splitter + symbol;
  }
  return (plain ? out : wrapLeftToRight(out)) as any;
}

MOUNT_CLASS_TO.p = paymentsWrapCurrencyAmount;
