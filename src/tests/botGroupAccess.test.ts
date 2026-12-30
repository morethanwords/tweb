// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import '@/tests/mocks/appSearchSuperUi';
import {getMiddleware} from '@helpers/middleware';
import noop from '@helpers/noop';
import flushTimers from '@/tests/helpers/flushTimers';
import {makeSupergroup} from '@/tests/helpers/supergroup';
import {stubComponentGlobals} from '@/tests/helpers/browserGlobals';

vi.mock('@lib/apiManagerProxy', () => ({default: {
  addEventListener: vi.fn(),
  getUser: vi.fn(),
  getState: async() => ({}),
  getChat: vi.fn(() => ({_: 'chat', id: 45, pFlags: {}}))
}}));

async function openMembers(isChannel = false) {
  stubComponentGlobals();
  vi.doUnmock('@components/sortedUserList');
  vi.doUnmock('@components/wrappers/getUserStatusString');
  vi.doMock('@helpers/dom/createParticipantContextMenu', () => ({default: noop}));
  const {makeUser, makeUserSavingManager} = await import('@/tests/helpers/contactsManager');
  const {applyLocalLangPack} = await import('@/tests/helpers/localLangPack');
  const {registerHotReloadGuard} = await import('@lib/solidjs/hotReloadGuardProvider');
  const {default: apiManagerProxy} = await import('@lib/apiManagerProxy');
  const {default: AppSearchSuper} = await import('@components/appSearchSuper');
  const {default: rootScope} = await import('@lib/rootScope');
  applyLocalLangPack();

  const {manager} = makeUserSavingManager();
  vi.mocked(apiManagerProxy.getUser).mockImplementation((id) => manager.getUser(id));
  if(isChannel) vi.mocked(apiManagerProxy.getChat).mockReturnValue({...makeSupergroup(), id: 45});
  manager.saveApiUsers([
    {...makeUser(101, 'Reader'), pFlags: {bot: true, bot_chat_history: true}, bot_active_users: 500},
    {...makeUser(102, 'Helper'), pFlags: {bot: true}},
    makeUser(103, 'Alice'),
    {...makeUser(104, 'Guest'), pFlags: {bot: true}}
  ]);
  registerHotReloadGuard({appDialogsManager: {
    createChatList: () => document.createElement('ul'),
    addDialogNew: () => ({
      dom: {listEl: document.createElement('li'), lastMessageSpan: document.createElement('span')},
      titleRight: document.createElement('span'),
      remove: noop
    })
  } as any});

  const participants = [101, 102, 103].map((user_id) => ({_: 'chatParticipant', user_id, inviter_id: 1, date: 1}));
  const search: any = {
    managers: {
      appUsersManager: manager,
      appChatsManager: {isChannel: async() => isChannel},
      appProfileManager: {
        getChatFull: async() => ({participants: {_: 'chatParticipants', participants}}),
        getChannelParticipants: async() => ({count: participants.length, participants})
      }
    },
    searchContext: {peerId: (45).toPeerId(true)},
    middleware: getMiddleware(),
    loaded: {}, counters: {}, nextRates: {}, loadMutex: Promise.resolve(),
    setCounter: AppSearchSuper.prototype.setCounter, updateMediaTabVisibility: noop, afterPerforming: noop
  };
  onTestFinished(() => {
    search.membersMiddlewareHelper?.destroy();
    search.middleware.destroy();
  });
  await (AppSearchSuper.prototype as any).loadMembers.call(search, {mediaTab: {type: 'members'}});
  return {rootScope, search, participants};
}

test('group members show bot access to messages and update it on promotion', async() => {
  const {rootScope, search, participants} = await openMembers();
  const status = (id: UserId) => search.membersList.get(id).dom.lastMessageSpan.textContent;
  await vi.waitFor(() => expect(status(103)).toBe('last seen a long time ago'));
  expect([status(101), status(102)]).toEqual(['has access to messages', 'has no access to messages']);

  participants[1] = {...participants[1], _: 'chatParticipantAdmin'};
  rootScope.dispatchEventSingle('chat_full_update', 45);
  await vi.waitFor(() => expect(status(102)).toBe('has access to messages'));
}, 120e3);

test('a bot added and removed in the same difference is gone before its row loads', async() => {
  const {rootScope, search} = await openMembers(true);
  const update = {_: 'updateChannelParticipant', channel_id: 45, user_id: 104, actor_id: 1, date: 1, qts: 0, pFlags: {}} as const;
  rootScope.dispatchEventSingle('chat_participant', {...update, new_participant: {_: 'channelParticipant', user_id: 104, date: 1}});
  expect(search.counters.members).toBe(4);
  rootScope.dispatchEventSingle('chat_participant', {...update, new_participant: {_: 'channelParticipantLeft', peer: {_: 'peerUser', user_id: 104}}});
  await flushTimers();
  expect(search.membersList.has(104)).toBe(false);
  expect(search.counters.members).toBe(3);
}, 120e3);
