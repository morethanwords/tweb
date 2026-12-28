import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {gunzipSync, gzipSync} from 'node:zlib';
import {SIM_ROOT} from './root.ts';

/*
 * The server's own TL codec, written from the schema and not from the client's `tl_utils`: a mistake made on one side
 * must not be cancelled by the same one on the other.
 */

type Param = {name: string, type: string};
type Entry = {id: number, name: string, params: Param[], type: string};
type RawEntry = {id: number | string, predicate?: string, method?: string, params: Param[], type: string};
type RawPart = {constructors: RawEntry[], methods: RawEntry[]};

export type TLObject = {_: string, [key: string]: any};

const VECTOR = 0x1cb5c415;
const GZIP_PACKED = 0x3072cfa1;
const BOOL_TRUE = 0x997275b5;
const BOOL_FALSE = 0xbc799737;

const raw = JSON.parse(readFileSync(join(SIM_ROOT, '../../../scripts/out/schema.json'), 'utf8')) as {
  MTProto: RawPart, API: RawPart, layer: number
};

export const LAYER = raw.layer;

const byId = new Map<number, Entry>();
const constructors = new Map<string, Entry>();
const methods = new Map<string, Entry>();
const methodIds = new Set<number>();

// both parts have a `message`: the one written by name is the API's
for(const part of [raw.MTProto, raw.API]) {
  for(const [list, index] of [[part.constructors, constructors], [part.methods, methods]] as const) {
    for(const item of list) {
      const entry: Entry = {id: +item.id >>> 0, name: (item.predicate ?? item.method)!, params: item.params, type: item.type};
      index.set(entry.name, entry);
      byId.set(entry.id, entry);
      if(index === methods) methodIds.add(entry.id);
    }
  }
}

export function getMethodType(name: string) {
  return methods.get(name)?.type;
}

export class TLWriter {
  private chunks: Buffer[] = [];

  public int(value: number) {
    const buffer = Buffer.allocUnsafe(4);
    buffer.writeInt32LE(value | 0);
    this.chunks.push(buffer);
    return this;
  }

  public long(value: string | number | bigint) {
    const buffer = Buffer.allocUnsafe(8);
    buffer.writeBigUInt64LE(BigInt.asUintN(64, BigInt(value)));
    this.chunks.push(buffer);
    return this;
  }

  public raw(value: Uint8Array) {
    this.chunks.push(Buffer.from(value));
    return this;
  }

  public bytes(value: Uint8Array | string) {
    const body = typeof(value) === 'string' ? Buffer.from(value, 'utf8') : Buffer.from(value);
    const head = body.length < 254 ?
      Buffer.from([body.length]) :
      Buffer.from([254, body.length & 0xff, body.length >> 8 & 0xff, body.length >> 16 & 0xff]);
    this.chunks.push(head, body, Buffer.alloc(-(head.length + body.length) & 3));
    return this;
  }

  public value(value: any, type: string, path: string): this {
    switch(type) {
      case 'int': return this.int(check(value, 'number', path));
      case 'long': return this.long(value ?? fail(path, 'no long'));
      case 'double': {
        const buffer = Buffer.allocUnsafe(8);
        buffer.writeDoubleLE(check(value, 'number', path));
        return this.raw(buffer);
      }
      case 'string': return this.bytes(check(value, 'string', path));
      case 'bytes': return this.bytes(value ?? fail(path, 'no bytes'));
      case 'Bool': return this.int(check(value, 'boolean', path) ? BOOL_TRUE : BOOL_FALSE);
      case 'int128':
      case 'int256': {
        const length = +type.slice(3) / 8;
        return value?.length === length ? this.raw(value) : fail(path, `${length} bytes expected`);
      }
    }

    const vector = /^([Vv])ector<(.+)>$/.exec(type);
    if(vector) {
      if(!Array.isArray(value)) fail(path, 'an array expected');
      if(vector[1] === 'V') this.int(VECTOR);
      this.int(value.length);
      (value as any[]).forEach((item, idx) => this.value(item, vector[2], `${path}[${idx}]`));
      return this;
    }

    return this.object(value, type, path);
  }

  public object(value: TLObject, type: string, path: string): this {
    const entry = constructors.get(value?._);
    if(!entry) {
      return fail(path, `no constructor ${value?._} for ${type}`);
    }

    const bare = type.startsWith('%');
    const wanted = bare ? type.slice(1) : type;
    if(wanted !== 'Object' && wanted !== 'X' && wanted !== entry.type) {
      return fail(path, `${entry.name} is a ${entry.type}, not a ${wanted}`);
    }

    if(!bare) this.int(entry.id);
    return this.fields(value, entry, `${path}(${entry.name})`);
  }

  private fields(value: any, entry: Entry, path: string) {
    // fields under one bit come together: one of them missing would shift everything after it
    const given = new Map<string, boolean>();
    for(const {name, type} of entry.params) {
      const cond = parseCond(type);
      if(!cond) continue;
      const bit = `${cond.flags}.${cond.bit}`, isGiven = isPresent(value, name, cond.type);
      if((given.get(bit) ?? isGiven) !== isGiven) fail(`${path}.${name}`, 'only a part of the fields of flag ' + bit);
      given.set(bit, isGiven);
    }

    for(const {name, type} of entry.params) {
      if(type === '#') {
        this.int(entry.params.reduce((flags, param) => {
          const cond = parseCond(param.type);
          return cond?.flags === name && isPresent(value, param.name, cond.type) ? flags | 1 << cond.bit : flags;
        }, 0));
        continue;
      }

      const cond = parseCond(type);
      if(cond) {
        if(cond.type !== 'true' && isPresent(value, name, cond.type)) {
          this.value(value[name], cond.type, `${path}.${name}`);
        }
        continue;
      }

      this.value(value[name], type, `${path}.${name}`);
    }

    return this;
  }

  public finish() {
    return Buffer.concat(this.chunks);
  }
}

export class TLReader {
  public offset = 0;
  private buffer: Buffer;

  constructor(buffer: Buffer) {
    this.buffer = buffer;
  }

  public get left() {
    return this.buffer.length - this.offset;
  }

  private take(length: number) {
    if(length < 0 || length > this.left) {
      throw new Error(`TL: ${length} bytes wanted, ${this.left} left`);
    }

    return this.buffer.subarray(this.offset, this.offset += length);
  }

  public int() {
    return this.take(4).readInt32LE();
  }

  /** Signed, as the API writes its ids: a number while it is a safe one, a decimal string past that - what the client's reader gives */
  public long(): number | string {
    const value = this.take(8).readBigInt64LE();
    const number = Number(value);
    return Number.isSafeInteger(number) ? number : value.toString();
  }

  public ulong() {
    return this.take(8).readBigUInt64LE();
  }

  public raw(length: number) {
    return Buffer.from(this.take(length));
  }

  public bytes() {
    let head = 1, length = this.take(1)[0];
    if(length === 254) {
      const size = this.take(3);
      length = size[0] | size[1] << 8 | size[2] << 16;
      head = 4;
    } else if(length === 255) {
      throw new Error('TL: a string of 2^24 bytes or more');
    }

    const body = this.raw(length);
    this.take(-(head + length) & 3);
    return body;
  }

  public value(type: string): any {
    switch(type) {
      case 'int': return this.int();
      case 'long': return this.long();
      case 'double': return this.take(8).readDoubleLE();
      case 'string': return this.bytes().toString('utf8');
      case 'bytes': return new Uint8Array(this.bytes());
      case 'int128':
      case 'int256': return this.raw(+type.slice(3) / 8);
      case 'Bool': {
        const id = this.int() >>> 0;
        if(id !== BOOL_TRUE && id !== BOOL_FALSE) throw new Error('TL: not a Bool: ' + id.toString(16));
        return id === BOOL_TRUE;
      }
    }

    const vector = /^([Vv])ector<(.+)>$/.exec(type);
    if(vector) {
      const id = vector[1] === 'V' ? this.int() >>> 0 : VECTOR;
      if(id !== VECTOR) throw new Error('TL: not a vector: ' + id.toString(16));
      const length = this.int();
      if(length < 0 || length > this.left) throw new Error('TL: a vector of ' + length);
      return Array.from({length}, () => this.value(vector[2]));
    }

    return this.object(type);
  }

  public object(type = 'Object'): TLObject {
    const id = this.int() >>> 0;
    if(id === GZIP_PACKED) {
      return new TLReader(gunzipSync(this.bytes())).object(type);
    }

    const entry = byId.get(id);
    if(!entry) {
      throw new Error(`TL: unknown constructor ${id.toString(16)} for ${type}`);
    }

    // `!X` is a call wrapped in another one
    const isMethod = methodIds.has(id);
    if(type !== 'Object' && type !== '!X' && (isMethod || entry.type !== type)) {
      throw new Error(`TL: ${entry.name} in place of a ${type}`);
    }

    const result: TLObject = {_: entry.name};
    const flags: {[name: string]: number} = {};
    if(!isMethod && entry.params.some((param) => param.type === '#')) {
      result.pFlags = {};
    }

    for(const param of entry.params) {
      if(param.type === '#') {
        flags[param.name] = this.int();
        continue;
      }

      const cond = parseCond(param.type);
      if(!cond) {
        result[param.name] = this.value(param.type);
      } else if(flags[cond.flags] & 1 << cond.bit) {
        if(cond.type === 'true') (isMethod ? result : result.pFlags)[param.name] = true;
        else result[param.name] = this.value(cond.type);
      }
    }

    return result;
  }
}

function parseCond(type: string) {
  const match = /^(\w+)\.(\d+)\?(.+)$/.exec(type);
  return match && {flags: match[1], bit: +match[2], type: match[3]};
}

function isPresent(value: any, name: string, type: string) {
  return type === 'true' ? !!(value.pFlags ?? value)[name] : value[name] !== undefined;
}

function check(value: any, type: string, path: string) {
  return typeof(value) === type ? value : fail(path, `${type} expected, got ${value}`);
}

function fail(path: string, message: string): never {
  throw new Error(`TL: ${path}: ${message}`);
}

export function gzipPack(body: Buffer) {
  return new TLWriter().int(GZIP_PACKED).bytes(gzipSync(body)).finish();
}

export function writeObject(value: TLObject) {
  return new TLWriter().object(value, 'Object', value._).finish();
}

/** An answer of a method, which may be a bare Bool or a vector as well as an object */
export function writeResult(value: any, type: string) {
  return new TLWriter().value(value, type, 'result').finish();
}
