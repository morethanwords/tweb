import {Component, createEffect, createResource, on, onCleanup, onMount, Show} from 'solid-js';
import {createMutable} from 'solid-js/store';
import {animateValue} from '@helpers/animateValue';
import {getAppWindow} from '@helpers/appWindow';
import focusInput from '@helpers/dom/focusInput';
import createFocusTrap from '@helpers/dom/focusTrap';
import {keepMe} from '@helpers/keepMe';
import Modes from '@config/modes';
import pause from '@helpers/schedulers/pause';
import throttle from '@helpers/schedulers/throttle';
import {joinDeepPath} from '@helpers/object/setDeepProperty';
import AccountController from '@lib/accounts/accountController';
import commonStateStorage from '@lib/commonStateStorage';
import I18n, {i18n} from '@lib/langPack';
import {usePasscodeActions} from '@lib/passcode/actions';
import {MAX_PASSCODE_LENGTH} from '@lib/passcode/constants';
import {useLockScreenHotReloadGuard} from '@lib/solidjs/hotReloadGuard';
import ChatBackgroundGradientRenderer from '@components/chat/gradientRenderer';
import type PasswordInputField from '@components/passwordInputField';
import type {StateSettings} from '@config/state';
import ripple from '@components/ripple';
import Space from '@components/space';
import Background from '@components/passcodeLock/background';
import styles from '@components/passcodeLock/passcodeLockScreen.module.scss';
import PasswordMonkeyTsx from '@components/passcodeLock/passwordMonkeyTsx';
import SimplePopup from '@components/passcodeLock/simplePopup';

keepMe(ripple);


type StateStore = {
  isMonkeyHidden: boolean;
  isError: boolean;
  tooManyAttempts: boolean;
  passcode: string;
  isLogoutPopupOpen: boolean;
  holdsWalletKeys?: boolean;
  gradientRenderer?: ChatBackgroundGradientRenderer;
};


const MAX_ATTEMPTS = 5;
const MAX_ATTEMPTS_TIMEOUT_SEC = 60;
const CAN_ATTEMPT_AGAIN_KEY = joinDeepPath('passcode', 'canAttemptAgainOn');
const saveCanAttemptAgainOn = (settings: StateSettings, time: number | null) => {
  settings.passcode.canAttemptAgainOn = time;
  return commonStateStorage.setSettings(settings, {keys: [CAN_ATTEMPT_AGAIN_KEY]});
};


const PasscodeLockScreen: Component<{
  onUnlock: () => void;
  fromLockIcon?: HTMLElement;
  onAnimationEnd?: () => void;
}> = (props) => {
  let container!: HTMLDivElement;
  let passwordInputField!: PasswordInputField;
  let passwordMonkeyContainer!: HTMLDivElement;

  let attempts = 0;

  const {isMyPasscode, unlockWithPasscode} = usePasscodeActions();
  const {InputFieldTsx, PasswordInputField, apiManagerProxy} = useLockScreenHotReloadGuard();

  const store = createMutable<StateStore>({
    isMonkeyHidden: !!props.fromLockIcon,
    isError: false,
    tooManyAttempts: false,
    passcode: '',
    isLogoutPopupOpen: false
  });

  const [totalAccounts] = createResource(() => AccountController.getUnencryptedTotalAccounts());

  onMount(() => {
    attempts = 0;
    const doc = container.ownerDocument;
    const trap = createFocusTrap(container);
    // * what else has the focus goes with the app closed behind the screen: nothing to give it back to, nor to keep
    trap.activate(props.fromLockIcon ? undefined : doc.body);
    onCleanup(() => trap.deactivate());

    const lockIcon = props.fromLockIcon;
    if(lockIcon) (async() => {
      const lockIconRect = lockIcon.getBoundingClientRect();
      const rect = passwordMonkeyContainer.getBoundingClientRect();

      lockIcon.style.setProperty('--x', (rect.left + (rect.width / 2)) + 'px');
      lockIcon.style.setProperty('--y', (rect.top + (rect.height / 2)) + 'px');
      lockIcon.style.setProperty('--scale', (rect.width / lockIconRect.width) + '');
      lockIcon.classList.add('passcode-lock-screen__animated-lock-icon--shift-body')

      await pause(500);

      lockIcon.classList.add('passcode-lock-screen__animated-lock-icon--disappear')
      store.isMonkeyHidden = false;

      await pause(400);
      lockIcon.remove();
      props.onAnimationEnd?.();
    })();

    const listenerDoc = Modes.a11y ? doc : getAppWindow().document;
    const listener = (e: KeyboardEvent) => {
      if(!Modes.a11y) {
        const activeDoc = getAppWindow().document;
        if(activeDoc.activeElement && activeDoc.activeElement.tagName === 'INPUT') return;
      } else if(e.defaultPrevented || store.isLogoutPopupOpen ||
        e.target !== doc.body && e.target !== container) return;
      focusInput(passwordInputField.input, e);
    };
    listenerDoc.addEventListener('keydown', listener);
    onCleanup(() => {
      listenerDoc.removeEventListener('keydown', listener);
    });
  });

  let cancelAnimation: () => void;

  function rotateBackgroundGradient() {
    cancelAnimation?.();

    if(store.gradientRenderer) {
      let progress = 0;
      cancelAnimation = animateValue(0, 1, 200, (p) => progress = p);
      store.gradientRenderer.toNextPosition(() => progress);
    }
  }

  const rotateBackgroundGradientThrottled = throttle(rotateBackgroundGradient, 100, true);

  createEffect(on(() => store.passcode, () => {
    rotateBackgroundGradientThrottled();

    store.isError = false;
    store.tooManyAttempts = false;
  }));

  onCleanup(() => {
    store.passcode = '';
    (passwordInputField.input as HTMLInputElement).value = '';
  });

  const canSubmit = () => !!store.passcode && store.passcode.length <= MAX_PASSCODE_LENGTH;

  const canAttempt = async() => {
    const settings = structuredClone(await commonStateStorage.get('settings', false));
    const canAttemptAgainOn = settings?.passcode?.canAttemptAgainOn;
    if(!canAttemptAgainOn) return true;

    if(canAttemptAgainOn > Date.now()) return false;

    store.tooManyAttempts = false;
    attempts = 0;
    saveCanAttemptAgainOn(settings, null);
    return true;
  };

  let isSubmiting = false;
  const onSubmit = async(e?: Event) => {
    e?.preventDefault();
    // Enter in an empty field is no attempt: they are counted, and too many lock the person out
    if(isSubmiting || !store.passcode) return;

    isSubmiting = true;

    try {
      // * checked once the lock is over: till then another tab may be through with changing it
      await apiManagerProxy.whenLockTaken();
      const isAllowed = await canAttempt();
      // * the field stays editable while the passcode is checked: a key made of anything but the checked one opens
      // * the storage as an empty one
      const {passcode} = store;
      if(!isAllowed) {
        store.tooManyAttempts = true;
      } else if(canSubmit() && await isMyPasscode(passcode)) {
        await unlockWithPasscode(passcode);
        props.onUnlock();
      } else {
        attempts ++;
        store.isError = true;
        if(attempts > MAX_ATTEMPTS) {
          store.tooManyAttempts = true;
          const settings = structuredClone(await commonStateStorage.get('settings', false));
          if(settings) {
            await saveCanAttemptAgainOn(settings, Date.now() + MAX_ATTEMPTS_TIMEOUT_SEC * 1000);
          }
        }
      }
    } catch{
      store.isError = true;
    } finally {
      isSubmiting = false;
    }
  };

  const input = (
    <InputFieldTsx
      InputFieldClass={PasswordInputField}
      instanceRef={(value) => void (passwordInputField = value)}
      class={styles.Input}
      value={store.passcode}
      onRawInput={(value) => void (store.passcode = value)}
      label="PasscodeLock.EnterYourPasscode"
      errorLabel={
        store.tooManyAttempts ?
          'PasscodeLock.TooManyAttempts' :
          store.isError ?
            'PasscodeLock.WrongPasscode' :
            undefined
      }
      maxLength={MAX_PASSCODE_LENGTH}
    />
  );


  return (
    <div ref={container} class={styles.Container}>
      <Background gradientRendererRef={(value) => void(store.gradientRenderer = value)} />
      <div class={styles.Card}>
        <PasswordMonkeyTsx
          hidden={store.isMonkeyHidden}
          ref={passwordMonkeyContainer}
          passwordInputField={passwordInputField}
        />
        <Space amount="1.125rem" />
        <form action="" onSubmit={onSubmit}>
          {input}
          <Space amount="1rem" />
          <button
            type={Modes.a11y ? 'submit' : 'button'}
            onMouseDown={Modes.a11y ? undefined : () => {
              onSubmit();
            }}
            class={`btn-primary btn-color-primary btn-large ${styles.SubmitButton}`}
            disabled={!store.passcode}
          >
            {i18n('PasscodeLock.Proceed')}
          </button>
          {!Modes.a11y && <button hidden aria-hidden="true" style={{visibility: 'hidden', height: '0', width: '0'}} type='submit' />}
        </form>
        <Space amount="1.625rem" />
        <div class={styles.Description}>
          {
            i18n(
              (totalAccounts() ?? 0) > 1 ?
                'PasscodeLock.ForgotPasscode.MultipleAccounts' :
                'PasscodeLock.ForgotPasscode.OneAccount',
              [
                <button
                  class={styles.LogoutButton}
                  data-text-link
                  aria-label={I18n.format('LogOut', true)}
                  onClick={() => {
                    // * a vault that cannot be read may hold keys all the same
                    import('@lib/wallet/vault')
                    .then(({default: WalletVault}) => WalletVault.holdsKeys())
                    .catch(() => true)
                    .then((value) => {
                      // * no question before it is known what logging out would destroy
                      store.holdsWalletKeys = value;
                      store.isLogoutPopupOpen = true;
                    });
                  }}
                /> as HTMLButtonElement
              ]
            )
          }
        </div>
      </div>

      <SimplePopup
        visible={store.isLogoutPopupOpen}
        title={i18n('LogOut')}
        description={<>
          {i18n('PasscodeLock.LogoutPopup.Description')}
          <Show when={store.holdsWalletKeys}>
            <br /><br />{i18n('Wallet.Logout.Unknown')}
          </Show>
        </>}
        confirmButtonContent={i18n('LogOut')}
        onConfirm={async() => {
          // * the worker being left would be cut off in the middle, and what it tells is not heard
          await apiManagerProxy.whenLockTaken();
          apiManagerProxy.invokeVoid('forceLogout', undefined);
        }}
        onClose={() => void(store.isLogoutPopupOpen = false)}
      />
    </div>
  );
};

export default PasscodeLockScreen;
