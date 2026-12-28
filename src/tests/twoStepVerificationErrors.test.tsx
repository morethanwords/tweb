// @vitest-environment ./src/tests/domEnv.ts
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {render} from 'solid-js/web';
import {JSX} from 'solid-js';
import {registerHotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';

const mocks = vi.hoisted(() => ({
  tab: undefined as any,
  popupButtons: [] as any[],
  codeOptions: undefined as any,
  toast: vi.fn(),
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
vi.mock('@components/inputField', () => ({default: class InputField {}}));
vi.mock('@components/inputFieldTsx', () => ({
  InputFieldTsx: (props: any): any => {
    const input = document.createElement('input');
    input.value = 'me@example.com';
    props.instanceRef?.({input, value: input.value});
    return input;
  }
}));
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
import TwoStepVerificationEmailConfirmation from '@components/sidebarLeft/tabs/2fa/emailConfirmation';

registerHotReloadGuard({tabs: {}} as any);

let dispose: () => void;
const flush = async() => {
  for(let i = 0; i < 5; ++i) await Promise.resolve();
};

function mount(Component: (props: {}) => JSX.Element, payload: any) {
  mocks.tab = {
    container: document.createElement('div'),
    payload,
    managers: {passwordManager: {updateSettings: mocks.updateSettings}},
    slider: {createTab: () => ({open: () => {}}), sliceTabsUntilTab: () => {}},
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
      mocks.tab.managers.passwordManager.confirmPasswordResetEmail = confirm;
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
});

describe('the recovery email of the account', () => {
  const skip = (container: HTMLElement) => container.querySelector<HTMLButtonElement>('[data-text="YourEmailSkip"]');

  it('stays when a new password is set and the email step is skipped, with no warning of having none', async() => {
    mocks.updateSettings.mockResolvedValue(true);
    const container = mount(TwoStepVerificationEmail, {
      state: {pFlags: {has_recovery: true}}, plainPassword: 'x', newPassword: 'y', hint: 'h', justSetPasssword: true
    });
    skip(container)!.click();
    await flush();

    expect(mocks.popupButtons).toHaveLength(0);
    expect(mocks.updateSettings).toHaveBeenCalledTimes(1);
    expect(mocks.updateSettings.mock.calls[0][0]).toMatchObject({currentPassword: 'x', newPassword: 'y', hint: 'h'});
    expect(mocks.updateSettings.mock.calls[0][0].email).toBeUndefined();
  });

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
