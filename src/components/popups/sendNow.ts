import showSendError from '@components/showSendError';
import toastError from '@components/toastError';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import rootScope from '@lib/rootScope';
import showPeerPopup from '@components/popups/peer';

export default function showSendNowPopup(peerId: PeerId, mids: number[], onConfirm?: () => void) {
  const managers = bindManagersToSession(rootScope.managers);
  showPeerPopup('popup-delete-chat', {
    title: `Send Message${mids.length > 1 ? 's' : ''} Now`,
    description: mids.length > 1 ? 'Send ' + mids.length + ' messages now?' : 'Send message now?',
    buttons: [{
      langKey: 'Send',
      callback: () => {
        onConfirm && onConfirm();
        managers.appMessagesManager.sendScheduledMessages(peerId, mids).catch(async(error: ApiError) => {
          if(!await showSendError({peerId, error})) toastError(error, 'send scheduled error', managers);
        });
      }
    }]
  });
}
