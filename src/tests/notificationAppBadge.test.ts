// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import {FOLDER_ID_ALL, MESSAGE_ID_OFFSET} from '@appManagers/constants';
import {AppMessagesIdsManager} from '@appManagers/appMessagesIdsManager';
import {NOTIFICATION_ICON_PATH} from '@config/notifications';
import {isSameChatTarget} from '@components/chat/chatTarget';
import deferred from '@/tests/helpers/deferred';
import flushTimers from '@/tests/helpers/flushTimers';
import createNotificationImage from '@helpers/createNotificationImage';
import {UiNotificationsManager} from '@lib/uiNotificationsManager';
import idle from '@helpers/idleController';
import {setCurrentAccount} from '@lib/accounts/getCurrentAccount';
import type {ActiveAccountNumber} from '@lib/accounts/types';
import proxy from '@lib/apiManagerProxy';
import AccountController from '@lib/accounts/accountController';
import rootScope from '@lib/rootScope';
import webPushApiManager from '@lib/webPushApiManager';
import {registerHotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';

const badgeCounter = vi.hoisted(() => ({includeMuted: false, includeMutedFolders: true, countMessages: false}));
vi.mock('@components/wrappers/getPeerTitle', () => ({
  default: async({peerId, threadId}: {peerId: PeerId, threadId?: number}) => threadId ? 'Topic' : peerId === -55 ? 'Group' : 'Alice'
}));
vi.mock('@components/wrappers/messageForReply', () => ({default: async() => 'Text'}));
vi.mock('@helpers/createNotificationImage', () => ({default: vi.fn()}));
vi.mock('@components/passcodeLock/passcodeLockScreenController', () => ({default: {getIsLocked: vi.fn(() => false)}}));
vi.mock('@stores/appSettings', () => ({useAppSettings: () => [{notifications: {desktop: true}, badgeCounter}]}));
vi.mock('@lib/apiManagerProxy', () => ({default: {
  setInterval: vi.fn(),
  clearInterval: vi.fn(),
  invoke: async(_: string, {accountNumber}: {accountNumber: ActiveAccountNumber}) => ({
    unreadUnmutedCount: accountNumber === 2 ? 7 : 3, unreadCount: 12
  })
}}));
vi.mock('@lib/accounts/accountController', () => ({default: {
  getTotalAccounts: async() => 1,
  getAccountNumbers: vi.fn(async(): Promise<ActiveAccountNumber[]> => []),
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

test('a second signed-in account becomes available in the open settings', async() => {
  vi.mocked(AccountController.getAccountNumbers).mockResolvedValueOnce([1, 3]);
  const {manager} = await start();
  expect(manager.hasMultipleAccounts()).toBe(true);
  manager.closeForLock();
  expect(manager.hasMultipleAccounts()).toBe(false);

  vi.mocked(AccountController.getAccountNumbers).mockResolvedValueOnce([1]);
  await manager.start();
  expect(manager.hasMultipleAccounts()).toBe(false);
  rootScope.dispatchEventSingle('account_logged_in', {accountNumber: 2, userId: 200 as UserId});
  expect(manager.hasMultipleAccounts()).toBe(true);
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
    // * long after the one before it
    (manager as any).soundAskedAt = 0;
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

test('a notification closed by hand leaves the others on screen, and what they count', async() => {
  const shown: {tag: string, closed?: boolean, onclose?: VoidFunction}[] = [];
  vi.stubGlobal('Notification', class {
    static permission = 'granted';
    tag: string;
    closed?: boolean;
    constructor(_title: string, options: NotificationOptions) {
      this.tag = options.tag ?? '';
      shown.push(this);
    }
    close() {
      this.closed = true;
    }
  });
  const {manager} = await start();
  await buildStory(manager, 1, false);
  manager.accounts.set(1, {managers: {appPeersManager: {getPeerString: async() => 'u6_hash'}} as any});
  await manager.buildNotificationQueue({story: {peerId: 6 as PeerId, storyId: 1, hideSender: false}, accountNumber: 1});
  const clearPendingNotifications = vi.spyOn(manager as any, 'clearPendingNotifications');
  const hidePushNotifications = vi.spyOn(webPushApiManager, 'hidePushNotifications');

  shown[0].onclose!();
  expect(shown[1].closed).toBeUndefined();
  expect(Object.keys((manager as any).notificationsShown)).toEqual(['story_1_6_1']);
  expect(clearPendingNotifications).not.toHaveBeenCalled();
  expect(hidePushNotifications).not.toHaveBeenCalled();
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

test('reading an inbox closes only its delivered message pushes through the read id', async() => {
  stubNotification();
  await start();
  idle.isIdle = false;
  const push = (tag: string, peerId: string, msg_id: string, loc_key = 'MESSAGE_TEXT') => ({
    tag, data: {loc_key, custom: {peerId, msg_id}}, close: vi.fn()
  });
  const delivered = [
    push('1_peer5', '5', '7'),
    push('2_peer5', '5', '7'),
    push('1_peer6', '6', '7'),
    push('1_peer7', '7', '6', 'REACT_TEXT'),
    push('1_peer-55', '-55', '6', 'CHAT_MESSAGE_TEXT'),
    push('1_peer-56', '-56', '8', 'CHAT_MESSAGE_TEXT')
  ];
  const getNotifications = vi.fn(async() => delivered);
  vi.stubGlobal('navigator', {serviceWorker: {ready: Promise.resolve({getNotifications})}});
  const available = webPushApiManager.isAvailable;
  webPushApiManager.isAvailable = true;
  vi.useFakeTimers();
  try {
    for(const peerId of [5, 7, -55, -56]) {
      const maxId = peerId > 0 ? 7 : MESSAGE_ID_OFFSET + 7;
      rootScope.dispatchEventSingle('notification_cancel_up_to', {accountNumber: 1, peerId, maxId});
    }
    await vi.advanceTimersByTimeAsync(200);
    expect(delivered.map(({close}) => close.mock.calls.length)).toEqual([1, 0, 0, 0, 1, 0]);
    expect(getNotifications).toHaveBeenCalledOnce();
  } finally {
    webPushApiManager.isAvailable = available;
    vi.useRealTimers();
  }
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
    rootScope.managers = {
      appPeersManager: {getPeer: async(id: number) => id === -55 && peer},
      appMessagesIdsManager: new AppMessagesIdsManager(),
      appMessagesManager: {getMessageByPeer: async(): Promise<undefined> => undefined}
    } as any;
    return true;
  });
  registerHotReloadGuard({switchAccount, appImManager: {op, leaveRecording: (open: () => void) => open()} as any});
  webPushApiManager.dispatchEvent('push_notification_click', {
    accountNumber: 2, user_id: 200, custom: {peerId: '-55', msg_id: '88', topic_id: '11'}
  } as any);
  await vi.waitFor(() => expect(op).toHaveBeenCalledWith({peer, lastMsgId: 88, threadId: MESSAGE_ID_OFFSET + 11}));
  expect(switchAccount).toHaveBeenCalledWith(2);
});

test.each<[string, string, string | undefined, boolean, string?]>([
  ['another chat', '-66', '11', true],
  ['another topic of the chat', '-55', '12', true],
  ['the topic it is recorded in', '-55', '11', false],
  ['that topic, its scheduled messages open', '-55', '11', true, 'scheduled']
])('a push pressed while a voice message is recorded, of %s: opens it only once the recording is discarded', async(_, peerId, topic_id, asks, type = 'chat') => {
  await start();
  const op = vi.fn();
  let discard: (() => void) | undefined;
  rootScope.managers = {
    appPeersManager: {getPeer: async() => ({_: 'channel', id: 55, pFlags: {forum: true}})},
    appMessagesIdsManager: new AppMessagesIdsManager(),
    appMessagesManager: {getMessageByPeer: async(): Promise<undefined> => undefined}
  } as any;
  registerHotReloadGuard({
    appImManager: {
      chat: {peerId: -55, threadId: MESSAGE_ID_OFFSET + 11, type},
      isSamePeer: (a: any, b: any) => isSameChatTarget(a, b) && a.type === b.type,
      leaveRecording: (open: () => void) => discard = open,
      op
    } as any
  });
  webPushApiManager.dispatchEvent('push_notification_click', {
    accountNumber: 1, user_id: 100, custom: {peerId, msg_id: '88', topic_id}
  } as any);
  await flushTimers();
  expect(op).toHaveBeenCalledTimes(asks ? 0 : 1);
  discard?.();
  expect(op).toHaveBeenCalledOnce();
});

test('a push of another account, pressed while a voice message is recorded, switches to it only once the recording is discarded', async() => {
  await start();
  const switchAccount = vi.fn(async() => false);
  let discard: (() => void) | undefined;
  registerHotReloadGuard({switchAccount, appImManager: {leaveRecording: (open: () => void) => void (discard = open)} as any});
  webPushApiManager.dispatchEvent('push_notification_click', {accountNumber: 2, user_id: 200, custom: {peerId: '-55', msg_id: '88'}} as any);
  await flushTimers();
  expect(switchAccount).not.toHaveBeenCalled();
  discard!();
  await flushTimers();
  expect(switchAccount).toHaveBeenCalledWith(2);
});

test.each([
  ['a message already here', {_: 'user', id: 5, pFlags: {}}, {pFlags: {unread: true}}, {}, undefined],
  ['a message that has not come yet', {_: 'user', id: 5, pFlags: {}}, undefined, {}, 88],
  ['a mention in a group', {_: 'chat', id: 5, pFlags: {}}, {pFlags: {mentioned: true}}, {}, 88],
  ['a direct message to a channel', {_: 'channel', id: 5, pFlags: {monoforum: true}}, {pFlags: {}, saved_peer_id: {_: 'peerUser', user_id: 8}}, {}, undefined, 8],
  ['a post of a channel', {_: 'channel', id: 5, pFlags: {broadcast: true}}, {pFlags: {mentioned: true}}, {}, undefined],
  ['a forum\'s message with no topic named', {_: 'channel', id: 5, pFlags: {forum: true}}, {pFlags: {}}, {}, 88],
  ['a forum\'s message in its topic', {_: 'channel', id: 5, pFlags: {forum: true}}, {pFlags: {}}, {topic_id: '11'}, undefined]
])('a pressed push of %s opens the chat where it is to be read from', async(_, peer, message, custom, lastMsgId, monoforumThreadId?: number) => {
  await start();
  const peerId = peer._ === 'user' ? 5 : -5;
  const op = vi.fn();
  rootScope.managers = {
    appPeersManager: {getPeer: async() => peer, canManageDirectMessages: async() => true},
    appMessagesIdsManager: {generateMessageId: async(id: number) => id},
    appMessagesManager: {getMessageByPeer: async() => message && {...message, peerId}}
  } as any;
  registerHotReloadGuard({appImManager: {op, leaveRecording: (open: () => void) => open()} as any});
  webPushApiManager.dispatchEvent('push_notification_click', {
    accountNumber: 1, user_id: 100, custom: {peerId: '' + peerId, msg_id: '88', ...custom}
  } as any);
  await vi.waitFor(() => expect(op).toHaveBeenCalled());
  expect(op.mock.lastCall![0]).toMatchObject({lastMsgId, monoforumThreadId});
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
