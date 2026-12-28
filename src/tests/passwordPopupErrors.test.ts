// @vitest-environment ./src/tests/domEnv.ts
import {beforeEach, describe, expect, it, vi} from 'vitest';
import {flush} from '@/tests/helpers/passwordCheck';

const mocks = vi.hoisted(() => ({
  buttons: [] as {callback: () => Promise<boolean>}[],
  setState: vi.fn()
}));

vi.mock('@components/popups/indexTsx', () => ({addCancelButton: (buttons: unknown) => buttons}));
vi.mock('@components/popups/peer', () => ({
  default: (_name: string, options: {buttons: typeof mocks.buttons}) => {
    mocks.buttons = options.buttons;
  }
}));
vi.mock('@components/inputField', () => ({InputState: {Neutral: 0, Error: 4}}));
vi.mock('@components/passwordInputField', () => ({
  default: class {
    public container = document.createElement('div');
    public value = 'password';
    public setState = mocks.setState;
  }
}));
// the plural forms need a language pack applied
vi.mock('@components/wrappers/wrapDuration', () => ({wrapWaitDuration: (seconds: number) => `${seconds / 60} min`}));
vi.mock('@lib/accounts/bindManagersToAccount', () => ({bindManagersToSession: (managers: unknown) => managers}));
vi.mock('@lib/rootScope', () => ({
  default: {managers: {passwordManager: {
    getState: async() => ({_: 'account.password', srp_id: 1, pFlags: {has_password: true}}),
    getInputCheckPassword: async() => ({_: 'inputCheckPasswordSRP'})
  }}}
}));

import {passwordPopup} from '@components/popups/password';

const ERROR = 4;

describe('the password popup', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  const confirmRefusedWith = async(type: string) => {
    void passwordPopup({callback: () => Promise.reject({type})});
    await flush();
    expect(await mocks.buttons[0].callback()).toBe(false);
  };

  it.each(['PASSWORD_HASH_INVALID', 'SRP_PASSWORD_CHANGED'])('calls the password incorrect (%s)', async(type) => {
    await confirmRefusedWith(type);

    expect(mocks.setState).toHaveBeenLastCalledWith(ERROR, 'PASSWORD_HASH_INVALID');
  });

  it('names the time to wait after too many tries', async() => {
    await confirmRefusedWith('FLOOD_WAIT_720');

    expect(mocks.setState).toHaveBeenLastCalledWith(ERROR, 'Login.Code.TooManyAttempts', ['12 min']);
  });
});
