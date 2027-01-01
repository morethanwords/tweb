import type {MessageMedia, PaymentsUniqueStarGiftValueInfo, StarGift, StarGiftAttribute, StarsTransaction} from '@layer';
import type {MyStarGift} from '@appManagers/appGiftsManager';
import makeError from '@helpers/makeError';
import noop from '@helpers/noop';
import tsNow from '@helpers/tsNow';
import {hideToast} from '@components/toast';
import {defineScreenshotStories as defineStories, getStory} from '../registry';
import {
  NOW,
  SELF_PEER_ID,
  botUser,
  dialogs,
  passwordState,
  paymentForm,
  selfUser,
  starGiftUpgradePreview,
  starGiftValueInfo,
  starsAmount,
  starsPaymentForm
} from '../fixtures';
import type {PopupStoryContext} from '../context';
import waitForElement, {clickInPopup, clickWhenShown, clickWhenShownTitled, fillStoryInput, openMenuWhenShown, popupOpenedBy, storyGuard, waitForPopupText, waitForText} from '../waitForElement';

const makeResaleManagers = (ctx: PopupStoryContext) => {
  const {managers} = getStory('gift/resaleList')!;
  return typeof(managers) === 'function' ? managers(ctx) : managers!;
};

const CONFIRM_CARD = '.popup-payment-card-confirmation.active';
const PAY = '.popup-footer-button:not(:disabled)';

async function submitPassword(popup: HTMLElement, current: () => boolean, password: string) {
  if(!popup || !current()) return;
  await fillStoryInput('.input-field-input', password, popup, current);
  await clickInPopup(popup, PAY, current);
}

async function confirmCard(password: string, expected: 'PleaseWait' | 'PASSWORD_HASH_INVALID') {
  const current = storyGuard();
  const {default: showPaymentCardConfirmationPopup} = await import('@components/popups/paymentCardConfirmation');
  if(!current()) return;
  const popup = await popupOpenedBy(() => showPaymentCardConfirmationPopup({card: 'Visa *4242', passwordState}), CONFIRM_CARD);
  await submitPassword(popup!, current, password);
  if(popup && current()) await waitForText(popup, expected);
}

async function enterCard(ctx: PopupStoryContext, number: string) {
  const current = storyGuard();
  const popup = await popupOpenedBy(() => getStory('payment/card')!.open(ctx), '.popup-payment-card.active');
  if(popup && current()) await fillStoryInput('input[autocomplete="cc-number"]', number, popup, current, true);
}

async function openSendGiftResale(ctx: PopupStoryContext, filter?: StarGiftAttribute) {
  const {default: showSendGiftPopup} = await import('@components/popups/sendGift');
  showSendGiftPopup({peerId: ctx.peer('self'), resaleParams: {giftId: ctx.gift().raw.id, filter}});
}

async function openPriceTooltip(index: number) {
  const current = storyGuard();
  const selector = '.popup.active .popup-star-gift-info-table-cell button';
  await waitForElement(selector, 100, 50);
  if(!current()) return;
  const buttons = Array.from(document.querySelectorAll<HTMLElement>(selector)).filter((btn) => btn.textContent.trim() === '?');
  buttons[index]?.click();
  const tooltip = await waitForElement('.tooltip', 60, 50);
  return () => tooltip?.remove();
}

async function openSellPrice(ctx: PopupStoryContext, amount: string, ton = false) {
  const {default: showSellStarGiftPopup} = await import('@components/popups/sellStarGift');
  showSellStarGiftPopup({gift: makeSellUnlistedGift(ctx)});
  if(ton) await clickWhenShown('.popup.active input[type="checkbox"]');
  await fillStoryInput('.popup.active input.input-field-input', amount);
}

const makeSellUnlistedGift = (ctx: PopupStoryContext): MyStarGift => {
  const unique = ctx.uniqueGift();
  return {
    ...unique,
    raw: {...unique.raw, resell_amount: undefined} as StarGift.starGiftUnique
  };
};

const makeSellListedGift = (ctx: PopupStoryContext): MyStarGift => {
  const unique = ctx.uniqueGift();
  return {
    ...unique,
    isIncoming: true,
    ownerId: ctx.peer('self'),
    raw: {
      ...unique.raw,
      resell_amount: [{_: 'starsAmount', amount: 500, nanos: 0}]
    } as StarGift.starGiftUnique
  };
};

const anonymousGiftTransaction: StarsTransaction = {
  _: 'starsTransaction',
  pFlags: {gift: true},
  id: 'sandbox-anon-gift',
  amount: {_: 'starsAmount', amount: 50, nanos: 0},
  date: NOW - 3600,
  peer: {_: 'starsTransactionPeerFragment'}
};

const paidVideoMedia: MessageMedia.messageMediaPaidMedia = {
  _: 'messageMediaPaidMedia',
  stars_amount: 100,
  extended_media: [{
    _: 'messageExtendedMediaPreview',
    w: 800,
    h: 600,
    video_duration: 15
  }]
};

defineStories('Star gifts', [
  {
    id: 'gift/resaleSortMenu',
    fixtureOnly: true, // resale listing is synthetic
    title: 'Resold gifts — sort menu open',
    managers: makeResaleManagers,
    open: async(ctx) => {
      await openSendGiftResale(ctx);
      await openMenuWhenShown('.popup.active .btn-menu-toggle');
    }
  },
  {
    id: 'gift/resaleSortDateAndBackdrop',
    fixtureOnly: true, // resale listing is synthetic
    title: 'Resold gifts — sorted by date, filtered by backdrop',
    managers: makeResaleManagers,
    open: async(ctx) => {
      await openSendGiftResale(ctx, ctx.uniqueGift().collectibleAttributes!.backdrop);
      await openMenuWhenShown('.popup.active .btn-menu-toggle');
      await clickWhenShownTitled('.btn-menu.active .btn-menu-item', 'StarGiftResaleSortDate');
      await waitForPopupText('StarGiftResaleSortDateShort');
    }
  },
  {
    id: 'gift/resaleSortNumAndPattern',
    fixtureOnly: true, // resale listing is synthetic
    title: 'Resold gifts — sorted by number, filtered by pattern',
    managers: makeResaleManagers,
    open: async(ctx) => {
      await openSendGiftResale(ctx, ctx.uniqueGift().collectibleAttributes!.pattern);
      await openMenuWhenShown('.popup.active .btn-menu-toggle');
      await clickWhenShownTitled('.btn-menu.active .btn-menu-item', 'StarGiftResaleSortNum');
      await waitForPopupText('StarGiftResaleSortNumShort');
    }
  },
  {
    id: 'gift/valueAverageFragment',
    fixtureOnly: true,
    title: 'Gift value — average price and Fragment listings',
    open: async(ctx) => {
      const {default: showStarGiftValuePopup} = await import('@components/popups/starGiftValue');
      const value: PaymentsUniqueStarGiftValueInfo = {
        ...starGiftValueInfo,
        pFlags: {value_is_average: true},
        fragment_listed_count: 5,
        fragment_listed_url: 'https://fragment.com/gifts'
      };
      showStarGiftValuePopup({gift: ctx.uniqueGift(), value});
    }
  },
  {
    id: 'gift/valueFragmentMinTooltip',
    fixtureOnly: true,
    title: 'Gift value — last sale on Fragment, minimum price tooltip',
    open: async(ctx) => {
      const {default: showStarGiftValuePopup} = await import('@components/popups/starGiftValue');
      const value: PaymentsUniqueStarGiftValueInfo = {
        ...starGiftValueInfo,
        pFlags: {last_sale_on_fragment: true}
      };
      showStarGiftValuePopup({gift: ctx.uniqueGift(), value});
      return openPriceTooltip(0);
    }
  },
  {
    id: 'gift/valueAvgTooltip',
    fixtureOnly: true,
    title: 'Gift value — average price tooltip',
    open: async(ctx) => {
      const {default: showStarGiftValuePopup} = await import('@components/popups/starGiftValue');
      showStarGiftValuePopup({gift: ctx.uniqueGift(), value: starGiftValueInfo});
      return openPriceTooltip(1);
    }
  },
  {
    id: 'gift/sellEmpty',
    fixtureOnly: true, // uses a synthetic unlisted gift
    title: 'List a gift for sale — empty price',
    open: (ctx) => openSellPrice(ctx, '')
  },
  {
    id: 'gift/sellStarsMinError',
    fixtureOnly: true, // uses a synthetic unlisted gift
    title: 'List a gift for sale — Stars below minimum',
    open: (ctx) => openSellPrice(ctx, '1')
  },
  {
    id: 'gift/sellStarsMaxError',
    fixtureOnly: true, // uses a synthetic unlisted gift
    title: 'List a gift for sale — Stars above maximum',
    open: (ctx) => openSellPrice(ctx, '9999999')
  },
  {
    id: 'gift/sellTon',
    fixtureOnly: true, // uses a synthetic unlisted gift
    title: 'List a gift for sale — TON price',
    open: (ctx) => openSellPrice(ctx, '5', true)
  },
  {
    id: 'gift/sellTonMinError',
    fixtureOnly: true, // uses a synthetic unlisted gift
    title: 'List a gift for sale — TON below minimum',
    open: (ctx) => openSellPrice(ctx, '0.0001', true)
  },
  {
    id: 'gift/sellTonMaxError',
    fixtureOnly: true, // uses a synthetic unlisted gift
    title: 'List a gift for sale — TON above maximum',
    open: (ctx) => openSellPrice(ctx, '999999', true)
  },
  {
    id: 'gift/offerTon',
    fixtureOnly: true, // synthetic offer state
    title: 'Offer to buy a gift — in TON',
    open: async(ctx) => {
      const {showCreateStarGiftOfferPopup} = await import('@components/popups/createStarGiftOffer');
      void showCreateStarGiftOfferPopup({gift: ctx.uniqueGift()});
      await clickWhenShownTitled('.popup.active [role="tab"], .popup.active button', 'StarGiftOffer.CreateOfferTON');
    }
  },
  {
    id: 'gift/buyResaleSelfTonOnly',
    fixtureOnly: true, // synthetic TON-only resale gift
    title: 'Buy a resold gift for yourself — TON only',
    open: async(ctx) => {
      const {default: showBuyResaleGiftPopup} = await import('@components/popups/buyResaleGift');
      const unique = ctx.uniqueGift();
      const raw: StarGift.starGiftUnique = {
        ...(unique.raw as StarGift.starGiftUnique),
        pFlags: {...(unique.raw as StarGift.starGiftUnique).pFlags, resale_ton_only: true},
        resell_amount: [{_: 'starsTonAmount', amount: '5000000000'}]
      };
      showBuyResaleGiftPopup({recipientId: ctx.peer('self'), gift: {...unique, raw, resellOnlyTon: true, resellPriceTon: 5000000000}});
    }
  },
  {
    id: 'gift/upgradeFree',
    fixtureOnly: true, // synthetic free-upgrade gift
    title: 'Upgrade a gift — already paid by sender',
    open: async(ctx) => {
      const {default: createStarGiftUpgradePopup} = await import('@components/popups/starGiftUpgrade');
      const gift = ctx.gift();
      await createStarGiftUpgradePopup({gift: {...gift, isUpgradedBySender: true}});
    }
  },
  {
    id: 'gift/upgradePrepaidPayment',
    fixtureOnly: true, // synthetic prepaid-upgrade gift
    title: 'Upgrade a gift — prepay for recipient',
    open: async(ctx) => {
      const {default: createStarGiftUpgradePopup} = await import('@components/popups/starGiftUpgrade');
      const gift = ctx.gift();
      await createStarGiftUpgradePopup({
        gift: {...gift, saved: {...gift.saved!, prepaid_upgrade_hash: 'sandbox-hash'}},
        descriptionForPeerId: ctx.peer('private')
      });
    }
  },
  {
    id: 'gift/upgradePriceDecrease',
    fixtureOnly: true,
    title: 'Upgrade a gift — decreasing upgrade price schedule',
    managers: {
      appGiftsManager: {
        getUpgradePreview: () => ({
          ...starGiftUpgradePreview,
          next_prices: [
            {_: 'starGiftUpgradePrice', date: tsNow(true) - 60, upgrade_stars: 1000},
            {_: 'starGiftUpgradePrice', date: tsNow(true) + 3600, upgrade_stars: 500}
          ]
        })
      }
    },
    open: async(ctx) => {
      const {default: createStarGiftUpgradePopup} = await import('@components/popups/starGiftUpgrade');
      await createStarGiftUpgradePopup({gift: ctx.gift()});
    }
  },
  {
    id: 'gift/chooseEmpty',
    fixtureOnly: true, // empty profile gifts answer
    title: 'Choose gifts for a collection — none found',
    managers: {
      appGiftsManager: {
        getProfileGifts: () => ({next: undefined as string | undefined, gifts: [] as any[], count: 0, collections: [] as any[]})
      }
    },
    open: async(ctx) => {
      const {default: showChooseGiftPopup} = await import('@components/popups/chooseGiftPopup');
      showChooseGiftPopup({peerId: ctx.peer('private'), onFinish: noop});
    }
  },
  {
    id: 'gift/infoSetThemePicker',
    fixtureOnly: true, // uses a synthetic own collectible
    title: 'Gift info — pick a chat to set as theme',
    open: async(ctx) => {
      const {default: showStarGiftInfoPopup} = await import('@components/popups/starGiftInfo');
      const unique = makeSellUnlistedGift(ctx);
      const raw: StarGift.starGiftUnique = {
        ...(unique.raw as StarGift.starGiftUnique),
        pFlags: {...(unique.raw as StarGift.starGiftUnique).pFlags, theme_available: true},
        owner_id: {_: 'peerUser', user_id: ctx.peer('self').toUserId()}
      };
      showStarGiftInfoPopup({gift: {...unique, raw}});
      await openMenuWhenShown('.popup.active .btn-menu-toggle');
      await clickWhenShownTitled('.btn-menu.active .btn-menu-item', 'GiftThemesSetIn');
    }
  },
  {
    id: 'gift/infoResaleListed',
    fixtureOnly: true, // drives the sell flow with a stubbed updateResalePrice
    title: 'Gift info — listed for resale snackbar',
    managers: {
      appGiftsManager: {updateResalePrice: () => true}
    },
    open: async(ctx) => {
      const current = storyGuard();
      const {default: showStarGiftInfoPopup} = await import('@components/popups/starGiftInfo');
      if(!current()) return;
      showStarGiftInfoPopup({gift: makeSellUnlistedGift(ctx)});
      await waitForElement('.popup.popup-star-gift-info.active', 100, 50);
      const sellPopup = await popupOpenedBy(() => clickWhenShownTitled('.popup.active button', 'StarGiftSell'), '.popup.active');
      if(!sellPopup) return;
      await fillStoryInput('input.input-field-input', '500', sellPopup, current);
      await clickInPopup(sellPopup, '.popup-footer-button', current);
      await waitForElement('.popup-star-gift-info-snackbar', 100, 50);
    }
  },
  {
    id: 'gift/infoResaleRemoved',
    fixtureOnly: true, // drives the unlist flow with a stubbed updateResalePrice
    title: 'Gift info — removed from resale snackbar',
    managers: {
      appGiftsManager: {updateResalePrice: () => true}
    },
    open: async(ctx) => {
      const {default: showStarGiftInfoPopup} = await import('@components/popups/starGiftInfo');
      showStarGiftInfoPopup({gift: makeSellListedGift(ctx)});
      await clickWhenShownTitled('.popup.active button', 'StarGiftUnlistButton');
      await clickWhenShownTitled('.popup-confirmation.active button', 'StarGiftUnlistConfirm');
      await waitForElement('.popup-star-gift-info-snackbar', 100, 50);
    }
  }
]);

defineStories('Premium & Stars', [
  {
    id: 'stars/appsExamples',
    fixtureOnly: true, // canned popular bots list
    title: 'Stars — popular mini apps picker',
    managers: (ctx) => ({
      appPaymentsManager: {
        getStarsGiftOptions: () => [{_: 'starsGiftOption', pFlags: {}, stars: 100, currency: 'USD', amount: 200}]
      },
      appAttachMenuBotsManager: {
        getPopularAppBots: () => ({userIds: [ctx.peer('bot').toUserId()], nextOffset: undefined as string | undefined})
      }
    }),
    open: async(ctx) => {
      const {default: showStarsPopup} = await import('@components/popups/stars');
      showStarsPopup({giftPeerId: ctx.peer('private')});
      await clickWhenShownTitled('.popup.active a', 'GiftStarsSubtitleLinkName');
    }
  },
  {
    id: 'stars/anonymousGift',
    fixtureOnly: true,
    title: 'Stars — transaction from unknown peer (anonymous gift)',
    managers: {
      appPaymentsManager: {
        getStarsStatus: () => ({
          _: 'payments.starsStatus',
          balance: starsAmount,
          history: [anonymousGiftTransaction],
          subscriptions: [] as any[],
          chats: [] as any[],
          users: [] as any[]
        }),
        getStarsTransactions: () => ({
          _: 'payments.starsStatus',
          balance: starsAmount,
          history: [anonymousGiftTransaction],
          subscriptions: [] as any[],
          chats: [] as any[],
          users: [] as any[]
        })
      }
    },
    open: async() => {
      const {default: showStarsPopup} = await import('@components/popups/stars');
      showStarsPopup();
    }
  },
  {
    id: 'starsPay/anonymousGiftReceipt',
    fixtureOnly: true, // uses synthetic anonymousGiftTransaction
    title: 'Stars receipt — anonymous gift from unknown peer',
    open: async() => {
      const {default: showStarsPayPopup} = await import('@components/popups/starsPay');
      showStarsPayPopup({transaction: anonymousGiftTransaction});
    }
  },
  {
    id: 'starsPay/unlockChannelVideo',
    fixtureOnly: true,
    title: 'Pay with Stars — unlock a video in a channel',
    open: async(ctx) => {
      const {default: showStarsPayPopup} = await import('@components/popups/starsPay');
      showStarsPayPopup({
        paymentForm: {...starsPaymentForm, bot_id: ctx.peer('channel')},
        paidMedia: paidVideoMedia,
        message: {...ctx.message('channel'), fromId: ctx.peer('channel')},
        inputInvoice: {_: 'inputInvoiceMessage', peer: {_: 'inputPeerChannel', channel_id: (-ctx.peer('channel')).toString(), access_hash: '0'}, msg_id: ctx.mid('channel')}
      });
    }
  },
  {
    id: 'gift/sendPicker',
    fixtureOnly: true,
    title: 'Send a gift — pick a recipient',
    managers: {
      appPeersManager: {
        isRegularUser: (peerId: PeerId) => peerId > 0
      },
      dialogsStorage: {
        getDialogs: () => ({
          dialogs: [{_: 'dialog', peerId: SELF_PEER_ID}, ...dialogs],
          count: dialogs.length + 1,
          isEnd: true
        })
      }
    },
    open: async() => {
      const {default: showSendGiftPicker} = await import('@components/popups/sendGiftPicker');
      showSendGiftPicker();
    }
  }
]);

defineStories('Payments', [
  {
    id: 'payment/cardNo2fa',
    fixtureOnly: true,
    title: 'Card details — 2FA required to save card',
    open: async() => {
      const {default: showPaymentCardPopup} = await import('@components/popups/paymentCard');
      showPaymentCardPopup({
        paymentForm: {...paymentForm, pFlags: {...paymentForm.pFlags, can_save_credentials: undefined}},
        user: selfUser
      });
    }
  },
  {
    id: 'payment/cardInvalid',
    fixtureOnly: true, // enters a test card number
    title: 'Card details — invalid card number',
    open: (ctx) => enterCard(ctx, '4242424242424241')
  },
  {
    id: 'payment/cardIncomplete',
    fixtureOnly: true, // enters a test card number
    title: 'Card details — incomplete card number',
    open: (ctx) => enterCard(ctx, '4242')
  },
  {
    id: 'payment/cardConfirmInvalid',
    fixtureOnly: true,
    title: 'Payment password confirmation — wrong password',
    managers: {
      passwordManager: {
        getInputCheckPassword: () => Promise.reject(makeError('PASSWORD_HASH_INVALID'))
      }
    },
    open: () => confirmCard('wrong', 'PASSWORD_HASH_INVALID')
  },
  {
    id: 'payment/cardConfirmPending',
    fixtureOnly: true, // submits a dummy password
    title: 'Payment password confirmation — checking password',
    managers: {
      passwordManager: {
        getInputCheckPassword: () => new Promise(() => {})
      }
    },
    open: () => confirmCard('secret', 'PleaseWait')
  },
  ...([
    ['payment/failed', 'Payment — failed error toast', 'PAYMENT_FAILED'],
    ['payment/precheckoutFailed', 'Payment — precheckout failed error toast', 'BOT_PRECHECKOUT_FAILED']
  ] as const).map(([id, title, errorType]) => ({
    id,
    fixtureOnly: true,
    title,
    managers: {
      appPaymentsManager: {
        sendPaymentForm: () => Promise.reject(makeError(errorType))
      },
      passwordManager: {
        getState: () => passwordState,
        getInputCheckPassword: () => ({_: 'inputCheckPasswordSRP', srp_id: '1', A: new Uint8Array(1), M1: new Uint8Array(1)}),
        getTmpPassword: () => ({_: 'account.tmpPassword', tmp_password: new Uint8Array([1]), valid_until: tsNow(true) + 60})
      },
      appUsersManager: {
        getUser: () => botUser
      }
    },
    open: async() => {
      const current = storyGuard();
      const {createPaymentPopup} = await import('@components/popups/payment');
      if(!current()) return;
      const checkout = await popupOpenedBy(() => createPaymentPopup({
        paymentForm: {
          ...paymentForm,
          saved_credentials: [{_: 'paymentSavedCredentialsCard', id: 'card-1', title: 'Visa *4242'}],
          invoice: {...paymentForm.invoice, pFlags: {}}
        },
        inputInvoice: {_: 'inputInvoiceMessage', peer: {_: 'inputPeerSelf'}, msg_id: 1}
      }), '.popup-payment.active:not(.is-loading)');
      if(!checkout || !current()) return;
      const confirmation = await popupOpenedBy(() => clickInPopup(checkout, PAY, current), CONFIRM_CARD);
      await submitPassword(confirmation!, current, 'secret');
      await waitForElement('.toast', 60, 50);
      return () => hideToast();
    }
  }))
]);

if(import.meta.hot) import.meta.hot.accept();
