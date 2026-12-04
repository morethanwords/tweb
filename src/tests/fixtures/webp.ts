/** The start of a WebP file (RIFF, its size, WEBP, a lossless bitstream's tag): what tells it from another picture. */
export function webpBytes(): Uint8Array {
  return new TextEncoder().encode('RIFF\x10\x00\x00\x00WEBPVP8L');
}
