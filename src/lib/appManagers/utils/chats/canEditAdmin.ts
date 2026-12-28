import {ChannelParticipant, Chat, ChatParticipant} from '@layer';
import {isParticipantCreator} from '@lib/appManagers/utils/chats/isParticipantAdmin';

export default function canEditAdmin(chat: Chat, participant: ChatParticipant | ChannelParticipant, myId: PeerId) {
  if((chat as Chat.channel).pFlags.creator) {
    return true;
  }

  // * the server says it for an admin appointed through others too; a basic group's admins are its owner's alone
  if(participant?._ === 'channelParticipantAdmin') {
    return !!participant.pFlags.can_edit;
  } else if(participant?._ === 'chatParticipantAdmin') {
    return false;
  }

  const isCreator = isParticipantCreator(participant);
  const myUserId = myId.toUserId();
  const inviterId = (participant as ChatParticipant.chatParticipant)?.inviter_id;
  return !isCreator && (!inviterId || inviterId === myUserId);
}
