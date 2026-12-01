/*
 * What SctpSignaling holds of our own signaling while the peer has not completed the handshake: whether it
 * ever does is up to the peer, and so is how much there is to send meanwhile, so the hold is bounded - the
 * first payloads kept, the rest dropped - and it all goes out once the handshake completes.
 */
import {describe, expect, it} from 'vitest';
import ByteBuf from '@lib/calls/p2P/byteBuf';
import {SctpSignaling} from '@lib/calls/p2P/sctpSignaling';
import {crc32c} from '@helpers/number/crc32';

const SCTP_INIT = 1;
const SCTP_ABORT = 6;
const SCTP_COOKIE_ECHO = 10;
const SCTP_DATA = 0;
const MAX_PENDING_PAYLOADS = 256;
const MAX_PENDING_PAYLOADS_BYTES = 0x100000;

function createPacket(verificationTag: number, type: number, body: ByteBuf) {
  const packet = ByteBuf.alloc(16 + body.length);
  packet.writeUInt16BE(5000, 0);
  packet.writeUInt16BE(5000, 2);
  packet.writeUInt32BE(verificationTag, 4);
  packet[12] = type;
  packet.writeUInt16BE(4 + body.length, 14);
  body.copy(packet, 16);
  packet.writeUInt32LE(crc32c(packet), 8);
  return packet;
}

// * the peer starts an association and never echoes the cookie: the handshake stays in its middle
function startHalfway(signaling: SctpSignaling) {
  const body = ByteBuf.alloc(16);
  body.writeUInt32BE(0x11223344, 0);
  body.writeUInt32BE(0x500000, 4);
  body.writeUInt32BE(0xFFFFFFFF, 8);
  body.writeUInt32BE(1000, 12);
  signaling.receive(createPacket(0, SCTP_INIT, body));
  signaling.drainPackets();
}

function complete(signaling: SctpSignaling) {
  const s = signaling as any;
  signaling.receive(createPacket(s.localTag, SCTP_COOKIE_ECHO, s.cookie));
}

function countDataPackets(signaling: SctpSignaling) {
  return signaling.drainPackets().filter((packet) => packet[12] === SCTP_DATA).length;
}

// * the peer gets halfway, we have so many one-byte payloads to send, and then the peer completes: how many went out
function holdAndComplete(signaling: SctpSignaling, count: number) {
  startHalfway(signaling);
  for(let i = 0; i < count; ++i) {
    expect(signaling.wrapPayload(ByteBuf.wrap([i & 0xFF]))).toBeUndefined();
  }

  complete(signaling);
  return countDataPackets(signaling);
}

describe('SctpSignaling payloads held for the handshake', () => {
  it('holds no more than so many, and sends them once the handshake completes', () => {
    expect(holdAndComplete(new SctpSignaling(), MAX_PENDING_PAYLOADS + 40)).toBe(MAX_PENDING_PAYLOADS);
  });

  it('holds no more than so many bytes', () => {
    const signaling = new SctpSignaling();
    startHalfway(signaling);

    const size = MAX_PENDING_PAYLOADS_BYTES / 2 - 1;
    for(let i = 0; i < 3; ++i) {
      signaling.wrapPayload(ByteBuf.alloc(size));
    }

    complete(signaling);
    expect(countDataPackets(signaling)).toBe(2);
  });

  it('counts afresh once they have gone out, and after the peer has reset the association', () => {
    const signaling = new SctpSignaling();
    expect(holdAndComplete(signaling, MAX_PENDING_PAYLOADS)).toBe(MAX_PENDING_PAYLOADS);

    signaling.receive(createPacket((signaling as any).localTag, SCTP_ABORT, ByteBuf.alloc(0)));
    expect(holdAndComplete(signaling, MAX_PENDING_PAYLOADS)).toBe(MAX_PENDING_PAYLOADS);
  });
});
