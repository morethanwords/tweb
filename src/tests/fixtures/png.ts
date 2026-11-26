/*
 * A PNG's signature and IHDR put together byte by byte: all a decoder reads before it allocates, and all a widget's
 * validator reads of a data: image (widget-sandbox's url-policy.ts). For the widget sandbox's unit tests and its e2e spec.
 */

/** The signature and IHDR of a PNG of `width` × `height`, then `tag` when given: a byte that makes its URL another. */
export function pngBytes(width: number, height: number, tag?: number): number[] {
  const be32 = (n: number) => [(n >>> 24) & 0xFF, (n >>> 16) & 0xFF, (n >>> 8) & 0xFF, n & 0xFF];
  return [
    0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52,
    ...be32(width), ...be32(height), 8, 6, 0, 0, 0,
    ...(tag === undefined ? [] : [tag])
  ];
}

/** That PNG as a data: URL. */
export function pngHeader(width: number, height: number, tag?: number): string {
  return 'data:image/png;base64,' + btoa(String.fromCharCode(...pngBytes(width, height, tag)));
}
