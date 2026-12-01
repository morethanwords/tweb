/*
 * Popups that ask for something: a date, a peer, a country, a poll.
 *
 * Popup modules are imported inside `open()` — see the note in `confirmations.ts`.
 */

import noop from '@helpers/noop';
import {defineStories} from '../registry';
import {NOW} from '../fixtures';

defineStories('Pickers', [
  {
    id: 'datePicker/plain',
    title: 'Date picker',
    open: async(ctx) => {
      const {default: showDatePickerPopup} = await import('@components/popups/datePicker');
      showDatePickerPopup({initDate: new Date(NOW * 1000), onPick: noop});
    }
  },
  {
    id: 'datePicker/withTime',
    title: 'Date picker — with time',
    open: async(ctx) => {
      const {default: showDatePickerPopup} = await import('@components/popups/datePicker');
      showDatePickerPopup({initDate: new Date(NOW * 1000), withTime: true, onPick: noop});
    }
  },
  {
    id: 'timePicker',
    title: 'Time picker — business hours',
    open: async(ctx) => {
      const {default: showTimePickerPopup} = await import('@components/popups/timePicker');
      showTimePickerPopup({
        titleLangKey: 'BusinessHoursDayOpenHourPicker',
        value: 9 * 60,
        min: 0,
        max: 24 * 60 - 1,
        onPick: noop
      });
    }
  },
  {
    id: 'scheduleSending',
    title: 'Schedule message',
    open: async(ctx) => {
      const {default: showScheduleSendingPopup} = await import('@components/popups/scheduleSendingPopup');
      showScheduleSendingPopup({canSendSilently: true, canSendWhenOnline: true, onPick: noop});
    }
  },
  {
    id: 'pickUser/single',
    title: 'Pick a peer',
    open: async(ctx) => {
      const {default: showPickUserPopup} = await import('@components/popups/pickUser');
      showPickUserPopup({peerType: ['dialogs'], titleLangKey: 'SendMessageTo', onSelect: noop});
    }
  },
  {
    id: 'pickUser/multi',
    title: 'Pick peers — multi-select',
    open: async(ctx) => {
      const {default: showPickUserPopup} = await import('@components/popups/pickUser');
      showPickUserPopup({
        peerType: ['dialogs', 'contacts'],
        titleLangKey: 'ShareModal.Search.ForwardPlaceholder',
        multiSelect: true,
        onSelect: noop
      });
    }
  },
  {
    id: 'pickUser/leftCheckboxes',
    title: 'Pick peers — left checkboxes with media',
    open: async() => {
      const {default: showPickUserPopup} = await import('@components/popups/pickUser');
      showPickUserPopup({
        peerType: ['contacts'],
        titleLangKey: 'Contacts',
        multiSelect: true,
        design: 'square',
        checkboxSide: 'left',
        onSelect: noop
      });
    }
  },
  {
    id: 'pickUser/contacts',
    title: 'Contact picker',
    open: async(ctx) => {
      const {showContactPickerPopup} = await import('@components/popups/pickUser');
      showContactPickerPopup();
    }
  },
  {
    id: 'pickUser/sharing',
    title: 'Share with… picker',
    open: async(ctx) => {
      const {showSharingPickerPopup} = await import('@components/popups/pickUser');
      showSharingPickerPopup({onSelect: noop});
    }
  },
  {
    id: 'pickUser/sendGift',
    title: 'Pick a gift recipient',
    open: async() => {
      const {default: showSendGiftPicker} = await import('@components/popups/sendGiftPicker');
      showSendGiftPicker();
    }
  },
  {
    id: 'requestPeer/groups',
    title: 'Pick groups for a bot that joins them',
    managers: {
      appUsersManager: {getCommonChats: () => ({_: 'messages.chats', chats: []})}
    },
    open: async(ctx) => {
      const {default: selectRequestPeers} = await import('@components/popups/requestPeer');
      selectRequestPeers({
        button: {
          _: 'buttonTypeRequestPeer',
          button_id: 1,
          max_quantity: 2,
          peer_type: {_: 'requestPeerTypeChat', pFlags: {bot_participant: true}}
        },
        requestingPeerId: ctx.peer('bot')
      }).catch(noop);
    }
  },
  {
    id: 'requestPeer/channelAdmin',
    title: 'Pick a channel for a bot that asks to be its admin',
    open: async(ctx) => {
      const {default: selectRequestPeers} = await import('@components/popups/requestPeer');
      selectRequestPeers({
        button: {
          _: 'buttonTypeRequestPeer',
          button_id: 1,
          max_quantity: 1,
          peer_type: {
            _: 'requestPeerTypeBroadcast',
            pFlags: {},
            bot_admin_rights: {_: 'chatAdminRights', pFlags: {post_messages: true, edit_messages: true}}
          }
        },
        requestingPeerId: ctx.peer('bot')
      }).catch(noop);
    }
  },
  {
    id: 'pickCountry',
    title: 'Country picker',
    open: async(ctx) => {
      const {default: showPickCountryPopup} = await import('@components/popups/pickCountry');
      showPickCountryPopup({titleLangKey: 'Country', onSelect: noop});
    }
  },
  {
    id: 'createContact',
    title: 'New contact',
    open: async(ctx) => {
      const {default: showCreateContactPopup} = await import('@components/popups/createContact');
      showCreateContactPopup();
    }
  },
  {
    id: 'createContact/shared',
    title: 'New contact — from a shared contact',
    open: async() => {
      const {default: showCreateContactPopup} = await import('@components/popups/createContact');
      showCreateContactPopup({firstName: 'Johnny', lastName: 'Appleseed', phone: '+1 555 010 0100'});
    }
  },
  {
    id: 'createPoll',
    title: 'New poll',
    open: async(ctx) => {
      const [{openCreatePollPopup}, {default: HotReloadGuard}] = await Promise.all([
        import('@components/popups/createPoll'),
        import('@lib/solidjs/hotReloadGuardProvider')
      ]);

      openCreatePollPopup({onSubmit: noop}, HotReloadGuard);
    }
  },
  {
    id: 'createPoll/botQuiz',
    title: 'New quiz asked for by a bot',
    open: async(ctx) => {
      const [{openCreatePollPopup}, {default: HotReloadGuard}] = await Promise.all([
        import('@components/popups/createPoll'),
        import('@lib/solidjs/hotReloadGuardProvider')
      ]);

      // a bot's `buttonTypeRequestPoll` with `quiz`: the kind of poll is fixed
      openCreatePollPopup({quiz: true, onSubmit: noop}, HotReloadGuard);
    }
  },
  {
    id: 'pollLink/editor',
    title: 'Poll link editor',
    open: async(ctx) => {
      const [{openPollLinkEditorPopup}, {default: HotReloadGuard}] = await Promise.all([
        import('@components/popups/pollLink'),
        import('@lib/solidjs/hotReloadGuardProvider')
      ]);

      openPollLinkEditorPopup({initialUrl: 'https://telegram.org/', onSubmit: noop}, HotReloadGuard);
    }
  },
  {
    // A poll answer's link, pressed: what it is and where it goes, before Open. The host is long, and its end is
    // what names the site
    id: 'pollLink/preview',
    title: 'Poll link — open it',
    open: async(ctx) => {
      const [{openPollLinkPreviewPopup}, {default: HotReloadGuard}] = await Promise.all([
        import('@components/popups/pollLink'),
        import('@lib/solidjs/hotReloadGuardProvider')
      ]);

      openPollLinkPreviewPopup({
        url: 'https://gift.telegram.org.example.com/a/premium/claim/1',
        message: ctx.message()
      }, HotReloadGuard);
    }
  },
  {
    id: 'forward',
    title: 'Forward messages',
    open: async(ctx) => {
      const {default: showForwardPopup} = await import('@components/popups/forward');
      await showForwardPopup({[ctx.peer('channel')]: [ctx.mid('channel')]});
    }
  },
  {
    id: 'forward/story',
    title: 'Share a story',
    managers: {
      appStoriesManager: {getStoryLink: () => 'https://t.me/telegram/s/1'}
    },
    open: async(ctx) => {
      const {default: showForwardPopup} = await import('@components/popups/forward');
      const peerId = ctx.peer('channel');
      await showForwardPopup(undefined, undefined, undefined, undefined, {
        peerId,
        id: 1,
        canCopyLink: true
      });
    }
  },
  {
    id: 'shareUrl',
    title: 'Share a link',
    open: async(ctx) => {
      const {default: shareUrlToPeers} = await import('@components/popups/shareUrl');
      shareUrlToPeers({url: 'https://telegram.org/', multiSelect: true});
    }
  },
  {
    // The only popup that reserves room for a floating footer with `PopupElement.FooterPlaceholder`,
    // and until now the only one without a story — so that reserve was rendered nowhere the
    // sweep could see it. `enumerateDevices` needs no permission to answer, just a list.
    id: 'outputDevice',
    title: 'Audio output picker',
    open: async() => {
      const {default: showOutputDevicePopup} = await import('@components/rtmp/outputDevicePopup');
      showOutputDevicePopup({kind: 'audiooutput', onPick: noop});
    }
  },
  {
    id: 'chatPreview',
    title: 'Chat preview (shift-click a dialog)',
    managers: {
      appMessagesManager: {getHistory: () => ({history: [], count: 0, isEnd: {top: true, bottom: true, both: true}})}
    },
    open: async(ctx) => {
      const {default: showChatPreviewPopup} = await import('@components/popups/chatPreview');
      showChatPreviewPopup({peerId: ctx.peer('private')});
    }
  }
]);

// The sandbox reloads on an edit anyway (watchForEdits). Accepting here keeps an edit of a popup this story imports
// from climbing through the story to the app's root once the sandbox has been opened on the dev server.
if(import.meta.hot) import.meta.hot.accept();
