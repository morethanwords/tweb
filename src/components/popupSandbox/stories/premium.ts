import noop from '@helpers/noop';
import {defineStories} from '../registry';
import {channelChat, megagroupChat, premiumGiftOptions} from '../fixtures';

defineStories('Premium & Stars', [
  {
    id: 'limit/folders',
    title: 'Limit reached — folders',
    open: async(ctx) => {
      const {default: showLimitPopup} = await import('@components/popups/limit');
      await showLimitPopup('folders');
    }
  },
  {
    id: 'limit/pin',
    title: 'Limit reached — pinned chats',
    open: async(ctx) => {
      const {default: showLimitPopup} = await import('@components/popups/limit');
      await showLimitPopup('pin');
    }
  },
  {
    id: 'limit/folderPin',
    title: 'Limit reached — pinned chats in the archive',
    open: async(ctx) => {
      const {default: showLimitPopup} = await import('@components/popups/limit');
      await showLimitPopup('folderPin');
    }
  },
  {
    id: 'limit/links',
    title: 'Limit reached — public links (with the chats to revoke them from)',
    managers: {
      appChatsManager: {getAdminedPublicChannels: () => [channelChat, megagroupChat], makeChannelPrivate: () => true}
    },
    open: async(ctx) => {
      const {showPublicLinksTooMuchPopup} = await import('@components/popups/channelsTooMuch');
      showPublicLinksTooMuchPopup().catch(noop);
    }
  },
  {
    id: 'limit/fileSize',
    title: 'Limit reached — a file too large to send',
    open: async(ctx) => {
      const {default: showLimitPopup} = await import('@components/popups/limit');
      await showLimitPopup('uploadFileParts');
    }
  },
  {
    id: 'limit/channels',
    title: 'Limit reached — channels (with inactive-chat picker)',
    managers: {
      appChatsManager: {getInactiveChannels: () => [] as Array<{id: ChatId, date: number}>}
    },
    open: async(ctx) => {
      const {showChannelsTooMuchPopup} = await import('@components/popups/channelsTooMuch');
      showChannelsTooMuchPopup().catch(noop);
    }
  },
  {
    id: 'premium/boarding',
    title: 'Telegram Premium',
    open: async(ctx) => {
      const {default: showPremiumPopup} = await import('@components/popups/premium');
      showPremiumPopup();
    }
  },
  {
    id: 'premium/feature',
    title: 'Telegram Premium — one feature',
    open: async(ctx) => {
      const {default: showPremiumPopup} = await import('@components/popups/premium');
      showPremiumPopup({feature: 'stories'});
    }
  },
  {
    id: 'premium/business',
    title: 'Telegram Business',
    open: async(ctx) => {
      const {showBusinessPopup} = await import('@components/popups/premium');
      showBusinessPopup();
    }
  },
  {
    id: 'giftPremium',
    fixtureOnly: true,
    title: 'Gift Premium',
    open: async(ctx) => {
      const {default: showGiftPremiumPopup} = await import('@components/popups/giftPremium');
      showGiftPremiumPopup(ctx.peer('private'), premiumGiftOptions);
    }
  },
  {
    id: 'stars/topup',
    title: 'Stars — top up',
    open: async(ctx) => {
      const {default: showStarsPopup} = await import('@components/popups/stars');

      showStarsPopup({itemPrice: 500, onTopup: noop});
    }
  },
  {
    id: 'stars/balance',
    title: 'Stars — balance & history',
    open: async(ctx) => {
      const {default: showStarsPopup} = await import('@components/popups/stars');

      showStarsPopup();
    }
  },
  {
    id: 'makePaid',
    title: 'Make media paid',
    open: async(ctx) => {
      const {default: showMakePaidPopup} = await import('@components/popups/makePaid');
      showMakePaidPopup(noop);
    }
  },
  {
    id: 'boost/channel',
    title: 'Boost a channel',
    open: async(ctx) => {
      const {default: showBoostPopup} = await import('@components/popups/boost');
      showBoostPopup(ctx.peer('channel'));
    }
  },
  {
    id: 'boost/channel-reactions',
    title: 'Boost a channel: custom reactions need a level',
    open: async(ctx) => {
      const [{default: showBoostPopup}, {getCustomReactionsBoostReason}] = await Promise.all([
        import('@components/popups/boost'),
        import('@components/openBoosts')
      ]);
      showBoostPopup(ctx.peer('channel'), {reason: getCustomReactionsBoostReason(3)});
    }
  }
]);

if(import.meta.hot) import.meta.hot.accept();
