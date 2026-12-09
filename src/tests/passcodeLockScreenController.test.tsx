const mocks = vi.hoisted(() => ({
  overlay: undefined as HTMLElement,
  screens: 0,
  dispatchEventSingle: vi.fn()
}));

vi.mock('@helpers/appWindow', () => ({
  getOverlayRoot: (): HTMLElement => (mocks.overlay ??= document.createElement('div'))
}));
vi.mock('@components/appNavigationController', () => ({default: {overrideHash: () => {}}}));
vi.mock('@config/debug', () => ({MOUNT_CLASS_TO: {}}));
vi.mock('@lib/apiManagerProxy', () => ({default: {}}));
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

describe('PasscodeLockScreenController.lock', () => {
  it('puts one lock screen on the page when asked to lock twice in a row', async() => {
    await Promise.all([
      PasscodeLockScreenController.lock(),
      PasscodeLockScreenController.lock()
    ]);

    expect(mocks.overlay.querySelectorAll('.passcode-lock-screen').length).toBe(1);
    // * told once to what the lock screen does not cover (a PDF's tab of its own)
    expect(mocks.dispatchEventSingle.mock.calls).toEqual([['app_locked']]);
  });
});
