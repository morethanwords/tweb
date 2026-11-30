/*
 * The people a group call has invited who are not in it (yet): the instance keeps them
 * (GroupCallInstance.getPendingInvites), the list shows them after everyone who is, and the pickers
 * keep them out - tdesktop's Invited / Calling rows (calls_group_members_row.cpp,
 * calls_group_invite_controller.cpp:833).
 */

import type {GroupCallPendingInvite} from '@lib/calls/pendingInvites';
import type {LangPackKey} from '@lib/langPack';
import type {GroupCallInviteKind} from '@components/groupCall/inviteParticipants';

/** "calling..." while their phone rings, "invited" once it stopped or for a video chat's invite */
export function getPendingInviteStatusLangKey(invite: Pick<GroupCallPendingInvite, 'calling'>): LangPackKey {
  return invite.calling ? 'VoiceChat.Status.Calling' : 'VoiceChat.Status.Invited';
}

/**
 * Where an invitation's row goes in the list, sorted from the highest index down: the participants
 * sort by when they joined, the chain-only members (`date: 0`) after them, and the invitations after
 * those, in the order they were made.
 */
export function getPendingInviteSortIndex(order: number) {
  return -(order + 1);
}

/**
 * Who a picker leaves out for being invited already: a video chat everyone invited, a conference
 * only those it is calling now - the invited whose call has stopped can be called again.
 */
export function getPendingInvitesExcludedFromPicker(
  invites: readonly Pick<GroupCallPendingInvite, 'peerId' | 'calling'>[],
  kind: GroupCallInviteKind
): PeerId[] {
  return invites
  .filter((invite) => kind === 'videoChat' || invite.calling)
  .map((invite) => invite.peerId);
}
