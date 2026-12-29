import confirmationPopup from '@components/confirmationPopup';
import PeerTitle from '@components/peerTitle';

/** Rejects when the answer is no */
export default function confirmMemberRemoval(chatId: ChatId, peerId: PeerId, isBroadcast: boolean, isAdmin?: boolean) {
  return confirmationPopup({
    peerId: chatId.toPeerId(true),
    titleLangKey: 'ChannelBlockUser',
    descriptionLangKey: isAdmin ? 'UserRestrictions.RestrictAdminConfirm' : isBroadcast ? 'VoiceChat.RemovePeer.Confirm.Channel' : 'Permissions.RemoveFromGroup',
    descriptionLangArgs: [new PeerTitle({peerId}).element],
    button: {
      langKey: 'Remove',
      isDanger: true
    }
  });
}
