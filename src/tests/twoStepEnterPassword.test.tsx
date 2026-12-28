// @vitest-environment ./src/tests/domEnv.ts
import {afterEach, beforeAll, describe, expect, it, vi} from 'vitest';
import {render} from 'solid-js/web';

import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import deferredPromise from '@helpers/cancellablePromise';
import {buttonText, checkWithSpentFirstSrp, flush, submitPassword} from '@/tests/helpers/passwordCheck';

const mocks = vi.hoisted(() => ({
  check: vi.fn(),
  getState: vi.fn(),
  createTab: vi.fn(),
  tab: undefined as any,
  shown: true
}));

// * the tab's imports reach the proxy, which would start the crypto worker
vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));

vi.mock('@components/monkeys/password', () => import('@/tests/mocks/passwordMonkey'));

vi.mock('@components/sidebarLeft/tabs/2fa/forgotPasswordLink', () => import('@/tests/mocks/forgotPasswordLink'));

vi.mock('@components/solidJsTabs/superTabProvider', () => ({useSuperTab: () => [mocks.tab]}));
vi.mock('@lib/solidjs/hotReloadGuardProvider', () => ({hotReloadGuard: {tabs: {AppTwoStepVerificationTab: {}}}}));

let TwoStepVerificationEnterPassword: typeof import('@components/sidebarLeft/tabs/2fa/enterPassword').default;

beforeAll(async() => {
  stubBrowserGlobals();
  TwoStepVerificationEnterPassword = (await import('@components/sidebarLeft/tabs/2fa/enterPassword')).default;
}, 60_000);

const STATE_1 = {_: 'account.password', srp_id: 1, pFlags: {has_password: true}};
const STATE_2 = {_: 'account.password', srp_id: 2, pFlags: {has_password: true}};

let dispose: (() => void) | undefined;

afterEach(() => {
  dispose?.();
  dispose = undefined;
  document.body.replaceChildren();
  vi.clearAllMocks();
});

async function openAndSubmit(password = 'right password') {
  mocks.shown = true;
  mocks.tab = {
    payload: {state: STATE_1},
    managers: {passwordManager: {check: mocks.check, getState: mocks.getState}},
    container: document.createElement('div'),
    slider: {
      getHistory: () => mocks.shown ? [mocks.tab] : [],
      createTab: mocks.createTab.mockReturnValue({open: () => Promise.resolve()}),
      removeTabFromHistory: () => {}
    }
  };

  const container = document.createElement('div');
  document.body.append(container);
  dispose = render(() => <TwoStepVerificationEnterPassword/>, container);
  await flush();

  await submitPassword(container, password);
  return container;
}

describe('settings: two-step verification password', () => {
  it('calls the password incorrect when the server says so', async() => {
    mocks.getState.mockResolvedValue(STATE_1);
    mocks.check.mockRejectedValue({type: 'PASSWORD_HASH_INVALID', code: 400});

    const container = await openAndSubmit('wrong password');

    expect(buttonText(container)).toContain('PASSWORD_HASH_INVALID');
  });

  it('says to wait rather than that the password is incorrect after too many tries', async() => {
    mocks.getState.mockResolvedValue(STATE_1);
    mocks.check.mockRejectedValue({type: 'FLOOD_WAIT_3600', code: 420});

    const container = await openAndSubmit();

    expect(buttonText(container)).not.toContain('PASSWORD_HASH_INVALID');
    // * the text that names the time to wait
    expect(buttonText(container)).toContain('Login.Code.TooManyAttempts');
  });

  it('checks the password once when Enter is pressed again while it is being checked', async() => {
    mocks.getState.mockResolvedValue(STATE_1);
    mocks.check.mockReturnValue(new Promise(() => {}));

    const container = await openAndSubmit();
    container.querySelector('input.input-field-input')!.dispatchEvent(new KeyboardEvent('keypress', {key: 'Enter'}));
    await flush();

    expect(mocks.check).toHaveBeenCalledTimes(1);
  });

  it('asks for new SRP parameters and checks once more when the server has spent them', async() => {
    mocks.getState.mockResolvedValueOnce(STATE_1).mockResolvedValue(STATE_2);
    mocks.check.mockImplementation(checkWithSpentFirstSrp);

    const container = await openAndSubmit();

    expect(mocks.check).toHaveBeenLastCalledWith('right password', STATE_2);
    expect(mocks.createTab).toHaveBeenCalled();
    expect(buttonText(container)).not.toContain('PASSWORD_HASH_INVALID');
  });

  it('does not check once more with new SRP parameters after the step is left', async() => {
    const fresh = deferredPromise<typeof STATE_2>();
    mocks.getState.mockResolvedValueOnce(STATE_1).mockReturnValueOnce(fresh).mockResolvedValue(STATE_2);
    mocks.check.mockImplementation(checkWithSpentFirstSrp);

    await openAndSubmit();
    expect(mocks.check).toHaveBeenCalledTimes(1);

    mocks.shown = false;
    fresh.resolve(STATE_2);
    await flush();

    expect(mocks.check).toHaveBeenCalledTimes(1);
    expect(mocks.createTab).not.toHaveBeenCalled();
  });
});
