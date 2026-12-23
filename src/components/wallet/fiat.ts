/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import type {WalletRates} from '@appManagers/appWalletManager';
import rootScope from '@lib/rootScope';
import {useAppConfig} from '@stores/appState';

const CURRENCY_STORAGE_KEY = 'wallet_fiat_currency';
// Keep this TTL in step with the worker's rates cache so a refresh asks for fresh rates.
const RATES_TTL = 5 * 60e3;

export function readWalletCurrency() {
  try {
    return localStorage.getItem(CURRENCY_STORAGE_KEY) || 'USD';
  } catch(err) {
    return 'USD';
  }
}

export function writeWalletCurrency(code: string) {
  try {
    localStorage.setItem(CURRENCY_STORAGE_KEY, code);
  } catch(err) {}
}

export type WalletFiatRate = {currency: string, perGram: number};

export function pickWalletFiatRate(currency: string, usdPerGram: number, rates?: WalletRates['rates']): WalletFiatRate {
  const perGram = currency === 'USD' ? (usdPerGram || rates?.USD) : rates?.[currency];
  return Number.isFinite(perGram) && perGram > 0 ? {currency, perGram} : undefined;
}

let rates: WalletRates;
let loading: Promise<void>;

function loadRates() {
  return loading ??= rootScope.managers.appWalletManager.getRates().then((value) => {
    rates = value;
  }, () => {
    rates = {rates: rates?.rates || {}, date: Date.now()};
  }).finally(() => {
    loading = undefined;
  });
}

export function getWalletFiatRate(currency = readWalletCurrency()) {
  if(currency !== 'USD' && (!rates || Date.now() - rates.date > RATES_TTL)) {
    loadRates();
  }

  return pickWalletFiatRate(currency, useAppConfig()?.ton_usd_rate, rates?.rates);
}

export function loadWalletFiatRate(currency = readWalletCurrency()) {
  const known = getWalletFiatRate(currency);
  return known ? Promise.resolve(known) : (loading || loadRates()).then(() => getWalletFiatRate(currency));
}

export function refreshWalletFiatRate(currency = readWalletCurrency()) {
  const known = getWalletFiatRate(currency);
  return loading ? loading.then(() => getWalletFiatRate(currency)) : known ? Promise.resolve(known) : loadWalletFiatRate(currency);
}
