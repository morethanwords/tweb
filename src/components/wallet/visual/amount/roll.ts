import {ease} from '@components/wallet/visual/motion';
import {BlurFilter, layoutWidth, removeFilter, smearFilter} from '@components/wallet/visual/dom';
import '@components/wallet/visual/amount/cells.scss';

export const SPIN = 0.46;
const STAGGER = 0.05;

const rgb = (c: string) => c.match(/\d+(\.\d+)?/g).slice(0, 3).map(Number);
function blend(a: string, b: string, k: number): string {
  if(a === b || k >= 1) return b;
  const x = rgb(a), y = rgb(b);
  return `rgb(${x.map((v, i) => Math.round(v + (y[i] - v) * k)).join(',')})`;
}

function drumWindow(dy: number, pitch: number): number {
  const k = Math.abs(dy) / (pitch * 0.58);
  return k >= 1 ? 0 : 1 - Math.pow(k, 2.2);
}

export interface DrumCellOptions {
  from: string,
  to: string,
  widthFrom: number,
  widthTo: number,
  up: boolean,
  delay?: number,
  span?: number,
  colorFrom: string,
  colorTo: string,
  className?: string
}

export class DrumCell {
  public column: string[];
  public appearing: boolean;
  public leaving: boolean;
  public widthFrom: number;
  public widthTo: number;
  public dir: number;
  public delay: number;
  public span: number;
  public colorFrom: string;
  public colorTo: string;
  public el: HTMLSpanElement;
  public glyphs: HTMLSpanElement[];
  public pitch: number;

  constructor({from, to, widthFrom, widthTo, up, delay = 0, span = SPIN, colorFrom, colorTo, className = ''}: DrumCellOptions) {
    this.column = [from, to].filter((c) => c !== null && c !== undefined);
    this.appearing = from == null;
    this.leaving = to == null;
    this.widthFrom = widthFrom;
    this.widthTo = widthTo;
    this.dir = up ? 1 : -1;
    this.delay = delay;
    this.span = span;
    this.colorFrom = colorFrom;
    this.colorTo = colorTo;
    this.el = document.createElement('span');
    this.el.className = `roll-cell ${className}`;
    const strut = document.createElement('span');
    strut.className = 'roll-strut';
    strut.textContent = to ?? from ?? ' ';
    this.el.append(strut);
    this.glyphs = this.column.map((c) => {
      const g = document.createElement('span');
      g.className = 'roll-glyph';
      g.textContent = c;
      this.el.append(g);
      return g;
    });
    this.el.style.width = `${widthFrom}px`;
  }

  public frame(t: number, pitch: number): number {
    const raw = Math.min(1, Math.max(0, (t - this.delay) / this.span));
    const p = ease(raw);
    const pace = Math.pow(1 - raw, 1.2);
    const steps = this.column.length - 1;
    const open = this.appearing ? p : (this.leaving ? 1 - p : 1);
    this.el.style.width = `${this.widthFrom + (this.widthTo - this.widthFrom) * p}px`;
    const color = blend(this.colorFrom, this.colorTo, p);
    this.glyphs.forEach((g, i) => {
      const dy = steps > 0 ? (i - p * steps) * pitch * this.dir : 0;
      const alpha = (steps > 0 ? drumWindow(dy, pitch) : 1) * Math.pow(open, 2.2);
      g.style.transform = `translate(-50%, ${dy}px)`;
      g.style.opacity = String(alpha);
      g.style.color = color;
    });
    return steps > 0 && raw > 0 && raw < 1 ? pace : 0;
  }
}

export interface RollSegment {
  text: string,
  align?: 'right',
  letters?: boolean,
  className?: string
}

export interface RollSpinOptions {
  up: boolean,
  colorFrom: string,
  colorTo: string,
  start: number
}

export class RollText {
  public el: HTMLElement;
  public pitch: number;
  public text: string;
  public color: string;
  private filter: BlurFilter;
  private cells: DrumCell[];
  private start: number;
  private measurer: HTMLSpanElement;
  private widths: Map<string, number>;

  constructor(el: HTMLElement, {pitch}: {pitch: number}) {
    this.el = el;
    this.pitch = pitch;
    this.filter = smearFilter();
    this.cells = null;
    this.measurer = document.createElement('span');
    this.measurer.style.cssText = 'position:absolute;visibility:hidden;white-space:pre;left:0;top:0';
    this.widths = new Map();
  }

  public width(c: string, className = ''): number {
    const key = `${className}|${c}`;
    if(!this.widths.has(key)) {
      this.measurer.className = className;
      this.measurer.textContent = c;
      this.el.append(this.measurer);
      const w = layoutWidth(this.measurer);
      this.measurer.remove();
      if(w > 0) this.widths.set(key, w);
      return w;
    }
    return this.widths.get(key);
  }

  public set(text: string, color?: string) {
    this.finish();
    this.el.textContent = text;
    if(color !== undefined) this.el.style.color = color;
    this.color = color ?? this.color;
    this.text = text;
  }

  public spin(fromSegments: RollSegment[], toSegments: RollSegment[], {up, colorFrom, colorTo, start}: RollSpinOptions) {
    this.finish();
    const cells: DrumCell[] = [];
    toSegments.forEach((to, s) => {
      const from = fromSegments[s] || {text: ''};
      const a = [...from.text], b = [...to.text];
      const n = Math.max(a.length, b.length);
      const pairs: [string, string][] = [];
      for(let i = 0; i < n; i++) {
        const ia = to.align === 'right' ? a.length - 1 - i : i;
        const ib = to.align === 'right' ? b.length - 1 - i : i;
        pairs.push([a[ia] ?? null, b[ib] ?? null]);
      }
      if(to.align === 'right') pairs.reverse();
      pairs.forEach(([x, y], i) => {
        const cls = to.className || '';
        const same = x === y;
        cells.push(new DrumCell({
          from: same ? y : x, to: same ? null : y, up,
          widthFrom: x === null ? 0 : this.width(x, cls),
          widthTo: y === null ? 0 : this.width(y, cls),
          delay: to.letters ? i * STAGGER : 0,
          span: to.letters ? SPIN - i * STAGGER * 0.5 : SPIN,
          colorFrom, colorTo, className: cls
        }));
        if(same) {
          const c = cells[cells.length - 1];
          c.leaving = false;
          c.widthTo = c.widthFrom;
        }
      });
    });
    this.cells = cells;
    this.start = start;
    this.el.textContent = '';
    this.el.append(...cells.map((c) => c.el));
    this.el.style.filter = `url(#${this.filter.id})`;
    this.text = toSegments.map((s) => s.text).join('');
    this.color = colorTo;
    this.frame(start);
  }

  public get spinning(): boolean {
    return this.cells !== null;
  }

  public frame(now: number) {
    if(!this.cells) return;
    const t = now - this.start;
    let pace = 0;
    for(const cell of this.cells) pace = Math.max(pace, cell.frame(t, this.pitch));
    this.filter.blur.setAttribute('stdDeviation', `0 ${(this.pitch * 0.55 * pace * pace / 2).toFixed(2)}`);
    if(t > SPIN + STAGGER * 4) this.finish();
  }

  public finish() {
    if(!this.cells) return;
    this.cells = null;
    this.el.style.filter = '';
    this.el.textContent = this.text;
    this.el.style.color = this.color || '';
  }

  public destroy() {
    this.finish();
    if(this.filter) removeFilter(this.filter.filter);
    this.filter = null;
  }
}
