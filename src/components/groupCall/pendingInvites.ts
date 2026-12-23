import type {GroupCallPendingInvite} from '@lib/calls/pendingInvites';
import type {LangPackKey} from '@lib/langPack';
import type {GroupCallInviteKind} from '@components/groupCall/inviteParticipants';

export function getPendingInviteStatusLangKey(invite: Pick<GroupCallPendingInvite, 'calling'>): LangPackKey {
  return invite.calling ? 'VoiceChat.Status.Calling' : 'VoiceChat.Status.Invited';
}

/** Sorted from the highest index down: participants by join date, then chain-only members (`date: 0`), then invitations in the order made. */
export function getPendingInviteSortIndex(order: number) {
  return -(order + 1);
}

export function getPendingInvitesExcludedFromPicker(
  invites: readonly Pick<GroupCallPendingInvite, 'peerId' | 'calling'>[],
  kind: GroupCallInviteKind
): PeerId[] {
  return invites
  .filter((invite) => kind === 'videoChat' || invite.calling)
  .map((invite) => invite.peerId);
}
