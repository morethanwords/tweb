// @vitest-environment ./src/tests/domEnv.ts
const mocks = vi.hoisted(() => ({
  overlay: undefined as HTMLElement | undefined,
  screens: 0,
  dispatchEventSingle: vi.fn(),
  apiManagerProxy: {
    isLockedInPlace: vi.fn(() => false),
    openAfterLock: vi.fn(async() => true),
    startAgainUnlocked: vi.fn()
  },
  openApp: vi.fn(async(): Promise<void> => {})
}));

vi.mock('@helpers/appWindow', () => ({
  getOverlayRoot: (): HTMLElement => (mocks.overlay ??= document.createElement('div'))
}));
vi.mock('@components/appNavigationController', () => ({default: {overrideHash: () => {}}}));
vi.mock('@config/debug', () => ({MOUNT_CLASS_TO: {}}));
vi.mock('@lib/apiManagerProxy', () => ({default: mocks.apiManagerProxy}));
vi.mock('@lib/solidjs/hotReloadGuardProvider', () => ({hotReloadGuard: {openAfterLock: mocks.openApp}}));
vi.mock('@lib/sessionStorage', () => ({default: {}}));
vi.mock('@lib/passcode/keyHandoff', () => ({takeEncryptionKeyHandoff: (): any => undefined}));
vi.mock('@lib/passcode/keyStore', () => ({default: {}, importEncryptionKey: async(): Promise<any> => undefined}));
vi.mock('@lib/solidjs/lockScreenHotReloadGuardProvider', () => ({
  default: (props: any) => props.children
}));
vi.mock('@helpers/schedulers', () => ({doubleRaf: async(): Promise<void> => {}}));
vi.mock('@components/passcodeLock/passcodeLockScreen', () => ({default: (): any => ++mocks.screens && null}));
vi.mock('@lib/rootScope', () => ({default: {dispatchEventSingle: mocks.dispatchEventSingle}}));

import PasscodeLockScreenController from '@components/passcodeLock/passcodeLockScreenController';
import deferred from '@/tests/helpers/deferred';

const screens = () => mocks.overlay!.querySelectorAll('.passcode-lock-screen').length;

describe('PasscodeLockScreenController.lock', () => {
  it('puts one lock screen on the page when asked to lock twice in a row', async() => {
    await Promise.all([
      PasscodeLockScreenController.lock(),
      PasscodeLockScreenController.lock()
    ]);

    expect(mocks.overlay).toBeDefined();
    expect(screens()).toBe(1);
    expect(mocks.dispatchEventSingle.mock.calls).toEqual([['app_locked']]);
  });
});

describe('PasscodeLockScreenController.unlock, of a tab locked where it is', () => {
  beforeEach(async() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    mocks.apiManagerProxy.isLockedInPlace.mockReturnValue(true);
    mocks.apiManagerProxy.openAfterLock.mockResolvedValue(true);
    const locking = PasscodeLockScreenController.lock();
    await vi.advanceTimersByTimeAsync(100);
    await locking;
  });

  afterEach(async() => {
    mocks.apiManagerProxy.isLockedInPlace.mockReturnValue(false);
    // one that ends in the start of the page is never over in it
    (PasscodeLockScreenController as any).isUnlocking = false;
    PasscodeLockScreenController.unlock();
    await vi.advanceTimersByTimeAsync(1000);
    vi.useRealTimers();
  });

  it('opens the app behind the screen once, however many tell it, and takes the screen away after', async() => {
    const opened = deferred();
    mocks.openApp.mockReturnValue(opened.promise);
    void PasscodeLockScreenController.unlock();
    void PasscodeLockScreenController.unlock();
    await vi.advanceTimersByTimeAsync(1000);
    expect(mocks.apiManagerProxy.openAfterLock).toHaveBeenCalledTimes(1);
    expect(mocks.openApp).toHaveBeenCalledTimes(1);
    expect(screens()).toBe(1);

    mocks.apiManagerProxy.isLockedInPlace.mockReturnValue(false);
    opened.resolve();
    await vi.advanceTimersByTimeAsync(1000);
    expect(screens()).toBe(0);
    expect(PasscodeLockScreenController.getIsLocked()).toBe(false);
  });

  it('locked again while the chat is being opened behind the screen, asks for the passcode anew', async() => {
    const opened = deferred();
    mocks.openApp.mockReturnValueOnce(opened.promise).mockResolvedValue(undefined);
    void PasscodeLockScreenController.unlock();
    await vi.advanceTimersByTimeAsync(10);
    const before = mocks.overlay!.querySelector('.passcode-lock-screen');

    const locking = PasscodeLockScreenController.lock();
    opened.resolve();
    await vi.advanceTimersByTimeAsync(1000);
    await locking;
    expect(screens()).toBe(1);
    expect(mocks.overlay!.contains(before)).toBe(false);
    expect(PasscodeLockScreenController.getIsLocked()).toBe(true);

    void PasscodeLockScreenController.unlock();
    await vi.advanceTimersByTimeAsync(1000);
    expect(mocks.openApp).toHaveBeenCalledTimes(2);
    expect(screens()).toBe(0);
  });

  it('locked again while the account is still being read, asks for the passcode anew', async() => {
    const read = deferred<boolean>();
    mocks.apiManagerProxy.openAfterLock.mockReturnValueOnce(read.promise);
    const onLocked = vi.fn();
    void PasscodeLockScreenController.unlock();
    const locking = PasscodeLockScreenController.lock(true, onLocked);
    read.resolve(true);
    await vi.advanceTimersByTimeAsync(1000);
    await locking;
    expect(onLocked).toHaveBeenCalledTimes(1);
    expect(screens()).toBe(1);
    expect(PasscodeLockScreenController.getIsLocked()).toBe(true);
  });

  it.each([
    ['its account is no longer in its slot', () => mocks.apiManagerProxy.openAfterLock.mockResolvedValue(false)],
    ['the app fails to open', () => mocks.openApp.mockRejectedValue(new Error('failed'))]
  ])('starts the page again once, still behind the screen, when %s', async(_, fail) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    fail();
    void PasscodeLockScreenController.unlock();
    await vi.advanceTimersByTimeAsync(1000);
    void PasscodeLockScreenController.unlock();
    await vi.advanceTimersByTimeAsync(1000);
    expect(mocks.apiManagerProxy.startAgainUnlocked).toHaveBeenCalledTimes(1);
    expect(screens()).toBe(1);
  });

  it('locked again while the screen before is still going, leaves the new one', async() => {
    mocks.openApp.mockResolvedValue(undefined);
    await PasscodeLockScreenController.unlock();
    const locking = PasscodeLockScreenController.lock();
    await vi.advanceTimersByTimeAsync(1000);
    await locking;
    expect(screens()).toBe(1);
    expect(PasscodeLockScreenController.getIsLocked()).toBe(true);
  });
});
