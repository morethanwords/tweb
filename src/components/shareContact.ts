import confirmationPopup from '@components/confirmationPopup';
import PaidMessagesInterceptor, {PAYMENT_REJECTED} from '@components/chat/paidMessagesInterceptor';
import PeerTitle from '@components/peerTitle';
import {showSharingPickerPopup} from '@components/popups/pickUser';
import rootScope from '@lib/rootScope';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';

export async function canShareContact(contactPeerId: PeerId) {
  const managers = bindManagersToSession(rootScope.managers);
  return rootScope.myId !== contactPeerId &&
    contactPeerId.isUser() &&
    (await managers.appPeersManager.isContact(contactPeerId)) &&
    !!(await managers.appUsersManager.getUser(contactPeerId.toUserId())).phone;
}

export default function shareContact(contactPeerId: PeerId) {
  showSharingPickerPopup({
    onSelect: async(chosen) => {
      const {peerId, threadId, monoforumThreadId} = chosen[0];
      const managers = bindManagersToSession(rootScope.managers);
      const preparedPaymentResult = await PaidMessagesInterceptor.prepareStarsForPayment({messageCount: 1, peerId});
      if(preparedPaymentResult === PAYMENT_REJECTED) throw new Error();

      const send = () => {
        managers.appMessagesManager.sendContact({peerId, threadId, contactPeerId, confirmedPaymentResult: preparedPaymentResult, monoforumThreadId});
        hotReloadGuard.appImManager.setInnerPeer({peerId, threadId, monoforumThreadId});
      };

      if(!preparedPaymentResult) {
        await confirmationPopup({
          titleLangKey: 'SendMessageTitle',
          descriptionLangKey: 'SendContactToGroupText',
          descriptionLangArgs: [new PeerTitle({peerId, threadId: threadId ?? monoforumThreadId, dialog: true}).element],
          peerId,
          button: {langKey: 'Send'}
        });
      }

      send();
    }
  });
}
