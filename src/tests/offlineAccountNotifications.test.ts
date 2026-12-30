// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import {deliverPush} from '@/tests/helpers/servicePush';
import AccountController from '@lib/accounts/accountController';
import {setCurrentAccount} from '@lib/accounts/getCurrentAccount';
import {UiNotificationsManager} from '@lib/uiNotificationsManager';
import webPush from '@lib/webPushApiManager';
import {onPing} from '@lib/serviceWorker/push';
import idleController from '@helpers/idleController';

vi.mock('@lib/sessionStorage', () => ({default: {get: async() => ({accountNumber: 1})}}));
vi.mock('@lib/serviceWorker/index.service', async() => ({
  log: (await import('@/tests/helpers/silentLogger')).default(),
  serviceMessagePort: {}
}));
vi.mock('@lib/passcode/deferredIsUsingPasscode', () => ({default: {
  isUsingPasscode: async() => false,
  isUsingPasscodeUndeferred: () => false
}}));
vi.mock('@lib/files/idb', () => ({default: class {
  async get() {}
  async save() {}
}}));
vi.mock('@lib/accounts/accountController', () => ({default: {
  getAccounts: vi.fn(async() => [[1, {userId: 101}], [2, {userId: 202}]])
}}));
vi.mock('@lib/apiManagerProxy', () => ({default: {pushSingleManager: {getKeysIdsBase64: async() => []}}}));
vi.mock('@components/wrappers/getPeerTitle', () => ({default: vi.fn()}));
vi.mock('@components/wrappers/messageForReply', () => ({default: vi.fn()}));
vi.mock('@helpers/createNotificationImage', () => ({default: vi.fn()}));
vi.mock('@lib/commonStateStorage', () => ({modifyPendingNotifications: async() => false}));
vi.mock('@lib/singleInstance', () => ({default: {}}));
vi.mock('@components/passcodeLock/passcodeLockScreenController', () => ({default: {getIsLocked: () => false}}));

test('offline push follows the last active account while All Accounts is off', async() => {
  vi.useFakeTimers();
  onTestFinished(() => {
    vi.useRealTimers();
    setCurrentAccount(1);
  });
  setCurrentAccount(1);
  idleController.isIdle = false;
  const manager = new UiNotificationsManager();
  const settings = {notifyAllAccounts: false, notifications: {desktop: true, push: true}};
  Object.assign(manager, {appSettings: settings});
  const send = vi.fn();
  webPush.serviceMessagePort = {invokeVoid: send} as any;
  webPush.isAvailable = true;

  const ping = async() => {
    await vi.advanceTimersByTimeAsync(0);
    expect(send).toHaveBeenCalledWith('pushPing', expect.anything());
    await onPing(send.mock.lastCall![1]);
    send.mockClear();
  };
  const offline = async(user_id: number) => {
    const {handled, showNotification} = deliverPush({
      user_id, loc_key: 'MESSAGE_TEXT', title: 'Ann', description: 'Private text',
      loc_args: ['Ann', 'Private text'], mute: '0', random_id: 1,
      custom: {from_id: '42', msg_id: '7'}
    });
    await handled;
    return showNotification;
  };

  await manager.updateLocalSettings();
  await ping();
  expect(await offline(101)).toHaveBeenCalledWith('Ann', expect.objectContaining({body: 'Private text'}));
  expect(await offline(202)).not.toHaveBeenCalled();

  vi.spyOn(manager, 'clear').mockImplementation(() => {});
  setCurrentAccount(2);
  manager.onAccountSwitch(2);
  await ping();
  expect(await offline(101)).not.toHaveBeenCalled();
  expect(await offline(202)).toHaveBeenCalledOnce();

  // A background tab also sends the settings every ten seconds.
  idleController.isIdle = true;
  await vi.advanceTimersByTimeAsync(10_000);
  await ping();
  expect(await offline(101)).toHaveBeenCalledOnce();
  expect(await offline(202)).not.toHaveBeenCalled();

  // The account named by the last active tab has signed out.
  vi.mocked(AccountController.getAccounts).mockResolvedValueOnce([[2, {userId: 202}]]);
  await vi.advanceTimersByTimeAsync(10_000);
  await ping();
  expect(await offline(202)).toHaveBeenCalledOnce();

  settings.notifyAllAccounts = true;
  await manager.updateLocalSettings();
  await ping();
  expect(await offline(101)).toHaveBeenCalledOnce();
  expect(await offline(202)).toHaveBeenCalledOnce();
});
