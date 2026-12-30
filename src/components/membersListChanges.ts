import type {ChannelParticipant, ChatParticipants, Update} from '@layer';
import getParticipantPeerId from '@appManagers/utils/chats/getParticipantPeerId';
import {isMemberParticipant} from '@appManagers/utils/chats/isBannedParticipant';

/**
 * What a list of a supergroup's members does with a change of one participant: the row drawn for them goes, and is
 * drawn again only while they are still a member — never for one who was removed or who left. One not drawn yet is
 * drawn when they have just come in (with nothing before, or back from being no member); one further down comes
 * with the page that holds them. A previous participant named by id only is taken for a member
 */
export function getChannelMembersListChange(
  update: Update.updateChannelParticipant,
  isDrawn: (peerId: PeerId) => boolean
): {peerId: PeerId, remove: boolean, draw?: ChannelParticipant} {
  const {prev_participant: prevParticipant, new_participant: newParticipant} = update;
  const participant = prevParticipant || newParticipant;
  const peerId = participant ? getParticipantPeerId(participant) : update.user_id.toPeerId(false);
  const wasDrawn = isDrawn(peerId);
  const cameIn = !prevParticipant || (typeof(prevParticipant) === 'object' && !isMemberParticipant(prevParticipant));
  return {
    peerId,
    remove: wasDrawn || (!!newParticipant && !isMemberParticipant(newParticipant)),
    draw: isMemberParticipant(newParticipant) && (cameIn || wasDrawn) ? newParticipant : undefined
  };
}

/**
 * A basic group's full chat names every member: a list of them draws them all (a row already there is drawn
 * again), drops whoever is not among them and counts exactly them. Nothing changes when the members are not given
 * to me
 */
export function getChatMembersListChange(
  participants: ChatParticipants | undefined,
  drawnPeerIds: Iterable<PeerId>
) {
  if(participants?._ !== 'chatParticipants') {
    return;
  }

  const peerIds = new Set(participants.participants.map(getParticipantPeerId));
  return {
    draw: participants.participants,
    remove: [...drawnPeerIds].filter((peerId) => !peerIds.has(peerId)),
    count: participants.participants.length
  };
}
