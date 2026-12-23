/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import rootScope from '@lib/rootScope';
import {i18n, LangPackKey} from '@lib/langPack';
import Icon from '@components/icon';
import showFeatureDetailsPopup from '@components/popups/featureDetails';
import {createGramRate, loadWalletGemSticker} from '@components/wallet/howItWorks';
import {WALLET_FIRST_GRAMS_SUGGESTION} from '@lib/wallet/transferMessages';

/**
 * An icon in a sentence that pictures a control ("click 📎"): a screen reader hears the control's name instead
 */
function controlIcon(icon: Icon, name: LangPackKey) {
  const span = document.createElement('span');
  const label = i18n(name);
  label.classList.add('sr-only');
  span.append(Icon(icon, 'inline-icon'), label);
  return span;
}

export async function showWalletFirstGramsPopup(sticker?: Awaited<ReturnType<typeof loadWalletGemSticker>>) {
  sticker ??= await loadWalletGemSticker();
  const rate = createGramRate();

  return new Promise<void>((resolve) => {
    showFeatureDetailsPopup({
      sticker,
      title: i18n('WalletFirstGrams'),
      get subtitle() {
        const value = rate();
        return value ? i18n('Wallet.First.Rate', [value]) : i18n('WalletFirstGramsActions');
      },
      rows: [{
        icon: 'send2',
        title: i18n('WalletSend'),
        subtitle: i18n('Wallet.First.SendText', [controlIcon('attach', 'Chat.Input.Attach'), i18n('WalletAttachMoney')])
      }, {
        icon: 'dollar_circle',
        title: i18n('WalletTrade'),
        subtitle: i18n('WalletFirstGramsTradeInfo')
      }, {
        icon: 'wallet',
        title: i18n('WalletStore'),
        subtitle: i18n('Wallet.First.StoreText', [controlIcon('menu', 'MultiAccount.More'), i18n('WalletAttachMoney')])
      }],
      buttons: [{text: i18n('WalletGotIt')}],
      onClose: () => {
        rootScope.managers.appPromoManager.dismissSuggestion(WALLET_FIRST_GRAMS_SUGGESTION);
        resolve();
      }
    });
  });
}

export async function showWalletFirstGramsIfPending(stillWanted?: () => boolean): Promise<boolean> {
  const pending = await rootScope.managers.appPromoManager.hasPendingSuggestion(WALLET_FIRST_GRAMS_SUGGESTION).catch(() => false);
  if(!pending) {
    return false;
  }

  const sticker = await loadWalletGemSticker();
  if(stillWanted && !stillWanted()) {
    return false;
  }

  await showWalletFirstGramsPopup(sticker);
  return true;
}
