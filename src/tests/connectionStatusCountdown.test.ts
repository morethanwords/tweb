// @vitest-environment ./src/tests/domEnv.ts
import {afterEach, beforeEach, expect, test, vi} from 'vitest';

const mocks = vi.hoisted(() => ({
  listeners: {} as Record<string, (arg?: unknown) => void>,
  status: {} as Record<string, {status: number, retryAt?: number}>
}));

vi.mock('@lib/rootScope', () => {
  const managers = {
    apiManager: {getBaseDcId: async() => 2},
    rootScope: {getConnectionStatus: async() => mocks.status},
    apiUpdatesManager: {forceGetDifference: () => {}}
  };
  return {
    default: {
      managers,
      addEventListener: (name: string, callback: () => void) => {
        mocks.listeners[name] = callback;
      }
    }
  };
});
vi.mock('@lib/singleInstance', () => ({default: {}}));
vi.mock('@components/resizeObserver', () => ({observeResize: () => () => {}}));
vi.mock('@lib/langPack', () => ({
  i18n: (key: string, args: Node[] = []) => {
    const element = document.createElement('span');
    element.append(key, ' ', ...args);
    return element;
  }
}));

import rootScope from '@lib/rootScope';
import ConnectionStatusComponent from '@components/connectionStatus';
import {ConnectionStatus} from '@lib/mtproto/connectionStatus';

beforeEach(() => {
  vi.useFakeTimers();
  // JSDOM has no innerText
  Object.defineProperty(HTMLElement.prototype, 'innerText', {
    configurable: true,
    set(this: HTMLElement, value: string) {
      this.textContent = value;
    }
  });
});

afterEach(() => {
  vi.useRealTimers();
  delete (HTMLElement.prototype as Partial<HTMLElement>).innerText;
  document.body.replaceChildren();
});

test('offline, the countdown starts over with every retry that fails at once', async() => {
  const title = document.createElement('div');
  title.append('Telegram');
  document.body.append(title);
  new ConnectionStatusComponent().construct(rootScope.managers, document.body, title);

  const change = async(status: ConnectionStatus, retryIn?: number) => {
    mocks.status = {'NET-2': {status, retryAt: retryIn === undefined ? undefined : Date.now() + retryIn}};
    mocks.listeners['connection_status_change']();
    await vi.advanceTimersByTimeAsync(ConnectionStatusComponent.CHANGE_STATE_DELAY + 50);
  };

  await change(ConnectionStatus.Connected);
  await change(ConnectionStatus.Closed, 3000);
  expect(title.textContent).toContain('ConnectionStatus.ReconnectInPlain 3');

  await vi.advanceTimersByTimeAsync(5000);
  expect(title.textContent).toContain('ConnectionStatus.ReconnectInPlain 0');

  await change(ConnectionStatus.Closed, 6000);
  expect(title.textContent).toContain('ConnectionStatus.ReconnectInPlain 6');
  await vi.advanceTimersByTimeAsync(3000);
  expect(title.textContent).toContain('ConnectionStatus.ReconnectInPlain 3');
});
