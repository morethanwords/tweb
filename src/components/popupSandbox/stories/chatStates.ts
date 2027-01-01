import type {ChatlistsChatlistInvite, DialogFilter, ReportResult} from '@layer';
import {defineScreenshotStories as defineStories, PopupStory} from '../registry';
import type {PopupStoryContext} from '../context';
import noop from '@helpers/noop';
import {clickWhenShown, clickWhenShownTitled} from '../waitForElement';
import {animatedStickerDocument, stickerDocument} from '../fixtures';

const emojiSet = (id: string, installed: boolean) => ({
  _: 'stickerSet' as const,
  pFlags: {emojis: true as const},
  id,
  access_hash: id,
  title: installed ? 'Sandbox Emoji' : 'More Sandbox Emoji',
  short_name: 'sandbox_emoji_' + id,
  count: 24,
  hash: 0,
  installed_date: installed ? 1700000000 : undefined
});

const emojiSetStories = ([
  ['stickers/emojiSet', 'Custom emoji set preview', ['8101']],
  ['stickers/emojiSets', 'Several custom emoji sets, one of them added', ['8101', '8102']]
] as const).map(([id, title, setIds]): Omit<PopupStory, 'group'> => ({
  id,
  title,
  fixtureOnly: true,
  managers: {
    appStickersManager: {
      getStickerSet: (input: {short_name: string}) => {
        const setId = input.short_name.split('_').pop();
        return {set: emojiSet(setId!, setId === '8102'), documents: [stickerDocument], packs: []};
      }
    },
    appEmojiManager: {getCachedCustomEmojiDocuments: (docIds: DocId[]) => docIds.map(() => stickerDocument)}
  },
  open: async() => {
    const {default: showStickersPopup} = await import('@components/popups/stickers');
    const inputs = setIds.map((setId) => ({_: 'inputStickerSetShortName' as const, short_name: 'sandbox_emoji_' + setId}));
    // * no composer: over a signed-in chat a pick would go into its draft
    showStickersPopup(inputs.length > 1 ? inputs : inputs[0], true, null);
  }
}));

const FOLDER_ID = 10;

const folderPeers = (ctx: PopupStoryContext) => [
  {_: 'peerChannel' as const, channel_id: (-ctx.peer('channel')).toString()},
  {_: 'peerChannel' as const, channel_id: (-ctx.peer('supergroup')).toString()}
];

const sandboxFolder = (ctx: PopupStoryContext): DialogFilter.dialogFilterChatlist => ({
  _: 'dialogFilterChatlist',
  pFlags: {has_my_invites: true},
  id: FOLDER_ID,
  title: {_: 'textWithEntities', text: 'Sandbox Folder', entities: []},
  pinned_peers: [],
  include_peers: [],
  includePeerIds: [ctx.peer('channel'), ctx.peer('supergroup')],
  pinnedPeerIds: []
} as DialogFilter.dialogFilterChatlist);

const alreadyInvite = (ctx: PopupStoryContext, missing: boolean): ChatlistsChatlistInvite.chatlistsChatlistInviteAlready => {
  const [channel, supergroup] = folderPeers(ctx);
  return {
    _: 'chatlists.chatlistInviteAlready',
    filter_id: FOLDER_ID,
    missing_peers: missing ? [supergroup] : [],
    already_peers: missing ? [channel] : [channel, supergroup],
    chats: [],
    users: []
  };
};

const sharedFolderStories = ([
  ['add', 'Shared folder invite — new chats for a folder you have', {missing: true}],
  ['already', 'Shared folder invite — all its chats are yours', {missing: false}],
  ['remove', 'Leave a shared folder', {deleting: true}]
] as const).map(([state, title, options]): Omit<PopupStory, 'group'> => ({
  id: `sharedFolderInvite/${state}`,
  title,
  fixtureOnly: true,
  managers: (ctx) => ({
    filtersStorage: {
      getFilter: () => sandboxFolder(ctx),
      getLeaveChatlistSuggestions: () => folderPeers(ctx)
    }
  }),
  open: async(ctx) => {
    const {default: showSharedFolderInvitePopup} = await import('@components/popups/sharedFolderInvite');
    if('deleting' in options) {
      showSharedFolderInvitePopup({filter: sandboxFolder(ctx), deleting: true});
    } else {
      showSharedFolderInvitePopup({slug: 'sandbox-folder', chatlistInvite: alreadyInvite(ctx, options.missing)});
    }
  }
}));

const commentStep = (optional: boolean): ReportResult.reportResultAddComment => ({
  _: 'reportResultAddComment',
  pFlags: optional ? {optional: true} : {},
  option: new Uint8Array([3])
});

const reportStories: Array<Omit<PopupStory, 'group'>> = [
  {
    id: 'report/ad',
    title: 'Report a sponsored message',
    fixtureOnly: true,
    open: async() => {
      const {default: showReportAdPopup} = await import('@components/popups/reportAd');
      showReportAdPopup('ad', () => Promise.resolve({
        _: 'channels.sponsoredMessageReportResultChooseOption',
        title: 'Why are you reporting this ad?',
        options: [
          {_: 'sponsoredMessageReportOption', text: 'I don\'t like it', option: new Uint8Array([1])},
          {_: 'sponsoredMessageReportOption', text: 'Illegal content', option: new Uint8Array([2])}
        ]
      }));
    }
  },
  ...([false, true]).map((optional): Omit<PopupStory, 'group'> => ({
    id: optional ? 'report/commentOptional' : 'report/comment',
    title: optional ? 'Report a message — a comment can be added' : 'Report a message — a comment is needed',
    fixtureOnly: true,
    managers: {appStickersManager: {getAnimatedEmojiSticker: () => animatedStickerDocument}},
    open: async() => {
      const {default: showReportAdPopup} = await import('@components/popups/reportAd');
      showReportAdPopup('message', () => Promise.resolve(commentStep(optional)), undefined, undefined, {option: new Uint8Array([3])});
    }
  }))
];

const birthdayStories: Array<Omit<PopupStory, 'group'>> = [
  {
    id: 'birthday/contactsOnly',
    title: 'Set your birthday — shown to contacts only',
    managers: {
      appPrivacyManager: {getPrivacy: () => [{_: 'privacyValueAllowContacts'}, {_: 'privacyValueDisallowAll'}]}
    },
    open: async() => {
      const {default: showBirthdayPopup} = await import('@components/popups/birthday');
      await showBirthdayPopup({onSave: () => true});
    }
  },
  {
    id: 'birthday/edit',
    title: 'Change your birthday — from the profile',
    fixtureOnly: true,
    open: async() => {
      const {default: showBirthdayPopup} = await import('@components/popups/birthday');
      await showBirthdayPopup({initialDate: {_: 'birthday', day: 12, month: 4, year: 1995}, fromProfile: true, onSave: () => true});
    }
  },
  {
    id: 'birthday/suggest',
    title: 'Suggest a birthday to a contact',
    open: async(ctx) => {
      const {default: showBirthdayPopup} = await import('@components/popups/birthday');
      await showBirthdayPopup({suggestForPeer: ctx.peer('private'), onSave: () => true});
    }
  },
  {
    id: 'birthday/fromSuggestion',
    title: 'Set a birthday a contact suggested',
    fixtureOnly: true,
    open: async() => {
      const {default: showBirthdayPopup} = await import('@components/popups/birthday');
      await showBirthdayPopup({initialDate: {_: 'birthday', day: 12, month: 4, year: 1995}, fromSuggestion: true, onSave: () => true});
    }
  }
];

const joinRequestStories = ([true, false]).map((broadcast): Omit<PopupStory, 'group'> => ({
  id: broadcast ? 'joinChatInvite/requestChannel' : 'joinChatInvite/requestGroup',
  title: broadcast ? 'Ask to join a channel by invite link' : 'Ask to join a group by invite link',
  fixtureOnly: true,
  open: async() => {
    const {default: showJoinChatInvitePopup} = await import('@components/popups/joinChatInvite');
    showJoinChatInvitePopup('sandbox-hash', {
      _: 'chatInvite',
      pFlags: broadcast ? {channel: true, broadcast: true, request_needed: true} : {megagroup: true, request_needed: true},
      title: broadcast ? 'Sandbox Private Channel' : 'Sandbox Private Group',
      about: 'Admins approve every new member',
      photo: {_: 'photoEmpty', id: '0'},
      participants_count: 1200,
      color: 0
    });
  }
}));

const severalSenders: Omit<PopupStory, 'group'> = {
  id: 'deleteMegagroupMessages/several',
  title: 'Delete & ban — messages of several members',
  fixtureOnly: true,
  open: async(ctx) => {
    const {default: showDeleteMegagroupMessagesPopup} = await import('@components/popups/deleteMegagroupMessages');
    showDeleteMegagroupMessagesPopup({
      messages: (['private', 'bot'] as const).map((kind, index) => ({
        ...ctx.message('private'),
        mid: ctx.mid('private') + index,
        peerId: ctx.peer('supergroup'),
        fromId: ctx.peer(kind)
      }))
    });
  }
};

const createBotStories = ([
  ['empty', 'no username yet', '', 'available'],
  ['available', 'the username is free', 'sandbox_helper', 'available'],
  ['taken', 'the username is taken', 'sandbox_helper', 'taken'],
  ['refused', 'the server refuses the username', 'sandbox_helper', 'invalid'],
  ['checkFailed', 'the check fails', 'sandbox_helper', 'error'],
  ['tooShort', 'the username is too short, even with the ending put after it', 's', 'available'],
  ['tooLong', 'the username is too long', 'sandbox_helper_with_a_name_far_too_long', 'available'],
  ['startsWithDigit', 'the username starts with a digit', '1sandbox_helper', 'available'],
  ['badCharacters', 'the username has a character it cannot', 'sandbox-helper', 'available']
] as const).map(([state, what, username, answer]): Omit<PopupStory, 'group'> => ({
  id: `createBot/${state}`,
  title: `Create a bot — ${what}`,
  managers: {
    appBotsManager: {checkUsername: () => answer}
  },
  open: async(ctx) => {
    const [{default: showCreateBotPopup}, {default: HotReloadGuard}, {default: pause}] = await Promise.all([
      import('@components/popups/createBot'),
      import('@lib/solidjs/hotReloadGuardProvider'),
      import('@helpers/schedulers/pause')
    ]);

    showCreateBotPopup({
      HotReloadGuard,
      requestingPeerId: ctx.peer('bot'),
      suggestedBotName: 'Sandbox Helper',
      suggestedUsername: username,
      onCreate: () => true
    });
    // The popup checks a username half a second after it settles
    await pause(800);
  }
}));

defineStories('Chat & moderation', [
  {
    id: 'contactDetails/phones',
    title: 'Shared contact — main, home and other phones',
    fixtureOnly: true, // a made-up card: live would present it as the account's
    open: async() => {
      const [{default: showContactDetailsPopup}, {default: parseVcard}] = await Promise.all([
        import('@components/popups/contactDetails'),
        import('@helpers/parseVcard')
      ]);
      showContactDetailsPopup(parseVcard([
        'BEGIN:VCARD',
        'VERSION:3.0',
        'N:Appleseed;Jane;;;',
        'TEL;TYPE=PREF:+1 555 010 0200',
        'TEL;TYPE=HOME:+1 555 010 0201',
        'TEL;TYPE=OTHER:+1 555 010 0202',
        'URL;TYPE=WORK:https://example.org/jane',
        'END:VCARD'
      ].join('\r\n')));
    }
  },
  ...createBotStories,
  ...sharedFolderStories,
  ...reportStories,
  ...birthdayStories,
  ...emojiSetStories,
  ...joinRequestStories,
  severalSenders
]);

defineStories('Pickers', [
  {
    id: 'pickUser/reply',
    title: 'Reply in another chat — pick it',
    open: async() => {
      const {showReplyPickerPopup} = await import('@components/popups/pickUser');
      showReplyPickerPopup().catch(noop);
    }
  },
  {
    id: 'createPoll/channel',
    title: 'New poll in a channel — limited by country and time',
    open: async() => {
      const [{openCreatePollPopup}, {default: HotReloadGuard}] = await Promise.all([
        import('@components/popups/createPoll'),
        import('@lib/solidjs/hotReloadGuardProvider')
      ]);

      openCreatePollPopup({isBroadcast: true, onSubmit: noop}, HotReloadGuard);
      await clickWhenShownTitled('.popup.active .row', 'NewPoll.LimitByCountry');
      await clickWhenShownTitled('.popup.active .row', 'NewPoll.LimitDuration');
    }
  },
  {
    id: 'scheduleSending/repeat',
    title: 'Schedule message — how often to repeat it',
    open: async() => {
      const {default: showScheduleSendingPopup} = await import('@components/popups/scheduleSendingPopup');
      showScheduleSendingPopup({canSendSilently: true, canSendWhenOnline: true, onPick: noop});
      await clickWhenShown('.popup.active .popup-schedule-repeat');
    }
  }
]);

if(import.meta.hot) import.meta.hot.accept();
