import appNavigationController from '@components/appNavigationController';

import {setURLAccount} from '@lib/accounts/constants';
import {ActiveAccountNumber} from '@lib/accounts/types';

export function changeAccount(
  accountNumber: ActiveAccountNumber,
  newTab = false,
  preserveHash?: boolean
) {
  const url = new URL(location.href);

  setURLAccount(url, accountNumber);

  if(!preserveHash) url.hash = '';

  if(newTab) {
    window.open(url, '_blank');
  } else {
    appNavigationController.reload(url);
  }
}
