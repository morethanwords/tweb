/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import bigInt from 'big-integer';
import type {WalletTransaction} from '@layer';
import type {WalletPendingTransfer} from '@lib/wallet/historyCache';
import {absNanos} from '@components/wallet/format';
import {canonicalTonAddress} from '@lib/wallet/transferMessages';

/** a chain's clock and this device's may differ: a settled transfer may be dated a little before it was sent */
const SETTLED_CLOCK_SKEW = 15;

function isSettledAmount(transaction: WalletTransaction, pending: WalletPendingTransfer) {
  const amount = bigInt(absNanos(transaction.amount)), sent = bigInt(pending.nanograms);
  if(!pending.sendAll) {
    return amount.equals(sent);
  }

  // A whole-balance quote can differ from what arrived because the chain takes the actual fee.
  return amount.subtract(sent).abs().lesserOrEquals(bigInt(absNanos(transaction.fee || 0)));
}

/**
 * The transaction a "Sending" row turned into. Without a receipt it is matched by address and amount (or
 * collectible) and only when exactly one candidate fits; a failed row becomes nothing, never a later transfer.
 */
export function findSettledTransfer(transactions: WalletTransaction[], pending: WalletPendingTransfer, settledId?: string) {
  if(settledId) {
    return transactions.find((transaction) => transaction.id === settledId);
  }

  if(pending.failed) {
    return;
  }

  const address = canonicalTonAddress(pending.address);
  const since = Math.floor(pending.date / 1000) - SETTLED_CLOCK_SKEW;
  let found: WalletTransaction;
  for(const transaction of transactions) {
    if(transaction.date < since) break;
    const peer = transaction.peer;
    if(
      transaction.pFlags.incoming ||
      transaction.pFlags.key_change ||
      !transaction.nft !== !pending.nft ||
      !('address' in peer) ||
      canonicalTonAddress(peer.address) !== address
    ) continue;

    const same = pending.nft ? transaction.nft.address === pending.nft.address : isSettledAmount(transaction, pending);
    if(!same) continue;
    if(found) return;
    found = transaction;
  }

  return found;
}
