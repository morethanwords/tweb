/*
 * TdE2E call state machine (tdlib/tde2e/td/e2e/Call.{cpp,h}): per-frame encrypt/decrypt over the SFU media, keyed by a
 * `group_shared_key` derived from the latest blockchain block. Packet wire layout:
 *   unencrypted_prefix | header_a (int32 head = epochs_n & 0xff, epoch_hash[0..N-1]) | header_b (encrypted_header[0..N-1], 32B each)
 *   | encrypted_payload (AES-CBC of {channel_id, seqno, data}) | signature (64B Ed25519 over magic2 || large_msg_id)
 *   | trailer (LE uint32 = unencrypted_prefix length)
 */

import {
  applyBlock,
  buildBlock,
  buildChangesForNewState,
  ClientBlockchainState,
  computeBlockHash,
  createInitialState,
  hydrateStateFromBlock
} from './blockchain';
import {
  bytesToHex,
  concatBytes,
  constantTimeEqual,
  ed25519Verify,
  hmacSha512,
  int32LeToBytes,
  randomBytes
} from './crypto';
import {VerificationChain, VerificationStateSnapshot} from './emoji';
import {pruneGroupState} from './conferenceMembership';
import createSerializedQueue from '@helpers/createSerializedQueue';
import forgetFailedRequest from '@helpers/forgetFailedRequest';
import {
  decryptData,
  decryptHeader,
  decryptHeaderWithKey,
  encryptData,
  encryptHeaderWithKey,
  importHeaderKey
} from './messageEncryption';
import {PrivateKey, PublicKey} from './keys';
import {localToServer, serverToLocal, TLReader, TLWriter} from './tl';
import {
  decodeBlock,
  decodeGroupBroadcast,
  GroupBroadcast,
  GroupParticipant,
  GroupState,
  serializeBlock,
  SharedKey
} from './tlTypes';

// 4-byte domain-separation prefixes (NOT TL constructor tags) for `e2e.callPacket` and `e2e.callPacketLargeMsgId`: CRC32 of the normalized declaration.
const MAGIC_CALL_PACKET = 0x40a6bee9;
const MAGIC_CALL_PACKET_LARGE_MSG_ID = 0x1ce56c2d;

// Per spec: keep at most 15 active epochs and reject packets referencing more in header_a.
export const MAX_ACTIVE_EPOCHS = 15;

// Replay window per (sender, channel) as tdlib CallEncryption::check_not_seen / mark_as_seen (Call.cpp:477-499): the last REPLAY_WINDOW_SIZE seqnos; older or already seen is rejected.
const REPLAY_WINDOW_SIZE = 1024;

function validateChannelId(channelId: number): void {
  if(channelId < 0 || channelId > 1023) {
    throw new Error(`invalid channel_id ${channelId} (must be 0..1023)`);
  }
}

function magicBytes(magic: number): Uint8Array {
  const w = new TLWriter();
  w.uint32(magic >>> 0);
  return w.finish();
}

const MAGIC_CALL_PACKET_BYTES = magicBytes(MAGIC_CALL_PACKET);
const MAGIC_CALL_PACKET_LARGE_MSG_ID_BYTES = magicBytes(MAGIC_CALL_PACKET_LARGE_MSG_ID);

// One entry per block that introduced a (new or replayed) shared key; the sender lists all active epochs in header_a so receivers with old or new state can decrypt during the transition.

export interface ActiveEpoch {
  height: number;
  epochHash: Uint8Array;
  groupSharedKey: Uint8Array;
  // Verify a frame against its epoch's participant keys because the current roster may already have changed.
  participantKeysByUserId: Map<string, PublicKey>;
  // `groupSharedKey`'s header key, filled by epochHeaderKey on first use: every frame under this epoch needs the same one.
  headerKey?: Promise<CryptoKey>;
}

function epochHeaderKey(epoch: ActiveEpoch): Promise<CryptoKey> {
  if(!epoch.headerKey) {
    // A failed derivation must not stick to the epoch: the next frame retries.
    epoch.headerKey = forgetFailedRequest(importHeaderKey(epoch.groupSharedKey), () => epoch.headerKey, () => epoch.headerKey = undefined);
  }
  return epoch.headerKey;
}

// tdlib GroupState::version() (Blockchain.cpp:42-51): the minimum of all participants' versions, clamped to [0,255]; an empty group is 0. Gates the v1+ HMAC mixing below. NOT the per-frame packet `version` field in decryptPacket.
export function groupStateVersion(groupState: GroupState): number {
  const {participants} = groupState;
  if(!participants.length) return 0;
  let version = participants[0].version;
  for(const p of participants) version = Math.min(version, p.version);
  return Math.max(0, Math.min(255, version));
}

export async function deriveGroupSharedKey(
  ourUserId: bigint,
  ourPrivateKey: PrivateKey,
  sharedKey: SharedKey,
  blockHash: Uint8Array,
  v1OrLater = true
): Promise<Uint8Array> {
  const myIndex = sharedKey.destUserIds.findIndex((id) => id === ourUserId);
  if(myIndex === -1) {
    throw new Error(`our user_id ${ourUserId} not in shared-key recipients`);
  }
  const ourHeader = sharedKey.destHeaders[myIndex];
  if(ourHeader.length !== 32) {
    throw new Error(`destHeader[${myIndex}] must be 32 bytes, got ${ourHeader.length}`);
  }

  // Both sides convert the Ed25519 keys (tdlib stores the sender's ephemeral Ed25519 public key in `ek`) to Curve25519 and run X25519 + HMAC mixing.
  const sharedSecret = await ourPrivateKey.ecdh(new PublicKey(sharedKey.ek));

  const oneTimeSecret = await decryptHeader(ourHeader, sharedKey.encryptedSharedKey, sharedSecret);

  const {output: rawGroupSharedKey} = await decryptData(sharedKey.encryptedSharedKey, oneTimeSecret);
  if(rawGroupSharedKey.length !== 32) {
    throw new Error(`raw_group_shared_key must be 32 bytes, got ${rawGroupSharedKey.length}`);
  }

  if(!v1OrLater) return rawGroupSharedKey;

  const mixed = await hmacSha512(rawGroupSharedKey, blockHash);
  return mixed.subarray(0, 32);
}

export interface EncryptPacketOptions {
  channelId: number;
  data: Uint8Array;
  // The unencrypted prefix (e.g. RTP header) is NOT encrypted but IS authenticated (HMAC input).
  unencryptedPrefixLength: number;
  epochs: ActiveEpoch[];
  privateKey: PrivateKey;
  // Strictly increasing per (this sender, channel_id); the caller increments.
  seqno: number;
  oneTimeSecret?: Uint8Array;
}

export async function encryptPacket(opts: EncryptPacketOptions): Promise<Uint8Array> {
  validateChannelId(opts.channelId);
  if(opts.epochs.length === 0) throw new Error('encryptPacket: no active epochs');
  if(opts.epochs.length > MAX_ACTIVE_EPOCHS) {
    throw new Error(`encryptPacket: too many epochs (${opts.epochs.length})`);
  }
  if(opts.unencryptedPrefixLength > opts.data.length) {
    throw new Error('encryptPacket: unencrypted prefix exceeds data');
  }
  if(opts.unencryptedPrefixLength >= (1 << 16)) {
    throw new Error('encryptPacket: unencrypted prefix too large for trailer encoding');
  }
  if(opts.seqno < 0 || opts.seqno > 0xffffffff) {
    throw new Error(`encryptPacket: invalid seqno ${opts.seqno}`);
  }

  const unencryptedPrefix = opts.data.subarray(0, opts.unencryptedPrefixLength);
  const plaintext = opts.data.subarray(opts.unencryptedPrefixLength);
  const epochsN = opts.epochs.length;

  const headerA = concatBytes(int32LeToBytes(epochsN), ...opts.epochs.map((e) => e.epochHash));

  const payload = concatBytes(int32LeToBytes(opts.channelId), int32LeToBytes(opts.seqno), plaintext);

  const oneTimeSecret = opts.oneTimeSecret || randomBytes(32);

  const extraData = concatBytes(MAGIC_CALL_PACKET_BYTES, headerA, unencryptedPrefix);
  const {output: encryptedPayload, largeMsgId} = await encryptData(payload, oneTimeSecret, extraData);

  // Signed over (magic2 || large_msg_id), NOT over the encrypted bytes (notes/call.md gotcha #3).
  const signature = opts.privateKey.sign(concatBytes(MAGIC_CALL_PACKET_LARGE_MSG_ID_BYTES, largeMsgId));

  const headerBOffset = unencryptedPrefix.length + headerA.length;
  const packetOffset = headerBOffset + 32 * epochsN;
  const packetEnd = packetOffset + encryptedPayload.length + signature.length;
  const out = new Uint8Array(packetEnd + 4);
  out.set(unencryptedPrefix);
  out.set(headerA, unencryptedPrefix.length);
  out.set(encryptedPayload, packetOffset);
  out.set(signature, packetOffset + encryptedPayload.length);
  out.set(int32LeToBytes(opts.unencryptedPrefixLength), packetEnd);
  const encryptedPacket = out.subarray(packetOffset, packetEnd);

  // The slots do not depend on each other, so they are sealed concurrently.
  const headerB = await Promise.all(opts.epochs.map(async(epoch) =>
    encryptHeaderWithKey(oneTimeSecret, encryptedPacket, await epochHeaderKey(epoch))
  ));
  headerB.forEach((enc, i) => {
    if(enc.length !== 32) throw new Error(`encryptHeader produced ${enc.length} bytes, expected 32`);
    out.set(enc, headerBOffset + 32 * i);
  });

  return out;
}

export interface DecryptedPacket {
  data: Uint8Array;
  channelId: number;
  seqno: number;
  epochHash: Uint8Array;
}

export interface DecryptPacketOptions {
  packet: Uint8Array;
  fromUserId: bigint;
  // Packets we encrypted must never be decrypted (the SFU echoes our own frames back).
  selfUserId?: bigint;
  epochs: ActiveEpoch[];
  replayState?: ReplayState;
}

interface ReplayWindow {
  sender: string;
  seen: Set<number>;
  max: number;
}

export class ReplayState {
  private readonly windows = new Map<string, ReplayWindow>();

  public checkAndMark(senderPub: PublicKey, channelId: number, seqno: number): void {
    const sender = bytesToHex(senderPub.bytes);
    const key = `${sender}:${channelId}`;
    const window = this.windows.get(key);
    if(!window) {
      this.windows.set(key, {sender, seen: new Set([seqno]), max: seqno});
      return;
    }
    // tdlib erases every seqno at or below `max - 1024` and rejects anything below the oldest survivor; on a dense stream that survivor sits on this bound.
    const oldest = window.max - REPLAY_WINDOW_SIZE;
    if(seqno <= oldest) throw new Error(`replay: seqno ${seqno} older than window (max ${window.max})`);
    if(window.seen.has(seqno)) throw new Error(`replay: seqno ${seqno} already seen`);
    window.seen.add(seqno);
    if(seqno <= window.max) return;
    // The seqnos that just fell out are exactly those in (old bound, new bound]: a steady stream pays one delete per frame instead of a sort of the whole window.
    if(seqno - window.max >= REPLAY_WINDOW_SIZE) {
      window.seen.clear();
      window.seen.add(seqno);
    } else {
      for(let s = oldest + 1; s <= seqno - REPLAY_WINDOW_SIZE; s++) window.seen.delete(s);
    }
    window.max = seqno;
  }

  public has(senderPub: PublicKey, channelId: number): boolean {
    return this.windows.has(`${bytesToHex(senderPub.bytes)}:${channelId}`);
  }

  // Run when an epoch is forgotten: a sender in no active epoch cannot produce a frame we would decrypt, so its windows would be dead weight in a long call.
  public retainSenders(activeSenders: Set<string>): void {
    for(const [key, window] of this.windows) {
      if(!activeSenders.has(window.sender)) this.windows.delete(key);
    }
  }
}

// Old epochs remain usable this long after a new block arrives, covering the transition where participants haven't all synced.
const FORGET_EPOCH_DELAY_MS = 10_000;

// Verification broadcasts (emoji commit/reveal) for a block not yet applied are buffered and replayed once the chain catches up (tdlib delayed_broadcasts_). They cannot be authenticated before the block is applied, so the bound is structural: one commit and one reveal per (height, sender), heights within a short horizon, eviction once the total is hit. What does not fit is CONSUMED AND DROPPED, since the indexed subchain cursor must always advance: parking it on a refused item re-delivered the same far-future commit on every poll and the emoji fingerprint never completed.
const MAX_DELAYED_FUTURE_HEIGHTS = 16;
// Allow 200 commits and 200 reveals because a full round can arrive before its block.
const MAX_DELAYED_BROADCASTS = 400;

export type InboundMessageDisposition = 'consumed' | 'dropped';

interface EpochCleanupEntry {
  epochHash: Uint8Array;
  forgetAt: number;
}

export class CallError extends Error {
  constructor(public readonly code: CallErrorCode, message: string) {
    super(`${code}: ${message}`);
    this.name = 'CallError';
  }
}

export type CallErrorCode =
  | 'CALL_FAILED'
  | 'NOT_PARTICIPANT'
  | 'WRONG_USER_ID'
  | 'NO_SHARED_KEY'
  | 'NO_EPOCHS'
  | 'SEQNO_OVERFLOW'
  | 'SELF_PACKET';

export class E2eCall {
  private status: Error | null = null;
  private state: ClientBlockchainState;
  private epochs: ActiveEpoch[] = [];
  private epochsToForget: EpochCleanupEntry[] = [];
  private seqnoByChannel: Map<number, number> = new Map();
  private readonly replayState = new ReplayState();
  private verification: VerificationChain | undefined;
  private readonly delayedBroadcasts = new Map<number, GroupBroadcast[]>();
  private readonly now: () => number;
  // Serialises the mutating entry points: each is a read-modify-write over `state`/`epochs`/`verification` with crypto awaits in the middle, and the two chain-delivery paths (the fire-and-forget `updateGroupCallChainBlocks` push and the 1.5s poll) race. tdlib takes a per-Call mutex in `call_apply_block`; this lives on the object so the invariant holds for every caller, tests included.
  private opQueue = createSerializedQueue();

  private constructor(
    public readonly userId: bigint,
    private readonly privateKey: PrivateKey,
    initialState: ClientBlockchainState,
    now: () => number
  ) {
    this.state = initialState;
    this.now = now;
  }

  // Returns LOCAL-format bytes (magic 0x639a3db6): client→server requests carry the local form, while `updateGroupCallChainBlocks` deliveries use the +1 server form (`serverToLocal` on the way back). Confirmed by a tdesktop MTP log: outbound `block` starts with `B6 3D 9A 63`.
  public static async createZeroBlock(
    privateKey: PrivateKey,
    groupState: GroupState
  ): Promise<Uint8Array> {
    const {changes} = await buildChangesForNewState(groupState);
    const block = await buildBlock(createInitialState(), changes, privateKey);
    return serializeBlock(block);
  }

  public static async createSelfAddBlock(
    privateKey: PrivateKey,
    previousBlockServer: Uint8Array,
    self: GroupParticipant
  ): Promise<Uint8Array> {
    if(!constantTimeEqual(self.publicKey, privateKey.publicKeyBytes)) {
      throw new CallError('NOT_PARTICIPANT', 'self-add public key does not match the signing key');
    }
    const previousBlock = decodeBlock(new TLReader(serverToLocal(previousBlockServer)));
    const priorState = await hydrateStateFromBlock(previousBlock);

    const remaining = priorState.groupState.participants.filter((p) => p.userId !== self.userId);
    const newGroupState: GroupState = {
      participants: [...remaining, self],
      externalPermissions: priorState.groupState.externalPermissions
    };
    const {changes} = await buildChangesForNewState(newGroupState);
    const block = await buildBlock(priorState, changes, privateKey);
    return serializeBlock(block);
  }

  public static async create(
    userId: bigint,
    privateKey: PrivateKey,
    lastBlockServer: Uint8Array,
    // Grace periods are durations, not civil timestamps: performance.now() is monotonic and unaffected by wall-clock corrections.
    now: () => number = () => performance.now()
  ): Promise<E2eCall> {
    const state = await E2eCall.hydrateForSelf(userId, privateKey, lastBlockServer);

    const call = new E2eCall(userId, privateKey, state, now);
    await call.updateGroupSharedKey();
    await call.startVerification();
    return call;
  }

  private static async hydrateForSelf(
    userId: bigint,
    privateKey: PrivateKey,
    blockBytes: Uint8Array
  ): Promise<ClientBlockchainState> {
    const lastBlock = decodeBlock(new TLReader(serverToLocal(blockBytes)));
    const state = await hydrateStateFromBlock(lastBlock);

    const participant = state.groupState.participants.find((p) =>
      constantTimeEqual(p.publicKey, privateKey.publicKeyBytes)
    );
    if(!participant) {
      throw new CallError('NOT_PARTICIPANT', 'our public key is not in group_state');
    }
    if(participant.userId !== userId) {
      throw new CallError(
        'WRONG_USER_ID',
        `participant user_id ${participant.userId} != our ${userId}`
      );
    }

    return state;
  }

  public getHeight(): number {
    this.checkStatus();
    return this.state.height;
  }

  public getGroupState(): GroupState {
    this.checkStatus();
    return this.state.groupState;
  }

  public getLastBlockHash(): Uint8Array {
    this.checkStatus();
    return new Uint8Array(this.state.lastBlockHash);
  }

  public getStatus(): Error | null {
    return this.status;
  }

  // Idempotent: both delivery paths feed this method and the server echoes back blocks WE submitted, sometimes as a BATCH replay, so blocks below our height and the exact chain tip (hash match) are skipped rather than rejected by `applyBlock` as a fatal HEIGHT_MISMATCH that would drop us from the call. A genuine forward gap (height > ours + 1) still fails the call.
  public applyBlockBytes(serverBlock: Uint8Array): Promise<void> {
    return this.enqueue(() => this.applyBlockBytesLocked(serverBlock));
  }

  // The queue never rejects, so one failed block cannot wedge the ones behind it; the caller still sees `fn`'s own rejection.
  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    return this.opQueue.enqueue(fn);
  }

  private async applyBlockBytesLocked(serverBlock: Uint8Array): Promise<void> {
    this.checkStatus();
    try {
      const block = decodeBlock(new TLReader(serverToLocal(serverBlock)));
      // Strictly below our tip: already applied (the tip-only hash check below misses the OLDER blocks of a replayed batch).
      if(block.height < this.state.height) {
        return;
      }
      const blockHash = await computeBlockHash(block);
      if(constantTimeEqual(blockHash, this.state.lastBlockHash)) {
        return;
      }
      this.state = await applyBlock(this.state, block);
      await this.updateGroupSharedKey();
      await this.startVerification();
    } catch(e) {
      this.status = e as Error;
      throw e;
    }
  }

  // Built against the state current when this reaches the call queue: the main thread supplies identities, not a GroupState snapshot, since a queued applyBlock may have changed the peers.
  public buildRemoveParticipantsBlock(userIds: bigint[]): Promise<{
    block: Uint8Array;
    removedUserIds: bigint[];
  } | undefined> {
    return this.enqueue(async() => {
      this.checkStatus();
      const currentState = this.state;
      const currentIds = new Set(currentState.groupState.participants.map(({userId}) => userId));
      const seen = new Set<bigint>();
      const removedUserIds = userIds.filter((userId) => {
        if(userId === this.userId || seen.has(userId) || !currentIds.has(userId)) return false;
        seen.add(userId);
        return true;
      });
      if(!removedUserIds.length) return;

      const newGroupState = pruneGroupState(currentState.groupState, removedUserIds);
      const {changes} = await buildChangesForNewState(newGroupState);
      const block = await buildBlock(currentState, changes, this.privateKey);
      return {block: serializeBlock(block), removedUserIds};
    });
  }

  /** Replaces the blockchain/epoch/verification anchor after a server-accepted rejoin, retaining the worker-owned private key and packet sequence counters. The input is the exact LOCAL-format self-add proposal the server accepted (serverToLocal tolerates local bytes) */
  public reanchor(acceptedLocalBlock: Uint8Array): Promise<void> {
    return this.enqueue(async() => {
      const state = await E2eCall.hydrateForSelf(this.userId, this.privateKey, acceptedLocalBlock);
      // Keep the live object's sequence counters. Restarting them under the same signing key makes peers reject new frames as replays.
      const replacement = new E2eCall(this.userId, this.privateKey, state, this.now);
      await replacement.updateGroupSharedKey();
      await replacement.startVerification();

      this.status = null;
      this.state = replacement.state;
      this.epochs = replacement.epochs;
      this.epochsToForget = replacement.epochsToForget;
      this.verification = replacement.verification;
      this.delayedBroadcasts.clear();
      // Replay windows of members who left with the pre-anchor epochs go too; those of retained members survive (their seqnos continue under the new epoch).
      this.pruneReplayWindows();
    });
  }

  // Wipes every secret this object holds (epoch keys, the unrevealed verification nonce) and poisons the call so nothing in flight can emit a frame under a zeroed key. The signing key is the worker's own.
  public destroy(): void {
    for(const epoch of this.epochs) {
      epoch.groupSharedKey.fill(0);
      // A CryptoKey cannot be wiped, only let go of.
      epoch.headerKey = undefined;
    }
    this.epochs = [];
    this.epochsToForget = [];
    this.verification?.destroy();
    this.verification = undefined;
    this.delayedBroadcasts.clear();
    this.pruneReplayWindows();
    this.status = new CallError('CALL_FAILED', 'call destroyed');
  }

  public async encrypt(
    channelId: number,
    data: Uint8Array,
    unencryptedPrefixLength: number
  ): Promise<Uint8Array> {
    this.checkStatus();
    this.sync();
    if(this.epochs.length === 0) {
      throw new CallError('NO_EPOCHS', 'no active epochs');
    }
    const prev = this.seqnoByChannel.get(channelId) ?? 0;
    if(prev === 0xffffffff) {
      throw new CallError('SEQNO_OVERFLOW', `seqno overflow on channel ${channelId}`);
    }
    const seqno = prev + 1;
    this.seqnoByChannel.set(channelId, seqno);

    const packet = await encryptPacket({
      channelId,
      data,
      unencryptedPrefixLength,
      // Snapshot of the epoch list: encrypt/decrypt are deliberately NOT on opQueue (queuing every frame behind block application would stall the pipeline), and encryptPacket reads opts.epochs twice across awaits, so a live array could emit a frame whose header_a and header_b disagree about the epoch count.
      epochs: this.epochs.slice(),
      privateKey: this.privateKey,
      seqno
    });
    // The snapshot shares key buffers with `this.epochs`, which destroy() zeroes in place: a header_b slot sealed with an all-zero key would hand the frame's one-time secret to anyone, so a call that died underneath us drops the frame.
    this.checkStatus();
    return packet;
  }

  public async decrypt(
    fromUserId: bigint,
    channelId: number,
    packet: Uint8Array
  ): Promise<Uint8Array> {
    this.checkStatus();
    this.sync();
    if(fromUserId === this.userId) {
      throw new CallError('SELF_PACKET', 'packet encrypted by us');
    }
    // The receiving transform's channel is deliberately NOT compared with the channel_id inside the frame: tdesktop encrypts and decrypts every stream under channel 0 (tde2e_api.cpp:88) and tdlib ignores expected_channel_id (Call.cpp:475), so enforcing it would drop every tdesktop screen share. The frame's own channel_id keys the replay window. Do not "fix" this.
    void channelId;
    const decoded = await decryptPacket({
      packet,
      fromUserId,
      selfUserId: this.userId,
      epochs: this.epochs.slice(),
      replayState: this.replayState
    });
    // A call that died underneath us (destroy() zeroed the epoch key) drops the frame here, like encrypt().
    this.checkStatus();
    return decoded.data;
  }

  public getVerificationState(): VerificationStateSnapshot | undefined {
    this.checkStatus();
    return this.verification?.snapshot();
  }

  // LOCAL-format bytes of queued emoji broadcasts, relayed as `phone.sendConferenceCallBroadcast.block` (the server adds the +1 magic only when echoing back).
  public pullOutbound(): Uint8Array[] {
    if(!this.verification) return [];
    return this.verification.pullOutbound();
  }

  // Failure is non-fatal: logged and swallowed, per tdlib.
  public receiveInbound(serverMessage: Uint8Array): Promise<InboundMessageDisposition> {
    return this.enqueue(() => this.receiveInboundLocked(serverMessage));
  }

  private async receiveInboundLocked(serverMessage: Uint8Array): Promise<InboundMessageDisposition> {
    this.checkStatus();
    if(!this.verification) return 'consumed';
    let broadcast: GroupBroadcast;
    try {
      broadcast = decodeGroupBroadcast(new TLReader(serverToLocal(serverMessage)));
    } catch{
      return 'consumed';
    }
    return this.deliverBroadcast(broadcast);
  }

  // Routes a decoded broadcast to the current verification round, or buffers it when it belongs to a block not yet applied: the SFU delivers blocks and broadcasts on separate channels, so a commit routinely arrives first, and without buffering (tdlib delayed_broadcasts_) a reorder would drop it and the emoji fingerprint, the MITM backstop, would never complete.
  private async deliverBroadcast(broadcast: GroupBroadcast): Promise<InboundMessageDisposition> {
    if(!this.verification) return 'consumed';
    if(broadcast.chainHeight > this.verification.height) {
      return this.bufferDelayedBroadcast(broadcast) ? 'consumed' : 'dropped';
    }
    try {
      await this.verification.receive(broadcast);
    } catch{
    }
    return 'consumed';
  }

  private bufferDelayedBroadcast(broadcast: GroupBroadcast): boolean {
    if(!this.verification) return true;
    const {chainHeight} = broadcast;
    if(chainHeight > this.verification.height + MAX_DELAYED_FUTURE_HEIGHTS) return false;

    let list = this.delayedBroadcasts.get(chainHeight);
    if(list?.some((b) => b.kind === broadcast.kind && b.userId === broadcast.userId)) return true;

    let total = 0;
    for(const entries of this.delayedBroadcasts.values()) total += entries.length;
    if(total >= MAX_DELAYED_BROADCASTS && !this.evictDelayedBroadcast(broadcast)) return false;

    if(!list) {
      list = [];
      this.delayedBroadcasts.set(chainHeight, list);
    }
    list.push(broadcast);
    return true;
  }

  // Makes room in a full buffer. Nothing in it is authenticated yet, so what a flood is made of goes first: an entry whose sender is not a current member, farthest height first; failing that, a member's broadcast displaces another member's from the farthest height, never when the newcomer is the farthest itself.
  private evictDelayedBroadcast(incoming: GroupBroadcast): boolean {
    const members = new Set(this.state.groupState.participants.map((p) => p.userId));
    const heights = [...this.delayedBroadcasts.keys()].sort((a, b) => b - a);
    for(const height of heights) {
      const list = this.delayedBroadcasts.get(height)!;
      const index = list.findIndex((b) => !members.has(b.userId));
      if(index === -1) continue;
      this.removeDelayedBroadcast(height, index);
      return true;
    }

    if(!members.has(incoming.userId)) return false;
    const farthest = heights[0];
    if(farthest === undefined || farthest <= incoming.chainHeight) return false;
    this.removeDelayedBroadcast(farthest, this.delayedBroadcasts.get(farthest)!.length - 1);
    return true;
  }

  private removeDelayedBroadcast(height: number, index: number): void {
    const list = this.delayedBroadcasts.get(height)!;
    list.splice(index, 1);
    if(!list.length) this.delayedBroadcasts.delete(height);
  }

  private async drainDelayedBroadcasts(): Promise<void> {
    if(!this.verification) return;
    const currentHeight = this.verification.height;
    for(const height of [...this.delayedBroadcasts.keys()]) {
      if(height > currentHeight) continue;
      const list = this.delayedBroadcasts.get(height)!;
      this.delayedBroadcasts.delete(height);
      if(height !== currentHeight) continue;
      for(const b of list) {
        try {
          await this.verification.receive(b);
        } catch{
        }
      }
    }
  }

  private checkStatus(): void {
    if(this.status) throw this.status;
  }

  private async startVerification(): Promise<void> {
    const participants = this.state.groupState.participants.map((p) => ({
      userId: p.userId,
      publicKey: new PublicKey(p.publicKey)
    }));
    this.verification = await VerificationChain.start(
      this.state.height,
      this.state.lastBlockHash,
      {userId: this.userId, publicKey: new PublicKey(this.privateKey.publicKeyBytes)},
      this.privateKey,
      participants
    );
    await this.drainDelayedBroadcasts();
  }

  private async updateGroupSharedKey(): Promise<void> {
    // Snapshot the state ONCE: the shared key, the height and the epoch_hash of the pushed epoch must come from the SAME block, or the epoch pairs one block's key with another block's hash.
    const state = this.state;
    if(!state.sharedKey) {
      throw new CallError('NO_SHARED_KEY', 'state has no shared_key after applyBlock');
    }

    // tdlib add_shared_key re-verifies on EVERY new epoch that our key still maps to our user_id in the (possibly server-rewritten) group_state, not just at create().
    const self = state.groupState.participants.find((p) =>
      constantTimeEqual(p.publicKey, this.privateKey.publicKeyBytes)
    );
    if(!self) {
      throw new CallError('NOT_PARTICIPANT', 'our public key is not in group_state');
    }
    if(self.userId !== this.userId) {
      throw new CallError('WRONG_USER_ID', `participant user_id ${self.userId} != our ${this.userId}`);
    }

    if(this.epochs.length > 0) {
      const last = this.epochs[this.epochs.length - 1];
      if(state.height > last.height) {
        this.epochsToForget.push({
          epochHash: last.epochHash,
          forgetAt: this.now() + FORGET_EPOCH_DELAY_MS
        });
      }
    }

    // Gate the v1+ HMAC mixing on the group-state version, as tdlib (Call.cpp:727): every real call runs at version 0 (official clients and groupCallsController build participants with version 0), so the mix must be SKIPPED or the epoch secret diverges from the other clients' and every inbound frame fails its MAC.
    const v1OrLater = groupStateVersion(state.groupState) >= 1;
    const groupSharedKey = await deriveGroupSharedKey(
      this.userId,
      this.privateKey,
      state.sharedKey,
      state.lastBlockHash,
      v1OrLater
    );

    const participantKeys = new Map<string, PublicKey>();
    for(const p of state.groupState.participants) {
      participantKeys.set(p.userId.toString(), new PublicKey(p.publicKey));
    }

    // One epoch per epoch_hash (tdlib's `epochs_` map insert is a hard CHECK): two entries sharing a hash but holding different keys mean one is addressed by a block it did not come from, and every frame we send would carry a header_b slot openable with the wrong-epoch key.
    const existing = this.epochs.find((e) => constantTimeEqual(e.epochHash, state.lastBlockHash));
    if(existing) {
      if(!constantTimeEqual(existing.groupSharedKey, groupSharedKey)) {
        throw new CallError(
          'CALL_FAILED',
          `epoch ${bytesToHex(state.lastBlockHash).slice(0, 16)} already active with a different shared key`
        );
      }
      this.sync();
      return;
    }

    this.epochs.push({
      height: state.height,
      epochHash: new Uint8Array(state.lastBlockHash),
      groupSharedKey,
      participantKeysByUserId: participantKeys
    });

    this.sync();
  }

  private sync(): void {
    const now = this.now();
    let forgotten = false;
    while(this.epochsToForget.length > 0 &&
      (this.epochsToForget[0].forgetAt <= now || this.epochs.length > MAX_ACTIVE_EPOCHS)) {
      const {epochHash} = this.epochsToForget.shift()!;
      this.epochs = this.epochs.filter((e) => !constantTimeEqual(e.epochHash, epochHash));
      forgotten = true;
    }
    if(forgotten) this.pruneReplayWindows();
  }

  private pruneReplayWindows(): void {
    const active = new Set<string>();
    for(const epoch of this.epochs) {
      for(const pk of epoch.participantKeysByUserId.values()) active.add(bytesToHex(pk.bytes));
    }
    this.replayState.retainSenders(active);
  }
}

export {computeBlockHash};

export async function decryptPacket(opts: DecryptPacketOptions): Promise<DecryptedPacket> {
  if(opts.packet.length < 4) throw new Error('decryptPacket: too short');

  // Never decrypt a packet whose claimed sender is us (tdlib does this inside CallEncryption::decrypt).
  if(opts.selfUserId !== undefined && opts.fromUserId === opts.selfUserId) {
    throw new CallError('SELF_PACKET', 'packet encrypted by us');
  }

  const trailerReader = new TLReader(opts.packet.subarray(opts.packet.length - 4));
  const unencryptedPrefixLength = trailerReader.uint32();
  if(unencryptedPrefixLength >= (1 << 16)) {
    throw new Error('decryptPacket: invalid unencrypted prefix length');
  }
  const bodyEnd = opts.packet.length - 4;
  if(unencryptedPrefixLength > bodyEnd) {
    throw new Error('decryptPacket: prefix length exceeds body');
  }

  const unencryptedPrefix = opts.packet.subarray(0, unencryptedPrefixLength);
  const encryptedDataStart = unencryptedPrefixLength;
  const encryptedData = opts.packet.subarray(encryptedDataStart, bodyEnd);

  const r = new TLReader(encryptedData);
  const head = r.uint32();
  const epochsN = head & 0xff;
  const version = (head >>> 8) & 0xff;
  const reserved = head >>> 16;
  if(version !== 0) throw new Error(`decryptPacket: unsupported version ${version}`);
  if(reserved !== 0) throw new Error('decryptPacket: head reserved bits non-zero');
  if(epochsN > MAX_ACTIVE_EPOCHS) throw new Error('decryptPacket: too many epochs');

  const epochHashes: Uint8Array[] = [];
  for(let i = 0; i < epochsN; i++) epochHashes.push(new Uint8Array(r.raw(32)));

  // Everything before header_b (head + epoch_hashes) participates in the encrypt_data extra-data.
  const headerA = encryptedData.subarray(0, 4 + epochsN * 32);

  const encryptedHeaders: Uint8Array[] = [];
  for(let i = 0; i < epochsN; i++) encryptedHeaders.push(new Uint8Array(r.raw(32)));

  const remaining = encryptedData.subarray(r.position());
  if(remaining.length < 64) throw new Error('decryptPacket: not enough bytes for signature');
  const encryptedPacket = remaining;

  let chosenEpoch: ActiveEpoch | undefined;
  let oneTimeSecret: Uint8Array | undefined;
  for(let i = 0; i < epochsN; i++) {
    const epoch = opts.epochs.find((e) => constantTimeEqual(e.epochHash, epochHashes[i]));
    if(!epoch) continue;
    try {
      oneTimeSecret = await decryptHeaderWithKey(encryptedHeaders[i], encryptedPacket, await epochHeaderKey(epoch));
      chosenEpoch = epoch;
      break;
    } catch{
      continue;
    }
  }
  if(!chosenEpoch || !oneTimeSecret) {
    throw new Error('decryptPacket: no matching active epoch');
  }

  const encryptedPayload = encryptedPacket.subarray(0, encryptedPacket.length - 64);
  const signature = encryptedPacket.subarray(encryptedPacket.length - 64);

  const extraData = concatBytes(
    MAGIC_CALL_PACKET_BYTES,
    headerA,
    unencryptedPrefix
  );
  const {output: payload, largeMsgId} = await decryptData(encryptedPayload, oneTimeSecret, extraData);

  const senderPub = chosenEpoch.participantKeysByUserId.get(opts.fromUserId.toString());
  if(!senderPub) throw new Error(`decryptPacket: unknown sender user_id ${opts.fromUserId}`);
  const toVerify = concatBytes(MAGIC_CALL_PACKET_LARGE_MSG_ID_BYTES, largeMsgId);
  if(!ed25519Verify(senderPub.bytes, toVerify, signature)) {
    throw new Error('decryptPacket: signature verification failed');
  }

  const pr = new TLReader(payload);
  const channelId = pr.int32();
  const seqno = pr.uint32();
  validateChannelId(channelId);
  const plaintext = payload.subarray(pr.position());

  if(opts.replayState) opts.replayState.checkAndMark(senderPub, channelId, seqno);

  return {
    data: concatBytes(unencryptedPrefix, plaintext),
    channelId,
    seqno,
    epochHash: chosenEpoch.epochHash
  };
}
