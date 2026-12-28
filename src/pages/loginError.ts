import {LangPackKey, i18n} from '@lib/langPack';
import tooManyAttempts from '@components/tooManyAttempts';

const LANG_KEYS: {[type in ErrorType]?: LangPackKey} = {
  FIRSTNAME_INVALID: 'InvalidFirstName',
  LASTNAME_INVALID: 'InvalidLastName',
  PHONE_NUMBER_BANNED: 'Login.PhoneNumberBanned',
  PHONE_NUMBER_FLOOD: 'Login.PhoneNumberFlood',
  PHONE_NUMBER_INVALID: 'Login.PhoneLabelInvalid',
  PHONE_PASSWORD_FLOOD: 'PasscodeLock.TooManyAttempts'
};

/**
 * What a login card says of a refusal it has no words of its own for. A 406 too, unlike `toastError`: the server's own
 * explanation comes as an update, which nothing shows before the sign-in
 */
export default function loginError(err: ApiError): HTMLElement {
  return tooManyAttempts(err) ?? i18n(LANG_KEYS[err?.type] ?? 'Error.AnError');
}
