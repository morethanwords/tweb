import blobConstruct from '@helpers/blob/blobConstruct';
import StreamWriter from '@lib/files/streamWriter';

// Tracked through WeakRefs on purpose: a strong registry would be the leak it measures, and a prune-on-read Set would grow a dead ref per download forever. See memoryStats
const liveWriters: Set<WeakRef<MemoryWriter>> = new Set();
const collected = new FinalizationRegistry<WeakRef<MemoryWriter>>((ref) => liveWriters.delete(ref));

export function getMemoryWriterStats() {
  let writers = 0, bytes = 0;
  for(const ref of liveWriters) {
    const writer = ref.deref();
    if(!writer) {
      continue;
    }

    ++writers;
    bytes += writer.byteLength;
  }

  return {writers, bytes};
}

export default class MemoryWriter implements StreamWriter {
  private bytes: Uint8Array;

  constructor(
    private mimeType: string,
    private size: number,
    private saveFileCallback?: (blob: Blob) => Promise<Blob>
  ) {
    this.bytes = new Uint8Array(size);
    const ref = new WeakRef(this);
    liveWriters.add(ref);
    collected.register(this, ref);
  }

  public get byteLength() {
    return this.bytes.byteLength;
  }

  public async write(part: Uint8Array, offset: number) {
    // The actual download can exceed the advertised file size.
    const endOffset = offset + part.byteLength;
    if(endOffset > this.bytes.byteLength) {
      const newBytes = new Uint8Array(endOffset);
      newBytes.set(this.bytes, 0);
      this.bytes = newBytes;
    }

    this.bytes.set(part, offset);
  };

  public truncate() {
    this.bytes = new Uint8Array();
  }

  public trim(size: number) {
    this.bytes = this.bytes.slice(0, size);
  }

  public finalize(saveToStorage = true) {
    const blob = blobConstruct(this.bytes, this.mimeType);

    if(saveToStorage && this.saveFileCallback) {
      this.saveFileCallback(blob);
    }

    return blob;
  }

  public getParts() {
    return this.bytes;
  }

  public replaceParts(parts: Uint8Array) {
    this.bytes = parts;
  }
}
