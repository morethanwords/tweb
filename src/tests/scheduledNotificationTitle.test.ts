// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import {setCurrentAccount} from '@lib/accounts/getCurrentAccount';
import {UiNotificationsManager} from '@lib/uiNotificationsManager';

const mocks = vi.hoisted(() => ({isLocked: false, text: 'Text'}));

vi.mock('@components/wrappers/getPeerTitle', () => ({default: async({peerId}: {peerId: PeerId}) => 'Peer ' + peerId}));
vi.mock('@components/wrappers/messageForReply', () => ({default: async() => mocks.text}));
vi.mock('@helpers/createNotificationImage', () => ({default: async() => 'photo'}));
vi.mock('@components/passcodeLock/passcodeLockScreenController', () => ({default: {getIsLocked: () => mocks.isLocked}}));
vi.mock('@stores/appSettings', () => ({useAppSettings: () => [{notifications: {desktop: true}}]}));
vi.mock('@lib/apiManagerProxy', () => ({default: {}}));
vi.mock('@lib/accounts/accountController', () => ({default: {getTotalAccounts: async() => 1}}));

const SELF = 1 as PeerId;
const FRIEND = 5 as PeerId;
const GROUP = -7 as PeerId;

async function build(peerId: PeerId, pFlags: Record<string, true>, fromId = SELF, {type = 'message', isForum = false} = {}) {
  const message = {_: type, peerId, fromId, mid: 7, pFlags} as any;
  const manager = new UiNotificationsManager();
  const notify = vi.spyOn(manager, 'notify').mockResolvedValue(undefined);
  manager.accounts = new Map([[1, {managers: {
    appPeersManager: {getPeerString: async() => 'peer', isForum: async() => isForum, isBotforum: async() => false, isBroadcast: async() => false},
    appMessagesManager: {getMessageByPeer: async() => message},
    appUsersManager: {getSelf: async() => ({id: SELF})}
  } as any}]]);
  await manager.buildNotification({message, accountNumber: 1, showPreview: true});
  return notify.mock.calls.map(([{title, message}]) => [title, message]);
}

beforeEach(() => {
  mocks.isLocked = false;
  mocks.text = 'Text';
  setCurrentAccount(1);
});

test.each<Record<string, true>>([
  {from_scheduled: true},
  {from_scheduled: true, out: true},
  {from_scheduled: true, unread: true}
])('in Saved Messages it is a reminder, with the flags %o', async(pFlags) => {
  expect(await build(SELF, pFlags)).toEqual([['📅 Notifications.Reminder', 'Text']]);
});

test('in another chat it names the chat', async() => {
  expect(await build(FRIEND, {from_scheduled: true, out: true})).toEqual([['📅 Peer 5', 'Text']]);
  expect(await build(GROUP, {from_scheduled: true, out: true})).toEqual([['📅 Peer -7', 'Text']]);
});

test('a message someone else scheduled is an ordinary one', async() => {
  expect(await build(GROUP, {from_scheduled: true, unread: true}, FRIEND)).toEqual([['Peer 5 @ Peer -7', 'Text']]);
});

test('in a group with topics a message is preceded by its sender, a service one only when it does not name them itself', async() => {
  const text = async(type: string) => (await build(GROUP, {unread: true}, FRIEND, {type, isForum: true}))[0][1];
  expect(await text('message')).toBe('Peer 5: Text');
  expect(await text('messageService')).toBe('Peer 5: Text');
  mocks.text = 'Peer 5 pinned a message';
  expect(await text('messageService')).toBe('Peer 5 pinned a message');
});

test('behind the passcode it tells neither the chat nor that it is a reminder', async() => {
  mocks.isLocked = true;
  const locked = ['PasscodeLock.NotificationTitle', 'PasscodeLock.NotificationDescription'];
  expect(await build(SELF, {from_scheduled: true})).toEqual([locked]);
  expect(await build(FRIEND, {from_scheduled: true, out: true})).toEqual([locked]);
});
