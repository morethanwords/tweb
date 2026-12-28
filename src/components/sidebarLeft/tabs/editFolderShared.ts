import {DialogFilter} from '@layer';
import rootScope from '@lib/rootScope';
import lottieLoader from '@lib/lottie/lottieLoader';
import confirmationPopup from '@components/confirmationPopup';
import showFolderError from '@components/showFolderError';
import showSharedFolderInvitePopup from '@components/popups/sharedFolderInvite';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import noop from '@helpers/noop';

export function getEditFolderInitArgs() {
  return {
    animationData: lottieLoader.loadAnimationFromURLManually('Folders_2')
  };
}

export async function deleteFolder(filterId: number) {
  const managers = bindManagersToSession(rootScope.managers);
  const filter = await managers.filtersStorage.getFilter(filterId);
  if(filter?._ === 'dialogFilterChatlist' && !filter.pFlags.has_my_invites) {
    // * a folder joined by its link is left, in a popup of its own: done when it is left, refused when the popup is
    // * closed without it, as the confirmation below is - a popup closed while the leave is on its way waits for it
    return new Promise<void>((resolve, reject) => {
      let leaving: Promise<void>;
      showSharedFolderInvitePopup({
        filter,
        deleting: true,
        onLeave: (promise) => {
          leaving = promise;
          promise.then(resolve, noop);
        },
        onClose: () => {
          if(leaving) leaving.catch(reject);
          else reject();
        }
      }).catch((err) => {
        showFolderError(err, 'delete folder error', managers);
        reject(err);
      });
    });
  }

  await confirmationPopup({
    titleLangKey: 'ChatList.Filter.Confirm.Remove.Header',
    descriptionLangKey: (filter as DialogFilter.dialogFilterChatlist).pFlags.has_my_invites ? 'RemoveSharedFolder' : 'ChatList.Filter.Confirm.Remove.Text',
    button: {
      langKey: 'Delete',
      isDanger: true
    }
  });

  try {
    return await managers.filtersStorage.updateDialogFilter(
      {
        _: 'dialogFilter',
        id: filterId
      } as DialogFilter.dialogFilter,
      true
    );
  } catch(err) {
    showFolderError(err as ApiError, 'delete folder error', managers);
    throw err;
  }
}
