/*
 * The blockchain, not the server's participant list, is the authority on who holds the group's shared key (tdlib's
 * Encryption.md requires surfacing it). `external_permissions` grants Add|Remove to NON-members, so a backend can append
 * a block that self-adds an identity with a key it owns and then omit it from `phone.getGroupParticipants`: a silent
 * listener the client would not render. Matching emoji fingerprints do not expose it. The answer is stale pruning
 * (core.telegram.org/api/end-to-end/group-calls#stale-pruning-only-left): compare chain membership against a COMPLETE
 * roster, keep chain-only identities visible as having access, then remove them and rotate the key via
 * `phone.deleteConferenceCallParticipants(only_left=true)`. Pure so the decision is unit-testable; callers live in
 * GroupCallInstance.
 */

import type {GroupParticipant, GroupState} from './tlTypes';

// For RENDERING only: PeerId is a lossy number above 2^53, so membership compares exact decimal strings (findChainOnlyMembers) - a rounding
// collision with a junk roster row could hide an identity. Never throws: a throw on the reconcile path would skip the removal. Ids <= 0 are
// rejected by validateGroupState before a chain state reaches this.
export function conferenceUserIdToPeerId(userId: bigint): PeerId {
  return Number(userId).toPeerId();
}

/** Only meaningful for a COMPLETE roster: with a truncated page "absent" means "on a later page". The caller gates on `complete` (`refreshConferenceParticipants`) */
export function findChainOnlyMembers(opts: {
  participants: GroupParticipant[];
  // Exact decimal user ids, NOT PeerIds
  rosterUserIds: Iterable<string>;
  selfUserId: bigint;
}): bigint[] {
  const present = new Set<string>(opts.rosterUserIds);
  // Never treat ourselves as stale: our own SFU row lags the chain on the invitee path, and the protocol has no self-remove (the leaver cannot mint the successor key).
  present.add(opts.selfUserId.toString());

  const seen = new Set<string>();
  const stale: bigint[] = [];
  for(const participant of opts.participants) {
    if(present.has(participant.userId.toString())) {
      continue;
    }

    // a participant set comes from the worker snapshot: dedupe so a malformed one cannot produce a removal list with repeats
    const key = participant.userId.toString();
    if(seen.has(key)) {
      continue;
    }

    seen.add(key);
    stale.push(participant.userId);
  }

  return stale;
}

/** The removal and the rekey land in the same block (`buildChangesForNewState`), so the removed identity cannot follow the call past it */
export function pruneGroupState(groupState: GroupState, staleUserIds: Iterable<bigint>): GroupState {
  const stale = new Set<string>();
  for(const userId of staleUserIds) {
    stale.add(userId.toString());
  }

  return {
    participants: groupState.participants.filter((p) => !stale.has(p.userId.toString())),
    // Carry external_permissions through untouched: authorizeSetGroupState rejects raising them, and lowering them would silently change the join policy.
    externalPermissions: groupState.externalPermissions
  };
}
