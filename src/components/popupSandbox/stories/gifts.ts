import noop from '@helpers/noop';
import makeError from '@helpers/makeError';
import {defineStories} from '../registry';
import type {PopupStoryContext} from '@components/popupSandbox/context';
import {starGiftUpgradePreview, starGiftValueInfo, giftPaymentForm} from '../fixtures';
import {STARS_CURRENCY} from '@appManagers/constants';
import type {SavedStarGift, StarGift} from '@layer';

async function openFreeTransfer(ctx: PopupStoryContext) {
  const {default: transferStarGift} = await import('@components/popups/transferStarGift');
  const gift = ctx.uniqueGift();
  const saved: SavedStarGift | undefined = gift.saved && {...gift.saved, transfer_stars: undefined, can_transfer_at: undefined};
  void transferStarGift({...gift, saved}, ctx.peer('private'));
}

async function openGiftInfo(ctx: PopupStoryContext) {
  const {default: showStarGiftInfoPopup} = await import('@components/popups/starGiftInfo');
  showStarGiftInfoPopup({gift: ctx.uniqueGift()});
}

async function openGiftOffer(ctx: PopupStoryContext) {
  const {showCreateStarGiftOfferPopup} = await import('@components/popups/createStarGiftOffer');
  await showCreateStarGiftOfferPopup({gift: ctx.uniqueGift()});
}

async function openUpgrade(ctx: PopupStoryContext) {
  const {default: createStarGiftUpgradePopup} = await import('@components/popups/starGiftUpgrade');
  await createStarGiftUpgradePopup({gift: ctx.gift()});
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
    id: 'gift/info-pinned',
    title: 'Gift info — collectible pinned, from its notice',
    managers: (ctx) => ({
      appGiftsManager: {getSavedGiftBySlug: () => {
        const {saved} = ctx.uniqueGift();
        const msgId = (saved?.msg_id ?? 0) + 100;
        return {
          saved: saved && {...saved, msg_id: msgId, pFlags: {...saved.pFlags, pinned_to_top: true}},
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
    id: 'gift/buyResalePriceChanged',
    title: 'Buy a resold gift — the price changed',
    fixtureOnly: true,
    managers: {appPaymentsManager: {getPaymentForm: () => giftPaymentForm(1200)}},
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
        expectedPrice: {amount: gift.resellPriceStars ?? 0, currency: STARS_CURRENCY}
      });
    }
  },
  {
    id: 'gift/upgrade',
    title: 'Upgrade a gift',
    open: openUpgrade
  },
  {
    id: 'gift/upgradePriceChanged',
    title: 'Upgrade a gift — the price changed',
    fixtureOnly: true,
    managers: {appPaymentsManager: {getPaymentForm: () => giftPaymentForm(1200)}},
    open: openUpgrade
  },
  {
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
    id: 'gift/transferError',
    title: 'Transfer a gift — refused',
    fixtureOnly: true,
    managers: {
      appGiftsManager: {transferStarGift: () => {
        throw makeError('STARGIFT_INVALID' as ErrorType);
      }}
    },
    open: openFreeTransfer
  },
  {
    id: 'gift/transferPriceChanged',
    title: 'Transfer a gift — the price changed',
    fixtureOnly: true,
    managers: {appPaymentsManager: {getPaymentForm: () => giftPaymentForm(50)}},
    open: async(ctx) => {
      const {default: transferStarGift} = await import('@components/popups/transferStarGift');
      const gift = ctx.uniqueGift();
      void transferStarGift({...gift, saved: gift.saved && {...gift.saved, can_transfer_at: undefined}}, ctx.peer('private'));
    }
  },
  {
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
    id: 'gift/offerError',
    title: 'Offer to buy a gift — refused',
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

if(import.meta.hot) import.meta.hot.accept();
