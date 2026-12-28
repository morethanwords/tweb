import {toast, toastNew} from '@components/toast';
import tooManyAttempts from '@components/tooManyAttempts';
import {getManagersSession, isSessionLeaving} from '@lib/accounts/getCurrentAccount';
import type {LangPackKey} from '@lib/langPack';

/**
 * A request that failed, said in the generic error toast (or in `langPackKey`'s words), or with the time to wait after
 * too many tries - but for one of an account session the tab has left meanwhile, whose session-bound managers drop the
 * answer (`MIDDLEWARE`): that says nothing. So does one of the `managers`' session that is on its way out, whose error
 * comes before the managers drop anything
 */
export default function toastError(
  err: ApiError | undefined,
  label: string,
  managers?: object,
  langPackKey: LangPackKey = 'Error.AnError'
) {
  if(err?.type === 'MIDDLEWARE' || managers && isSessionLeaving(getManagersSession(managers))) {
    return;
  }

  console.error(label, err);

  // * the server explains a 406 itself, in a service notification (tdesktop's `IgnoreError`), but for the one the
  // * client makes up when the network returned nothing
  if(err?.code === 406 && err.type !== 'NETWORK_BAD_RESPONSE') {
    return;
  }

  const floodError = err && tooManyAttempts(err);
  if(floodError) {
    toast(floodError);
  } else {
    toastNew({
      langPackKey,
      // * two paragraphs, too long for the usual three seconds
      duration: err?.type === 'USER_NOT_MUTUAL_CONTACT' ? 10000 : undefined
    });
  }
}
