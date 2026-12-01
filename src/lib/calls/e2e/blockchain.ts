/*
 * Client-side blockchain state machine for TdE2E conference calls.
 *
 * Port scope: validate + apply blocks received from the server. We do not
 * MAINT a full kv trie (server-only) — we trust the state proof's kv_hash
 * after verifying signature + height + prev_hash + canonical state proof
 * fields (group_state, shared_key).
 *
 * Spec: src/lib/calls/e2e/notes/blockchain.md + Encryption.md.
 * Reference: tdlib/tde2e/td/e2e/Blockchain.{cpp,h}.
 */

import {
  bytesToHex,
  computeSharedSecret,
  constantTimeEqual,
  ed25519GenerateKeyPair,
  ed25519Verify,
  randomBytes,
  sha256
} from './crypto';
import {PrivateKey} from './keys';
import {encryptData, encryptHeader} from './messageEncryption';
import {
  Block,
  Change,
  encodeBlock,
  GroupParticipant,
  GroupState,
  participantFlags,
  PERM_ADD_USERS,
  PERM_ALL_PARTICIPANT,
  PERM_REMOVE_USERS,
  SharedKey,
  serializeBlock,
  serializeBlockForSigning,
  StateProof
} from './tlTypes';
import {TLWriter} from './tl';

export class BlockchainError extends Error {
  constructor(public readonly code: BlockchainErrorCode, message: string) {
    super(`${code}: ${message}`);
    this.name = 'BlockchainError';
  }
}

export type BlockchainErrorCode =
  | 'HEIGHT_MISMATCH'
  | 'PREVIOUS_BLOCK_HASH_MISMATCH'
  | 'INVALID_SIGNATURE'
  | 'INVALID_STATE_PROOF'
  | 'UNKNOWN_SIGNER'
  | 'NO_PARTICIPANTS'
  | 'NO_PERMISSIONS'
  | 'NO_CHANGES'
  | 'INVALID_GROUP_STATE'
  | 'INVALID_SHARED_KEY';

const ZERO_HASH = new Uint8Array(32); // UInt256(0) — predecessor of the zero block

// Block height before any block is applied. Receiving a height-0 block (the
// "zero block") moves height to 0.
const HEIGHT_BEFORE_ZERO = -1;

// Empty trie root hash = SHA-256 of int32(TrieNodeType::Empty=0) = SHA-256(4
// little-endian zero bytes) = df3f619804a92fdb4057192dc43dd748ea778adc52bc498ce80524c014b81119.
// Server REJECTS the zero block (CONF_WRITE_CHAIN_INVALID) if state_proof.kv_hash
// doesn't equal this value — using 32 zero bytes is wrong. See tdlib Trie.cpp:93
// `compute_hash` + Trie.h:24 `enum TrieNodeType : Empty=0, ...`.
const EMPTY_TRIE_ROOT_HASH = new Uint8Array([
  0xdf, 0x3f, 0x61, 0x98, 0x04, 0xa9, 0x2f, 0xdb,
  0x40, 0x57, 0x19, 0x2d, 0xc4, 0x3d, 0xd7, 0x48,
  0xea, 0x77, 0x8a, 0xdc, 0x52, 0xbc, 0x49, 0x8c,
  0xe8, 0x05, 0x24, 0xc0, 0x14, 0xb8, 0x11, 0x19
]);

export interface ClientBlockchainState {
  height: number;
  lastBlockHash: Uint8Array; // 32 bytes
  groupState: GroupState; // empty participants array before first block
  sharedKey: SharedKey | undefined;
  // We track the KV root *hash only*, not the trie itself (see scope note).
  kvHash: Uint8Array; // 32 bytes — root hash of the kv trie
}

export function createInitialState(): ClientBlockchainState {
  return {
    height: HEIGHT_BEFORE_ZERO,
    lastBlockHash: new Uint8Array(ZERO_HASH),
    groupState: {participants: [], externalPermissions: 0},
    sharedKey: undefined,
    kvHash: new Uint8Array(EMPTY_TRIE_ROOT_HASH)
  };
}

// Compute the canonical block hash: SHA256 of the TL-serialized block with
// the real signature in place (NOT zeroed — that's the input to ED25519
// verify; the hash uses the actual signature bytes).
export async function computeBlockHash(block: Block): Promise<Uint8Array> {
  return sha256(serializeBlock(block));
}

// Look up a participant by raw 32-byte public key.
function findParticipant(state: GroupState, pubKey: Uint8Array): GroupParticipant | undefined {
  for(const p of state.participants) {
    if(constantTimeEqual(p.publicKey, pubKey)) return p;
  }
  return undefined;
}

// Resolve the public key that signed a block. If signaturePublicKey is set
// explicitly, that's the answer; otherwise (per the TL optimization) it's
// the first participant in the group_state's participants list.
function resolveSignerPublicKey(block: Block, state: GroupState): Uint8Array {
  if(block.signaturePublicKey) return block.signaturePublicKey;
  const first = state.participants[0];
  if(!first) {
    throw new BlockchainError('UNKNOWN_SIGNER',
      'block omits signature_public_key and group_state has no participants');
  }
  return first.publicKey;
}

// ===== Per-change authorization (ported from tdlib State::apply) =====
//
// The server is the adversary of an end-to-end protocol, so every change in a
// block MUST be checked against the permissions the signer holds in the PRIOR
// group state — we do NOT rely on "the server enforces them". Mirrors
// tde2e/td/e2e/Blockchain.cpp State::{get_permissions, set_group_state,
// clear_shared_key, set_shared_key, validate_group_state, validate_shared_key,
// validate_state}, with validate_state_hash=false: we don't keep the kv trie,
// so SetValue carries no client-side permission check, exactly as in tdlib.

// GroupParticipantFlags: AddUsers=1, RemoveUsers=2, SetValue=4 → AllPermissions=7.
const PERM_SET_VALUE = 1 << 2;
const PERM_ALL = PERM_ADD_USERS | PERM_REMOVE_USERS | PERM_SET_VALUE;

// The ephemeral predecessor of the zero block: no participants, all permissions
// — so the first signer (not yet a member) can self-authorize. tdlib apply() /
// create_from_block seed GroupParticipantFlags::AllPermissions (= PERM_ALL) here.
function zeroBlockPredecessorGroupState(): GroupState {
  return {participants: [], externalPermissions: PERM_ALL};
}

interface SignerPermissions {
  flags: number; // AddUsers/RemoveUsers/SetValue bits, masked to PERM_ALL
  isParticipant: boolean;
}

// tdlib GroupState::get_permissions: a participant inherits its stored flags
// (plus the implicit IsParticipant marker); a non-member signer inherits only
// external_permissions.
function getSignerPermissions(state: GroupState, signerPublicKey: Uint8Array): SignerPermissions {
  const participant = findParticipant(state, signerPublicKey);
  if(participant) {
    // Read the verbatim wire flags, not the two booleans. Since participants
    // round-trip `flags` unchanged, SetValue is a real bit a participant can
    // hold — deriving permissions from the booleans would silently drop it and
    // let a signer grant a permission it does not itself have.
    return {flags: participantFlags(participant) & PERM_ALL, isParticipant: true};
  }
  return {flags: state.externalPermissions & PERM_ALL, isParticipant: false};
}

function mayAddUsers(p: SignerPermissions): boolean {
  return (p.flags & PERM_ADD_USERS) !== 0;
}

function mayRemoveUsers(p: SignerPermissions): boolean {
  return (p.flags & PERM_REMOVE_USERS) !== 0;
}

// may_change_shared_key requires ACTUAL membership, not just external perms —
// an outside signer can never set the group key even if external_permissions
// grants add/remove.
function mayChangeSharedKey(p: SignerPermissions): boolean {
  return p.isParticipant && (mayAddUsers(p) || mayRemoveUsers(p));
}

// Participants are identified by the (user_id, public_key) PAIR — a key change
// is therefore a remove + add, exactly like tdlib's std::map key.
function participantMapKey(p: GroupParticipant): string {
  return `${p.userId}:${bytesToHex(p.publicKey)}`;
}

// tdlib State::validate_group_state — structural sanity (no permissions).
function validateGroupState(gs: GroupState): void {
  if((gs.externalPermissions & ~PERM_ALL) !== 0) {
    throw new BlockchainError('INVALID_GROUP_STATE', 'external_permissions has invalid bits');
  }
  const userIds = new Set<bigint>();
  const keys = new Set<string>();
  for(const p of gs.participants) {
    // tdlib Blockchain.cpp:340-343 — a participant carrying bits outside
    // AllPermissions is an invalid block, not a participant with extra powers.
    // Worth rejecting rather than masking: we round-trip `flags` verbatim now
    // (the signature is checked over a re-serialization), so an unknown bit we
    // accepted would be a bit we happily re-signed without knowing its meaning.
    if((participantFlags(p) & ~PERM_ALL_PARTICIPANT) !== 0) {
      throw new BlockchainError('INVALID_GROUP_STATE', 'participant flags have invalid bits');
    }

    // tweb hardening on top of tdlib, whose validate_group_state
    // (Blockchain.cpp:334) has no such check. The chain never ties a user_id
    // to an account: an outsider self-join carries whatever number its signer
    // picked, and the UI keys rows by PeerId — 0 is NULL_PEER_ID, which the
    // roster resolves to OURSELVES, and a negative id lands in chat space
    // (conferenceMembership.ts). Either way a key holder is shown as the wrong
    // party or not at all, which defeats the disclosure the roster
    // reconciliation exists for. No real user id is <= 0, so rejecting here
    // costs nothing on an honest chain.
    if(p.userId <= BigInt(0)) {
      throw new BlockchainError('INVALID_GROUP_STATE', 'participant user_id is not a positive user id');
    }

    userIds.add(p.userId);
    keys.add(bytesToHex(p.publicKey));
  }
  if(userIds.size !== gs.participants.length) {
    throw new BlockchainError('INVALID_GROUP_STATE', 'duplicate user_id');
  }
  if(keys.size !== gs.participants.length) {
    throw new BlockchainError('INVALID_GROUP_STATE', 'duplicate public_key');
  }
}

// tdlib State::set_group_state permission half (validate_group_state runs first).
function authorizeSetGroupState(oldGS: GroupState, newGS: GroupState, signer: SignerPermissions): void {
  if((~oldGS.externalPermissions & newGS.externalPermissions) !== 0) {
    throw new BlockchainError('NO_PERMISSIONS', 'cannot increase external_permissions');
  }

  // Compare the flags that are actually signed. Deriving only AddUsers and
  // RemoveUsers from the convenience booleans would make a preserved SetValue
  // bit invisible here, so tweb could accept a permission change tdlib treats
  // as one requiring authorization.
  const oldMap = new Map<string, number>();
  for(const p of oldGS.participants) oldMap.set(participantMapKey(p), participantFlags(p) & PERM_ALL);
  const newMap = new Map<string, number>();
  for(const p of newGS.participants) newMap.set(participantMapKey(p), participantFlags(p) & PERM_ALL);

  for(const key of oldMap.keys()) {
    if(!newMap.has(key) && !mayRemoveUsers(signer)) {
      throw new BlockchainError('NO_PERMISSIONS', 'signer cannot remove participants');
    }
  }

  let neededFlags = 0;
  for(const [key, flags] of newMap) {
    const oldFlags = oldMap.get(key);
    if(oldFlags === undefined) {
      if(!mayAddUsers(signer)) {
        throw new BlockchainError('NO_PERMISSIONS', 'signer cannot add participants');
      }
      neededFlags |= flags;
    } else if(flags !== oldFlags) {
      if(!mayAddUsers(signer) || !mayRemoveUsers(signer)) {
        throw new BlockchainError('NO_PERMISSIONS', 'signer cannot modify participant permissions');
      }
      neededFlags |= flags & ~oldFlags;
    }
  }

  if((neededFlags & ~(signer.flags & PERM_ALL)) !== 0) {
    throw new BlockchainError('NO_PERMISSIONS', 'signer cannot grant permissions it does not hold');
  }
}

// tweb hardening on top of tdlib. tdlib lets a signer that is NOT a member of
// the prior group state act on `external_permissions` alone
// (GroupState::get_permissions, Blockchain.cpp:71-78), and every conference is
// created with external add+remove (our zero block, tdesktop makeJoinBlock) —
// so under tdlib's rules an outsider block could eject members or inject keys
// for arbitrary user_ids, and the server is the party relaying it. The only
// block an official client ever signs from outside the group is its own join:
// Call::create_self_add_block (Call.cpp:597) and tdesktop's makeJoinBlock
// (tde2e_api.cpp:158) copy the prior state, drop the entries carrying the
// joiner's user_id (a stale key left by an earlier session) and append the
// joiner — external_permissions and everyone else verbatim. Pin an outsider's
// SetGroupState to exactly that shape. Members keep tdlib's rules, and the
// zero block (no prior members at all) is not subject to this.
function authorizeOutsiderSelfJoin(oldGS: GroupState, newGS: GroupState, signerPublicKey: Uint8Array): void {
  if(oldGS.externalPermissions !== newGS.externalPermissions) {
    throw new BlockchainError('NO_PERMISSIONS', 'outsider block must keep external_permissions');
  }

  const removed = new Map<string, GroupParticipant>();
  for(const p of oldGS.participants) removed.set(participantMapKey(p), p);
  let self: GroupParticipant | undefined;
  for(const p of newGS.participants) {
    const key = participantMapKey(p);
    const prior = removed.get(key);
    if(prior) {
      if(participantFlags(prior) !== participantFlags(p) || prior.version !== p.version) {
        throw new BlockchainError('NO_PERMISSIONS', 'outsider block must carry the other participants verbatim');
      }
      removed.delete(key);
      continue;
    }
    if(self || !constantTimeEqual(p.publicKey, signerPublicKey)) {
      throw new BlockchainError('NO_PERMISSIONS', 'outsider block may add nobody but its signer');
    }
    self = p;
  }
  if(!self) {
    throw new BlockchainError('NO_PERMISSIONS', 'outsider block must add its signer');
  }
  for(const p of removed.values()) {
    if(p.userId !== self.userId) {
      throw new BlockchainError('NO_PERMISSIONS', 'outsider block may remove nothing but its own stale entry');
    }
  }
}

// tdlib State::validate_shared_key — exactly one header per participant.
function validateSharedKey(sharedKey: SharedKey | undefined, gs: GroupState): void {
  if(!sharedKey) return; // empty/cleared shared key is valid
  if(sharedKey.destUserIds.length !== sharedKey.destHeaders.length) {
    throw new BlockchainError('INVALID_SHARED_KEY', 'dest_user_id / dest_header count mismatch');
  }
  if(sharedKey.destUserIds.length !== gs.participants.length) {
    throw new BlockchainError('INVALID_SHARED_KEY', 'dest user count != participant count');
  }
  const dest = new Set<bigint>(sharedKey.destUserIds);
  if(dest.size !== sharedKey.destUserIds.length) {
    throw new BlockchainError('INVALID_SHARED_KEY', 'duplicate dest user_id');
  }
  for(const p of gs.participants) {
    if(!dest.has(p.userId)) {
      throw new BlockchainError('INVALID_SHARED_KEY', 'participant missing from dest users');
    }
  }
}

// Apply a block to a state, producing the new state. Throws BlockchainError
// on any validation failure. The input state is NOT mutated.
//
// Order of checks matches blockchain.md and tdlib's apply algorithm:
//   1. height = state.height + 1
//   2. prev_block_hash == state.lastBlockHash
//   3. Ed25519 signature over block-with-signature-zeroed
//   4. Apply changes, enforcing per-change authorization against the signer's
//      permissions in the PRIOR group state
//   5. State proof matches the post-application state + structural validation
export async function applyBlock(
  state: ClientBlockchainState,
  block: Block
): Promise<ClientBlockchainState> {
  // 1. Height
  const expectedHeight = state.height + 1;
  if(block.height !== expectedHeight) {
    throw new BlockchainError(
      'HEIGHT_MISMATCH',
      `block height ${block.height} != expected ${expectedHeight}`
    );
  }

  // 2. Previous block hash
  if(!constantTimeEqual(block.prevBlockHash, state.lastBlockHash)) {
    throw new BlockchainError(
      'PREVIOUS_BLOCK_HASH_MISMATCH',
      `expected ${bytesToHex(state.lastBlockHash)}, got ${bytesToHex(block.prevBlockHash)}`
    );
  }

  // 3. Signature — first we need to know who signed.
  // For the zero block the signer is in block.signaturePublicKey OR in the
  // SetGroupState change of this very block (chicken-and-egg). The spec's
  // workaround: zero-block predecessor has external_permissions = ALL and
  // the signer's key must appear either in block.signaturePublicKey or be
  // recoverable from the first SetGroupState change.
  let signerPubKey: Uint8Array;
  if(state.height === HEIGHT_BEFORE_ZERO) {
    // Zero block: signer must be explicit (signaturePublicKey set), OR derive
    // from the new group state in changes.
    if(block.signaturePublicKey) {
      signerPubKey = block.signaturePublicKey;
    } else {
      const setGroup = block.changes.find((c) => c.kind === 'setGroupState');
      if(!setGroup || setGroup.kind !== 'setGroupState' || !setGroup.groupState.participants[0]) {
        throw new BlockchainError(
          'UNKNOWN_SIGNER',
          'zero block: cannot resolve signer (no signaturePublicKey and no participants in SetGroupState)'
        );
      }
      signerPubKey = setGroup.groupState.participants[0].publicKey;
    }
  } else {
    signerPubKey = resolveSignerPublicKey(block, state.groupState);
  }

  const toVerify = serializeBlockForSigning(block);
  if(!ed25519Verify(signerPubKey, toVerify, block.signature)) {
    throw new BlockchainError('INVALID_SIGNATURE', 'Ed25519 verify failed');
  }

  // 4. Apply changes — enforcing per-change authorization derived from the
  // PRIOR group state (tdlib State::apply_change). For the zero block the
  // predecessor is an ephemeral all-permissions state with no participants.
  let groupState: GroupState = block.height === 0 ?
    zeroBlockPredecessorGroupState() :
    state.groupState;
  let sharedKey: SharedKey | undefined = block.height === 0 ? undefined : state.sharedKey;
  let kvHash: Uint8Array = state.kvHash;
  let kvHashDirty = false;
  let hasSetValue = false;
  let hasGroupStateChange = false;
  let hasSharedKeyChange = false;
  // Outsider or member is decided once, by the state before the block: the
  // join makes the signer a member of the intermediate state, and a further
  // SetGroupState judged by that state would pass under member rules.
  const signerIsOutsider = block.height > 0 && !getSignerPermissions(state.groupState, signerPubKey).isParticipant;

  for(const change of block.changes) {
    switch(change.kind) {
      case 'noop':
        break;
      case 'setValue':
        // We don't maintain the full kv trie — flag that the state-proof
        // kv_hash MUST be present and is the only thing we can verify against.
        // Like tdlib with validate_state_hash=false, SetValue carries no
        // client-side permission check.
        hasSetValue = true;
        kvHashDirty = true;
        break;
      case 'setGroupState': {
        validateGroupState(change.groupState);
        const signer = getSignerPermissions(groupState, signerPubKey);
        authorizeSetGroupState(groupState, change.groupState, signer);
        if(signerIsOutsider) {
          if(hasGroupStateChange) {
            throw new BlockchainError('NO_PERMISSIONS', 'outsider block may change the group state only once');
          }
          authorizeOutsiderSelfJoin(groupState, change.groupState, signerPubKey);
        }
        hasGroupStateChange = true;
        groupState = change.groupState;
        // SetGroupState implicitly clears the shared key; tdlib requires
        // may_change_shared_key on the NEW state for that clear.
        if(!mayChangeSharedKey(getSignerPermissions(groupState, signerPubKey))) {
          throw new BlockchainError('NO_PERMISSIONS', 'signer cannot clear shared key');
        }
        sharedKey = undefined;
        break;
      }
      case 'setSharedKey': {
        hasSharedKeyChange = true;
        if(sharedKey !== undefined) {
          throw new BlockchainError('NO_PERMISSIONS', 'shared key already set (clear via setGroupState first)');
        }
        if(!mayChangeSharedKey(getSignerPermissions(groupState, signerPubKey))) {
          throw new BlockchainError('NO_PERMISSIONS', 'signer cannot set shared key');
        }
        validateSharedKey(change.sharedKey, groupState);
        sharedKey = change.sharedKey;
        break;
      }
    }
  }

  // 5. State proof validation. The proof carries kv_hash + (optionally)
  //   group_state + shared_key. The optionals are OMITTED when they're
  //   derivable from this block's changes — per blockchain.md.
  const proof = block.stateProof;

  // KV hash: when SetValue changes occurred, we trust the proof's kv_hash
  // and adopt it. Without dirty kv, the proof's hash must match prior state.
  if(kvHashDirty) {
    kvHash = new Uint8Array(proof.kvHash);
  } else if(!constantTimeEqual(proof.kvHash, kvHash)) {
    throw new BlockchainError(
      'INVALID_STATE_PROOF',
      'state-proof kv_hash diverges from prior state with no SetValue changes'
    );
  }

  // Group-state proof field (tdlib validate_state): MUST be omitted when a
  // SetGroupState change rebuilt it, MUST be present (and match) otherwise. A
  // malicious server that ships a redundant or mismatched group_state is
  // rejected here, not silently tolerated.
  if(hasGroupStateChange) {
    if(proof.groupState !== undefined) {
      throw new BlockchainError(
        'INVALID_STATE_PROOF',
        'group_state must be omitted from the proof when the block changes it'
      );
    }
  } else if(proof.groupState === undefined) {
    throw new BlockchainError(
      'INVALID_STATE_PROOF',
      'group_state must be present in the proof when the block does not change it'
    );
  } else if(!groupStatesEqual(proof.groupState, groupState)) {
    throw new BlockchainError(
      'INVALID_STATE_PROOF',
      'state-proof group_state does not match post-application group_state'
    );
  }

  // Shared-key proof field: omitted when a SetGroupState (clears it) or
  // SetSharedKey change is present; otherwise present and matching. tweb models
  // "no shared key" as undefined where tdlib uses an always-present empty
  // sentinel, so when the unchanged state genuinely has no key there is nothing
  // to carry and an omitted field is correct.
  const sharedKeyMustBeOmitted = hasGroupStateChange || hasSharedKeyChange;
  if(sharedKeyMustBeOmitted) {
    if(proof.sharedKey !== undefined) {
      throw new BlockchainError(
        'INVALID_STATE_PROOF',
        'shared_key must be omitted from the proof when the block changes it'
      );
    }
  } else if(proof.sharedKey !== undefined) {
    if(!sharedKey || !sharedKeysEqual(proof.sharedKey, sharedKey)) {
      throw new BlockchainError(
        'INVALID_STATE_PROOF',
        'state-proof shared_key does not match post-application shared_key'
      );
    }
  } else if(sharedKey !== undefined) {
    throw new BlockchainError(
      'INVALID_STATE_PROOF',
      'shared_key must be present in the proof when the block does not change it'
    );
  }

  // tdlib validate_state: a block must carry at least one SetValue or
  // SetGroupState change, and the resulting state must be structurally valid.
  if(!hasGroupStateChange && !hasSetValue) {
    throw new BlockchainError('NO_CHANGES', 'block has neither a SetValue nor a SetGroupState change');
  }
  validateGroupState(groupState);
  validateSharedKey(sharedKey, groupState);

  // Produce post-application state.
  const newLastBlockHash = await computeBlockHash(block);

  return {
    height: block.height,
    lastBlockHash: newLastBlockHash,
    groupState,
    sharedKey,
    kvHash
  };
}

// ===== Structural equality helpers =====

function groupStatesEqual(a: GroupState, b: GroupState): boolean {
  if(a.externalPermissions !== b.externalPermissions) return false;
  if(a.participants.length !== b.participants.length) return false;
  for(let i = 0; i < a.participants.length; i++) {
    const x = a.participants[i];
    const y = b.participants[i];
    if(x.userId !== y.userId) return false;
    if(x.version !== y.version) return false;
    // Compare the whole flags field, as tdlib's GroupParticipant::operator==
    // does (Blockchain.h:53-56). It subsumes the two booleans, and it is what
    // gets serialized — the proof's group_state is only ever COMPARED here, it
    // never passes through validateGroupState, so without this a proof could
    // carry arbitrary participant flags and still be accepted as matching.
    if(participantFlags(x) !== participantFlags(y)) return false;
    if(!constantTimeEqual(x.publicKey, y.publicKey)) return false;
  }
  return true;
}

function sharedKeysEqual(a: SharedKey, b: SharedKey): boolean {
  if(!constantTimeEqual(a.ek, b.ek)) return false;
  if(!constantTimeEqual(a.encryptedSharedKey, b.encryptedSharedKey)) return false;
  if(a.destUserIds.length !== b.destUserIds.length) return false;
  for(let i = 0; i < a.destUserIds.length; i++) {
    if(a.destUserIds[i] !== b.destUserIds[i]) return false;
    if(!constantTimeEqual(a.destHeaders[i], b.destHeaders[i])) return false;
  }
  return true;
}

// Re-export so callers don't need to import from tlTypes for the basic shape.

// ===== Block building =====
//
// Used by clients to construct outbound blocks: zero block (initiator), self-
// add block (joiner), and change-state block (admin updates). Mirrors tdlib's
// Blockchain::build_block + State::create_from_block algorithm.

// Hydrate ClientBlockchainState from a single block snapshot — the receive
// side of `Blockchain::create_from_block`. Used when we receive a "last
// block" from the server without prior history.
//
// Applies the block's changes to the empty-ephemeral state, then lets the
// state proof override any fields it carries (the proof omits them only when
// they're derivable from the changes themselves).
export async function hydrateStateFromBlock(block: Block): Promise<ClientBlockchainState> {
  // tdlib create_from_block rejects a negative height; without this a server
  // could seed state.height < 0 and skew every subsequent height check.
  if(block.height < 0) {
    throw new BlockchainError('HEIGHT_MISMATCH', `negative block height ${block.height}`);
  }
  let groupState: GroupState = block.height === 0 ?
    zeroBlockPredecessorGroupState() :
    {participants: [], externalPermissions: 0};
  let sharedKey: SharedKey | undefined;
  let hasSetValue = false;
  let hasGroupStateChange = false;
  let hasSharedKeyChange = false;

  for(const change of block.changes) {
    if(change.kind === 'setValue') {
      hasSetValue = true;
    } else if(change.kind === 'setGroupState') {
      groupState = change.groupState;
      sharedKey = undefined;
      hasGroupStateChange = true;
      hasSharedKeyChange = false;
    } else if(change.kind === 'setSharedKey') {
      sharedKey = change.sharedKey;
      hasSharedKeyChange = true;
    }
  }

  // tdlib validate_state checks this before the proof fields. A noop-only block
  // cannot advance the authenticated state, even if it carries complete proofs.
  if(!hasGroupStateChange && !hasSetValue) {
    throw new BlockchainError('NO_CHANGES', 'block has neither a SetValue nor a SetGroupState change');
  }

  // Same omitted-when-changed / present-when-not shape `applyBlock` enforces
  // (tdlib validate_state, reached from create_from_block). Hydration cannot
  // check per-change authorization — there is no prior chain to derive the
  // signer's permissions from — but it CAN insist the proof and the changes
  // tell the same story. Without this the proof silently overrode whatever the
  // changes produced, so a seed block could carry changes that look innocuous
  // and a proof that installs an entirely different group_state. This is the
  // block a joiner's whole access list is derived from, and every byte of it is
  // chosen by the server.
  if(hasGroupStateChange) {
    if(block.stateProof.groupState !== undefined) {
      throw new BlockchainError(
        'INVALID_STATE_PROOF',
        'group_state must be omitted from the proof when the block changes it'
      );
    }
  } else if(block.stateProof.groupState === undefined) {
    throw new BlockchainError(
      'INVALID_STATE_PROOF',
      'group_state must be present in the proof when the block does not change it'
    );
  } else {
    groupState = block.stateProof.groupState;
  }

  const sharedKeyMustBeOmitted = hasGroupStateChange || hasSharedKeyChange;
  if(sharedKeyMustBeOmitted) {
    if(block.stateProof.sharedKey !== undefined) {
      throw new BlockchainError(
        'INVALID_STATE_PROOF',
        'shared_key must be omitted from the proof when the block changes it'
      );
    }
  } else {
    if(block.stateProof.sharedKey === undefined) {
      throw new BlockchainError(
        'INVALID_STATE_PROOF',
        'shared_key must be present in the proof when the block does not change it'
      );
    }
    sharedKey = block.stateProof.sharedKey;
  }

  // Structural validation (tdlib create_from_block → validate_state). We can't
  // run per-change authorization here — hydration has no prior chain to derive
  // the signer's permissions from — so a hydrated tip is only as trustworthy as
  // the blocks subsequently applied on top of it (which ARE authorized) and the
  // emoji-fingerprint check; see notes/blockchain.md.
  validateGroupState(groupState);
  validateSharedKey(sharedKey, groupState);

  const blockHash = await computeBlockHash(block);
  return {
    height: block.height,
    lastBlockHash: blockHash,
    groupState,
    sharedKey,
    kvHash: new Uint8Array(block.stateProof.kvHash)
  };
}

// Produce the [SetGroupState, SetSharedKey] change pair that establishes a
// new group + freshly minted shared key encrypted to every participant.
// The raw 32-byte secret is returned for the caller's own records (the
// initiator already knows it; everyone else recovers it via ECDH).
export async function buildChangesForNewState(
  groupState: GroupState
): Promise<{changes: Change[]; rawGroupSharedKey: Uint8Array}> {
  if(groupState.participants.length === 0) {
    throw new Error('buildChangesForNewState: group must have at least one participant');
  }

  const ephemeral = ed25519GenerateKeyPair();
  const rawGroupSharedKey = randomBytes(32);
  const oneTimeSecret = randomBytes(32);

  const {output: encryptedSharedKey} = await encryptData(rawGroupSharedKey, oneTimeSecret);

  const destUserIds: bigint[] = [];
  const destHeaders: Uint8Array[] = [];
  for(const p of groupState.participants) {
    const sharedSecret = await computeSharedSecret(ephemeral.secretKey, p.publicKey);
    const header = await encryptHeader(oneTimeSecret, encryptedSharedKey, sharedSecret);
    destUserIds.push(p.userId);
    destHeaders.push(header);
  }

  const sharedKey: SharedKey = {
    ek: ephemeral.publicKey,
    encryptedSharedKey,
    destUserIds,
    destHeaders
  };

  return {
    changes: [
      {kind: 'setGroupState', groupState},
      {kind: 'setSharedKey', sharedKey}
    ],
    rawGroupSharedKey
  };
}

// Build a signed block on top of `state`. Wraps the apply-then-prove flow:
// compute the post-state, build a state proof that omits redundancy, sign.
//
// No authorization check is needed here: we author and sign this block, so by
// construction we are an authorized signer (applyBlock re-checks inbound blocks
// from everyone else). The signer is recorded explicitly via the block's
// signature_public_key field — easier than relying on group_state[0] when we're
// the zero-block author.
export async function buildBlock(
  state: ClientBlockchainState,
  changes: Change[],
  privateKey: PrivateKey
): Promise<Block> {
  if(state.height === 0x7fffffff) {
    throw new BlockchainError('HEIGHT_MISMATCH', 'cannot exceed int32 max height');
  }
  const height = state.height + 1;

  let groupState: GroupState = height === 0 ?
    zeroBlockPredecessorGroupState() :
    state.groupState;
  let sharedKey: SharedKey | undefined = state.sharedKey;
  let hasSetGroupState = false;
  let hasSetSharedKey = false;

  for(const change of changes) {
    switch(change.kind) {
      case 'noop':
      case 'setValue':
        break;
      case 'setGroupState':
        groupState = change.groupState;
        sharedKey = undefined;
        hasSetGroupState = true;
        break;
      case 'setSharedKey':
        sharedKey = change.sharedKey;
        hasSetSharedKey = true;
        break;
    }
  }

  // State proof omits group_state when it's already derivable from a
  // SetGroupState change (and that change also clears the shared_key, so we
  // omit sharedKey too in that case). SetSharedKey alone omits sharedKey.
  const stateProof: StateProof = {
    kvHash: new Uint8Array(state.kvHash),
    groupState: hasSetGroupState ? undefined : groupState,
    sharedKey: (hasSetGroupState || hasSetSharedKey) ? undefined : sharedKey
  };

  // Validate what we are about to sign. tdlib's build_block re-applies every
  // change and runs validate_state before signing (Blockchain.cpp:607-658); it
  // does so with permissions=AllPermissions, so the authorization half is a
  // no-op there and the structural half is the part that matters. We had
  // neither, on both live authoring paths — the join block and the `only_left`
  // prune block, whose group_state is derived from server-supplied input. A
  // malformed state signed here is a block every peer rejects, and since it is
  // signed by us it is our call that breaks.
  validateGroupState(groupState);
  validateSharedKey(sharedKey, groupState);

  const unsigned: Block = {
    signature: new Uint8Array(64),
    prevBlockHash: new Uint8Array(state.lastBlockHash),
    changes,
    height,
    stateProof,
    signaturePublicKey: new Uint8Array(privateKey.publicKeyBytes)
  };

  const toSign = serializeBlockForSigning(unsigned);
  const signature = privateKey.sign(toSign);
  return {...unsigned, signature};
}
