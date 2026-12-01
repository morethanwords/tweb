import '@helpers/peerIdPolyfill';
import deferred from '@/tests/helpers/deferred';
import makeSilentLogger from '@/tests/helpers/silentLogger';
import {IntersectionObserverMock} from '@/tests/mocks/intersectionObserver';

// A notification takes a few awaits to build (the account count, the peer's avatar). A message read in that time is
// cancelled by its key, which only closes notifications already shown, so the one being built was shown after all.

vi.mock('@environment/webpSupport', () => ({default: false}));
vi.stubGlobal('IntersectionObserver', IntersectionObserverMock);
vi.stubGlobal('fetch', () => new Promise(() => {}));

const mocks = vi.hoisted(() => ({
  imageDeferred: undefined as ReturnType<typeof deferred<string>>,
  imageAsked: false
}));

vi.mock('@helpers/createNotificationImage', () => ({
  default: () => {
    mocks.imageAsked = true;
    return mocks.imageDeferred.promise;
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
  const message = {_: 'message', peerId, mid: 7, pFlags: {unread: true}} as any;

  function setup() {
    mocks.imageDeferred = deferred<string>();
    mocks.imageAsked = false;

    const manager = uiNotificationsManager as any;
    const notify = vi.spyOn(manager, 'notify').mockResolvedValue(true);
    manager.accounts = new Map([[1, {
      managers: {
        appPeersManager: {getPeerString: async() => 'peer5', isForum: async() => false},
        appMessagesManager: {getMessageByPeer: async() => message},
        appUsersManager: {getSelf: async() => ({})}
      }
    }]]);
    manager.notificationsShown = {};
    manager.cancelledKeys = new Set();
    manager.log = makeSilentLogger();
    // * the pending counts' flush is not what is looked at here
    vi.spyOn(manager, 'scheduleNotificationCancelFlush').mockImplementation(() => {});
    return {manager, notify};
  }

  const build = (manager: any) => manager.buildNotification({
    message,
    accountNumber: 1,
    peerTypeNotifySettings: {show_previews: false},
    isOtherTabActive: false
  });

  test('is not shown when its message is read meanwhile', async() => {
    const {manager, notify} = setup();
    const built = build(manager);
    await vi.waitFor(() => expect(mocks.imageAsked).toBe(true));

    manager.cancel('msg_1_5_7');
    mocks.imageDeferred.resolve('image');
    await built;

    expect(notify).not.toHaveBeenCalled();
  });

  test('is shown when nothing cancels it', async() => {
    const {manager, notify} = setup();
    const built = build(manager);
    await vi.waitFor(() => expect(mocks.imageAsked).toBe(true));

    mocks.imageDeferred.resolve('image');
    await built;

    expect(notify).toHaveBeenCalledTimes(1);
  });
});
