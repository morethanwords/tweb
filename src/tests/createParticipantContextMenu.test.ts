// @vitest-environment ./src/tests/domEnv.ts
import {beforeEach, describe, expect, it, vi} from 'vitest';
import '@helpers/peerIdPolyfill';

const mocks = vi.hoisted(() => ({
  showAddMembersError: vi.fn(),
  appImManager: {
    setInnerPeer: vi.fn()
  },
  contextMenuOptions: undefined as any,
  getChat: vi.fn(),
  hasRights: vi.fn(),
  isBroadcast: vi.fn(),
  addToChat: vi.fn(),
  editBanned: vi.fn(),
  kickFromChat: vi.fn(),
  confirmMemberRemoval: vi.fn(),
  toastError: vi.fn()
}));

vi.mock('@components/confirmMemberRemoval', () => ({default: mocks.confirmMemberRemoval}));
vi.mock('@components/toastError', () => ({default: mocks.toastError}));

vi.mock('@helpers/dom/createContextMenu', () => ({
  default: (options: any) => {
    mocks.contextMenuOptions = options;
    return options;
  }
}));

vi.mock('@helpers/dom/findUpClassName', () => ({
  default: (target: HTMLElement) => target
}));

vi.mock('@components/addChatUsers', () => ({
  handleMissingInvitees: vi.fn(),
  showAddMembersError: mocks.showAddMembersError
}));

vi.mock('@components/solidJsTabs/tabs', () => ({
  openUserPermissionsTab: vi.fn()
}));

vi.mock('@lib/appImManager', () => ({
  default: mocks.appImManager
}));

vi.mock('@lib/rootScope', () => ({
  default: {
    myId: (1 as UserId).toPeerId(false),
    managers: {
      appChatsManager: {
        addToChat: mocks.addToChat,
        editBanned: mocks.editBanned,
        getChat: mocks.getChat,
        hasRights: mocks.hasRights,
        isBroadcast: mocks.isBroadcast,
        kickFromChat: mocks.kickFromChat
      }
    }
  }
}));

import createParticipantContextMenu
from '@helpers/dom/createParticipantContextMenu';
import * as mocked1 from '@components/solidJsTabs/tabs';
import * as mocked2 from '@lib/appImManager';
import {registerHotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {makeBannedParticipant} from '@/tests/helpers/participants';

// the code under test reads the top level from the registry, not from the modules mocked above
registerHotReloadGuard({
  appImManager: (mocked2 as any).default,
  tabs: {...mocked1} as any
});


const chatId = 10 as ChatId;
const participantId = (20 as UserId).toPeerId(false);

async function openContextMenu(target: HTMLElement) {
  mocks.contextMenuOptions.findElement({target});
  await mocks.contextMenuOptions.onOpen();
  return mocks.contextMenuOptions.buttons.filter((button: any) => {
    return !button.verify || button.verify();
  });
}

describe('createParticipantContextMenu', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.contextMenuOptions = undefined;
    mocks.getChat.mockResolvedValue({
      _: 'channel',
      pFlags: {megagroup: true, creator: true},
      id: chatId,
      access_hash: '1',
      title: 'Chat',
      photo: {_: 'chatPhotoEmpty'},
      date: 1
    });
    mocks.hasRights.mockResolvedValue(true);
    mocks.isBroadcast.mockResolvedValue(false);
    mocks.addToChat.mockResolvedValue([]);
    mocks.editBanned.mockResolvedValue(undefined);
    mocks.kickFromChat.mockResolvedValue(undefined);
    mocks.confirmMemberRemoval.mockResolvedValue(undefined);
  });

  const makeTarget = (peerId: PeerId) => {
    const target = document.createElement('div');
    target.classList.add('chatlist-chat');
    target.dataset.peerId = '' + peerId;
    return target;
  };

  const makeMember = (peerId = participantId) => ({_: 'channelParticipant', user_id: peerId.toUserId(), date: 1}) as any;

  const openFor = (participant: any, peerId = participantId): Promise<any[]> => {
    createParticipantContextMenu({
      listenTo: document.createElement('div'),
      slider: {} as any,
      chatId,
      participants: new Map([[peerId, participant]])
    });
    return openContextMenu(makeTarget(peerId));
  };

  const textsOf = (buttons: any[]) => buttons.map((button) => button.text);

  it('uses the standard menu shell with a Community unban adapter', async() => {
    const participant = makeBannedParticipant(participantId);
    const hasRights = vi.fn().mockResolvedValue(true);
    const unban = vi.fn();
    const target = document.createElement('div');
    target.classList.add('chatlist-chat');
    target.dataset.peerId = '' + participantId;

    createParticipantContextMenu({
      listenTo: document.createElement('div'),
      slider: {} as any,
      chatId,
      participants: new Map([[participantId, participant]]),
      bannedParticipantAdapter: {
        hasRights,
        unban
      }
    });
    const buttons = await openContextMenu(target);

    expect(buttons.map((button: any) => button.text)).toEqual([
      'SendMessage',
      'Delete'
    ]);
    expect(mocks.getChat).not.toHaveBeenCalled();
    expect(hasRights).toHaveBeenCalledOnce();

    buttons.find((button: any) => button.text === 'SendMessage').onClick();
    expect(mocks.appImManager.setInnerPeer).toHaveBeenCalledWith({
      peerId: participantId
    });
    await buttons.find((button: any) => button.text === 'Delete').onClick();
    expect(unban).toHaveBeenCalledWith(participantId, participant);
  });

  it.each([
    ['whom they have added', 1, true],
    ['added by someone else', 30, false]
  ])('a basic group\'s member may remove someone %s: %#', async(_, inviterId, offered) => {
    mocks.getChat.mockResolvedValue({_: 'chat', pFlags: {}, id: chatId, title: 'Chat'});
    mocks.hasRights.mockResolvedValue(false);
    const target = document.createElement('div');
    target.dataset.peerId = '' + participantId;

    createParticipantContextMenu({
      listenTo: document.createElement('div'),
      slider: {} as any,
      chatId,
      participants: new Map([[participantId, {
        _: 'chatParticipant',
        user_id: participantId.toUserId(),
        inviter_id: inviterId,
        date: 1
      } as any]])
    });
    const buttons = await openContextMenu(target);

    expect(buttons.some((button: any) => button.text === 'KickFromGroup')).toBe(offered);
  });

  it('preserves the normal chat Removed Users actions', async() => {
    const participant = makeBannedParticipant(participantId);
    const target = document.createElement('div');
    target.classList.add('chatlist-chat');
    target.dataset.peerId = '' + participantId;

    createParticipantContextMenu({
      listenTo: document.createElement('div'),
      slider: {} as any,
      chatId,
      participants: new Map([[participantId, participant]])
    });
    const buttons = await openContextMenu(target);

    expect(buttons.map((button: any) => button.text)).toEqual([
      'SendMessage',
      'AddToGroup',
      'SetAsAdmin',
      'Delete'
    ]);
    expect(mocks.getChat).toHaveBeenCalledWith(chatId);
    expect(mocks.hasRights).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['add_admins', true],
    ['change_permissions', false]
  ])('an admin with only the %s right is offered to promote a member: %s', async(right, offered) => {
    mocks.hasRights.mockImplementation(async(_chatId: ChatId, action: string) => action === right);
    expect(textsOf(await openFor(makeMember())).includes('SetAsAdmin')).toBe(offered);
  });

  it('does not offer to make an admin of someone removed without the right to unban, nor of a removed channel', async() => {
    mocks.hasRights.mockImplementation(async(_chatId: ChatId, action: string) => action === 'add_admins');
    expect(textsOf(await openFor(makeBannedParticipant(participantId)))).not.toContain('SetAsAdmin');

    mocks.hasRights.mockResolvedValue(true);
    const channelId = (30 as ChatId).toPeerId(true);
    const channel = {...makeBannedParticipant(channelId), peer: {_: 'peerChannel', channel_id: 30}};
    expect(textsOf(await openFor(channel, channelId))).not.toContain('SetAsAdmin');
  });

  it.each([
    ['a supergroup', {_: 'channel', pFlags: {megagroup: true, creator: true}}, true],
    ['a basic group of my own', {_: 'chat', pFlags: {creator: true}}, true],
    ['a basic group I am an admin of', {_: 'chat', pFlags: {}, admin_rights: {_: 'chatAdminRights', pFlags: {ban_users: true}}}, false],
    ['a broadcast group', {_: 'channel', pFlags: {megagroup: true, gigagroup: true, creator: true}}, false],
    ['a channel', {_: 'channel', pFlags: {broadcast: true, creator: true}}, false]
  ])('offers to restrict a member of %s: %s', async(_name, chat: any, offered) => {
    mocks.getChat.mockResolvedValue({id: chatId, ...chat});
    mocks.isBroadcast.mockResolvedValue(!!chat.pFlags.broadcast);
    const participant = {...makeMember(), _: chat._ === 'chat' ? 'chatParticipant' : 'channelParticipant'};
    expect(textsOf(await openFor(participant)).includes('KickFromSupergroup')).toBe(offered);
  });

  describe('adding a removed one back', () => {
    const banningAdmin = (memberBans: object) => ({
      _: 'channel',
      id: chatId,
      pFlags: {megagroup: true},
      admin_rights: {_: 'chatAdminRights', pFlags: {ban_users: true}},
      default_banned_rights: {_: 'chatBannedRights', pFlags: memberBans, until_date: 0}
    });

    it('is not offered for a channel', async() => {
      const channelId = (30 as ChatId).toPeerId(true);
      const participant = {...makeBannedParticipant(channelId), peer: {_: 'peerChannel', channel_id: 30}};
      expect(textsOf(await openFor(participant, channelId))).not.toContain('AddToGroup');
    });

    it('is not offered to an admin who may not invite', async() => {
      mocks.getChat.mockResolvedValue(banningAdmin({invite_users: true}));
      expect(textsOf(await openFor(makeBannedParticipant(participantId)))).not.toContain('AddToGroup');
    });

    it('is offered to an admin without the right to, where every member may', async() => {
      mocks.getChat.mockResolvedValue(banningAdmin({}));
      expect(textsOf(await openFor(makeBannedParticipant(participantId)))).toContain('AddToGroup');
    });
  });

  describe('removing a member', () => {
    const otherId = (21 as UserId).toPeerId(false);
    const openOnMember = async() => {
      createParticipantContextMenu({
        listenTo: document.createElement('div'),
        slider: {} as any,
        chatId,
        participants: new Map([participantId, otherId].map((peerId) => [peerId, makeMember(peerId)]))
      });
      const buttons = await openContextMenu(makeTarget(participantId));
      return buttons.find((button: any) => button.text === 'KickFromGroup');
    };

    it('asks first, and removes nobody when the answer is no', async() => {
      mocks.confirmMemberRemoval.mockRejectedValue(undefined);
      await (await openOnMember()).onClick();
      expect(mocks.confirmMemberRemoval).toHaveBeenCalledExactlyOnceWith(chatId, participantId, false, false);
      expect(mocks.kickFromChat).not.toHaveBeenCalled();
    });

    it('says that the one removed is an admin', async() => {
      const admin = {...makeMember(), _: 'channelParticipantAdmin', pFlags: {can_edit: true}, admin_rights: {_: 'chatAdminRights', pFlags: {}}};
      mocks.confirmMemberRemoval.mockRejectedValue(undefined);
      mocks.confirmMemberRemoval.mockClear();
      await (await openFor(admin)).find((button) => button.text === 'KickFromGroup').onClick();
      expect(mocks.confirmMemberRemoval).toHaveBeenCalledExactlyOnceWith(chatId, participantId, false, true);
    });

    it('removes the one it asked about, whoever the menu is opened on meanwhile', async() => {
      let confirm!: () => void;
      mocks.confirmMemberRemoval.mockReturnValue(new Promise<void>((resolve) => confirm = resolve));
      const clicked = (await openOnMember()).onClick();
      await openContextMenu(makeTarget(otherId));
      expect(mocks.kickFromChat).not.toHaveBeenCalled();
      confirm();
      await clicked;
      expect(mocks.kickFromChat).toHaveBeenCalledExactlyOnceWith(chatId, participantId);
    });
  });

  describe('a refusal of the server is said', () => {
    const refusal = {type: 'CHAT_ADMIN_REQUIRED'};
    const click = async(participant: any, text: string) => {
      (await openFor(participant)).find((button) => button.text === text).onClick();
      await new Promise((resolve) => setTimeout(resolve));
    };

    it('to remove a member', async() => {
      mocks.kickFromChat.mockImplementation(async() => { throw refusal; });
      await click(makeMember(), 'KickFromGroup');
      expect(mocks.toastError.mock.calls.map(([err]) => err)).toEqual([refusal]);
    });

    it('to unban', async() => {
      mocks.editBanned.mockImplementation(async() => { throw refusal; });
      await click(makeBannedParticipant(participantId), 'Delete');
      expect(mocks.toastError.mock.calls.map(([err]) => err)).toEqual([refusal]);
    });

    it('to add back, with its reason', async() => {
      mocks.addToChat.mockImplementation(async() => { throw {type: 'USER_PRIVACY_RESTRICTED'}; });
      await click(makeBannedParticipant(participantId), 'AddToGroup');
      expect(mocks.showAddMembersError.mock.calls).toEqual([[{type: 'USER_PRIVACY_RESTRICTED'}, false]]);
    });
  });
});
