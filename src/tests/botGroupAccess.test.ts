// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import '@/tests/mocks/appSearchSuperUi';
import {getMiddleware} from '@helpers/middleware';
import noop from '@helpers/noop';
import {stubComponentGlobals} from '@/tests/helpers/browserGlobals';

vi.mock('@lib/apiManagerProxy', () => ({default: {
  addEventListener: vi.fn(),
  getState: async() => ({}),
  getChat: () => ({_: 'chat', id: 45, pFlags: {}})
}}));

test('group members show bot access to messages and update it on promotion', async() => {
  stubComponentGlobals();
  vi.doUnmock('@components/sortedUserList');
  vi.doUnmock('@components/wrappers/getUserStatusString');
  vi.doMock('@helpers/dom/createParticipantContextMenu', () => ({default: noop}));
  const {makeUser, makeUserSavingManager} = await import('@/tests/helpers/contactsManager');
  const {applyLocalLangPack} = await import('@/tests/helpers/localLangPack');
  const {registerHotReloadGuard} = await import('@lib/solidjs/hotReloadGuardProvider');
  const {default: AppSearchSuper} = await import('@components/appSearchSuper');
  const {default: rootScope} = await import('@lib/rootScope');
  applyLocalLangPack();

  const {manager} = makeUserSavingManager();
  manager.saveApiUsers([
    {...makeUser(101, 'Reader'), pFlags: {bot: true, bot_chat_history: true}, bot_active_users: 500},
    {...makeUser(102, 'Helper'), pFlags: {bot: true}},
    makeUser(103, 'Alice')
  ]);
  registerHotReloadGuard({appDialogsManager: {
    createChatList: () => document.createElement('ul'),
    addDialogNew: () => ({
      dom: {listEl: document.createElement('li'), lastMessageSpan: document.createElement('span')},
      titleRight: document.createElement('span')
    })
  } as any});

  const participants = [101, 102, 103].map((user_id) => ({_: 'chatParticipant', user_id, inviter_id: 1, date: 1}));
  const search: any = {
    managers: {
      appUsersManager: manager,
      appChatsManager: {isChannel: async() => false},
      appPeersManager: {getPeer: async(id: UserId) => manager.getUser(id)},
      appProfileManager: {getChatFull: async() => ({participants: {_: 'chatParticipants', participants}})}
    },
    searchContext: {peerId: (45).toPeerId(true)},
    middleware: getMiddleware(),
    loaded: {}, setCounter: noop, afterPerforming: noop
  };
  onTestFinished(() => {
    search.membersMiddlewareHelper?.destroy();
    search.middleware.destroy();
  });
  await (AppSearchSuper.prototype as any).loadMembers.call(search, {mediaTab: {type: 'members'}});
  const status = (id: UserId) => search.membersList.get(id).dom.lastMessageSpan.textContent;
  await vi.waitFor(() => expect(status(103)).toBe('last seen a long time ago'));
  expect([status(101), status(102)]).toEqual(['has access to messages', 'has no access to messages']);

  participants[1] = {...participants[1], _: 'chatParticipantAdmin'};
  rootScope.dispatchEventSingle('chat_full_update', 45);
  await vi.waitFor(() => expect(status(102)).toBe('has access to messages'));
}, 120e3);
