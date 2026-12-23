import {splitGraphemes} from '@lib/richTextProcessor/graphemes';

const MAX_GLYPHS = 2000;

// left and top are viewport coordinates in CSS pixels. Width and height are canvas dimensions in device pixels.
export type GlyphMaskTarget = {left: number, top: number, width: number, height: number, dpr: number};

export default function drawGlyphMasks(messageElement: HTMLElement, targets: GlyphMaskTarget[]): ImageBitmap[] {
  if(typeof(OffscreenCanvas) === 'undefined') return [];

  const masks = targets.map((target) => {
    if(!target.width || !target.height) return;

    const canvas = new OffscreenCanvas(target.width, target.height);
    const context = canvas.getContext('2d');
    context.scale(target.dpr, target.dpr);
    context.fillStyle = '#fff';
    context.textBaseline = 'alphabetic';
    // left is the left edge in either direction: text is put where the page has its box
    context.textAlign = 'left';
    return {target, canvas, context, bottom: target.top + target.height / target.dpr};
  });
  const drawnOn = masks.filter(Boolean);
  const finish = () => masks.map((mask) => mask?.canvas.transferToImageBitmap());
  if(!drawnOn.length) return finish();

  const range = document.createRange();
  let drawn = 0;

  for(const spoiler of messageElement.querySelectorAll('.spoiler-text')) {
    const walker = document.createTreeWalker(spoiler, NodeFilter.SHOW_TEXT);
    for(let node = walker.nextNode() as Text; node; node = walker.nextNode() as Text) {
      const text = node.data;
      const style = getComputedStyle(node.parentElement);
      const font = style.font || (style.fontSize + ' ' + style.fontFamily);
      const direction = style.direction === 'rtl' ? 'rtl' : 'ltr';
      for(const {context} of drawnOn) {
        context.font = font;
        context.direction = direction;
      }

      const metrics = drawnOn[0].context.measureText(text.trim()[0] || 'M');
      const ascent = metrics.fontBoundingBoxAscent;
      const descent = metrics.fontBoundingBoxDescent;

      const drawPiece = (piece: string, start: number, end: number) => {
        range.setStart(node, start);
        range.setEnd(node, end);
        const rects = range.getClientRects();
        if(rects.length !== 1 || !rects[0].width) return false;

        const rect = rects[0];
        const baseline = rect.top + (rect.height - ascent - descent) / 2 + ascent;
        for(const {target, context, bottom} of drawnOn) {
          if(rect.bottom > target.top && rect.top < bottom) {
            context.fillText(piece, rect.left - target.left, baseline - target.top);
          }
        }

        return true;
      };

      // a word at once, shaped as the page shapes it (joined Arabic, Indic clusters); one the line breaks or in several boxes, grapheme by grapheme
      for(const match of text.matchAll(/\S+/g)) {
        if(++drawn > MAX_GLYPHS) return finish();
        const word = match[0];
        if(drawPiece(word, match.index, match.index + word.length)) continue;

        let offset = match.index;
        for(const grapheme of splitGraphemes(word)) {
          drawPiece(grapheme, offset, offset + grapheme.length);
          offset += grapheme.length;
        }
      }
    }
  }

  return finish();
}
