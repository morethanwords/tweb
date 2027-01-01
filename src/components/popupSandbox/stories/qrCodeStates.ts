import noop from '@helpers/noop';
import tsNow from '@helpers/tsNow';
import pause from '@helpers/schedulers/pause';
import {hideToast} from '@components/toast';
import {defineScreenshotStories as defineStories, getStory} from '../registry';
import {selfUser} from '../fixtures';
import {openOwnQrCode, QR_BACKDROPS, QR_EMOJI_ANSWERS, QR_FEE_PRIVACY, QR_PROFILE_ANSWERS as profileAnswers} from './chat';
import waitForElement, {clickWhenShown, clickWhenShownTitled, openMenuWhenShown, storyGuard, waitForPopupText} from '../waitForElement';

const QR_PROFILE_ANSWERS = {
  ...profileAnswers,
  getShareThemeBackdrops: () => QR_BACKDROPS.filter(({backdrop_id}) => [1, 4, 6].includes(backdrop_id))
};

async function openQrPanel(panelIndex: number) {
  const current = storyGuard();
  await waitForElement('.popup.active button[aria-controls="qr-sheet"]', 100, 50);
  const buttons = document.querySelectorAll<HTMLElement>('.popup.active button[aria-controls="qr-sheet"]');
  const button = buttons[panelIndex];
  if(button && current()) button.click();
  await waitForElement('.popup.active [data-panel]:not([hidden])', 100, 50);
}

const makeFreeToken = (expires?: number) => ({
  _: 'exportedNoPaidMessagesToken',
  token: 'free123',
  url: 'https://t.me/sandbox_me?free=free123',
  expires
});

const permanentFeeManagers = {
  appProfileManager: QR_PROFILE_ANSWERS,
  ...QR_EMOJI_ANSWERS,
  appPrivacyManager: QR_FEE_PRIVACY,
  appUsersManager: {
    getKeptNoPaidMessagesToken: () => ({permanent: true, token: 'free123', url: 'https://t.me/sandbox_me?free=free123'}),
    setKeptNoPaidMessagesTokenPermanent: noop,
    exportNoPaidMessagesToken: () => makeFreeToken()
  }
};

const emptyGiftsManagers = {
  ...getStory('myQrCodeNoGifts')!.managers,
  appProfileManager: QR_PROFILE_ANSWERS
};

defineStories('Chat & moderation', [
  {
    id: 'myQrCode/creatingLink',
    fixtureOnly: true,
    title: 'My QR code — creating temporary contact link',
    managers: {
      appProfileManager: QR_PROFILE_ANSWERS,
      ...QR_EMOJI_ANSWERS,
      appUsersManager: {
        getSelf: () => ({...selfUser, username: undefined, usernames: undefined}),
        exportContactToken: () => Promise.reject(new Error('offline'))
      },
      appPrivacyManager: {
        getGlobalPrivacySettings: () => ({_: 'globalPrivacySettings'}),
        getPrivacy: () => [{_: 'privacyValueDisallowAll'}]
      }
    },
    open: async(ctx) => {
      await openOwnQrCode(ctx);
      await waitForPopupText('QRCode.CreatingLink');
    }
  },
  {
    id: 'myQrCode/contactExpires',
    fixtureOnly: true,
    title: 'My QR code — temporary contact link with expiry',
    managers: {
      appProfileManager: QR_PROFILE_ANSWERS,
      ...QR_EMOJI_ANSWERS,
      appUsersManager: {
        getSelf: () => ({...selfUser, username: undefined, usernames: undefined}),
        exportContactToken: () => ({
          _: 'exportedContactToken',
          url: 'https://t.me/contact/sandbox_token',
          expires: tsNow(true) + 900
        })
      },
      appPrivacyManager: {
        getGlobalPrivacySettings: () => ({_: 'globalPrivacySettings'}),
        getPrivacy: () => [{_: 'privacyValueDisallowAll'}]
      }
    },
    open: async(ctx) => {
      await openOwnQrCode(ctx);
      await waitForPopupText('QRCode.NoPaid.ExpiresIn');
    }
  },
  {
    id: 'myQrCode/feeTemporaryMenu',
    fixtureOnly: true, // uses synthetic fee privacy settings and token
    title: 'My QR code — temporary free link menu',
    managers: {
      appProfileManager: QR_PROFILE_ANSWERS,
      ...QR_EMOJI_ANSWERS,
      appPrivacyManager: QR_FEE_PRIVACY,
      appUsersManager: {
        getKeptNoPaidMessagesToken: (): null => null,
        setKeptNoPaidMessagesTokenPermanent: noop,
        exportNoPaidMessagesToken: (params: {temporary?: boolean}) =>
          makeFreeToken(params?.temporary ? tsNow(true) + 60 : undefined)
      }
    },
    open: async(ctx) => {
      await openOwnQrCode(ctx);
      await clickWhenShown('.popup.active button[type="button"]:not(.btn-icon)');
      await waitForElement('.popup.active button.btn-menu-toggle');
      hideToast();
      await pause(350);
      await openMenuWhenShown('.popup.active button.btn-menu-toggle');
      return () => hideToast();
    }
  },
  {
    id: 'myQrCode/feePermanentMenu',
    fixtureOnly: true, // uses synthetic permanent free token
    title: 'My QR code — permanent free link menu',
    managers: permanentFeeManagers,
    open: async(ctx) => {
      await openOwnQrCode(ctx);
      await openMenuWhenShown('.popup.active button.btn-menu-toggle');
    }
  },
  {
    id: 'myQrCode/feeRestored',
    fixtureOnly: true, // drives RestoreFee action on synthetic fee state
    title: 'My QR code — message fee restored toast',
    managers: permanentFeeManagers,
    open: async(ctx) => {
      await openOwnQrCode(ctx);
      await openMenuWhenShown('.popup.active button.btn-menu-toggle');
      await clickWhenShownTitled('.btn-menu.active .btn-menu-item', 'QRCode.NoPaid.Menu.RestoreFee');
      await waitForElement('.toast', 60, 50);
      return () => hideToast();
    }
  },
  {
    id: 'myQrCode/feeExpired',
    fixtureOnly: true, // uses short-lived synthetic token to trigger expiry toast
    title: 'My QR code — temporary free link expired toast',
    managers: {
      appProfileManager: QR_PROFILE_ANSWERS,
      ...QR_EMOJI_ANSWERS,
      appPrivacyManager: QR_FEE_PRIVACY,
      appUsersManager: {
        getKeptNoPaidMessagesToken: (): null => null,
        setKeptNoPaidMessagesTokenPermanent: noop,
        exportNoPaidMessagesToken: () => makeFreeToken(tsNow(true) + 1)
      }
    },
    open: async(ctx) => {
      await openOwnQrCode(ctx);
      await clickWhenShown('.popup.active button[type="button"]:not(.btn-icon)');
      const popup = await waitForElement('.popup.active', 100, 50);
      // Wait for the 1s expiry check to return to the fee pill and post the expired toast
      for(let i = 0; i < 40; ++i) {
        if(popup && !popup.querySelector('button.btn-menu-toggle')) break;
        await pause(100);
      }
      await waitForElement('.toast', 40, 50);
      return () => hideToast();
    }
  },
  {
    id: 'myQrCode/giftsEmptySelf',
    fixtureOnly: true, // overrides profile gifts to empty
    title: 'My QR code — gifts panel empty (self)',
    managers: emptyGiftsManagers,
    open: async(ctx) => {
      await openOwnQrCode(ctx);
      await openQrPanel(2);
      await waitForPopupText('QRCode.NoGiftsTitle');
    }
  },
  {
    id: 'myQrCode/giftsEmptyChannel',
    fixtureOnly: true, // overrides channel gifts to empty
    title: 'QR code of a channel — gifts panel empty',
    managers: emptyGiftsManagers,
    open: async(ctx) => {
      const {default: showMyQrCodePopup} = await import('@components/popups/myQrCode');
      await showMyQrCodePopup(ctx.peer('channel'));
      await openQrPanel(2);
      await waitForPopupText('QRCode.ChatNoCollectibles');
    }
  },
  {
    id: 'myQrCode/giftsLoading',
    fixtureOnly: true, // holds the gifts request open to keep the loading state visible
    title: 'My QR code — gifts panel loading',
    managers: {
      appProfileManager: QR_PROFILE_ANSWERS,
      ...QR_EMOJI_ANSWERS,
      appGiftsManager: {
        getProfileGifts: () => new Promise(() => {})
      }
    },
    open: async(ctx) => {
      await openOwnQrCode(ctx);
      await openQrPanel(2);
      await waitForPopupText('QRCode.LoadingGifts');
    }
  },
  {
    id: 'myQrCode/emojiPanel',
    fixtureOnly: true,
    title: 'My QR code — emoji panel with chosen emoji strip',
    managers: {
      appProfileManager: {
        ...QR_PROFILE_ANSWERS,
        getCachedShareTheme: () => ({
          _: 'shareThemeEmojiBackdrop',
          backdrop_id: 4,
          emojis: [{_: 'reactionEmoji', emoticon: '🚀'}, {_: 'reactionEmoji', emoticon: '⭐'}]
        })
      },
      ...QR_EMOJI_ANSWERS
    },
    open: async(ctx) => {
      await openOwnQrCode(ctx);
      await openQrPanel(1);
    }
  }
]);

if(import.meta.hot) import.meta.hot.accept();
