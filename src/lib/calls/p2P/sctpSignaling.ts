/*
 * Software SCTP framing for tgcalls v3 (13.0.0) call signaling.
 * Ported from Telegram Web A (telegram-tt) — src/api/gramjs/methods/sctpSignaling.ts
 */

import {logger} from '@lib/logger';
import ByteBuf from '@lib/calls/p2P/byteBuf';
import {crc32c} from '@helpers/number/crc32';

const DEBUG_CALLS = true;
const log = logger('CALL-SCTP');

type SctpChunk = {
  type: number;
  flags: number;
  body: ByteBuf;
};

type SctpDataChunk = {
  flags: number;
  body: ByteBuf;
};

const SCTP_PORT = 5000;
const SCTP_RECEIVE_WINDOW = 0x500000;
const SCTP_MAX_PENDING_PEER_DATA_CHUNKS = 256;
const SCTP_MAX_PENDING_PEER_DATA_BYTES = 0x100000;
const SCTP_MAX_PENDING_PEER_TSN_GAP = 1024;
// * what we send while the handshake is incomplete: whether it completes is up to the peer, and so is how much
// * there is to send meanwhile (data channel messages and unframed packets are answered without it)
const SCTP_MAX_PENDING_PAYLOADS = 256;
const SCTP_MAX_PENDING_PAYLOADS_BYTES = 0x100000;
const SCTP_INIT_RETRY_DELAY = 1000;
const SCTP_MAX_INIT_RETRY_DELAY = 8000;
const SCTP_STREAM_ID = 0;
const SCTP_BINARY_PPID = 53;
const SCTP_INIT = 1;
const SCTP_INIT_ACK = 2;
const SCTP_SACK = 3;
const SCTP_HEARTBEAT = 4;
const SCTP_HEARTBEAT_ACK = 5;
const SCTP_ABORT = 6;
const SCTP_STATE_COOKIE = 7;
const SCTP_COOKIE_ECHO = 10;
const SCTP_COOKIE_ACK = 11;
const SCTP_DATA = 0;

export class SctpSignaling {
  private localTag = generateUint32();

  private localTsn = generateUint32();

  private localSsn = 0;

  private peerTag?: number;

  private peerInitialTsn?: number;

  private peerCumulativeTsn?: number;

  private initSent = false;

  private initSentAt: number | undefined;

  private initRetryCount = 0;

  private isEstablished = false;

  private cookie = ByteBuf.alloc(0);

  private pendingPayloads: ByteBuf[] = [];

  private pendingPayloadsSize = 0;

  private pendingPackets: number[][] = [];

  private pendingPeerData = new Map<number, SctpDataChunk>();

  private pendingPeerDataSize = 0;

  private reassembly?: ByteBuf[];
  private reassemblySize = 0;

  wrapPayload(payload: ByteBuf) {
    if(this.isEstablished && this.peerTag !== undefined) {
      return Array.from(this.createDataPacket(payload));
    }

    this.bufferPendingPayload(payload);
    if(!this.initSent) {
      return this.createInitRetryPacket();
    }

    if(this.shouldRetryInit()) {
      logSctp('INIT retrying', {
        retryCount: this.initRetryCount,
        pendingPayloadCount: this.pendingPayloads.length
      });
      return this.createInitRetryPacket();
    }

    return undefined;
  }

  // * the first payloads (the setup, the first negotiation) are the ones kept: the rest is dropped
  private bufferPendingPayload(payload: ByteBuf) {
    if(
      this.pendingPayloads.length >= SCTP_MAX_PENDING_PAYLOADS ||
      this.pendingPayloadsSize + payload.length > SCTP_MAX_PENDING_PAYLOADS_BYTES
    ) {
      logSctp('payload dropped: pending payloads buffer full', {
        length: payload.length,
        pendingCount: this.pendingPayloads.length,
        pendingBytes: this.pendingPayloadsSize
      });
      return;
    }

    this.pendingPayloads.push(payload);
    this.pendingPayloadsSize += payload.length;
  }

  private shouldRetryInit() {
    if(this.initSentAt === undefined || this.peerTag !== undefined) {
      return false;
    }

    return performance.now() - this.initSentAt >= this.getInitRetryDelay();
  }

  private getInitRetryDelay() {
    if(!this.initRetryCount) {
      return SCTP_INIT_RETRY_DELAY;
    }

    return Math.min(SCTP_INIT_RETRY_DELAY * 2 ** (this.initRetryCount - 1), SCTP_MAX_INIT_RETRY_DELAY);
  }

  private createInitRetryPacket() {
    this.initSent = true;
    this.initSentAt = performance.now();
    this.initRetryCount++;
    return Array.from(this.createInitPacket());
  }

  drainPackets() {
    const result = this.pendingPackets;
    this.pendingPackets = [];
    return result;
  }

  receive(packet: ByteBuf) {
    const payloads: ByteBuf[] = [];
    if(packet.length < 12) {
      logSctp('packet dropped: too short', {
        length: packet.length
      });
      return payloads;
    }

    if(!hasValidSctpChecksum(packet)) {
      logSctp('packet dropped: invalid CRC32C', {
        length: packet.length,
        sourcePort: packet.readUInt16BE(0),
        destinationPort: packet.readUInt16BE(2),
        verificationTag: packet.readUInt32BE(4)
      });
      return payloads;
    }

    const chunks = parseSctpChunks(packet);
    chunks.forEach((chunk) => {
      if(!this.validateVerificationTag(packet, chunk.type)) {
        logSctp('chunk dropped: invalid verification tag', {
          chunkType: chunk.type,
          verificationTag: packet.readUInt32BE(4),
          expectedVerificationTag: chunk.type === SCTP_INIT ? 0 : this.localTag
        });
        return;
      }

      if(chunk.type === SCTP_INIT) {
        this.handleInit(chunk.body);
      } else if(chunk.type === SCTP_INIT_ACK) {
        this.handleInitAck(chunk.body);
      } else if(chunk.type === SCTP_COOKIE_ECHO) {
        if(!this.validateCookieEcho(chunk.body)) {
          logSctp('COOKIE_ECHO ignored: invalid cookie', {
            cookieLength: chunk.body.length,
            expectedCookieLength: this.cookie.length
          });
          return;
        }
        this.pendingPackets.push(Array.from(this.createPacket(SCTP_COOKIE_ACK, 0, ByteBuf.alloc(0))));
        this.markEstablished();
      } else if(chunk.type === SCTP_COOKIE_ACK) {
        this.markEstablished();
      } else if(chunk.type === SCTP_DATA) {
        payloads.push(...this.handleData(chunk.flags, chunk.body));
      } else if(chunk.type === SCTP_SACK) {
        this.handleSack(chunk.body);
      } else if(chunk.type === SCTP_HEARTBEAT) {
        this.pendingPackets.push(Array.from(this.createPacket(SCTP_HEARTBEAT_ACK, 0, chunk.body)));
      } else if(chunk.type === SCTP_HEARTBEAT_ACK) {
        // Nothing to do; accepting the chunk prevents Firefox/native peers from being logged as unsupported.
      } else if(chunk.type === SCTP_ABORT) {
        logSctp('ABORT received; resetting association', {
          bodyLength: chunk.body.length
        });
        this.resetAssociation();
      } else {
        logSctp('chunk ignored: unsupported type', {
          chunkType: chunk.type,
          flags: chunk.flags,
          bodyLength: chunk.body.length
        });
      }
    });

    return payloads;
  }

  private validateCookieEcho(cookie: ByteBuf) {
    return Boolean(this.cookie.length && cookie.length === this.cookie.length && cookie.equals(this.cookie));
  }

  private validateVerificationTag(packet: ByteBuf, chunkType: number) {
    const verificationTag = packet.readUInt32BE(4);
    if(chunkType === SCTP_INIT) {
      return verificationTag === 0;
    }

    return verificationTag === this.localTag;
  }

  private handleInit(body: ByteBuf) {
    if(body.length < 16) {
      logSctp('INIT ignored: body too short', {
        bodyLength: body.length
      });
      return;
    }

    this.peerTag = body.readUInt32BE(0);
    this.peerInitialTsn = body.readUInt32BE(12);
    this.peerCumulativeTsn = (this.peerInitialTsn - 1) >>> 0;
    this.initSent = true;
    this.cookie = this.createCookie();
    this.pendingPackets.push(Array.from(this.createInitAckPacket()));
  }

  private handleInitAck(body: ByteBuf) {
    if(body.length < 16) {
      logSctp('INIT_ACK ignored: body too short', {
        bodyLength: body.length
      });
      return;
    }

    this.peerTag = body.readUInt32BE(0);
    this.peerInitialTsn = body.readUInt32BE(12);
    this.peerCumulativeTsn = (this.peerInitialTsn - 1) >>> 0;

    const cookie = findSctpParameter(body.slice(16), SCTP_STATE_COOKIE);
    if(cookie) {
      this.pendingPackets.push(Array.from(this.createPacket(SCTP_COOKIE_ECHO, 0, cookie)));
    } else {
      logSctp('INIT_ACK ignored: missing state cookie', {
        bodyLength: body.length
      });
    }
  }

  private handleData(flags: number, body: ByteBuf) {
    if(body.length < 12) {
      logSctp('DATA ignored: body too short', {
        bodyLength: body.length
      });
      return [];
    }

    const tsn = body.readUInt32BE(0);
    const streamId = body.readUInt16BE(4);
    const ppid = body.readUInt32BE(8);
    if(streamId !== SCTP_STREAM_ID || ppid !== SCTP_BINARY_PPID) {
      logSctp('DATA ignored: unsupported stream or PPID', {
        streamId,
        ppid,
        expectedStreamId: SCTP_STREAM_ID,
        expectedPpid: SCTP_BINARY_PPID
      });
      return [];
    }

    const expectedTsn = this.getNextPeerTsn();
    if(expectedTsn !== undefined && tsn !== expectedTsn) {
      if(isTsnAfter(tsn, expectedTsn)) {
        this.bufferPendingPeerData(tsn, flags, body, expectedTsn);
      } else {
        logSctp('DATA ignored: duplicate TSN', {
          tsn,
          peerCumulativeTsn: this.peerCumulativeTsn,
          expectedTsn
        });
      }
      this.pendingPackets.push(Array.from(this.createSackPacket()));
      return [];
    }

    return this.acceptData(tsn, flags, body);
  }

  private acceptData(tsn: number, flags: number, body: ByteBuf) {
    const payloads: ByteBuf[] = [];
    let currentTsn = tsn;
    let currentFlags = flags;
    let currentBody = body;

    while(true) {
      const payload = this.readDataPayload(currentTsn, currentFlags, currentBody);
      if(payload) {
        payloads.push(payload);
      }

      const nextTsn = this.getNextPeerTsn();
      const nextChunk = nextTsn === undefined ? undefined : this.pendingPeerData.get(nextTsn);
      if(nextTsn === undefined || !nextChunk) {
        break;
      }

      this.deletePendingPeerData(nextTsn);
      currentTsn = nextTsn;
      currentFlags = nextChunk.flags;
      currentBody = nextChunk.body;
    }

    this.pendingPackets.push(Array.from(this.createSackPacket()));
    return payloads;
  }

  private readDataPayload(tsn: number, flags: number, body: ByteBuf) {
    this.markEstablished();
    this.peerCumulativeTsn = tsn;

    const userData = body.slice(12);
    const isBegin = Boolean(flags & 0x02);
    const isEnd = Boolean(flags & 0x01);
    if(isBegin && isEnd) {
      return userData;
    }

    if(isBegin) {
      this.reassembly = [userData];
      this.reassemblySize = userData.length;
      return undefined;
    }

    if(!this.reassembly) {
      logSctp('DATA ignored: missing reassembly start', {
        flags,
        tsn
      });
      return undefined;
    }

    this.reassembly.push(userData);
    this.reassemblySize += userData.length;

    // Bound the run. Inbound signaling is SCTP-framed BEFORE it can be
    // authenticated (processDecryptQueue reassembles, then decrypts), so a peer
    // — or the relay, which delivers updateNewCallSignalingData — can stream
    // middle fragments that never set the E flag and grow this buffer until the
    // tab dies. Same budget the pending-chunk map above already uses.
    if(this.reassembly.length > SCTP_MAX_PENDING_PEER_DATA_CHUNKS ||
      this.reassemblySize > SCTP_MAX_PENDING_PEER_DATA_BYTES) {
      logSctp('DATA reassembly overflow, dropping run', {
        chunks: this.reassembly.length,
        bytes: this.reassemblySize
      });
      this.reassembly = undefined;
      this.reassemblySize = 0;
      return undefined;
    }

    if(!isEnd) {
      return undefined;
    }

    const result = ByteBuf.concat(this.reassembly);
    this.reassembly = undefined;
    this.reassemblySize = 0;
    return result;
  }

  private handleSack(body: ByteBuf) {
    if(body.length < 12) {
      logSctp('SACK ignored: body too short', {
        bodyLength: body.length
      });
      return;
    }

    this.markEstablished();
  }

  private getNextPeerTsn() {
    if(this.peerCumulativeTsn === undefined) {
      return undefined;
    }

    return (this.peerCumulativeTsn + 1) >>> 0;
  }

  private bufferPendingPeerData(tsn: number, flags: number, body: ByteBuf, expectedTsn: number) {
    if(this.pendingPeerData.has(tsn)) {
      logSctp('DATA ignored: already buffered TSN', {
        tsn,
        expectedTsn,
        pendingCount: this.pendingPeerData.size,
        pendingBytes: this.pendingPeerDataSize
      });
      return;
    }

    const tsnGap = getForwardTsnGap(tsn, expectedTsn);
    if(
      tsnGap > SCTP_MAX_PENDING_PEER_TSN_GAP ||
      this.pendingPeerData.size >= SCTP_MAX_PENDING_PEER_DATA_CHUNKS ||
      this.pendingPeerDataSize + body.length > SCTP_MAX_PENDING_PEER_DATA_BYTES
    ) {
      logSctp('DATA ignored: TSN gap buffer full', {
        tsn,
        peerCumulativeTsn: this.peerCumulativeTsn,
        expectedTsn,
        tsnGap,
        pendingCount: this.pendingPeerData.size,
        pendingBytes: this.pendingPeerDataSize
      });
      return;
    }

    this.pendingPeerData.set(tsn, {flags, body});
    this.pendingPeerDataSize += body.length;
    logSctp('DATA buffered: TSN gap', {
      tsn,
      peerCumulativeTsn: this.peerCumulativeTsn,
      expectedTsn,
      tsnGap,
      pendingCount: this.pendingPeerData.size,
      pendingBytes: this.pendingPeerDataSize
    });
  }

  private deletePendingPeerData(tsn: number) {
    const chunk = this.pendingPeerData.get(tsn);
    if(!chunk) {
      return;
    }

    this.pendingPeerDataSize -= chunk.body.length;
    this.pendingPeerData.delete(tsn);
  }

  private clearPendingPeerData() {
    this.pendingPeerData.clear();
    this.pendingPeerDataSize = 0;
  }

  private flushPendingPayloads() {
    if(this.peerTag === undefined) {
      return;
    }

    const payloads = this.pendingPayloads;
    this.pendingPayloads = [];
    this.pendingPayloadsSize = 0;
    payloads.forEach((payload) => {
      this.pendingPackets.push(Array.from(this.createDataPacket(payload)));
    });
  }

  private markEstablished() {
    if(this.isEstablished) {
      return;
    }

    this.isEstablished = true;
    this.flushPendingPayloads();
  }

  private resetAssociation() {
    this.localTag = generateUint32();
    this.localTsn = generateUint32();
    this.localSsn = 0;
    this.peerTag = undefined;
    this.peerInitialTsn = undefined;
    this.peerCumulativeTsn = undefined;
    this.initSent = false;
    this.initSentAt = undefined;
    this.initRetryCount = 0;
    this.isEstablished = false;
    this.cookie = ByteBuf.alloc(0);
    this.pendingPayloads = [];
    this.pendingPayloadsSize = 0;
    this.pendingPackets = [];
    this.clearPendingPeerData();
    this.reassembly = undefined;
    this.reassemblySize = 0;
  }

  private createInitPacket() {
    const body = ByteBuf.alloc(16);
    body.writeUInt32BE(this.localTag, 0);
    body.writeUInt32BE(SCTP_RECEIVE_WINDOW, 4);
    body.writeUInt16BE(0xFFFF, 8);
    body.writeUInt16BE(0xFFFF, 10);
    body.writeUInt32BE(this.localTsn, 12);
    return this.createPacket(SCTP_INIT, 0, body, 0);
  }

  private createInitAckPacket() {
    const body = ByteBuf.alloc(16);
    body.writeUInt32BE(this.localTag, 0);
    body.writeUInt32BE(SCTP_RECEIVE_WINDOW, 4);
    body.writeUInt16BE(0xFFFF, 8);
    body.writeUInt16BE(0xFFFF, 10);
    body.writeUInt32BE(this.localTsn, 12);

    return this.createPacket(SCTP_INIT_ACK, 0, ByteBuf.concat([
      body,
      createSctpParameter(SCTP_STATE_COOKIE, this.cookie)
    ]));
  }

  private createDataPacket(payload: ByteBuf) {
    const body = ByteBuf.alloc(12 + payload.length);
    body.writeUInt32BE(this.localTsn, 0);
    this.localTsn = (this.localTsn + 1) >>> 0;
    body.writeUInt16BE(SCTP_STREAM_ID, 4);
    body.writeUInt16BE(this.localSsn, 6);
    this.localSsn = (this.localSsn + 1) & 0xFFFF;
    body.writeUInt32BE(SCTP_BINARY_PPID, 8);
    payload.copy(body, 12);
    return this.createPacket(SCTP_DATA, 0x03, body);
  }

  private createSackPacket() {
    const body = ByteBuf.alloc(12);
    body.writeUInt32BE(this.peerCumulativeTsn || 0, 0);
    body.writeUInt32BE(SCTP_RECEIVE_WINDOW, 4);
    body.writeUInt16BE(0, 8);
    body.writeUInt16BE(0, 10);
    return this.createPacket(SCTP_SACK, 0, body);
  }

  private createPacket(type: number, flags: number, body: ByteBuf, verificationTag = this.peerTag || 0) {
    const chunk = createSctpChunk(type, flags, body);
    const packet = ByteBuf.alloc(12 + chunk.length);
    packet.writeUInt16BE(SCTP_PORT, 0);
    packet.writeUInt16BE(SCTP_PORT, 2);
    packet.writeUInt32BE(verificationTag, 4);
    chunk.copy(packet, 12);
    packet.writeUInt32LE(sctpChecksum(packet), 8);
    return packet;
  }

  private createCookie() {
    const cookie = ByteBuf.alloc(16);
    cookie.writeUInt32BE(this.localTag, 0);
    cookie.writeUInt32BE(this.peerTag || 0, 4);
    cookie.writeUInt32BE(this.localTsn, 8);
    cookie.writeUInt32BE(this.peerInitialTsn || 0, 12);
    return cookie;
  }
}

function createSctpChunk(type: number, flags: number, body: ByteBuf) {
  const length = 4 + body.length;
  const paddedLength = align4(length);
  const chunk = ByteBuf.alloc(paddedLength);
  chunk[0] = type;
  chunk[1] = flags;
  chunk.writeUInt16BE(length, 2);
  body.copy(chunk, 4);
  return chunk;
}

function createSctpParameter(type: number, value: ByteBuf) {
  const length = 4 + value.length;
  const parameter = ByteBuf.alloc(align4(length));
  parameter.writeUInt16BE(type, 0);
  parameter.writeUInt16BE(length, 2);
  value.copy(parameter, 4);
  return parameter;
}

function findSctpParameter(parameters: ByteBuf, type: number) {
  let offset = 0;
  while(offset + 4 <= parameters.length) {
    const parameterType = parameters.readUInt16BE(offset);
    const length = parameters.readUInt16BE(offset + 2);
    if(length < 4 || offset + length > parameters.length) {
      return undefined;
    }

    if(parameterType === type) {
      return parameters.slice(offset + 4, offset + length);
    }

    offset += align4(length);
  }

  return undefined;
}

function parseSctpChunks(packet: ByteBuf) {
  const chunks: SctpChunk[] = [];
  let offset = 12;
  while(offset + 4 <= packet.length) {
    const type = packet[offset];
    const flags = packet[offset + 1];
    const length = packet.readUInt16BE(offset + 2);
    if(length < 4 || offset + length > packet.length) {
      break;
    }

    chunks.push({
      type,
      flags,
      body: packet.slice(offset + 4, offset + length)
    });
    offset += align4(length);
  }

  return chunks;
}

export function isSctpPacket(packet: ByteBuf) {
  return packet.length >= 12 &&
    packet.readUInt16BE(0) === SCTP_PORT &&
    packet.readUInt16BE(2) === SCTP_PORT;
}

function hasValidSctpChecksum(packet: ByteBuf) {
  return isSctpPacket(packet) && packet.readUInt32LE(8) === sctpChecksum(packet);
}

function align4(value: number) {
  return (value + 3) & ~3;
}

function generateUint32() {
  const values = new Uint32Array(1);
  crypto.getRandomValues(values);

  return values[0] >>> 0;
}

function isTsnAfter(tsn: number, expectedTsn: number) {
  return ((tsn - expectedTsn) >>> 0) < 0x80000000;
}

function getForwardTsnGap(tsn: number, expectedTsn: number) {
  return (tsn - expectedTsn) >>> 0;
}

// * the checksum is taken over the packet with its own field zeroed
function sctpChecksum(data: ByteBuf) {
  const buffer = ByteBuf.wrap(data);
  buffer.writeUInt32LE(0, 8);
  return crc32c(buffer);
}

function logSctp(message: string, data: Record<string, unknown> = {}) {
  if(!DEBUG_CALLS) {
    return;
  }

  log('[SCTP]', message, data);
}
