import '@helpers/peerIdPolyfill';

const mocks = vi.hoisted(() => ({
  addBotToChat: vi.fn(),
  confirm: vi.fn(),
  setInnerPeer: vi.fn(),
  showPickUserPopup: vi.fn(),
  toastNew: vi.fn()
}));

vi.mock('@lib/accounts/getCurrentAccount', () => ({
  getManagersSession: () => ({accountNumber: 1, ended: false}),
  isSessionLeaving: () => false
}));
vi.mock('@lib/solidjs/hotReloadGuardProvider', () => ({hotReloadGuard: {appImManager: {setInnerPeer: mocks.setInnerPeer}}}));
vi.mock('@components/popups/pickUser', () => ({default: mocks.showPickUserPopup}));
vi.mock('@components/confirmationPopup', () => ({default: mocks.confirm}));
vi.mock('@components/toast', () => ({toastNew: mocks.toastNew}));
vi.mock('@components/tooManyAttempts', () => ({default: vi.fn()}));
vi.mock('@components/wrappers/peerTitle', () => ({default: vi.fn()}));
vi.mock('@lib/apiManagerProxy', () => ({default: {getChat: () => ({_: 'chat', id: 100, pFlags: {}})}}));
vi.mock('@lib/rootScope', () => ({default: {managers: {
  appUsersManager: {getUser: async() => ({_: 'user', id: 7, pFlags: {bot: true}})},
  appProfileManager: {getProfile: async() => ({_: 'userFull', id: 7, pFlags: {}})},
  appMessagesManager: {addBotToChat: mocks.addBotToChat}
}}}));

import showAddBotToChat from '@components/popups/addBotToChat';

const GROUP = (100 as ChatId).toPeerId(true);

async function pick() {
  await showAddBotToChat({botId: 7 as BotId});
  return mocks.showPickUserPopup.mock.calls[0][0].onSelect([{peerId: GROUP}]);
}

describe('a bot added to a group', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  test('a refusal is said, and the group is not opened', async() => {
    const error = {type: 'BOTS_TOO_MUCH'};
    mocks.confirm.mockResolvedValue(undefined);
    mocks.addBotToChat.mockRejectedValue(error);

    await expect(pick()).rejects.toBe(error);
    expect(mocks.toastNew).toHaveBeenCalledWith({langPackKey: 'GroupUserCantBot'});
    expect(mocks.setInnerPeer).not.toHaveBeenCalled();
  });

  test('a confirmation called off says nothing', async() => {
    mocks.confirm.mockRejectedValue(undefined);

    await expect(pick()).rejects.toBeUndefined();
    expect(mocks.addBotToChat).not.toHaveBeenCalled();
    expect(mocks.toastNew).not.toHaveBeenCalled();
  });
});
