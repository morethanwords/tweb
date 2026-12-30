// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import deferred from '@/tests/helpers/deferred';
import settled from '@/tests/helpers/settled';
import idle from '@helpers/idleController';
import {hotReloadGuard, registerHotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import makeSilentLogger from '@/tests/helpers/silentLogger';
import {IntersectionObserverMock} from '@/tests/mocks/intersectionObserver';

vi.stubGlobal('IntersectionObserver', IntersectionObserverMock);
vi.stubGlobal('fetch', () => new Promise(() => {}));

const mocks = vi.hoisted(() => ({
  imageDeferred: undefined as ReturnType<typeof deferred<string>> | undefined,
  imageAsked: false
}));

vi.mock('@helpers/createNotificationImage', () => ({
  default: () => {
    mocks.imageAsked = true;
    return mocks.imageDeferred!.promise;
  }
}));
vi.mock('@lib/accounts/accountController', () => ({
  default: {getTotalAccounts: async() => 1}
}));
vi.mock('@lib/accounts/getCurrentAccount', () => ({
  getCurrentAccount: () => 1,
  getAccountSwitchingTo: (): undefined => undefined
}));
vi.mock('@components/wrappers/getPeerTitle', () => ({default: async() => 'Alice'}));
vi.mock('@components/passcodeLock/passcodeLockScreenController', () => ({
  default: {getIsLocked: () => false}
}));
vi.mock('@lib/apiManagerProxy', async(importOriginal) => ({
  ...(await importOriginal<any>()),
  default: {pushSingleManager: {isRegistered: async() => false}}
}));


describe('a notification being built', () => {
  let uiNotificationsManager: typeof import('@lib/uiNotificationsManager').default;
  beforeAll(async() => {
    // * after the globals above: the module's imports need them
    uiNotificationsManager = (await import('@lib/uiNotificationsManager')).default;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const peerId = 5 as PeerId;
  const BROADCAST_ID = -6 as PeerId;
  const message = {_: 'message', peerId, mid: 7, pFlags: {unread: true}} as any;

  function setup() {
    mocks.imageDeferred = deferred<string>();
    mocks.imageAsked = false;

    const manager = uiNotificationsManager as any;
    const notify = vi.spyOn(manager, 'notify').mockResolvedValue(true);
    manager.accounts = new Map([[1, {
      managers: {
        appPeersManager: {getPeerString: async() => 'peer5', isForum: async() => false, isBotforum: async() => false, isBroadcast: async(peerId: PeerId) => peerId === BROADCAST_ID, canManageDirectMessages: async() => false},
        appMessagesManager: {getMessageByPeer: async() => message},
        appUsersManager: {getSelf: async() => ({id: 5})}
      }
    }]]);
    manager.notificationsShown = {};
    manager.cancelledKeys = new Set();
    manager.log = makeSilentLogger();
    vi.spyOn(manager, 'scheduleNotificationCancelFlush').mockImplementation(() => {});
    return {manager, notify};
  }

  const build = (manager: any, silent?: boolean) => manager.buildNotification({
    message: {...message, pFlags: {...message.pFlags, silent}},
    accountNumber: 1,
    showPreview: false,
    isOtherTabActive: false
  });

  test('focus from a message notification waits for its chat to open before allowing reads', async() => {
    const {manager, notify} = setup();
    notify.mockRestore();
    manager.stopped = false;
    manager.notificationsUiSupport = true;
    manager.appSettings = {notifications: {desktop: true}};
    vi.spyOn(manager, 'clear').mockImplementation(() => {});
    vi.spyOn(manager, 'addPendingNotification').mockImplementation(() => {});
    vi.stubGlobal('Notification', class {
      static permission = 'granted';
      close() {}
    });
    const opened = deferred();
    const setInnerPeer = vi.fn(() => opened.promise);
    const {appImManager} = hotReloadGuard;
    const wasIdle = idle.isIdle;
    try {
      hotReloadGuard.appImManager = {setInnerPeer, leaveRecording: (open: () => unknown) => open()} as any;
      mocks.imageDeferred!.resolve('image');
      await build(manager);
      idle.isIdle = true;
      const read = idle.getFocusPromise();
      vi.spyOn(window, 'focus').mockImplementation(() => idle.isIdle = false);
      manager.notificationsShown.msg_1_5_7.onclick();
      expect(setInnerPeer).toHaveBeenCalledOnce();
      expect(await settled(read)).toBe(false);
      opened.resolve();
      expect(await settled(read)).toBe(true);
    } finally {
      opened.resolve();
      idle.isIdle = wasIdle;
      hotReloadGuard.appImManager = appImManager;
    }
  });

  test('is not shown when its message is read meanwhile', async() => {
    const {manager, notify} = setup();
    const built = build(manager);
    await vi.waitFor(() => expect(mocks.imageAsked).toBe(true));

    manager.cancel('msg_1_5_7');
    mocks.imageDeferred!.resolve('image');
    await built;

    expect(notify).not.toHaveBeenCalled();
  });

  test('of a direct message to a channel opens the one who wrote it, for whoever answers there', async() => {
    const channelPeerId = -9 as PeerId;
    const direct = {...message, peerId: channelPeerId, saved_peer_id: {_: 'peerUser', user_id: 77}};
    const click = async(canManage: boolean) => {
      const {manager, notify} = setup();
      const {managers} = manager.accounts.get(1);
      managers.appPeersManager.canManageDirectMessages = async() => canManage;
      managers.appMessagesManager.getMessageByPeer = async() => direct;
      const opened = vi.fn();
      vi.spyOn(manager, 'openForAccount').mockImplementation((_account: any, callback: any) => callback());
      const {appImManager} = hotReloadGuard;
      hotReloadGuard.appImManager = {setInnerPeer: opened, leaveRecording: (open: () => unknown) => open()} as any;
      try {
        const built = manager.buildNotification({
          message: direct,
          accountNumber: 1,
          showPreview: false,
          isOtherTabActive: false
        });
        await vi.waitFor(() => expect(mocks.imageAsked).toBe(true));
        mocks.imageDeferred!.resolve('image');
        await built;
        (notify.mock.lastCall![0] as any).onclick();
      } finally {
        hotReloadGuard.appImManager = appImManager;
      }

      return opened.mock.calls[0][0];
    };

    expect(await click(true)).toMatchObject({peerId: channelPeerId, monoforumThreadId: 77});
    expect((await click(false)).monoforumThreadId).toBeUndefined();
  });

  test.each([[false, 'Alice @ Alice'], [true, 'Alice']])('names who reacted in a group unless told to hide it: %s', async(hideReactionSender, title) => {
    const {manager, notify} = setup();
    mocks.imageDeferred!.resolve('image');
    await manager.buildNotification({
      message: {...message, peerId: -10 as PeerId},
      accountNumber: 1,
      peerReaction: {_: 'messagePeerReaction', pFlags: {}, peer_id: {_: 'peerUser', user_id: 6}, date: 1, reaction: {_: 'reactionEmoji', emoticon: '👍'}},
      hideReactionSender,
      showPreview: false,
      isOtherTabActive: false
    });
    expect((notify.mock.calls[0] as any)[0].title).toBe(title);
  });

  test.each([undefined, true])('is shown when nothing cancels it, with no sound for a message sent silently (%s)', async(silent) => {
    const {manager, notify} = setup();
    const built = build(manager, silent);
    await vi.waitFor(() => expect(mocks.imageAsked).toBe(true));

    mocks.imageDeferred!.resolve('image');
    await built;

    expect(notify).toHaveBeenCalledTimes(1);
    expect(!!(notify.mock.calls[0][0] as any).noSound).toBe(!!silent);
  });

  test.each([
    ['a private message', {}, undefined],
    ['a reply in a private chat', {pFlags: {unread: true, mentioned: true}}, undefined],
    ['a group\'s message', {peerId: -5}, undefined],
    ['a mention in a group', {peerId: -5, pFlags: {unread: true, mentioned: true}}, 7],
    ['a direct message to a channel', {peerId: -5, saved_peer_id: {_: 'peerUser', user_id: 8}}, undefined],
    ['a post of a channel', {peerId: BROADCAST_ID, pFlags: {unread: true, mentioned: true}}, undefined],
    ['a reminder in Saved Messages', {pFlags: {unread: true, from_scheduled: true}}, 7],
    ['one\'s own message, reacted to', {pFlags: {unread: true, out: true}}, 7]
  ])('pressed, %s opens the chat where it is to be read from', async(_, fields, lastMsgId) => {
    const {manager, notify} = setup();
    mocks.imageDeferred!.resolve('image');
    const setInnerPeer = vi.fn();
    registerHotReloadGuard({appImManager: {setInnerPeer, leaveRecording: (open: () => void) => open()}} as any);
    vi.spyOn(manager, 'openForAccount').mockImplementation((_account: any, open: any) => open());

    await manager.buildNotification({
      message: {...message, ...fields},
      accountNumber: 1,
      showPreview: false,
      isOtherTabActive: false
    });
    (notify.mock.lastCall![0] as any).onclick();

    expect(setInnerPeer).toHaveBeenCalledTimes(1);
    expect(setInnerPeer.mock.lastCall![0].lastMsgId).toBe(lastMsgId);
  });
});
