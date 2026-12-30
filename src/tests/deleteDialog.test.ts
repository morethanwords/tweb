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

test.each([
  ['a supergroup is just left', 'megagroup', 'MegaLeaveAlertWithName', 'LeaveMegaMenu'],
  ['a basic group goes with its history', 'group', 'AreYouSureDeleteAndExitName', 'DeleteChatUser']
] as const)('a member leaves: %s', async(_, peerType, description, button) => {
  const leave = vi.fn().mockResolvedValue(undefined);
  const flushHistory = vi.fn();
  const onSelect = vi.fn();
  Object.assign(mocks.managers, {
    appPeersManager: {isSavedDialog: () => false},
    appChatsManager: {hasRights: async() => false, leave},
    appMessagesManager: {flushHistory}
  });

  await showDeleteDialogPopup(-42, peerType, onSelect);
  const options = mocks.showPopup.mock.lastCall![1];
  expect(options.titleLangKey).toBe('LeaveMegaMenu');
  expect(options.descriptionLangKey).toBe(description);
  expect(options.buttons!.map(({langKey}) => langKey)).toEqual([button]);

  options.buttons![0].callback!({} as MouseEvent);
  await onSelect.mock.calls[0][0];
  expect(leave).toHaveBeenCalledExactlyOnceWith(42);
  if(peerType === 'group') expect(flushHistory).toHaveBeenCalledExactlyOnceWith({peerId: -42});
  else expect(flushHistory).not.toHaveBeenCalled();
});
