// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import type {Chat, MissingInvitee, User, UserFull} from '@layer';
import type {ChatRights} from '@appManagers/appChatsManager';
import hasRights from '@appManagers/utils/chats/hasRights';
import {getMiddleware} from '@helpers/middleware';
import pause from '@helpers/schedulers/pause';
import {startAccountSwitch} from '@/tests/helpers/accountSwitch';

const mocks = vi.hoisted(() => ({
  toast: vi.fn(),
  toastNew: vi.fn(),
  confirmationPopup: vi.fn(() => Promise.resolve()),
  openBotAdminEditor: vi.fn(() => Promise.resolve()),
  inviteToChannel: vi.fn(),
  addChatUser: vi.fn(),
  chats: new Map<ChatId, Chat.channel | Chat.chat>(),
  chatFull: undefined as import('@layer').ChatFull | undefined,
  users: new Map<UserId, User.user>(),
  userFull: undefined as UserFull.userFull | undefined,
  getProfile: vi.fn(),
  pickers: [] as any[],
  getChatInviteLink: vi.fn(async() => 'https://t.me/+link'),
  sendText: vi.fn(),
  prices: {} as Record<number, number>,
  balance: 1000,
  showStarsPopup: vi.fn(),
  shareUrlToPeers: vi.fn()
}));

vi.mock('@stores/stars', () => ({
  default: () => () => mocks.balance,
  refreshStars: async() => {},
  reserveStars: vi.fn(),
  releaseReservedStars: vi.fn()
}));
vi.mock('@components/chat/undoablePaidTooltip', () => ({default: vi.fn(), paidMessagesLangKeys: {}}));

vi.mock('@components/toast', () => ({toast: mocks.toast, toastNew: mocks.toastNew}));
// the plural forms need a language pack applied
vi.mock('@components/tooManyAttempts', () => ({default: (err: ApiError) => err.type.startsWith('FLOOD_WAIT_') ? err.type : undefined}));
vi.mock('@components/confirmationPopup', () => ({default: mocks.confirmationPopup}));
vi.mock('@components/popups/addBotToChat', () => ({openBotAdminEditor: mocks.openBotAdminEditor}));
vi.mock('@components/popups/pickUser', () => ({
  default: (options: any) => {
    mocks.pickers.push(options);
    options.footerButtonProps.ref(document.createElement('button'));
    return {hide: vi.fn(), selector: {list: document.createElement('div'), section: {content: document.createElement('div')}}};
  }
}));
vi.mock('@components/popups/shareUrl', () => ({default: mocks.shareUrlToPeers}));
vi.mock('@components/chat/giveaway', () => ({DelimiterWithText: vi.fn()}));
vi.mock('@components/wrappers/peerTitle', () => ({default: vi.fn(async() => document.createElement('span'))}));
vi.mock('@components/popups/peer', () => ({
  default: vi.fn((_className: string, options: {buttons: {callback: (e: MouseEvent, checked: Set<string>) => void}[]}) => {
    options.buttons[0].callback(new MouseEvent('click'), new Set());
  })
}));
vi.mock('@lib/solidjs/hotReloadGuardProvider', () => ({hotReloadGuard: {tabs: {AppAddMembersTab: {}}, showStarsPopup: mocks.showStarsPopup}}));
vi.mock('@lib/accounts/bindManagersToAccount', () => ({
  bindManagersToSession: (managers: any) => managers,
  getSessionOf: (): undefined => undefined
}));
vi.mock('@lib/apiManagerProxy', () => ({
  default: {
    getChat: (chatId: ChatId) => mocks.chats.get(chatId),
    getUser: (userId: UserId) => mocks.users.get(userId)
  }
}));
vi.mock('@lib/rootScope', () => {
  const managers = {
    appChatsManager: {
      isChannel: async(chatId: ChatId) => mocks.chats.get(chatId)?._ === 'channel',
      isBroadcast: async(chatId: ChatId) => !!(mocks.chats.get(chatId) as Chat.channel | undefined)?.pFlags.broadcast,
      inviteToChannel: mocks.inviteToChannel,
      addChatUser: mocks.addChatUser
    },
    appProfileManager: {
      getProfile: mocks.getProfile,
      getCachedFullChat: async() => mocks.chatFull,
      getChatInviteLink: mocks.getChatInviteLink
    }
  };
  return {default: {managers, addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn()}};
});

import addChatUsers, {handleMissingInvitees} from '@components/addChatUsers';

const CHAT_ID = 100 as ChatId, BOT_ID = 7 as UserId, USER_ID = 8 as UserId;

function makeChannel(pFlags: Chat.channel['pFlags'], addAdmins: boolean): Chat.channel {
  return {
    _: 'channel',
    id: CHAT_ID,
    pFlags,
    admin_rights: {_: 'chatAdminRights', pFlags: addAdmins ? {add_admins: true} : {}}
  } as Chat.channel;
}

async function openAddMembers(chat: Chat.channel) {
  mocks.chats.set(CHAT_ID, chat);
  const attachToPromise = vi.fn();
  const middlewareHelper = getMiddleware();
  const open = vi.fn<(options: {takeOut: (peerIds: PeerId[]) => any, onInviteViaLink?: () => Promise<void>}) => void>();
  const tab = {open, payload: {attachToPromise}, middlewareHelper};
  await addChatUsers({peerId: CHAT_ID.toPeerId(true), slider: {createTab: () => tab} as any});
  return {...open.mock.calls[0][0], attachToPromise, middlewareHelper};
}

async function addMembers(chat: Chat.channel, userIds: UserId[]) {
  const {takeOut, attachToPromise} = await openAddMembers(chat);
  takeOut(userIds.map((userId) => userId.toPeerId(false)));
  await pause(0);
  await pause(0);
  return {attachToPromise};
}

describe('adding members', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.users.set(BOT_ID, {_: 'user', id: BOT_ID, pFlags: {bot: true}} as User.user);
    mocks.users.set(USER_ID, {_: 'user', id: USER_ID, pFlags: {}} as User.user);
    mocks.userFull = {
      _: 'userFull',
      bot_broadcast_admin_rights: {_: 'chatAdminRights', pFlags: {post_messages: true}}
    } as UserFull.userFull;
    mocks.inviteToChannel.mockResolvedValue([]);
    mocks.getProfile.mockImplementation(async() => mocks.userFull);
  });

  test('offers a bot added to a channel to be made an admin, and sends nothing', async() => {
    const channel = makeChannel({broadcast: true}, true);
    await addMembers(channel, [BOT_ID]);
    expect(mocks.inviteToChannel).not.toHaveBeenCalled();
    expect(mocks.confirmationPopup).toHaveBeenCalledWith({
      descriptionLangKey: 'CantAddBotAsAdmin',
      button: {langKey: 'SetAsAdmin'}
    });
    expect(mocks.openBotAdminEditor).toHaveBeenCalledWith(expect.objectContaining({
      chat: channel,
      botId: BOT_ID,
      rights: mocks.userFull!.bot_broadcast_admin_rights
    }));
  });

  test('holds the button while the bot is offered, and keeps the screen after', async() => {
    const {attachToPromise} = await addMembers(makeChannel({broadcast: true}, true), [BOT_ID]);
    expect(attachToPromise).toHaveBeenCalledTimes(1);
    await expect(attachToPromise.mock.calls[0][0]).resolves.toBe(false);
  });

  test('says nothing of what a switch to another account dropped', async() => {
    mocks.inviteToChannel.mockRejectedValue({type: 'MIDDLEWARE'});
    await addMembers(makeChannel({megagroup: true}, false), [USER_ID]);
    mocks.getProfile.mockRejectedValue({type: 'MIDDLEWARE'});
    await addMembers(makeChannel({broadcast: true}, true), [BOT_ID]);
    expect(mocks.toastNew).not.toHaveBeenCalled();
  });

  test('says why when the channel is out of reach by the time the bot is promoted', async() => {
    mocks.getProfile.mockRejectedValue({type: 'CHANNEL_PRIVATE'});
    await addMembers(makeChannel({broadcast: true}, true), [BOT_ID]);
    expect(mocks.openBotAdminEditor).not.toHaveBeenCalled();
    expect(mocks.toastNew).toHaveBeenCalledWith({langPackKey: 'Error.AnError'});
  });

  test('says why when a bot cannot be made the channel\'s admin, or comes with others', async() => {
    await addMembers(makeChannel({broadcast: true}, false), [BOT_ID]);
    await addMembers(makeChannel({broadcast: true}, true), [BOT_ID, USER_ID]);
    expect(mocks.inviteToChannel).not.toHaveBeenCalled();
    expect(mocks.confirmationPopup).not.toHaveBeenCalled();
    expect(mocks.toastNew.mock.calls).toEqual([
      [{langPackKey: 'CantAddBotAsAdmin'}],
      [{langPackKey: 'CantAddBotAsAdmin'}]
    ]);
  });

  test('adds a bot to a group as a member', async() => {
    await addMembers(makeChannel({megagroup: true}, false), [BOT_ID]);
    expect(mocks.inviteToChannel).toHaveBeenCalledWith(CHAT_ID, [BOT_ID.toPeerId(false)]);
    expect(mocks.toastNew).not.toHaveBeenCalled();
  });

  test.each([
    ['BOTS_TOO_MUCH', {broadcast: true}, 'ChannelUserCantBot'],
    ['BOTS_TOO_MUCH', {megagroup: true}, 'GroupUserCantBot'],
    ['USER_PRIVACY_RESTRICTED', {broadcast: true}, 'InviteToChannelError'],
    ['USER_PRIVACY_RESTRICTED', {megagroup: true}, 'InviteToGroupError'],
    ['YOU_BLOCKED_USER', {megagroup: true}, 'YouBlockedUser'],
    ['USER_KICKED', {megagroup: true}, 'AddUserErrorBlacklisted'],
    ['CHAT_ADMIN_BAN_REQUIRED', {megagroup: true}, 'AddUserErrorBlacklisted'],
    ['USERS_TOO_MUCH', {broadcast: true}, 'ChannelUserAddLimit'],
    ['USERS_TOO_MUCH', {megagroup: true}, 'GroupUserAddLimit'],
    ['USER_CHANNELS_TOO_MUCH', {megagroup: true}, 'OwnershipTransfer.Error.UserChats'],
    ['USER_RESTRICTED', {megagroup: true}, 'UserRestricted'],
    ['ADMINS_TOO_MUCH', {broadcast: true}, 'OwnershipTransfer.Error.AdminsChannel'],
    ['ADMINS_TOO_MUCH', {megagroup: true}, 'OwnershipTransfer.Error.AdminsGroup'],
    ['SOMETHING_NEW', {megagroup: true}, 'Error.AnError']
  ] as const)('tells of %s refusing a member (%o)', async(type, pFlags, langPackKey) => {
    mocks.inviteToChannel.mockRejectedValue({type});
    await addMembers(makeChannel(pFlags, false), [USER_ID]);
    expect(mocks.toastNew).toHaveBeenCalledWith({langPackKey});
  });

  test.each([
    [{broadcast: true}, 'ChannelUserLeftError'],
    [{megagroup: true}, 'GroupUserLeftError']
  ] as const)('tells why someone who left cannot be brought back, for long enough to read it (%o)', async(pFlags, langPackKey) => {
    mocks.inviteToChannel.mockRejectedValue({type: 'USER_NOT_MUTUAL_CONTACT'});
    await addMembers(makeChannel(pFlags, false), [USER_ID]);
    expect(mocks.toastNew).toHaveBeenCalledExactlyOnceWith({langPackKey, duration: 10000});
  });

  test('tells how long to wait after too many tries, and leaves to the server what it explains itself', async() => {
    mocks.inviteToChannel.mockRejectedValueOnce({type: 'FLOOD_WAIT_300', code: 420});
    await addMembers(makeChannel({megagroup: true}, false), [USER_ID]);
    expect(mocks.toast).toHaveBeenCalledExactlyOnceWith('FLOOD_WAIT_300');

    mocks.inviteToChannel.mockRejectedValueOnce({type: 'SOMETHING_NEW', code: 406});
    await addMembers(makeChannel({megagroup: true}, false), [USER_ID]);
    expect(mocks.toast).toHaveBeenCalledOnce();
    expect(mocks.toastNew).not.toHaveBeenCalled();
  });

  test('an account limited for spam is told so, with a way to @spambot', async() => {
    mocks.inviteToChannel.mockRejectedValue({type: 'PEER_FLOOD'});
    mocks.confirmationPopup.mockRejectedValueOnce(undefined);
    await addMembers(makeChannel({megagroup: true}, false), [USER_ID]);
    expect(mocks.confirmationPopup).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      descriptionLangKey: 'AddMembersError.MutualContactsOnly',
      button: {langKey: 'LearnMore'}
    }));
    expect(mocks.toastNew).not.toHaveBeenCalled();
  });
});

describe('who is offered to be added', () => {
  async function getExcluded(chat: Chat.channel | Chat.chat) {
    mocks.chats.set(CHAT_ID, chat);
    const open = vi.fn();
    await addChatUsers({peerId: CHAT_ID.toPeerId(true), slider: {createTab: () => ({open, payload: {}})} as any});
    return [...(open.mock.calls[0][0].excludePeerIds ?? [])];
  }

  afterEach(() => {
    mocks.chatFull = undefined;
  });

  test.each([
    ['not those already in a basic group', 2, [USER_ID, BOT_ID]],
    ['everyone, while the known members of a basic group are out of date', 3, []]
  ])('%s', async(_, version, excluded) => {
    mocks.chatFull = {
      _: 'chatFull',
      participants: {_: 'chatParticipants', version: 2, participants: [{_: 'chatParticipantCreator', user_id: USER_ID}, {_: 'chatParticipant', user_id: BOT_ID}]}
    } as import('@layer').ChatFull.chatFull;
    await expect(getExcluded({_: 'chat', id: CHAT_ID, version, pFlags: {}} as Chat.chat)).resolves.toEqual(excluded.map((id) => id.toPeerId(false)));
  });

  test('everyone, while the members are not known', async() => {
    await expect(getExcluded({_: 'chat', id: CHAT_ID, pFlags: {}} as Chat.chat)).resolves.toEqual([]);
    await expect(getExcluded(makeChannel({megagroup: true}, false))).resolves.toEqual([]);
  });
});

describe('inviting by link from the members screen', () => {
  const admin = (pFlags: Chat.channel['pFlags'], username?: string, inviteUsers = true) => ({
    ...makeChannel(pFlags, false),
    username,
    admin_rights: {_: 'chatAdminRights', pFlags: inviteUsers ? {invite_users: true} : {}}
  } as Chat.channel);

  beforeEach(() => {
    vi.clearAllMocks();
  });

  test.each([
    ['a private group', admin({megagroup: true}), true],
    ['a public group', admin({megagroup: true}, 'name'), true],
    ['a private channel', admin({broadcast: true}), true],
    ['a public channel', admin({broadcast: true}, 'name'), false],
    ['a group whose admin may not invite', admin({megagroup: true}, undefined, false), false],
    ['a group its member may only add people to', {...makeChannel({megagroup: true}, false), admin_rights: undefined, default_banned_rights: {_: 'chatBannedRights', pFlags: {}, until_date: 0}} as Chat.channel, false]
  ])('%s', async(_title, chat, offered) => {
    const {onInviteViaLink} = await openAddMembers(chat);
    expect(!!onInviteViaLink).toBe(offered);
  });

  test('offers the chat\'s link to be copied or sent', async() => {
    const {onInviteViaLink} = await openAddMembers(admin({megagroup: true}));
    await onInviteViaLink!();
    expect(mocks.getChatInviteLink).toHaveBeenCalledWith(CHAT_ID);
    expect(mocks.shareUrlToPeers).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({url: 'https://t.me/+link', multiSelect: true}));
  });

  test('opens nothing over what the screen was left for', async() => {
    const {onInviteViaLink, middlewareHelper} = await openAddMembers(admin({megagroup: true}));
    const asked = onInviteViaLink!();
    middlewareHelper.destroy();
    await asked;
    expect(mocks.shareUrlToPeers).not.toHaveBeenCalled();
  });

  test('says so when the link cannot be had', async() => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.getChatInviteLink.mockRejectedValueOnce({type: 'CHAT_ADMIN_REQUIRED'});
    const {onInviteViaLink} = await openAddMembers(admin({megagroup: true}));
    await onInviteViaLink!();
    error.mockRestore();
    expect(mocks.shareUrlToPeers).not.toHaveBeenCalled();
    expect(mocks.toastNew).toHaveBeenCalledExactlyOnceWith({langPackKey: 'Error.AnError'});
  });
});

describe('handleMissingInvitees', () => {
  const missing = [{_: 'missingInvitee', user_id: 8, pFlags: {}}] as unknown as MissingInvitee[];
  const managers = {
    appChatsManager: {
      hasRights: async(chatId: ChatId, action: ChatRights) => hasRights(mocks.chats.get(chatId)!, action)
    },
    appProfileManager: {getChatInviteLink: mocks.getChatInviteLink},
    appMessagesManager: {sendText: mocks.sendText},
    appPeersManager: {getStarsAmount: async(peerId: PeerId) => mocks.prices[peerId]}
  } as any;

  beforeEach(() => {
    mocks.chats.set(CHAT_ID, {_: 'channel', id: CHAT_ID, pFlags: {megagroup: true, creator: true}} as Chat.channel);
  });

  afterEach(() => {
    mocks.pickers.length = 0;
    mocks.prices = {};
    mocks.balance = 1000;
    mocks.showStarsPopup.mockClear();
    mocks.confirmationPopup.mockClear();
    mocks.sendText.mockClear();
    mocks.toastNew.mockClear();
    vi.restoreAllMocks();
  });

  it('opens the link offer for a live ask, and sends the link to those chosen', async() => {
    await handleMissingInvitees(CHAT_ID, missing, managers, () => true);
    expect(mocks.pickers).toHaveLength(1);
    await mocks.pickers[0].onSelect([{peerId: 8 as PeerId}]);
    expect(mocks.sendText).toHaveBeenCalledWith({peerId: 8, text: 'https://t.me/+link'});
  });

  describe('to people of whom some charge for messages', () => {
    const chosen = [{peerId: 8}, {peerId: 9}, {peerId: 11}];
    const offer = async(isLive?: () => boolean) => {
      mocks.prices = {8: 50, 9: 70};
      await handleMissingInvitees(CHAT_ID, missing, managers, isLive);
      return mocks.pickers[0].onSelect as (chosen: {peerId: number}[]) => Promise<void>;
    };

    it('asks once, and sends the link to each at their own price', async() => {
      mocks.balance = 120;
      await (await offer())(chosen);

      expect(mocks.confirmationPopup).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        descriptionLangKey: 'PaidMessages.UsersChargeWarning',
        descriptionLangArgs: [2, expect.anything()]
      }));
      expect(mocks.sendText.mock.calls.map(([{peerId, confirmedPaymentResult}]) => [peerId, confirmedPaymentResult?.starsAmount])).toEqual([
        [8, 50],
        [9, 70],
        [11, undefined]
      ]);
      expect(mocks.toastNew).toHaveBeenCalledWith({langPackKey: 'InviteViaLink.LinkShared', langPackArguments: [3, 3]});
    });

    it('names the one who charges when it is one', async() => {
      await (await offer())([{peerId: 8}, {peerId: 11}]);
      expect(mocks.confirmationPopup).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        descriptionLangKey: 'PaidMessages.UserChargesForOneMessageWarning'
      }));
    });

    it('sends to nobody, and says nothing was shared, when the price is declined', async() => {
      const onSelect = await offer();
      mocks.confirmationPopup.mockRejectedValueOnce(undefined);
      await onSelect(chosen).catch(() => {});

      expect(mocks.sendText).not.toHaveBeenCalled();
      expect(mocks.toastNew).not.toHaveBeenCalled();
    });

    it('sends to nobody when there are too few stars for all of them', async() => {
      mocks.balance = 119;
      await (await offer())(chosen).catch(() => {});

      expect(mocks.showStarsPopup).toHaveBeenCalledOnce();
      expect(mocks.confirmationPopup).not.toHaveBeenCalled();
      expect(mocks.sendText).not.toHaveBeenCalled();
    });

    it('sends to nobody when the ask is gone by the answer', async() => {
      let live = true;
      const onSelect = await offer(() => live);
      mocks.confirmationPopup.mockImplementationOnce(async() => {
        live = false;
      });
      await onSelect(chosen);
      expect(mocks.sendText).not.toHaveBeenCalled();
    });
  });

  it('keeps its behaviour when no one is watching for liveness', async() => {
    await handleMissingInvitees(CHAT_ID, missing, managers);
    expect(mocks.pickers).toHaveLength(1);
  });

  it('opens nothing when the ask is gone while the link and the titles loaded', async() => {
    let live = true;
    mocks.getChatInviteLink.mockImplementationOnce(async() => {
      live = false;
      return 'x';
    });
    await handleMissingInvitees(CHAT_ID, missing, managers, () => live);
    expect(mocks.pickers).toHaveLength(0);
  });

  it('sends nothing when the ask is gone after the offer opened', async() => {
    let live = true;
    await handleMissingInvitees(CHAT_ID, missing, managers, () => live);
    live = false;
    await mocks.pickers[0].onSelect([{peerId: 8 as PeerId}]);
    expect(mocks.sendText).not.toHaveBeenCalled();
  });

  it.each([
    {title: 'says so', type: 'CHAT_ADMIN_REQUIRED', live: true, toasts: true},
    {title: 'says nothing of a link lost to an account switch', type: 'MIDDLEWARE', live: true, toasts: false},
    {title: 'says nothing once the ask is gone', type: 'CHAT_ADMIN_REQUIRED', live: false, toasts: false}
  ])('$title when the chat\'s link cannot be had, and does not fail unseen', async({type, live, toasts}) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.getChatInviteLink.mockImplementationOnce(async() => {
      throw {type};
    });
    await expect(handleMissingInvitees(CHAT_ID, missing, managers, () => live)).resolves.toBeUndefined();
    expect(mocks.pickers).toHaveLength(0);
    if(toasts) expect(mocks.toastNew).toHaveBeenCalledExactlyOnceWith({langPackKey: 'Error.AnError'});
    else expect(mocks.toastNew).not.toHaveBeenCalled();
  });

  it('says nothing of a link refused while the account is on its way out', async() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.getChatInviteLink.mockImplementationOnce(async() => {
      startAccountSwitch();
      throw {type: 'CHAT_ADMIN_REQUIRED'};
    });
    await handleMissingInvitees(CHAT_ID, missing, managers);

    expect(mocks.toastNew).not.toHaveBeenCalled();
  });

  describe('for a member who may add people but not share the link', () => {
    const premiumOnly = {_: 'missingInvitee', user_id: 9, pFlags: {premium_would_allow_invite: true}} as unknown as MissingInvitee;

    beforeEach(() => {
      mocks.getChatInviteLink.mockClear();
      mocks.chats.set(CHAT_ID, {
        _: 'channel',
        id: CHAT_ID,
        pFlags: {megagroup: true},
        default_banned_rights: {_: 'chatBannedRights', pFlags: {}, until_date: 0}
      } as Chat.channel);
    });

    it.each([
      ['the one', missing, [1, expect.any(HTMLElement)]],
      ['how many', [...missing, {...missing[0], user_id: 10}] as MissingInvitee[], [2, 2]]
    ])('says %s who can only be invited by link, and asks for no link', async(_title, invitees, langPackArguments) => {
      await handleMissingInvitees(CHAT_ID, invitees, managers);
      expect(mocks.getChatInviteLink).not.toHaveBeenCalled();
      expect(mocks.pickers).toHaveLength(0);
      expect(mocks.toastNew).toHaveBeenCalledExactlyOnceWith({
        langPackKey: 'InviteViaLink.CantShare',
        langPackArguments,
        duration: 10000
      });
    });

    it('says nothing while the account is on its way out', async() => {
      const hasRightsOnLeaving = async() => {
        startAccountSwitch();
        return false;
      };
      await handleMissingInvitees(CHAT_ID, missing, {...managers, appChatsManager: {hasRights: hasRightsOnLeaving}});
      expect(mocks.toastNew).not.toHaveBeenCalled();
    });

    it('still offers Premium for those it would let in', async() => {
      await handleMissingInvitees(CHAT_ID, [...missing, premiumOnly], managers);
      expect(mocks.getChatInviteLink).not.toHaveBeenCalled();
      expect(mocks.toastNew).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({langPackKey: 'InviteViaLink.CantShare'}));
      expect(mocks.pickers).toHaveLength(1);
      expect(mocks.pickers[0].titleLangKey).toBe('InviteViaLink.Premium');
      expect((await mocks.pickers[0].getMoreCustom()).result).toEqual([9]);
    });
  });
});
