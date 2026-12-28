// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import {FOLDER_ID_ALL} from '@appManagers/constants';
import {NOTIFICATION_ICON_PATH} from '@config/notifications';
import deferred from '@/tests/helpers/deferred';
import createNotificationImage from '@helpers/createNotificationImage';
import {UiNotificationsManager} from '@lib/uiNotificationsManager';
import idle from '@helpers/idleController';
import {setCurrentAccount} from '@lib/accounts/getCurrentAccount';
import type {ActiveAccountNumber} from '@lib/accounts/types';
import proxy from '@lib/apiManagerProxy';
import rootScope from '@lib/rootScope';
import webPushApiManager from '@lib/webPushApiManager';
import {registerHotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';

vi.mock('@components/wrappers/getPeerTitle', () => ({
  default: async({peerId, threadId}: {peerId: PeerId, threadId?: number}) => threadId ? 'Topic' : peerId === -55 ? 'Group' : 'Alice'
}));
vi.mock('@components/wrappers/messageForReply', () => ({default: async() => 'Text'}));
vi.mock('@helpers/createNotificationImage', () => ({default: vi.fn()}));
vi.mock('@components/passcodeLock/passcodeLockScreenController', () => ({default: {getIsLocked: vi.fn(() => false)}}));
vi.mock('@stores/appSettings', () => ({useAppSettings: () => [{notifications: {desktop: true}}]}));
vi.mock('@lib/apiManagerProxy', () => ({default: {
  setInterval: vi.fn(),
  clearInterval: vi.fn(),
  invoke: async(_: string, {accountNumber}: {accountNumber: ActiveAccountNumber}) => ({
    unreadUnmutedCount: accountNumber === 2 ? 7 : 3, unreadCount: 12
  })
}}));
vi.mock('@lib/accounts/accountController', () => ({default: {
  getTotalAccounts: async() => 1,
  getAccountNumbers: async(): Promise<ActiveAccountNumber[]> => [],
  getAccounts: async() => [[1, {userId: 100}], [2, {userId: 200}]]
}}));
vi.mock('@lib/commonStateStorage', () => ({modifyPendingNotifications: async() => false}));

async function start() {
  const manager = new UiNotificationsManager();
  const setAppBadge = vi.fn();
  vi.stubGlobal('navigator', {setAppBadge});
  vi.mocked(proxy.setInterval).mockResolvedValue(1);
  const getFolderUnreadCount = vi.fn(async() => ({unreadUnmutedCount: 3, unreadCount: 9}));
  rootScope.managers = {dialogsStorage: {getFolderUnreadCount}} as any;
  manager.constructAndStartAll();

  const unread = (ids: number[], id: number = FOLDER_ID_ALL) => rootScope.dispatchEventSingle('folder_unread', {
    id,
    count: 15,
    unreadMessagesCount: 29,
    unreadPeerIds: new Set([1, 2, 3, 4] as PeerId[]),
    unreadUnmutedPeerIds: new Set(ids as PeerId[]),
    unreadMentionsPeerIds: new Set<PeerId>()
  });
  idle.isIdle = false;
  idle.isIdle = true;
  await Promise.resolve();
  return {manager, setAppBadge, getFolderUnreadCount, unread};
}

afterEach(() => {
  setCurrentAccount(1);
  idle.cleanup();
  webPushApiManager.cleanup();
  rootScope.cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

function buildStory(manager: UiNotificationsManager, storyId: number, hideSender: boolean) {
  manager.accounts.set(1, {managers: {appPeersManager: {getPeerString: async() => 'u5_hash'}} as any});
  return manager.buildNotificationQueue({story: {peerId: 5 as PeerId, storyId, hideSender}, accountNumber: 1});
}

function stubNotification() {
  const shown: {title: string, options: NotificationOptions & {renotify?: boolean}}[] = [];
  vi.stubGlobal('Notification', class {
    static permission = 'granted';
    constructor(title: string, options: NotificationOptions) {
      shown.push({title, options});
    }
    close() {}
  });
  return shown;
}

test('a browser story notification with the sender hidden keeps the app icon', async() => {
  const shown = stubNotification();
  const {manager} = await start();
  await buildStory(manager, 1, true);
  expect(shown).toEqual([{title: 'Story', options: expect.objectContaining({body: 'Story.Notification.Hidden', icon: NOTIFICATION_ICON_PATH})}]);
  expect(createNotificationImage).not.toHaveBeenCalled();
});

test('a notification sounds by itself only when its own sound is due and cannot be heard', async() => {
  const shown = stubNotification();
  const {manager} = await start();
  const notifications = {desktop: true, sound: true, volume: .5};
  (manager as any).appSettings = {notifications};
  const player = (manager as any).audioAssetPlayer;
  const played = vi.spyOn(player, 'playWithThrottle').mockReturnValue(true);
  const dropped = vi.spyOn(player, 'dropUnheard').mockReturnValue(true);
  const notify = async(options = {}) => {
    await manager.notify({title: 'Alice', silent: true, ...options}, {accountNumber: 1} as any);
    return shown.pop()!.options;
  };

  // * renotify without a tag is refused by the browser
  expect(await notify(), 'refused or put off').toMatchObject({silent: false, renotify: false});
  expect(await notify({tag: 'chat'}), 'in place of another one').toMatchObject({silent: false, renotify: true});
  dropped.mockReturnValue(false);
  expect(await notify(), 'heard').toMatchObject({silent: true, renotify: false});
  dropped.mockReturnValue(true);
  played.mockReturnValue(false);
  expect(await notify(), 'a second at once').toMatchObject({silent: true, renotify: false});
  played.mockReturnValue(true);
  expect(await notify({noSound: true}), 'a chat without sound').toMatchObject({silent: true, renotify: false});
  expect(await notify({noIncrement: true}), 'a reaction').toMatchObject({silent: true, renotify: false});
  notifications.sound = false;
  expect(await notify(), 'sounds off').toMatchObject({silent: true, renotify: false});
});

test('a notification replaced or gone by itself is not kept, and clearing an account tells the service worker which', async() => {
  vi.useFakeTimers();
  try {
    vi.stubGlobal('Notification', class {
      static permission = 'granted';
      tag: string;
      constructor(_title: string, options: NotificationOptions) {
        this.tag = options.tag ?? '';
      }
      close() {}
    });
    const {manager} = await start();
    const kept = () => Object.keys((manager as any).notificationsShown);
    await buildStory(manager, 1, false);
    await buildStory(manager, 2, false);
    expect(kept(), 'the one the second took the place of').toEqual(['story_1_5_2']);
    await vi.advanceTimersByTimeAsync(8000);
    expect(kept()).toEqual([]);

    const hidePushNotifications = vi.spyOn(webPushApiManager, 'hidePushNotifications');
    manager.clear(2);
    expect(hidePushNotifications).toHaveBeenCalledWith(2);
  } finally {
    vi.useRealTimers();
  }
});

test('a page leaving clears what every account shows; a replacement that fails leaves the old one to be closed by its key', async() => {
  const closed: string[] = [];
  let fails = false;
  vi.stubGlobal('Notification', class {
    static permission = 'granted';
    tag: string;
    constructor(_title: string, options: NotificationOptions) {
      if(fails) throw new Error();
      this.tag = options.tag ?? '';
    }
    close() {
      closed.push(this.tag);
    }
  });
  const {manager} = await start();
  vi.stubGlobal('navigator', {serviceWorker: {ready: Promise.resolve({showNotification: () => Promise.reject(new Error())})}});
  const hidePushNotifications = vi.spyOn(webPushApiManager, 'hidePushNotifications');
  await buildStory(manager, 1, false);
  fails = true;
  await buildStory(manager, 2, false);
  expect(closed).toEqual([]);
  manager.cancel('story_1_5_1');
  expect(closed).toEqual(['1_u5_hash']);

  fails = false;
  (manager as any).notificationsUiSupport = true;
  await buildStory(manager, 3, false);
  setCurrentAccount(2);
  window.dispatchEvent(new Event('pagehide'));
  expect(closed).toHaveLength(2);
  expect(hidePushNotifications).toHaveBeenLastCalledWith(undefined);
});

test('a message read while its replacement is looked up in the service worker does not close the replacement', async() => {
  const closed: string[] = [];
  let fails = false;
  vi.stubGlobal('Notification', class {
    static permission = 'granted';
    constructor() {
      if(fails) throw new Error();
    }
    tag = '1_u5_hash';
    close() {
      closed.push('first');
    }
  });
  const {manager} = await start();
  const lookup = deferred<any[]>();
  const getNotifications = vi.fn(() => lookup.promise);
  vi.stubGlobal('navigator', {serviceWorker: {ready: Promise.resolve({showNotification: async() => {}, getNotifications})}});
  await buildStory(manager, 1, false);
  fails = true;
  const second = buildStory(manager, 2, false);
  await vi.waitFor(() => expect(getNotifications).toHaveBeenCalled());
  manager.cancel('story_1_5_1');
  lookup.resolve([{tag: '1_u5_hash', close: () => closed.push('second')}]);
  await second;
  expect(closed).toEqual([]);
});

test.each([
  ['the service worker', 'is not shown, not even once unlocked'],
  ['the one it has shown', 'says nothing of what the browser can show']
])('a notification waiting for %s as the client is locked %s', async(waitsFor) => {
  vi.stubGlobal('Notification', class {
    static permission = 'granted';
    constructor() {
      throw new Error();
    }
  });
  const {manager} = await start();
  const ready = deferred<any>();
  const lookup = deferred<any[]>();
  const showNotification = vi.fn(async() => {});
  const askedFor = vi.fn(() => ready.promise);
  const getNotifications = vi.fn(() => lookup.promise);
  const cannotShow = vi.spyOn(webPushApiManager, 'setLocalNotificationsDisabled');
  vi.stubGlobal('navigator', {serviceWorker: {get ready() { return askedFor(); }}});
  const building = buildStory(manager, 1, false);
  await vi.waitFor(() => expect(askedFor).toHaveBeenCalled());
  const isShown = waitsFor !== 'the service worker';
  if(isShown) {
    ready.resolve({showNotification, getNotifications});
    await vi.waitFor(() => expect(getNotifications).toHaveBeenCalled());
  }
  manager.closeForLock();
  void (manager as any).start();
  ready.resolve({showNotification, getNotifications});
  lookup.resolve([]);
  await building;
  expect(showNotification).toHaveBeenCalledTimes(isShown ? 1 : 0);
  expect(cannotShow).not.toHaveBeenCalled();
});

test('a push delivered after a switch opens its topic on the original account, even with no new dialog updates', async() => {
  await start();
  const peer = {_: 'channel', id: 55, pFlags: {forum: true}};
  const op = vi.fn();
  const switchAccount = vi.fn(async(number: ActiveAccountNumber) => {
    setCurrentAccount(number);
    rootScope.managers = {appPeersManager: {getPeer: async(id: number) => id === -55 && peer}} as any;
    return true;
  });
  registerHotReloadGuard({switchAccount, appImManager: {op} as any});
  webPushApiManager.dispatchEvent('push_notification_click', {
    accountNumber: 2, user_id: 200, custom: {peerId: '-55', msg_id: '88', topic_id: '11'}
  } as any);
  await vi.waitFor(() => expect(op).toHaveBeenCalledWith({peer, lastMsgId: 88, threadId: 11}));
  expect(switchAccount).toHaveBeenCalledWith(2);
});

test('a browser still blinks while idle and sends unread chats to the web badge', async() => {
  const {setAppBadge, getFolderUnreadCount, unread} = await start();
  unread([1, 2]);
  expect(setAppBadge.mock.calls).toEqual([[0], [2]]);
  expect(getFolderUnreadCount).not.toHaveBeenCalled();
  expect(proxy.setInterval).toHaveBeenCalledWith(expect.any(Function), 1000);
  idle.isIdle = false;
  expect(proxy.clearInterval).toHaveBeenCalledWith(1);
});
