/*
 * Star gifts: the collectible's info card and everything reachable from it.
 *
 * Two fixtures carry the whole group — a plain `starGift` and an upgraded (unique) one with its
 * model/backdrop/pattern attributes. Popup modules are imported inside `open()` — see the note in
 * `confirmations.ts`.
 */

import noop from '@helpers/noop';
import makeError from '@helpers/makeError';
import {defineStories} from '../registry';
import type {PopupStoryContext} from '@components/popupSandbox/context';
import {starGiftUpgradePreview, starGiftValueInfo} from '../fixtures';
import {STARS_CURRENCY} from '@appManagers/constants';
import type {SavedStarGift, StarGift} from '@layer';

/** A free transfer of the collectible to a user, with nothing said of when it can be */
async function openFreeTransfer(ctx: PopupStoryContext) {
  const {default: transferStarGift} = await import('@components/popups/transferStarGift');
  const gift = ctx.uniqueGift();
  const saved: SavedStarGift = {...gift.saved, transfer_stars: undefined, can_transfer_at: undefined};
  void transferStarGift({...gift, saved}, ctx.peer('private'));
}

/** The collectible's info card */
async function openGiftInfo(ctx: PopupStoryContext) {
  const {default: showStarGiftInfoPopup} = await import('@components/popups/starGiftInfo');
  showStarGiftInfoPopup({gift: ctx.uniqueGift()});
}

/** The form of an offer to buy the collectible */
async function openGiftOffer(ctx: PopupStoryContext) {
  const {showCreateStarGiftOfferPopup} = await import('@components/popups/createStarGiftOffer');
  await showCreateStarGiftOfferPopup({gift: ctx.uniqueGift()});
}

defineStories('Star gifts', [
  {
    id: 'gift/send',
    title: 'Send a gift',
    open: async(ctx) => {
      const {default: showSendGiftPopup} = await import('@components/popups/sendGift');
      showSendGiftPopup({peerId: ctx.peer('private')});
    }
  },
  {
    id: 'gift/info',
    title: 'Gift info — collectible',
    open: openGiftInfo
  },
  {
    // * a collectible of one's own opened from its notice, which says nothing of a pin: pinned as the server has it,
    // * where its profile's list has it under another message than the notice's. Live, the gift's own is asked
    id: 'gift/info-pinned',
    title: 'Gift info — collectible pinned, from its notice',
    managers: (ctx) => ({
      appGiftsManager: {getSavedGiftBySlug: () => {
        const {saved} = ctx.uniqueGift();
        const msgId = saved.msg_id + 100;
        return {
          saved: {...saved, msg_id: msgId, pFlags: {...saved.pFlags, pinned_to_top: true}},
          input: {_: 'inputSavedStarGiftUser', msg_id: msgId}
        };
      }}
    }),
    open: openGiftInfo
  },
  ...[false, true].map((catalog) => ({
    id: catalog ? 'gift/info-catalog' : 'gift/info-plain',
    title: catalog ? 'Gift info — unsaved catalogue gift' : 'Gift info — not upgraded',
    open: async(ctx: PopupStoryContext) => {
      const {default: showStarGiftInfoPopup} = await import('@components/popups/starGiftInfo');

      const gift = ctx.gift();
      showStarGiftInfoPopup({
        gift: catalog ? {...gift, saved: undefined, input: undefined, isIncoming: false, ownerId: undefined} : gift
      });
    }
  })),
  {
    id: 'gift/wear',
    title: 'Wear a gift',
    open: async(ctx) => {
      const {default: showStarGiftWearPopup} = await import('@components/popups/starGiftWear');
      showStarGiftWearPopup({gift: ctx.uniqueGift(), peerId: ctx.peer('self')});
    }
  },
  {
    id: 'gift/value',
    fixtureOnly: true,
    title: 'Gift value',
    open: async(ctx) => {
      const {default: showStarGiftValuePopup} = await import('@components/popups/starGiftValue');
      showStarGiftValuePopup({gift: ctx.uniqueGift(), value: starGiftValueInfo});
    }
  },
  {
    id: 'gift/sell',
    title: 'List a gift for sale',
    open: async(ctx) => {
      const {default: showSellStarGiftPopup} = await import('@components/popups/sellStarGift');
      showSellStarGiftPopup({gift: ctx.uniqueGift(), allowUnlist: true});
    }
  },
  {
    id: 'gift/buyResale',
    title: 'Buy a resold gift',
    open: async(ctx) => {
      const {default: showBuyResaleGiftPopup} = await import('@components/popups/buyResaleGift');
      showBuyResaleGiftPopup({recipientId: ctx.peer('private'), gift: ctx.uniqueGift()});
    }
  },
  {
    // the seller raised the price after the buyer saw it: the payment form comes back dearer, and
    // the purchase stops to ask again instead of paying the new price silently
    id: 'gift/buyResalePriceChanged',
    title: 'Buy a resold gift — the price changed',
    fixtureOnly: true,
    managers: {
      appPaymentsManager: {
        getPaymentForm: () => ({
          _: 'payments.paymentFormStarGift',
          form_id: '1',
          invoice: {_: 'invoice', pFlags: {}, currency: STARS_CURRENCY, prices: [{_: 'labeledPrice', label: '', amount: 1200}]}
        })
      }
    },
    open: async(ctx) => {
      const {createPaymentPopup} = await import('@components/popups/payment');
      const gift = ctx.uniqueGift();
      createPaymentPopup({
        inputInvoice: {
          _: 'inputInvoiceStarGiftResale',
          pFlags: {},
          slug: (gift.raw as StarGift.starGiftUnique).slug,
          to_id: {_: 'inputPeerSelf'}
        },
        noShowIfStars: true,
        purpose: 'stargift',
        expectedPrice: {amount: gift.resellPriceStars, currency: STARS_CURRENCY}
      });
    }
  },
  {
    id: 'gift/upgrade',
    title: 'Upgrade a gift',
    open: async(ctx) => {
      const {default: createStarGiftUpgradePopup} = await import('@components/popups/starGiftUpgrade');
      await createStarGiftUpgradePopup({gift: ctx.gift()});
    }
  },
  {
    // the same popup as above, but paid for someone else: every line switches to the `...For` /
    // `...Prepaid` strings, which put the recipient's name where "you" would otherwise be
    id: 'gift/upgradePrepaid',
    title: 'Upgrade a gift — paid for someone else',
    open: async(ctx) => {
      const {default: createStarGiftUpgradePopup} = await import('@components/popups/starGiftUpgrade');
      await createStarGiftUpgradePopup({gift: ctx.gift(), descriptionForPeerId: ctx.peer('private')});
    }
  },
  {
    id: 'gift/upgradePrice',
    fixtureOnly: true,
    title: 'Upgrade price history',
    open: async(ctx) => {
      const {createStarGiftUpgradePricePopup} = await import('@components/popups/starGiftUpgradePrice');
      createStarGiftUpgradePricePopup({preview: starGiftUpgradePreview});
    }
  },
  {
    id: 'gift/transferConfirm',
    title: 'Transfer a gift — confirmation',
    open: async(ctx) => {
      const {transferStarGiftConfirmationPopup} = await import('@components/popups/transferStarGift');
      transferStarGiftConfirmationPopup({
        gift: ctx.uniqueGift(),
        recipient: ctx.peer('private'),
        handleSubmit: noop
      });
    }
  },
  {
    // * a free transfer the server refuses: the error is said and the form stays
    id: 'gift/transferError',
    title: 'Transfer a gift — refused',
    // * a free transfer made by hand: live, the refusal is not there and a real gift would go
    fixtureOnly: true,
    managers: {
      appGiftsManager: {transferStarGift: () => {
        throw makeError('STARGIFT_INVALID' as ErrorType);
      }}
    },
    open: openFreeTransfer
  },
  {
    // * refused as too early by the server's clock, which the gift did not say: when it can be is said
    id: 'gift/transferTooEarly',
    title: 'Transfer a gift — too early',
    fixtureOnly: true,
    managers: {
      appGiftsManager: {transferStarGift: () => {
        throw makeError('STARGIFT_TRANSFER_TOO_EARLY_7200' as ErrorType);
      }}
    },
    open: openFreeTransfer
  },
  {
    id: 'gift/offer',
    title: 'Offer to buy a gift',
    open: openGiftOffer
  },
  {
    // * the server refuses the offer (not for want of Stars): the error is said and the form stays
    id: 'gift/offerError',
    title: 'Offer to buy a gift — refused',
    // * live, the refusal is not there and a real offer would go
    fixtureOnly: true,
    managers: {
      appGiftsManager: {createGiftOffer: () => {
        throw makeError('STARGIFT_OFFER_INVALID' as ErrorType);
      }}
    },
    open: openGiftOffer
  },
  {
    id: 'gift/choose',
    title: 'Choose a gift from a profile',
    open: async(ctx) => {
      const {default: showChooseGiftPopup} = await import('@components/popups/chooseGiftPopup');
      showChooseGiftPopup({peerId: ctx.peer('self'), onFinish: () => {}});
    }
  }
]);

// The sandbox reloads on an edit anyway (watchForEdits). Accepting here keeps an edit of a popup this story imports
// from climbing through the story to the app's root once the sandbox has been opened on the dev server.
if(import.meta.hot) import.meta.hot.accept();
