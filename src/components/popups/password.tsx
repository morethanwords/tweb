import {addCancelButton, PopupButton} from '@components/popups/indexTsx';
import deferredPromise from '@helpers/cancellablePromise';
import shake from '@helpers/dom/shake';
import {InputCheckPasswordSRP} from '@layer';
import rootScope from '@lib/rootScope';
import {InputState} from '@components/inputField';
import PasswordInputField from '@components/passwordInputField';
import showPeerPopup, {PopupPeerButton, PopupPeerOptions} from '@components/popups/peer';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import retryWithFreshSrp, {isPasswordRejected} from '@appManagers/utils/account/retryWithFreshSrp';
import {getFloodWaitTime} from '@appManagers/utils/getFloodWaitTime';
import {wrapWaitDuration} from '@components/wrappers/wrapDuration';

type PasswordPopupBaseOptions = Omit<PopupPeerOptions, 'inputField'> & {
  button?: Omit<PopupPeerButton, 'callback'>;
  shakeOnWrongPassword?: boolean;
  rejectOtherErrors?: boolean;
};

export function passwordPopup<Result>(options: PasswordPopupBaseOptions & {
  callback: (inputCheckPassword: InputCheckPasswordSRP) => Promise<Result>;
  retryWithoutPassword?: false;
}): Promise<Result>;
export function passwordPopup<Result>(options: PasswordPopupBaseOptions & {
  callback(inputCheckPassword?: InputCheckPasswordSRP): Promise<Result>;
  retryWithoutPassword: boolean;
}): Promise<Result>;
export async function passwordPopup<Result>(options: PasswordPopupBaseOptions & {
  callback(inputCheckPassword?: InputCheckPasswordSRP): Promise<Result>;
  retryWithoutPassword?: boolean;
}): Promise<Result> {
  let state = await rootScope.managers.passwordManager.getState();

  const passwordInputField = new PasswordInputField({
    // * named by the password's hint, as text (an emoji drawn as a picture leaves a label no text, which hides it), or
    // * as a password when it has none
    label: state.hint ? undefined : 'LoginPassword',
    labelText: state.hint || undefined,
    onRawInput: () => {
      passwordInputField.setState(InputState.Neutral);
    }
  });

  let resolved = false, retriedWithout = false, rejectedWith: any;
  const deferred = deferredPromise<Result>();

  const buttonOptions: PopupButton = {
    langKey: options.button?.langKey ?? 'Confirm',
    langArgs: options.button?.langArgs ?? [],
    callback: async() => {
      const managers = bindManagersToSession(rootScope.managers);
      if(buttonOptions.element) buttonOptions.element.disabled = true;
      try {
        const result = await retryWithFreshSrp(
          state,
          async(passwordState) => options.callback(await managers.passwordManager.getInputCheckPassword(passwordInputField.value, passwordState)),
          async() => state = await managers.passwordManager.getState()
        );

        deferred.resolve(result);
        resolved = true;
        return true
      } catch(err) {
        console.error(err)
        if(options.retryWithoutPassword && !retriedWithout) {
          state = await managers.passwordManager.getState();
          if(!state.pFlags.has_password) {
            retriedWithout = true;
            try {
              deferred.resolve(await options.callback(undefined));
              resolved = true;
            } catch(err) {
              rejectedWith = err;
            }

            return true
          }
        }

        const floodWait = getFloodWaitTime(err as ApiError);
        if(isPasswordRejected(err as ApiError)) {
          passwordInputField.setState(InputState.Error, 'PASSWORD_HASH_INVALID')
          if(options.shakeOnWrongPassword) shake(passwordInputField.container)
        } else if(floodWait.hasWaitTime) {
          // one unit: the label is a single line that does not shrink
          passwordInputField.setState(InputState.Error, 'Login.Code.TooManyAttempts', [wrapWaitDuration(floodWait.waitTime)])
        } else if(options.rejectOtherErrors) {
          rejectedWith = err;
          return true
        } else {
          passwordInputField.setState(InputState.Error, 'Error.AnError')
        }
        state = await managers.passwordManager.getState();
        return false
      } finally {
        if(buttonOptions.element) buttonOptions.element.disabled = false;
      }
    }
  }

  showPeerPopup('popup-confirmation', {
    ...options,
    inputField: passwordInputField,
    buttons: addCancelButton([buttonOptions]),
    onCloseAfterTimeout: () => {
      if(!resolved) {
        deferred.reject(rejectedWith);
      }
    }
  });


  return deferred;
}
