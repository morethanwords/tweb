import makeError from '@helpers/makeError';
import pause from '@helpers/schedulers/pause';
import type {LangPackKey} from '@lib/langPack';
import type {MessageAction, PremiumBoostsStatus, PremiumMyBoosts} from '@layer';
import {defineScreenshotStories as defineStories} from '../registry';
import type {PopupStoryContext, StoryPeerKind} from '../context';
import type {ManagerHandlers} from '../mockManagers';
import waitForElement, {clickInPopup, clickWhenShown, popupOpenedBy} from '../waitForElement';
import {NOW, animatedStickerDocument, boostsStatus, checkedGiftCode, premiumGiftOptions, starsGiveawayOptions, stickerDocument} from '../fixtures';

const giftPremiumAction: MessageAction.messageActionGiftPremium = {
  _: 'messageActionGiftPremium',
  currency: 'EUR',
  amount: 1399,
  days: 90
};

async function openPremium(options: Parameters<typeof import('@components/popups/premium').default>[0]) {
  const {default: showPremiumPopup} = await import('@components/popups/premium');
  showPremiumPopup(options);
}

const BOOST_BUTTON = '.popup-buttons .popup-button:not(.danger)';

const status = (patch: Partial<PremiumBoostsStatus.premiumBoostsStatus>): PremiumBoostsStatus.premiumBoostsStatus => ({
  ...boostsStatus,
  ...patch,
  pFlags: {...boostsStatus.pFlags, ...patch.pFlags}
});

const level0 = status({level: 0, current_level_boosts: 0, boosts: 0, next_level_boosts: 1});

const freeBoostSlot: PremiumMyBoosts.premiumMyBoosts = {
  _: 'premium.myBoosts',
  my_boosts: [{_: 'myBoost', slot: 1, date: NOW - 86400, expires: NOW + 86400 * 29}],
  chats: [],
  users: []
};

/** The boost popup as it opens with `before`, then once a boost is applied: `after`, or the error the server gives. */
function boostStory(kind: StoryPeerKind, before: PremiumBoostsStatus.premiumBoostsStatus, applied?: {
  after?: PremiumBoostsStatus.premiumBoostsStatus,
  error?: string,
  myBoosts?: PremiumMyBoosts.premiumMyBoosts
}) {
  return {
    fixtureOnly: true,
    managers: (ctx: PopupStoryContext): ManagerHandlers => {
      let boosted = false;
      // * a boost given is the slot's, given to this peer
      const givenSlot: PremiumMyBoosts.premiumMyBoosts = {
        ...freeBoostSlot,
        my_boosts: freeBoostSlot.my_boosts.map((boost) => ({...boost, peer: {_: 'peerChannel', channel_id: ctx.peer(kind).toChatId()}}))
      };
      return {
        appBoostsManager: {
          getBoostsStatus: () => (boosted && applied?.after) || before,
          getMyBoosts: () => applied?.myBoosts ?? (((boosted && applied?.after) || before).pFlags?.my_boost ? givenSlot : freeBoostSlot),
          applyBoost: () => {
            if(applied?.error) throw makeError(applied.error as ErrorType);
            boosted = true;
          }
        }
      };
    },
    open: async(ctx: PopupStoryContext) => {
      const {default: showBoostPopup} = await import('@components/popups/boost');
      const popup = await popupOpenedBy(() => showBoostPopup(ctx.peer(kind)), '.popup-boost');
      if(applied) await clickInPopup(popup!, BOOST_BUTTON);
    }
  };
}

const giveawayManagers: ManagerHandlers = {
  appPaymentsManager: {
    getPremiumGiftCodeOptions: () => premiumGiftOptions,
    getStarsGiveawayOptions: () => starsGiveawayOptions
  }
};

async function openGiveaway(ctx: PopupStoryContext, prepaid?: Parameters<typeof import('@components/popups/boostsViaGifts').default>[1]) {
  const {default: showBoostsViaGiftsPopup} = await import('@components/popups/boostsViaGifts');
  await showBoostsViaGiftsPopup(ctx.peer('channel'), prepaid);
}

async function findRow(key: LangPackKey) {
  const {i18n} = await import('@lib/langPack');
  const text = i18n(key).textContent;
  for(let attempt = 0; attempt < 100; ++attempt) {
    const row = [...document.querySelectorAll<HTMLElement>('.popup.active .row')]
    .find((row) => row.querySelector('.row-title')?.textContent.startsWith(text));
    if(row) return row;
    await pause(50);
  }
}

async function toggleRow(key: LangPackKey) {
  (await findRow(key))?.querySelector('input')?.click();
}

async function typePrize() {
  const input = await waitForElement<HTMLInputElement>('.popup.active .popup-boosts-additional-row-input');
  if(!input) return;
  input.value = '3 sandbox mugs';
  input.dispatchEvent(new Event('input', {bubbles: true}));
}

defineStories('Premium & Stars', [
  {
    id: 'premium/allFeatures',
    title: 'Telegram Premium — every feature',
    managers: {
      apiManager: {
        getAppConfig: async() => {
          const [{PREMIUM_FEATURES}, {mockAppConfig}] = await Promise.all([
            import('@components/premium/featuresConfig'),
            import('../mockManagers')
          ]);
          return {...mockAppConfig, premium_promo_order: Object.keys(PREMIUM_FEATURES)};
        }
      },
      appStickersManager: {getPromoPremiumStickers: () => new Array(5).fill(animatedStickerDocument)}
    },
    open: () => openPremium({})
  },
  {
    id: 'premium/notSubscribed',
    title: 'Telegram Premium — not subscribed yet',
    open: () => openPremium({isPremiumActive: false})
  },
  {
    id: 'premium/businessNotSubscribed',
    title: 'Telegram Business — not subscribed yet',
    open: () => openPremium({business: true, isPremiumActive: false})
  },
  {
    id: 'premium/peer',
    title: 'Telegram Premium — from someone’s badge',
    open: (ctx) => openPremium({peerId: ctx.peer('private')})
  },
  {
    id: 'premium/peerEmojiStatus',
    fixtureOnly: true,
    title: 'Telegram Premium — from someone’s emoji status',
    managers: {
      appEmojiManager: {
        getCustomEmojiDocument: () => ({
          ...stickerDocument,
          stickerSetInput: {_: 'inputStickerSetID', id: '9400', access_hash: '1'}
        })
      },
      appStickersManager: {
        getStickerSet: () => ({set: {_: 'stickerSet', pFlags: {}, id: '9400', title: 'Sandbox Statuses'}, documents: [stickerDocument]})
      }
    },
    open: (ctx) => openPremium({peerId: ctx.peer('private'), emojiStatusId: stickerDocument.id})
  },
  {
    id: 'premium/peerEmojiStatusNoPack',
    fixtureOnly: true,
    title: 'Telegram Premium — from an emoji status of no pack',
    managers: {
      appEmojiManager: {getCustomEmojiDocument: () => stickerDocument}
    },
    open: (ctx) => openPremium({peerId: ctx.peer('private'), emojiStatusId: stickerDocument.id})
  },
  {
    id: 'premium/giftReceived',
    title: 'Telegram Premium — a gift received',
    fixtureOnly: true, // a made-up gift: its activation would send its code
    open: (ctx) => openPremium({gift: giftPremiumAction, peerId: ctx.peer('private'), isOut: false})
  },
  {
    id: 'premium/giftSent',
    title: 'Telegram Premium — a gift sent',
    fixtureOnly: true, // a made-up gift: its activation would send its code
    open: (ctx) => openPremium({gift: giftPremiumAction, peerId: ctx.peer('private'), isOut: true})
  },
  {
    id: 'premium/giftCodeUnclaimed',
    fixtureOnly: true,
    title: 'Telegram Premium — a gift code from someone unknown',
    managers: {
      appPaymentsManager: {checkGiftCode: () => ({...checkedGiftCode, from_id: undefined})}
    },
    open: async() => {
      const {default: showGiftLinkPopup} = await import('@components/popups/giftLink');
      await showGiftLinkPopup(checkedGiftCode.slug!);
    }
  }
]);

defineStories('Boosts & invites', [
  {
    id: 'boost/channelLevel0',
    title: 'Boost a channel — no level yet',
    ...boostStory('channel', level0)
  },
  {
    id: 'boost/groupLevel0',
    title: 'Boost a group — no level yet',
    ...boostStory('supergroup', level0)
  },
  {
    id: 'boost/groupLevel2',
    title: 'Boost a group — on a level',
    ...boostStory('supergroup', boostsStatus)
  },
  {
    id: 'boost/channelBoosted',
    title: 'Boost a channel — boosted already',
    ...boostStory('channel', status({pFlags: {my_boost: true}}))
  },
  {
    id: 'boost/groupBoosted',
    title: 'Boost a group — boosted already',
    ...boostStory('supergroup', status({pFlags: {my_boost: true}}))
  },
  {
    id: 'boost/channelMaxLevel',
    title: 'Boost a channel — top level',
    ...boostStory('channel', status({level: 10, next_level_boosts: undefined}))
  },
  {
    id: 'boost/groupMaxLevel',
    title: 'Boost a group — top level',
    ...boostStory('supergroup', status({level: 10, next_level_boosts: undefined}))
  },
  {
    id: 'boost/channelJustReachedLevel1',
    title: 'Boost a channel — the boost that opens level 1',
    ...boostStory('channel', level0, {after: status({level: 0, boosts: 1, next_level_boosts: 1, pFlags: {my_boost: true}})})
  },
  {
    id: 'boost/groupJustReachedLevel1',
    title: 'Boost a group — the boost that opens level 1',
    ...boostStory('supergroup', level0, {after: status({level: 0, boosts: 1, next_level_boosts: 1, pFlags: {my_boost: true}})})
  },
  {
    id: 'boost/channelJustReachedLevel',
    title: 'Boost a channel — the boost that opens the next level',
    ...boostStory('channel', status({boosts: 24}), {after: status({level: 3, boosts: 25, current_level_boosts: 25, next_level_boosts: 50, pFlags: {my_boost: true}})})
  },
  {
    id: 'boost/groupJustReachedLevel',
    title: 'Boost a group — the boost that opens the next level',
    ...boostStory('supergroup', status({boosts: 24}), {after: status({level: 3, boosts: 25, current_level_boosts: 25, next_level_boosts: 50, pFlags: {my_boost: true}})})
  },
  {
    id: 'boost/noBoostsLeft',
    title: 'Boost a channel — every boost given already',
    ...boostStory('channel', level0, {myBoosts: {...freeBoostSlot, my_boosts: []}})
  },
  {
    id: 'boost/tooOften',
    title: 'Boost a channel — too often',
    ...boostStory('channel', level0, {error: 'FLOOD_WAIT_7200'})
  },
  {
    id: 'boost/giftedPremium',
    title: 'Boost a channel — with gifted Premium',
    ...boostStory('channel', level0, {error: 'PREMIUM_GIFTED_NOT_ALLOWED'})
  },
  {
    id: 'boost/premiumNeeded',
    title: 'Boost a channel — needs Premium',
    ...boostStory('channel', level0, {error: 'PREMIUM_ACCOUNT_REQUIRED'})
  },
  {
    id: 'giftLink/used',
    fixtureOnly: true,
    title: 'Gift code link — used by someone',
    managers: (ctx) => ({
      appPaymentsManager: {checkGiftCode: () => ({
        ...checkedGiftCode,
        to_id: ctx.peer('private').toUserId(),
        used_date: NOW - 3600
      })}
    }),
    open: async() => {
      const {default: showGiftLinkPopup} = await import('@components/popups/giftLink');
      await showGiftLinkPopup(checkedGiftCode.slug!);
    }
  },
  {
    id: 'giftLink/anyone',
    fixtureOnly: true,
    title: 'Gift code link — from an unfinished giveaway, for anyone',
    managers: {
      appPaymentsManager: {checkGiftCode: () => ({
        ...checkedGiftCode,
        pFlags: {via_giveaway: true},
        to_id: undefined,
        giveaway_msg_id: 10
      })}
    },
    open: async() => {
      const {default: showGiftLinkPopup} = await import('@components/popups/giftLink');
      await showGiftLinkPopup(checkedGiftCode.slug!);
    }
  },
  {
    id: 'giftLink/premiumActive',
    fixtureOnly: true,
    title: 'Gift code link — used while Premium is still active',
    managers: {
      appPaymentsManager: {
        checkGiftCode: () => ({...checkedGiftCode, pFlags: {via_giveaway: true}, to_id: undefined}),
        applyGiftCode: () => {
          throw makeError(`PREMIUM_SUB_ACTIVE_UNTIL_${NOW + 86400 * 40}` as ErrorType);
        }
      }
    },
    open: async() => {
      const {default: showGiftLinkPopup} = await import('@components/popups/giftLink');
      await showGiftLinkPopup(checkedGiftCode.slug!);
      await clickWhenShown('.popup-gift-link.active .popup-footer button');
    }
  },
  {
    id: 'giftLink/inChat',
    fixtureOnly: true,
    title: 'Gift code link — in a chat, not activated',
    open: async(ctx) => {
      const {default: showGiftLinkPopup} = await import('@components/popups/giftLink');
      await showGiftLinkPopup(checkedGiftCode.slug!, undefined, {
        ...checkedGiftCode,
        to_id: ctx.peer('private').toUserId(),
        slug: undefined
      });
    }
  },
  {
    id: 'boostsViaGifts/stars',
    title: 'Boost via a giveaway — stars',
    managers: giveawayManagers,
    open: async(ctx) => {
      await openGiveaway(ctx);
      await toggleRow('BoostingStars');
    }
  },
  {
    id: 'boostsViaGifts/starsPrizes',
    title: 'Boost via a giveaway — stars with additional prizes',
    managers: giveawayManagers,
    open: async(ctx) => {
      await openGiveaway(ctx);
      await toggleRow('BoostingStars');
      await toggleRow('BoostsViaGifts.AdditionalPrizes');
    }
  },
  {
    id: 'boostsViaGifts/starsPrizesDescribed',
    title: 'Boost via a giveaway — stars with a prize of the channel’s own',
    managers: giveawayManagers,
    open: async(ctx) => {
      await openGiveaway(ctx);
      await toggleRow('BoostingStars');
      await toggleRow('BoostsViaGifts.AdditionalPrizes');
      await typePrize();
    }
  },
  {
    id: 'boostsViaGifts/prizes',
    title: 'Boost via a giveaway — additional prizes',
    managers: giveawayManagers,
    open: async(ctx) => {
      await openGiveaway(ctx);
      await toggleRow('BoostsViaGifts.AdditionalPrizes');
    }
  },
  {
    id: 'boostsViaGifts/prizesDescribed',
    title: 'Boost via a giveaway — additional prizes described',
    managers: giveawayManagers,
    open: async(ctx) => {
      await openGiveaway(ctx);
      await toggleRow('BoostsViaGifts.AdditionalPrizes');
      await typePrize();
    }
  },
  ...([
    ['addChannels', 'add channels', '.popup-boosts-channel ~ .btn-transparent'],
    ['specificUsers', 'pick its winners', '.popup-boosts-specific input']
  ] as const).map(([id, what, selector]) => ({
    id: `boostsViaGifts/${id}`,
    title: `Boost via a giveaway — ${what}`,
    managers: giveawayManagers,
    open: async(ctx: PopupStoryContext) => {
      await openGiveaway(ctx);
      await clickWhenShown(`.popup.active ${selector}`);
    }
  })),
  {
    id: 'boostsViaGifts/countries',
    title: 'Boost via a giveaway — pick countries',
    managers: giveawayManagers,
    open: async(ctx) => {
      await openGiveaway(ctx);
      await toggleRow('AllSubscribers');
    }
  },
  {
    id: 'boostsViaGifts/prepaid',
    fixtureOnly: true,
    title: 'Boost via a giveaway — prepaid, start it',
    managers: giveawayManagers,
    open: async(ctx) => {
      const popup = await popupOpenedBy(() => openGiveaway(ctx, {_: 'prepaidGiveaway', id: '1', months: 3, quantity: 10, date: NOW}));
      await clickInPopup(popup!, '.popup-boosts-button');
    }
  }
]);

if(import.meta.hot) import.meta.hot.accept();
