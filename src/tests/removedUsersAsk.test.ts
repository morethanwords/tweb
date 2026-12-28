import '@helpers/peerIdPolyfill';

const mocks = vi.hoisted(() => ({
  confirmMemberRemoval: vi.fn(),
  toastError: vi.fn(),
  toastNew: vi.fn(),
  participants: new Map<PeerId, object>(),
  pick: undefined as unknown as (chosen: {peerId: PeerId}[]) => Promise<void>
}));

vi.mock('@components/confirmMemberRemoval', () => ({default: mocks.confirmMemberRemoval}));
vi.mock('@components/toast', () => ({toastNew: mocks.toastNew}));
vi.mock('@lib/rootScope', () => ({default: {myId: 1}}));
vi.mock('@components/toastError', () => ({default: mocks.toastError}));
vi.mock('@helpers/dom/createParticipantContextMenu', () => ({default: vi.fn()}));
vi.mock('@components/popups/pickUser', () => ({
  default: (options: any) => {
    mocks.pick = options.onSelect;
    return {selector: {participants: mocks.participants}};
  }
}));
vi.mock('@components/sidebarRight/tabs/participantsSelector', () => ({createSelectorForParticipants: vi.fn()}));

import createChatRemovedUsersSource from '@components/sidebarRight/tabs/chatRemovedUsersSource';

const chatId = 10 as ChatId;
const userId = (20 as UserId).toPeerId(false);

async function choose(kickFromChat: () => Promise<void>, isOwner = true) {
  const source = await createChatRemovedUsersSource({
    chatId,
    tab: {
      managers: {
        appChatsManager: {
          getChat: async() => ({_: 'channel', pFlags: {creator: isOwner, megagroup: true}}),
          isBroadcast: async() => false,
          kickFromChat
        }
      }
    } as any,
    middleware: (() => true) as any
  });

  source.openAddParticipant();
  await mocks.pick([{peerId: userId}]);
}

beforeEach(() => {
  mocks.confirmMemberRemoval.mockReset().mockResolvedValue(undefined);
  mocks.toastError.mockReset();
  mocks.toastNew.mockReset();
  mocks.participants.clear();
});

test.each([
  ['nobody is removed when the answer is no', false],
  ['the one chosen is removed after a yes', true]
])('%s', async(_name, agrees) => {
  if(!agrees) mocks.confirmMemberRemoval.mockRejectedValue(undefined);
  const kickFromChat = vi.fn(async() => {});
  const chosen = choose(kickFromChat);
  // * a refused choice leaves the list of members open
  if(agrees) await chosen;
  else await expect(chosen).rejects.toBeUndefined();

  expect(mocks.confirmMemberRemoval).toHaveBeenCalledExactlyOnceWith(chatId, userId, false, false);
  expect(kickFromChat.mock.calls).toEqual(agrees ? [[chatId, userId]] : []);
});

test('the question about an admin is another one: the rights go too', async() => {
  mocks.participants.set(userId, {_: 'channelParticipantAdmin', pFlags: {}, user_id: 20});
  await choose(async() => {});
  expect(mocks.confirmMemberRemoval).toHaveBeenCalledExactlyOnceWith(chatId, userId, false, true);
});

test.each([
  ['an admin made by somebody else', {_: 'channelParticipantAdmin', pFlags: {}, user_id: 20, promoted_by: 30}, false],
  ['the owner, by themselves', {_: 'channelParticipantCreator', user_id: 20}, true]
])('%s cannot be removed, which is said before any question', async(_name, participant, isOwner) => {
  mocks.participants.set(userId, participant);
  const kickFromChat = vi.fn(async() => {});
  await expect(choose(kickFromChat, isOwner)).rejects.toThrow();
  expect(mocks.toastNew).toHaveBeenCalledExactlyOnceWith({langPackKey: 'AddBannedErrorAdmin'});
  expect(mocks.confirmMemberRemoval).not.toHaveBeenCalled();
  expect(kickFromChat).not.toHaveBeenCalled();
});

test('a removal the server refuses is said, and leaves the list open', async() => {
  const refusal = {type: 'CHAT_ADMIN_REQUIRED'};
  await expect(choose(async() => { throw refusal; })).rejects.toBe(refusal);
  expect(mocks.toastError.mock.calls.map(([err]) => err)).toEqual([refusal]);
});
