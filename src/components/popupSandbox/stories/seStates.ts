import noop from '@helpers/noop';
import pause from '@helpers/schedulers/pause';
import type {Message, PaymentsGiveawayInfo} from '@layer';
import {i18n} from '@lib/langPack';
import PeerTitle from '@components/peerTitle';
import {defineScreenshotStories as defineStories, PopupStory} from '../registry';
import type {PopupStoryContext} from '../context';
import waitForElement, {storyGuard} from '../waitForElement';
import {openMultiForward} from './chat';

const NOW = 1765000000;

type GiveawayVariant = {
  id: string,
  title: string,
  several?: boolean,
  onlyNew?: boolean,
  ended?: boolean
};

function makeGiveawayStory(variant: GiveawayVariant): Omit<PopupStory, 'group'> {
  return {
    id: variant.id,
    title: variant.title,
    fixtureOnly: true,
    managers: (ctx: PopupStoryContext) => {
      const channelId = ctx.peer('channel').toChatId();
      const info: PaymentsGiveawayInfo = variant.ended ? {
        _: 'payments.giveawayInfoResults',
        pFlags: {},
        start_date: NOW - 86400 * 7,
        finish_date: NOW - 3600,
        winners_count: 5,
        activated_count: 5
      } : {
        _: 'payments.giveawayInfo',
        pFlags: {},
        start_date: NOW - 86400 * 2
      };
      return {
        appPaymentsManager: {
          getGiveawayInfo: () => info
        },
        appChatsManager: {
          getChat: (id: ChatId) => ctx.chat() || ({_: 'channel', id, title: 'Channel', pFlags: {broadcast: true}})
        }
      };
    },
    open: async(ctx) => {
      const {onGiveawayClick} = await import('@components/chat/giveaway');
      const peerId = ctx.peer('channel');
      const channelId = peerId.toChatId();
      const channels = variant.several ? [channelId, channelId, channelId] : [channelId];
      const message = {
        ...ctx.message('channel'),
        peerId,
        mid: ctx.mid('channel'),
        media: {
          _: 'messageMediaGiveaway',
          pFlags: variant.onlyNew ? {only_new_subscribers: true} : {},
          channels,
          quantity: 5,
          months: 3,
          until_date: variant.ended ? NOW - 3600 : NOW + 86400 * 5
        }
      } as unknown as Message.message;
      onGiveawayClick(message).catch(noop);
    }
  };
}

defineStories('Stars & Giveaways (extra)', [
  {
    id: 'se/starsTopupDefault',
    title: 'Stars — top-up needed (default purpose)',
    open: async(ctx) => {
      const {default: showStarsPopup} = await import('@components/popups/stars');
      showStarsPopup({itemPrice: 2000, purpose: 'other', peerId: ctx.peer('private'), onTopup: noop});
    }
  },
  {
    id: 'se/starsTopupStarGift',
    title: 'Stars — top-up needed (star gift)',
    open: async(ctx) => {
      const {default: showStarsPopup} = await import('@components/popups/stars');
      showStarsPopup({itemPrice: 2000, purpose: 'stargift', peerId: ctx.peer('private'), onTopup: noop});
    }
  },
  makeGiveawayStory({
    id: 'se/giveawayDate',
    title: 'Giveaway info — new subscribers, active',
    onlyNew: true
  }),
  makeGiveawayStory({
    id: 'se/giveawayDateEnd',
    title: 'Giveaway info — new subscribers, ended',
    onlyNew: true,
    ended: true
  }),
  makeGiveawayStory({
    id: 'se/giveawaySeveral',
    title: 'Giveaway info — several channels, active',
    several: true
  }),
  makeGiveawayStory({
    id: 'se/giveawaySeveralEnd',
    title: 'Giveaway info — several channels, ended',
    several: true,
    ended: true
  }),
  makeGiveawayStory({
    id: 'se/giveawaySeveralDateEnd',
    title: 'Giveaway info — several channels, new subscribers, ended',
    several: true,
    onlyNew: true,
    ended: true
  }),
  {
    id: 'se/giftLinkHiddenUser',
    title: 'Gift info — hidden owner',
    open: async(ctx) => {
      const {default: showStarGiftInfoPopup} = await import('@components/popups/starGiftInfo');
      const gift = ctx.uniqueGift();
      showStarGiftInfoPopup({
        gift: {
          ...gift,
          raw: {
            ...gift.raw,
            owner_id: {_: 'peerUser', user_id: 0}
          } as any
        }
      });
    }
  }
]);

defineStories('Confirmations & Pickers (extra)', [
  {
    id: 'se/sensitive18Plus',
    title: 'Sensitive media 18+ confirmation',
    open: async() => {
      const {default: confirmationPopup} = await import('@components/confirmationPopup');
      confirmationPopup({
        titleLangKey: '18Plus',
        descriptionLangKey: 'SensitiveContentDesc',
        button: {langKey: 'SensitiveContentConfirm'},
        checkbox: {text: 'SensitiveContentRemember'}
      }).catch(noop);
    }
  },
  {
    id: 'se/blockUserDeleteChat',
    title: 'Block user — with delete chat option',
    open: async(ctx) => {
      const {default: blockUserWithConfirmation} = await import('@components/blockUser');
      blockUserWithConfirmation({peerId: ctx.peer('private'), showDelete: true}).catch(noop);
    }
  },
  {
    id: 'se/deleteFewChats',
    title: 'Delete selected chats confirmation',
    open: async() => {
      const {default: confirmationPopup} = await import('@components/confirmationPopup');
      confirmationPopup({
        titleLangKey: 'DeleteMessagesTitle',
        titleLangArgs: [i18n('Chats', [3])],
        descriptionLangKey: 'AreYouSureDeleteFewChats',
        checkboxes: [{text: 'DeleteMessagesForBothSidesWherePossible'}],
        button: {langKey: 'Delete', isDanger: true}
      }).catch(noop);
    }
  },
  {
    id: 'se/deleteSelectedTopics',
    title: 'Delete selected topics confirmation',
    open: async() => {
      const {default: confirmationPopup} = await import('@components/confirmationPopup');
      confirmationPopup({
        titleLangKey: 'DeleteTopics',
        titleLangArgs: [3],
        descriptionLangKey: 'DeleteSelectedTopics',
        button: {langKey: 'Delete', isDanger: true}
      }).catch(noop);
    }
  },
  {
    id: 'se/shareContactToGroup',
    title: 'Share contact to a group confirmation',
    open: async(ctx) => {
      const {default: confirmationPopup} = await import('@components/confirmationPopup');
      confirmationPopup({
        titleLangKey: 'SendMessageTitle',
        descriptionLangKey: 'SendContactToGroupText',
        descriptionLangArgs: [new PeerTitle({peerId: ctx.peer('supergroup')}).element],
        button: {langKey: 'Send'}
      }).catch(noop);
    }
  },
  {
    id: 'se/selectChatsAutoDelete',
    title: 'Auto-delete — select chats picker',
    open: async() => {
      const {default: showPickUserPopup} = await import('@components/popups/pickUser');
      showPickUserPopup({
        titleLangKey: 'SelectChats',
        placeholder: 'Search',
        peerType: ['dialogs'],
        onSelect: noop
      });
    }
  },
  {
    id: 'se/forwardDeselect',
    fixtureOnly: true, // selecting a recipient could forward the message
    title: 'Forward picker — deselect context menu',
    open: async(ctx) => {
      const current = storyGuard();
      const {simulateClickEvent} = await import('@helpers/dom/clickEvent');
      const picker = await openMultiForward(ctx, current);
      if(!picker) return;
      const row = await waitForElement('.selector:not(.selector-multiselect-hidden) .row[data-peer-id]', 100, 50, picker);
      if(!row?.isConnected || !current()) return;
      simulateClickEvent(row);
      await pause(250);
      if(!row.isConnected || !current()) return;
      const rect = row.getBoundingClientRect();
      row.dispatchEvent(new MouseEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        clientX: rect.left + 40,
        clientY: rect.top + 20
      }));
      await waitForElement('.btn-menu.active .btn-menu-item');
    }
  }
]);

if(import.meta.hot) import.meta.hot.accept();
