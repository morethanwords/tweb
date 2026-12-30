import {createSignal} from 'solid-js';
import InputField, {InputState} from '@components/inputField';
import PasswordInputField from '@components/passwordInputField';
import PopupElement, {createPopup} from '@components/popups/indexTsx';
import {toast} from '@components/toast';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import type {ReadingManagers} from '@lib/managers';
import type {LangPackKey} from '@lib/langPack';
import loginError from '@/pages/loginError';

export default function showPasswordRecovery(source: ReadingManagers, code: string, done: () => void, onCodeError?: (key: LangPackKey) => void) {
  const managers = bindManagersToSession(source);
  createPopup(() => {
    const [busy, setBusy] = createSignal(false);
    const password = new PasswordInputField({label: 'PleaseEnterFirstPassword'});
    const repeat = new PasswordInputField({label: 'PleaseReEnterPassword'});
    const hint = new InputField({label: 'TwoStepAuth.SetupHintPlaceholder', plainText: true});
    for(const field of [password, repeat, hint]) {
      field.input.addEventListener('input', () => {
        if(field.input.classList.contains('error')) field.setState(InputState.Neutral);
      });
    }

    const submit = async(skip: boolean) => {
      if(!skip) {
        const invalid = !password.value ? password :
          password.value !== repeat.value ? repeat :
          hint.value === password.value ? hint : undefined;
        if(invalid) {
          const key = invalid === hint ? 'PasswordAsHintError' :
            invalid === repeat && repeat.value ? 'PasswordRecovery.Mismatch' : undefined;
          invalid.setError(key);
          invalid.input.focus();
          return false;
        }
      }

      setBusy(true);
      try {
        await managers.passwordManager.recoverPassword(code, skip ? null : {newPassword: password.value, hint: hint.value});
      } catch(err) {
        const error = err as ApiError;
        if(error.type === 'PASSWORD_RECOVERY_EXPIRED' || error.type === 'CODE_INVALID') {
          onCodeError?.(error.type === 'CODE_INVALID' ? 'PHONE_CODE_INVALID' : 'PHONE_CODE_EXPIRED');
          return;
        }
        if(error.type !== 'MIDDLEWARE') toast(loginError(error));
        return false;
      } finally {
        setBusy(false);
      }
      done();
    };

    return (
      <PopupElement
        class="popup-peer popup-confirmation"
        managers={managers}
        closable
        isConfirmationNeededOnClose={() => busy() && Promise.reject()}
        initialFocus={() => password.input}
      >
        <PopupElement.Header>
          <PopupElement.Title title="PasswordRecovery.Change" />
        </PopupElement.Header>
        {password.container}
        {repeat.container}
        {hint.container}
        <PopupElement.Buttons>
          <PopupElement.Button confirm preloader disabled={busy()} langKey="Save" callback={() => submit(false)} />
          <PopupElement.Button disabled={busy()} langKey="YourEmailSkip" callback={() => submit(true)} />
          <PopupElement.Button cancel disabled={busy()} langKey="Cancel" />
        </PopupElement.Buttons>
      </PopupElement>
    );
  });
}
