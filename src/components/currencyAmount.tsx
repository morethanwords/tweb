/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import {JSX} from 'solid-js';
import classNames from '@helpers/string/classNames';
import {i18n} from '@lib/langPack';

export default function CurrencyAmount(props: {
  amount: JSX.Element,
  icon?: JSX.Element,
  color?: 'green' | 'danger' | 'secondary',
  reverse?: boolean,
  inline?: boolean,
  status?: JSX.Element
}) {
  return (
    <div class={classNames('currency-amount', props.color, props.reverse && 'reverse', props.inline && 'inline')}>
      {/* * a signed number reads left to right whatever the layout */}
      <span dir="ltr">{props.amount}</span>
      {props.icon}
      {props.status && <span class="currency-amount-status">{props.status}</span>}
    </div>
  );
}

export function CurrencyBalance(props: {
  icon: JSX.Element,
  label: string,
  children: JSX.Element
}) {
  return (
    <div class="currency-balance">
      <div class="currency-balance-title">{i18n('StarsBalance')}</div>
      <div class="currency-balance-subtitle" aria-hidden="true">{props.icon}{props.children}</div>
      <span class="sr-only">{props.label}</span>
    </div>
  );
}
