/**
 * Where things go on the field: staggered lattices of Android's `QrShareView`, each node moved off by a stable amount.
 * The gift's field drifts under the screen as one painted tile that repeats (`FieldPeriod`): a node's look
 * comes from its place in the tile, and a shift by the period gives the same picture. The emoji are placed anew every
 * frame on a lattice that does not repeat (`placeEmojiField`). Pure, so a test needs no DOM.
 */
import {smoothstepBetween} from '@helpers/number/smoothstep01';

export type Rect = Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>;

export type FieldPeriod = {width: number, height: number, cols: number, rows: number};

export const GIFT_PERIOD: FieldPeriod = {width: 510, height: 600, cols: 3, rows: 4};
const SYMBOL_CELLS = {cols: 12, rows: 16};
export const EDGE_BAND = 48;
const CLEARANCE = 6;
const SYMBOL_ALPHA = 0.37;

export type Node = {x: number, y: number, size: number, angle: number, alpha: number, index: number};

export function hash(row: number, col: number, lane: number) {
  let x = Math.imul(row * 73856093 ^ col * 19349663 ^ lane * 83492791, 2654435761);
  x ^= x >>> 15;
  x = Math.imul(x, 2246822519);
  x ^= x >>> 13;
  return (x >>> 0) / 4294967296;
}

const mod = (value: number, by: number) => ((value % by) + by) % by;

function walkLattice(width: number, height: number, tile: {width: number, height: number, cols: number, rows: number}, callback: (row: number, col: number, x: number, y: number) => void) {
  const dx = tile.width / tile.cols, dy = tile.height / tile.rows;
  for(let row = -1; row <= Math.ceil(height / dy) + 1; ++row) {
    const shift = (row & 1) === 0 ? 0 : dx / 2;
    for(let col = -1; col <= Math.ceil(width / dx) + 1; ++col) {
      callback(mod(row, tile.rows), mod(col, tile.cols), col * dx + shift, row * dy);
    }
  }
}

const EMOJI_DX = 86, EMOJI_DY = 70;
const SQUEEZE_BAND = 90, SQUEEZE_MARGIN = SQUEEZE_BAND * 1.3;
const SQUEEZE_MIN_SIZE = 9, SQUEEZE_EDGE_FADE = 12;

export type EmojiFieldFrame = {
  width: number,
  height: number,
  x: number,
  y: number,
  time: number,
  focusX: number,
  focusY: number,
  count: number
};

export type PlacedEmoji = Node & {seed: number};

/**
 * The copies of the emoji on screen in this frame, as Android places them (`drawEmojiFieldInner`, `placeInner`,
 * `drawEmoji`): each copy on a slow orbit of its own, bobbing, swaying and breathing, smaller and paler towards the
 * edges from the card, and pressed into the edges, where it fades. Every node holds a copy, as on iOS
 * (`QrStudioEmojiPatternView`): Android leaves a fifth of them empty, and those read as holes. The lattice has no
 * period: a node's look is its own. `visit` is handed one object, reused.
 */
export function placeEmojiField(frame: EmojiFieldFrame, visit: (emoji: PlacedEmoji) => void) {
  const {width: w, height: h, time, count} = frame;
  if(!count || !w || !h) return;
  const extentX = w / 2 + SQUEEZE_MARGIN, extentY = h / 2 + SQUEEZE_MARGIN;
  const placed: PlacedEmoji = {x: 0, y: 0, size: 0, angle: 0, alpha: 0, index: 0, seed: 0};
  let factor: number;
  const squeeze = (value: number, end: number) => {
    const near = Math.min(value, end - value);
    if(near >= SQUEEZE_BAND) return value;
    const g = Math.exp(near / SQUEEZE_BAND - 1);
    factor = Math.min(factor, g);
    return value <= end - value ? SQUEEZE_BAND * g : end - SQUEEZE_BAND * g;
  };
  const r0 = Math.floor((-extentY - frame.y) / EMOJI_DY) - 1, r1 = Math.ceil((extentY - frame.y) / EMOJI_DY) + 1;
  for(let row = r0; row <= r1; ++row) {
    const shift = (row & 1) === 0 ? 0 : EMOJI_DX / 2;
    const c0 = Math.floor((-extentX - frame.x - shift) / EMOJI_DX) - 1, c1 = Math.ceil((extentX - frame.x - shift) / EMOJI_DX) + 1;
    for(let col = c0; col <= c1; ++col) {
      const h0 = hash(row, col, 0), phase = h0 * 2 * Math.PI;
      const radius = 3 + 7 * hash(row, col, 2), period = 9 + 11 * hash(row, col, 3);
      const turn = (hash(row, col, 12) < 0.5 ? -1 : 1) * 2 * Math.PI * time / period + phase;
      let x = w / 2 + col * EMOJI_DX + shift + frame.x + radius * Math.cos(turn);
      let y = h / 2 + row * EMOJI_DY + frame.y + radius * Math.sin(turn) + Math.sin(time * 0.45 + phase) * 3;
      if(x < -SQUEEZE_MARGIN || x > w + SQUEEZE_MARGIN || y < -SQUEEZE_MARGIN || y > h + SQUEEZE_MARGIN) continue;

      const big = (row & 1) === 0;
      const size = 38 * (big ? 1.3 : 0.9) * (0.92 + 0.16 * h0);
      const dx = x - frame.focusX, dy = y - frame.focusY;
      let reach = 0;
      if(dx > 0.5) reach = Math.max(reach, dx / Math.max(1, w - frame.focusX));
      else if(dx < -0.5) reach = Math.max(reach, -dx / Math.max(1, frame.focusX));
      if(dy > 0.5) reach = Math.max(reach, dy / Math.max(1, h - frame.focusY));
      else if(dy < -0.5) reach = Math.max(reach, -dy / Math.max(1, frame.focusY));
      reach = Math.min(1, reach);
      const radialScale = 1 - 0.22 * smoothstepBetween(0.55, 1, reach);
      const radialAlpha = 1 - 0.2 * smoothstepBetween(0.8, 1, reach);

      factor = 1;
      x = squeeze(x, w);
      y = squeeze(y, h);

      let alpha = radialAlpha * smoothstepBetween(0.08, 0.25, factor);
      if(alpha <= 0.004) continue;
      const base = size * radialScale < 10 ? 10 / size : radialScale;
      const scale = Math.max(factor * base, Math.min(size, SQUEEZE_MIN_SIZE) / size);
      const half = size * scale / 2;
      alpha *= smoothstepBetween(0, SQUEEZE_EDGE_FADE, Math.min(x - half, w - x - half, y - half, h - y - half));
      if(alpha <= 0.004) continue;

      const q = col - (row - (row & 1)) / 2;
      placed.x = x;
      placed.y = y;
      placed.size = (big ? size * 0.9 : size) * scale * (1 + 0.03 * Math.sin(time * 1.3 + phase * 2));
      placed.angle = (h0 - 0.5) * 26 + 4 * Math.sin(time * 0.3 + phase);
      placed.alpha = alpha;
      placed.index = mod(q - row, count);
      placed.seed = hash(row, col, 13);
      visit(placed);
    }
  }
}

export function modelNodes(width: number, height: number): Node[] {
  const nodes: Node[] = [];
  walkLattice(width, height, GIFT_PERIOD, (row, col, x, y) => {
    x += (hash(row, col, 4) - 0.5) * 76;
    y += (hash(row, col, 5) - 0.5) * 64;
    const size = 62 + 32 * hash(row, col, 6);
    nodes.push({x, y, size, angle: (hash(row, col, 7) - 0.5) * 22, alpha: 1, index: 0});
  });
  return nodes;
}

export function symbolNodes(width: number, height: number, models: Node[]): Node[] {
  const nodes: Node[] = [];
  walkLattice(width, height, {...GIFT_PERIOD, ...SYMBOL_CELLS}, (row, col, x, y) => {
    if(hash(row, col, 8) < 0.25) return;
    x += (hash(row, col, 9) - 0.5) * 38;
    y += (hash(row, col, 10) - 0.5) * 32;
    const h = hash(row, col, 11);
    const size = 23.1 * (0.55 + 0.75 * h * h);
    if(models.some((model) => (model.x - x) ** 2 + (model.y - y) ** 2 < (model.size * 0.66 / 2 + size / 2 + CLEARANCE) ** 2)) return;
    nodes.push({x, y, size, angle: (h - 0.5) * 40, alpha: SYMBOL_ALPHA, index: 0});
  });
  return nodes;
}
