export default function isGzip(bytes: ArrayLike<number>) {
  return bytes[0] === 0x1f && bytes[1] === 0x8b;
}
