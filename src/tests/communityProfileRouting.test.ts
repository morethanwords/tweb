import {describe, expect, it, vi} from 'vitest';
import '@helpers/peerIdPolyfill';
import {AppProfileManager} from '@appManagers/appProfileManager';

describe('Community profile routing', () => {
  it('reads Community full data from the shared Profile cache', () => {
    const communityId = 123 as ChatId;
    const full = {
      _: 'communityFull',
      pFlags: {},
      id: communityId,
      about: 'Community'
    } as any;
    const invokeApiSingleProcess = vi.fn(() => {
      throw new Error('A fresh request must not be used for a valid cached Full');
    });
    const manager = new AppProfileManager();
    Object.assign(manager as any, {
      chatsFull: {[communityId]: full},
      fullExpiration: {
        [communityId.toPeerId(true)]: Date.now() + 60_000
      },
      appChatsManager: {
        isCommunity: (chatId: ChatId) => chatId === communityId,
        isChannel: vi.fn(() => false)
      },
      apiManager: {invokeApiSingleProcess}
    });

    expect(manager.getChatFull(communityId)).toBe(full);
    expect(manager.getCachedFullChat(communityId)).toBe(full);
    expect(invokeApiSingleProcess).not.toHaveBeenCalled();
  });

  // * a basic group's full chat asked anew after a change must not join the request sent before it
  it('asks a basic group\'s full chat anew, not by joining the request already in flight, when told to override', async() => {
    const chatId = 321 as ChatId;
    const invokeApiSingleProcess = vi.fn(async() => ({_: 'chatFull'}));
    const manager = new AppProfileManager();
    Object.assign(manager as any, {
      chatsFull: {},
      fullExpiration: {},
      appChatsManager: {
        isCommunity: () => false,
        isChannel: () => false
      },
      appNotificationsManager: {getSettingsClock: () => 0},
      apiManager: {invokeApiSingleProcess}
    });

    await manager.getChatFull(chatId, true);

    expect(invokeApiSingleProcess).toHaveBeenCalledWith(expect.objectContaining({
      method: 'messages.getFullChat',
      options: {overwrite: true}
    }));
  });
});
