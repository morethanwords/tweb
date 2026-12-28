import {ChatFull} from '@layer';
import {AppChatsManager} from '@appManagers/appChatsManager';
import {AppProfileManager} from '@appManagers/appProfileManager';
import '@helpers/peerIdPolyfill';

const chatId = 100 as ChatId;

function setup(invokeApi: ReturnType<typeof vi.fn>, isChannel: boolean) {
  const full = {_: 'chatFull', about: 'old'} as unknown as ChatFull.chatFull;
  const modifyCachedFullChat = vi.fn((_id: ChatId, modify: (f: ChatFull) => void) => modify(full));
  const onChatUpdated = vi.fn();
  const manager = Object.assign(Object.create(AppChatsManager.prototype), {
    apiManager: {invokeApi},
    appProfileManager: {modifyCachedFullChat},
    appPeersManager: {getInputPeerById: () => ({_: 'inputPeerChat'})},
    isChannel: () => isChannel,
    isCommunity: () => false,
    getChannelInput: () => ({_: 'inputChannel'}),
    onChatUpdated
  }) as AppChatsManager;
  return {manager, full, onChatUpdated};
}

describe('AppChatsManager.editTitle', () => {
  test.each([
    ['CHAT_NOT_MODIFIED', 'a channel', true],
    ['CHAT_NOT_MODIFIED', 'a basic group', false],
    ['CHAT_TITLE_NOT_MODIFIED', 'a channel', true]
  ])('treats %s of %s as success', async(type, _name, isChannel) => {
    const t = setup(vi.fn().mockRejectedValue({type}), isChannel);
    await expect(t.manager.editTitle(chatId, 'same')).resolves.toBeUndefined();
  });

  it('still passes other errors on', async() => {
    const error = {type: 'CHAT_TITLE_EMPTY'};
    const t = setup(vi.fn().mockRejectedValue(error), true);
    await expect(t.manager.editTitle(chatId, '')).rejects.toBe(error);
  });
});

describe('AppChatsManager.makeChannelPrivate', () => {
  const make = (error: Partial<ApiError>) => {
    const calls: string[] = [];
    const {manager} = setup(vi.fn((method: string) => {
      calls.push(method);
      return method === 'channels.updateUsername' ? Promise.reject(error) : Promise.resolve(method === 'channels.getChannels' ? {chats: []} : true);
    }), true);
    Object.assign(manager, {saveApiChats: vi.fn()});
    return {manager, calls};
  };

  it('of a channel public by a collectible username only succeeds, and the channel is asked for again', async() => {
    const {manager, calls} = make({type: 'USERNAME_NOT_MODIFIED'});
    await expect(manager.makeChannelPrivate(chatId)).resolves.toBe(true);
    expect(calls).toEqual(['channels.updateUsername', 'channels.deactivateAllUsernames', 'channels.getChannels']);
  });

  it('a link the channel already has is taken as saved', async() => {
    await expect(make({type: 'USERNAME_NOT_MODIFIED'}).manager.updateUsername(chatId, 'same')).resolves.toBe(true);
  });

  it('still passes other errors on', async() => {
    const error = {type: 'CHAT_ADMIN_REQUIRED'} as const;
    await expect(make(error).manager.makeChannelPrivate(chatId)).rejects.toBe(error);
  });
});

describe('AppChatsManager.editAbout', () => {
  test.each(['CHAT_ABOUT_NOT_MODIFIED', 'CHAT_NOT_MODIFIED'])('treats %s as success and keeps the cached about in line', async(type) => {
    const t = setup(vi.fn().mockRejectedValue({type}), true);
    await expect(t.manager.editAbout(chatId, 'new')).resolves.toBeUndefined();
    expect(t.full.about).toBe('new');
  });

  it('still passes other errors on and leaves the cache alone', async() => {
    const error = {type: 'CHAT_ABOUT_TOO_LONG'};
    const t = setup(vi.fn().mockRejectedValue(error), true);
    await expect(t.manager.editAbout(chatId, 'new')).rejects.toBe(error);
    expect(t.full.about).toBe('old');
  });
});

describe('a setting that is already as asked', () => {
  const calls: [string, (invokeApi: () => Promise<never>) => Promise<unknown>][] = [
    ['restricted saving', (invokeApi) => {
      const manager = Object.assign(Object.create(AppProfileManager.prototype), {
        apiManager: {invokeApi},
        appPeersManager: {getInputPeerById: () => ({_: 'inputPeerUser'})}
      }) as AppProfileManager;
      return manager.toggleNoForwards((7 as UserId).toPeerId(false), true);
    }]
  ];

  it.each(calls)('%s: is a success', async(_name, call) => {
    await expect(call(async() => { throw {type: 'CHAT_NOT_MODIFIED'}; })).resolves.toBeUndefined();
  });

  it('slow mode and boosts: the cached full chat takes the new value', async() => {
    const {manager, full} = setup(vi.fn().mockRejectedValue({type: 'CHAT_NOT_MODIFIED'}), true);
    Object.assign(manager, {migrateChat: async(id: ChatId) => id, onChatUpdatedForce: vi.fn()} as object);
    await manager.toggleSlowMode(chatId, 10);
    await manager.setBoostsToUnblockRestrictions(chatId, 2);
    expect(full).toMatchObject({slowmode_seconds: 10, boosts_unrestrict: 2});
  });

  it.each(calls)('%s: other errors are passed on', async(_name, call) => {
    const error = {type: 'CHAT_ADMIN_REQUIRED'};
    await expect(call(async() => { throw error; })).rejects.toBe(error);
  });
});

describe('a setting saved again', () => {
  const save: [string, (manager: AppChatsManager) => Promise<unknown>][] = [
    ['what members may do', (manager) => manager.editChatDefaultBannedRights(chatId, {_: 'chatBannedRights', pFlags: {}, until_date: 0})],
    ['the price of messages', (manager) => manager.updateChannelPaidMessagesPrice(chatId, 5)],
    ['the hidden members', (manager) => manager.toggleParticipantsHidden(chatId, true)],
    ['the signatures', (manager) => manager.toggleSignatures(chatId, true, false)],
    ['the slow mode', (manager) => manager.toggleSlowMode(chatId, 10)],
    ['the boosts that lift the restrictions', (manager) => manager.setBoostsToUnblockRestrictions(chatId, 1)],
    ['the join requests', (manager) => manager.toggleJoinRequest(chatId, true)]
  ];
  const setupChannel = (type: string) => {
    const {manager} = setup(vi.fn().mockRejectedValue({type}), true);
    return Object.assign(manager, {
      getChat: () => ({_: 'channel', id: chatId, pFlags: {megagroup: true}}),
      migrateChat: async(id: ChatId) => id,
      onChatChanged: vi.fn(),
      onChatUpdatedForce: vi.fn()
    }) as AppChatsManager;
  };

  test.each(save)('treats %s as saved when it is so already', async(_name, change) => {
    await expect(change(setupChannel('CHAT_NOT_MODIFIED'))).resolves.toBeUndefined();
  });

  it('keeps what members may do as the server has it, so that the old rights can be put back', async() => {
    const manager = setupChannel('CHAT_NOT_MODIFIED');
    const rights = (pFlags: object) => ({_: 'chatBannedRights' as const, pFlags, until_date: 0});
    const chat = {_: 'channel', id: chatId, pFlags: {megagroup: true}, default_banned_rights: rights({})};
    const onChatChanged = vi.fn();
    Object.assign(manager, {getChat: () => chat, onChatChanged} as object);
    await manager.editChatDefaultBannedRights(chatId, rights({send_media: true}));
    expect(chat.default_banned_rights).toEqual(rights({send_media: true}));
    expect(onChatChanged).toHaveBeenCalledExactlyOnceWith(chat);
  });

  test.each(save)('still passes other errors about %s on', async(_name, change) => {
    await expect(change(setupChannel('CHAT_ADMIN_REQUIRED'))).rejects.toMatchObject({type: 'CHAT_ADMIN_REQUIRED'});
  });
});
