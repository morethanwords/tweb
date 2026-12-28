import {describe, expect, it, vi} from 'vitest';
import '@helpers/peerIdPolyfill';
import deferredPromise from '@helpers/cancellablePromise';
import type {ChatFull, ExportedChatInvite} from '@layer';
import {AppProfileManager} from '@appManagers/appProfileManager';
import AppChatInvitesManager from '@appManagers/appChatInvitesManager';
import makeApiManagerMethods from '@/tests/helpers/apiManagerMethods';

const CHAT_ID = 5 as ChatId;
const invite = (link: string): ExportedChatInvite.chatInviteExported => ({
  _: 'chatInviteExported',
  pFlags: {permanent: true},
  link,
  admin_id: 1,
  date: 0
});

function setup(exportedInvite?: ExportedChatInvite, listed: ExportedChatInvite[] = []) {
  const full = {_: 'channelFull', id: CHAT_ID, pFlags: {}, exported_invite: exportedInvite} as ChatFull.channelFull;
  const invokeApi = vi.fn().mockResolvedValue(invite('https://t.me/+new'));
  const dispatchEvent = vi.fn();
  const manager = Object.assign(Object.create(AppProfileManager.prototype), {
    chatsFull: {[CHAT_ID]: full},
    getChatFull: async() => full,
    apiManager: makeApiManagerMethods((method, params) => invokeApi(method, params)),
    appPeersManager: {getInputPeerById: () => ({_: 'inputPeerChannel', channel_id: CHAT_ID, access_hash: 0})},
    appChatInvitesManager: {getExportedChatInvites: async() => ({invites: listed})},
    rootScope: {dispatchEvent}
  }) as AppProfileManager;

  return {manager, full, invokeApi, dispatchEvent};
}

const expectPermanentExport = (invokeApi: ReturnType<typeof vi.fn>) => {
  expect(invokeApi).toHaveBeenCalledWith('messages.exportChatInvite', expect.objectContaining({legacy_revoke_permanent: true}));
};

describe('a chat\'s permanent invite link', () => {
  it('revoked, is made anew in place of the old one, and the profile shows the new one', async() => {
    const {manager, full, invokeApi, dispatchEvent} = setup(invite('https://t.me/+old'));
    await expect(manager.getChatInviteLink(CHAT_ID, true)).resolves.toBe('https://t.me/+new');

    expectPermanentExport(invokeApi);
    expect((full.exported_invite as ExportedChatInvite.chatInviteExported).link).toBe('https://t.me/+new');
    expect(dispatchEvent).toHaveBeenCalledWith('chat_full_update', CHAT_ID);
  });

  it('is the one the chat has, when asked for', async() => {
    const {manager, invokeApi} = setup(invite('https://t.me/+old'));
    await expect(manager.getChatInviteLink(CHAT_ID)).resolves.toBe('https://t.me/+old');
    expect(invokeApi).not.toHaveBeenCalled();
  });

  it('is made when the chat has none yet', async() => {
    const {manager, invokeApi} = setup();
    await expect(manager.getChatInviteLink(CHAT_ID)).resolves.toBe('https://t.me/+new');
    expectPermanentExport(invokeApi);
  });

  it('is the listed one when the full chat came without it: making another would revoke it', async() => {
    const revoked = {...invite('https://t.me/+revoked'), pFlags: {permanent: true, revoked: true}} as ExportedChatInvite;
    const {manager, full, invokeApi} = setup(undefined, [revoked, {...invite('https://t.me/+more'), pFlags: {}}, invite('https://t.me/+listed')]);
    await expect(manager.getChatInviteLink(CHAT_ID)).resolves.toBe('https://t.me/+listed');
    expect(invokeApi).not.toHaveBeenCalled();
    expect((full.exported_invite as ExportedChatInvite.chatInviteExported).link).toBe('https://t.me/+listed');
  });

  it('is made once for asks that overlap, so neither revokes the link the other hands out', async() => {
    const {manager, invokeApi} = setup();
    await expect(Promise.all([manager.getChatInviteLink(CHAT_ID), manager.getChatInviteLink(CHAT_ID)]))
    .resolves.toEqual(['https://t.me/+new', 'https://t.me/+new']);
    expect(invokeApi).toHaveBeenCalledTimes(1);
  });

  it('is the one made while the list was on its way to a second ask', async() => {
    const {manager, invokeApi} = setup();
    const late = deferredPromise<{invites: ExportedChatInvite[]}>();
    (manager as any).appChatInvitesManager.getExportedChatInvites = vi.fn(async() => ({invites: []})).mockReturnValueOnce(late as any);
    const second = manager.getChatInviteLink(CHAT_ID);
    await manager.getChatInviteLink(CHAT_ID);
    invokeApi.mockResolvedValue(invite('https://t.me/+another'));
    late.resolve({invites: []});

    await expect(second).resolves.toBe('https://t.me/+new');
    expect(invokeApi).toHaveBeenCalledTimes(1);
  });
});

describe('a chat\'s link revoked on its invite links screen', () => {
  const revoke = (profileManager: AppProfileManager, link: string) => {
    const invites = Object.assign(Object.create(AppChatInvitesManager.prototype), {
      apiManager: {invokeApi: vi.fn().mockResolvedValue({
        _: 'messages.exportedChatInviteReplaced',
        invite: {...invite(link), pFlags: {permanent: true, revoked: true}},
        new_invite: invite('https://t.me/+new'),
        users: []
      })},
      appChatsManager: {getInputPeer: () => ({_: 'inputPeerChannel', channel_id: CHAT_ID, access_hash: 0})},
      appUsersManager: {saveApiUsers: vi.fn()},
      appProfileManager: profileManager
    }) as AppChatInvitesManager;

    return invites.editExportedChatInvite({chatId: CHAT_ID, link, revoked: true});
  };

  it('is the new one from then on', async() => {
    const {manager, invokeApi} = setup(invite('https://t.me/+old'));
    await revoke(manager, 'https://t.me/+old');

    await expect(manager.getChatInviteLink(CHAT_ID)).resolves.toBe('https://t.me/+new');
    expect(invokeApi).not.toHaveBeenCalled();
  });

  it('leaves the chat\'s own link as it is when another admin\'s was revoked', async() => {
    const {manager} = setup(invite('https://t.me/+mine'));
    await revoke(manager, 'https://t.me/+theirs');

    await expect(manager.getChatInviteLink(CHAT_ID)).resolves.toBe('https://t.me/+mine');
  });
});
