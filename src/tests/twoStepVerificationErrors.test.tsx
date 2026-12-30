// @vitest-environment ./src/tests/domEnv.ts
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {render} from 'solid-js/web';
import {JSX} from 'solid-js';
import {PasswordManager} from '@appManagers/passwordManager';
import {registerHotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';

const mocks = vi.hoisted(() => ({
  tab: undefined as any,
  popupButtons: [] as any[],
  codeOptions: undefined as any,
  toast: vi.fn(),
  setError: vi.fn(),
  toastNew: vi.fn(),
  preloaderRemove: vi.fn(),
  updateSettings: vi.fn()
}));

vi.mock('@components/solidJsTabs/superTabProvider', () => ({useSuperTab: () => [mocks.tab]}));
vi.mock('@components/section', () => ({default: (props: {children?: JSX.Element}): any => <div>{props.children}</div>}));
vi.mock('@components/buttonTsx', () => ({
  default: (props: {text?: string, onClick?: () => void, ref?: (el: HTMLElement) => void}): any => (
    <button ref={props.ref} data-text={props.text} onClick={() => props.onClick?.()}>{props.text}</button>
  )
}));
vi.mock('@components/inputField', () => ({default: class InputField {}, InputState: {Neutral: 0}}));
vi.mock('@components/inputFieldTsx', () => ({
  InputFieldTsx: (props: any): any => {
    const input = document.createElement('input');
    input.value = 'me@example.com';
    props.instanceRef?.({input, value: input.value, setError: mocks.setError});
    return input;
  }
}));
vi.mock('@components/passwordInputField', () => ({default: class {
  public container = document.createElement('div');
  public input = document.createElement('input');
  public value = 'another';
  public setError = mocks.setError;
}}));
vi.mock('@components/monkeys/tracking', () => ({default: class {
  public container = document.createElement('div');
  public load() {}
}}));
vi.mock('@components/solidJsTabs/promiseCollector', () => ({usePromiseCollector: () => ({collect: () => {}})}));
vi.mock('@components/putPreloader', () => ({putPreloader: (): any => ({remove: mocks.preloaderRemove})}));
vi.mock('@components/popups/peer', () => ({
  default: (_name: string, options: {buttons: any[]}) => {
    mocks.popupButtons = options.buttons;
  }
}));
vi.mock('@components/codeInputField', () => ({default: class {
  public container = document.createElement('div');
  public input = document.createElement('input');
  constructor(options: any) {
    mocks.codeOptions = options;
  }
}}));
vi.mock('@components/sidebarLeft/tabs/2fa/forgotPasswordLink', () => ({ForgotPasswordLink: class {
  public container = document.createElement('div');
}}));
vi.mock('@components/toast', () => ({toast: mocks.toast, toastNew: mocks.toastNew}));
vi.mock('@components/wrappers/stickerEmoji', () => ({default: () => {}}));
vi.mock('@lib/solidjs/hotReloadGuard', () => ({
  useHotReloadGuard: () => ({lottieLoader: {loadAnimationAsAsset: () => {}}})
}));

import TwoStepVerification from '@components/sidebarLeft/tabs/2fa/index';
import TwoStepVerificationEmail from '@components/sidebarLeft/tabs/2fa/email';
import TwoStepVerificationHint from '@components/sidebarLeft/tabs/2fa/hint';
import TwoStepVerificationEmailConfirmation from '@components/sidebarLeft/tabs/2fa/emailConfirmation';
import TwoStepVerificationReEnterPassword from '@components/sidebarLeft/tabs/2fa/reEnterPassword';

const tabs = {AppTwoStepVerificationEmailTab: class {}, AppTwoStepVerificationSetTab: class {}};
registerHotReloadGuard({tabs} as any);

let dispose: () => void;
const flush = async() => {
  for(let i = 0; i < 5; ++i) await Promise.resolve();
};

function mount(Component: (props: {}) => JSX.Element, payload: any) {
  mocks.tab = {
    container: document.createElement('div'),
    payload,
    managers: {passwordManager: {updateSettings: mocks.updateSettings}},
    slider: {createTab: () => ({open: () => {}}), sliceTabsUntilTab: () => {}, isTabExists: () => false, getHistory: () => [mocks.tab]},
    close: () => {}
  };

  const container = document.createElement('div');
  document.body.append(container);
  dispose = render(() => <Component />, container);
  return container;
}

beforeEach(() => {
  mocks.popupButtons = [];
  mocks.updateSettings.mockRejectedValue({type: 'PASSWORD_HASH_INVALID'});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  dispose?.();
  document.body.replaceChildren();
  vi.clearAllMocks();
});

describe('two-step verification errors', () => {
  it('stays silent when the account was switched away from meanwhile', async() => {
    mocks.updateSettings.mockRejectedValue({type: 'MIDDLEWARE'});
    const container = mount(TwoStepVerificationEmail, {state: {pFlags: {}}, plainPassword: 'x', newPassword: 'y', hint: ''});
    container.querySelector<HTMLButtonElement>('[data-text="Continue"]')!.click();
    await flush();

    expect(mocks.toastNew).not.toHaveBeenCalled();
  });

  it('tells when turning the password off is refused', async() => {
    const container = mount(TwoStepVerification, {state: {pFlags: {has_password: true}}, plainPassword: 'x'});
    container.querySelector<HTMLButtonElement>('[data-text="TwoStepAuth.RemovePassword"]')!.click();
    mocks.popupButtons[0].callback();
    await flush();

    expect(mocks.toastNew).toHaveBeenCalledWith({langPackKey: 'Error.AnError'});
  });

  it('tells when the email is refused', async() => {
    const container = mount(TwoStepVerificationEmail, {state: {pFlags: {}}, plainPassword: 'x', newPassword: 'y', hint: ''});
    container.querySelector<HTMLButtonElement>('[data-text="Continue"]')!.click();
    await flush();

    expect(mocks.toastNew).toHaveBeenCalledWith({langPackKey: 'Error.AnError'});
  });

  it('says that the password typed again is another one', () => {
    const container = mount(TwoStepVerificationReEnterPassword, {state: {pFlags: {}}, newPassword: 'x'});
    container.querySelector<HTMLButtonElement>('[data-text="Continue"]')!.click();

    expect(mocks.setError).toHaveBeenCalledExactlyOnceWith('PasswordRecovery.Mismatch');
  });

  it('sends the email once when Enter is pressed again while it is being sent', async() => {
    mocks.updateSettings.mockReturnValue(new Promise(() => {}));
    const container = mount(TwoStepVerificationEmail, {state: {pFlags: {}}, plainPassword: 'x', newPassword: 'y', hint: ''});
    const pressEnter = () => container.querySelector('input')!.dispatchEvent(new KeyboardEvent('keypress', {key: 'Enter'}));
    pressEnter();
    pressEnter();

    expect(mocks.updateSettings).toHaveBeenCalledTimes(1);
  });

  it('tells when skipping the email is refused and takes the spinner off the button', async() => {
    const container = mount(TwoStepVerificationEmail, {state: {pFlags: {}}, plainPassword: 'x', newPassword: 'y', hint: '', justSetPasssword: true});
    container.querySelector<HTMLButtonElement>('[data-text="YourEmailSkip"]')!.click();
    mocks.popupButtons[1].callback();
    await flush();

    expect(mocks.preloaderRemove).toHaveBeenCalledTimes(1);
    expect(mocks.toastNew).toHaveBeenCalledWith({langPackKey: 'Error.AnError'});
  });

  it('says that a recovery code has expired, and how long to wait after too many tries', async() => {
    const confirm = vi.fn();
    const mountCode = () => {
      const container = mount(TwoStepVerificationEmailConfirmation, {state: {pFlags: {}}, email: 'a@b.c', length: 6, forPasswordReset: true});
      mocks.tab.managers.passwordManager = Object.assign(new PasswordManager(), {
        apiManager: {invokeApi: confirm}
      });
      return container;
    };

    confirm.mockRejectedValue({type: 'PASSWORD_RECOVERY_EXPIRED'});
    const container = mountCode();
    mocks.codeOptions.onFill('123456');
    await flush();
    expect(container.querySelector('.error-label')!.classList.contains('hidden')).toBe(false);
    expect(mocks.toastNew).not.toHaveBeenCalled();

    confirm.mockRejectedValue({type: 'FLOOD_WAIT_60'});
    mocks.codeOptions.onFill('123456');
    await flush();
    expect(mocks.toast).toHaveBeenCalledTimes(1);
    expect(mocks.toast.mock.calls[0][0].textContent).toContain('Login.Code.TooManyAttempts');
  });

  it.each([
    ['EMAIL_INVALID', 'EmailSetup.InvalidEmail'],
    ['EMAIL_NOT_ALLOWED', 'EmailSetup.BadEmail']
  ])('says what is wrong with the email (%s)', async(type, langPackKey) => {
    mocks.updateSettings.mockRejectedValue({type});
    const container = mount(TwoStepVerificationEmail, {state: {pFlags: {}}, plainPassword: 'x', newPassword: 'y', hint: ''});
    container.querySelector<HTMLButtonElement>('[data-text="Continue"]')!.click();
    await flush();

    expect(mocks.toastNew).toHaveBeenCalledExactlyOnceWith({langPackKey});
    expect(mocks.setError).toHaveBeenCalledOnce();
  });
});

describe('the code from the recovery email', () => {
  const click = async(text: string, passwordManager: object) => {
    const container = mount(TwoStepVerificationEmailConfirmation, {state: {pFlags: {}}, email: 'a@b.c', length: 6});
    Object.assign(mocks.tab.managers.passwordManager, passwordManager);
    container.querySelector<HTMLButtonElement>(`[data-text="${text}"]`)!.click();
    await flush();
  };

  it('is said to have been sent again', async() => {
    await click('ResendCode', {resendPasswordEmail: async() => true});

    expect(mocks.toastNew).toHaveBeenCalledExactlyOnceWith({langPackKey: 'TwoStepAuth.CodeResent'});
  });

  it.each([
    ['sent again', 'ResendCode', 'resendPasswordEmail'],
    ['cancelled', 'TwoStepAuth.EmailCodeChangeEmail', 'cancelPasswordEmail']
  ])('is not said to have been %s when that is refused', async(_, text, method) => {
    await click(text, {[method]: () => Promise.reject({type: 'INTERNAL'})});

    expect(mocks.toastNew).toHaveBeenCalledExactlyOnceWith({langPackKey: 'Error.AnError'});
  });
});

describe('an answer that comes once its screen was left', () => {
  const leave = () => {
    mocks.toastNew.mockClear();
    const createTab = mocks.tab.slider.createTab = vi.fn(() => ({open: () => {}}));
    mocks.tab.slider.getHistory = (): any[] => [];
    return createTab;
  };

  it('opens nothing over what is there now: the email confirmed', async() => {
    mount(TwoStepVerificationEmailConfirmation, {state: {pFlags: {}}, email: 'a@b.c', length: 6});
    const confirmPasswordEmail = mocks.tab.managers.passwordManager.confirmPasswordEmail = vi.fn(async() => true);
    const createTab = leave();
    mocks.codeOptions.onFill('123456');
    await flush();

    expect(confirmPasswordEmail).toHaveBeenCalledOnce();
    expect(createTab).not.toHaveBeenCalled();
    expect(mocks.toastNew).toHaveBeenCalledExactlyOnceWith({langPackKey: 'TwoStepVerificationEmailSet'});
  });

  it.each([
    ['the email skipped', 'YourEmailSkip', () => Promise.resolve(true), [[{langPackKey: 'TwoStepVerificationPasswordSet'}]]],
    ['the email to be confirmed', 'Continue', () => Promise.reject({type: 'EMAIL_UNCONFIRMED_6'}), []]
  ])('opens nothing over what is there now: %s', async(_, button, answer, toasts) => {
    mocks.updateSettings.mockImplementation(answer);
    const container = mount(TwoStepVerificationEmail, {
      state: {pFlags: {}}, plainPassword: 'x', newPassword: 'y', hint: '', justSetPasssword: true
    });
    const createTab = leave();
    container.querySelector<HTMLButtonElement>(`[data-text="${button}"]`)!.click();
    mocks.popupButtons[1]?.callback();
    await flush();

    expect(mocks.updateSettings).toHaveBeenCalledOnce();
    expect(createTab).not.toHaveBeenCalled();
    expect(mocks.toastNew.mock.calls).toEqual(toasts);
  });

  it('opens nothing over what is there now: the password changed', async() => {
    mocks.updateSettings.mockResolvedValue(true);
    const container = mount(TwoStepVerificationHint, {
      state: {pFlags: {has_password: true, has_recovery: true}}, plainPassword: 'x', newPassword: 'y'
    });
    const createTab = leave();
    container.querySelector<HTMLButtonElement>('[data-text="YourEmailSkip"]')!.click();
    await flush();

    expect(mocks.updateSettings).toHaveBeenCalledOnce();
    expect(createTab).not.toHaveBeenCalled();
    expect(mocks.toastNew).toHaveBeenCalledExactlyOnceWith({langPackKey: 'TwoStepVerificationPasswordSet'});
  });
});

describe('the hint of a new password', () => {
  const mountHint = (pFlags: object) => {
    const container = mount(TwoStepVerificationHint, {state: {pFlags}, plainPassword: 'x', newPassword: 'y'});
    const open = vi.fn();
    const createTab = mocks.tab.slider.createTab = vi.fn(() => ({open}));
    return {container, createTab, open};
  };
  const skip = async(container: HTMLElement) => {
    container.querySelector<HTMLButtonElement>('[data-text="YourEmailSkip"]')!.click();
    await flush();
  };

  it('is the last step for an account with a recovery email, which is left alone', async() => {
    mocks.updateSettings.mockResolvedValue(true);
    const {container, createTab, open} = mountHint({has_password: true, has_recovery: true});
    await skip(container);

    expect(mocks.updateSettings).toHaveBeenCalledTimes(1);
    expect(mocks.updateSettings.mock.calls[0][0]).toMatchObject({currentPassword: 'x', newPassword: 'y'});
    expect(mocks.updateSettings.mock.calls[0][0].email).toBeUndefined();
    expect(createTab).toHaveBeenCalledExactlyOnceWith(tabs.AppTwoStepVerificationSetTab);
    expect(open).toHaveBeenCalledWith({messageFor: 'password'});
  });

  it('keeps the password when skipping the hint, but returns to the code if it expired', async() => {
    const container = mount(TwoStepVerificationHint, {
      state: {pFlags: {has_password: true, has_recovery: true}}, recoveryCode: '012345', newPassword: 'new'
    });
    const recover = mocks.tab.managers.passwordManager.recoverPassword = vi.fn().mockRejectedValue({type: 'PASSWORD_RECOVERY_EXPIRED'});
    const code = {};
    mocks.tab.slider.getTab = () => code;
    const back = mocks.tab.slider.closeTabsUntilTab = vi.fn();
    await skip(container);

    expect(recover).toHaveBeenCalledExactlyOnceWith('012345', {newPassword: 'new', hint: ''});
    expect(mocks.updateSettings).not.toHaveBeenCalled();
    expect(mocks.toastNew).toHaveBeenCalledWith({langPackKey: 'TwoStepAuth.RecoveryCodeExpired'});
    expect(back).toHaveBeenCalledWith(code);
  });

  it('sets the new password once however many times Enter is pressed', async() => {
    mocks.updateSettings.mockReturnValue(new Promise(() => {}));
    const {container} = mountHint({has_password: true, has_recovery: true});
    const enter = () => container.querySelector('input')!.dispatchEvent(new KeyboardEvent('keypress', {key: 'Enter'}));
    enter();
    enter();
    await flush();

    expect(mocks.updateSettings).toHaveBeenCalledTimes(1);
    expect(mocks.updateSettings.mock.calls[0][0].hint).toBe('me@example.com');
  });

  it('tells when the new password is refused, and may be tried again', async() => {
    const {container, createTab} = mountHint({has_password: true, has_recovery: true});
    await skip(container);

    expect(createTab).not.toHaveBeenCalled();
    expect(mocks.toastNew).toHaveBeenCalledExactlyOnceWith({langPackKey: 'Error.AnError'});

    await skip(container);
    expect(mocks.updateSettings).toHaveBeenCalledTimes(2);
  });

  it('is followed by the email for an account without one', async() => {
    const {container, createTab} = mountHint({});
    await skip(container);

    expect(mocks.updateSettings).not.toHaveBeenCalled();
    expect(createTab).toHaveBeenCalledExactlyOnceWith(tabs.AppTwoStepVerificationEmailTab);
  });
});

describe('the recovery email of the account', () => {
  const skip = (container: HTMLElement) => container.querySelector<HTMLButtonElement>('[data-text="YourEmailSkip"]');

  it('has nothing to skip on the screen that only changes it', () => {
    const container = mount(TwoStepVerificationEmail, {
      state: {pFlags: {has_recovery: true}}, plainPassword: 'x', newPassword: 'x', hint: '', isFirst: true
    });
    expect(skip(container)).toBeNull();
  });
});

describe('toastError', () => {
  it('stays silent for an error that comes while the account session of the managers is leaving', async() => {
    const {setAccountSwitchingTo, getAccountSession} = await import('@lib/accounts/getCurrentAccount');
    const {default: toastError} = await import('@components/toastError');
    const managers = {};

    toastError({type: 'PASSWORD_HASH_INVALID'} as ApiError, 'test', managers);
    expect(mocks.toastNew).toHaveBeenCalledTimes(1);

    setAccountSwitchingTo((getAccountSession().accountNumber % 4 + 1) as any);
    toastError({type: 'PASSWORD_HASH_INVALID'} as ApiError, 'test', managers);
    expect(mocks.toastNew).toHaveBeenCalledTimes(1);
  });
});
