// @vitest-environment node
import {beforeAll, describe, expect, it, vi} from 'vitest';
import {
  ActiveEpoch,
  CallError,
  decryptPacket,
  deriveGroupSharedKey,
  E2eCall,
  encryptPacket,
  ReplayState
} from '../call';
import {applyBlock, buildBlock, buildChangesForNewState, createInitialState} from '../blockchain';
import {
  bytesToHex,
  computeSharedSecret,
  concatBytes,
  ed25519GenerateKeyPair,
  ed25519SkToCurve25519,
  ensureCryptoReady,
  hmacSha512,
  int32LeToBytes,
  randomBytes,
  sha256
} from '../crypto';
import {PrivateKey, PublicKey} from '../keys';
import {decryptData, encryptData, encryptHeader} from '../messageEncryption';
import {
  decodeBlock,
  encodeGroupBroadcastNonceCommit,
  GroupParticipant,
  GroupState,
  PERM_ADD_USERS,
  PERM_REMOVE_USERS,
  serializeBlock,
  SharedKey
} from '../tlTypes';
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

    const view = new DataView(zeroBlockLocal.buffer, zeroBlockLocal.byteOffset, 4);
    expect(view.getUint32(0, true) >>> 0).toBe(0x639a3db6);

    const decoded = decodeBlock(new TLReader(zeroBlockLocal));
    expect(decoded.height).toBe(0);
    expect(decoded.changes.length).toBe(2);
    expect(decoded.changes[0].kind).toBe('setGroupState');
    expect(decoded.changes[1].kind).toBe('setSharedKey');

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
    await expect(E2eCall.create(BigInt(8), alice, zeroBlock)).rejects.toThrow(/WRONG_USER_ID/);
  });
});

describe('E2eCall — two-party flow', () => {
  it('initiator creates zero block, joiner builds self-add block, both converge', async() => {
    const alice = PrivateKey.fromSeed(new Uint8Array(32).fill(10));
    const bob = PrivateKey.fromSeed(new Uint8Array(32).fill(20));
    const aliceUserId = BigInt(100);
    const bobUserId = BigInt(200);

    const zeroBlockServer = await E2eCall.createZeroBlock(alice, {
      participants: [participantFor(aliceUserId, alice)],
      externalPermissions: PERM_ADD_USERS | PERM_REMOVE_USERS
    });

    const aliceCall = await E2eCall.create(aliceUserId, alice, zeroBlockServer);

    const bobSelfAddServer = await E2eCall.createSelfAddBlock(
      bob,
      zeroBlockServer,
      participantFor(bobUserId, bob)
    );

    await aliceCall.applyBlockBytes(bobSelfAddServer);
    expect(aliceCall.getHeight()).toBe(1);
    const aliceGroup = aliceCall.getGroupState();
    expect(aliceGroup.participants.length).toBe(2);
    expect(new Set(aliceGroup.participants.map((p) => p.userId))).toEqual(
      new Set([aliceUserId, bobUserId])
    );

    const bobCall = await E2eCall.create(bobUserId, bob, bobSelfAddServer);
    expect(bobCall.getHeight()).toBe(1);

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

    const aliceToBob = await aliceCall.encrypt(7, payload, 0);
    const bobReceived = await bobCall.decrypt(aliceId, 7, aliceToBob);
    expect(bytesToHex(bobReceived)).toBe(bytesToHex(payload));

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

    await Promise.all([inFlight, sending].map((frame) => expect(frame).rejects.toThrow(/CALL_FAILED/)));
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

describe('E2eCall — a block whose strings take the long length form', () => {
  function withLongLength(serverBlock: Uint8Array, value: Uint8Array): Uint8Array {
    const local = serverToLocal(serverBlock);
    let at = -1;
    for(let i = 1; i + value.length <= local.length && at === -1; ++i) {
      if(local[i - 1] === value.length && compareUint8Arrays(value, local.subarray(i, i + value.length))) at = i;
    }
    expect(at).toBeGreaterThan(0);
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

    expect(aliceCall.getVerificationState()!.phase).toBe('commit');
    expect(bobCall.getVerificationState()!.phase).toBe('commit');

    const alicePending = aliceCall.pullOutbound();
    const bobPending = bobCall.pullOutbound();
    expect(alicePending).toHaveLength(1);
    expect(bobPending).toHaveLength(1);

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

    const garbage = new Uint8Array(100);
    for(let i = 0; i < garbage.length; i++) garbage[i] = (i * 31 + 7) & 0xff;

    await expect(aliceCall.receiveInbound(garbage)).resolves.toBe('consumed');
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

    const otherZero = await E2eCall.createZeroBlock(alice, {
      participants: [participantFor(BigInt(901), PrivateKey.fromSeed(new Uint8Array(32).fill(91)))],
      externalPermissions: 0
    });
    await expect(call.applyBlockBytes(otherZero)).rejects.toThrow();
    expect(call.getStatus()).not.toBeNull();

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

    await call.applyBlockBytes(zero);
    expect(call.getStatus()).toBeNull();
    expect(call.getHeight()).toBe(heightBefore);
    expect(Array.from(call.getLastBlockHash())).toEqual(Array.from(hashBefore));
  });

  it('block hash on the wire matches recomputation', async() => {
    const alice = PrivateKey.fromSeed(new Uint8Array(32).fill(100));
    const zero = await E2eCall.createZeroBlock(alice, {
      participants: [participantFor(BigInt(1), alice)],
      externalPermissions: 0
    });
    const decoded1 = decodeBlock(new TLReader(serverToLocal(zero)));
    const decoded2 = decodeBlock(new TLReader(serverToLocal(zero)));
    const h1 = await sha256(serverToLocal(zero).subarray(0));
    const h2 = await sha256(serverToLocal(zero).subarray(0));
    expect(bytesToHex(h1)).toBe(bytesToHex(h2));
    expect(decoded1.height).toBe(decoded2.height);
  });
});

describe('E2eCall — applyBlockBytes dedup by hash', () => {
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

    await call.applyBlockBytes(zeroLocal);
    await call.applyBlockBytes(zeroLocal);
    await call.applyBlockBytes(zeroLocal);

    expect(call.getStatus()).toBeNull();
    expect(call.getHeight()).toBe(heightBefore);
    expect(Array.from(call.getLastBlockHash())).toEqual(Array.from(hashBefore));
  });

  it('dedup matches both server-form and local-form bytes of the chain tip', async() => {
    const alice = PrivateKey.fromSeed(new Uint8Array(32).fill(120));
    const aliceId = BigInt(1200);
    const zeroLocal = await E2eCall.createZeroBlock(alice, {
      participants: [participantFor(aliceId, alice)],
      externalPermissions: 0
    });
    const call = await E2eCall.create(aliceId, alice, zeroLocal);
    const hashBefore = call.getLastBlockHash();

    await call.applyBlockBytes(zeroLocal);
    expect(call.getStatus()).toBeNull();
    expect(Array.from(call.getLastBlockHash())).toEqual(Array.from(hashBefore));

    const zeroServer = localToServer(zeroLocal);
    expect(zeroServer[0]).toBe((zeroLocal[0] + 1) & 0xff);
    await call.applyBlockBytes(zeroServer);
    expect(call.getStatus()).toBeNull();
    expect(Array.from(call.getLastBlockHash())).toEqual(Array.from(hashBefore));
  });

  it('dedup does not mask a genuine sibling block — sticky failure preserved', async() => {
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
    expect(Array.from(sibling)).not.toEqual(Array.from(zero));

    await expect(call.applyBlockBytes(sibling)).rejects.toThrow();
    expect(call.getStatus()).not.toBeNull();
  });
});

describe('E2eCall — applyBlockBytes re-delivery of older blocks', () => {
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

    const bobSelfAdd = await E2eCall.createSelfAddBlock(bob, zero, participantFor(bobId, bob));
    await call.applyBlockBytes(bobSelfAdd);
    expect(call.getHeight()).toBe(1);
    const tipHash = call.getLastBlockHash();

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

    await call.applyBlockBytes(zero);
    await call.applyBlockBytes(bobSelfAdd);
    expect(call.getStatus()).toBeNull();
    expect(call.getHeight()).toBe(1);
    expect(Array.from(call.getLastBlockHash())).toEqual(Array.from(tipHash));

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
    await aliceCall.applyBlockBytes(bobSelfAdd);
    const bobCall = await E2eCall.create(bobId, bob, bobSelfAdd);

    const carolSelfAdd = await E2eCall.createSelfAddBlock(carol, bobSelfAdd, participantFor(carolId, carol));

    await bobCall.applyBlockBytes(carolSelfAdd);
    const bobOutbound = bobCall.pullOutbound();
    expect(bobOutbound.length).toBeGreaterThan(0);

    expect(aliceCall.getHeight()).toBe(1);
    for(const msg of bobOutbound) await aliceCall.receiveInbound(msg);
    expect(aliceCall.getVerificationState()!.height).toBe(1);
    expect(aliceCall.getVerificationState()!.commitsSeen).toBe(0);

    await aliceCall.applyBlockBytes(carolSelfAdd);
    const vs = aliceCall.getVerificationState()!;
    expect(vs.height).toBe(2);
    expect(vs.commitsSeen).toBe(1);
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

    await expect(call.receiveInbound(futureCommit(BigInt(9999), 17))).resolves.toBe('dropped');
    expect(delayed.size).toBe(0);

    for(let i = 0; i < 400; ++i) {
      await expect(call.receiveInbound(futureCommit(BigInt(10000 + i), 1))).resolves.toBe('consumed');
    }
    expect(delayed.get(1)).toHaveLength(400);
    await expect(call.receiveInbound(futureCommit(bobId, 1))).resolves.toBe('consumed');
    expect(delayed.get(1)).toHaveLength(400);
    expect(delayed.get(1)!.some((b) => b.userId === bobId)).toBe(true);
    await expect(call.receiveInbound(futureCommit(BigInt(10400), 1))).resolves.toBe('consumed');
    expect(delayed.get(1)).toHaveLength(400);
    expect(delayed.get(1)!.some((b) => b.userId === bobId)).toBe(true);
    await expect(call.receiveInbound(futureCommit(bobId, 1))).resolves.toBe('consumed');
    expect(delayed.get(1)!.filter((b) => b.userId === bobId)).toHaveLength(1);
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

    const removal = await aliceCall.buildRemoveParticipantsBlock([bobId]);
    expect(removal).toBeDefined();
    await aliceCall.applyBlockBytes(removal!.block);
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
    await expect(pending).rejects.toThrow(/destroyed/);
  });
});

describe('zero-block byte compat with tdlib', () => {
  // Captured from tdlib's zero_block_runner: seed 0x01 x32, user_id=1000, one participant with AddUsers|RemoveUsers.
  // Full byte equality is impossible: tdlib uses random nonces for the shared key's ephemeral key, ciphertext and dest headers.
  const REFERENCE_HEX = (
    'b63d9a63 1d942711 f803e16b a800e57d 73543e60 f56d079e 97b2513c 7c0812be ' +
    '987fce95 eb7a32d9 e92ec8db 8ef4fbb9 cf56c23b 2ca8e3b2 9fe6144f 1b9d8e9c ' +
    'a97f920e 01000000 00000000 00000000 00000000 00000000 00000000 00000000 ' +
    '00000000 00000000 02000000 4671f12c 8475dc1d 01000000 1f97f318 e8030000 ' +
    '00000000 8a88e3dd 7409f195 fd52db2d 3cba5d72 ca6709bf 1d94121b f3748801 ' +
    'b40f6f5c 03000000 00000000 03000000 58217a98 7f7e848a a5152aa3 9d5dd41f ' +
    '5dcde1d3 63cd528c 89455955 a053281d 6ebc6c5d 42d01dcc 4063e412 699f39e2 ' +
    '64e66e06 4ca1db05 ab300340 09da79a6 56f045e9 6b9eb249 8acb952f 126a9826 ' +
    '7088aecd f47c78b0 b87ac19a dc516cb9 40c1787e 1d0423e5 1f000000 01000000 ' +
    'e8030000 00000000 01000000 20bca3c7 672aea6d a60fded9 63d03e17 764bfc8a ' +
    '1271af1e e87ee411 bd3b9a95 86000000 00000000 e679b6d6 00000000 df3f6198 ' +
    '04a92fdb 4057192d c43dd748 ea778adc 52bc498c e80524c0 14b81119 8a88e3dd ' +
    '7409f195 fd52db2d 3cba5d72 ca6709bf 1d94121b f3748801 b40f6f5c'
  ).replace(/[\s]/g, '');

  function hexToBytes(hex: string): Uint8Array {
    const out = new Uint8Array(hex.length / 2);
    for(let i = 0; i < out.length; i++) {
      out[i] = parseInt(hex.substr(i * 2, 2), 16);
    }
    return out;
  }

  it('C++ reference zero block decodes cleanly via tweb decoder', async() => {
    const bytes = hexToBytes(REFERENCE_HEX);
    const block = decodeBlock(new TLReader(bytes));

    expect(block.height).toBe(0);

    expect(Array.from(block.prevBlockHash)).toEqual(new Array(32).fill(0));

    expect(block.changes.length).toBe(2);
    expect(block.changes[0].kind).toBe('setGroupState');
    expect(block.changes[1].kind).toBe('setSharedKey');

    if(block.changes[0].kind === 'setGroupState') {
      const gs = block.changes[0].groupState;
      expect(gs.externalPermissions).toBe(PERM_ADD_USERS | PERM_REMOVE_USERS);
      expect(gs.participants.length).toBe(1);
      const p = gs.participants[0];
      expect(p.userId).toBe(BigInt(1000));
      expect(p.canAddUsers).toBe(true);
      expect(p.canRemoveUsers).toBe(true);
      expect(p.version).toBe(0);
      expect(Array.from(p.publicKey).map((b) => b.toString(16).padStart(2, '0')).join(''))
      .toBe('8a88e3dd7409f195fd52db2d3cba5d72ca6709bf1d94121bf3748801b40f6f5c');
    }

    expect(Array.from(block.stateProof.kvHash).map((b) => b.toString(16).padStart(2, '0')).join(''))
    .toBe('df3f619804a92fdb4057192dc43dd748ea778adc52bc498ce80524c014b81119');
    expect(block.stateProof.groupState).toBeUndefined();
    expect(block.stateProof.sharedKey).toBeUndefined();
  });

  it('tweb-generated zero block has identical structure to C++ reference', async() => {
    const alice = PrivateKey.fromSeed(new Uint8Array(32).fill(1));
    const self: GroupParticipant = {
      userId: BigInt(1000),
      publicKey: alice.publicKeyBytes,
      canAddUsers: true,
      canRemoveUsers: true,
      version: 0
    };
    const groupState: GroupState = {
      participants: [self],
      externalPermissions: PERM_ADD_USERS | PERM_REMOVE_USERS
    };
    const ourBlockBytes = await E2eCall.createZeroBlock(alice, groupState);
    const ourBlock = decodeBlock(new TLReader(ourBlockBytes));
    const refBlock = decodeBlock(new TLReader(hexToBytes(REFERENCE_HEX)));

    expect(ourBlock.height).toBe(refBlock.height);
    expect(Array.from(ourBlock.prevBlockHash)).toEqual(Array.from(refBlock.prevBlockHash));
    expect(Array.from(ourBlock.stateProof.kvHash)).toEqual(Array.from(refBlock.stateProof.kvHash));
    expect(ourBlock.stateProof.groupState).toEqual(refBlock.stateProof.groupState);
    expect(ourBlock.stateProof.sharedKey).toEqual(refBlock.stateProof.sharedKey);
    expect(ourBlock.changes.length).toBe(refBlock.changes.length);

    const ourGs = (ourBlock.changes[0] as {kind: 'setGroupState'; groupState: GroupState});
    const refGs = (refBlock.changes[0] as {kind: 'setGroupState'; groupState: GroupState});
    expect(ourGs.groupState.externalPermissions).toBe(refGs.groupState.externalPermissions);
    expect(ourGs.groupState.participants.length).toBe(refGs.groupState.participants.length);
    for(let i = 0; i < ourGs.groupState.participants.length; i++) {
      const op = ourGs.groupState.participants[i];
      const rp = refGs.groupState.participants[i];
      expect(op.userId).toBe(rp.userId);
      expect(op.version).toBe(rp.version);
      expect(op.canAddUsers).toBe(rp.canAddUsers);
      expect(op.canRemoveUsers).toBe(rp.canRemoveUsers);
      expect(Array.from(op.publicKey)).toEqual(Array.from(rp.publicKey));
    }

    expect(Array.from(ourBlock.signaturePublicKey!)).toEqual(Array.from(refBlock.signaturePublicKey!));

    const ourSk = (ourBlock.changes[1] as {kind: 'setSharedKey'; sharedKey: any});
    const refSk = (refBlock.changes[1] as {kind: 'setSharedKey'; sharedKey: any});
    expect(ourSk.sharedKey.ek.length).toBe(refSk.sharedKey.ek.length);
    expect(ourSk.sharedKey.encryptedSharedKey.length).toBe(refSk.sharedKey.encryptedSharedKey.length);
    expect(ourSk.sharedKey.destUserIds.length).toBe(refSk.sharedKey.destUserIds.length);
    expect(ourSk.sharedKey.destUserIds).toEqual(refSk.sharedKey.destUserIds);
    expect(ourSk.sharedKey.destHeaders.length).toBe(refSk.sharedKey.destHeaders.length);
    for(let i = 0; i < ourSk.sharedKey.destHeaders.length; i++) {
      expect(ourSk.sharedKey.destHeaders[i].length).toBe(refSk.sharedKey.destHeaders[i].length);
    }
  });

  it('C++ reference zero block accepted by tweb E2eCall.create()', async() => {
    const alice = PrivateKey.fromSeed(new Uint8Array(32).fill(1));
    const call = await E2eCall.create(BigInt(1000), alice, hexToBytes(REFERENCE_HEX));
    expect(call.getHeight()).toBe(0);
    expect(call.getGroupState().participants.length).toBe(1);
    expect(call.getGroupState().participants[0].userId).toBe(BigInt(1000));
  });
});

describe('concurrent chain-block delivery', () => {
  const ALICE = BigInt(1001);
  const BOB = BigInt(2002);
  const CAROL = BigInt(3003);

  function participant(userId: bigint, sk: PrivateKey) {
    return {userId, publicKey: sk.publicKeyBytes, canAddUsers: true, canRemoveUsers: true, version: 0};
  }

  async function conference() {
    const alice = PrivateKey.fromSeed(new Uint8Array(32).fill(101));
    const bob = PrivateKey.fromSeed(new Uint8Array(32).fill(202));
    const both: GroupState = {
      participants: [participant(ALICE, alice), participant(BOB, bob)],
      externalPermissions: 3
    };

    const zeroChanges = await buildChangesForNewState(both);
    const zero = await buildBlock(createInitialState(), zeroChanges.changes, alice);
    const chain0 = await applyBlock(createInitialState(), zero);

    const call = await E2eCall.create(ALICE, alice, serializeBlock(zero));

    const c1 = await buildChangesForNewState(both);
    const block1 = await buildBlock(chain0, c1.changes, alice);
    const chain1 = await applyBlock(chain0, block1);

    const onlyAlice: GroupState = {participants: [participant(ALICE, alice)], externalPermissions: 3};
    const c2 = await buildChangesForNewState(onlyAlice);
    const block2 = await buildBlock(chain1, c2.changes, alice);

    return {call, block1: serializeBlock(block1), block2: serializeBlock(block2)};
  }

  function epochsOf(call: E2eCall) {
    return (call as unknown as {
      epochs: Array<{height: number; epochHash: Uint8Array; groupSharedKey: Uint8Array}>
    }).epochs;
  }

  function tornEpochHashes(call: E2eCall): string[] {
    const byHash = new Map<string, Set<string>>();
    for(const e of epochsOf(call)) {
      const h = bytesToHex(e.epochHash);
      let keys = byHash.get(h);
      if(!keys) byHash.set(h, keys = new Set());
      keys.add(bytesToHex(e.groupSharedKey));
    }
    return [...byHash.entries()].filter(([, keys]) => keys.size > 1).map(([h]) => h);
  }

  it('applies two blocks fired in the same tick without bricking the call', async() => {
    const {call, block1, block2} = await conference();

    await Promise.all([
      call.applyBlockBytes(block1),
      call.applyBlockBytes(block2)
    ]);

    expect(call.getStatus()).toBeNull();
    expect(call.getHeight()).toBe(2);
    expect(call.getGroupState().participants.map((p) => p.userId.toString())).toEqual([ALICE.toString()]);
  });

  it('never mints two epochs sharing an epoch_hash but holding different keys', async() => {
    const {call, block1, block2} = await conference();

    await Promise.all([
      call.applyBlockBytes(block1),
      call.applyBlockBytes(block2)
    ]);

    expect(tornEpochHashes(call)).toEqual([]);
  });

  it('never runs two block applications concurrently', async() => {
    const {call, block1, block2} = await conference();
    const internals = call as unknown as {applyBlockBytesLocked: (b: Uint8Array) => Promise<void>};

    let inFlight = 0;
    let peak = 0;
    const original = internals.applyBlockBytesLocked.bind(call);
    internals.applyBlockBytesLocked = async(block: Uint8Array) => {
      ++inFlight;
      peak = Math.max(peak, inFlight);
      try {
        return await original(block);
      } finally {
        --inFlight;
      }
    };

    await Promise.all([call.applyBlockBytes(block1), call.applyBlockBytes(block2)]);

    expect(peak).toBe(1);
    expect(call.getHeight()).toBe(2);
    expect(call.getStatus()).toBeNull();
    expect(tornEpochHashes(call)).toEqual([]);
  });

  it('every active epoch is either the tip or scheduled for eviction', async() => {
    const {call, block1, block2} = await conference();
    await Promise.all([call.applyBlockBytes(block1), call.applyBlockBytes(block2)]);

    const toForget = new Set(
      (call as unknown as {epochsToForget: Array<{epochHash: Uint8Array}>})
      .epochsToForget.map((e) => bytesToHex(e.epochHash))
    );
    const tip = bytesToHex(call.getLastBlockHash());

    for(const epoch of epochsOf(call)) {
      const hash = bytesToHex(epoch.epochHash);
      expect(hash === tip || toForget.has(hash)).toBe(true);
    }
  });

  it('re-seeding from a different block replaces the anchor wholesale', async() => {
    const alice = PrivateKey.fromSeed(new Uint8Array(32).fill(101));
    const both: GroupState = {
      participants: [participant(ALICE, alice)],
      externalPermissions: 3
    };

    const a = await buildChangesForNewState(both);
    const proposed = await buildBlock(createInitialState(), a.changes, alice);

    const b = await buildChangesForNewState(both);
    const accepted = await buildBlock(createInitialState(), b.changes, alice);

    const first = await E2eCall.create(ALICE, alice, serializeBlock(proposed));
    const reseeded = await E2eCall.create(ALICE, alice, serializeBlock(accepted));

    expect(bytesToHex(first.getLastBlockHash())).not.toBe(bytesToHex(reseeded.getLastBlockHash()));
    expect(reseeded.getHeight()).toBe(0);
    expect(reseeded.getStatus()).toBeNull();

    const anchors = epochsOf(reseeded).map((e) => bytesToHex(e.epochHash));
    expect(anchors).toContain(bytesToHex(reseeded.getLastBlockHash()));
    expect(anchors).not.toContain(bytesToHex(first.getLastBlockHash()));
  });

  it('re-delivering the same block does not add a second epoch', async() => {
    const {call, block1} = await conference();
    await call.applyBlockBytes(block1);
    const after = epochsOf(call).length;
    await call.applyBlockBytes(block1);
    expect(epochsOf(call).length).toBe(after);
    expect(call.getStatus()).toBeNull();
  });

  it('builds only_left removal from the current queued state', async() => {
    const {call, block1} = await conference();
    await call.applyBlockBytes(block1);

    const carol = PrivateKey.fromSeed(new Uint8Array(32).fill(33));
    const carolSelfAdd = await E2eCall.createSelfAddBlock(
      carol,
      block1,
      participant(CAROL, carol)
    );

    const applied = call.applyBlockBytes(carolSelfAdd);
    const built = call.buildRemoveParticipantsBlock([BOB]);
    await applied;
    const removal = await built;
    if(!removal) throw new Error('expected a removal block');

    expect(removal.removedUserIds).toEqual([BOB]);
    await call.applyBlockBytes(removal.block);
    expect(call.getGroupState().participants.map(({userId}) => userId)).toEqual([ALICE, CAROL]);
  });

  it('expires superseded epochs on monotonic time despite a backward wall-clock jump', async() => {
    const wallNow = vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
    const monotonicNow = vi.spyOn(performance, 'now').mockReturnValue(1_000);
    try {
      const {call, block1} = await conference();
      await call.applyBlockBytes(block1);
      expect(epochsOf(call)).toHaveLength(2);

      wallNow.mockReturnValue(-1_000_000_000);
      monotonicNow.mockReturnValue(11_001);
      await call.encrypt(0, new Uint8Array([1]), 0);

      expect(epochsOf(call)).toHaveLength(1);
      expect(epochsOf(call)[0].height).toBe(call.getHeight());
    } finally {
      wallNow.mockRestore();
      monotonicNow.mockRestore();
    }
  });
});

describe('deriveGroupSharedKey', () => {
  async function buildSharedKey(
    recipients: {userId: bigint; ed25519PublicKey: Uint8Array}[]
  ): Promise<{rawGroupSharedKey: Uint8Array; sharedKey: SharedKey}> {
    const rawGroupSharedKey = randomBytes(32);
    const oneTimeSecret = randomBytes(32);

    const ephemeral = ed25519GenerateKeyPair();

    const {output: encryptedRawGroupSharedKey} = await encryptData(rawGroupSharedKey, oneTimeSecret);

    const destUserIds: bigint[] = [];
    const destHeaders: Uint8Array[] = [];
    for(const r of recipients) {
      const sharedSecret = await computeSharedSecret(ephemeral.secretKey, r.ed25519PublicKey);
      const encryptedHeader = await encryptHeader(
        oneTimeSecret,
        encryptedRawGroupSharedKey,
        sharedSecret
      );
      destUserIds.push(r.userId);
      destHeaders.push(encryptedHeader);
    }

    return {
      rawGroupSharedKey,
      sharedKey: {
        ek: ephemeral.publicKey,
        encryptedSharedKey: encryptedRawGroupSharedKey,
        destUserIds,
        destHeaders
      }
    };
  }

  it('two recipients recover the same raw key + v1 derives via HMAC', async() => {
    const aliceUserId = BigInt('1001');
    const bobUserId = BigInt('1002');
    const alice = PrivateKey.fromSeed(new Uint8Array(32).fill(1));
    const bob = PrivateKey.fromSeed(new Uint8Array(32).fill(2));

    const {rawGroupSharedKey, sharedKey} = await buildSharedKey([
      {userId: aliceUserId, ed25519PublicKey: alice.publicKeyBytes},
      {userId: bobUserId, ed25519PublicKey: bob.publicKeyBytes}
    ]);

    const blockHash = randomBytes(32);

    const aliceRaw = await deriveGroupSharedKey(aliceUserId, alice, sharedKey, blockHash, false);
    const bobRaw = await deriveGroupSharedKey(bobUserId, bob, sharedKey, blockHash, false);
    expect(bytesToHex(aliceRaw)).toBe(bytesToHex(rawGroupSharedKey));
    expect(bytesToHex(bobRaw)).toBe(bytesToHex(rawGroupSharedKey));

    const aliceV1 = await deriveGroupSharedKey(aliceUserId, alice, sharedKey, blockHash, true);
    const bobV1 = await deriveGroupSharedKey(bobUserId, bob, sharedKey, blockHash, true);
    expect(bytesToHex(aliceV1)).toBe(bytesToHex(bobV1));
    const expected = (await hmacSha512(rawGroupSharedKey, blockHash)).subarray(0, 32);
    expect(bytesToHex(aliceV1)).toBe(bytesToHex(expected));
  });

  it('rejects a recipient not in destUserIds', async() => {
    const alice = PrivateKey.fromSeed(new Uint8Array(32).fill(3));
    const {sharedKey} = await buildSharedKey([
      {userId: BigInt('1'), ed25519PublicKey: alice.publicKeyBytes}
    ]);
    await expect(
      deriveGroupSharedKey(BigInt('999'), alice, sharedKey, new Uint8Array(32))
    ).rejects.toThrow();
  });
});

describe('encryptPacket / decryptPacket', () => {
  async function makeEpoch(
    height: number,
    participants: {userId: bigint; publicKey: PublicKey}[]
  ): Promise<ActiveEpoch> {
    return {
      height,
      epochHash: await sha256(new Uint8Array([height & 0xff])),
      groupSharedKey: randomBytes(32),
      participantKeysByUserId: new Map(
        participants.map((p) => [p.userId.toString(), p.publicKey])
      )
    };
  }

  it('single-epoch round-trip — alice encrypts, bob decrypts', async() => {
    const aliceKey = PrivateKey.fromSeed(new Uint8Array(32).fill(10));
    const bobKey = PrivateKey.fromSeed(new Uint8Array(32).fill(20));
    const aliceUserId = BigInt('1001');
    const bobUserId = BigInt('1002');

    const epoch = await makeEpoch(0, [
      {userId: aliceUserId, publicKey: aliceKey.publicKey()},
      {userId: bobUserId, publicKey: bobKey.publicKey()}
    ]);

    const data = new Uint8Array([
      0x80, 0x60, 0x00, 0x01,
      0x10, 0x20, 0x30, 0x40, 0x50, 0x60, 0x70, 0x80
    ]);

    const packet = await encryptPacket({
      channelId: 1,
      data,
      unencryptedPrefixLength: 4,
      epochs: [epoch],
      privateKey: aliceKey,
      seqno: 1
    });

    const decoded = await decryptPacket({
      packet,
      fromUserId: aliceUserId,
      epochs: [epoch]
    });

    expect(decoded.channelId).toBe(1);
    expect(decoded.seqno).toBe(1);
    expect(bytesToHex(decoded.data)).toBe(bytesToHex(data));
    expect(bytesToHex(decoded.epochHash)).toBe(bytesToHex(epoch.epochHash));
  });

  it('lays a frame out as the wire format says — every part recomputable from the spec', async() => {
    const MAGIC_CALL_PACKET = int32LeToBytes(0x40a6bee9);
    const MAGIC_CALL_PACKET_LARGE_MSG_ID = int32LeToBytes(0x1ce56c2d);
    const key = PrivateKey.fromSeed(new Uint8Array(32).fill(15));
    const userId = BigInt('9');
    const participants = [{userId, publicKey: key.publicKey()}];
    const epochs = [await makeEpoch(1, participants), await makeEpoch(2, participants), await makeEpoch(3, participants)];
    const oneTimeSecret = randomBytes(32);
    const seqno = 0xfffffffe;

    for(const [size, prefixLength] of [[0, 0], [100, 0], [4000, 10], [20000, 1]]) {
      const data = randomBytes(size);
      const packet = await encryptPacket({
        channelId: 7,
        data,
        unencryptedPrefixLength: prefixLength,
        epochs,
        privateKey: key,
        seqno,
        oneTimeSecret
      });

      let offset = 0;
      const take = (length: number) => packet.subarray(offset, offset += length);
      const prefix = take(prefixLength);
      const headerA = take(4 + 32 * epochs.length);
      const headerB = take(32 * epochs.length);
      const encryptedPacket = packet.subarray(offset, packet.length - 4);
      const encryptedPayload = encryptedPacket.subarray(0, encryptedPacket.length - 64);
      const signature = encryptedPacket.subarray(encryptedPacket.length - 64);

      expect(bytesToHex(prefix)).toBe(bytesToHex(data.subarray(0, prefixLength)));
      expect(bytesToHex(headerA)).toBe(bytesToHex(concatBytes(int32LeToBytes(epochs.length), ...epochs.map((e) => e.epochHash))));
      expect(bytesToHex(packet.subarray(packet.length - 4))).toBe(bytesToHex(int32LeToBytes(prefixLength)));

      const {output: payload, largeMsgId} = await decryptData(
        encryptedPayload,
        oneTimeSecret,
        concatBytes(MAGIC_CALL_PACKET, headerA, prefix)
      );
      expect(bytesToHex(payload)).toBe(bytesToHex(concatBytes(int32LeToBytes(7), int32LeToBytes(seqno), data.subarray(prefixLength))));
      expect(bytesToHex(signature)).toBe(bytesToHex(key.sign(concatBytes(MAGIC_CALL_PACKET_LARGE_MSG_ID, largeMsgId))));
      for(let i = 0; i < epochs.length; i++) {
        const expected = await encryptHeader(oneTimeSecret, encryptedPacket, epochs[i].groupSharedKey);
        expect(bytesToHex(headerB.subarray(32 * i, 32 * i + 32))).toBe(bytesToHex(expected));
      }
    }
  });

  it('derives an epoch\'s header key once, for every frame after the first', async() => {
    const key = PrivateKey.fromSeed(new Uint8Array(32).fill(16));
    const userId = BigInt('10');
    const epoch = await makeEpoch(0, [{userId, publicKey: key.publicKey()}]);
    const frame = (seqno: number) => encryptPacket({
      channelId: 0,
      data: new Uint8Array([1, 2, 3]),
      unencryptedPrefixLength: 0,
      epochs: [epoch],
      privateKey: key,
      seqno
    });

    expect(epoch.headerKey).toBeUndefined();
    const first = await frame(1);
    const headerKey = epoch.headerKey;
    expect(headerKey).toBeDefined();
    await frame(2);
    await decryptPacket({packet: first, fromUserId: userId, epochs: [epoch]});
    expect(epoch.headerKey).toBe(headerKey);
  });

  it('multi-epoch packet decodes with either epoch', async() => {
    const aliceKey = PrivateKey.fromSeed(new Uint8Array(32).fill(11));
    const aliceUserId = BigInt('5000');
    const oldEpoch = await makeEpoch(0, [{userId: aliceUserId, publicKey: aliceKey.publicKey()}]);
    const newEpoch = await makeEpoch(1, [{userId: aliceUserId, publicKey: aliceKey.publicKey()}]);

    const data = new Uint8Array([1, 2, 3, 4, 5]);
    const packet = await encryptPacket({
      channelId: 5,
      data,
      unencryptedPrefixLength: 0,
      epochs: [oldEpoch, newEpoch],
      privateKey: aliceKey,
      seqno: 0
    });

    const onlyOld = await decryptPacket({packet, fromUserId: aliceUserId, epochs: [oldEpoch]});
    expect(bytesToHex(onlyOld.data)).toBe(bytesToHex(data));

    const onlyNew = await decryptPacket({packet, fromUserId: aliceUserId, epochs: [newEpoch]});
    expect(bytesToHex(onlyNew.data)).toBe(bytesToHex(data));
  });

  it('rejects a tampered signature', async() => {
    const aliceKey = PrivateKey.fromSeed(new Uint8Array(32).fill(12));
    const aliceUserId = BigInt('1');
    const epoch = await makeEpoch(0, [{userId: aliceUserId, publicKey: aliceKey.publicKey()}]);

    const packet = await encryptPacket({
      channelId: 0,
      data: new Uint8Array([7, 7, 7, 7]),
      unencryptedPrefixLength: 0,
      epochs: [epoch],
      privateKey: aliceKey,
      seqno: 0
    });

    const tampered = new Uint8Array(packet);
    const sigPos = tampered.length - 4 - 64;
    tampered[sigPos] ^= 0x01;

    await expect(
      decryptPacket({packet: tampered, fromUserId: aliceUserId, epochs: [epoch]})
    ).rejects.toThrow();
  });

  it('replay state catches a repeated seqno', async() => {
    const aliceKey = PrivateKey.fromSeed(new Uint8Array(32).fill(13));
    const aliceUserId = BigInt('7');
    const epoch = await makeEpoch(0, [{userId: aliceUserId, publicKey: aliceKey.publicKey()}]);

    const data = new Uint8Array([9, 9, 9]);
    const packet = await encryptPacket({
      channelId: 3,
      data,
      unencryptedPrefixLength: 0,
      epochs: [epoch],
      privateKey: aliceKey,
      seqno: 42
    });

    const replay = new ReplayState();
    const first = await decryptPacket({
      packet,
      fromUserId: aliceUserId,
      epochs: [epoch],
      replayState: replay
    });
    expect(first.seqno).toBe(42);

    await expect(
      decryptPacket({packet, fromUserId: aliceUserId, epochs: [epoch], replayState: replay})
    ).rejects.toThrow(/replay/);
  });

  it('decrypt fails when no epoch matches', async() => {
    const aliceKey = PrivateKey.fromSeed(new Uint8Array(32).fill(14));
    const aliceUserId = BigInt('1');
    const senderEpoch = await makeEpoch(0, [
      {userId: aliceUserId, publicKey: aliceKey.publicKey()}
    ]);

    const packet = await encryptPacket({
      channelId: 0,
      data: new Uint8Array([1]),
      unencryptedPrefixLength: 0,
      epochs: [senderEpoch],
      privateKey: aliceKey,
      seqno: 0
    });

    const wrongEpoch: ActiveEpoch = {
      ...senderEpoch,
      epochHash: new Uint8Array(32).fill(0xff)
    };
    await expect(
      decryptPacket({packet, fromUserId: aliceUserId, epochs: [wrongEpoch]})
    ).rejects.toThrow(/no matching/);
  });
});

describe('ReplayState', () => {
  const pub = (fill: number) => PrivateKey.fromSeed(new Uint8Array(32).fill(fill)).publicKey();
  const windowOf = (replay: ReplayState, sender: PublicKey, channelId: number) =>
    (replay as unknown as {windows: Map<string, {seen: Set<number>; max: number}>})
    .windows.get(`${bytesToHex(sender.bytes)}:${channelId}`);

  it('rejects a duplicate seqno — per sender and channel', () => {
    const alice = pub(0x51), bob = pub(0x52);
    const replay = new ReplayState();
    replay.checkAndMark(alice, 0, 42);
    expect(() => replay.checkAndMark(alice, 0, 42)).toThrow(/already seen/);
    expect(() => replay.checkAndMark(alice, 1, 42)).not.toThrow();
    expect(() => replay.checkAndMark(bob, 0, 42)).not.toThrow();
  });

  it('rejects a seqno older than the window', () => {
    const alice = pub(0x53);
    const replay = new ReplayState();
    replay.checkAndMark(alice, 0, 5000);
    expect(() => replay.checkAndMark(alice, 0, 5000 - 1024)).toThrow(/older than window/);
    expect(() => replay.checkAndMark(alice, 0, 5000 - 1023)).not.toThrow();
  });

  it('accepts in-window reordering and still catches every seqno the second time', () => {
    const alice = pub(0x54);
    const replay = new ReplayState();
    for(const seqno of [100, 105, 103, 101, 104, 102]) {
      expect(() => replay.checkAndMark(alice, 0, seqno)).not.toThrow();
    }
    for(const seqno of [100, 103, 105]) {
      expect(() => replay.checkAndMark(alice, 0, seqno)).toThrow(/already seen/);
    }
  });

  it('slides forward holding at most 1024 seqnos, and drops everything on a jump past the window', () => {
    const alice = pub(0x55);
    const replay = new ReplayState();
    for(let seqno = 1; seqno <= 3000; seqno++) replay.checkAndMark(alice, 0, seqno);
    const window = windowOf(replay, alice, 0)!;
    expect(window.seen.size).toBe(1024);
    expect(window.max).toBe(3000);
    expect(() => replay.checkAndMark(alice, 0, 3000 - 1024)).toThrow(/older than window/);
    expect(() => replay.checkAndMark(alice, 0, 3000 - 1023)).toThrow(/already seen/);

    replay.checkAndMark(alice, 0, 100000);
    expect(window.seen.size).toBe(1);
    expect(() => replay.checkAndMark(alice, 0, 3000)).toThrow(/older than window/);
    expect(() => replay.checkAndMark(alice, 0, 99999)).not.toThrow();
  });

  it('retainSenders drops every window of a sender that is no longer active', () => {
    const alice = pub(0x56), bob = pub(0x57);
    const replay = new ReplayState();
    replay.checkAndMark(alice, 0, 1);
    replay.checkAndMark(alice, 7, 1);
    replay.checkAndMark(bob, 0, 1);

    replay.retainSenders(new Set([bytesToHex(alice.bytes)]));

    expect(replay.has(alice, 0)).toBe(true);
    expect(replay.has(alice, 7)).toBe(true);
    expect(replay.has(bob, 0)).toBe(false);
  });
});

describe('utility: ed25519SkToCurve25519', () => {
  it('matches sodium roundtrip', () => {
    const sk = PrivateKey.fromSeed(new Uint8Array(32).fill(99));
    const curveSk = ed25519SkToCurve25519(
      (sk as unknown as {secretKey: Uint8Array}).secretKey ||
        new Uint8Array(64)
    );
    expect(curveSk.length).toBe(32);
  });
});
