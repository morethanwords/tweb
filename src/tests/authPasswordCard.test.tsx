// @vitest-environment ./src/tests/domEnv.ts
import {afterEach, beforeAll, describe, expect, it, vi} from 'vitest';
import {render} from 'solid-js/web';

import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import deferred from '@/tests/helpers/deferred';
import {AUTHORIZATION, buttonText, checkWithSpentFirstSrp, flush, submitPassword} from '@/tests/helpers/passwordCheck';

const mocks = vi.hoisted(() => ({
  getState: vi.fn(),
  check: vi.fn(),
  pushToState: vi.fn(),
  navigate: vi.fn(),
  toIm: vi.fn(),
  requestRecovery: vi.fn(),
  toast: vi.fn(),
  toastNew: vi.fn(),
  forgot: undefined as (() => void) | undefined,
  leaving: false
}));

// * the card's imports reach the proxy, which would start the crypto worker
vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));

vi.mock('@components/monkeys/password', () => import('@/tests/mocks/passwordMonkey'));

vi.mock('@components/toast', () => ({toast: mocks.toast, toastNew: mocks.toastNew}));

// * the link is written inside a string of the language pack, which is not loaded here
vi.mock('@helpers/dom/anchorCallback', () => ({
  default: (callback: () => void) => {
    mocks.forgot = callback;
    return document.createElement('a');
  }
}));

vi.mock('@/pages/authFlow', () => ({
  useAuthFlow: () => ({
    managers: {
      passwordManager: {getState: mocks.getState, check: mocks.check, requestRecovery: mocks.requestRecovery},
      appStateManager: {pushToState: mocks.pushToState}
    },
    navigate: mocks.navigate,
    toIm: mocks.toIm,
    isLeaving: () => mocks.leaving
  })
}));

let PasswordCard: typeof import('@/pages/cards/PasswordCard').default;

beforeAll(async() => {
  stubBrowserGlobals();
  PasswordCard = (await import('@/pages/cards/PasswordCard')).default;
}, 60_000);

const STATE_1 = {_: 'account.password', srp_id: 1, pFlags: {}};
const STATE_2 = {_: 'account.password', srp_id: 2, pFlags: {}};

let dispose: (() => void) | undefined;

afterEach(() => {
  dispose?.();
  dispose = undefined;
  mocks.leaving = false;
  document.body.replaceChildren();
  vi.clearAllMocks();
});

async function mountAndSubmit(password = 'right password') {
  const container = document.createElement('div');
  document.body.append(container);
  dispose = render(() => <PasswordCard spec={{name: 'password'}} />, container);
  await flush();

  await submitPassword(container, password);
  return container;
}

const alertText = (container: HTMLElement) => container.querySelector('[role="alert"]')?.textContent;

describe('password card', () => {
  it('calls the password incorrect when the server says so', async() => {
    mocks.getState.mockResolvedValue(STATE_1);
    mocks.check.mockRejectedValue({type: 'PASSWORD_HASH_INVALID', code: 400});

    const container = await mountAndSubmit('wrong password');

    expect(buttonText(container)).toBe('PASSWORD_HASH_INVALID');
  });

  it('says to wait rather than that the password is incorrect after too many tries', async() => {
    mocks.getState.mockResolvedValue(STATE_1);
    mocks.check.mockRejectedValue({type: 'FLOOD_WAIT_3600', code: 420});

    const container = await mountAndSubmit();

    expect(buttonText(container)).not.toBe('PASSWORD_HASH_INVALID');
    expect(alertText(container)).toContain('Login.Code.TooManyAttempts');
  });

  it('does not call a failure that is no answer about the password an incorrect password', async() => {
    mocks.getState.mockResolvedValue(STATE_1);
    mocks.check.mockRejectedValue({type: 'INTERNAL_SERVER_ERROR', code: 500});

    const container = await mountAndSubmit();

    expect(buttonText(container)).not.toBe('PASSWORD_HASH_INVALID');
    expect(alertText(container)).toBeTruthy();
  });

  it('names the time to wait when the recovery was asked for too many times', async() => {
    mocks.getState.mockResolvedValue(STATE_1);
    mocks.check.mockRejectedValue({type: 'PASSWORD_HASH_INVALID', code: 400});
    mocks.requestRecovery.mockRejectedValue({type: 'FLOOD_WAIT_3600', code: 420});

    await mountAndSubmit('wrong password');
    mocks.forgot!();
    await flush();

    expect(mocks.toastNew).not.toHaveBeenCalled();
    expect(mocks.toast).toHaveBeenCalledTimes(1);
    expect(mocks.toast.mock.calls[0][0].textContent).toContain('Login.Code.TooManyAttempts');
  });

  it('checks a password sent before the password state came with that state', async() => {
    const state = deferred<typeof STATE_1>();
    mocks.getState.mockReturnValue(state.promise);
    mocks.check.mockResolvedValue(AUTHORIZATION);

    await mountAndSubmit();
    state.resolve(STATE_1);
    await flush();

    expect(mocks.check).toHaveBeenCalledTimes(1);
    expect(mocks.check).toHaveBeenCalledWith('right password', STATE_1);
    expect(mocks.toIm).toHaveBeenCalled();
  });

  it('sends no check once the card has gone while the state was on its way', async() => {
    const state = deferred<typeof STATE_1>();
    mocks.getState.mockReturnValue(state.promise);
    mocks.check.mockResolvedValue(AUTHORIZATION);

    await mountAndSubmit();
    mocks.leaving = true;
    state.resolve(STATE_1);
    await flush();

    expect(mocks.check).not.toHaveBeenCalled();
    expect(mocks.toIm).not.toHaveBeenCalled();
  });

  it('asks for new SRP parameters and checks once more when the server has spent them', async() => {
    mocks.getState.mockResolvedValueOnce(STATE_1).mockResolvedValue(STATE_2);
    mocks.check.mockImplementation(checkWithSpentFirstSrp);

    const container = await mountAndSubmit();

    expect(mocks.check).toHaveBeenLastCalledWith('right password', STATE_2);
    expect(mocks.toIm).toHaveBeenCalled();
    expect(buttonText(container)).not.toBe('PASSWORD_HASH_INVALID');
  });
});
