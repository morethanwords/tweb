import {afterEach, beforeAll, beforeEach, describe, expect, it, vi} from 'vitest';
import {render} from 'solid-js/web';

import pause from '@helpers/schedulers/pause';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';

const mocks = vi.hoisted(() => ({
  getBaseDcId: vi.fn(),
  initPasskeyLogin: vi.fn(),
  getAccounts: vi.fn(),
  toastNew: vi.fn(),
  managers: undefined as object
}));

// * the button's imports reach the proxy, which would start the crypto worker
vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));
vi.mock('@environment/webAuthn', () => ({default: true}));
vi.mock('@components/toast', () => ({toastNew: mocks.toastNew}));
vi.mock('@lib/accounts/accountController', () => ({default: {getAccounts: mocks.getAccounts}}));
vi.mock('@helpers/solid/animations', () => import('@/tests/mocks/growHeightReveal'));

vi.mock('@/pages/authFlow', () => ({
  useAuthFlow: () => ({
    managers: mocks.managers,
    navigate: vi.fn(),
    toIm: vi.fn(),
    openAccount: vi.fn(),
    isLeaving: () => false
  })
}));

let PasskeyLoginButton: typeof import('@components/passkeyLoginButton').default;

beforeAll(async() => {
  stubBrowserGlobals();
  PasskeyLoginButton = (await import('@components/passkeyLoginButton')).default;
}, 60_000);

const OPTIONS = {_: 'auth.passkeyLoginOptions', options: {_: 'dataJSON', data: '{"publicKey":{}}'}};
const FAILURE = {type: 'INTERNAL_SERVER_ERROR', code: 500};

let dispose: () => void;

// * a sign-in of its own for each test (the options are kept by whose managers asked): the same managers for
// * every button of it
beforeEach(() => {
  mocks.managers = {
    apiManager: {getBaseDcId: mocks.getBaseDcId},
    appAccountManager: {initPasskeyLogin: mocks.initPasskeyLogin}
  };
});

afterEach(() => {
  dispose?.();
  dispose = undefined;
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const flush = async() => {
  for(let i = 0; i < 3; ++i) {
    await pause(0);
  }
};

async function mount() {
  dispose?.();
  const container = document.createElement('div');
  document.body.append(container);
  // * as the phone card has it: disabled while the number is being sent
  dispose = render(() => <PasskeyLoginButton disabled={false}/>, container);
  await flush();
  return container;
}

describe('passkey sign-in button', () => {
  it('asks for the options again after they did not come, instead of staying hidden', async() => {
    mocks.getBaseDcId.mockResolvedValue(2);
    mocks.initPasskeyLogin.mockRejectedValueOnce(FAILURE).mockResolvedValue(OPTIONS);

    expect((await mount()).querySelector('button')).toBeNull();
    // * the next card with the button: the phone card after the QR one
    const container = await mount();

    expect(mocks.initPasskeyLogin).toHaveBeenCalledTimes(2);
    expect(container.querySelector('button')).not.toBeNull();
  });

  it('does not stay pressed when the new options after a cancelled prompt do not come', async() => {
    mocks.getBaseDcId.mockResolvedValue(2);
    mocks.initPasskeyLogin.mockResolvedValueOnce(OPTIONS).mockRejectedValue(FAILURE);
    mocks.getAccounts.mockResolvedValue([]);
    vi.stubGlobal('PublicKeyCredential', {parseRequestOptionsFromJSON: (options: unknown) => options});
    vi.stubGlobal('navigator', {
      ...navigator,
      credentials: {get: () => Promise.reject(new DOMException('cancelled', 'NotAllowedError'))}
    });

    const container = await mount();
    container.querySelector('button').click();
    await flush();

    expect(mocks.toastNew).toHaveBeenCalled();
    expect(container.querySelector('button')?.disabled ?? false).toBe(false);
  });
});
