// @vitest-environment ./src/tests/domEnv.ts
import {afterEach, beforeAll, beforeEach, describe, expect, it, vi} from 'vitest';
import {render} from 'solid-js/web';
import {JSX} from 'solid-js';
import type {AccountPassword} from '@layer';
import {getMiddleware} from '@helpers/middleware';
import pause from '@helpers/schedulers/pause';
import deferredPromise from '@helpers/cancellablePromise';
import {registerHotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {toastNew} from '@components/toast';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';

const mocks = vi.hoisted(() => ({
  tab: undefined as any,
  openChecked: vi.fn()
}));

vi.mock('@components/solidJsTabs/superTabProvider', () => ({useSuperTab: () => [mocks.tab]}));
vi.mock('@components/solidJsTabs/promiseCollector', () => ({usePromiseCollector: () => ({collect: vi.fn()})}));
vi.mock('@components/section', () => ({
  default: (props: {children?: JSX.Element, contentProps?: {ref?: (el: HTMLElement) => void}}) => (
    <div class="section"><div ref={(el) => props.contentProps?.ref?.(el)}>{props.children}</div></div>
  )
}));
vi.mock('@components/buttonTsx', () => ({
  default: (props: {text?: string, onClick?: () => void, ref?: (el: HTMLElement) => void}) => (
    <button ref={props.ref} data-text={props.text} onClick={() => props.onClick?.()}>{props.text}</button>
  )
}));
vi.mock('@components/rowTsx', () => {
  const Row = (props: {children: JSX.Element, clickable?: () => void}) => (
    <div class="row" onClick={() => props.clickable?.()}>{props.children}</div>
  );
  Row.Icon = () => <span />;
  Row.Title = Row.Subtitle = Row.CheckboxFieldToggle = (props: {children: JSX.Element}) => <div>{props.children}</div>;
  return {default: Row};
});
vi.mock('@components/codeInputField', () => ({
  default: class CodeInputField {
    public container = document.createElement('div');
    public input = document.createElement('input');
    public cleanup() {}
  }
}));
vi.mock('@lib/solidjs/hotReloadGuard', () => ({
  useHotReloadGuard: () => ({lottieLoader: {loadAnimationAsAsset: vi.fn()}})
}));
vi.mock('@lib/langPack', () => ({i18n: (key: string) => document.createTextNode(key)}));
vi.mock('@components/toast', () => ({toastNew: vi.fn()}));
vi.mock('@lib/apiManagerProxy', () => ({default: {isPremiumFeaturesHidden: () => new Promise(() => {})}}));
vi.mock('@stores/contentSettings', () => ({default: () => ({})}));
vi.mock('@components/checkboxFieldTsx', () => ({default: () => <span />}));
vi.mock('@components/sidebarLeft/tabs/inactivityPeriodRow', () => ({default: () => <div />, ACCOUNT_TTL_OPTIONS: []}));
vi.mock('@components/popups/passkey', () => ({default: vi.fn()}));
vi.mock('@components/popups/peer', () => ({default: vi.fn()}));
vi.mock('@components/confirmationPopup', () => ({default: vi.fn()}));
vi.mock('@components/popups/ageVerification', () => ({showAgeVerificationPopup: vi.fn()}));
vi.mock('@components/sidebarLeft/tabs/changeLoginEmail', () => ({openChangeLoginEmailTab: vi.fn()}));

let TwoStepVerificationEmailConfirmation: typeof import('@components/sidebarLeft/tabs/2fa/emailConfirmation')['default'];
let PrivacyAndSecurity: typeof import('@components/sidebarLeft/tabs/privacyAndSecurity')['default'];
let makeSidebarSlider: typeof import('@/tests/helpers/sidebarSlider')['makeSidebarSlider'];
// * the screens' graph wants the browser APIs jsdom lacks on import
beforeAll(async() => {
  stubBrowserGlobals();
  TwoStepVerificationEmailConfirmation = (await import('@components/sidebarLeft/tabs/2fa/emailConfirmation')).default;
  PrivacyAndSecurity = (await import('@components/sidebarLeft/tabs/privacyAndSecurity')).default;
  ({makeSidebarSlider} = await import('@/tests/helpers/sidebarSlider'));
}, 60_000);

class SettingsTab {}
class PrivacyTab {}
class TwoStepTab {}
class EmailTab {}
class PasswordTab {}
class BlockedUsersTab {}

registerHotReloadGuard({
  tabs: {AppTwoStepVerificationEmailTab: EmailTab, AppTwoStepVerificationTab: {openChecked: mocks.openChecked}} as any
});

const UNCONFIRMED = {_: 'account.password', pFlags: {}, email_unconfirmed_pattern: 'a***@b.c'} as AccountPassword;
const CANCELLED = {_: 'account.password', pFlags: {}} as AccountPassword;

function makeSlider(history: object[]) {
  return makeSidebarSlider({historyTabIds: history, onCloseTab: () => {}});
}

const flush = () => pause(0);

beforeEach(() => {
  document.body.replaceChildren();
});

afterEach(() => {
  vi.clearAllMocks();
});

describe('"Change email" on the email confirmation step', () => {
  function mountConfirmation(history: object[], cancelPasswordEmail = vi.fn().mockResolvedValue(true)) {
    const slider = makeSlider(history);
    mocks.tab = {
      container: document.createElement('div'),
      payload: {state: UNCONFIRMED, email: 'a***@b.c', length: 6, isFirst: true},
      managers: {passwordManager: {cancelPasswordEmail}},
      slider,
      close: vi.fn(() => slider.removeTabFromHistory(mocks.tab))
    };
    history.push(mocks.tab);
    render(() => <TwoStepVerificationEmailConfirmation />, document.body);
  }

  const changeEmail = async() => {
    document.querySelector<HTMLElement>('[data-text="TwoStepAuth.EmailCodeChangeEmail"]')!.click();
    await flush();
  };

  it('opened from Privacy, cancels the email and goes back to Privacy, Settings kept', async() => {
    const settings = new SettingsTab(), privacy = new PrivacyTab();
    const history: object[] = [settings, privacy];
    mountConfirmation(history);

    await changeEmail();

    expect(mocks.tab.managers.passwordManager.cancelPasswordEmail).toHaveBeenCalled();
    expect(mocks.tab.close).toHaveBeenCalled();
    expect(history).toEqual([settings, privacy]);
  });

  it('goes back when the time of the email is up: nothing is left to cancel', async() => {
    const history: object[] = [new SettingsTab(), new PrivacyTab()];
    mountConfirmation(history, vi.fn().mockRejectedValue({type: 'EMAIL_HASH_EXPIRED'}));

    await changeEmail();

    expect(mocks.tab.close).toHaveBeenCalled();
    expect(toastNew).not.toHaveBeenCalled();
  });

  it('stays and says so when the email could not be cancelled', async() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const history: object[] = [new SettingsTab(), new PrivacyTab()];
    mountConfirmation(history, vi.fn().mockRejectedValue({type: 'INTERNAL_SERVER_ERROR'}));

    await changeEmail();

    expect(mocks.tab.close).not.toHaveBeenCalled();
    expect(toastNew).toHaveBeenCalledWith({langPackKey: 'Error.AnError'});
  });

  it('opened after the email was entered, goes back to that step', async() => {
    const history: object[] = [new SettingsTab(), new PrivacyTab(), new TwoStepTab(), new EmailTab(), new PasswordTab()];
    const kept = history.slice(0, 4);
    mountConfirmation(history);

    await changeEmail();

    expect(history).toEqual(kept);
  });
});

describe('the Two-Step Verification row of Privacy', () => {
  async function mountPrivacy(getState: () => Promise<AccountPassword>) {
    const history: object[] = [new SettingsTab()];
    const slider = makeSlider(history);
    const never = () => new Promise(() => {});
    const managers = new Proxy({}, {
      get: (_, name) => name === 'passwordManager' ? {getState} : new Proxy({}, {get: () => never})
    });
    mocks.tab = {
      container: document.createElement('div'),
      payload: {},
      managers,
      slider,
      middlewareHelper: getMiddleware(),
      listenerSetter: {add: () => () => {}}
    };
    history.push(mocks.tab);
    render(() => <PrivacyAndSecurity />, document.body);
    await flush();
    return slider;
  }

  const row = () => Array.from(document.querySelectorAll<HTMLElement>('.row')).find((el) => el.textContent.includes('TwoStepVerification'))!;
  const clickRow = async() => {
    row().click();
    await flush();
  };

  it('opens the flow by the password as it is now, its email cancelled since Privacy opened', async() => {
    const getState = vi.fn().mockResolvedValueOnce(UNCONFIRMED).mockResolvedValue(CANCELLED);
    const slider = await mountPrivacy(getState);

    await clickRow();

    expect(mocks.openChecked).toHaveBeenCalledWith(slider, CANCELLED);
  });

  it('opens nothing once the account session has ended', async() => {
    const getState = vi.fn().mockResolvedValueOnce(UNCONFIRMED).mockRejectedValue({type: 'MIDDLEWARE'});
    await mountPrivacy(getState);

    await clickRow();

    expect(mocks.openChecked).not.toHaveBeenCalled();
  });

  it('opens by the state it has when the server cannot be asked', async() => {
    const getState = vi.fn().mockResolvedValueOnce(UNCONFIRMED).mockRejectedValue({type: 'NETWORK_BAD_REQUEST'});
    const slider = await mountPrivacy(getState);

    await clickRow();

    expect(mocks.openChecked).toHaveBeenCalledWith(slider, UNCONFIRMED);
  });

  it('opens the flow once for a second press while the state is being read', async() => {
    const answer = deferredPromise<AccountPassword>();
    const getState = vi.fn().mockResolvedValueOnce(UNCONFIRMED).mockReturnValueOnce(answer);
    await mountPrivacy(getState);

    row().click();
    await clickRow();
    answer.resolve(CANCELLED);
    await flush();

    expect(getState).toHaveBeenCalledTimes(2);
    expect(mocks.openChecked).toHaveBeenCalledTimes(1);

    getState.mockResolvedValue(CANCELLED);
    await clickRow();
    expect(mocks.openChecked).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['Privacy is left', (history: unknown[]) => history.pop()],
    ['another screen of Privacy is opened', (history: unknown[]) => history.push(new BlockedUsersTab())]
  ])('opens nothing when %s while the state is being read', async(_, navigate) => {
    const answer = deferredPromise<AccountPassword>();
    const getState = vi.fn().mockResolvedValueOnce(UNCONFIRMED).mockReturnValueOnce(answer);
    const slider = await mountPrivacy(getState);

    await clickRow();
    navigate(slider.getHistory());
    answer.resolve(CANCELLED);
    await flush();

    expect(mocks.openChecked).not.toHaveBeenCalled();
  });
});
