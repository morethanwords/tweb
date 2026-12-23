import {User} from '@layer';

export default function getUserStatusForSort(status: User.user['status']) {
  if(status) {
    const expires = status._ === 'userStatusOnline' ? status.expires : (status._ === 'userStatusOffline' ? status.was_online : 0);
    if(expires) {
      return expires;
    }

    switch(status._) {
      case 'userStatusRecently':
        return 3;
      case 'userStatusLastWeek':
        return 2;
      case 'userStatusLastMonth':
        return 1;
    }
  }

  return 0;
}
