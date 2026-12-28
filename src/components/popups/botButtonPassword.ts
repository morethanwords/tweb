import type {InputCheckPasswordSRP} from '@layer';
import type {AppManagers} from '@lib/managers';
import showPasswordCheckError, {isPasswordCheckError} from '@components/popups/passwordCheckError';
import settledPasswordPopup from '@components/popups/settledPasswordPopup';
import toastError from '@components/toastError';
import {i18n} from '@lib/langPack';

/**
 * A press on a bot's button that takes the 2-Step Verification password: asked without it first, the server says what
 * stands in the way, or that only the password does. Resolves with nothing when the press came to nothing
 */
export default async function pressWithPassword<T>(
  press: (password: InputCheckPasswordSRP) => Promise<T>,
  managers: AppManagers
): Promise<T | undefined> {
  try {
    return await press({_: 'inputCheckPasswordEmpty'});
  } catch(err) {
    if(isPasswordCheckError(err as ApiError)) {
      showPasswordCheckError(err as ApiError, i18n('BotButtonPassword.Check'), managers);
      return;
    }

    // * anything else is passed over in silence, as for a button that takes no password
    if((err as ApiError)?.type !== 'PASSWORD_HASH_INVALID') {
      return;
    }
  }

  try {
    return await settledPasswordPopup({
      titleLangKey: 'TwoStepVerification',
      descriptionLangKey: 'BotButtonPassword.Text',
      callback: press
    });
  } catch(err) {
    // * no error: the person closed the popup; a bot that keeps silent got the press
    if(err && (err as ApiError).type !== 'BOT_RESPONSE_TIMEOUT') toastError(err as ApiError, 'bot button password error', managers);
  }
}
