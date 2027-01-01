export function makeCanvasDataUrl(width: number, height: number, color: string): string {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  ctx!.fillStyle = color;
  ctx!.fillRect(0, 0, width, height);
  return canvas.toDataURL('image/png');
}
