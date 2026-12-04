/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import {IconTsx} from '@components/iconTsx';
import {formatGrams, formatGramsCut} from '@components/wallet/format';
import {wrapGramsWithUnit} from '@components/wallet/transferText';

/**
 * An amount of Grams inside a line of text, as the app's receipts write one
 */
export function WalletTonAmount(props: {
  nanos: string | number,
  /** cut to this many decimals */
  decimals?: number,
  /** the amount as it is written, when not by `decimals` */
  text?: string
}) {
  return (
    <span class="ton-amount">
      <IconTsx icon="gram_filled" class="ton-amount-icon" />{' '}
      {props.text ?? (props.decimals ? formatGramsCut(props.nanos, props.decimals) : formatGrams(props.nanos))}
    </span>
  );
}

/**
 * The same in a line of text that a screen reader reads: the gem and the number (Android) shown, the amount with its
 * unit read out, in the language shown as it changes. An element, for a language string's argument. Light: a
 * profile's Balance pill shows one
 */
export function walletGramsInline(nanos: string | number, options: {text?: string, class?: string} = {}) {
  return (
    <span class={options.class}>
      <span aria-hidden="true"><WalletTonAmount nanos={nanos} text={options.text} /></span>
      <span class="sr-only">{wrapGramsWithUnit(nanos, options.text ?? formatGrams(nanos))}</span>
    </span>
  ) as HTMLElement;
}
