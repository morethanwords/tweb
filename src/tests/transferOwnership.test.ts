// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import lang from '@/lang';
import deferred from '@/tests/helpers/deferred';
import type {PopupPeerButton, PopupPeerOptions} from '@components/popups/peer';

const mocks = vi.hoisted(() => ({
  popups: [] as {options: any, closed: boolean}[],
  pickers: [] as any[],
  passwordStates: [] as (string | null | undefined)[],
  toastNew: vi.fn(),
  openSettingsDeepLink: vi.fn(async() => true),
  managers: {
    appUsersManager: {getUser: async() => ({_: 'user', pFlags: {}})},
    appChatsManager: {
      editCreator: vi.fn(),
      getFutureCreatorAfterLeave: vi.fn(),
      hasRights: vi.fn(async() => true),
      isBroadcast: vi.fn(async() => false),
      isChannel: vi.fn(async() => true),
      leave: vi.fn(async() => {}),
      delete: vi.fn(async() => {})
    },
    appMessagesManager: {flushHistory: vi.fn(async() => {})},
    appPeersManager: {
      isSavedDialog: vi.fn(async() => false),
      getDialogType: vi.fn(async() => 'megagroup')
    },
    passwordManager: {
      getState: vi.fn(async() => ({_: 'account.password', pFlags: {has_password: true}})),
      getInputCheckPassword: vi.fn(async(password: string) => ({_: 'inputCheckPasswordSRP', password}))
    }
  }
}));

vi.mock('@lib/langPack', async() => ({default: {}, i18n: (await import('@/tests/mocks/langPack')).i18nKey}));
vi.mock('@components/blockUserMenu', () => ({toggleBotBlocked: () => {}}));
vi.mock('@components/popups/peer', () => ({
  default: (_className: string, options: any) => {
    mocks.popups.push({options, closed: false});
  }
}));
vi.mock('@components/popups/indexTsx', () => ({
  addCancelButton: (buttons: any[]) => {
    if(!buttons.some((button) => button.isCancel)) buttons.push({langKey: 'Cancel', isCancel: true});
    return buttons;
  }
}));
vi.mock('@components/inputField', () => ({InputState: {Neutral: 0, Valid: 1, Error: 2}}));
vi.mock('@components/passwordInputField', () => ({
  default: class {
    public value = '';
    public container = document.createElement('div');
    public setState(_state: number, label?: string) {
      mocks.passwordStates.push(label);
    }
  }
}));
vi.mock('@helpers/dom/shake', () => ({default: () => {}}));
vi.mock('@components/popups/pickUser', () => ({
  default: (options: any) => {
    mocks.pickers.push(options);
  }
}));
vi.mock('@components/addMembersErrorLangKey', () => ({default: () => 'Error.AnError'}));
vi.mock('@components/toast', () => ({toastNew: mocks.toastNew}));
vi.mock('@components/wrappers/peerTitle', () => ({default: async() => document.createElement('span')}));
vi.mock('@lib/solidjs/hotReloadGuardProvider', () => ({
  hotReloadGuard: {
    appSidebarLeft: {},
    appImManager: {selectTab: async() => {}},
    tabs: {}
  }
}));
vi.mock('@lib/settingsSearch/navigate', () => ({openSettingsDeepLink: mocks.openSettingsDeepLink}));
vi.mock('@lib/rootScope', () => ({default: {managers: mocks.managers}}));

import showDeleteDialogPopup from '@components/popups/deleteDialog';
import showTransferOwnershipPopup from '@components/popups/transferOwnership';

const CHAT_ID = 100 as ChatId;
const PEER_ID = CHAT_ID.toPeerId(true);
const USER_ID = 7 as UserId;
const {appChatsManager} = mocks.managers;

const fail = (type: string) => Promise.reject({type});

async function waitPopup(index: number) {
  await vi.waitFor(() => expect(mocks.popups.length).toBeGreaterThan(index));
  return mocks.popups[index];
}

/** What a click does in the real popup: it goes, unless the button's own work says `false` */
async function click(popup: {options: PopupPeerOptions, closed: boolean}, langKey: string, checked?: Set<any>) {
  const button = popup.options.buttons!.find((button: PopupPeerButton) => button.langKey === langKey);
  expect(button, langKey).toBeDefined();
  const result = await button!.callback?.(new MouseEvent('click'), checked);
  if(result === false) return;
  popup.closed = true;
  popup.options.onCloseAfterTimeout?.();
}

function keysOf(popup: {options: PopupPeerOptions}) {
  const {description} = popup.options;
  return Array.from((description as DocumentFragment).querySelectorAll<HTMLElement>('[data-key]'), (element) => element.dataset.key);
}

const transfer = () => showTransferOwnershipPopup({chatId: CHAT_ID, userId: USER_ID, managers: mocks.managers as any});

/** The transfer agreed to, now asking for the password */
async function transferTillPassword() {
  const promise = transfer();
  await click(await waitPopup(0), 'OwnershipTransfer.ChangeOwner', new Set());
  return {promise, password: await waitPopup(1)};
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.popups.length = mocks.pickers.length = mocks.passwordStates.length = 0;
  appChatsManager.isChannel.mockResolvedValue(true);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('transferring the ownership', () => {
  test.each(['PASSWORD_TOO_FRESH_500000', 'SESSION_TOO_FRESH_80000'])('%s explains both conditions and says to come back later', async(type) => {
    appChatsManager.editCreator.mockImplementation(() => fail(type));

    await expect(transfer()).resolves.toBe(false);

    expect(mocks.popups).toHaveLength(1);
    expect(mocks.popups[0].options.titleLangKey).toBe('OwnershipTransfer.Check.Title');
    expect(keysOf(mocks.popups[0])).toEqual([
      'OwnershipTransfer.Check.Group',
      'OwnershipTransfer.Check.Password',
      'OwnershipTransfer.Check.Session',
      'OwnershipTransfer.Check.Later'
    ]);
  });

  test('without a password it offers to set one', async() => {
    appChatsManager.editCreator.mockImplementation(() => fail('PASSWORD_MISSING'));

    await transfer();
    expect(keysOf(mocks.popups[0])).not.toContain('OwnershipTransfer.Check.Later');

    await click(mocks.popups[0], 'TwoStepVerificationSetPassword');
    await vi.waitFor(() => expect(mocks.openSettingsDeepLink).toHaveBeenCalledWith('privacy/2sv', '', {}));
  });

  test('a method the server does not know is refused aloud', async() => {
    appChatsManager.editCreator.mockImplementation(() => fail('INPUT_METHOD_INVALID_1'));

    await expect(transfer()).resolves.toBe(false);
    expect(mocks.popups).toHaveLength(0);
    expect(mocks.toastNew).toHaveBeenCalledWith({langPackKey: 'Error.AnError'});
  });

  test('a wrong password keeps the field open, the right one then transfers', async() => {
    appChatsManager.editCreator.mockImplementation(async(_chatId, _userId, password?: {password: string}) => {
      if(password?.password !== 'right') throw {type: 'PASSWORD_HASH_INVALID'};
    });

    const promise = transfer();
    const confirmation = await waitPopup(0);
    expect(confirmation.options.descriptionLangKey).toBe('OwnershipTransfer.Text');
    // * asked without the password so far
    expect(appChatsManager.editCreator.mock.calls).toEqual([[CHAT_ID, USER_ID, undefined]]);
    await click(confirmation, 'OwnershipTransfer.ChangeOwner', new Set());

    const password = await waitPopup(1);
    password.options.inputField.value = 'wrong';
    await click(password, 'OwnershipTransfer.ChangeOwner');
    expect(password.closed).toBe(false);
    expect(mocks.passwordStates).toEqual(['PASSWORD_HASH_INVALID']);

    password.options.inputField.value = 'right';
    await click(password, 'OwnershipTransfer.ChangeOwner');
    expect(password.closed).toBe(true);
    await expect(promise).resolves.toBe(true);
    expect(mocks.toastNew).toHaveBeenCalledWith(expect.objectContaining({langPackKey: 'OwnershipTransfer.DoneGroup'}));
  });

  test('a refusal after the password closes the field and says why', async() => {
    appChatsManager.editCreator.mockImplementation((_chatId, _userId, password?: object) => {
      return fail(password ? 'PARTICIPANT_MISSING' : 'PASSWORD_HASH_INVALID');
    });

    const {promise, password} = await transferTillPassword();
    await click(password, 'OwnershipTransfer.ChangeOwner');

    await expect(promise).resolves.toBe(false);
    expect(password.closed).toBe(true);
    expect(mocks.toastNew).toHaveBeenCalledWith({langPackKey: 'OwnershipTransfer.Error.NotMember'});
  });
});

describe('closing the password field', () => {
  test('while the transfer is on its way still tells that the chat has a new owner', async() => {
    const answer = deferred<void>();
    appChatsManager.editCreator.mockImplementation((_chatId, _userId, password?: object) => {
      return password ? answer.promise : fail('PASSWORD_HASH_INVALID');
    });

    const {promise, password} = await transferTillPassword();
    void click(password, 'OwnershipTransfer.ChangeOwner');
    await vi.waitFor(() => expect(appChatsManager.editCreator).toHaveBeenCalledTimes(2));
    password.options.onClose();
    password.options.onCloseAfterTimeout();
    answer.resolve();

    await expect(promise).resolves.toBe(true);
    expect(mocks.toastNew).toHaveBeenCalledWith(expect.objectContaining({langPackKey: 'OwnershipTransfer.DoneGroup'}));
  });

  test('while the password is being hashed transfers nothing', async() => {
    appChatsManager.editCreator.mockImplementation((_chatId, _userId, password?: object) => {
      return password ? Promise.resolve() : fail('PASSWORD_HASH_INVALID');
    });
    const hash = deferred<any>();
    mocks.managers.passwordManager.getInputCheckPassword.mockReturnValueOnce(hash.promise);

    const {promise, password} = await transferTillPassword();
    const pressed = click(password, 'OwnershipTransfer.ChangeOwner');
    password.options.onClose();
    password.options.onCloseAfterTimeout();
    hash.resolve({_: 'inputCheckPasswordSRP'});
    await pressed;

    await expect(promise).resolves.toBe(false);
    expect(appChatsManager.editCreator).toHaveBeenCalledTimes(1);
  });

  test('before anything is sent transfers nothing', async() => {
    appChatsManager.editCreator.mockImplementation(() => fail('PASSWORD_HASH_INVALID'));

    const {promise, password} = await transferTillPassword();
    password.options.onCloseAfterTimeout();

    await expect(promise).resolves.toBe(false);
    expect(appChatsManager.editCreator).toHaveBeenCalledTimes(1);
  });
});

test.each([
  ['chat', true],
  ['saved', undefined],
  ['chat', false]
] as const)('deleting the whole history (%s, revoke %s)', async(type, revoke) => {
  const peerId = USER_ID.toPeerId(false);
  const {flushHistory} = mocks.managers.appMessagesManager;
  await showDeleteDialogPopup(peerId, type);
  const popup = mocks.popups[0];
  const description = (options: PopupPeerOptions) => lang[options.descriptionLangKey as keyof typeof lang];
  if(type === 'chat') expect(popup.options.checkboxes[0].text).toBe('DeleteMessagesOptionAlso');
  expect(description(popup.options)).toContain(type === 'chat' ? 'all message history with %1$s' : 'all your saved messages');
  expect(description(popup.options)).toContain('This action cannot be undone.');
  expect(flushHistory).not.toHaveBeenCalled();
  await click(popup, 'DeleteChatUser', revoke ? new Set(['DeleteMessagesOptionAlso']) : undefined);
  expect(mocks.popups).toHaveLength(1);
  expect(flushHistory).toHaveBeenCalledExactlyOnceWith({peerId, justClear: false, revoke});
});

describe('the owner leaving', () => {
  const pressLeave = async() => {
    await showDeleteDialogPopup(PEER_ID);
    await click(mocks.popups[0], 'DeleteMegaMenu', new Set());
  };

  const appoint = async() => {
    await click(await waitPopup(1), 'LeaveAsOwner.Appoint');
    await vi.waitFor(() => expect(mocks.pickers).toHaveLength(1));
    return {picked: mocks.pickers[0].onSelect([{peerId: (8 as UserId).toPeerId(false)}])};
  };

  test('just leaves when the server names nobody', async() => {
    appChatsManager.getFutureCreatorAfterLeave.mockImplementation(() => fail('CHAT_CREATOR_REQUIRED'));

    await pressLeave();

    await vi.waitFor(() => expect(appChatsManager.leave).toHaveBeenCalledWith(CHAT_ID));
    expect(mocks.popups).toHaveLength(1);
  });

  test('is told who gets the chat, and leaves only once it is agreed to', async() => {
    appChatsManager.getFutureCreatorAfterLeave.mockResolvedValue(USER_ID);

    await pressLeave();

    const warning = await waitPopup(1);
    expect(warning.options.descriptionLangKey).toBe('LeaveAsOwner.Text');
    expect(appChatsManager.leave).not.toHaveBeenCalled();

    await click(warning, 'ChatList.Context.LeaveGroup');
    expect(appChatsManager.leave).toHaveBeenCalledTimes(1);
  });

  test('is told that a basic group changes hands at once', async() => {
    appChatsManager.isChannel.mockResolvedValue(false);
    appChatsManager.getFutureCreatorAfterLeave.mockResolvedValue(USER_ID);

    await pressLeave();

    expect((await waitPopup(1)).options.descriptionLangKey).toBe('LeaveAsOwner.TextNow');
  });

  test('stays when the transfer to the member picked instead does not happen', async() => {
    appChatsManager.getFutureCreatorAfterLeave.mockResolvedValue(USER_ID);
    appChatsManager.editCreator.mockImplementation(() => fail('PASSWORD_TOO_FRESH_500000'));

    await pressLeave();
    await (await appoint()).picked;

    expect(appChatsManager.editCreator).toHaveBeenCalledWith(CHAT_ID, 8, undefined);
    expect(appChatsManager.leave).not.toHaveBeenCalled();
  });

  test('hands the chat over to the member picked instead, then leaves', async() => {
    appChatsManager.getFutureCreatorAfterLeave.mockResolvedValue(USER_ID);
    appChatsManager.editCreator.mockImplementation(async(_chatId, _userId, password?: object) => {
      if(!password) throw {type: 'PASSWORD_HASH_INVALID'};
    });

    await pressLeave();
    const {picked} = await appoint();
    await click(await waitPopup(2), 'LeaveAsOwner.AppointAndLeaveGroup', new Set());
    expect(appChatsManager.leave).not.toHaveBeenCalled();
    await click(await waitPopup(3), 'LeaveAsOwner.AppointAndLeaveGroup');
    await picked;

    expect(appChatsManager.editCreator).toHaveBeenLastCalledWith(CHAT_ID, 8, expect.objectContaining({_: 'inputCheckPasswordSRP'}));
    expect(appChatsManager.leave).toHaveBeenCalledTimes(1);
  });

  test('is told when the chat could not be left', async() => {
    appChatsManager.getFutureCreatorAfterLeave.mockResolvedValue(undefined);
    appChatsManager.leave.mockImplementationOnce(() => fail('CHANNEL_PRIVATE'));

    await pressLeave();

    await vi.waitFor(() => expect(mocks.toastNew).toHaveBeenCalledWith({langPackKey: 'Error.AnError'}));
  });

  describe('of a basic group, which stays in the list once left', () => {
    const {flushHistory} = mocks.managers.appMessagesManager;

    const deleteForOneself = async(peerType: 'group' | 'megagroup') => {
      appChatsManager.isChannel.mockResolvedValue(peerType !== 'group');
      appChatsManager.getFutureCreatorAfterLeave.mockResolvedValue(undefined);
      await showDeleteDialogPopup(PEER_ID, peerType);
      await click(mocks.popups[0], 'DeleteMegaMenu', new Set());
      await vi.waitFor(() => expect(appChatsManager.leave).toHaveBeenCalledWith(CHAT_ID));
    };

    test('clears it from the list too', async() => {
      await deleteForOneself('group');
      await vi.waitFor(() => expect(flushHistory).toHaveBeenCalledWith({peerId: PEER_ID}));
    });

    test('clears it even when it had been left before', async() => {
      appChatsManager.leave.mockImplementationOnce(() => fail('USER_NOT_PARTICIPANT'));
      await deleteForOneself('group');
      await vi.waitFor(() => expect(flushHistory).toHaveBeenCalledWith({peerId: PEER_ID}));
      expect(mocks.toastNew).not.toHaveBeenCalled();
    });

    test('leaves the history of a supergroup alone', async() => {
      await deleteForOneself('megagroup');
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(flushHistory).not.toHaveBeenCalled();
    });
  });

  test('is not asked when the chat is deleted for everyone', async() => {
    await showDeleteDialogPopup(PEER_ID);
    await click(mocks.popups[0], 'DeleteMegaMenu', new Set(['DeleteChat.DeleteGroupForAll']));

    expect(appChatsManager.delete).toHaveBeenCalledWith(CHAT_ID);
    expect(appChatsManager.getFutureCreatorAfterLeave).not.toHaveBeenCalled();
  });
});
