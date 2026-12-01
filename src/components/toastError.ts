import {toastNew} from '@components/toast';
import {getManagersSession, isSessionLeaving} from '@lib/accounts/getCurrentAccount';

/**
 * A request that failed, said in the generic error toast - but for one of an account session the tab has left meanwhile,
 * whose session-bound managers drop the answer (`MIDDLEWARE`): that says nothing. So does one of the `managers`' session
 * that is on its way out, whose error comes before the managers drop anything
 */
export default function toastError(err: ApiError, label: string, managers?: object) {
  if(err?.type === 'MIDDLEWARE' || managers && isSessionLeaving(getManagersSession(managers))) {
    return;
  }

  console.error(label, err);
  toastNew({langPackKey: 'Error.AnError'});
}
