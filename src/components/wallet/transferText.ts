/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import type {MessageAction} from '@layer';
import I18n, {i18n, LangPackKey} from '@lib/langPack';
import {formatGrams, formatGramsCut, gramsToNumber} from '@components/wallet/format';

type GramTransfer = MessageAction.messageActionGramTransfer;

const DECIMALS = 3;

function gramsWithUnit<T>(write: (key: LangPackKey, args: any[]) => T, nanos: string | number, text: string) {
  return write('Wallet.GramsAmount', [text, write('Wallet.Card.Ticker', [gramsToNumber(nanos)])]);
}

export function formatGramsWithUnit(nanos: string | number, text = formatGrams(nanos)) {
  return gramsWithUnit((key, args) => I18n.format(key, true, args), nanos, text);
}

export function wrapGramsWithUnit(nanos: string | number, text = formatGrams(nanos)) {
  return gramsWithUnit((key, args) => i18n(key, args), nanos, text);
}

/** `1.5 Grams`, unsigned: the unit agrees with the number written — 1.0004 reads "1 Gram", as iOS writes it */
export function formatTransferGrams(nanos: string | number) {
  const amount = formatGramsCut(nanos, DECIMALS);
  const ticker = I18n.format('Wallet.Card.Ticker', true, [+amount.replace(/,/g, '')]);
  return I18n.format('Wallet.GramsAmount', true, [amount, ticker]);
}

export function getTransferPublicComment(transfer: GramTransfer) {
  if(transfer.pFlags.comment_encrypted) return;
  return transfer.comment?.replace(/\s+/g, ' ').trim() || undefined;
}

export function wrapGramTransferCompactText(options: {
  transfer: GramTransfer,
  out: boolean,
  anonymous: boolean,
  notification?: boolean
}) {
  const {transfer, out, anonymous, notification} = options;
  const amount = (notification && !out ? '💎' : '') + formatTransferGrams(transfer.amount);
  const key: LangPackKey = out ? 'Wallet.Action.SentUnknown' : (anonymous ? 'Wallet.Action.ReceivedUnknown' : 'Wallet.Action.ReceivedCompact');
  const text = I18n.format(key, true, [amount]);
  const comment = notification && !out && getTransferPublicComment(transfer);
  return comment ? I18n.format('Wallet.Action.WithComment', true, [text, comment]) : text;
}

export function wrapGramTransferReactionText(reaction: string, transfer: GramTransfer) {
  const amount = formatTransferGrams(transfer.amount);
  const comment = getTransferPublicComment(transfer);
  return comment ?
    I18n.format('PushReactGramTransferComment', true, ['', reaction, amount, comment]) :
    I18n.format('PushReactGramTransfer', true, ['', reaction, amount]);
}
