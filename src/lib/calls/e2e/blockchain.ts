/* Validates and applies blocks received from the server. There is no full kv trie (server-only): the state proof's kv_hash is trusted after verifying signature + height + prev_hash + the canonical state proof fields. Spec: src/lib/calls/e2e/notes/blockchain.md + Encryption.md; reference tdlib/tde2e/td/e2e/Blockchain.{cpp,h} */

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

const ZERO_HASH = new Uint8Array(32);

const HEIGHT_BEFORE_ZERO = -1;

// Empty trie root hash = SHA-256 of int32(TrieNodeType::Empty=0): the server REJECTS the zero block (CONF_WRITE_CHAIN_INVALID) if state_proof.kv_hash differs - 32 zero bytes is wrong (tdlib Trie.cpp:93).
const EMPTY_TRIE_ROOT_HASH = new Uint8Array([
  0xdf, 0x3f, 0x61, 0x98, 0x04, 0xa9, 0x2f, 0xdb,
  0x40, 0x57, 0x19, 0x2d, 0xc4, 0x3d, 0xd7, 0x48,
  0xea, 0x77, 0x8a, 0xdc, 0x52, 0xbc, 0x49, 0x8c,
  0xe8, 0x05, 0x24, 0xc0, 0x14, 0xb8, 0x11, 0x19
]);

export interface ClientBlockchainState {
  height: number;
  lastBlockHash: Uint8Array;
  groupState: GroupState;
  sharedKey: SharedKey | undefined;
  kvHash: Uint8Array;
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

// The real signature stays in place (NOT zeroed: that is the ED25519 verify input).
export async function computeBlockHash(block: Block): Promise<Uint8Array> {
  return sha256(serializeBlock(block));
}

function findParticipant(state: GroupState, pubKey: Uint8Array): GroupParticipant | undefined {
  for(const p of state.participants) {
    if(constantTimeEqual(p.publicKey, pubKey)) return p;
  }
  return undefined;
}

function resolveSignerPublicKey(block: Block, state: GroupState): Uint8Array {
  if(block.signaturePublicKey) return block.signaturePublicKey;
  // The wire can omit the signing key when it equals the first participant's key.
  const first = state.participants[0];
  if(!first) {
    throw new BlockchainError('UNKNOWN_SIGNER',
      'block omits signature_public_key and group_state has no participants');
  }
  return first.publicKey;
}

// The server is the adversary of an end-to-end protocol: every change MUST be checked against the permissions the signer holds in the PRIOR group state. Mirrors tdlib State::apply with validate_state_hash=false (no kv trie, so SetValue carries no client-side permission check, as in tdlib).

const PERM_SET_VALUE = 1 << 2;
const PERM_ALL = PERM_ADD_USERS | PERM_REMOVE_USERS | PERM_SET_VALUE;

// The ephemeral predecessor of the zero block: no participants, all permissions, so the first signer (not yet a member) can self-authorize.
function zeroBlockPredecessorGroupState(): GroupState {
  return {participants: [], externalPermissions: PERM_ALL};
}

interface SignerPermissions {
  flags: number;
  isParticipant: boolean;
}

function getSignerPermissions(state: GroupState, signerPublicKey: Uint8Array): SignerPermissions {
  const participant = findParticipant(state, signerPublicKey);
  if(participant) {
    // Read the verbatim wire flags, not the two booleans: SetValue is a real bit a participant can hold, and deriving permissions from the booleans would let a signer grant a permission it does not itself have.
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

// may_change_shared_key requires ACTUAL membership: an outsider can never set the group key even if external_permissions grants add/remove.
function mayChangeSharedKey(p: SignerPermissions): boolean {
  return p.isParticipant && (mayAddUsers(p) || mayRemoveUsers(p));
}

// Participants are identified by the (user_id, public_key) PAIR: a key change is a remove + add, as with tdlib's std::map key.
function participantMapKey(p: GroupParticipant): string {
  return `${p.userId}:${bytesToHex(p.publicKey)}`;
}

function validateGroupState(gs: GroupState): void {
  if((gs.externalPermissions & ~PERM_ALL) !== 0) {
    throw new BlockchainError('INVALID_GROUP_STATE', 'external_permissions has invalid bits');
  }
  const userIds = new Set<bigint>();
  const keys = new Set<string>();
  for(const p of gs.participants) {
    // A participant carrying bits outside AllPermissions is an invalid block, not one with extra powers (tdlib Blockchain.cpp:340): rejected rather than masked, since `flags` are round-tripped verbatim and re-signed.
    if((participantFlags(p) & ~PERM_ALL_PARTICIPANT) !== 0) {
      throw new BlockchainError('INVALID_GROUP_STATE', 'participant flags have invalid bits');
    }

    // tweb hardening on top of tdlib: the chain never ties a user_id to an account, and the UI keys rows by PeerId - 0 is NULL_PEER_ID (resolves to OURSELVES) and a negative id lands in chat space (conferenceMembership.ts), so a key holder would be shown as the wrong party or not at all. No real user id is <= 0.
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

function authorizeSetGroupState(oldGS: GroupState, newGS: GroupState, signer: SignerPermissions): void {
  if((~oldGS.externalPermissions & newGS.externalPermissions) !== 0) {
    throw new BlockchainError('NO_PERMISSIONS', 'cannot increase external_permissions');
  }

  // Compare the flags that are actually signed: deriving only AddUsers and RemoveUsers from the booleans would make a preserved SetValue bit invisible, so a permission change tdlib requires authorization for could be accepted.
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

// tweb hardening on top of tdlib, which lets a non-member signer act on `external_permissions` alone, and every conference is created with external add+remove - so an outsider block could eject members or inject keys, relayed by the server. The only block an official client signs from outside the group is its own join (create_self_add_block, makeJoinBlock): the prior state minus entries carrying the joiner's user_id, plus the joiner, everything else verbatim. An outsider's SetGroupState is pinned to exactly that shape; members keep tdlib's rules, and the zero block is exempt.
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

function validateSharedKey(sharedKey: SharedKey | undefined, gs: GroupState): void {
  if(!sharedKey) return;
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

// Throws BlockchainError on any validation failure; the input state is NOT mutated. Order of checks as in blockchain.md and tdlib: height, prev_block_hash, signature, changes (authorized against the signer's permissions in the PRIOR group state), state proof.
export async function applyBlock(
  state: ClientBlockchainState,
  block: Block
): Promise<ClientBlockchainState> {
  const expectedHeight = state.height + 1;
  if(block.height !== expectedHeight) {
    throw new BlockchainError(
      'HEIGHT_MISMATCH',
      `block height ${block.height} != expected ${expectedHeight}`
    );
  }

  if(!constantTimeEqual(block.prevBlockHash, state.lastBlockHash)) {
    throw new BlockchainError(
      'PREVIOUS_BLOCK_HASH_MISMATCH',
      `expected ${bytesToHex(state.lastBlockHash)}, got ${bytesToHex(block.prevBlockHash)}`
    );
  }

  // Signature: for the zero block the signer's key is in block.signaturePublicKey or recoverable from this block's first SetGroupState change (chicken-and-egg).
  let signerPubKey: Uint8Array;
  if(state.height === HEIGHT_BEFORE_ZERO) {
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

  let groupState: GroupState = block.height === 0 ?
    zeroBlockPredecessorGroupState() :
    state.groupState;
  let sharedKey: SharedKey | undefined = block.height === 0 ? undefined : state.sharedKey;
  let kvHash: Uint8Array = state.kvHash;
  let kvHashDirty = false;
  let hasSetValue = false;
  let hasGroupStateChange = false;
  let hasSharedKeyChange = false;
  // Outsider or member is decided once, by the state before the block: the join makes the signer a member of the intermediate state, and a further SetGroupState judged by that state would pass under member rules.
  const signerIsOutsider = block.height > 0 && !getSignerPermissions(state.groupState, signerPubKey).isParticipant;

  for(const change of block.changes) {
    switch(change.kind) {
      case 'noop':
        break;
      case 'setValue':
        // The state-proof kv_hash MUST be present and is all we can verify against: SetValue carries no client-side permission check (no kv trie).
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

  // The proof carries kv_hash and optionally group_state and shared_key, omitted when derivable from this block's changes.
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

  // MUST be omitted when a SetGroupState change rebuilt it and present (and matching) otherwise: a redundant or mismatched group_state is rejected, not tolerated.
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

  // Omitted when a SetGroupState (clears it) or SetSharedKey change is present, otherwise present and matching. tweb models "no shared key" as undefined where tdlib uses an always-present empty sentinel, so an omitted field is correct when the unchanged state has no key.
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

  if(!hasGroupStateChange && !hasSetValue) {
    throw new BlockchainError('NO_CHANGES', 'block has neither a SetValue nor a SetGroupState change');
  }
  validateGroupState(groupState);
  validateSharedKey(sharedKey, groupState);

  const newLastBlockHash = await computeBlockHash(block);

  return {
    height: block.height,
    lastBlockHash: newLastBlockHash,
    groupState,
    sharedKey,
    kvHash
  };
}

function groupStatesEqual(a: GroupState, b: GroupState): boolean {
  if(a.externalPermissions !== b.externalPermissions) return false;
  if(a.participants.length !== b.participants.length) return false;
  for(let i = 0; i < a.participants.length; i++) {
    const x = a.participants[i];
    const y = b.participants[i];
    if(x.userId !== y.userId) return false;
    if(x.version !== y.version) return false;
    // Compare the whole flags field (tdlib GroupParticipant::operator==): the proof's group_state is only COMPARED here and never passes through validateGroupState, so without this a proof could carry arbitrary participant flags and still match.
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

// Hydrates state from a single block (`Blockchain::create_from_block`): its changes are applied to the empty-ephemeral state, then the state proof overrides any fields it carries.
export async function hydrateStateFromBlock(block: Block): Promise<ClientBlockchainState> {
  // tdlib create_from_block rejects a negative height: otherwise a server could seed state.height < 0 and skew every height check.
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

  // tdlib validate_state checks this before the proof fields: a noop-only block cannot advance the authenticated state even with complete proofs.
  if(!hasGroupStateChange && !hasSetValue) {
    throw new BlockchainError('NO_CHANGES', 'block has neither a SetValue nor a SetGroupState change');
  }

  // Same omitted-when-changed / present-when-not shape as `applyBlock`. Hydration cannot check per-change authorization (no prior chain) but can insist the proof and the changes tell the same story: otherwise the proof would silently override the changes and install an entirely different group_state in the block a joiner's whole access list is derived from, every byte of it chosen by the server.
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

  // Per-change authorization cannot run here (no prior chain), so a hydrated tip is only as trustworthy as the blocks applied on top of it and the emoji-fingerprint check (notes/blockchain.md).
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

// The raw 32-byte secret is returned for the caller's own records (the initiator already knows it; everyone else recovers it via ECDH).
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

// No authorization check here: we author and sign, so we are an authorized signer by construction (applyBlock re-checks inbound blocks). The signer is recorded explicitly via signature_public_key, which beats relying on group_state[0] for the zero-block author.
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

  // The proof omits group_state when a SetGroupState change derives it (that change also clears the shared_key, so it is omitted too); SetSharedKey alone omits sharedKey.
  const stateProof: StateProof = {
    kvHash: new Uint8Array(state.kvHash),
    groupState: hasSetGroupState ? undefined : groupState,
    sharedKey: (hasSetGroupState || hasSetSharedKey) ? undefined : sharedKey
  };

  // Validate what we are about to sign: tdlib's build_block re-applies every change and runs validate_state before signing (Blockchain.cpp:607-658). A malformed state signed here is a block every peer rejects, and since we signed it, it is our call that breaks - which matters on the join block and the `only_left` prune block, whose group_state is derived from server-supplied input.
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
