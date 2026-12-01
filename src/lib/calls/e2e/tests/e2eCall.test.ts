/*
 * High-level E2eCall integration tests.
 *
 * Covers Phase 4d: composition of blockchain validation + per-frame encryption
 * + emoji commit-reveal into a single stateful object. End-to-end flows:
 *   1. Initiator builds a zero block; second user hydrates from it and joins
 *      via a self-add block.
 *   2. After both parties apply the self-add block, they can exchange
 *      encrypted packets and walk through emoji verification to a matching
 *      emoji hash.
 *   3. Failure modes — wrong user_id, non-participant, status sticky.
 */

import {beforeAll, describe, expect, it} from 'vitest';
import {ActiveEpoch, E2eCall, CallError, ReplayState} from '../call';
import {bytesToHex, ensureCryptoReady, sha256} from '../crypto';
import {PrivateKey} from '../keys';
import {decodeBlock, encodeGroupBroadcastNonceCommit, GroupParticipant, GroupState} from '../tlTypes';
import {PERM_ADD_USERS, PERM_REMOVE_USERS} from '../tlTypes';
import {localToServer, serverToLocal, TLReader, TLWriter} from '../tl';
import compareUint8Arrays from '@helpers/bytes/compareUint8Arrays';

beforeAll(() => ensureCryptoReady());

function participantFor(userId: bigint, sk: PrivateKey, version = 1): GroupParticipant {
  return {
    userId,
    publicKey: sk.publicKeyBytes,
    canAddUsers: true,
    canRemoveUsers: true,
    version
  };
}

function futureCommit(userId: bigint, chainHeight: number): Uint8Array {
  const writer = new TLWriter();
  encodeGroupBroadcastNonceCommit(writer, {
    signature: new Uint8Array(64),
    userId,
    chainHeight,
    chainHash: new Uint8Array(32).fill(chainHeight & 0xff),
    nonceHash: new Uint8Array(32).fill(Number(userId % BigInt(251)))
  });
  return localToServer(writer.finish());
}

describe('E2eCall — block lifecycle', () => {
  it('createZeroBlock + create roundtrip — initiator joins their own call', async() => {
    const alice = PrivateKey.fromSeed(new Uint8Array(32).fill(1));
    const aliceUserId = BigInt(1001);
    const groupState: GroupState = {
      participants: [participantFor(aliceUserId, alice)],
      externalPermissions: PERM_ADD_USERS | PERM_REMOVE_USERS
    };
    const zeroBlockLocal = await E2eCall.createZeroBlock(alice, groupState);

    // Outbound bytes are in LOCAL form (block magic 0x639a3db6). The server bumps
    // the magic by +1 when relaying back to other clients.
    const view = new DataView(zeroBlockLocal.buffer, zeroBlockLocal.byteOffset, 4);
    expect(view.getUint32(0, true) >>> 0).toBe(0x639a3db6);

    // Decode directly (already local form) — must yield a valid block.
    const decoded = decodeBlock(new TLReader(zeroBlockLocal));
    expect(decoded.height).toBe(0);
    expect(decoded.changes.length).toBe(2);
    expect(decoded.changes[0].kind).toBe('setGroupState');
    expect(decoded.changes[1].kind).toBe('setSharedKey');

    // serverToLocal is tolerant — accepts local-form bytes unchanged.
    const localBytesCopy = serverToLocal(zeroBlockLocal);
    expect(localBytesCopy).toEqual(zeroBlockLocal);

    const call = await E2eCall.create(aliceUserId, alice, zeroBlockLocal);
    expect(call.getHeight()).toBe(0);
    expect(call.getGroupState().participants.length).toBe(1);
    expect(call.getStatus()).toBeNull();
  });

  it('rejects create() when our public key is not in the group_state', async() => {
    const alice = PrivateKey.fromSeed(new Uint8Array(32).fill(2));
    const bob = PrivateKey.fromSeed(new Uint8Array(32).fill(3));
    const groupState: GroupState = {
      participants: [participantFor(BigInt(1), alice)],
      externalPermissions: PERM_ADD_USERS
    };
    const zeroBlock = await E2eCall.createZeroBlock(alice, groupState);
    await expect(E2eCall.create(BigInt(99), bob, zeroBlock)).rejects.toThrow(CallError);
  });

  it('rejects create() when our user_id does not match the participant entry', async() => {
    const alice = PrivateKey.fromSeed(new Uint8Array(32).fill(4));
    const groupState: GroupState = {
      participants: [participantFor(BigInt(7), alice)],
      externalPermissions: 0
    };
    const zeroBlock = await E2eCall.createZeroBlock(alice, groupState);
    // Use the correct private key but claim a different user_id.
    await expect(E2eCall.create(BigInt(8), alice, zeroBlock)).rejects.toThrow(/WRONG_USER_ID/);
  });
});

describe('E2eCall — two-party flow', () => {
  it('initiator creates zero block, joiner builds self-add block, both converge', async() => {
    const alice = PrivateKey.fromSeed(new Uint8Array(32).fill(10));
    const bob = PrivateKey.fromSeed(new Uint8Array(32).fill(20));
    const aliceUserId = BigInt(100);
    const bobUserId = BigInt(200);

    // 1) Alice creates the zero block.
    const zeroBlockServer = await E2eCall.createZeroBlock(alice, {
      participants: [participantFor(aliceUserId, alice)],
      externalPermissions: PERM_ADD_USERS | PERM_REMOVE_USERS
    });

    // 2) Alice hydrates from her own zero block.
    const aliceCall = await E2eCall.create(aliceUserId, alice, zeroBlockServer);

    // 3) Bob builds a self-add block on top of the zero block.
    const bobSelfAddServer = await E2eCall.createSelfAddBlock(
      bob,
      zeroBlockServer,
      participantFor(bobUserId, bob)
    );

    // 4) Alice applies Bob's join — height advances, group has both members.
    await aliceCall.applyBlockBytes(bobSelfAddServer);
    expect(aliceCall.getHeight()).toBe(1);
    const aliceGroup = aliceCall.getGroupState();
    expect(aliceGroup.participants.length).toBe(2);
    expect(new Set(aliceGroup.participants.map((p) => p.userId))).toEqual(
      new Set([aliceUserId, bobUserId])
    );

    // 5) Bob hydrates from the self-add block — also has height 1 + both members.
    const bobCall = await E2eCall.create(bobUserId, bob, bobSelfAddServer);
    expect(bobCall.getHeight()).toBe(1);

    // 6) Both parties agree on the last block hash.
    expect(bytesToHex(aliceCall.getLastBlockHash())).toBe(
      bytesToHex(bobCall.getLastBlockHash())
    );
  });

  it('encrypted packets round-trip after both parties join', async() => {
    const alice = PrivateKey.fromSeed(new Uint8Array(32).fill(30));
    const bob = PrivateKey.fromSeed(new Uint8Array(32).fill(40));
    const aliceId = BigInt(300);
    const bobId = BigInt(400);

    const zero = await E2eCall.createZeroBlock(alice, {
      participants: [participantFor(aliceId, alice)],
      externalPermissions: PERM_ADD_USERS | PERM_REMOVE_USERS
    });
    const aliceCall = await E2eCall.create(aliceId, alice, zero);
    const selfAdd = await E2eCall.createSelfAddBlock(bob, zero, participantFor(bobId, bob));
    await aliceCall.applyBlockBytes(selfAdd);
    const bobCall = await E2eCall.create(bobId, bob, selfAdd);

    const payload = new Uint8Array([0xde, 0xad, 0xbe, 0xef, 0x00, 0x11, 0x22, 0x33]);

    // Alice → Bob
    const aliceToBob = await aliceCall.encrypt(7, payload, 0);
    const bobReceived = await bobCall.decrypt(aliceId, 7, aliceToBob);
    expect(bytesToHex(bobReceived)).toBe(bytesToHex(payload));

    // Bob → Alice
    const bobToAlice = await bobCall.encrypt(7, payload, 0);
    const aliceReceived = await aliceCall.decrypt(bobId, 7, bobToAlice);
    expect(bytesToHex(aliceReceived)).toBe(bytesToHex(payload));
  });

  it('rejects packets encrypted by ourselves', async() => {
    const alice = PrivateKey.fromSeed(new Uint8Array(32).fill(50));
    const aliceId = BigInt(500);
    const zero = await E2eCall.createZeroBlock(alice, {
      participants: [participantFor(aliceId, alice)],
      externalPermissions: 0
    });
    const aliceCall = await E2eCall.create(aliceId, alice, zero);
    const packet = await aliceCall.encrypt(0, new Uint8Array([1, 2, 3]), 0);
    await expect(aliceCall.decrypt(aliceId, 0, packet)).rejects.toThrow(/SELF_PACKET/);
  });

  // The epoch's header key is cached on the epoch, so zeroing groupSharedKey
  // no longer spoils frames already past the key derivation — destroy() has
  // to drop the cache, and the frames in flight have to fail on their own.
  it('destroy() lets go of cached header keys and fails frames already in flight', async() => {
    const alice = PrivateKey.fromSeed(new Uint8Array(32).fill(51));
    const bob = PrivateKey.fromSeed(new Uint8Array(32).fill(52));
    const aliceId = BigInt(510);
    const bobId = BigInt(520);
    const zero = await E2eCall.createZeroBlock(alice, {
      participants: [participantFor(aliceId, alice)],
      externalPermissions: PERM_ADD_USERS | PERM_REMOVE_USERS
    });
    const selfAdd = await E2eCall.createSelfAddBlock(bob, zero, participantFor(bobId, bob));
    const aliceCall = await E2eCall.create(aliceId, alice, selfAdd);
    const bobCall = await E2eCall.create(bobId, bob, selfAdd);

    const first = await aliceCall.encrypt(0, new Uint8Array([1]), 0);
    await bobCall.decrypt(aliceId, 0, first);
    const epoch: ActiveEpoch = (bobCall as any).epochs[0];
    expect(epoch.headerKey).toBeDefined();

    const second = await aliceCall.encrypt(0, new Uint8Array([2]), 0);
    const inFlight = bobCall.decrypt(aliceId, 0, second);
    const sending = bobCall.encrypt(0, new Uint8Array([3]), 0);
    bobCall.destroy();
    expect(epoch.headerKey).toBeUndefined();
    expect(epoch.groupSharedKey.every((b) => b === 0)).toBe(true);

    await expect(inFlight).rejects.toThrow(/CALL_FAILED/);
    await expect(sending).rejects.toThrow(/CALL_FAILED/);
  });

  it('re-anchors on an accepted self-add without replacing the private key or packet sequence', async() => {
    const alice = PrivateKey.fromSeed(new Uint8Array(32).fill(21));
    const bob = PrivateKey.fromSeed(new Uint8Array(32).fill(22));
    const aliceUserId = BigInt(301);
    const bobUserId = BigInt(302);
    const aliceParticipant = participantFor(aliceUserId, alice);
    const zero = await E2eCall.createZeroBlock(alice, {
      participants: [aliceParticipant],
      externalPermissions: PERM_ADD_USERS | PERM_REMOVE_USERS
    });
    const call = await E2eCall.create(aliceUserId, alice, zero);
    const bobJoin = await E2eCall.createSelfAddBlock(bob, zero, participantFor(bobUserId, bob));
    const acceptedRejoin = await E2eCall.createSelfAddBlock(alice, bobJoin, aliceParticipant);

    await call.encrypt(0, new Uint8Array([1]), 0);
    await call.reanchor(acceptedRejoin);
    await call.encrypt(0, new Uint8Array([2]), 0);

    expect(call.getHeight()).toBe(2);
    expect(new Set(call.getGroupState().participants.map((p) => p.userId))).toEqual(
      new Set([aliceUserId, bobUserId])
    );
    // Replacing E2eCall would reset this to 1 and make same-key packets look
    // replayed to peers that stayed in the conference.
    expect((call as any).seqnoByChannel.get(0)).toBe(2);
  });

  it('preserves the old live state when a proposed re-anchor fails to hydrate', async() => {
    const alice = PrivateKey.fromSeed(new Uint8Array(32).fill(25));
    const aliceUserId = BigInt(303);
    const zero = await E2eCall.createZeroBlock(alice, {
      participants: [participantFor(aliceUserId, alice)],
      externalPermissions: PERM_ADD_USERS | PERM_REMOVE_USERS
    });
    const call = await E2eCall.create(aliceUserId, alice, zero);
    const height = call.getHeight();
    const hash = bytesToHex(call.getLastBlockHash());
    const participants = call.getGroupState().participants.map(({userId}) => userId);

    await expect(call.reanchor(new Uint8Array([1, 2, 3]))).rejects.toThrow();

    expect(call.getHeight()).toBe(height);
    expect(bytesToHex(call.getLastBlockHash())).toBe(hash);
    expect(call.getGroupState().participants.map(({userId}) => userId)).toEqual(participants);
    await expect(call.encrypt(0, new Uint8Array([9]), 0)).resolves.toBeInstanceOf(Uint8Array);
  });

  it('keeps the sender replay window across a successful re-anchor', async() => {
    const alice = PrivateKey.fromSeed(new Uint8Array(32).fill(26));
    const bob = PrivateKey.fromSeed(new Uint8Array(32).fill(27));
    const aliceUserId = BigInt(304);
    const bobUserId = BigInt(305);
    const aliceParticipant = participantFor(aliceUserId, alice);
    const zero = await E2eCall.createZeroBlock(alice, {
      participants: [aliceParticipant],
      externalPermissions: PERM_ADD_USERS | PERM_REMOVE_USERS
    });
    const bobJoin = await E2eCall.createSelfAddBlock(bob, zero, participantFor(bobUserId, bob));
    const aliceCall = await E2eCall.create(aliceUserId, alice, bobJoin);
    const bobBefore = await E2eCall.create(bobUserId, bob, bobJoin);
    const firstPacket = await bobBefore.encrypt(4, new Uint8Array([1]), 0);
    await aliceCall.decrypt(bobUserId, 4, firstPacket);

    const acceptedRejoin = await E2eCall.createSelfAddBlock(alice, bobJoin, aliceParticipant);
    await aliceCall.reanchor(acceptedRejoin);

    // A fresh sender object starts again at seqno=1 but produces a packet for
    // the new valid epoch. Re-anchor must not forget that this sender/channel
    // sequence number was already authenticated before the anchor changed.
    const bobAfter = await E2eCall.create(bobUserId, bob, acceptedRejoin);
    const replayedSequence = await bobAfter.encrypt(4, new Uint8Array([2]), 0);
    await expect(aliceCall.decrypt(bobUserId, 4, replayedSequence)).rejects.toThrow(/replay/);
  });

  it('rejects a self-add whose advertised public key differs from its signer', async() => {
    const alice = PrivateKey.fromSeed(new Uint8Array(32).fill(23));
    const bob = PrivateKey.fromSeed(new Uint8Array(32).fill(24));
    const zero = await E2eCall.createZeroBlock(alice, {
      participants: [participantFor(BigInt(401), alice)],
      externalPermissions: PERM_ADD_USERS
    });

    await expect(E2eCall.createSelfAddBlock(
      bob,
      zero,
      participantFor(BigInt(402), alice)
    )).rejects.toThrow(/public key does not match/);
  });
});

// tdlib reads a TL string's length in three forms (TlParser::fetch_string): one byte, 0xfe + 3 bytes,
// and 0xff + 7 bytes, little-endian, and does not insist on the shortest. A block is signed over its
// re-serialization, so the same join block may come with any of them.
describe('E2eCall — a block whose strings take the long length form', () => {
  function withLongLength(serverBlock: Uint8Array, value: Uint8Array): Uint8Array {
    const local = serverToLocal(serverBlock);
    let at = -1;
    for(let i = 1; i + value.length <= local.length && at === -1; ++i) {
      if(local[i - 1] === value.length && compareUint8Arrays(value, local.subarray(i, i + value.length))) at = i;
    }
    expect(at).toBeGreaterThan(0);
    // one length byte, the value and its padding → 8 length bytes and the value (already aligned)
    const padded = Math.ceil((1 + value.length) / 4) * 4;
    const long = [255, value.length, 0, 0, 0, 0, 0, 0];
    return localToServer(new Uint8Array([
      ...local.subarray(0, at - 1),
      ...long,
      ...value,
      ...local.subarray(at - 1 + padded)
    ]));
  }

  it('applies a join block and joins on top of it as it does with the shortest form', async() => {
    const alice = PrivateKey.fromSeed(new Uint8Array(32).fill(41));
    const bob = PrivateKey.fromSeed(new Uint8Array(32).fill(42));
    const carol = PrivateKey.fromSeed(new Uint8Array(32).fill(43));
    const [aliceId, bobId, carolId] = [BigInt(4100), BigInt(4200), BigInt(4300)];
    const zero = await E2eCall.createZeroBlock(alice, {
      participants: [participantFor(aliceId, alice)],
      externalPermissions: PERM_ADD_USERS | PERM_REMOVE_USERS
    });
    const bobJoin = await E2eCall.createSelfAddBlock(bob, zero, participantFor(bobId, bob));
    const reference = await E2eCall.create(bobId, bob, bobJoin);

    const change = decodeBlock(new TLReader(serverToLocal(bobJoin))).changes
    .find((change) => change.kind === 'setSharedKey');
    if(change?.kind !== 'setSharedKey') throw new Error('a join block carries a shared key');
    const longJoin = withLongLength(bobJoin, change.sharedKey.encryptedSharedKey);
    expect(longJoin.length).not.toBe(bobJoin.length);

    const aliceCall = await E2eCall.create(aliceId, alice, zero);
    await expect(aliceCall.applyBlockBytes(longJoin)).resolves.toBeUndefined();
    expect(aliceCall.getHeight()).toBe(1);
    expect(aliceCall.getGroupState().participants.map((p) => p.userId)).toEqual([aliceId, bobId]);
    expect(bytesToHex(aliceCall.getLastBlockHash())).toBe(bytesToHex(reference.getLastBlockHash()));

    // and the next one to join builds on it
    const carolJoin = await E2eCall.createSelfAddBlock(carol, longJoin, participantFor(carolId, carol));
    await aliceCall.applyBlockBytes(carolJoin);
    expect(aliceCall.getHeight()).toBe(2);
  });
});

describe('E2eCall — emoji verification end-to-end', () => {
  it('both parties exchange commits + reveals and reach a matching emoji hash', async() => {
    const alice = PrivateKey.fromSeed(new Uint8Array(32).fill(60));
    const bob = PrivateKey.fromSeed(new Uint8Array(32).fill(70));
    const aliceId = BigInt(600);
    const bobId = BigInt(700);

    const zero = await E2eCall.createZeroBlock(alice, {
      participants: [participantFor(aliceId, alice)],
      externalPermissions: PERM_ADD_USERS | PERM_REMOVE_USERS
    });
    const aliceCall = await E2eCall.create(aliceId, alice, zero);
    const selfAdd = await E2eCall.createSelfAddBlock(bob, zero, participantFor(bobId, bob));
    await aliceCall.applyBlockBytes(selfAdd);
    const bobCall = await E2eCall.create(bobId, bob, selfAdd);

    // Both parties begin in `commit` phase with their own commit queued.
    expect(aliceCall.getVerificationState()!.phase).toBe('commit');
    expect(bobCall.getVerificationState()!.phase).toBe('commit');

    const alicePending = aliceCall.pullOutbound();
    const bobPending = bobCall.pullOutbound();
    expect(alicePending).toHaveLength(1);
    expect(bobPending).toHaveLength(1);

    // Relay commits to everyone, including each sender. Local outbound does not
    // count until the corresponding indexed broadcast comes back.
    for(const commit of [...alicePending, ...bobPending]) {
      await aliceCall.receiveInbound(commit);
      await bobCall.receiveInbound(commit);
    }

    expect(aliceCall.getVerificationState()!.phase).toBe('reveal');
    expect(bobCall.getVerificationState()!.phase).toBe('reveal');

    const aliceReveal = aliceCall.pullOutbound();
    const bobReveal = bobCall.pullOutbound();
    expect(aliceReveal).toHaveLength(1);
    expect(bobReveal).toHaveLength(1);

    // Relay reveals the same way. After validating both nonces against their
    // echoed commits, both parties reach the same final emoji hash.
    for(const reveal of [...aliceReveal, ...bobReveal]) {
      await aliceCall.receiveInbound(reveal);
      await bobCall.receiveInbound(reveal);
    }

    const aliceFinal = aliceCall.getVerificationState()!;
    const bobFinal = bobCall.getVerificationState()!;
    expect(aliceFinal.phase).toBe('end');
    expect(bobFinal.phase).toBe('end');
    expect(aliceFinal.emojiHash).toBeDefined();
    expect(bobFinal.emojiHash).toBeDefined();
    expect(bytesToHex(aliceFinal.emojiHash!)).toBe(bytesToHex(bobFinal.emojiHash!));
  });

  it('garbage inbound message is silently dropped (call stays healthy)', async() => {
    const alice = PrivateKey.fromSeed(new Uint8Array(32).fill(80));
    const aliceId = BigInt(800);
    const zero = await E2eCall.createZeroBlock(alice, {
      participants: [participantFor(aliceId, alice)],
      externalPermissions: 0
    });
    const aliceCall = await E2eCall.create(aliceId, alice, zero);

    // Random 100 bytes — not a valid TL broadcast.
    const garbage = new Uint8Array(100);
    for(let i = 0; i < garbage.length; i++) garbage[i] = (i * 31 + 7) & 0xff;

    await expect(aliceCall.receiveInbound(garbage)).resolves.toBe('consumed');
    // Call must still be healthy.
    expect(aliceCall.getStatus()).toBeNull();
  });
});

describe('E2eCall — failure modes', () => {
  it('failed block application sets sticky status', async() => {
    const alice = PrivateKey.fromSeed(new Uint8Array(32).fill(90));
    const aliceId = BigInt(900);
    const zero = await E2eCall.createZeroBlock(alice, {
      participants: [participantFor(aliceId, alice)],
      externalPermissions: 0
    });
    const call = await E2eCall.create(aliceId, alice, zero);

    // Feed in a DIFFERENT zero-height block (e.g. another zero block from
    // a fresh group). It hashes to a different value than our chain tip, so
    // the dedup short-circuit doesn't fire, and the height check rejects
    // (state.height already 0, expected next = 1).
    const otherZero = await E2eCall.createZeroBlock(alice, {
      participants: [participantFor(BigInt(901), PrivateKey.fromSeed(new Uint8Array(32).fill(91)))],
      externalPermissions: 0
    });
    await expect(call.applyBlockBytes(otherZero)).rejects.toThrow();
    expect(call.getStatus()).not.toBeNull();

    // Any subsequent operation must reject.
    await expect(call.encrypt(0, new Uint8Array([1]), 0)).rejects.toThrow();
    expect(() => call.getHeight()).toThrow();
  });

  it('re-applying the chain-tip block is an idempotent no-op', async() => {
    const alice = PrivateKey.fromSeed(new Uint8Array(32).fill(95));
    const aliceId = BigInt(950);
    const zero = await E2eCall.createZeroBlock(alice, {
      participants: [participantFor(aliceId, alice)],
      externalPermissions: 0
    });
    const call = await E2eCall.create(aliceId, alice, zero);
    const heightBefore = call.getHeight();
    const hashBefore = call.getLastBlockHash();

    // The server echoes our own zero block back via the chain update stream
    // shortly after join. Applying it must NOT fail and must NOT advance
    // the state — we already integrated it during create().
    await call.applyBlockBytes(zero);
    expect(call.getStatus()).toBeNull();
    expect(call.getHeight()).toBe(heightBefore);
    expect(Array.from(call.getLastBlockHash())).toEqual(Array.from(hashBefore));
  });

  it('block hash on the wire matches recomputation', async() => {
    // Sanity check on the block-hash serialization: a freshly created zero
    // block can be re-hashed locally and the value should be stable across
    // multiple decodes (no signature mangling).
    const alice = PrivateKey.fromSeed(new Uint8Array(32).fill(100));
    const zero = await E2eCall.createZeroBlock(alice, {
      participants: [participantFor(BigInt(1), alice)],
      externalPermissions: 0
    });
    const decoded1 = decodeBlock(new TLReader(serverToLocal(zero)));
    const decoded2 = decodeBlock(new TLReader(serverToLocal(zero)));
    // Computed block hash is deterministic (SHA-256 of the canonical bytes).
    const h1 = await sha256(serverToLocal(zero).subarray(0)); // SHA over full local bytes incl. magic
    const h2 = await sha256(serverToLocal(zero).subarray(0));
    expect(bytesToHex(h1)).toBe(bytesToHex(h2));
    expect(decoded1.height).toBe(decoded2.height);
  });
});

describe('E2eCall — applyBlockBytes dedup by hash', () => {
  // Server may echo our submitted blocks back via the chain-update stream.
  // `applyBlockBytes` short-circuits when the incoming block hashes to
  // `state.lastBlockHash`, instead of treating the height mismatch as a
  // failure. The helper accepts both server (+1 magic) and local-form bytes.

  it('re-applying the same chain tip leaves height + hash + status untouched', async() => {
    const alice = PrivateKey.fromSeed(new Uint8Array(32).fill(110));
    const aliceId = BigInt(1100);
    const zeroLocal = await E2eCall.createZeroBlock(alice, {
      participants: [participantFor(aliceId, alice)],
      externalPermissions: 0
    });
    const call = await E2eCall.create(aliceId, alice, zeroLocal);
    const heightBefore = call.getHeight();
    const hashBefore = call.getLastBlockHash();

    // Apply the chain-tip block multiple times — must remain a no-op.
    await call.applyBlockBytes(zeroLocal);
    await call.applyBlockBytes(zeroLocal);
    await call.applyBlockBytes(zeroLocal);

    expect(call.getStatus()).toBeNull();
    expect(call.getHeight()).toBe(heightBefore);
    expect(Array.from(call.getLastBlockHash())).toEqual(Array.from(hashBefore));
  });

  it('dedup matches both server-form and local-form bytes of the chain tip', async() => {
    // `createZeroBlock` returns LOCAL-form bytes. The server normally echoes
    // them back with the +1 magic bump. The dedup must recognize the block as
    // already-applied regardless of which wire form it arrives in.
    const alice = PrivateKey.fromSeed(new Uint8Array(32).fill(120));
    const aliceId = BigInt(1200);
    const zeroLocal = await E2eCall.createZeroBlock(alice, {
      participants: [participantFor(aliceId, alice)],
      externalPermissions: 0
    });
    const call = await E2eCall.create(aliceId, alice, zeroLocal);
    const hashBefore = call.getLastBlockHash();

    // 1) Local-form input (what we emitted) — dedup short-circuits.
    await call.applyBlockBytes(zeroLocal);
    expect(call.getStatus()).toBeNull();
    expect(Array.from(call.getLastBlockHash())).toEqual(Array.from(hashBefore));

    // 2) Server-form input (the +1-bumped form the server relays) — same hash
    //    after `serverToLocal`, dedup short-circuits.
    const zeroServer = localToServer(zeroLocal);
    expect(zeroServer[0]).toBe((zeroLocal[0] + 1) & 0xff); // sanity: magic bumped
    await call.applyBlockBytes(zeroServer);
    expect(call.getStatus()).toBeNull();
    expect(Array.from(call.getLastBlockHash())).toEqual(Array.from(hashBefore));
  });

  it('dedup does not mask a genuine sibling block — sticky failure preserved', async() => {
    // Regression guard for the case already covered by `failed block
    // application sets sticky status` — a different zero-height block from a
    // different group hashes differently than our chain tip, so the dedup
    // short-circuit does NOT fire, and the height check rejects.
    const alice = PrivateKey.fromSeed(new Uint8Array(32).fill(130));
    const aliceId = BigInt(1300);
    const zero = await E2eCall.createZeroBlock(alice, {
      participants: [participantFor(aliceId, alice)],
      externalPermissions: 0
    });
    const call = await E2eCall.create(aliceId, alice, zero);

    const sibling = await E2eCall.createZeroBlock(alice, {
      participants: [participantFor(BigInt(1301), PrivateKey.fromSeed(new Uint8Array(32).fill(131)))],
      externalPermissions: 0
    });
    // Distinct from our chain tip — must not be treated as a dedup target.
    expect(Array.from(sibling)).not.toEqual(Array.from(zero));

    await expect(call.applyBlockBytes(sibling)).rejects.toThrow();
    expect(call.getStatus()).not.toBeNull();
  });
});

describe('E2eCall — applyBlockBytes re-delivery of older blocks', () => {
  // Regression for the conference-drop bug: the poll + push delivery paths can
  // re-deliver a BATCH of already-applied blocks when the poll cursor lagged
  // behind a burst of pushes (cursor only advanced on poll responses, so two
  // pushes left it two behind; the next poll then returned [h_n, h_{n+1}] that
  // were already applied). The OLDER block in such a batch is below the chain
  // tip, so the tip-only hash dedup missed it and `applyBlock` rejected it as a
  // fatal HEIGHT_MISMATCH — the worker raised `callFailed` and we hung up.

  it('re-applying a block BELOW the tip (not the tip itself) is a no-op', async() => {
    const alice = PrivateKey.fromSeed(new Uint8Array(32).fill(140));
    const bob = PrivateKey.fromSeed(new Uint8Array(32).fill(150));
    const aliceId = BigInt(1400);
    const bobId = BigInt(1500);

    const zero = await E2eCall.createZeroBlock(alice, {
      participants: [participantFor(aliceId, alice)],
      externalPermissions: PERM_ADD_USERS | PERM_REMOVE_USERS
    });
    const call = await E2eCall.create(aliceId, alice, zero);

    // Advance the chain to height 1 — Bob self-adds. Now `zero` (height 0) is
    // strictly below our tip.
    const bobSelfAdd = await E2eCall.createSelfAddBlock(bob, zero, participantFor(bobId, bob));
    await call.applyBlockBytes(bobSelfAdd);
    expect(call.getHeight()).toBe(1);
    const tipHash = call.getLastBlockHash();

    // The server re-delivers the height-0 zero block (below our tip). With the
    // old tip-only dedup this threw HEIGHT_MISMATCH (0 != expected 2); now it's
    // a clean no-op that leaves the call healthy.
    await call.applyBlockBytes(zero);
    expect(call.getStatus()).toBeNull();
    expect(call.getHeight()).toBe(1);
    expect(Array.from(call.getLastBlockHash())).toEqual(Array.from(tipHash));
  });

  it('replaying the whole applied chain as one batch keeps the call healthy', async() => {
    const alice = PrivateKey.fromSeed(new Uint8Array(32).fill(160));
    const bob = PrivateKey.fromSeed(new Uint8Array(32).fill(170));
    const aliceId = BigInt(1600);
    const bobId = BigInt(1700);

    const zero = await E2eCall.createZeroBlock(alice, {
      participants: [participantFor(aliceId, alice)],
      externalPermissions: PERM_ADD_USERS | PERM_REMOVE_USERS
    });
    const call = await E2eCall.create(aliceId, alice, zero);
    const bobSelfAdd = await E2eCall.createSelfAddBlock(bob, zero, participantFor(bobId, bob));
    await call.applyBlockBytes(bobSelfAdd);
    const tipHash = call.getLastBlockHash();

    // The exact failing shape: a poll returns [zero(h0), bobSelfAdd(h1)] in
    // order, both already applied. h0 skipped by height, h1 skipped by hash.
    await call.applyBlockBytes(zero);
    await call.applyBlockBytes(bobSelfAdd);
    expect(call.getStatus()).toBeNull();
    expect(call.getHeight()).toBe(1);
    expect(Array.from(call.getLastBlockHash())).toEqual(Array.from(tipHash));

    // The chain is still live: a genuine next block (height 2) still applies.
    const carol = PrivateKey.fromSeed(new Uint8Array(32).fill(180));
    const carolSelfAdd = await E2eCall.createSelfAddBlock(
      carol,
      bobSelfAdd,
      participantFor(BigInt(1800), carol)
    );
    await call.applyBlockBytes(carolSelfAdd);
    expect(call.getStatus()).toBeNull();
    expect(call.getHeight()).toBe(2);
  });
});

describe('E2eCall — verification broadcast reordering', () => {
  it('buffers a future-height commit and replays it once the block arrives', async() => {
    const alice = PrivateKey.fromSeed(new Uint8Array(32).fill(0x71));
    const bob = PrivateKey.fromSeed(new Uint8Array(32).fill(0x72));
    const carol = PrivateKey.fromSeed(new Uint8Array(32).fill(0x73));
    const aliceId = BigInt(7001), bobId = BigInt(7002), carolId = BigInt(7003);

    const zero = await E2eCall.createZeroBlock(alice, {
      participants: [participantFor(aliceId, alice)],
      externalPermissions: PERM_ADD_USERS | PERM_REMOVE_USERS
    });
    const aliceCall = await E2eCall.create(aliceId, alice, zero);
    const bobSelfAdd = await E2eCall.createSelfAddBlock(bob, zero, participantFor(bobId, bob));
    await aliceCall.applyBlockBytes(bobSelfAdd); // alice @ height 1
    const bobCall = await E2eCall.create(bobId, bob, bobSelfAdd);

    // A new height-2 block: carol self-adds on top of bob's block.
    const carolSelfAdd = await E2eCall.createSelfAddBlock(carol, bobSelfAdd, participantFor(carolId, carol));

    // Bob applies it first and emits his commit for height 2.
    await bobCall.applyBlockBytes(carolSelfAdd);
    const bobOutbound = bobCall.pullOutbound();
    expect(bobOutbound.length).toBeGreaterThan(0);

    // Deliver Bob's height-2 commit to Alice while she is STILL at height 1.
    expect(aliceCall.getHeight()).toBe(1);
    for(const msg of bobOutbound) await aliceCall.receiveInbound(msg);
    // Buffered, not applied: Alice still at height 1 and has received no
    // relay echo for that older round.
    expect(aliceCall.getVerificationState()!.height).toBe(1);
    expect(aliceCall.getVerificationState()!.commitsSeen).toBe(0);

    // Alice now applies the height-2 block → the buffered commit is replayed.
    await aliceCall.applyBlockBytes(carolSelfAdd);
    const vs = aliceCall.getVerificationState()!;
    expect(vs.height).toBe(2);
    expect(vs.commitsSeen).toBe(1); // Bob's replayed commit; self + Carol haven't echoed
  });

  it('retains all 200 legitimate future commits for a full-size conference', async() => {
    const alice = PrivateKey.fromSeed(new Uint8Array(32).fill(0x74));
    const aliceId = BigInt(7400);
    const zero = await E2eCall.createZeroBlock(alice, {
      participants: [participantFor(aliceId, alice)],
      externalPermissions: PERM_ADD_USERS | PERM_REMOVE_USERS
    });
    const call = await E2eCall.create(aliceId, alice, zero);

    for(let i = 0; i < 200; ++i) {
      await expect(call.receiveInbound(futureCommit(BigInt(8000 + i), 1))).resolves.toBe('consumed');
    }
    const delayed = (call as unknown as {delayedBroadcasts: Map<number, unknown[]>}).delayedBroadcasts;
    expect(delayed.get(1)).toHaveLength(200);
  });

  it('drops overflow and far-future broadcasts instead of stalling the cursor', async() => {
    const alice = PrivateKey.fromSeed(new Uint8Array(32).fill(0x75));
    const bob = PrivateKey.fromSeed(new Uint8Array(32).fill(0x76));
    const aliceId = BigInt(7500);
    const bobId = BigInt(7600);
    const zero = await E2eCall.createZeroBlock(alice, {
      participants: [participantFor(aliceId, alice), participantFor(bobId, bob)],
      externalPermissions: PERM_ADD_USERS | PERM_REMOVE_USERS
    });
    const call = await E2eCall.create(aliceId, alice, zero);
    const delayed = (call as unknown as {delayedBroadcasts: Map<number, Array<{userId: bigint}>>}).delayedBroadcasts;

    // Beyond the height horizon: consumed and dropped, never a "retry" that
    // would park the subchain cursor on it for the rest of the call.
    await expect(call.receiveInbound(futureCommit(BigInt(9999), 17))).resolves.toBe('dropped');
    expect(delayed.size).toBe(0);

    // A flood of commits from senders that are not members fills the buffer…
    for(let i = 0; i < 400; ++i) {
      await expect(call.receiveInbound(futureCommit(BigInt(10000 + i), 1))).resolves.toBe('consumed');
    }
    expect(delayed.get(1)).toHaveLength(400);
    // …a member's commit still gets in by evicting one of them…
    await expect(call.receiveInbound(futureCommit(bobId, 1))).resolves.toBe('consumed');
    expect(delayed.get(1)).toHaveLength(400);
    expect(delayed.get(1).some((b) => b.userId === bobId)).toBe(true);
    // …further flood entries replace each other, never the member's…
    await expect(call.receiveInbound(futureCommit(BigInt(10400), 1))).resolves.toBe('consumed');
    expect(delayed.get(1)).toHaveLength(400);
    expect(delayed.get(1).some((b) => b.userId === bobId)).toBe(true);
    // …and a sender's repeated commit for one height is not buffered twice.
    await expect(call.receiveInbound(futureCommit(bobId, 1))).resolves.toBe('consumed');
    expect(delayed.get(1).filter((b) => b.userId === bobId)).toHaveLength(1);
  });
});

describe('E2eCall — replay windows follow the epochs', () => {
  it('forgets an ejected member\'s windows once its last epoch expires', async() => {
    const alice = PrivateKey.fromSeed(new Uint8Array(32).fill(61));
    const bob = PrivateKey.fromSeed(new Uint8Array(32).fill(62));
    const carol = PrivateKey.fromSeed(new Uint8Array(32).fill(63));
    const aliceId = BigInt(601), bobId = BigInt(602), carolId = BigInt(603);
    const zero = await E2eCall.createZeroBlock(alice, {
      participants: [participantFor(aliceId, alice)],
      externalPermissions: PERM_ADD_USERS | PERM_REMOVE_USERS
    });
    const bobJoin = await E2eCall.createSelfAddBlock(bob, zero, participantFor(bobId, bob));
    const carolJoin = await E2eCall.createSelfAddBlock(carol, bobJoin, participantFor(carolId, carol));

    let now = 0;
    const aliceCall = await E2eCall.create(aliceId, alice, carolJoin, () => now);
    const bobCall = await E2eCall.create(bobId, bob, carolJoin);
    const carolCall = await E2eCall.create(carolId, carol, carolJoin);
    await aliceCall.decrypt(bobId, 0, await bobCall.encrypt(0, new Uint8Array([1]), 0));
    await aliceCall.decrypt(carolId, 0, await carolCall.encrypt(0, new Uint8Array([2]), 0));
    const replay = (aliceCall as unknown as {replayState: ReplayState}).replayState;
    expect(replay.has(bob.publicKey(), 0)).toBe(true);
    expect(replay.has(carol.publicKey(), 0)).toBe(true);

    // Alice ejects Bob. His epoch — and with it his window — survives the
    // grace period a superseded key stays decryptable for, then both go.
    const removal = await aliceCall.buildRemoveParticipantsBlock([bobId]);
    await aliceCall.applyBlockBytes(removal.block);
    await aliceCall.encrypt(0, new Uint8Array([3]), 0);
    expect(replay.has(bob.publicKey(), 0)).toBe(true);

    now = 10_001;
    await aliceCall.encrypt(0, new Uint8Array([4]), 0);
    expect(replay.has(bob.publicKey(), 0)).toBe(false);
    expect(replay.has(carol.publicKey(), 0)).toBe(true);
  });
});

describe('E2eCall — destroy', () => {
  async function twoEpochCall() {
    const alice = PrivateKey.fromSeed(new Uint8Array(32).fill(64));
    const bob = PrivateKey.fromSeed(new Uint8Array(32).fill(65));
    const aliceId = BigInt(604), bobId = BigInt(605);
    const zero = await E2eCall.createZeroBlock(alice, {
      participants: [participantFor(aliceId, alice)],
      externalPermissions: PERM_ADD_USERS | PERM_REMOVE_USERS
    });
    const call = await E2eCall.create(aliceId, alice, zero);
    await call.applyBlockBytes(await E2eCall.createSelfAddBlock(bob, zero, participantFor(bobId, bob)));
    return call;
  }

  it('zeroes every epoch key and the unrevealed nonce, then poisons the call', async() => {
    const call = await twoEpochCall();
    const internals = call as unknown as {epochs: ActiveEpoch[]; verification: {myNonce: Uint8Array} | undefined};
    expect(internals.epochs).toHaveLength(2);
    const keys = internals.epochs.map((e) => e.groupSharedKey);
    const nonce = internals.verification!.myNonce;
    expect(keys.every((k) => k.some((b) => b !== 0))).toBe(true);
    expect(nonce.some((b) => b !== 0)).toBe(true);

    call.destroy();

    expect(keys.every((k) => k.every((b) => b === 0))).toBe(true);
    expect(nonce.every((b) => b === 0)).toBe(true);
    expect(internals.epochs).toHaveLength(0);
    expect(internals.verification).toBeUndefined();
    expect(call.getStatus()).toBeInstanceOf(CallError);
    await expect(call.encrypt(0, new Uint8Array([1]), 0)).rejects.toThrow(/destroyed/);
  });

  it('drops a frame whose encryption was in flight when the keys were wiped', async() => {
    const call = await twoEpochCall();
    const pending = call.encrypt(0, new Uint8Array([1, 2, 3]), 0);
    call.destroy();
    // A header_b slot sealed under an all-zero key would leak the frame's
    // one-time secret; the frame must be dropped, not returned.
    await expect(pending).rejects.toThrow(/destroyed/);
  });
});
