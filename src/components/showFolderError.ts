import {toastNew} from '@components/toast';
import toastError from '@components/toastError';
import showLimitPopup from '@components/popups/limit';
import {getManagersSession, isSessionLeaving} from '@lib/accounts/getCurrentAccount';

/**
 * A folder edit, or an action with a folder's link, that the server refused. `err` is `undefined` when a popup on the way
 * was closed without a choice: that says nothing
 */
export default function showFolderError(err: ApiError | undefined, label: string, managers?: object) {
  if(!err || managers && isSessionLeaving(getManagersSession(managers))) {
    return;
  }

  switch(err.type) {
    case 'CHANNELS_TOO_MUCH':
      showLimitPopup('channels');
      break;
    case 'FILTER_INCLUDE_TOO_MUCH':
    case 'INVITE_PEERS_TOO_MUCH':
      showLimitPopup('folderPeers');
      break;
    case 'DIALOG_FILTERS_TOO_MUCH':
      showLimitPopup('folders');
      break;
    case 'CHATLISTS_TOO_MUCH':
      showLimitPopup('chatlistsJoined');
      break;
    case 'INVITES_TOO_MUCH':
    case 'FILTERS_TOO_MUCH':
      showLimitPopup('chatlistInvites');
      break;
    case 'FILTER_INCLUDE_EMPTY':
      toastNew({langPackKey: 'EditFolder.Toast.ChooseChat'});
      break;
    case 'USER_CHANNELS_TOO_MUCH':
      toastNew({langPackKey: 'SharedFolder.Link.OtherAdminLimit'});
      break;
    case 'INVITE_SLUG_EXPIRED':
      toastNew({langPackKey: 'SharedFolder.Link.Expired'});
      break;
    default:
      toastError(err, label, managers);
  }
}
