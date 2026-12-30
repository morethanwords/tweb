import {ChannelParticipant, ChatParticipant} from '@layer';

export const isBannedParticipant = (participant: ChatParticipant | ChannelParticipant | undefined) =>
  participant?._ === 'channelParticipantBanned' && participant.pFlags?.left;

/** In the group: neither removed from it (banned, who has `left`) nor gone from it; a restricted member is one */
export const isMemberParticipant = (participant: ChatParticipant | ChannelParticipant | undefined) =>
  !!participant && participant._ !== 'channelParticipantLeft' && !isBannedParticipant(participant);
