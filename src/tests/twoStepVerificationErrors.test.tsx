/*
 * Two-Step Verification: a password turned off, an email saved or skipped that the server refuses says so with the
 * generic error toast, and the skip's spinner is taken off again — the screen no longer looks as if nothing happened.
 */
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {render} from 'solid-js/web';
import {JSX} from 'solid-js';
import {registerHotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';

const mocks = vi.hoisted(() => ({
  tab: undefined as any,
  popupButtons: [] as any[],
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
vi.mock('@components/toast', () => ({toastNew: mocks.toastNew}));
vi.mock('@components/wrappers/stickerEmoji', () => ({default: () => {}}));
vi.mock('@lib/solidjs/hotReloadGuard', () => ({
  useHotReloadGuard: () => ({lottieLoader: {loadAnimationAsAsset: () => {}}})
}));

import TwoStepVerification from '@components/sidebarLeft/tabs/2fa/index';
import TwoStepVerificationEmail from '@components/sidebarLeft/tabs/2fa/email';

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
    container.querySelector<HTMLButtonElement>('[data-text="Continue"]').click();
    await flush();

    expect(mocks.toastNew).not.toHaveBeenCalled();
  });

  it('tells when turning the password off is refused', async() => {
    const container = mount(TwoStepVerification, {state: {pFlags: {has_password: true}}, plainPassword: 'x'});
    container.querySelector<HTMLButtonElement>('[data-text="TwoStepAuth.RemovePassword"]').click();
    mocks.popupButtons[0].callback();
    await flush();

    expect(mocks.toastNew).toHaveBeenCalledWith({langPackKey: 'Error.AnError'});
  });

  it('tells when the email is refused', async() => {
    const container = mount(TwoStepVerificationEmail, {state: {pFlags: {}}, plainPassword: 'x', newPassword: 'y', hint: ''});
    container.querySelector<HTMLButtonElement>('[data-text="Continue"]').click();
    await flush();

    expect(mocks.toastNew).toHaveBeenCalledWith({langPackKey: 'Error.AnError'});
  });

  it('tells when skipping the email is refused and takes the spinner off the button', async() => {
    const container = mount(TwoStepVerificationEmail, {state: {pFlags: {}}, plainPassword: 'x', newPassword: 'y', hint: ''});
    container.querySelector<HTMLButtonElement>('[data-text="YourEmailSkip"]').click();
    mocks.popupButtons[1].callback();
    await flush();

    expect(mocks.preloaderRemove).toHaveBeenCalledTimes(1);
    expect(mocks.toastNew).toHaveBeenCalledWith({langPackKey: 'Error.AnError'});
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
