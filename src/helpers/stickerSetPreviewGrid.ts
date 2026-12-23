export default function computeStickerSetPreviewGrid(count: number, boxSize = 56) {
  const n = Math.max(1, count);
  const side = Math.ceil(Math.sqrt(n));
  const cellSize = Math.floor(boxSize / side);
  return {side, cellSize, boxSize};
}
