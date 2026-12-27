import type {AppManagers} from '@lib/managers';
import showPeerPopup from '@components/popups/peer';
import toastError from '@components/toastError';
import wrapPeerTitle from '@components/wrappers/peerTitle';
import {getManagersSession, isSessionLeaving} from '@lib/accounts/getCurrentAccount';

/**
 * The owner is about to leave a chat: when the server names who gets it then, says so first and offers to appoint
 * someone else. `leave` runs once leaving is agreed to, or at once when there is nobody to warn about
 */
export default async function showLeaveAsCreatorPopup({peerId, managers, leave}: {
  peerId: PeerId,
  managers: AppManagers,
  leave: () => Promise<unknown>
}) {
  const chatId = peerId.toChatId();
  const tryLeave = () => {
    leave().catch((err) => toastError(err, 'leave as the owner error', managers));
  };

  const futureCreatorId = await managers.appChatsManager.getFutureCreatorAfterLeave(chatId).catch((): undefined => undefined);
  if(isSessionLeaving(getManagersSession(managers))) {
    return;
  }

  if(!futureCreatorId) {
    tryLeave();
    return;
  }

  const [isChannel, isBroadcast, userTitle, chatTitle] = await Promise.all([
    managers.appChatsManager.isChannel(chatId),
    managers.appChatsManager.isBroadcast(chatId),
    wrapPeerTitle({peerId: futureCreatorId.toPeerId(false)}),
    wrapPeerTitle({peerId})
  ]);

  const appoint = async() => {
    const [{default: showPickUserPopup}, {default: showTransferOwnershipPopup}] = await Promise.all([
      import('@components/popups/pickUser'),
      import('@components/popups/transferOwnership')
    ]);

    showPickUserPopup({
      managers,
      titleLangKey: 'LeaveAsOwner.AppointTitle',
      placeholder: 'SearchPlaceholder',
      peerType: ['channelParticipants'],
      peerId,
      exceptSelf: true,
      filterPeerTypeBy: ['isRegularUser'],
      onSelect: async([chosen]) => {
        if(await showTransferOwnershipPopup({chatId, userId: chosen.peerId.toUserId(), managers, leaving: true})) {
          tryLeave();
        }
      }
    });
  };

  showPeerPopup('popup-leave-as-creator', {
    peerId,
    titleLangKey: isBroadcast ? 'LeaveChannelMenu' : 'LeaveMegaMenu',
    // * a basic group changes hands at once, a supergroup or a channel gives the owner a week to come back
    descriptionLangKey: isChannel ? 'LeaveAsOwner.Text' : 'LeaveAsOwner.TextNow',
    descriptionLangArgs: [userTitle, chatTitle],
    buttons: [{
      langKey: 'LeaveAsOwner.Appoint',
      callback: () => {
        appoint();
      }
    }, {
      langKey: isBroadcast ? 'ChatList.Context.LeaveChannel' : 'ChatList.Context.LeaveGroup',
      isDanger: true,
      callback: tryLeave
    }]
  });
}
