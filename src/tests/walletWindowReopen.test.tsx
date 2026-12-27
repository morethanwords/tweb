// @vitest-environment ./src/tests/domEnv.ts
import {afterEach, describe, expect, it, vi} from 'vitest';
import type {NavigationItem} from '@components/appNavigationController';

type FakePopup = {props: any, destroyed: boolean, hide: () => void};

const fake = vi.hoisted(() => ({
  popups: [] as FakePopup[],
  ask: undefined as (() => Promise<unknown> | void) | undefined,
  disposers: [] as Array<() => void>,
  refreshStatus: (): Promise<any> => Promise.resolve({presence: 'ready'}),
  status: {presence: 'ready'} as {presence: string},
  confirmed: Promise.resolve(),
  router: undefined as {push: (name: string) => Promise<void>, stack: () => {name: string}[]} | undefined,
  prepareKey: (): void => {},
  shown: undefined as (() => boolean) | undefined,
  resolveSendRequest: (..._: any[]): Promise<any> => Promise.resolve({recipient: {address: 'UQ'}})
}));

vi.mock('@components/appNavigationController', () => ({default: {pushItem: (_: NavigationItem) => {}, removeItem: () => {}}}));
vi.mock('@helpers/liteMode', () => ({default: {isAvailable: () => false}}));
vi.mock('@lib/apiManagerProxy', () => ({default: {getAppConfig: async() => ({})}}));
vi.mock('@lib/wallet/release', () => ({isWalletAvailable: () => true, isWalletReleased: () => true}));
vi.mock('@lib/rootScope', () => ({default: {managers: {}, addEventListener: () => {}}}));
vi.mock('@components/toast', () => ({toastNew: () => {}}));
vi.mock('@components/wallet/store', () => ({createWalletStore: () => ({
  session: {},
  known: Promise.resolve(),
  confirmFor: () => fake.confirmed.then(() => fake.status.presence === 'ready'),
  status: () => fake.status,
  refreshStatus: () => fake.refreshStatus()
})}));
vi.mock('@components/wallet/vaultPrompts', () => ({default: () => ({})}));
vi.mock('@components/wallet/recipient', () => ({resolveSendRequest: (...args: any[]) => fake.resolveSendRequest(...args)}));
vi.mock('@components/wallet/send', () => ({prepareWalletSendKey: () => fake.prepareKey(), toastWalletError: () => {}}));
vi.mock('@components/wallet/parts', () => ({openWalletTransaction: () => {}}));
vi.mock('@components/wallet/screens/receive', () => ({default: (): null => null}));
vi.mock('@components/wallet/screens/recipient', () => ({default: (): null => null}));
vi.mock('@components/wallet/screens/amount', () => ({default: (): null => null}));
vi.mock('@components/wallet/screens/main', async() => {
  const {useWallet} = await import('@components/wallet/context');
  return {default: () => {
    const {router} = useWallet();
    fake.router = router as any;
    router.guardLeave(() => fake.ask?.());
    return <span>main</span>;
  }};
});
vi.mock('@components/popups/indexTsx', async() => {
  const {createContext, createEffect, createSignal, useContext} = await import('solid-js');
  const {render} = await import('solid-js/web');
  const PopupContext = createContext<any>();
  const PopupElement = (props: any) => {
    const [destroyed, setDestroyed] = createSignal(false);
    const [shown, setShown] = createSignal(false);
    createEffect(() => {
      if(props.show) setTimeout(() => !destroyed() && setShown(true), 20);
    });
    const destroy = () => {
      if(destroyed()) return;
      setDestroyed(true);
      setShown(false);
      popup.destroyed = true;
      props.onClose?.();
    };
    const popup: FakePopup = {
      props,
      destroyed: false,
      hide: () => {
        const result = props.isConfirmationNeededOnClose?.();
        if(result) Promise.resolve(result).then(destroy);
        else destroy();
      }
    };
    fake.popups.push(popup);
    const context = {shown, hide: popup.hide};
    fake.shown = context.shown;
    return <PopupContext.Provider value={context}>{props.children}</PopupContext.Provider>;
  };

  return {
    default: PopupElement,
    usePopupContext: () => useContext(PopupContext),
    createPopup: (factory: () => any) => {
      const container = document.createElement('div');
      document.body.append(container);
      fake.disposers.push(render(factory, container));
    }
  };
});

import showWalletPopup from '@components/wallet';
import deferredPromise from '@helpers/cancellablePromise';

const settle = () => new Promise((resolve) => setTimeout(resolve));

afterEach(() => {
  fake.disposers.forEach((dispose) => dispose());
  fake.disposers.length = 0;
  fake.popups.length = 0;
  fake.ask = undefined;
  document.body.replaceChildren();
});

describe('a wallet window opened while one is open', () => {
  it('waits for the open one\'s guard, and opens on a yes only', async() => {
    await showWalletPopup();
    expect(fake.popups).toHaveLength(1);

    const first = deferredPromise<void>();
    fake.ask = () => first;
    const declined = showWalletPopup();
    await settle();
    expect(fake.popups).toHaveLength(1);
    first.reject();
    await declined;
    await settle();
    expect(fake.popups).toHaveLength(1);
    expect(fake.popups[0].destroyed).toBe(false);

    const second = deferredPromise<void>();
    const ask = vi.fn(() => second);
    fake.ask = ask;
    const accepted = showWalletPopup();
    await settle();
    expect(fake.popups).toHaveLength(1);
    second.resolve();
    await accepted;
    expect(ask).toHaveBeenCalledTimes(1);
    expect(fake.popups.map((popup) => popup.destroyed)).toEqual([true, false]);
  });

  it('replaces a window that guards nothing at once', async() => {
    await showWalletPopup();
    await showWalletPopup();
    expect(fake.popups.map((popup) => popup.destroyed)).toEqual([true, false]);
  });
});

describe('a send request', () => {
  it('asks for a Telegram user\'s wallet beside the status, for a name only once the status is known', async() => {
    let status = deferredPromise<any>();
    const resolve = vi.fn(() => Promise.resolve({recipient: {address: 'UQ'}}));
    fake.refreshStatus = () => status;
    fake.resolveSendRequest = resolve;
    const toUser = showWalletPopup({send: {userId: 5 as UserId}});
    await settle();
    expect(resolve).toHaveBeenCalledTimes(1);
    status.resolve({presence: 'ready'});
    await toUser;

    status = deferredPromise<any>();
    resolve.mockClear();
    const toName = showWalletPopup({send: {to: 'wallet.ton'}});
    await settle();
    expect(resolve).not.toHaveBeenCalled();
    status.resolve({presence: 'ready'});
    await toName;
    expect(resolve).toHaveBeenCalledTimes(1);
  });
});

describe('a screen asked for before the server said what the wallet is', () => {
  it('waits for it, and does not come when there is no wallet', async() => {
    const confirmed = deferredPromise<void>();
    fake.confirmed = confirmed;
    fake.status = {presence: 'unknown'};
    try {
      await showWalletPopup();
      const push = fake.router!.push('receive');
      await settle();
      expect(fake.router!.stack().map((entry) => entry.name)).toEqual(['main']);
      fake.status = {presence: 'missing'};
      confirmed.resolve();
      await push;
      expect(fake.router!.stack().map((entry) => entry.name)).toEqual(['main']);

      fake.status = {presence: 'ready'};
      await fake.router!.push('receive');
      expect(fake.router!.stack().map((entry) => entry.name)).toEqual(['main', 'receive']);
    } finally {
      fake.confirmed = Promise.resolve();
      fake.status = {presence: 'ready'};
    }
  });
});

describe('a send to someone', () => {
  it('asks for the key over the window once it shows, not before', async() => {
    const asked: boolean[] = [];
    fake.prepareKey = () => asked.push(fake.shown!());
    try {
      await showWalletPopup({send: {userId: 5 as UserId}});
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(asked).toEqual([true]);
    } finally {
      fake.prepareKey = () => {};
    }
  });
});
