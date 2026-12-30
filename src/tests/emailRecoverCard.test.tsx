// @vitest-environment ./src/tests/domEnv.ts
import {afterEach, beforeAll, expect, it, vi} from 'vitest';
import {render} from 'solid-js/web';

import langSign from '@/langSign';
import {stubComponentGlobals} from '@/tests/helpers/browserGlobals';
import {makeLangPackString} from '@/tests/helpers/localLangPack';
import {AUTHORIZATION, flush} from '@/tests/helpers/passwordCheck';
import {closePopups, settlePopups} from '@/tests/mocks/popupTimers';
import {PasswordManager} from '@appManagers/passwordManager';

const mocks = vi.hoisted(() => ({
  deleteAccount: vi.fn(),
  navigate: vi.fn(),
  simpleConfirmation: vi.fn(),
  invokeApi: vi.fn(),
  toIm: vi.fn(),
  onFill: undefined as ((code: string) => void) | undefined
}));

vi.mock('@components/codeInputField', () => ({
  default: class {
    public container = document.createElement('div');
    public input = document.createElement('input');
    constructor(options: {onFill: (code: string) => void}) {
      mocks.onFill = options.onFill;
    }
    public cleanup() {}
  }
}));

// * the card's imports reach the proxy, which would start the crypto worker
vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));
vi.mock('@components/popups/simpleConfirmation', () => ({default: mocks.simpleConfirmation}));

vi.mock('@/pages/authFlow', () => ({
  useAuthFlow: () => ({
    managers: {
      appAccountManager: {deleteAccount: mocks.deleteAccount},
      passwordManager: Object.assign(new PasswordManager(), {
        apiManager: {invokeApi: mocks.invokeApi, setUser: vi.fn()},
        rootScope: {myId: 0},
        cryptoWorker: {invokeCrypto: async() => new Uint8Array([42])}
      })
    },
    navigate: mocks.navigate,
    toIm: mocks.toIm,
    isLeaving: () => false
  })
}));

let EmailRecoverCard: typeof import('@/pages/cards/EmailRecoverCard').default;

beforeAll(async() => {
  stubComponentGlobals();
  // * the link is written inside the string
  (await import('@lib/langPack')).default.strings.set('TroubleEmail', makeLangPackString('TroubleEmail', langSign.TroubleEmail));
  EmailRecoverCard = (await import('@/pages/cards/EmailRecoverCard')).default;
}, 60_000);

let dispose: (() => void) | undefined;

afterEach(async() => {
  dispose?.();
  if(vi.isFakeTimers()) await closePopups();
  document.body.replaceChildren();
  vi.clearAllMocks();
});

async function mount() {
  const container = document.createElement('div');
  document.body.append(container);
  dispose = render(() => <EmailRecoverCard spec={{name: 'emailRecover', payload: {email_pattern: 'alex@example.org'}}} />, container);
  await flush();
  return container;
}

async function clickTrouble() {
  const container = await mount();
  container.querySelector<HTMLAnchorElement>('a[href="#"]')!.click();
  await flush();
}

it('one who cannot read the email either may reset the account, once they agreed twice', async() => {
  mocks.simpleConfirmation.mockResolvedValue(undefined);
  mocks.deleteAccount.mockResolvedValue(true);
  await clickTrouble();

  expect(mocks.simpleConfirmation).toHaveBeenCalledTimes(2);
  expect(mocks.simpleConfirmation).toHaveBeenCalledWith(expect.objectContaining({descriptionLangKey: 'Login.ResetPassword.TroubleEmailText'}));
  expect(mocks.deleteAccount).toHaveBeenCalledTimes(1);
  expect(mocks.navigate).toHaveBeenCalledWith({name: 'signIn'});
});

// the language pack is not loaded here: a text is its key
it.each([
  ['PASSWORD_RECOVERY_EXPIRED', 'PHONE_CODE_EXPIRED'],
  ['FLOOD_WAIT_300', 'Login.Code.TooManyAttempts'],
  ['CODE_INVALID', 'PHONE_CODE_INVALID'],
  ['INTERNAL_SERVER_ERROR', 'Error.AnError']
])('a refused code is told of with its reason (%s)', async(type, key) => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  mocks.invokeApi.mockRejectedValue({type});
  const container = await mount();
  mocks.onFill!('123456');
  await flush();

  expect(container.querySelector('[role="alert"]')?.textContent).toContain(key);
});

it('nothing is deleted when the second question is declined', async() => {
  mocks.simpleConfirmation.mockResolvedValueOnce(undefined).mockRejectedValueOnce(undefined);
  await clickTrouble();

  expect(mocks.simpleConfirmation).toHaveBeenCalledTimes(2);
  expect(mocks.deleteAccount).not.toHaveBeenCalled();
});

it.each([false, true])('checks the recovery code before changing or explicitly removing the password (skip: %s)', async(skip) => {
  mocks.invokeApi.mockResolvedValueOnce(true).mockResolvedValue(AUTHORIZATION);
  await mount();
  vi.useFakeTimers();
  mocks.onFill!('012345');
  await settlePopups();
  expect(mocks.invokeApi.mock.calls).toEqual([['auth.checkRecoveryPassword', {code: '012345'}]]);
  expect(mocks.toIm).not.toHaveBeenCalled();

  const [save, skipButton] = document.querySelectorAll<HTMLButtonElement>('.popup.active .popup-button');
  if(skip) {
    skipButton.click();
  } else {
    const [password, repeat, hint] = document.querySelectorAll<HTMLInputElement>('.popup.active input.input-field-input');
    password.value = 'new';
    save.click();
    await settlePopups();
    expect(mocks.invokeApi).toHaveBeenCalledTimes(1);
    repeat.value = 'new';
    hint.value = 'garden';
    mocks.invokeApi.mockResolvedValueOnce({new_algo: {salt1: new Uint8Array([5])}});
    save.click();
  }
  await settlePopups();
  expect(mocks.invokeApi).toHaveBeenLastCalledWith('auth.recoverPassword', {
    code: '012345',
    new_settings: skip ? undefined : {_: 'account.passwordInputSettings', new_algo: expect.anything(), new_password_hash: new Uint8Array([42]), hint: 'garden'}
  });
  expect(mocks.toIm).toHaveBeenCalledOnce();
});
