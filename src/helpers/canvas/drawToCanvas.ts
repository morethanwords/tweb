import {getAppWindow} from '@helpers/appWindow';

export default function drawToCanvas(source: CanvasImageSource, width: number, height: number) {
  const canvas = getAppWindow().document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if(!ctx) {
    throw new Error('Canvas 2d context is not available');
  }
  ctx.drawImage(source, 0, 0, width, height);
  return canvas;
}
