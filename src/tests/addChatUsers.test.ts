// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import type {Chat, MissingInvitee, User, UserFull} from '@layer';
import type {ChatRights} from '@appManagers/appChatsManager';
import hasRights from '@appManagers/utils/chats/hasRights';
import EventListenerBase from '@helpers/eventListenerBase';
import ListenerSetter from '@helpers/listenerSetter';
import {getMiddleware, type Middleware} from '@helpers/middleware';
import {registerHotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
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
  tabs: {AppAddMembersTab: 'members', AppChatInviteLinksTab: 'links'},
  sendText: vi.fn(),
  prices: {} as Record<number, number>,
  balance: 1000,
  showStarsPopup: vi.fn()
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
    // * no footer without a choice to make
    if(options.multiSelect) options.footerButtonProps.ref(document.createElement('button'));
    return {hide: vi.fn(), selector: options.shown = {freezed: false, list: document.createElement('div'), section: {content: document.createElement('div')}}};
  }
}));
vi.mock('@components/chat/giveaway', () => ({DelimiterWithText: () => document.createElement('hr')}));
vi.mock('@components/wrappers/peerTitle', () => ({default: vi.fn(async() => document.createElement('span'))}));
vi.mock('@components/popups/peer', () => ({
  default: vi.fn((_className: string, options: {buttons: {callback: (e: MouseEvent, checked: Set<string>) => void}[]}) => {
    options.buttons[0].callback(new MouseEvent('click'), new Set());
  })
}));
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
      getCachedFullChat: async() => mocks.chatFull
    }
  };
  return {default: {managers, addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn()}};
});

import addChatUsers, {handleMissingInvitees} from '@components/addChatUsers';
import showPeerPopup from '@components/popups/peer';

const CHAT_ID = 100 as ChatId, BOT_ID = 7 as UserId, USER_ID = 8 as UserId;

const appImManager = Object.assign(new EventListenerBase<{peer_changed: (chat: {peerId: PeerId}) => void}>(), {
  chat: {peerId: 0 as PeerId}
});
registerHotReloadGuard({appImManager, tabs: mocks.tabs, showStarsPopup: mocks.showStarsPopup} as any);
afterEach(() => {
  appImManager.cleanup();
  appImManager.chat.peerId = 0;
});

function makeChannel(pFlags: Chat.channel['pFlags'], addAdmins: boolean): Chat.channel {
  return {
    _: 'channel',
    id: CHAT_ID,
    pFlags,
    admin_rights: {_: 'chatAdminRights', pFlags: addAdmins ? {add_admins: true} : {}}
  } as Chat.channel;
}

async function openAddMembers(chat: Chat.channel | Chat.chat, skippable = false) {
  mocks.chats.set(CHAT_ID, chat);
  const attachToPromise = vi.fn();
  const open = vi.fn<(options: {takeOut: (peerIds: PeerId[]) => any, lockedPeerIds: Set<PeerId>, onInviteViaLink?: () => Promise<void>}) => void>();
  const tab = {
    open, payload: {attachToPromise}, listenerSetter: new ListenerSetter(),
    middlewareHelper: getMiddleware(), openMiddleware: undefined as Middleware | undefined
  };
  const closeTabIfOpen = vi.fn();
  const openOver = vi.fn();
  const createTab = (ctor: string) => ctor === mocks.tabs.AppAddMembersTab ? tab : {open: (payload: object) => openOver(ctor, payload)};
  await addChatUsers({peerId: CHAT_ID.toPeerId(true), slider: {createTab, closeTabIfOpen} as any, skippable});
  return {...open.mock.calls[0][0], attachToPromise, openOver, tab, closeTabIfOpen};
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

  test('the group picker stays for another topic but closes when another chat opens', async() => {
    const {tab, closeTabIfOpen} = await openAddMembers(makeChannel({megagroup: true}, true));
    appImManager.dispatchEvent('peer_changed', {peerId: CHAT_ID.toPeerId(true)});
    expect(closeTabIfOpen).not.toHaveBeenCalled();
    appImManager.dispatchEvent('peer_changed', {peerId: USER_ID.toPeerId(false)});
    expect(closeTabIfOpen).toHaveBeenCalledExactlyOnceWith(tab);
  });

  test('a forum picker can open alongside another chat until that chat changes during loading', async() => {
    appImManager.chat.peerId = USER_ID.toPeerId(false);
    const {tab} = await openAddMembers(makeChannel({megagroup: true, forum: true}, true));
    expect(tab.openMiddleware?.()).toBe(true);
    appImManager.chat.peerId = BOT_ID.toPeerId(false);
    expect(tab.openMiddleware?.()).toBe(false);
  });

  test('skipping the first subscribers neither asks for confirmation nor sends an invite', async() => {
    const {takeOut, closeTabIfOpen} = await openAddMembers(makeChannel({broadcast: true, creator: true}, true), true);
    appImManager.dispatchEvent('peer_changed', {peerId: USER_ID.toPeerId(false)});
    expect(closeTabIfOpen).not.toHaveBeenCalled();
    takeOut([]);
    await pause(0);
    expect(showPeerPopup).not.toHaveBeenCalled();
    expect(mocks.inviteToChannel).not.toHaveBeenCalled();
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
    ['USER_NOT_MUTUAL_CONTACT', {broadcast: true}, 'ChannelUserLeftError'],
    ['USER_NOT_MUTUAL_CONTACT', {megagroup: true}, 'GroupUserLeftError']
  ] as const)('tells of %s refusing a member (%o) until it is read', async(type, pFlags, descriptionLangKey) => {
    mocks.inviteToChannel.mockRejectedValue({type});
    await addMembers(makeChannel(pFlags, false), [USER_ID]);
    expect(mocks.confirmationPopup).toHaveBeenCalledExactlyOnceWith({descriptionLangKey, button: {langKey: 'OK', isCancel: true}});
    expect(mocks.toastNew).not.toHaveBeenCalled();
  });

  test('has no words for a reason it does not know', async() => {
    mocks.inviteToChannel.mockRejectedValue({type: 'SOMETHING_NEW'});
    await addMembers(makeChannel({megagroup: true}, false), [USER_ID]);
    expect(mocks.toastNew).toHaveBeenCalledExactlyOnceWith({langPackKey: 'Error.AnError'});
    expect(mocks.confirmationPopup).not.toHaveBeenCalled();
  });

  test('tells how long to wait after too many tries, and leaves to the server what it explains itself', async() => {
    mocks.inviteToChannel.mockRejectedValueOnce({type: 'FLOOD_WAIT_300', code: 420});
    await addMembers(makeChannel({megagroup: true}, false), [USER_ID]);
    expect(mocks.toast).toHaveBeenCalledExactlyOnceWith('FLOOD_WAIT_300');

    mocks.inviteToChannel.mockRejectedValueOnce({type: 'SOMETHING_NEW', code: 406});
    await addMembers(makeChannel({megagroup: true}, false), [USER_ID]);
    mocks.inviteToChannel.mockRejectedValueOnce({type: 'USER_RESTRICTED', code: 406});
    await addMembers(makeChannel({megagroup: true}, false), [USER_ID]);
    expect(mocks.toast).toHaveBeenCalledOnce();
    expect(mocks.toastNew).not.toHaveBeenCalled();
    expect(mocks.confirmationPopup).not.toHaveBeenCalled();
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

describe('who is shown as already added', () => {
  async function getLocked(chat: Chat.channel | Chat.chat) {
    return [...(await openAddMembers(chat)).lockedPeerIds];
  }

  afterEach(() => {
    mocks.chatFull = undefined;
  });

  test.each([
    ['those in a basic group', 2, [USER_ID, BOT_ID]],
    ['nobody, while the known members of a basic group are out of date', 3, []]
  ])('%s', async(_, version, locked) => {
    mocks.chatFull = {
      _: 'chatFull',
      participants: {_: 'chatParticipants', version: 2, participants: [{_: 'chatParticipantCreator', user_id: USER_ID}, {_: 'chatParticipant', user_id: BOT_ID}]}
    } as import('@layer').ChatFull.chatFull;
    await expect(getLocked({_: 'chat', id: CHAT_ID, version, pFlags: {}} as Chat.chat)).resolves.toEqual(locked.map((id) => id.toPeerId(false)));
  });

  test('nobody, while the members are not known', async() => {
    await expect(getLocked({_: 'chat', id: CHAT_ID, pFlags: {}} as Chat.chat)).resolves.toEqual([]);
    await expect(getLocked(makeChannel({megagroup: true}, false))).resolves.toEqual([]);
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

  test('shows the invite links', async() => {
    const {onInviteViaLink, openOver} = await openAddMembers(admin({megagroup: true}));
    await onInviteViaLink!();
    expect(openOver).toHaveBeenCalledExactlyOnceWith(mocks.tabs.AppChatInviteLinksTab, {chatId: CHAT_ID});
  });
});

describe('handleMissingInvitees', () => {
  const missing = [{_: 'missingInvitee', user_id: 8, pFlags: {}}] as unknown as MissingInvitee[];
  const managers = {
    appChatsManager: {
      hasRights: async(chatId: ChatId, action: ChatRights) => hasRights(mocks.chats.get(chatId)!, action),
      isBroadcast: async(chatId: ChatId) => !!(mocks.chats.get(chatId) as Chat.channel).pFlags.broadcast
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
        descriptionLangKey: 'PaidMessages.UsersChargeForMessagesWarning',
        descriptionLangArgs: [2, expect.anything(), expect.anything()]
      }));
      expect(mocks.sendText.mock.calls.map(([{peerId, confirmedPaymentResult}]) => [peerId, confirmedPaymentResult?.starsAmount])).toEqual([
        [8, 50],
        [9, 70],
        [11, undefined]
      ]);
      expect(mocks.toastNew).toHaveBeenCalledWith({langPackKey: 'InviteViaLink.LinkShared', langPackArguments: [3, 3, 3]});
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

    it('sends to nobody when the stars missing for all of them are not bought', async() => {
      mocks.balance = 119;
      mocks.showStarsPopup.mockImplementationOnce(({onCancel}) => onCancel());
      await (await offer())(chosen).catch(() => {});

      expect(mocks.confirmationPopup).toHaveBeenCalledOnce();
      expect(mocks.showStarsPopup).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({itemPrice: 120}));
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
      ['the one', {megagroup: true}, missing, 'InviteViaLink.CantShare'],
      ['all', {megagroup: true}, [...missing, {...missing[0], user_id: 10}] as MissingInvitee[], 'InviteViaLink.CantShare'],
      ['those of a channel', {broadcast: true}, missing, 'InviteViaLink.CantShareChannel']
    ])('shows %s who can only be invited by link, with nothing to choose or send', async(_title, pFlags, invitees, langKey) => {
      mocks.chats.set(CHAT_ID, makeChannel(pFlags as Chat.channel['pFlags'], false));
      await handleMissingInvitees(CHAT_ID, invitees, managers);
      expect(mocks.getChatInviteLink).not.toHaveBeenCalled();
      expect(mocks.toastNew).not.toHaveBeenCalled();
      expect(mocks.pickers).toHaveLength(1);
      const [picker] = mocks.pickers;
      expect(picker).toMatchObject({titleLangKey: 'InviteViaLink.CantShare.Title', multiSelect: false, initial: []});
      expect((await picker.getMoreCustom()).result).toEqual(invitees.map(({user_id}) => user_id));
      expect(picker.shown.freezed).toBe(true);
      expect(picker.shown.section.content.textContent).toContain(langKey);
    });

    it('says nothing while the account is on its way out', async() => {
      const hasRightsOnLeaving = async() => {
        startAccountSwitch();
        return false;
      };
      await handleMissingInvitees(CHAT_ID, missing, {...managers, appChatsManager: {hasRights: hasRightsOnLeaving}});
      expect(mocks.toastNew).not.toHaveBeenCalled();
    });

    it('still offers Premium for those it would let in, over all of them', async() => {
      await handleMissingInvitees(CHAT_ID, [...missing, premiumOnly], managers);
      expect(mocks.getChatInviteLink).not.toHaveBeenCalled();
      const [picker] = mocks.pickers;
      expect(picker).toMatchObject({titleLangKey: 'InviteViaLink.Premium', multiSelect: false});
      expect((await picker.getMoreCustom()).result).toEqual([8, 9]);
      const {content} = picker.shown.section;
      expect(content.querySelector('.popup-add-members-premium-header')!.textContent).toBe('InviteViaLink.CantShare.Title');
      expect(content.textContent).toContain('InviteViaLink.CantShare');
      // * "or" stands before a link that can be sent
      expect(content.querySelector('hr')).toBeNull();
    });
  });
});
