import type {ButtonType, ChatlistsChatlistInvite, DialogFilter, Message, MessageMedia, PremiumMyBoosts, WallPaper} from '@layer';
import type {MyDocument} from '@appManagers/appDocsManager';
import {simulateClickEvent} from '@helpers/dom/clickEvent';
import Modes from '@config/modes';
import {ChatType} from '@components/chat/chatType';
import I18n from '@lib/langPack';
import noop from '@helpers/noop';
import pause from '@helpers/schedulers/pause';
import tsNow from '@helpers/tsNow';
import {hideToast} from '@components/toast';
import {isLiveSession, seedMirror} from '../bootstrapState';
import {defineScreenshotStories as defineStories, getStory} from '../registry';
import setSandboxPremium from '../premium';
import {mockAppConfig} from '../mockManagers';
import {
  CHANNEL_PEER_ID,
  CONTACT_PEER_ID,
  NOW,
  PREMIUM_PEER_ID,
  SELF_PEER_ID,
  audioDocument,
  botUser,
  channelChat,
  makeMessage,
  photo,
  premiumGiftOptions,
  starsGiveawayOptions,
  stickerDocument,
  storyItem,
  videoChatUsers
} from '../fixtures';
import type {PopupStoryContext} from '../context';
import {loadSandboxPhoto, makeSandboxPhotos, makeSendingChat} from './misc';
import {openMultiForward, openStoriesStealthModeWithPremium} from './chat';
import {openNewMedia, textFile} from './mediaStates';
import {storyViewersStory} from './storyViewers';
import waitForElement, {clickInPopup, clickWhenShown, clickWhenShownTitled, fillStoryInput, openMenuWhenShown, popupOpenedBy, storyGuard, waitForMenu, waitForPopupText, waitForText} from '../waitForElement';

const HEADER_MENU = '.popup.active .popup-header .btn-menu-toggle';
const PICKER = '.popup-forward.active';

async function pickRows(count: number, confirm: string | null = '.popup-footer-button', owned?: HTMLElement, current = storyGuard()) {
  const picker = owned || await waitForElement(PICKER);
  if(!picker || !current()) return;
  const selector = '.selector-list-section-content .row[data-peer-id]';
  await waitForElement(selector, 100, 50, picker);
  for(const row of Array.from(picker.querySelectorAll<HTMLElement>(selector)).slice(0, count)) {
    if(!current() || !row.isConnected || picker.querySelector('.selector-multiselect-hidden')) return;
    simulateClickEvent(row);
  }
  if(!confirm) return;
  for(let i = 0; i < 50 && current(); ++i) {
    if(picker.isConnected && picker.querySelectorAll('.selector-user').length === count) {
      picker.querySelector<HTMLElement>(confirm)?.click();
      return;
    }
    await pause(20);
  }
}

async function openPollCountryPicker() {
  const [{openCreatePollPopup}, {default: HotReloadGuard}] = await Promise.all([
    import('@components/popups/createPoll'),
    import('@lib/solidjs/hotReloadGuardProvider')
  ]);
  openCreatePollPopup({isBroadcast: true, onSubmit: noop}, HotReloadGuard);
  await clickWhenShownTitled('.popup.active .row', 'NewPoll.LimitByCountry');
  await clickWhenShownTitled('.popup.active .row', 'NewPoll.AllowedCountries');
}

const pollSticker = {...stickerDocument, id: '991021'};
const track: MyDocument = {...audioDocument, type: 'audio', duration: 214};


const gifDocument: MyDocument = {
  _: 'document',
  pFlags: {},
  id: '9201',
  access_hash: '9201',
  file_reference: new Uint8Array(0),
  date: NOW - 3600,
  mime_type: 'video/mp4',
  size: 256 * 1024,
  thumbs: [],
  dc_id: 2,
  w: 320,
  h: 240,
  duration: 3,
  type: 'gif',
  supportsStreaming: true,
  attributes: [
    {_: 'documentAttributeAnimated'},
    {_: 'documentAttributeVideo', pFlags: {}, duration: 3, w: 320, h: 240}
  ]
} as MyDocument;

const imageWallPaper: WallPaper.wallPaper = {
  _: 'wallPaper',
  id: '701',
  pFlags: {},
  access_hash: '701',
  slug: 'sandbox-image-wallpaper',
  document: {
    _: 'document',
    pFlags: {},
    id: '701',
    access_hash: '701',
    file_reference: new Uint8Array(0),
    date: NOW,
    mime_type: 'image/jpeg',
    size: 10000,
    thumbs: [],
    dc_id: 2,
    attributes: [{_: 'documentAttributeImageSize', w: 800, h: 600}]
  },
  settings: {_: 'wallPaperSettings', pFlags: {}, background_color: 0x3f6e8c, intensity: 40}
};

async function forwardGiftLink(ctx: PopupStoryContext, recipient: 'private' | 'self') {
  const current = storyGuard();
  const {default: showGiftLinkPopup, shareGiftLink} = await import('@components/popups/giftLink');
  if(!current()) return;
  await showGiftLinkPopup('sandbox-slug', undefined, {
    _: 'payments.checkedGiftCode',
    pFlags: {via_giveaway: true},
    from_id: {_: 'peerChannel', channel_id: String(-ctx.peer('channel'))},
    date: NOW,
    days: 180,
    chats: [],
    users: []
  });
  await waitForElement('.popup.active', 100, 50);
  if(!current()) return;
  shareGiftLink('https://t.me/giftcode/sandbox-slug', false);
  const target = await waitForElement(`${PICKER} .chatlist-chat[data-peer-id="${ctx.peer(recipient)}"]`, 100, 50);
  if(target && current()) simulateClickEvent(target);
  await waitForElement('.toast.is-visible', 60, 50);
  return hideToast;
}

async function waitForMenuClosed() {
  for(let attempt = 0; attempt < 40 && document.querySelector('.btn-menu.active'); ++attempt) {
    await pause(30);
  }
  await pause(120);
}

async function openSpoilerMenu(count: number) {
  const current = storyGuard();
  await openMenuWhenShown(HEADER_MENU);
  if(!current()) return;
  await clickWhenShownTitled('.btn-menu.active .btn-menu-item', count === 1 ? 'EnablePhotoSpoiler' : 'Popup.Attach.EnableSpoilers');
  await waitForMenuClosed();
  // The menu decides whether to offer removal at open time, after every cover has been drawn.
  for(let i = 0; i < 100 && current(); ++i) {
    if(document.querySelectorAll('.popup.active .media-spoiler-container').length === count) break;
    await pause(50);
  }
  if(current()) await openMenuWhenShown(HEADER_MENU);
}

async function openContextMenuOn(element: HTMLElement) {
  const rect = element.getBoundingClientRect();
  element.dispatchEvent(new MouseEvent('contextmenu', {
    bubbles: true,
    cancelable: true,
    clientX: rect.left + rect.width / 2,
    clientY: rect.top + rect.height / 2
  }));
  await waitForMenu();
}

async function openViewerMenu() {
  const current = storyGuard();
  const row = await waitForElement('.popup.active .chatlist-chat', 100, 50);
  if(row && current()) await openContextMenuOn(row);
}

async function fileMenu(ctx: PopupStoryContext, move = false) {
  const current = storyGuard();
  const prev = Modes.a11y;
  Modes.a11y = true;
  try {
    if(!await openNewMedia(ctx, ['first', 'second', 'third'].map((name) => textFile(`${name}.txt`)), 'document')) return;
    await waitForElement('.popup.active .popup-item-document-more', 100, 50);
    const middle = document.querySelectorAll<HTMLElement>('.popup.active .popup-item-document-more')[1];
    if(middle && current()) {
      simulateClickEvent(middle);
      await waitForMenu();
      if(move && current()) {
        await clickWhenShownTitled('.btn-menu.active .btn-menu-item', 'Popup.Attach.MoveEarlier');
        await pause(150);
      }
    }
  } finally {
    Modes.a11y = prev;
  }
}

async function selectBan(ctx: PopupStoryContext) {
  const current = storyGuard();
  const {default: showDeleteMegagroupMessagesPopup} = await import('@components/popups/deleteMegagroupMessages');
  if(!current()) return;
  const popup = await popupOpenedBy(() => showDeleteMegagroupMessagesPopup({
    messages: [{...ctx.message('private'), peerId: ctx.peer('supergroup'), fromId: ctx.peer('private')}]
  }));
  await clickInPopup(popup!, 'input[id^="input-delete-fields-ban"]', current);
  if(current()) return popup;
}

async function requestLimit(ctx: PopupStoryContext, button: ButtonType.buttonTypeRequestPeer) {
  const current = storyGuard();
  const {default: selectRequestPeers} = await import('@components/popups/requestPeer');
  if(!current()) return;
  const picker = await popupOpenedBy(() => {
    void selectRequestPeers({button, requestingPeerId: ctx.peer('bot')}).catch(noop);
  });
  if(!picker) return;
  await waitForElement('.chatlist-chat', 100, 50, picker);
  if(!current()) return;
  const rows = picker.querySelectorAll<HTMLElement>('.chatlist-chat');
  rows[0]?.click();
  rows[1]?.click();
  await waitForElement('.toast', 60, 50);
  return hideToast;
}

defineStories('Composer & bots', [
  {
    id: 'newMedia/menu/captionBelowAndNoSpoiler',
    fixtureOnly: true,
    title: 'Attach a photo — caption above & spoiler on (menu shows CaptionBelow / DisablePhotoSpoiler)',
    open: async(ctx) => {
      if(!await openNewMedia(ctx, Promise.all([loadSandboxPhoto('sandbox-photo.jpg')]), 'media', {caption: 'A caption'})) return;
      await openMenuWhenShown(HEADER_MENU);
      await clickWhenShownTitled('.btn-menu.active .btn-menu-item', 'CaptionAbove');
      await waitForMenuClosed();
      await openSpoilerMenu(1);
    }
  },
  {
    id: 'newMedia/menu/ungroupedAndSpoilers',
    fixtureOnly: true,
    title: 'Attach photos — ungrouped & spoilers on (menu shows GroupMedia / RemoveSpoilers)',
    open: async(ctx) => {
      if(!await openNewMedia(ctx, makeSandboxPhotos('sandbox-photo', 2), 'media')) return;
      await openMenuWhenShown(HEADER_MENU);
      await clickWhenShownTitled('.btn-menu.active .btn-menu-item', 'Popup.Attach.UngroupMedia');
      await waitForMenuClosed();
      await pause(250);
      await openSpoilerMenu(2);
    }
  },
  {
    id: 'newMedia/menu/paidEdit',
    fixtureOnly: true,
    title: 'Attach paid photo — menu shows edit price',
    managers: {
      appProfileManager: {getChannelFull: () => ({_: 'channelFull', pFlags: {paid_media_allowed: true}})}
    },
    open: async(ctx) => {
      if(!await openNewMedia(ctx, Promise.all([loadSandboxPhoto('sandbox-photo.jpg')]), 'media', {peerId: ctx.peer('channel')})) return;
      await openMenuWhenShown(HEADER_MENU);
      await clickWhenShownTitled('.btn-menu.active .btn-menu-item', 'PaidMedia.Menu');
      await fillStoryInput('.popup.active input.input-field-input', '50');
      await clickWhenShownTitled('.popup.active .popup-footer-button', 'PaidMedia.Button');
      await pause(300);
      await openMenuWhenShown(HEADER_MENU);
    }
  },
  {
    id: 'newMedia/sendGif',
    fixtureOnly: true, // uses synthetic gifDocument
    title: 'Attach a GIF — send preview',
    open: async(ctx) => {
      await openNewMedia(ctx, [], 'media', {gifDoc: gifDocument});
    }
  },
  {
    id: 'newMedia/replaceGif',
    fixtureOnly: true, // uses synthetic gifDocument
    title: 'Replace a message with a GIF',
    open: async(ctx) => {
      await openNewMedia(ctx, [], 'media', {gifDoc: gifDocument, editMessage: true});
    }
  },
  {
    id: 'newMedia/fileActionsMenu',
    fixtureOnly: true, // uses synthetic text files and temporary a11y mode
    title: 'Attach files — per-file move menu open',
    open: (ctx) => fileMenu(ctx)
  },
  {
    id: 'newMedia/fileMoved',
    fixtureOnly: true, // uses synthetic text files and temporary a11y mode
    title: 'Attach files — item moved announcement',
    open: (ctx) => fileMenu(ctx, true)
  },
  {
    id: 'makePaid/edit',
    title: 'Paid media price — editing an existing price',
    open: async() => {
      const {default: showMakePaidPopup} = await import('@components/popups/makePaid');
      showMakePaidPopup(noop, 50);
    }
  },
  {
    id: 'checklist/edit',
    fixtureOnly: true,
    title: 'Edit a checklist',
    open: async(ctx) => {
      const {default: showChecklistPopup} = await import('@components/popups/checklist');
      const editMessage = {
        ...ctx.message('private'),
        media: {
          _: 'messageMediaToDo',
          pFlags: {},
          todo: {
            _: 'todoList',
            pFlags: {others_can_append: true, others_can_complete: true},
            title: {_: 'textWithEntities', text: 'Trip checklist', entities: []},
            list: [
              {_: 'todoItem', id: 1, title: {_: 'textWithEntities', text: 'Pack passport', entities: []}},
              {_: 'todoItem', id: 2, title: {_: 'textWithEntities', text: 'Book taxi', entities: []}}
            ]
          }
        } as MessageMedia.messageMediaToDo
      } as Message.message & {media: MessageMedia.messageMediaToDo};
      showChecklistPopup({chat: ctx.chat(), editMessage});
    }
  },
  {
    id: 'musicSearch/results',
    fixtureOnly: true,
    title: 'Music search — saved profile and global results',
    managers: {
      apiManager: {getAppConfig: () => ({...mockAppConfig, music_search_username: 'sandbox_bot'})},
      appSavedMusicManager: {getSavedMusic: () => ({documents: [track], count: 1})},
      appUsersManager: {resolveUsername: () => botUser},
      appInlineBotsManager: {
        getInlineResults: () => ({
          _: 'messages.botResults',
          pFlags: {},
          query_id: '1',
          results: [{
            _: 'botInlineMediaResult',
            id: 'res-1',
            type: 'audio',
            title: 'Sandbox Song',
            description: 'Sandbox Artist',
            document: {
              ...track,
              id: '9102',
              attributes: [{_: 'documentAttributeAudio', pFlags: {}, title: 'Sandbox Song', performer: 'Sandbox Artist', duration: 214}]
            },
            send_message: {_: 'botInlineMessageMediaAuto', pFlags: {}, message: ''}
          }],
          cache_time: 0,
          users: [] as any[]
        })
      }
    },
    open: async(ctx) => {
      const [{default: showMusicSearchPopup}, {default: player}, {default: rootScope}] = await Promise.all([
        import('@components/popups/musicSearch'),
        import('@components/appMediaPlaybackController'),
        import('@lib/rootScope')
      ]);
      // The standalone sandbox skips the signed-in boot that gives audio rows their player.
      if(!isLiveSession && !Reflect.has(player, 'container')) player.construct(rootScope.managers);
      showMusicSearchPopup({chat: makeSendingChat(ctx.chat())});
      await fillStoryInput('.popup.active input', 'sand');
      await waitForElement('.popup.active .search-super-item', 100, 50);
      await waitForPopupText('MusicSearch.Global');
    }
  }
]);

defineStories('Chat & moderation', [
  {
    id: 'deleteMegagroupMessages/communityBan',
    fixtureOnly: true,
    title: 'Delete & ban — community ban and restrict toggle',
    managers: {
      appCommunitiesManager: {
        getPeerLinkedCommunityId: () => 999001,
        hasRights: () => true
      },
      appProfileManager: {
        getChatFull: () => ({_: 'communityFull', id: 999001, linked_peers: [1, 2, 3]})
      }
    },
    open: async(ctx) => {
      const popup = await selectBan(ctx);
      if(!popup) return;
      popup.querySelector<HTMLInputElement>('input[id^="input-delete-fields-communityBan"]')?.click();
      await waitForText(popup, 'Community.BanFromCommunityInfo');
    }
  },
  {
    id: 'deleteMegagroupMessages/restrictOne',
    fixtureOnly: true, // clicks moderation checkboxes
    title: 'Delete & ban — restrict single member expanded',
    open: async(ctx) => {
      const popup = await selectBan(ctx);
      if(!popup) return;
      await clickWhenShownTitled('.popup.active .row', 'DeleteToggleRestrictUser');
      await waitForText(popup, 'DeleteToggleBanUser');
    }
  },
  {
    id: 'deleteMegagroupMessages/restrictSeveral',
    fixtureOnly: true, // clicks moderation checkboxes for several senders
    title: 'Delete & ban — restrict several members expanded',
    open: async(ctx) => {
      const {default: showDeleteMegagroupMessagesPopup} = await import('@components/popups/deleteMegagroupMessages');
      await showDeleteMegagroupMessagesPopup({
        messages: (['private', 'bot'] as const).map((kind, index) => ({
          ...ctx.message('private'),
          mid: ctx.mid('private') + index,
          peerId: ctx.peer('supergroup'),
          fromId: ctx.peer(kind)
        }))
      });
      // The parent row toggles its nested fields itself. A click on its input toggles twice.
      const ban = await waitForElement('.popup.active input[id^="input-delete-fields-ban"]');
      ban?.closest<HTMLElement>('.row')?.click();
      await clickWhenShownTitled('.popup.active .row', 'DeleteToggleRestrictUsers');
      await waitForPopupText('DeleteToggleBanUsers');
    }
  },
  {
    id: 'deleteMegagroupMessages/reaction',
    fixtureOnly: true, // synthetic reaction moderation entry
    title: 'Delete a member\'s reaction in a supergroup',
    open: async(ctx) => {
      const {default: showDeleteMegagroupMessagesPopup} = await import('@components/popups/deleteMegagroupMessages');
      await showDeleteMegagroupMessagesPopup({
        reaction: {
          message: {...ctx.message('private'), peerId: ctx.peer('supergroup')},
          participantPeerId: ctx.peer('private')
        }
      });
    }
  },
  {
    id: 'deleteMessages/basicGroup',
    fixtureOnly: true,
    title: 'Delete message in a basic group — delete for all option',
    managers: (ctx) => ({
      appMessagesManager: {
        getMessageByPeer: () => makeMessage({peerId: ctx.peer('group'), fromId: SELF_PEER_ID})
      }
    }),
    open: async(ctx) => {
      const {default: showDeleteMessagesPopup} = await import('@components/popups/deleteMessages');
      await showDeleteMessagesPopup(ctx.peer('group'), [ctx.mid('private')], ChatType.Chat);
    }
  },
  {
    id: 'sharedFolderInvite/selectAll',
    fixtureOnly: true,
    title: 'Shared folder invite — deselected (Select All shown)',
    managers: (ctx) => {
      const folder: DialogFilter.dialogFilterChatlist = {
        _: 'dialogFilterChatlist',
        pFlags: {has_my_invites: true},
        id: 10,
        title: {_: 'textWithEntities', text: 'Sandbox Folder', entities: []},
        pinned_peers: [],
        include_peers: [],
        includePeerIds: [ctx.peer('channel'), ctx.peer('supergroup')],
        pinnedPeerIds: []
      } as DialogFilter.dialogFilterChatlist;
      return {filtersStorage: {getFilter: () => folder}};
    },
    open: async(ctx) => {
      const {default: showSharedFolderInvitePopup} = await import('@components/popups/sharedFolderInvite');
      const invite: ChatlistsChatlistInvite.chatlistsChatlistInviteAlready = {
        _: 'chatlists.chatlistInviteAlready',
        filter_id: 10,
        missing_peers: [{_: 'peerChannel', channel_id: (-ctx.peer('supergroup')).toString()}],
        already_peers: [{_: 'peerChannel', channel_id: (-ctx.peer('channel')).toString()}],
        chats: [],
        users: []
      };
      await showSharedFolderInvitePopup({slug: 'sandbox-folder', chatlistInvite: invite});
      await clickWhenShownTitled('.popup.active .sidebar-left-section-name-right, .popup.active [data-text-link]', 'DeselectAll');
      await waitForPopupText('SelectAll');
    }
  },
  {
    id: 'communityPrivateChat/bot',
    title: 'Private community bot — message bot owner',
    open: async(ctx) => {
      const {default: showCommunityPrivateChat} = await import('@components/popups/communityPrivateChat');
      showCommunityPrivateChat({peerId: ctx.peer('bot'), requestedByPeerId: ctx.peer('private')});
    }
  },
  {
    id: 'ageVerification/defaultCountry',
    fixtureOnly: true, // overrides verify_age_country in appConfig
    title: 'Age verification — non-GB region text',
    managers: {
      apiManager: {getAppConfig: () => ({...mockAppConfig, verify_age_country: 'US'})}
    },
    open: async() => {
      const {showAgeVerificationPopup} = await import('@components/popups/ageVerification');
      await showAgeVerificationPopup({onVerify: noop});
    }
  },
  {
    id: 'stickers/archiveMenu',
    fixtureOnly: true,
    title: 'Sticker set — header menu with Archive action',
    managers: {
      appStickersManager: {
        getStickerSet: () => ({
          set: {
            _: 'stickerSet',
            pFlags: {},
            id: '8201',
            access_hash: '8201',
            title: 'Installed Stickers',
            short_name: 'sandbox_installed',
            count: 1,
            hash: 0,
            installed_date: NOW - 1000
          },
          documents: [stickerDocument],
          packs: [] as any[]
        })
      }
    },
    open: async() => {
      const {default: showStickersPopup} = await import('@components/popups/stickers');
      showStickersPopup({_: 'inputStickerSetShortName', short_name: 'sandbox_installed'});
      await openMenuWhenShown(HEADER_MENU);
    }
  },
  {
    id: 'channelsTooMuch/selected',
    fixtureOnly: true,
    title: 'Too many channels — one selected to leave',
    managers: (ctx) => ({
      appChatsManager: {
        getInactiveChannels: () => [{id: ctx.peer('channel').toChatId(), date: NOW - 86400 * 60}]
      }
    }),
    open: async() => {
      const {showChannelsTooMuchPopup} = await import('@components/popups/channelsTooMuch');
      void showChannelsTooMuchPopup().catch(noop);
      await clickWhenShown('.popup.active .chatlist-chat');
      await waitForPopupText('LeaveCommunities');
    }
  }
]);

defineStories('Stories', [
  {
    id: 'storiesStealthMode/ready',
    fixtureOnly: true, // forces Premium state
    title: 'Stories stealth mode — ready to enable',
    managers: {
      appStoriesManager: {getStealthMode: () => ({_: 'storiesStealthMode'})}
    },
    open: openStoriesStealthModeWithPremium
  },
  storyViewersStory({
    id: 'storyViewers/noContacts',
    title: 'Story viewers — no contacts viewed yet',
    views: 50,
    listed: [{_: 'view', peerId: videoChatUsers[0].id.toPeerId(false), date: tsNow(true) - 300}],
    afterOpen: async() => {
      await clickWhenShownTitled('.popup.active button, .popup.active [role="tab"]', 'Contacts');
      await waitForPopupText('NoContactsViewed');
    }
  }),
  storyViewersStory({
    id: 'storyViewers/channelEmpty',
    title: 'Story viewers — channel story with no reactions',
    peerKind: 'channel',
    views: 0,
    reactions: 0,
    listed: 0
  }),
  storyViewersStory({
    id: 'storyViewers/channelSortMenu',
    title: 'Story viewers — channel story sort menu',
    peerKind: 'channel',
    views: 50,
    reactions: 20,
    forwards: 12,
    listed: [{
      _: 'repost',
      peerId: CHANNEL_PEER_ID,
      date: tsNow(true) - 300,
      story: {
        ...storyItem,
        id: 7,
        pFlags: {},
        date: tsNow(true) - 300,
        expire_date: tsNow(true) + 86400,
        media: {_: 'messageMediaPhoto', pFlags: {}, photo}
      }
    }],
    sortMenu: true
  }),
  storyViewersStory({
    id: 'storyViewers/viewerMenuContact',
    title: 'Story viewers — contact viewer context menu',
    views: 5,
    listed: [{_: 'view', peerId: CONTACT_PEER_ID, date: tsNow(true) - 300}],
    afterOpen: openViewerMenu
  }),
  storyViewersStory({
    id: 'storyViewers/viewerMenuHidden',
    title: 'Story viewers — hidden viewer context menu',
    views: 5,
    listed: [{_: 'view', peerId: PREMIUM_PEER_ID, date: tsNow(true) - 300, blockedMyStoriesFrom: true}],
    afterOpen: openViewerMenu
  }),
  ...([
    ['excludeEveryone', 'exclude from everyone', 'public', 0],
    ['excludeContacts', 'exclude contacts', 'contacts', 1],
    ['selectContacts', 'select contacts', 'selected', 3]
  ] as const).map(([id, label, privacyType, index]) => ({
    id: `storySettings/${id}`,
    title: `Story settings — ${label} picker`,
    open: async() => {
      const current = storyGuard();
      const {default: showStorySettingsPopup} = await import('@components/popups/storySettings');
      if(!current()) return;
      showStorySettingsPopup({initial: {privacyType}, onSave: noop});
      const selector = '.popup.active .row-subtitle a.primary';
      await waitForElement(selector, 100, 50);
      if(current()) document.querySelectorAll<HTMLElement>(selector)[index]?.click();
    }
  })),
  {
    id: 'storySettings/hideFrom',
    title: 'Story settings — hide stories from picker',
    open: async(ctx) => {
      const {default: showStorySettingsPopup} = await import('@components/popups/storySettings');
      showStorySettingsPopup({initial: {hideFrom: [ctx.peer('private')]}, onSave: noop});
      await clickWhenShown('.popup.active .sidebar-left-section-caption a');
    }
  },
  {
    id: 'storySettings/saveError',
    fixtureOnly: true, // forces a rejected save
    title: 'Story settings — save error alert',
    open: async() => {
      const {default: showStorySettingsPopup} = await import('@components/popups/storySettings');
      showStorySettingsPopup({
        initial: {privacyType: 'public'},
        onSave: () => Promise.reject(new Error('save failed'))
      });
      await clickWhenShown('.popup.active .popup-footer-button');
      await waitForPopupText('StorySettingsSaveError');
    }
  }
]);

defineStories('Pickers', [
  {
    id: 'createPoll/singleAndMaxOptions',
    fixtureOnly: true, // fills all 10 options to reach NewPoll.MaxOptions
    title: 'New poll — single answer subtitle and max options reached',
    open: async() => {
      const current = storyGuard();
      const [{openCreatePollPopup}, {default: HotReloadGuard}] = await Promise.all([
        import('@components/popups/createPoll'),
        import('@lib/solidjs/hotReloadGuardProvider')
      ]);
      const popup = await popupOpenedBy(() => openCreatePollPopup({onSubmit: noop}, HotReloadGuard), '.popup.active');
      if(!popup || !current()) return;
      await clickWhenShownTitled('.popup.active .row', 'NewPoll.AllowMultipleAnswers');
      await waitForElement('[contenteditable="true"]', 100, 50, popup);
      // Poll options start after question + description fields; each filled option appends the next row up to poll_answers_max
      for(let i = 0; i < 10; ++i) {
        const target = popup.querySelectorAll<HTMLElement>('[contenteditable="true"]')[2 + i];
        if(!target || !current()) break;
        target.focus();
        document.execCommand('insertText', false, `Option ${i + 1}`);
        await pause(40);
      }
      if(!current()) return;
      await waitForText(popup, 'NewPoll.MaxOptions');
      // where the focused fields leave the scroll depends on how fast the options came
      const text = I18n.format('NewPoll.MaxOptions', true);
      Array.from(popup.querySelectorAll('.i18n')).find((element) => element.textContent === text)?.scrollIntoView({block: 'center', behavior: 'instant'});
    }
  },
  {
    id: 'createPoll/countriesSelected',
    fixtureOnly: true, // automatically confirms the picker with synthetic selections
    title: 'New poll in a channel — 2 allowed countries chosen',
    open: async() => {
      await openPollCountryPicker();
      await pickRows(2);
      // * the row unfolds as the picker goes: scrolled to before that, it would not stay in the middle
      await waitForPopupText('NewPoll.CountriesCount');
      const label = I18n.format('NewPoll.AllowedCountries', true);
      Array.from(document.querySelectorAll('.popup.active .row')).find((row) => row.textContent.includes(label))?.scrollIntoView({block: 'center', behavior: 'instant'});
    }
  },
  {
    id: 'createPoll/countriesLimitToast',
    fixtureOnly: true, // the number of rows pressed depends on the mock app config
    title: 'New poll — country selection limit warning',
    open: async() => {
      await openPollCountryPicker();
      await pickRows(mockAppConfig.poll_countries_max! + 1, null);
      await waitForElement('.toast.is-visible');
      return () => hideToast();
    }
  },
  {
    id: 'createPoll/stickerMenu',
    fixtureOnly: true,
    title: 'New poll — attached sticker menu (Replace Sticker)',
    managers: {
      appStickersManager: {
        getRecentStickersStickers: () => [pollSticker],
        getFavedStickersStickers: (): MyDocument[] => [],
        getAllStickers: () => ({_: 'messages.allStickers', hash: 0, sets: [] as any[]})
      },
      appMessagesManager: {getEmojiGroups: () => ({_: 'messages.emojiGroups', hash: 0, groups: [] as any[]})},
      appDocsManager: {getDoc: () => pollSticker}
    },
    open: async(ctx) => {
      const [{openCreatePollPopup}, {default: HotReloadGuard, hotReloadGuard}] = await Promise.all([
        import('@components/popups/createPoll'),
        import('@lib/solidjs/hotReloadGuardProvider')
      ]);
      seedMirror('thumbs', 'document' + pollSticker.id, {'': {type: '', downloaded: pollSticker.size, url: 'assets/img/emoji/1f381.png'}});
      openCreatePollPopup({supportedMediaTypes: ['sticker'], onSubmit: noop}, HotReloadGuard);
      await waitForElement('.popup.active [contenteditable="true"]', 100, 50);
      const fields = Array.from(document.querySelectorAll<HTMLElement>('.popup.active [contenteditable="true"]'));
      const firstOption = fields[2];
      if(firstOption) {
        firstOption.focus();
        document.execCommand('insertText', false, 'First option');
      }
      await pause(120);
      // Even a standalone sticker dropdown reads the active chat's input for its group set and selection.
      const {appImManager} = hotReloadGuard;
      const chat = !isLiveSession && !appImManager.chat && ctx.chat();
      if(chat) appImManager.chats.push(chat);
      try {
        await clickWhenShown(`.popup.active button[aria-label="${CSS.escape(I18n.format('Chat.Input.Attach', true))}"]`);
        await clickWhenShown(`.emoji-dropdown .super-sticker[data-doc-id="${pollSticker.id}"]`);
        await clickWhenShown(`.popup.active .media-sticker-wrapper[data-doc-id="${pollSticker.id}"]`);
        await waitForMenu();
      } finally {
        if(chat && appImManager.chat === chat) appImManager.chats.pop();
      }
    }
  },
  {
    id: 'datePicker/pollEndTodayMinTime',
    fixtureOnly: true, // synthetic future minTimeDate
    title: 'Date picker — poll end today with min time warning',
    open: async() => {
      const {default: showDatePickerPopup} = await import('@components/popups/datePicker');
      // * noon by the picker's clock: an hour on is still today whenever the story is opened
      const now = new Date();
      now.setHours(12, 0, 0, 0);
      const minTimeDate = new Date(now.getTime() + 60 * 60 * 1000);
      const minDate = new Date(now);
      minDate.setHours(0, 0, 0, 0);
      const maxDate = new Date(minDate);
      maxDate.setDate(maxDate.getDate() + 30);
      showDatePickerPopup({
        initDate: new Date(now),
        now: () => now.getTime(),
        minDate,
        maxDate,
        minTimeDate,
        withTime: true,
        sendTodayLangKey: 'NewPoll.EndToday',
        sendDateLangKey: 'NewPoll.EndDate',
        minSendDateLangKey: 'NewPoll.MinEndTime',
        onPick: noop
      });
    }
  },
  {
    id: 'datePicker/pollEndFutureDate',
    fixtureOnly: true, // synthetic future date
    title: 'Date picker — poll end on another date',
    open: async() => {
      const {default: showDatePickerPopup} = await import('@components/popups/datePicker');
      const tomorrow = new Date();
      tomorrow.setDate(tomorrow.getDate() + 1);
      const minDate = new Date();
      minDate.setHours(0, 0, 0, 0);
      const maxDate = new Date(minDate);
      maxDate.setDate(maxDate.getDate() + 30);
      showDatePickerPopup({
        initDate: tomorrow,
        minDate,
        maxDate,
        withTime: true,
        sendTodayLangKey: 'NewPoll.EndToday',
        sendDateLangKey: 'NewPoll.EndDate',
        onPick: noop
      });
    }
  },
  {
    id: 'datePicker/suggestedMinTime',
    fixtureOnly: true, // synthetic future minTimeDate
    title: 'Date picker — suggested post minimum publish time',
    open: async() => {
      const {default: showDatePickerPopup} = await import('@components/popups/datePicker');
      const now = new Date();
      const minTimeDate = new Date(now.getTime() + 60 * 60 * 1000);
      const minDate = new Date(now);
      minDate.setHours(0, 0, 0, 0);
      showDatePickerPopup({
        initDate: new Date(now.getTime()),
        minDate,
        minTimeDate,
        withTime: true,
        onPick: noop
      });
    }
  },
  {
    id: 'datePicker/multiSelect',
    fixtureOnly: true, // selects two days in the calendar
    title: 'Date picker — multiple days selected',
    open: async() => {
      const {default: showDatePickerPopup} = await import('@components/popups/datePicker');
      const initDate = new Date();
      initDate.setDate(10);
      showDatePickerPopup({
        initDate,
        multiSelect: true,
        onPick: noop,
        onPickRange: noop
      });
      await waitForElement('.popup.active .date-picker-month-date:not(:disabled)', 100, 50);
      const days = document.querySelectorAll<HTMLElement>('.popup.active .date-picker-month-date:not(:disabled)');
      days[2]?.click();
      days[5]?.click();
      await waitForPopupText('Calendar.SelectedDays');
    }
  },
  {
    id: 'forward/shareAtTime',
    title: 'Forward — share video at timestamp',
    open: async(ctx) => {
      const {default: showForwardPopup} = await import('@components/popups/forward');
      showForwardPopup({[ctx.peer('private')]: [ctx.mid('private')]}, undefined, undefined, undefined, undefined, 95);
    }
  },
  {
    id: 'forward/manyChatsToast',
    fixtureOnly: true, // opens over starGiftInfo so a popup stays active while the forward toast shows
    title: 'Forward — forwarded to many chats toast',
    managers: {
      appMessagesManager: {forwardMessages: () => true}
    },
    open: async(ctx) => {
      const current = storyGuard();
      const {default: showStarGiftInfoPopup} = await import('@components/popups/starGiftInfo');
      if(!current()) return;
      const gift = await popupOpenedBy(() => {showStarGiftInfoPopup({gift: ctx.uniqueGift()});}, '.popup.active');
      if(!gift || !current()) return;
      const picker = await openMultiForward(ctx, current);
      if(!picker) return;
      await pickRows(4, '.simple-message-input-confirm', picker, current);
      await waitForElement('.toast.is-visible');
      return () => hideToast();
    }
  },
  {
    id: 'requestPeer/usersLimit',
    fixtureOnly: true, // drives limit toast on synthetic button
    title: 'Request peers — users limit reached',
    open: (ctx) => requestLimit(ctx, {
      _: 'buttonTypeRequestPeer', button_id: 1, max_quantity: 1, peer_type: {_: 'requestPeerTypeUser'}
    })
  },
  {
    id: 'requestPeer/channelsLimit',
    fixtureOnly: true,
    title: 'Request peers — channels limit reached',
    managers: {
      dialogsStorage: {
        getDialogs: () => ({
          dialogs: [
            {_: 'dialog', peerId: CHANNEL_PEER_ID},
            {_: 'dialog', peerId: (888099).toPeerId(true)}
          ],
          count: 2,
          isEnd: true
        })
      },
      appPeersManager: {
        getPeer: (peerId: PeerId) => peerId === (888099).toPeerId(true) ?
          {...channelChat, id: 888099, title: 'Second Channel'} :
          channelChat
      }
    },
    open: async(ctx) => {
      const secondPeerId = (888099).toPeerId(true);
      seedMirror('peers', String(secondPeerId), {...channelChat, id: 888099, title: 'Second Channel'});
      return requestLimit(ctx, {
        _: 'buttonTypeRequestPeer', button_id: 2, max_quantity: 1, peer_type: {_: 'requestPeerTypeBroadcast', pFlags: {}}
      });
    }
  }
]);

defineStories('Rich editor', [
  {
    id: 'richEditor/buttonUserNoUser',
    fixtureOnly: true, // clicks Save without picking a user to show the validation alert
    title: 'Add a button — user action without a user chosen',
    open: async() => {
      const {default: showRichButtonPopup} = await import('@components/popups/richButton');
      void showRichButtonPopup({button: {text: 'Open profile', action: 'userProfile'}}).catch(noop);
      await clickWhenShown('.popup.active .popup-footer-button');
      await waitForPopupText('Chat.Input.Editor.Button.NoUser');
    }
  },
  {
    id: 'richEditor/editLink',
    title: 'Edit a link',
    open: async() => {
      const {default: showCreateLinkPopup} = await import('@components/popups/createLink');
      void showCreateLinkPopup({editing: true, text: 'Telegram', url: 'https://telegram.org'}).catch(noop);
    }
  },
  {
    id: 'richEditor/editLocation',
    title: 'Edit a map',
    open: async() => {
      const {default: showRichMessageLocationPicker} = await import('@components/popups/richMessageLocation');
      void showRichMessageLocationPicker({
        editing: true,
        map: {latitude: 48.8566, longitude: 2.3522, caption: 'Paris'}
      }).catch(noop);
    }
  }
]);

defineStories('Chat wallpaper', [
  {
    id: 'chatWallPaperPreview/imageNight',
    fixtureOnly: true, // uses synthetic imageWallPaper
    title: 'Chat wallpaper preview — image in night mode (blur & dimming)',
    open: async(ctx) => {
      const {default: showChatWallPaperPreviewPopup} = await import('@components/popups/chatWallPaperPreview');
      showChatWallPaperPreviewPopup({peerId: ctx.peer('private'), wallPaper: imageWallPaper});
      const darkBtn = await waitForElement('.popup.active .popup-header button[aria-pressed="false"]', 100, 50);
      darkBtn?.click();
      await waitForPopupText('WallpaperDimming');
    }
  }
]);

defineStories('Boosts & invites', [
  {
    id: 'reassignBoost/cooldown',
    fixtureOnly: true,
    title: 'Reassign boost — slot on cooldown',
    open: async(ctx) => {
      const {default: showReassignBoostPopup} = await import('@components/popups/reassignBoost');
      const myBoosts: PremiumMyBoosts = {
        _: 'premium.myBoosts',
        my_boosts: [{
          _: 'myBoost',
          slot: 1,
          peer: {_: 'peerChannel', channel_id: (-ctx.peer('supergroup')).toString()},
          date: tsNow(true) - 3600,
          expires: tsNow(true) + 86400 * 30,
          cooldown_until_date: tsNow(true) + 3600 * 12
        }],
        chats: [],
        users: []
      };
      await showReassignBoostPopup(ctx.peer('channel'), myBoosts, mockAppConfig);
    }
  },
  {
    id: 'reassignBoost/reassigned',
    fixtureOnly: true, // opens over boost popup so a popup stays active while the reassigned toast shows
    title: 'Reassign boost — reassigned toast',
    managers: {
      appBoostsManager: {applyBoost: () => true}
    },
    open: async(ctx) => {
      const current = storyGuard();
      const [{default: showBoostPopup}, {default: showReassignBoostPopup}] = await Promise.all([
        import('@components/popups/boost'),
        import('@components/popups/reassignBoost')
      ]);
      if(!current()) return;
      const boost = await popupOpenedBy(() => showBoostPopup(ctx.peer('channel')), '.popup-boost.active');
      if(!boost || !current()) return;
      const myBoosts: PremiumMyBoosts = {
        _: 'premium.myBoosts',
        my_boosts: [{
          _: 'myBoost',
          slot: 1,
          peer: {_: 'peerChannel', channel_id: (-ctx.peer('supergroup')).toString()},
          date: tsNow(true) - 86400 * 2,
          expires: tsNow(true) + 86400 * 30
        }],
        chats: [],
        users: []
      };
      const reassign = await popupOpenedBy(() => showReassignBoostPopup(ctx.peer('channel'), myBoosts, mockAppConfig), '.popup-boost.active');
      if(!reassign || !current()) return;
      await clickInPopup(reassign, '.chatlist-chat', current);
      await clickInPopup(reassign, '.popup-footer-button:not(:disabled)', current);
      await waitForElement('.toast', 60, 50);
      return () => hideToast();
    }
  },
  {
    id: 'boostsViaGifts/countriesSelected',
    fixtureOnly: true,
    title: 'Boosts via gifts — 2 countries chosen',
    managers: {
      appPaymentsManager: {
        getPremiumGiftCodeOptions: () => premiumGiftOptions,
        getStarsGiveawayOptions: () => starsGiveawayOptions
      }
    },
    open: async(ctx) => {
      const {default: showBoostsViaGiftsPopup} = await import('@components/popups/boostsViaGifts');
      await showBoostsViaGiftsPopup(ctx.peer('channel'));
      await clickWhenShownTitled('.popup.active .row', 'BoostingFromAllCountries');
      await pickRows(2);
    }
  },
  {
    id: 'boostsViaGifts/threeRecipients',
    fixtureOnly: true,
    title: 'Boosts via gifts — 3 specific recipients chosen',
    managers: {
      appPaymentsManager: {
        getPremiumGiftCodeOptions: () => premiumGiftOptions.flatMap((o) => [o, {...o, users: 3, amount: Number(o.amount) * 3}]),
        getStarsGiveawayOptions: () => starsGiveawayOptions
      },
      appProfileManager: {
        getParticipants: () => ({
          _: 'channels.channelParticipants',
          count: 3,
          participants: [
            {_: 'channelParticipant', user_id: CONTACT_PEER_ID.toUserId(), date: NOW},
            {_: 'channelParticipant', user_id: PREMIUM_PEER_ID.toUserId(), date: NOW},
            {_: 'channelParticipant', user_id: videoChatUsers[0].id, date: NOW}
          ],
          chats: [] as any[],
          users: [] as any[]
        })
      }
    },
    open: async(ctx) => {
      const {default: showBoostsViaGiftsPopup} = await import('@components/popups/boostsViaGifts');
      await showBoostsViaGiftsPopup(ctx.peer('channel'));
      await clickWhenShown('.popup.active .popup-boosts-specific input');
      await pickRows(3);
    }
  },
  {
    id: 'giftLink/forwardedToPeer',
    fixtureOnly: true, // drives share-to-peer toast over the gift link popup
    managers: {
      appMessagesManager: {sendText: () => true}
    },
    title: 'Gift link — forwarded to a peer toast',
    open: (ctx) => forwardGiftLink(ctx, 'private')
  },
  {
    id: 'giftLink/forwardedToSaved',
    fixtureOnly: true, // drives share-to-saved toast over the gift link popup
    managers: {
      appMessagesManager: {sendText: () => true}
    },
    title: 'Gift link — forwarded to Saved Messages toast',
    open: (ctx) => forwardGiftLink(ctx, 'self')
  }
]);

async function showToneToast(ctx: PopupStoryContext, action: 'add' | 'remove' | 'error') {
  const current = storyGuard();
  const [{default: showCreateTonePopup}, {default: showViewTonePopup}, {default: HotReloadGuard}] = await Promise.all([
    import('@components/popups/aiEditorPopup/createTonePopup'),
    import('@components/popups/aiEditorPopup/viewTonePopup'),
    import('@lib/solidjs/hotReloadGuardProvider')
  ]);
  if(!current()) return;
  // A successful save dismisses the viewer; the toast stays over the underlying editor.
  if(action !== 'error') {
    await popupOpenedBy(() => showCreateTonePopup({HotReloadGuard, onSubmit: async() => {}}));
  }
  if(!current()) return;
  const popup = await popupOpenedBy(() => showViewTonePopup({
    HotReloadGuard,
    isSaved: action === 'remove',
    savedTones: 1,
    tone: {
      _: 'aiComposeTone',
      pFlags: {},
      id: '3',
      title: 'Formal',
      prompt: 'Rewrite formally.',
      access_hash: '3',
      slug: 'SandboxFormal',
      author_id: ctx.peer('private')
    }
  }));
  await clickInPopup(popup!, '.popup-footer-button:not(:disabled)', current);
  await waitForElement('.toast.is-visible', 60, 50);
  return hideToast;
}

defineStories('AI editor', [
  ...(['create', 'edit'] as const).map((mode) => ({
    id: `aiTone/${mode}Error`,
    fixtureOnly: true,
    title: `AI editor — ${mode} style error toast`,
    managers: {
      appEmojiManager: {
        getCustomEmojiDocument: () => stickerDocument,
        getCachedCustomEmojiDocuments: () => [stickerDocument]
      }
    },
    open: async() => {
      const current = storyGuard();
      const [{default: showCreateTonePopup}, {default: HotReloadGuard}] = await Promise.all([
        import('@components/popups/aiEditorPopup/createTonePopup'),
        import('@lib/solidjs/hotReloadGuardProvider')
      ]);
      if(!current()) return;
      const edit = mode === 'edit';
      const popup = await popupOpenedBy(() => {
        showCreateTonePopup({
          HotReloadGuard,
          ...(edit ? {
            titleLangKey: 'AiEditor.NewStyle.TitleEdit',
            submitLangKey: 'Save',
            errorLangKey: 'AiEditor.NewStyle.ErrorEdit'
          } as const : {}),
          initialValues: {title: edit ? 'Pirate' : 'Old', prompt: edit ? 'Rewrite as a pirate.' : 'Rewrite politely.', emojiId: stickerDocument.id},
          onSubmit: () => Promise.reject(new Error('failed'))
        });
      }, '.popup.active');
      if(!popup) return;
      await fillStoryInput('input', edit ? 'Captain' : 'Friendly', popup, current);
      await clickInPopup(popup, '.popup-footer-button:not(:disabled)', current);
      await waitForElement('.toast', 60, 50);
      return hideToast;
    }
  })),
  {
    id: 'aiTone/viewAddError',
    fixtureOnly: true, // forces a rejected saveTone toast
    title: 'AI editor — add style error toast',
    managers: {
      aiTonesManager: {saveTone: () => Promise.reject(new Error('failed'))}
    },
    open: (ctx) => showToneToast(ctx, 'error')
  },
  {
    id: 'aiTone/viewAdded',
    fixtureOnly: true, // opens over createTonePopup so a popup stays active while the added toast shows
    title: 'AI editor — style added toast',
    managers: {
      aiTonesManager: {saveTone: () => true}
    },
    open: (ctx) => showToneToast(ctx, 'add')
  },
  {
    id: 'aiTone/viewRemoved',
    fixtureOnly: true, // opens over createTonePopup so a popup stays active while the removed toast shows
    title: 'AI editor — style removed toast',
    managers: {
      aiTonesManager: {saveTone: () => true}
    },
    open: (ctx) => showToneToast(ctx, 'remove')
  }
]);

defineStories('AI agent', [
  {
    id: 'agentConnect/invalidRefused',
    fixtureOnly: true, // drives the delayed validation error state
    title: 'Connect API Key — invalid key error shown',
    open: async(ctx) => {
      const popup = await popupOpenedBy(() => getStory('agentConnect/invalid')!.open(ctx));
      if(popup) await waitForText(popup, 'AgentConnect.KeyInvalid');
    }
  }
]);

if(import.meta.hot) import.meta.hot.accept();
