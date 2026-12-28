import InputField, {InputState} from '@components/inputField';
import showPeerPopup from '@components/popups/peer';
import formatUserPhone from '@components/wrappers/formatUserPhone';
import wrapLeftToRight from '@helpers/dom/wrapLeftToRight';
import {fixLocalDigits} from '@helpers/string/buggedNumbers';
import type {AppManagers} from '@lib/managers';

export default function showConfirmPhonePopup({managers, phone, phoneCodeHash}: {
  managers: AppManagers,
  phone: string,
  phoneCodeHash: string
}) {
  const inputField = new InputField({
    label: 'TwoStepAuth.RecoveryCode',
    name: 'confirm-phone-code',
    plainText: true,
    required: true,
    withLinebreaks: false,
    autocomplete: 'one-time-code',
    inputMode: 'numeric',
    onRawInput: () => inputField.setState(InputState.Neutral)
  });

  showPeerPopup('popup-confirmation', {
    titleLangKey: 'ConfirmPhone.Title',
    descriptionLangKey: 'ConfirmPhone.Text',
    descriptionLangArgs: [wrapLeftToRight(formatUserPhone(phone))],
    inputField,
    buttons: [{
      langKey: 'Send',
      preloader: true,
      callback: async() => {
        try {
          await managers.appAccountManager.confirmPhone(phoneCodeHash, fixLocalDigits(inputField.value.trim()));
        } catch(err) {
          console.error('confirm phone error', err);
          const type = (err as ApiError)?.type ?? '';
          inputField.setState(
            InputState.Error,
            type.startsWith('FLOOD_WAIT_') ? 'PasscodeLock.TooManyAttempts' :
              type === 'PHONE_CODE_EMPTY' || type === 'PHONE_CODE_INVALID' ? 'TwoStepAuth.RecoveryCodeInvalid' :
                type === 'PHONE_CODE_EXPIRED' ? 'TwoStepAuth.RecoveryCodeExpired' :
                  'Error.AnError'
          );
          return false;
        }

        showPeerPopup('popup-confirmation', {
          titleLangKey: 'ConfirmPhone.Title',
          descriptionLangKey: 'ConfirmPhone.Success',
          descriptionLangArgs: [wrapLeftToRight(formatUserPhone(phone))],
          buttons: [{langKey: 'OK', isCancel: true}]
        });
      }
    }]
  });
}
