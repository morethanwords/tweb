import '@helpers/peerIdPolyfill';
import {AppPeersManager} from '@appManagers/appPeersManager';
import showDeleteDialogPopup from '@components/popups/deleteDialog';
import type {PopupPeerOptions} from '@components/popups/peer';

const mocks = vi.hoisted(() => ({
  managers: {},
  showPopup: vi.fn<(name: string, options: PopupPeerOptions) => void>()
}));

vi.mock('@lib/rootScope', () => ({default: {myId: 1, managers: mocks.managers}}));
vi.mock('@components/popups/peer', () => ({default: mocks.showPopup}));
vi.mock('@components/wrappers/peerTitle', () => ({default: async() => 'Sam'}));
vi.mock('@components/popups/leaveAsCreator', () => ({default: vi.fn()}));
vi.mock('@lib/mainWorker/mainMessagePort', () => ({default: {}}));

test.each([
  ['a bot', {bot: true}, false],
  ['a support bot', {bot: true, support: true}, true],
  ['a deleted account', {deleted: true}, false],
  ['a person', {}, true]
] as const)('deleting a chat with %s', async(_, pFlags, canRevoke) => {
  const peerId = 42;
  const user = {_: 'user', id: peerId, pFlags};
  const appUsersManager = {userId: 1, getUser: async() => user, isBotforum: () => false};
  const appPeersManager = Object.assign(Object.create(AppPeersManager.prototype), {appUsersManager});
  const flushHistory = vi.fn();
  Object.assign(mocks.managers, {appPeersManager, appUsersManager, appMessagesManager: {flushHistory}});

  await showDeleteDialogPopup(peerId);
  const options = mocks.showPopup.mock.lastCall![1];
  expect(options.titleLangKey).toBe('DeleteChatUser');
  expect(options.descriptionLangKey).toBe('DeleteChat.HistoryWithUser');
  expect(options.checkboxes?.map(({text}) => text) ?? []).toEqual(canRevoke ? ['DeleteMessagesOptionAlso'] : []);

  options.buttons![0].callback!({} as MouseEvent, canRevoke ? new Set(['DeleteMessagesOptionAlso']) : undefined);
  expect(flushHistory).toHaveBeenCalledWith({peerId, justClear: false, revoke: canRevoke || undefined});
});
