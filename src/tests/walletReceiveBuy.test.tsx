// @vitest-environment ./src/tests/domEnv.ts
import {render} from 'solid-js/web';
import {afterEach, beforeEach, expect, test, vi} from 'vitest';
import deferredPromise from '@helpers/cancellablePromise';
import pause from '@helpers/schedulers/pause';

const fake = vi.hoisted(() => ({
  createOnrampSession: undefined as unknown as (address: string) => Promise<{url: string}>,
  close: vi.fn(),
  isCurrent: true,
  openUrl: vi.fn(),
  alert: vi.fn()
}));

vi.mock('@lib/rootScope', () => ({default: {
  managers: {appWalletManager: {
    isOnrampAvailable: async() => true,
    createOnrampSession: (address: string) => fake.createOnrampSession(address)
  }}
}}));
vi.mock('@lib/langPack', () => ({i18n: (key: string) => key, default: {format: (key: string) => key}}));
vi.mock('@lib/richTextProcessor/wrapUrl', () => ({default: (url: string) => ({url, onclick: 'im'})}));
vi.mock('@lib/solidjs/hotReloadGuardProvider', () => ({hotReloadGuard: {appImManager: {openUrl: fake.openUrl}}}));
vi.mock('@helpers/liteMode', () => ({default: {isAvailable: () => false}}));
vi.mock('@components/iconTsx', () => ({IconTsx: (): null => null}));
vi.mock('@components/putPreloader', () => ({PreloaderTsx: (): null => null}));
vi.mock('@components/wallet/alerts', () => ({showWalletAlert: fake.alert}));
vi.mock('@components/wallet/frameLoop', () => ({addWalletFrameClient: () => () => {}}));
vi.mock('@components/wallet/receive/qr', () => ({loadWalletQrMatrix: () => new Promise(() => {})}));
vi.mock('@components/wallet/receive/ring', () => ({WalletAddressRing: class {
  public setup() {}
}}));
vi.mock('@components/wallet/receive/gem', () => ({WalletQrGem: class {}}));
vi.mock('@components/wallet/context', () => ({useWallet: () => ({
  store: {friendlyAddress: () => 'UQ-mine', status: () => ({})},
  router: {holdEntrance: () => {}, pop: () => {}, watchCurrent: () => () => fake.isCurrent},
  shown: () => true,
  close: fake.close
})}));

import WalletReceiveScreen from '@components/wallet/screens/receive';

let dispose: () => void;
let session: ReturnType<typeof deferredPromise<{url: string}>>;

beforeEach(async() => {
  vi.stubGlobal('ResizeObserver', class {
    public observe() {}
    public disconnect() {}
  });
  fake.isCurrent = true;
  session = deferredPromise();
  fake.createOnrampSession = vi.fn(() => session);
  const root = document.createElement('div');
  document.body.append(root);
  const unmount = render(() => <WalletReceiveScreen />, root);
  dispose = () => {
    unmount();
    root.remove();
  };
  await pause(0);
  const buttons = root.querySelectorAll('button');
  buttons[buttons.length - 1].click();
  expect(fake.createOnrampSession).toHaveBeenCalledWith('UQ-mine');
});

afterEach(() => {
  dispose();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

test('Buy closes the wallet and opens the provider', async() => {
  session.resolve({url: 'https://t.me/buy'});
  await pause(0);
  expect(fake.close).toHaveBeenCalledOnce();
  expect(fake.openUrl).toHaveBeenCalledWith('https://t.me/buy');
});

test('Buy does nothing once its screen is being left', async() => {
  fake.isCurrent = false;
  session.resolve({url: 'https://t.me/buy'});
  await pause(0);
  expect(fake.close).not.toHaveBeenCalled();
  expect(fake.openUrl).not.toHaveBeenCalled();
});

test('Buy refused while its screen is being left says nothing', async() => {
  fake.isCurrent = false;
  session.reject(new Error('refused'));
  await pause(0);
  expect(fake.alert).not.toHaveBeenCalled();
});
