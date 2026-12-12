import isRTL from '@helpers/string/isRTL';

let context: CanvasRenderingContext2D;
export default function getTextWidth(text: string, font: string) {
  if(!context) {
    const canvas = document.createElement('canvas');
    context = canvas.getContext('2d', {alpha: false});
  }

  if(context.font !== font) {
    context.font = font;
  }

  context.direction = isRTL(text) ? 'rtl' : 'ltr';

  const metrics = context.measureText(text);
  return metrics.width;
}

