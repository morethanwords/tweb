import {afterEach, beforeAll, expect, test, vi} from 'vitest';
import {render} from 'solid-js/web';

import deferredPromise from '@helpers/cancellablePromise';
import pause from '@helpers/schedulers/pause';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';

// The sign-in QR code's first token is asked for while the QR library loads. A library that takes longer than the token
// lives must not have an expired code drawn - one nobody can sign in with: a fresh token is asked for and drawn instead.

const mocks = vi.hoisted(() => ({
  exportLoginToken: vi.fn(),
  paintQrCode: vi.fn(),
  library: undefined as Promise<unknown>,
  // * how long the worker takes to answer the next ask for the clock's offset
  offsetDelay: 0
}));

// * the card's imports reach the proxy, which would start the crypto worker
vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));
vi.mock('@components/passkeyLoginButton', () => ({default: (): null => null}));
vi.mock('@lib/accounts/accountController', () => ({default: {getUserIds: async(): Promise<UserId[]> => []}}));
vi.mock('@helpers/qrCode/paintQrCode', () => ({
  loadQRCodeStyling: () => mocks.library,
  paintQrCode: mocks.paintQrCode
}));
vi.mock('@/pages/authFlow', () => ({
  useAuthFlow: () => ({
    accountNumber: 2,
    managers: {
      appStateManager: {pushToState: vi.fn()},
      appAccountManager: {exportLoginToken: mocks.exportLoginToken},
      timeManager: {getServerTimeOffset: async() => {
        const delay = mocks.offsetDelay;
        mocks.offsetDelay = 0;
        if(delay) await new Promise((resolve) => setTimeout(resolve, delay));
        return 0;
      }}
    },
    navigate: vi.fn(),
    toIm: vi.fn(),
    isLeaving: () => false
  })
}));

let SignQRCard: typeof import('@/pages/cards/SignQRCard').default;

beforeAll(async() => {
  stubBrowserGlobals();
  SignQRCard = (await import('@/pages/cards/SignQRCard')).default;
}, 60_000);

let dispose: () => void;
afterEach(() => {
  dispose?.();
  mocks.offsetDelay = 0;
  vi.useRealTimers();
  vi.clearAllMocks();
  document.body.replaceChildren();
});

const now = () => Date.now() / 1000 | 0;
const tokenOf = (byte: number, expires: number) => ({_: 'auth.loginToken', token: new Uint8Array([byte]), expires});
const drawnTokens = () => mocks.paintQrCode.mock.calls.map(([{data}]) => data as string);

const mount = () => {
  vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout', 'Date']});
  mocks.paintQrCode.mockImplementation(async() => ({canvas: document.createElement('canvas')}));
  const library = deferredPromise<void>();
  mocks.library = library;
  const container = document.createElement('div');
  document.body.append(container);
  dispose = render(() => <SignQRCard spec={{name: 'signQR'} as any}/>, container);
  return library;
};

test.each([
  ['has expired', 31],
  ['is about to expire', 29]
])('the library loaded after the first token %s: a fresh token is drawn, never the old one', async(_, loadSeconds) => {
  const first = tokenOf(1, now() + 30);
  mocks.exportLoginToken.mockResolvedValueOnce(first);
  const library = mount();
  await vi.advanceTimersByTimeAsync(0);
  expect(mocks.exportLoginToken).toHaveBeenCalledTimes(1);

  await vi.advanceTimersByTimeAsync(loadSeconds * 1000);
  const fresh = tokenOf(2, now() + 30);
  mocks.exportLoginToken.mockResolvedValue(fresh);
  library.resolve();
  await vi.advanceTimersByTimeAsync(2000);

  expect(drawnTokens()).toHaveLength(1);
  expect(drawnTokens()[0]).toBe(`tg://login?token=Ag`);
});

// * the painter fetches the logo and draws for a while: a token good as drawing began may run out before it is done
test('a token that runs out while its code is drawn is not shown: a fresh one is, asked for once', async() => {
  vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout', 'Date']});
  const drawTimes = [29_000];
  mocks.paintQrCode.mockImplementation(async({data, host, hidden}: {data: string, host: HTMLElement, hidden?: boolean}) => {
    const canvas = document.createElement('canvas');
    canvas.dataset.token = data;
    if(hidden) canvas.style.visibility = 'hidden';
    host.append(canvas);
    await pause(drawTimes.shift() ?? 0);
    return {canvas};
  });
  mocks.exportLoginToken.mockResolvedValueOnce(tokenOf(1, now() + 30));
  mocks.exportLoginToken.mockImplementation(async() => tokenOf(2, now() + 30));
  mocks.library = Promise.resolve();
  const container = document.createElement('div');
  document.body.append(container);
  dispose = render(() => <SignQRCard spec={{name: 'signQR'} as any}/>, container);

  const shown = () => Array.from(container.querySelectorAll('canvas'))
  .filter((canvas) => canvas.style.visibility !== 'hidden')
  .map((canvas) => canvas.dataset.token);
  await vi.advanceTimersByTimeAsync(29_000);
  expect(shown(), 'the first one, drawn with a second left').toEqual([]);

  await vi.advanceTimersByTimeAsync(2000);
  expect(shown()).toEqual(['tg://login?token=Ag']);
  expect(mocks.exportLoginToken).toHaveBeenCalledTimes(2);
});

// * the worker answers the clock's offset late (busy, or the tab suspended): the time left is read after the answer
test('a token that runs out while the clock\'s offset is asked for is not shown: a fresh one is', async() => {
  vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout', 'Date']});
  const drawTimes = [20_000];
  mocks.paintQrCode.mockImplementation(async({data, host, hidden}: {data: string, host: HTMLElement, hidden?: boolean}) => {
    const canvas = document.createElement('canvas');
    canvas.dataset.token = data;
    if(hidden) canvas.style.visibility = 'hidden';
    host.append(canvas);
    const drawTime = drawTimes.shift();
    if(drawTime) {
      await pause(drawTime);
      // * drawn with 10 s left: the answer to the last check comes with 1 s left
      mocks.offsetDelay = 9_000;
    }

    return {canvas};
  });
  mocks.exportLoginToken.mockResolvedValueOnce(tokenOf(1, now() + 30));
  mocks.exportLoginToken.mockImplementation(async() => tokenOf(2, now() + 30));
  mocks.library = Promise.resolve();
  const container = document.createElement('div');
  document.body.append(container);
  dispose = render(() => <SignQRCard spec={{name: 'signQR'} as any}/>, container);

  // * every code ever shown, however briefly
  const revealed = new Set<string>();
  const observer = new MutationObserver(() => container.querySelectorAll('canvas').forEach((canvas) => {
    if(canvas.style.visibility !== 'hidden') revealed.add(canvas.dataset.token);
  }));
  observer.observe(container, {subtree: true, childList: true, attributes: true});
  await vi.advanceTimersByTimeAsync(32_000);
  observer.disconnect();
  expect([...revealed], 'never the first one, with a second left').toEqual(['tg://login?token=Ag']);
});

test('the library loaded while the first token is good: it is drawn at once, with no second ask', async() => {
  mocks.exportLoginToken.mockResolvedValue(tokenOf(1, now() + 30));
  const library = mount();
  await vi.advanceTimersByTimeAsync(0);
  await vi.advanceTimersByTimeAsync(1000);
  library.resolve();
  await vi.advanceTimersByTimeAsync(0);

  expect(drawnTokens()).toEqual(['tg://login?token=AQ']);
  expect(mocks.exportLoginToken).toHaveBeenCalledTimes(1);
});

// * the theme changes while a new code is drawn hidden: the repaint of the code shown is of an older token, and never
// * takes the new code's place - the new one is shown once drawn, and the repaint of the old one goes
test('a theme change while a new code is drawn: the new code is shown, not the old one repainted', async() => {
  vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout', 'Date']});
  const {default: rootScope} = await import('@lib/rootScope');
  const drawTimes: Record<string, number> = {'tg://login?token=Ag': 1000};
  mocks.paintQrCode.mockImplementation(async({data, host, hidden}: {data: string, host: HTMLElement, hidden?: boolean}) => {
    const canvas = document.createElement('canvas');
    canvas.dataset.token = data;
    if(hidden) canvas.style.visibility = 'hidden';
    host.append(canvas);
    const drawTime = drawTimes[data];
    delete drawTimes[data];
    if(drawTime) await pause(drawTime);
    return {canvas};
  });
  mocks.exportLoginToken.mockResolvedValueOnce(tokenOf(1, now() + 30));
  mocks.exportLoginToken.mockImplementation(async() => tokenOf(2, now() + 60));
  mocks.library = Promise.resolve();
  const container = document.createElement('div');
  document.body.append(container);
  dispose = render(() => <SignQRCard spec={{name: 'signQR'} as any}/>, container);

  const shown = () => Array.from(container.querySelectorAll('canvas'))
  .filter((canvas) => canvas.style.visibility !== 'hidden')
  .map((canvas) => canvas.dataset.token);
  await vi.advanceTimersByTimeAsync(0);
  expect(shown()).toEqual(['tg://login?token=AQ']);

  // * the second token's code is being drawn
  await vi.advanceTimersByTimeAsync(3000);
  expect(mocks.exportLoginToken).toHaveBeenCalledTimes(2);
  rootScope.dispatchEventSingle('theme_changed');
  await vi.advanceTimersByTimeAsync(0);
  expect(shown(), 'the old code, repainted, till the new one is drawn').toEqual(['tg://login?token=AQ']);

  await vi.advanceTimersByTimeAsync(1000);
  expect(shown()).toEqual(['tg://login?token=Ag']);
  expect(container.querySelectorAll('canvas')).toHaveLength(1);

  // * and a theme change after it repaints the new one
  rootScope.dispatchEventSingle('theme_changed');
  await vi.advanceTimersByTimeAsync(0);
  expect(shown()).toEqual(['tg://login?token=Ag']);
  expect(container.querySelectorAll('canvas')).toHaveLength(1);
});
