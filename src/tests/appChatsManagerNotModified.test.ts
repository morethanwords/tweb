import {ChatFull} from '@layer';
import {AppChatsManager} from '@appManagers/appChatsManager';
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
