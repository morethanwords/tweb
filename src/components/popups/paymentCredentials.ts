import type {AccountTmpPassword, InputPaymentCredentials, PaymentSavedCredentials} from '@layer';
import type {PaymentCardDetailsResult} from '@components/popups/paymentCard';

/**
 * What the checkout pays with: the card the user entered or picked in it, else the saved card, which the
 * 2-Step Verification password unlocks. The password is kept for a minute after it is entered, and that
 * must not make the saved card win over one chosen since — say, after the saved card was declined.
 * (tdesktop: `Form::submit` pays by the method selected, `payments_form.cpp`.)
 */
export default function getPaymentCredentials(options: {
  card: PaymentCardDetailsResult,
  token: unknown,
  savedCredentials: PaymentSavedCredentials,
  tmpPassword: AccountTmpPassword
}): InputPaymentCredentials {
  const {card, token, savedCredentials, tmpPassword} = options;
  if(!card && tmpPassword) {
    return {
      _: 'inputPaymentCredentialsSaved',
      id: savedCredentials.id,
      tmp_password: tmpPassword.tmp_password
    };
  }

  return {
    _: 'inputPaymentCredentials',
    data: {
      _: 'dataJSON',
      // exactly what the card form handed over: a provider's own page may put anything in it
      data: JSON.stringify(token)
    },
    pFlags: {
      save: card.save || undefined
    }
  };
}
