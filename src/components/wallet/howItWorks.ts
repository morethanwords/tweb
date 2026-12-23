/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import {createComponent, createSignal} from 'solid-js';
import {i18n} from '@lib/langPack';
import rootScope from '@lib/rootScope';
import apiManagerProxy from '@lib/apiManagerProxy';
import showFeatureDetailsPopup from '@components/popups/featureDetails';
import type {FeatureRow} from '@components/featureRows';
import type {MediaHeaderStickerProps} from '@components/mediaHeader';
import {formatFiat, NANOS_PER_GRAM} from '@components/wallet/format';
import {readCurrency} from '@components/wallet/store';
import type {AppManagers} from '@lib/managers';

export const WALLET_GASLESS_DAILY_DEFAULT = 5;
const GEM_SIZE = 130;
const GEM_WIDTH = 78;

export function walletAboutRows(gaslessDaily = WALLET_GASLESS_DAILY_DEFAULT): FeatureRow[] {
  return [{
    icon: 'send_filled',
    title: i18n('WalletSendInstantly'),
    subtitle: i18n('WalletSendInstantlyInfo')
  }, {
    icon: 'gram_filled',
    title: i18n('WalletNoFees'),
    subtitle: i18n('Wallet.About.FeesText', [gaslessDaily])
  }, {
    icon: 'lock_filled',
    title: i18n('WalletBlockchainVerified'),
    subtitle: i18n('WalletBlockchainVerifiedInfo')
  }];
}

export async function loadWalletGemSticker(): Promise<Omit<MediaHeaderStickerProps, 'onReady'>> {
  const {default: WalletGem} = await import('@components/wallet/gem');
  return {
    size: GEM_SIZE,
    element: () => createComponent(WalletGem, {size: GEM_SIZE, widthPoints: GEM_WIDTH, visible: () => true, burst: true})
  };
}

export function createGramRate() {
  const [rate, setRate] = createSignal<string>();
  const currency = readCurrency();
  rootScope.managers.appWalletManager.getRates().then((rates) => {
    const fiatPerGram = rates?.rates[currency];
    if(fiatPerGram) {
      setRate(formatFiat(NANOS_PER_GRAM, fiatPerGram, currency));
    }
  }, () => {});

  return rate;
}

export default async function showWalletHowItWorksPopup(managers?: AppManagers) {
  const [appConfig, sticker] = await Promise.all([apiManagerProxy.getAppConfig(), loadWalletGemSticker()]);
  showFeatureDetailsPopup({
    managers,
    sticker,
    title: i18n('WalletHowItWorks'),
    subtitle: i18n('WalletHowItWorksInfo'),
    rows: walletAboutRows(appConfig.wallet_gasless_daily_transfers),
    caption: {subtitle: i18n('WalletTermsOfService')},
    buttons: [{text: i18n('WalletGotIt')}]
  });
}

export async function showWalletGramInfoPopup() {
  const sticker = await loadWalletGemSticker();
  const rate = createGramRate();
  showFeatureDetailsPopup({
    sticker,
    title: i18n('Wallet.Gram.Title'),
    get subtitle() {
      const value = rate();
      return value ? i18n('Wallet.Gram.RateText', [value]) : i18n('Wallet.Gram.Text');
    },
    rows: [{
      icon: 'premium_speed_filled',
      title: i18n('Wallet.Gram.FastTitle'),
      subtitle: i18n('Wallet.Gram.FastText')
    }, {
      icon: 'tag_alt_filled',
      title: i18n('Wallet.Gram.CheapTitle'),
      subtitle: i18n('Wallet.Gram.CheapText')
    }, {
      icon: 'apps',
      title: i18n('Wallet.Gram.UsefulTitle'),
      subtitle: i18n('Wallet.Gram.UsefulText')
    }],
    buttons: [{text: i18n('WalletGotIt')}]
  });
}
