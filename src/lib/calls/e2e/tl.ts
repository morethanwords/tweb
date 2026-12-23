// BigInt() rather than literals: `target: es2015` rejects `32n`.
const ZERO_BIG = BigInt(0);
const SHIFT_8 = BigInt(8);
const SHIFT_16 = BigInt(16);
const SHIFT_24 = BigInt(24);
const SHIFT_32 = BigInt(32);
const MASK_32 = (BigInt(1) << SHIFT_32) - BigInt(1);
const SIGN_BIT_32 = BigInt(1) << BigInt(31);
const SIGN_EXTEND = ~MASK_32;

// Three magics are stated in e2e_api.tl (block, groupBroadcastNonceCommit, groupBroadcastNonceReveal); the rest are
// CRC32(normalized declaration), hardcoded.
export const TL_MAGIC = {
  block: 0x639a3db6,
  groupBroadcastNonceCommit: 0xd1512ae7,
  groupBroadcastNonceReveal: 0x83f4f9d8,

  groupParticipant: 0x18f3971f,
  groupState: 0x1ddc7584,
  sharedKey: 0x8a847e7f,
  changeNoop: 0xdeb4a41b,
  changeSetValue: 0xfe0139cc,
  changeSetGroupState: 0x2cf17146,
  changeSetSharedKey: 0x987a2158,
  stateProof: 0xd6b679e6
} as const;

export class TLReader {
  private offset = 0;

  constructor(private readonly data: Uint8Array) {}

  public position(): number {
    return this.offset;
  }

  public remaining(): number {
    return this.data.length - this.offset;
  }

  public eof(): boolean {
    return this.offset >= this.data.length;
  }

  public uint8(): number {
    this.requireAvailable(1);
    return this.data[this.offset++];
  }

  public uint32(): number {
    this.requireAvailable(4);
    const v = (
      this.data[this.offset] |
      (this.data[this.offset + 1] << 8) |
      (this.data[this.offset + 2] << 16) |
      (this.data[this.offset + 3] << 24)
    ) >>> 0;
    this.offset += 4;
    return v;
  }

  public int32(): number {
    this.requireAvailable(4);
    const v =
      this.data[this.offset] |
      (this.data[this.offset + 1] << 8) |
      (this.data[this.offset + 2] << 16) |
      (this.data[this.offset + 3] << 24);
    this.offset += 4;
    return v;
  }

  public raw(length: number): Uint8Array {
    this.requireAvailable(length);
    const out = this.data.subarray(this.offset, this.offset + length);
    this.offset += length;
    return out;
  }

  public int256(): Uint8Array {
    return this.raw(32);
  }

  public int512(): Uint8Array {
    return this.raw(64);
  }

  public int64(): bigint {
    const lo = BigInt(this.uint32());
    const hiUnsigned = BigInt(this.uint32());
    const signed = (hiUnsigned & SIGN_BIT_32) !== ZERO_BIG ? hiUnsigned | SIGN_EXTEND : hiUnsigned;
    return (signed << SHIFT_32) | lo;
  }

  public vector<T>(parseItem: (r: TLReader) => T): T[] {
    const n = this.int32();
    if(n < 0) throw new Error(`TLReader: negative vector length ${n}`);
    // A count larger than the bytes left can't be real: reject it before looping, or a malicious server hangs the parser with ~2.1B.
    if(n > this.remaining()) {
      throw new Error(`TLReader: vector length ${n} exceeds ${this.remaining()} remaining bytes`);
    }
    const out: T[] = [];
    for(let i = 0; i < n; i++) out.push(parseItem(this));
    return out;
  }

  public expectMagic(expected: number): void {
    const got = this.int32() >>> 0;
    if((got >>> 0) !== (expected >>> 0)) {
      throw new Error(`TLReader: expected magic ${expected.toString(16)}, got ${got.toString(16)}`);
    }
  }

  public bytes(): Uint8Array {
    this.requireAvailable(1);
    let length = this.data[this.offset++];
    let lenBytes = 1;
    // tdlib accepts length prefixes that use more bytes than necessary, so the reader must accept them too.
    if(length === 254) {
      this.requireAvailable(3);
      length = this.data[this.offset] | (this.data[this.offset + 1] << 8) | (this.data[this.offset + 2] << 16);
      this.offset += 3;
      lenBytes = 4;
    } else if(length === 255) {
      // tdlib accepts this form too, and a block is signed over its re-serialization, so a block every other client reads
      // must read here. The length may pass 2^32 (no bit operations).
      this.requireAvailable(7);
      length = 0;
      for(let i = 6; i >= 0; --i) length = length * 256 + this.data[this.offset + i];
      this.offset += 7;
      lenBytes = 8;
    }
    const value = this.raw(length);
    const total = lenBytes + length;
    const pad = (4 - (total % 4)) % 4;
    // the padding is part of the string, as tdlib reads it: a block cut inside it is a cut block
    this.requireAvailable(pad);
    this.offset += pad;
    return value;
  }

  private requireAvailable(n: number): void {
    if(this.offset + n > this.data.length) {
      throw new Error(`TLReader: out of data (need ${n}, have ${this.remaining()})`);
    }
  }
}

export class TLWriter {
  private buf: number[] = [];

  public uint8(value: number): this {
    this.buf.push(value & 0xff);
    return this;
  }

  public uint32(value: number): this {
    this.buf.push(value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, (value >>> 24) & 0xff);
    return this;
  }

  public int32(value: number): this {
    return this.uint32(value);
  }

  public raw(data: Uint8Array): this {
    for(let i = 0; i < data.length; i++) this.buf.push(data[i]);
    return this;
  }

  public int512(data: Uint8Array): this {
    if(data.length !== 64) throw new Error(`int512: must be 64 bytes, got ${data.length}`);
    return this.raw(data);
  }

  public int256(data: Uint8Array): this {
    if(data.length !== 32) throw new Error(`int256: must be 32 bytes, got ${data.length}`);
    return this.raw(data);
  }

  public int64(value: bigint): this {
    const lo = Number(value & MASK_32);
    const hi = Number((value >> SHIFT_32) & MASK_32);
    this.uint32(lo >>> 0);
    this.uint32(hi >>> 0);
    return this;
  }

  public vector<T>(items: readonly T[], writeItem: (w: TLWriter, item: T) => void): this {
    this.int32(items.length);
    for(const item of items) writeItem(this, item);
    return this;
  }

  public magic(value: number): this {
    return this.uint32(value >>> 0);
  }

  public bytes(data: Uint8Array): this {
    let lenBytes: number;
    if(data.length < 254) {
      this.buf.push(data.length);
      lenBytes = 1;
    } else {
      this.buf.push(254, data.length & 0xff, (data.length >>> 8) & 0xff, (data.length >>> 16) & 0xff);
      lenBytes = 4;
    }
    this.raw(data);
    const total = lenBytes + data.length;
    const pad = (4 - (total % 4)) % 4;
    for(let i = 0; i < pad; i++) this.buf.push(0);
    return this;
  }

  public padToAlignment(): this {
    while(this.buf.length % 4 !== 0) this.buf.push(0);
    return this;
  }

  public finish(): Uint8Array {
    return new Uint8Array(this.buf);
  }
}

// The e2e server bumps the leading TL constructor magic by +1 on blocks it relays: strip it before parsing, add it back
// before sending (tdlib Blockchain.cpp:735-762).

const GOOD_LOCAL_MAGICS = new Set<number>([
  TL_MAGIC.block,
  TL_MAGIC.groupBroadcastNonceCommit,
  TL_MAGIC.groupBroadcastNonceReveal
]);

function readMagicLE(buf: Uint8Array): number {
  return (buf[0] | (buf[1] << 8) | (buf[2] << 16) | (buf[3] << 24)) >>> 0;
}

function writeMagicLE(buf: Uint8Array, value: number): void {
  buf[0] = value & 0xff;
  buf[1] = (value >>> 8) & 0xff;
  buf[2] = (value >>> 16) & 0xff;
  buf[3] = (value >>> 24) & 0xff;
}

// Strips the server's +1 magic bump into a fresh copy; bytes already in local form (fixtures, our own echoed output) come back unchanged.
export function serverToLocal(serverBytes: Uint8Array): Uint8Array {
  if(serverBytes.length < 4) throw new Error('serverToLocal: too short');
  const magic = readMagicLE(serverBytes);
  if(GOOD_LOCAL_MAGICS.has(magic)) {
    return new Uint8Array(serverBytes);
  }
  const out = new Uint8Array(serverBytes);
  // Strip only when the result is a known constructor (tdlib is_from_server), else leave it for expectMagic to reject.
  if(GOOD_LOCAL_MAGICS.has((magic - 1) >>> 0)) {
    writeMagicLE(out, (magic - 1) >>> 0);
  }
  return out;
}

// Apply the server's +1 magic bump for outbound bytes. Returns a fresh copy.
export function localToServer(localBytes: Uint8Array): Uint8Array {
  if(localBytes.length < 4) throw new Error('localToServer: too short');
  const magic = readMagicLE(localBytes);
  if(!GOOD_LOCAL_MAGICS.has(magic)) {
    throw new Error(`localToServer: magic ${magic.toString(16)} is not a known local-format constructor`);
  }
  const out = new Uint8Array(localBytes);
  writeMagicLE(out, (magic + 1) >>> 0);
  return out;
}
