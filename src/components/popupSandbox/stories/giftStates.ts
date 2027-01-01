import type {MyPremiumGiftOption, MyStarGift} from '@appManagers/appGiftsManager';
import type {InputSavedStarGift, StarGift, StarGiftAttribute} from '@layer';
import rootScope from '@lib/rootScope';
import sendGiftStyles from '@components/popups/sendGift.module.scss';
import {defineScreenshotStories as defineStories} from '../registry';
import type {PopupStoryContext} from '../context';
import type {ManagerHandlers} from '../mockManagers';
import waitForElement, {clickWhenShown, openMenuWhenShown} from '../waitForElement';
import {NOW, premiumGiftOptions} from '../fixtures';

const premiumOptions: MyPremiumGiftOption[] = premiumGiftOptions.map((raw, index) => ({
  type: 'premium',
  months: raw.months as MyPremiumGiftOption['months'],
  discountPercent: index * 10,
  price: raw.amount,
  currency: raw.currency,
  priceStars: raw.months * 250,
  raw
}));

async function openSendGift(ctx: PopupStoryContext, options: Partial<Parameters<typeof import('@components/popups/sendGift').default>[0]> = {}) {
  const {default: showSendGiftPopup} = await import('@components/popups/sendGift');
  await showSendGiftPopup({peerId: ctx.peer('private'), ...options});
}

async function openGiftInfo(gift: MyStarGift, resaleRecipient?: PeerId) {
  const {default: showStarGiftInfoPopup} = await import('@components/popups/starGiftInfo');
  showStarGiftInfoPopup({gift, resaleRecipient});
}

function withRaw<T extends StarGift>(gift: MyStarGift, raw: Partial<T>): MyStarGift {
  return {...gift, raw: {...gift.raw, ...raw} as StarGift};
}

function withOriginal(gift: MyStarGift, original: Partial<StarGiftAttribute.starGiftAttributeOriginalDetails>): MyStarGift {
  return {
    ...gift,
    collectibleAttributes: {...gift.collectibleAttributes!, original: {...gift.collectibleAttributes!.original!, ...original}}
  };
}

const GIFT_MENU = '.popup.active .popup-star-gift-info-menu-toggle';

const resaleOf = (ctx: PopupStoryContext, onlyTon?: boolean): MyStarGift => {
  const gift = ctx.uniqueGift();
  return {
    ...withRaw<StarGift.starGiftUnique>(gift, {owner_id: {_: 'peerUser', user_id: ctx.peer('private').toUserId()}}),
    ownerId: ctx.peer('private'),
    saved: undefined,
    input: undefined,
    resellOnlyTon: onlyTon,
    resellPriceTon: onlyTon ? 3_500_000_000 : undefined
  };
};

const resaleListing = (ctx: PopupStoryContext): ManagerHandlers => {
  const gift = ctx.gift();
  const unique = resaleOf(ctx);
  const {model, backdrop, pattern} = unique.collectibleAttributes!;
  return {
    appGiftsManager: {
      getStarGiftOptions: () => [{...gift, isResale: true, saved: undefined, input: undefined, raw: {...gift.raw, availability_resale: 12}}],
      getResaleOptions: () => ({
        items: [unique],
        next: undefined as string | undefined,
        count: 1,
        attributes: {models: [model], backdrops: [backdrop], patterns: [pattern]},
        attributesHash: 1,
        counters: [
          {_: 'starGiftAttributeCounter', attribute: {_: 'starGiftAttributeIdModel', document_id: model.document.id}, count: 1},
          {_: 'starGiftAttributeCounter', attribute: {_: 'starGiftAttributeIdPattern', document_id: pattern.document.id}, count: 1},
          {_: 'starGiftAttributeCounter', attribute: {_: 'starGiftAttributeIdBackdrop', backdrop_id: backdrop.backdrop_id}, count: 1}
        ]
      })
    }
  };
};

defineStories('Star gifts', [
  {
    id: 'gift/sendPremium',
    title: 'Send a gift — Premium among the gifts',
    managers: {appGiftsManager: {getPremiumGiftOptions: () => premiumOptions}},
    open: (ctx) => openSendGift(ctx)
  },
  {
    id: 'gift/sendPremiumChosen',
    title: 'Send a gift — Premium chosen',
    managers: {appGiftsManager: {getPremiumGiftOptions: () => premiumOptions}},
    open: async(ctx) => {
      await openSendGift(ctx);
      await clickWhenShown(`.popup.active .${sendGiftStyles.premiumOption}`);
    }
  },
  {
    id: 'gift/sendChosen',
    title: 'Send a gift — a limited gift chosen',
    fixtureOnly: true, // live, the gift asked for is the account's own, not one of the catalogue
    open: async(ctx) => {
      await openSendGift(ctx);
      await clickWhenShown(`.popup.active [role="button"][aria-label="${ctx.gift().raw.title}"]`);
    }
  },
  {
    id: 'gift/sendSelf',
    title: 'Send a gift — to yourself',
    open: (ctx) => openSendGift(ctx, {peerId: ctx.peer('self')})
  },
  {
    id: 'gift/sendSelfChosen',
    title: 'Send a gift — to yourself, chosen',
    fixtureOnly: true, // live, the gift asked for is the account's own, not one of the catalogue
    open: async(ctx) => {
      await openSendGift(ctx, {peerId: ctx.peer('self')});
      await clickWhenShown(`.popup.active [role="button"][aria-label="${ctx.gift().raw.title}"]`);
    }
  },
  {
    id: 'gift/resaleList',
    title: 'Resold gifts of one kind',
    fixtureOnly: true, // live, the gift asked for is the account's own, not one of the catalogue on sale
    managers: resaleListing,
    open: (ctx) => openSendGift(ctx, {peerId: ctx.peer('self'), resaleParams: {giftId: ctx.gift().raw.id}})
  },
  {
    id: 'gift/resaleListFiltered',
    title: 'Resold gifts of one kind — filtered by a model, none on sale',
    fixtureOnly: true, // live, the gift asked for is the account's own, not one of the catalogue on sale
    managers: (ctx) => {
      const handlers = resaleListing(ctx);
      const answer = handlers.appGiftsManager.getResaleOptions();
      handlers.appGiftsManager.getResaleOptions = () => ({...answer, items: [] as MyStarGift[], count: 0});
      return handlers;
    },
    open: (ctx) => openSendGift(ctx, {
      peerId: ctx.peer('self'),
      resaleParams: {giftId: ctx.gift().raw.id, filter: ctx.uniqueGift().collectibleAttributes!.model}
    })
  },
  {
    id: 'gift/info-unavailable',
    fixtureOnly: true,
    title: 'Gift info — sold out',
    open: (ctx) => openGiftInfo({
      ...withRaw<StarGift.starGift>(ctx.gift(), {availability_remains: 0, first_sale_date: NOW - 86400 * 30, last_sale_date: NOW - 86400}),
      saved: undefined,
      input: undefined,
      isIncoming: false,
      ownerId: undefined
    })
  },
  {
    id: 'gift/info-hidden',
    title: 'Gift info — hidden from the profile, sender anonymous, upgradable',
    fixtureOnly: true, // flags made up over a real gift: its visibility or upgrade would act on it
    open: (ctx) => {
      const gift = ctx.gift();
      return openGiftInfo({...gift, saved: {...gift.saved!, pFlags: {unsaved: true, name_hidden: true, can_upgrade: true}}});
    }
  },
  {
    id: 'gift/info-prepaidUpgrade',
    title: 'Gift info — the upgrade paid for by the sender',
    fixtureOnly: true, // flags made up over a real gift: its visibility or upgrade would act on it
    open: (ctx) => {
      const gift = ctx.gift();
      return openGiftInfo({...gift, saved: {...gift.saved!, pFlags: {can_upgrade: true}, prepaid_upgrade_hash: 'sandbox'}});
    }
  },
  {
    id: 'gift/info-worn',
    title: 'Gift info — collectible worn, by an author, not on sale, with its menu',
    fixtureOnly: true, // the gift said to be worn need not be the one worn: Stop Wearing would clear the real status
    open: async(ctx) => {
      const gift = ctx.uniqueGift();
      await openGiftInfo({
        ...withRaw<StarGift.starGiftUnique>(gift, {
          released_by: {_: 'peerUser', user_id: ctx.peer('bot').toUserId()},
          resell_amount: undefined,
          pFlags: {theme_available: true}
        }),
        isWearing: true
      });
      await openMenuWhenShown(GIFT_MENU);
    }
  },
  {
    id: 'gift/info-listedMenu',
    title: 'Gift info — collectible on sale, with its menu',
    open: async(ctx) => {
      await openGiftInfo(ctx.uniqueGift());
      await openMenuWhenShown(GIFT_MENU);
    }
  },
  ...[true, false].map((wearing) => ({
    id: wearing ? 'gift/info-wearStarted' : 'gift/info-wearStopped',
    title: wearing ? 'Gift info — collectible just put on' : 'Gift info — collectible just taken off',
    fixtureOnly: true, // the update it sends would reach a real gift's state in the open profile
    open: async(ctx: PopupStoryContext) => {
      // * an address of its own, which no gift of a signed-in account behind the sandbox has: the update is the popup's
      const input: InputSavedStarGift = {_: 'inputSavedStarGiftSlug', slug: 'sandbox-wear-' + ctx.uniqueGift().raw.id};
      const gift = {...ctx.uniqueGift(), input};
      await openGiftInfo({...gift, isWearing: !wearing});
      await waitForElement('.popup.active .popup-star-gift-info-actions');
      rootScope.dispatchEventSingle('star_gift_update', {input, wearing});
    }
  })),
  {
    id: 'gift/info-originalBasic',
    title: 'Gift info — collectible, original details without a sender',
    fixtureOnly: true, // details made up over the gift's own, which a real gift may lack (no date)
    open: (ctx) => openGiftInfo(withOriginal(ctx.uniqueGift(), {sender_id: undefined, message: undefined}))
  },
  {
    id: 'gift/info-originalComment',
    title: 'Gift info — collectible, original details with a comment only',
    fixtureOnly: true, // details made up over the gift's own, which a real gift may lack (no date)
    open: (ctx) => openGiftInfo(withOriginal(ctx.uniqueGift(), {sender_id: undefined}))
  },
  {
    id: 'gift/info-originalSender',
    title: 'Gift info — collectible, original details with a sender only',
    fixtureOnly: true, // details made up over the gift's own, which a real gift may lack (no date)
    open: (ctx) => openGiftInfo(withOriginal(ctx.uniqueGift(), {message: undefined}))
  },
  {
    id: 'gift/info-unlist',
    title: 'Gift info — take a collectible off sale',
    fixtureOnly: true, // live, the account's first collectible need not be on sale: its last action would be Sell
    open: async(ctx) => {
      await openGiftInfo(ctx.uniqueGift());
      const actions = await waitForElement('.popup.active .popup-star-gift-info-actions');
      (actions?.lastElementChild as HTMLElement)?.click();
    }
  },
  {
    id: 'gift/info-resale',
    title: 'Gift info — someone’s collectible on sale',
    fixtureOnly: true, // a listing made up over the account's own gift, whose slug a purchase would use
    open: (ctx) => openGiftInfo(resaleOf(ctx))
  },
  {
    id: 'gift/info-resaleForSomeone',
    title: 'Gift info — someone’s collectible on sale for TON, bought for another',
    fixtureOnly: true, // a listing made up over the account's own gift, whose slug a purchase would use
    open: (ctx) => openGiftInfo(resaleOf(ctx, true), ctx.peer('bot'))
  }
]);

if(import.meta.hot) import.meta.hot.accept();
