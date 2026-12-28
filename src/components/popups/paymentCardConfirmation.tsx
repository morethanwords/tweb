// @refresh skip: an edit is not to ask for the password once more, when the first answer still pays
import PopupElement, {createPopup} from '@components/popups/indexTsx';
import {AccountPassword, AccountTmpPassword} from '@layer';
import {InputState} from '@components/inputField';
import PasswordInputField from '@components/passwordInputField';
import Section from '@components/section';
import {toastNew} from '@components/toast';
import rootScope from '@lib/rootScope';
import {createSignal} from 'solid-js';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import retryWithFreshSrp, {isPasswordRejected} from '@appManagers/utils/account/retryWithFreshSrp';
import {getFloodWaitTime} from '@appManagers/utils/getFloodWaitTime';

export default function showPaymentCardConfirmationPopup(options: {
  card: string,
  passwordState: AccountPassword,
  onFinish?: (tmpPassword: AccountTmpPassword) => void
}) {
  const {card} = options;
  let {passwordState} = options;
  const [disabled, setDisabled] = createSignal(true);

  const passwordInputField = new PasswordInputField({labelText: passwordState.hint ?? ''});

  // * the prompt can be closed while the password is checked, and closing it takes the payment back:
  // * `onFinish` pays, so an answer that comes to a closed prompt must not reach it
  let closed = false;
  const onPay = async() => {
    const managers = bindManagersToSession(rootScope.managers);
    // * the one Pay was pressed with, for both tries: the field can be typed in meanwhile
    const password = passwordInputField.value;
    try {
      const tmpPassword = await retryWithFreshSrp(
        passwordState,
        async(state) => {
          const inputCheckPassword = await managers.passwordManager.getInputCheckPassword(password, state);
          return closed ? undefined : managers.passwordManager.getTmpPassword(inputCheckPassword, 60);
        },
        async() => passwordState = await managers.passwordManager.getState()
      );
      if(closed || !tmpPassword) return;

      options.onFinish?.(tmpPassword);
    } catch(err) {
      if(isPasswordRejected(err as ApiError)) {
        passwordInputField.setError('PASSWORD_HASH_INVALID');
      } else if(getFloodWaitTime(err as ApiError).hasWaitTime) {
        passwordInputField.setError('PasscodeLock.TooManyAttempts');
      } else if(!(err as ApiError).handled) {
        toastNew({langPackKey: 'Error.AnError'});
      }

      (err as ApiError).handled = true;
      throw err;
    }
  };

  const onInput = () => {
    setDisabled(!passwordInputField.value);
    passwordInputField.setState(InputState.Neutral);
  };

  passwordInputField.input.addEventListener('input', onInput);
  onInput();

  createPopup(() => {
    return (
      <PopupElement
        class="popup-payment popup-payment-card-confirmation"
        closable
        show
        initialFocus={() => passwordInputField.input}
        onClose={() => closed = true}
      >
        <PopupElement.Header>
          <PopupElement.CloseButton />
          <PopupElement.Title title="Checkout.PasswordEntry.Title" />
        </PopupElement.Header>
        <PopupElement.Scrollable>
          <PopupElement.Body>
            <Section caption="Checkout.PasswordEntry.Text" captionArgs={[card]}>
              {passwordInputField.container}
            </Section>
          </PopupElement.Body>
        </PopupElement.Scrollable>
        <PopupElement.Footer>
          <PopupElement.FooterButton
            confirm
            preloader
            pendingLangKey="PleaseWait"
            disabled={disabled()}
            langKey="Checkout.PasswordEntry.Pay"
            callback={onPay}
          />
        </PopupElement.Footer>
      </PopupElement>
    );
  });
}
