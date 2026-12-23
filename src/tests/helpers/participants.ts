import type {ChannelParticipant} from '@layer';
import {bannedRights} from '@/tests/helpers/bannedRights';

export function makeBannedParticipant(peerId: PeerId): ChannelParticipant.channelParticipantBanned {
  return {
    _: 'channelParticipantBanned',
    pFlags: {left: true},
    peer: {
      _: 'peerUser',
      user_id: peerId.toUserId()
    },
    kicked_by: 1 as UserId,
    date: 1,
    banned_rights: bannedRights({view_messages: true})
  };
}
