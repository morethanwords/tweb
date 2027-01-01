import noop from '@helpers/noop';
import tsNow from '@helpers/tsNow';
import type {ApiLimitType} from '@appManagers/apiManagerMethods';
import type {ChatInvite, MessageExtendedMedia, MessageMedia, PaymentsPaymentForm, StarsTransaction} from '@layer';
import {mockAppConfig} from '../mockManagers';
import setSandboxPremium from '../premium';
import {defineScreenshotStories as defineStories, PopupStory} from '../registry';
import {contactUser, NOW, paymentForm, photo, savedPaymentInfo, selfUser, starsPaymentForm, uniqueStarGift, userFullWithRating} from '../fixtures';
import {clickWhenShownTitled} from '../waitForElement';

type LimitState = 'free' | 'premium' | 'locked';

const LIMITS: Array<[ApiLimitType, string, LimitState[]]> = [
  ['pin', 'pinned chats', ['free', 'locked']],
  ['folders', 'folders', ['free', 'locked']],
  ['folderPeers', 'chats in a folder', ['free', 'premium', 'locked']],
  ['chatlistInvites', 'invite links of a shared folder', ['free', 'premium', 'locked']],
  ['channels', 'groups and channels', ['free', 'locked']]
];

const STATE_TITLES: {[state in LimitState]: string} = {
  free: 'without Premium',
  premium: 'with Premium',
  locked: 'Premium cannot be bought'
};

const limitStories = LIMITS.flatMap(([type, what, states]) => states.map((state): Omit<PopupStory, 'group'> => ({
  id: `limit/${type}/${state}`,
  title: `Limit reached — ${what}, ${STATE_TITLES[state]}`,
  managers: state === 'locked' ? {apiManager: {getAppConfig: () => ({...mockAppConfig, premium_purchase_blocked: true})}} : undefined,
  open: async(_ctx, onClose) => {
    if(state === 'free') onClose!(setSandboxPremium(false));
    const {default: showLimitPopup} = await import('@components/popups/limit');
    await showLimitPopup(type as Parameters<typeof showLimitPopup>[0], undefined, state === 'premium');
  }
})));

const starsGiftOptions = [100, 500, 1000].map((stars) => ({
  _: 'starsGiftOption',
  pFlags: {},
  stars,
  currency: 'EUR',
  amount: stars * 2
}));

const paidMediaPreview = (video?: boolean): MessageExtendedMedia.messageExtendedMediaPreview => ({
  _: 'messageExtendedMediaPreview',
  w: 1280,
  h: 720,
  video_duration: video ? 15 : undefined
});

const paidMedia = (extended: MessageExtendedMedia[]): MessageMedia.messageMediaPaidMedia => ({
  _: 'messageMediaPaidMedia',
  stars_amount: 250,
  extended_media: extended
});

const starGiftPaymentForm = (currency: 'XTR' | 'TON'): PaymentsPaymentForm.paymentsPaymentFormStarGift => ({
  _: 'payments.paymentFormStarGift',
  form_id: '5003',
  invoice: {
    _: 'invoice',
    pFlags: {},
    currency,
    prices: [{_: 'labeledPrice', label: 'Gift', amount: currency === 'TON' ? 25e9 : 2500}]
  }
});

const giveawayPrize: StarsTransaction = {
  _: 'starsTransaction',
  pFlags: {},
  id: '',
  amount: {_: 'starsAmount', amount: 500, nanos: 0},
  date: NOW,
  peer: {_: 'starsTransactionPeer', peer: {_: 'peerChannel', channel_id: '888002'}},
  giveaway_post_id: 10
};

defineStories('Premium & Stars', [
  ...limitStories,
  {
    id: 'limit/channels/inactive',
    title: 'Limit reached — groups and channels, with ones to leave',
    managers: (ctx) => ({
      appChatsManager: {
        getInactiveChannels: () => [
          {id: ctx.peer('channel').toChatId(), date: Math.floor(Date.now() / 1000) - 86400 * 60},
          {id: ctx.peer('supergroup').toChatId(), date: Math.floor(Date.now() / 1000) - 86400 * 200}
        ]
      }
    }),
    open: async() => {
      const {showChannelsTooMuchPopup} = await import('@components/popups/channelsTooMuch');
      showChannelsTooMuchPopup().catch(noop);
    }
  },
  {
    id: 'stars/gift',
    title: 'Stars — gift them to a contact',
    managers: {
      appPaymentsManager: {getStarsGiftOptions: () => starsGiftOptions}
    },
    open: async(ctx) => {
      const {default: showStarsPopup} = await import('@components/popups/stars');
      showStarsPopup({giftPeerId: ctx.peer('private')});
    }
  },
  {
    id: 'stars/topupReaction',
    title: 'Stars — not enough for a reaction',
    open: async(ctx) => {
      const {default: showStarsPopup} = await import('@components/popups/stars');
      showStarsPopup({itemPrice: 2000, purpose: 'reaction', peerId: ctx.peer('channel'), onTopup: noop});
    }
  },
  {
    id: 'stars/topupPayment',
    fixtureOnly: true,
    title: 'Stars — not enough to pay a bot',
    open: async() => {
      const {default: showStarsPopup} = await import('@components/popups/stars');
      showStarsPopup({itemPrice: 2000, paymentForm: starsPaymentForm, onTopup: noop});
    }
  },
  {
    id: 'stars/topupTon',
    title: 'Grams — not enough',
    open: async() => {
      const {default: showStarsPopup} = await import('@components/popups/stars');
      showStarsPopup({itemPrice: 25e9, ton: true, onTopup: noop});
    }
  },
  {
    id: 'stars/purchaseBlocked',
    title: 'Stars — cannot be bought here',
    managers: {
      apiManager: {getAppConfig: () => ({...mockAppConfig, stars_purchase_blocked: true})}
    },
    open: async() => {
      const {default: showStarsPopup} = await import('@components/popups/stars');
      showStarsPopup();
    }
  },
  {
    id: 'stars/notAvailable',
    title: 'Stars — cannot be bought, and some are needed',
    managers: {
      apiManager: {getAppConfig: () => ({...mockAppConfig, stars_purchase_blocked: true})}
    },
    open: async() => {
      const {default: showStarsPopup} = await import('@components/popups/stars');
      showStarsPopup({itemPrice: 2000});
    }
  },
  ...([
    ['starsPay/paidPhoto', 'Pay with Stars — unlock a photo', [paidMediaPreview()]],
    ['starsPay/paidVideos', 'Pay with Stars — unlock videos', [paidMediaPreview(true), paidMediaPreview(true)]],
    ['starsPay/paidMedia', 'Pay with Stars — unlock photos and a video', [paidMediaPreview(), paidMediaPreview(), paidMediaPreview(true)]]
  ] as const).map(([id, title, extended]): Omit<PopupStory, 'group'> => ({
    id,
    title,
    fixtureOnly: true,
    open: async(ctx) => {
      const {default: showStarsPayPopup} = await import('@components/popups/starsPay');
      showStarsPayPopup({
        paymentForm: starsPaymentForm,
        paidMedia: paidMedia([...extended]),
        message: ctx.message('private'),
        inputInvoice: {_: 'inputInvoiceMessage', peer: {_: 'inputPeerSelf'}, msg_id: ctx.mid('private')}
      });
    }
  })),
  ...([
    ['starsPay/giftResale', 'Pay with Stars — buy a collectible gift', 'XTR', 'inputInvoiceStarGiftResale'],
    ['starsPay/giftResaleTon', 'Pay with Grams — buy a collectible gift', 'TON', 'inputInvoiceStarGiftResale'],
    ['starsPay/giftTransfer', 'Pay with Stars — transfer a collectible gift', 'XTR', 'inputInvoiceStarGiftTransfer'],
    ['starsPay/giftTransferTon', 'Pay with Grams — transfer a collectible gift', 'TON', 'inputInvoiceStarGiftTransfer'],
    ['starsPay/giftDropDetails', 'Pay with Stars — remove a gift\'s original details', 'XTR', 'inputInvoiceStarGiftDropOriginalDetails']
  ] as const).map(([id, title, currency, invoice]): Omit<PopupStory, 'group'> => ({
    id,
    title,
    fixtureOnly: true,
    open: async(ctx) => {
      const {default: showStarsPayPopup} = await import('@components/popups/starsPay');
      showStarsPayPopup({
        // * removing the details is paid through an ordinary Stars form: the gift form would take the purchase's branch
        paymentForm: invoice === 'inputInvoiceStarGiftDropOriginalDetails' ? starsPaymentForm : starGiftPaymentForm(currency),
        inputInvoice: {
          _: invoice,
          slug: uniqueStarGift.slug,
          stargift: {_: 'inputSavedStarGiftUser', msg_id: ctx.mid('private')},
          to_id: {_: 'inputPeerSelf'}
        } as any
      });
    }
  })),
  {
    id: 'starsPay/subscribe',
    fixtureOnly: true,
    title: 'Pay with Stars — subscribe to a channel',
    open: async() => {
      const {default: showStarsPayPopup} = await import('@components/popups/starsPay');
      const chatInvite: ChatInvite.chatInvite = {
        _: 'chatInvite',
        pFlags: {channel: true, broadcast: true},
        title: 'Sandbox Club',
        participants_count: 1200,
        color: 0,
        photo,
        subscription_pricing: {_: 'starsSubscriptionPricing', period: 2592000, amount: 100}
      };
      showStarsPayPopup({chatInvite});
    }
  },
  {
    id: 'starsPay/giveawayPrize',
    fixtureOnly: true,
    title: 'Stars won in a giveaway',
    open: async() => {
      const {default: showStarsPayPopup} = await import('@components/popups/starsPay');
      showStarsPayPopup({
        transaction: giveawayPrize,
        boost: {_: 'boost', id: '1', date: NOW, expires: NOW + 86400 * 30, pFlags: {giveaway: true}, multiplier: 2, stars: 500, giveaway_msg_id: 10} as any
      });
    }
  }
]);

const paymentStories = ([
  ['payment/recurring', 'Invoice checkout — a subscription with terms', {recurring: true}],
  ['payment/terms', 'Invoice checkout — with terms of service', {}]
] as const).map(([id, title, flags]): Omit<PopupStory, 'group'> => ({
  id,
  title,
  fixtureOnly: true,
  open: async(ctx) => {
    const {createPaymentPopup} = await import('@components/popups/payment');
    await createPaymentPopup({
      paymentForm: {
        ...paymentForm,
        invoice: {
          ...paymentForm.invoice,
          pFlags: {...paymentForm.invoice.pFlags, phone_requested: true, ...flags},
          terms_url: 'https://telegram.org/tos'
        }
      },
      inputInvoice: {_: 'inputInvoiceMessage', peer: {_: 'inputPeerSelf'}, msg_id: ctx.mid('private')}
    });
  }
}));

const negativeRating = {_: 'starsRating' as const, level: -1, current_level_stars: -100, stars: -150};
const settledRating = {...userFullWithRating, stars_my_pending_rating: undefined as any, stars_my_pending_rating_date: undefined as any};

const starsRatingStories = ([
  ['starsRating/other', 'Stars rating — someone else\'s', 'other', settledRating],
  ['starsRating/negative', 'Stars rating — someone else\'s, below zero', 'other', {...settledRating, stars_rating: negativeRating}],
  ['starsRating/negativeMy', 'Stars rating — yours, below zero', 'self', {...settledRating, stars_rating: negativeRating}],
  ['starsRating/future', 'Stars rating — yours, as it will be', 'self', userFullWithRating]
] as const).map(([id, title, whose, userFull]): Omit<PopupStory, 'group'> => ({
  id,
  title,
  fixtureOnly: true,
  open: async() => {
    const {default: showStarsRatingPopup} = await import('@components/popups/starsRating');
    // * the fixture's date is long past: what is pending comes a week from now
    const pending = userFull.stars_my_pending_rating_date && {stars_my_pending_rating_date: tsNow(true) + 7 * 86400};
    showStarsRatingPopup({user: whose === 'self' ? selfUser : contactUser, userFull: {...userFull, ...pending}});
    if(id === 'starsRating/future') await clickWhenShownTitled('.popup.active a, .popup.active button', 'StarsRating.Preview');
  }
}));

defineStories('Payments', [
  ...starsRatingStories,
  ...paymentStories,
  {
    id: 'payment/receipt',
    fixtureOnly: true,
    title: 'Payment receipt — with a tip',
    open: async() => {
      const {createPaymentPopup} = await import('@components/popups/payment');
      const {invoice} = paymentForm;
      await createPaymentPopup({
        paymentForm: {
          _: 'payments.paymentReceipt',
          date: NOW,
          bot_id: paymentForm.bot_id,
          provider_id: paymentForm.provider_id,
          title: paymentForm.title,
          description: paymentForm.description,
          invoice: {...invoice, pFlags: {...invoice.pFlags, phone_requested: true}},
          info: savedPaymentInfo,
          tip_amount: 200,
          currency: invoice.currency,
          total_amount: 3200,
          credentials_title: 'Visa •••• 4242',
          users: paymentForm.users
        }
      });
    }
  }
]);

if(import.meta.hot) import.meta.hot.accept();
