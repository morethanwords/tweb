// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import {toastNew} from '@/tests/mocks/toastSpy';
import type {Chat, ChatFull, Username} from '@layer';
import {getMiddleware} from '@helpers/middleware';
import ListenerSetter from '@helpers/listenerSetter';
import deferredPromise from '@helpers/cancellablePromise';
import pause from '@helpers/schedulers/pause';
import {simulateClickEvent} from '@helpers/dom/clickEvent';
import simulateEvent from '@helpers/dom/dispatchEvent';
import rootScope from '@lib/rootScope';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';

const {mirroredChats, apiManagerProxy} = vi.hoisted(() => {
  const mirroredChats = {} as Record<string, Chat>;
  return {mirroredChats, apiManagerProxy: {getChat: (id: ChatId) => mirroredChats[id]}};
});
vi.mock('@lib/apiManagerProxy', () => ({default: apiManagerProxy}));
const {limitPopup, showLimitPopup, selector, confirmationPopup} = vi.hoisted(() => {
  const limitPopup = {buttons: [{}] as {callback?: () => Promise<void>}[], onCloseAfterTimeout: (close: VoidFunction) => limitPopup.close = close, close: undefined as VoidFunction | undefined};
  return {
    limitPopup,
    showLimitPopup: vi.fn((_type: string, popupRef: (popup: object) => void) => popupRef(limitPopup)),
    selector: {options: undefined as any, chosen: [] as PeerId[], renderResultsFunc: vi.fn()},
    confirmationPopup: vi.fn()
  };
});
vi.mock('@components/confirmationPopup', () => ({default: confirmationPopup}));
vi.mock('@components/popups/limit', () => ({default: showLimitPopup}));
vi.mock('@components/wrappers/peerTitle', () => ({default: async({peerId}: {peerId: PeerId}) => 'title of ' + peerId}));
vi.mock('@components/appSelectPeers', () => ({default: function(options: any) {
  selector.options = options;
  return {scrollable: {attachBorderListeners: () => {}}, renderResultsFunc: selector.renderResultsFunc, getSelected: () => selector.chosen};
}}));

let ChatType: typeof import('@components/sidebarRight/tabs/chatType')['default'];
let renderSolidJSTab: typeof import('@components/solidJsTabs/scaffoldSolidJSTab')['renderSolidJSTab'];
// * the tab's graph wants the browser APIs jsdom lacks on import
beforeAll(async() => {
  stubBrowserGlobals();
  ChatType = (await import('@components/sidebarRight/tabs/chatType')).default;
  ({renderSolidJSTab} = await import('@components/solidJsTabs/scaffoldSolidJSTab'));
  (await import('@lib/solidjs/hotReloadGuardProvider')).registerHotReloadGuard({apiManagerProxy} as any);
}, 60_000);

let dispose: VoidFunction;
afterEach(() => {
  dispose?.();
  document.body.replaceChildren();
  toastNew.mockClear();
  showLimitPopup.mockClear();
  selector.renderResultsFunc.mockClear();
  confirmationPopup.mockReset();
});

const CHAT_ID = 300 as ChatId;

async function open(chat: Partial<Chat.channel>, {invites = [], linkedChatId, getChatInviteLink, isBroadcast = false}: {
  isBroadcast?: boolean,
  linkedChatId?: ChatId,
  invites?: number[] | Promise<number[]>,
  getChatInviteLink?: () => Promise<string>
} = {}) {
  mirroredChats[CHAT_ID] = {
    _: 'channel',
    id: CHAT_ID,
    access_hash: '1',
    title: 'Group',
    date: 0,
    ...chat,
    pFlags: {...(isBroadcast ? {broadcast: true} : {megagroup: true}), creator: true, ...chat.pFlags}
  } as Chat.channel;

  const chatFull = {
    _: 'channelFull',
    id: CHAT_ID,
    pFlags: {},
    about: '',
    linked_chat_id: linkedChatId,
    exported_invite: getChatInviteLink ?
      undefined :
      {_: 'chatInviteExported', pFlags: {permanent: true}, link: 'https://t.me/+link', admin_id: 1, date: 0}
  } as ChatFull.channelFull;

  const appChatsManager = {
    isBroadcast: async() => isBroadcast,
    toggleJoinRequest: vi.fn(),
    toggleJoinToSend: vi.fn(),
    checkUsername: vi.fn(async() => true),
    migrateChat: vi.fn(async(id: ChatId) => id),
    // * the refreshed chat is announced before the request is answered
    updateUsername: vi.fn(async(_: ChatId, username: string) => {
      updateChat({username});
      return true;
    }),
    makeChannelPrivate: vi.fn(async() => true)
  };

  const appProfileManager = {
    getCachedFullChat: async() => chatFull,
    getChatInviteLink,
    toggleNoForwards: vi.fn()
  };

  const content = document.body.appendChild(document.createElement('div'));
  const tab = {
    payload: {chatId: CHAT_ID, chatFull},
    managers: {appChatsManager, appProfileManager, appChatInvitesManager: {
      getAdminsWithInvites: async() => ({admins: (await invites).map((invites_count) => ({invites_count}))})
    }},
    container: document.createElement('div'),
    title: document.createElement('div'),
    content,
    scrollable: content.appendChild(document.createElement('div')),
    middlewareHelper: getMiddleware(),
    listenerSetter: new ListenerSetter(),
    close: vi.fn()
  };

  const rendered = renderSolidJSTab(ChatType, tab as any, document.createElement('div'));
  dispose = rendered.dispose;
  await rendered.ready;

  // * no language pack here: a row's title is its key
  const findRow = (title: string) => Array.from(content.querySelectorAll('.row'))
  .find((row) => row.querySelector('.row-title')?.textContent === title)!;
  const getSwitch = (title: string) => findRow(title).querySelector<HTMLInputElement>('input[type=checkbox]')!;
  const saveButton = content.querySelector<HTMLElement>('.btn-corner')!;
  const canSave = () => saveButton.classList.contains('is-visible');

  const approval = isBroadcast ? 'ChannelSettingsJoinRequestChannel' : 'ChannelSettingsJoinRequest';
  const isApprovalShown = () => !findRow(approval).closest('.hide');

  return {
    isApprovalShown,
    approvalShown: isApprovalShown(),
    approvalOn: getSwitch(approval).checked,
    saveShown: canSave(),
    canSave,
    content,
    leave: () => tab.middlewareHelper.destroy(),
    close: tab.close,
    pressSave: () => simulateClickEvent(saveButton),
    save: async() => {
      simulateClickEvent(saveButton);
      await vi.waitFor(() => expect(tab.close).toHaveBeenCalled());
    },
    choose: (type: 'private' | 'public') => content.querySelector<HTMLInputElement>(`input[type=radio][value=${type}]`)!.click(),
    typeLink: (username: string) => {
      const input = content.querySelector<HTMLInputElement>('input[name=group-public-link]')!;
      input.value = 't.me/' + username;
      simulateEvent(input, 'input');
    },
    getSwitch,
    appChatsManager,
    appProfileManager
  };
}

function updateChat(changes: Partial<Chat.channel>) {
  const chat = mirroredChats[CHAT_ID] as Chat.channel;
  mirroredChats[CHAT_ID] = {...chat, ...changes, pFlags: {...chat.pFlags, ...changes.pFlags}};
  rootScope.dispatchEventSingle('chat_update', CHAT_ID);
}

const ownUsername: Username = {_: 'username', pFlags: {editable: true, active: true}, username: 'mygroup'};
const giftUsername: Username = {_: 'username', pFlags: {active: true}, username: 'gift'};

describe('a channel\'s type screen', () => {
  test('has the approval switch only while the channel is private', async() => {
    const shown = await open({username: 'publicchannel'}, {isBroadcast: true});
    expect(shown).toMatchObject({approvalShown: false, saveShown: false});
    shown.choose('private');
    expect(shown.isApprovalShown()).toBe(true);
    shown.choose('public');
    expect(shown.isApprovalShown()).toBe(false);
  });

  test('has the approval switch for a private channel', async() => {
    expect(await open({pFlags: {join_request: true}}, {isBroadcast: true})).toMatchObject({approvalShown: true, approvalOn: true, saveShown: false});
  });
});

describe('a group\'s type screen', () => {
  test('shows a public group\'s approval of new members on, with nothing to save', async() => {
    const shown = await open({username: 'publicgroup', pFlags: {join_request: true}});
    expect(shown).toMatchObject({approvalShown: true, approvalOn: true, saveShown: false});
    expect(shown.appChatsManager.toggleJoinRequest).not.toHaveBeenCalled();
  });

  test('shows a public group\'s approval off when it is off', async() => {
    const shown = await open({username: 'publicgroup'});
    expect(shown).toMatchObject({approvalShown: true, approvalOn: false, saveShown: false});
  });

  test('can be made private when public by a collectible username only', async() => {
    const shown = await open({usernames: [giftUsername]});
    expect(shown.canSave()).toBe(false);
    shown.choose('private');
    expect(shown.canSave()).toBe(true);
  });

  test('has the approval switch for a private supergroup, on when it was turned on elsewhere', async() => {
    const shown = await open({pFlags: {join_request: true}});
    expect(shown).toMatchObject({approvalShown: true, approvalOn: true, saveShown: false});
  });

  test('has no approval switch for a private basic group, which it would turn into a supergroup', async() => {
    const shown = await open({_: 'chat'} as any);
    expect(shown).toMatchObject({approvalShown: false, saveShown: false});
  });

  test('saves the approval turned on together with making the group public', async() => {
    const shown = await open({});
    shown.choose('public');
    shown.typeLink('newgroup');
    await vi.waitFor(() => expect(shown.canSave()).toBe(true));
    shown.getSwitch('ChannelSettingsJoinRequest').click();
    await shown.save();
    expect(shown.appChatsManager.updateUsername).toHaveBeenCalledWith(CHAT_ID, 'newgroup');
    expect(shown.appChatsManager.toggleJoinRequest).toHaveBeenCalledExactlyOnceWith(CHAT_ID, true, {applyToInvites: false});
  });

  test('leaves alone the approval of a channel\'s discussion group, hidden while anyone may write there', async() => {
    const shown = await open({pFlags: {join_request: true}}, {linkedChatId: 400 as ChatId});
    expect(shown).toMatchObject({approvalShown: false, approvalOn: true, saveShown: false});
    shown.getSwitch('ChannelSettingsJoinToSend').click();
    expect(shown.getSwitch('ChannelSettingsJoinRequest').checked).toBe(true);
    await shown.save();
    expect(shown.appChatsManager.toggleJoinToSend).toHaveBeenCalledExactlyOnceWith(CHAT_ID, true);
    expect(shown.appChatsManager.toggleJoinRequest).not.toHaveBeenCalled();
  });

  test('does not turn the approval on for a basic group left private', async() => {
    const shown = await open({_: 'chat'} as any);
    shown.choose('public');
    shown.getSwitch('ChannelSettingsJoinRequest').click();
    shown.choose('private');
    await shown.save();
    expect(shown.appChatsManager.toggleJoinRequest).not.toHaveBeenCalled();
  });

  test('keeps the approval just turned on when the chat is updated before it is saved', async() => {
    const shown = await open({username: 'publicgroup'});
    shown.getSwitch('ChannelSettingsJoinRequest').click();
    updateChat({title: 'Renamed'});
    expect(shown.getSwitch('ChannelSettingsJoinRequest').checked).toBe(true);
    await shown.save();
    expect(shown.appChatsManager.toggleJoinRequest).toHaveBeenCalledWith(CHAT_ID, true, {applyToInvites: false});
  });

  test('follows the approval another admin turned on when it was not touched here', async() => {
    const shown = await open({username: 'publicgroup'});
    updateChat({pFlags: {join_request: true}});
    expect(shown.getSwitch('ChannelSettingsJoinRequest').checked).toBe(true);
    expect(shown.canSave()).toBe(false);
  });

  test('puts the saving restriction back and says so when the server refuses it', async() => {
    vi.spyOn(console, 'error').mockImplementationOnce(() => {});
    const shown = await open({username: 'publicgroup'});
    shown.appProfileManager.toggleNoForwards.mockRejectedValue({type: 'CHAT_ADMIN_REQUIRED', code: 400});
    const input = shown.getSwitch('RestrictSavingContent');
    input.click();
    await pause(0);
    expect(shown.appProfileManager.toggleNoForwards).toHaveBeenCalledWith(CHAT_ID.toPeerId(true), true);
    expect(input.checked).toBe(false);
    expect(input.disabled).toBe(false);
    expect(toastNew).toHaveBeenCalledWith({langPackKey: 'Error.AnError'});
  });

  test('leaves a basic group alone when it is put back to private after a link was typed', async() => {
    const shown = await open({_: 'chat'} as any);
    shown.choose('public');
    shown.typeLink('newgroup');
    await vi.waitFor(() => expect(shown.canSave()).toBe(true));
    shown.choose('private');
    expect(shown.canSave()).toBe(false);
    await shown.save();
    expect(shown.appChatsManager.migrateChat).not.toHaveBeenCalled();
  });

  test('can be put back to private once a collectible username was shown on it', async() => {
    const shown = await open({usernames: [{...giftUsername, pFlags: {}}]});
    shown.choose('public');
    expect(shown.canSave()).toBe(false);
    updateChat({usernames: [giftUsername]});
    shown.choose('private');
    expect(shown.canSave()).toBe(true);
  });

  test('drops the group\'s own link and keeps the collectible one', async() => {
    const shown = await open({usernames: [ownUsername, giftUsername]});
    shown.typeLink('');
    expect(shown.canSave()).toBe(true);
    await shown.save();
    expect(shown.appChatsManager.updateUsername).toHaveBeenCalledExactlyOnceWith(CHAT_ID, '');
    expect(shown.appChatsManager.makeChannelPrivate).not.toHaveBeenCalled();
  });

  test.each([
    ['the only one', [ownUsername]],
    ['the only one shown', [ownUsername, {...giftUsername, pFlags: {}}]]
  ])('does not drop the group\'s own link when it is %s', async(_, usernames) => {
    const shown = await open({usernames});
    shown.typeLink('');
    expect(shown.canSave()).toBe(false);
  });

  test.each([
    ['a supergroup', {}],
    ['a basic group', {_: 'chat'} as any]
  ])('saves nothing of %s made public without a link', async(_, chat) => {
    const shown = await open(chat);
    shown.choose('public');
    shown.getSwitch('ChannelSettingsJoinRequest').click();
    shown.pressSave();
    await pause(0);
    expect(shown.appChatsManager.toggleJoinRequest).not.toHaveBeenCalled();
    expect(shown.close).not.toHaveBeenCalled();
    expect(shown.content.querySelector('.input-field-input.error')).not.toBeNull();
  });

  test('saves nothing of a link changed since it was checked', async() => {
    const shown = await open({_: 'chat'} as any);
    shown.choose('public');
    shown.typeLink('newgroup');
    await vi.waitFor(() => expect(shown.canSave()).toBe(true));
    shown.appChatsManager.checkUsername.mockReturnValue(new Promise(() => {}));
    shown.typeLink('newgroup1');
    shown.pressSave();
    await pause(0);
    expect(shown.appChatsManager.migrateChat).not.toHaveBeenCalled();
    expect(shown.appChatsManager.updateUsername).not.toHaveBeenCalled();
    expect(shown.close).not.toHaveBeenCalled();
  });

  describe('over the limit of public links', () => {
    const OLD_GROUP = (301 as ChatId).toPeerId(true), OLD_CHANNEL = (302 as ChatId).toPeerId(true);
    const makeChannelPrivate = vi.fn(async() => true);

    beforeEach(() => {
      makeChannelPrivate.mockClear();
      rootScope.managers = {appChatsManager: {
        getAdminedPublicChannels: async() => [
          {_: 'channel', id: 301, pFlags: {megagroup: true}, username: 'oldgroup'},
          {_: 'channel', id: 302, pFlags: {broadcast: true}, username: 'oldchannel'},
          {_: 'channel', id: 303, pFlags: {megagroup: true}}
        ],
        makeChannelPrivate
      }} as any;
    });

    /** The limit is told of with one's public chats, and the links of the chosen ones are given up */
    const revoke = async(...chosen: PeerId[]) => {
      await vi.waitFor(() => expect(selector.renderResultsFunc).toHaveBeenCalledExactlyOnceWith([OLD_GROUP, OLD_CHANNEL]));
      expect(showLimitPopup).toHaveBeenCalledExactlyOnceWith('links', expect.any(Function));
      expect(toastNew).not.toHaveBeenCalled();
      selector.chosen = chosen;
      selector.options.onChange(chosen.length);
      return limitPopup.buttons[0].callback!();
    };

    test('a link given up lets the new one be saved', async() => {
      const shown = await open({});
      shown.choose('public');
      shown.typeLink('newgroup');
      await vi.waitFor(() => expect(shown.canSave()).toBe(true));
      shown.appChatsManager.updateUsername.mockRejectedValueOnce({type: 'CHANNELS_ADMIN_PUBLIC_TOO_MUCH'});
      shown.pressSave();
      await revoke(OLD_GROUP);

      expect(confirmationPopup).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        descriptionLangKey: 'RevokeLinkAlert',
        descriptionLangArgs: ['t.me/oldgroup', 'title of ' + OLD_GROUP]
      }));
      expect(makeChannelPrivate.mock.calls).toEqual([[301]]);
      await vi.waitFor(() => expect(shown.close).toHaveBeenCalled());
      expect(shown.appChatsManager.updateUsername.mock.calls).toEqual([[CHAT_ID, 'newgroup'], [CHAT_ID, 'newgroup']]);
    });

    const typeOverLimit = async() => {
      const shown = await open({});
      shown.appChatsManager.checkUsername.mockRejectedValueOnce({type: 'CHANNELS_ADMIN_PUBLIC_TOO_MUCH'});
      shown.choose('public');
      shown.typeLink('newgroup');
      await vi.waitFor(() => expect(showLimitPopup).toHaveBeenCalled());
      expect(shown.content.querySelector<HTMLInputElement>('input[type=radio][value=private]')!.checked).toBe(true);
      expect(shown.content.querySelector('input[name=group-public-link]')!.closest('.hide')).not.toBeNull();
      return shown;
    };

    test('the group goes back to private, and is public with the same link once others are given up', async() => {
      const shown = await typeOverLimit();
      await revoke(OLD_GROUP, OLD_CHANNEL);
      expect(confirmationPopup).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({descriptionLangKey: 'RevokeLinksAlert'}));
      expect(makeChannelPrivate.mock.calls).toEqual([[301], [302]]);
      await vi.waitFor(() => expect(shown.canSave()).toBe(true));
      expect(shown.content.querySelector<HTMLInputElement>('input[type=radio][value=public]')!.checked).toBe(true);
      expect(shown.appChatsManager.checkUsername.mock.calls).toEqual([[CHAT_ID, 'newgroup'], [CHAT_ID, 'newgroup']]);
    });

    test('nothing is given up unless it is confirmed, and the group stays private when the popup is closed', async() => {
      const shown = await typeOverLimit();
      confirmationPopup.mockRejectedValueOnce(undefined);
      await expect(revoke(OLD_CHANNEL)).rejects.toBeUndefined();
      expect(confirmationPopup).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({descriptionLangKey: 'RevokeLinkAlertChannel'}));
      limitPopup.close!();
      await pause(0);
      expect(makeChannelPrivate).not.toHaveBeenCalled();
      expect(shown.canSave()).toBe(false);
      expect(shown.appChatsManager.checkUsername).toHaveBeenCalledOnce();
      expect(toastNew).not.toHaveBeenCalled();
    });
  });

  test('says nothing of the limit once the screen was left', async() => {
    const checked = deferredPromise<boolean>();
    const shown = await open({});
    shown.appChatsManager.checkUsername.mockReturnValue(checked);
    shown.choose('public');
    shown.typeLink('newgroup');
    await vi.waitFor(() => expect(shown.appChatsManager.checkUsername).toHaveBeenCalled());
    shown.leave();
    checked.reject({type: 'CHANNELS_ADMIN_PUBLIC_TOO_MUCH'});
    await pause(0);
    expect(showLimitPopup).not.toHaveBeenCalled();
  });

  test('opens for a group that has no invite link yet, and shows the link once it is made', async() => {
    const made = deferredPromise<string>();
    const {content} = await open({}, {getChatInviteLink: () => made});
    expect(content.textContent).toContain('MegaPublic');
    made.resolve('https://t.me/+made');
    await vi.waitFor(() => expect(content.textContent).toContain('https://t.me/+made'));
  });

  describe('asks about the links already given out', () => {
    const turnOn = async(invites: number[] | Promise<number[]>, chat: Partial<Chat.channel> = {}) => {
      const shown = await open(chat, {invites});
      shown.getSwitch('ChannelSettingsJoinRequest').click();
      return shown;
    };

    test.each([
      ['told to', () => Promise.resolve(), true],
      ['told not to', () => Promise.reject('canceled'), false]
    ])('and changes them only as answered: %s', async(_, answer, applyToInvites) => {
      confirmationPopup.mockImplementationOnce(answer);
      const shown = await turnOn([2, 1]);
      await shown.save();
      expect(confirmationPopup).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({descriptionLangArgs: [3], rejectWithReason: true}));
      expect(shown.appChatsManager.toggleJoinRequest).toHaveBeenCalledExactlyOnceWith(CHAT_ID, true, {applyToInvites});
    });

    test('and saves nothing when closed unanswered', async() => {
      confirmationPopup.mockImplementationOnce(() => Promise.reject('closed'));
      const shown = await turnOn([1]);
      shown.pressSave();
      await vi.waitFor(() => expect(confirmationPopup).toHaveBeenCalled());
      await pause(0);
      expect(shown.appChatsManager.toggleJoinRequest).not.toHaveBeenCalled();
      expect(shown.close).not.toHaveBeenCalled();
      expect(toastNew).not.toHaveBeenCalled();
      expect(shown.content.querySelector<HTMLButtonElement>('.btn-corner')!.disabled).toBe(false);
    });

    test('and saves what was there at the press, not what was chosen while the links were counted', async() => {
      const counted = deferredPromise<number[]>();
      const shown = await turnOn(counted, {username: 'publicgroup'});
      shown.pressSave();
      shown.choose('private');
      counted.resolve([]);
      await vi.waitFor(() => expect(shown.close).toHaveBeenCalled());
      expect(shown.appChatsManager.makeChannelPrivate).not.toHaveBeenCalled();
      expect(shown.appChatsManager.toggleJoinRequest).toHaveBeenCalledExactlyOnceWith(CHAT_ID, true, {applyToInvites: false});
    });

    test('but not over what is open once the screen was left, and saves nothing', async() => {
      const counted = deferredPromise<number[]>();
      const shown = await turnOn(counted);
      shown.pressSave();
      shown.leave();
      counted.resolve([1]);
      await pause(0);
      expect(confirmationPopup).not.toHaveBeenCalled();
      expect(shown.appChatsManager.toggleJoinRequest).not.toHaveBeenCalled();
    });

    test('unless there are none', async() => {
      const shown = await turnOn([0]);
      await shown.save();
      expect(confirmationPopup).not.toHaveBeenCalled();
      expect(shown.appChatsManager.toggleJoinRequest).toHaveBeenCalledExactlyOnceWith(CHAT_ID, true, {applyToInvites: false});
    });
  });
});
