/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import {IconTsx} from '@components/iconTsx';
import {formatGrams, formatGramsCut} from '@components/wallet/format';
import {wrapGramsWithUnit} from '@components/wallet/transferText';

export function WalletTonAmount(props: {
  nanos: string | number,
  decimals?: number,
  text?: string
}) {
  return (
    <span class="ton-amount">
      <IconTsx icon="gram_filled" class="ton-amount-icon" />{' '}
      {props.text ?? (props.decimals ? formatGramsCut(props.nanos, props.decimals) : formatGrams(props.nanos))}
    </span>
  );
}

export function walletGramsInline(nanos: string | number, options: {text?: string, class?: string} = {}) {
  return (
    <span class={options.class}>
      <span aria-hidden="true"><WalletTonAmount nanos={nanos} text={options.text} /></span>
      <span class="sr-only">{wrapGramsWithUnit(nanos, options.text ?? formatGrams(nanos))}</span>
    </span>
  ) as HTMLElement;
}
