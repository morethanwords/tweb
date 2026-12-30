import '@helpers/peerIdPolyfill';
import type {ChannelParticipant, Message, MessageAction, Update} from '@layer';
import {AppChatsManager} from '@appManagers/appChatsManager';
import {getChannelMembersListChange} from '@components/membersListChanges';

const CHAT_ID = 5 as ChatId;
const BOB = 2 as UserId, JUDY = 7 as UserId, IVAN = 8 as UserId;

function setup(membersCount: number | undefined = 12, pFlags: {megagroup?: true, broadcast?: true} = {megagroup: true}) {
  const updates: Update.updateChannelParticipant[] = [];
  const appProfileManager = {
    getCachedFullChat: () => membersCount === undefined ? undefined : {_: 'channelFull', participants_count: membersCount},
    invalidateChannelParticipants: vi.fn(),
    clearChannelParticipantsCache: vi.fn()
  };
  const manager = Object.assign(Object.create(AppChatsManager.prototype), {
    chats: {[CHAT_ID]: {_: 'channel', id: CHAT_ID, pFlags}},
    appProfileManager,
    appPeersManager: {getOutputPeer: (peerId: PeerId) => ({_: 'peerUser', user_id: peerId.toUserId()})},
    rootScope: {dispatchEvent: (_: string, update: Update.updateChannelParticipant) => updates.push(update)}
  }) as AppChatsManager;

  const receive = (action: MessageAction) => {
    manager.applyMembersMessage({
      _: 'messageService', pFlags: {}, id: 1, date: 1, peer_id: {_: 'peerChannel', channel_id: CHAT_ID},
      peerId: CHAT_ID.toPeerId(true), fromId: BOB.toPeerId(false), action
    } as Message.messageService);
    return updates.map((update) => {
      const {peerId, remove, draw} = getChannelMembersListChange(update, (peerId) => peerId === IVAN.toPeerId(false));
      return {peerId, remove, drawn: (draw as ChannelParticipant.channelParticipant)?.user_id};
    });
  };

  return {receive, appProfileManager};
}

describe('members of a supergroup changed by somebody else', () => {
  test('those added are drawn, and the full info is asked for anew', () => {
    const {receive, appProfileManager} = setup();
    expect(receive({_: 'messageActionChatAddUser', users: [JUDY]})).toEqual([{peerId: JUDY, remove: false, drawn: JUDY}]);
    expect(appProfileManager.invalidateChannelParticipants).toHaveBeenCalledExactlyOnceWith(CHAT_ID);
  });

  test('whoever comes by a link is drawn', () => {
    expect(setup().receive({_: 'messageActionChatJoinedByLink', inviter_id: JUDY})).toEqual([{peerId: BOB, remove: false, drawn: BOB}]);
  });

  test('the one removed goes', () => {
    expect(setup().receive({_: 'messageActionChatDeleteUser', user_id: IVAN})).toEqual([{peerId: IVAN, remove: true, drawn: undefined}]);
  });

  test('a big group does not ask for its full info at every one who comes', () => {
    const {receive, appProfileManager} = setup(5000);
    receive({_: 'messageActionChatAddUser', users: [JUDY]});
    expect(appProfileManager.invalidateChannelParticipants).not.toHaveBeenCalled();
    expect(appProfileManager.clearChannelParticipantsCache).toHaveBeenCalledExactlyOnceWith(CHAT_ID);
  });

  test('other messages and other chats change nothing', () => {
    expect(setup().receive({_: 'messageActionPinMessage'})).toEqual([]);
    expect(setup(12, {broadcast: true}).receive({_: 'messageActionChatAddUser', users: [JUDY]})).toEqual([]);
  });
});
