import {sha256} from './crypto';
import {BitString} from './bitString';
import {TLReader, TLWriter} from './tl';

export enum TrieNodeType {
  Empty = 0,
  Leaf = 1,
  Inner = 2,
  Pruned = 3
}

export type TrieNodeData =
  | {type: TrieNodeType.Empty}
  | {type: TrieNodeType.Leaf; keySuffix: BitString; value: Uint8Array}
  | {type: TrieNodeType.Inner; prefix: BitString; left: TrieNode; right: TrieNode}
  | {type: TrieNodeType.Pruned};

export class TrieNode {
  readonly hash: Uint8Array;
  readonly data: TrieNodeData;

  private constructor(hash: Uint8Array, data: TrieNodeData) {
    if(hash.length !== 32) throw new Error(`TrieNode: hash must be 32 bytes, got ${hash.length}`);
    this.hash = hash;
    this.data = data;
  }

  public type(): TrieNodeType {
    return this.data.type;
  }


  public static async empty(): Promise<TrieNode> {
    return new TrieNode(await computeHash({type: TrieNodeType.Empty}), {type: TrieNodeType.Empty});
  }

  public static async leaf(keySuffix: BitString, value: Uint8Array): Promise<TrieNode> {
    const data: TrieNodeData = {type: TrieNodeType.Leaf, keySuffix, value};
    return new TrieNode(await computeHash(data), data);
  }

  public static async inner(prefix: BitString, left: TrieNode, right: TrieNode): Promise<TrieNode> {
    const data: TrieNodeData = {type: TrieNodeType.Inner, prefix, left, right};
    return new TrieNode(await computeHash(data), data);
  }

  public static pruned(hash: Uint8Array): TrieNode {
    return new TrieNode(new Uint8Array(hash), {type: TrieNodeType.Pruned});
  }


  public static async fetchFromNetwork(data: Uint8Array): Promise<TrieNode> {
    const reader = new TLReader(data);
    const node = await parseNetwork(reader);
    if(!reader.eof()) {
      throw new Error(`TrieNode.fetchFromNetwork: trailing bytes (${reader.remaining()})`);
    }
    return node;
  }

  public storeNetwork(writer: TLWriter): void {
    writer.int32(this.data.type);
    if(this.data.type === TrieNodeType.Leaf) {
      this.data.keySuffix.store(writer);
      writer.bytes(this.data.value);
    } else if(this.data.type === TrieNodeType.Inner) {
      this.data.prefix.store(writer);
      this.data.left.storeNetwork(writer);
      this.data.right.storeNetwork(writer);
    } else if(this.data.type === TrieNodeType.Pruned) {
      writer.raw(this.hash);
    }
  }

  public serializeForNetwork(): Uint8Array {
    const writer = new TLWriter();
    this.storeNetwork(writer);
    return writer.finish();
  }
}

async function parseNetwork(reader: TLReader): Promise<TrieNode> {
  const type = reader.int32() as TrieNodeType;
  if(type === TrieNodeType.Empty) {
    return TrieNode.empty();
  }
  if(type === TrieNodeType.Leaf) {
    const keySuffix = BitString.parse(reader);
    const value = reader.bytes();
    // Copy: bytes() returns a subarray view of the reader buffer.
    return TrieNode.leaf(keySuffix, new Uint8Array(value));
  }
  if(type === TrieNodeType.Inner) {
    const prefix = BitString.parse(reader);
    const left = await parseNetwork(reader);
    const right = await parseNetwork(reader);
    return TrieNode.inner(prefix, left, right);
  }
  if(type === TrieNodeType.Pruned) {
    return TrieNode.pruned(reader.int256());
  }
  throw new Error(`TrieNode.fetchFromNetwork: unknown type ${type}`);
}

async function computeHash(data: TrieNodeData): Promise<Uint8Array> {
  const writer = new TLWriter();
  writer.int32(data.type);
  if(data.type === TrieNodeType.Leaf) {
    data.keySuffix.store(writer);
    writer.bytes(data.value);
  } else if(data.type === TrieNodeType.Inner) {
    data.prefix.store(writer);
    // Hash the children by digest so replacing a subtree with its pruned proof preserves every ancestor's hash.
    writer.raw(data.left.hash);
    writer.raw(data.right.hash);
  } else if(data.type === TrieNodeType.Pruned) {
    // Pruned nodes copy their hash from the wire and never reach this path.
    throw new Error('computeHash: Pruned node has no canonical hash input');
  }
  return sha256(writer.finish());
}

// Returns the leaf value for `key`, or `undefined` if not present.
// Throws on a Pruned node: the server should have included the path in the proof.
export function get(node: TrieNode, key: BitString): Uint8Array | undefined {
  const d = node.data;
  if(d.type === TrieNodeType.Pruned) {
    throw new Error('get: encountered pruned node — proof does not cover this key');
  }
  if(d.type === TrieNodeType.Empty) return undefined;

  if(d.type === TrieNodeType.Leaf) {
    return d.keySuffix.equals(key) ? d.value : undefined;
  }

  const prefixLen = d.prefix.bitLength();
  if(key.bitLength() < prefixLen) return undefined;
  if(!d.prefix.equals(key.substr(0, prefixLen))) return undefined;

  if(key.bitLength() === prefixLen) return undefined;

  const branch = key.getBit(prefixLen);
  const next = branch === 0 ? d.left : d.right;
  return get(next, key.substr(prefixLen + 1));
}

export function getByKeyBytes(node: TrieNode, key: Uint8Array): Uint8Array | undefined {
  return get(node, BitString.fromBytes(key));
}
