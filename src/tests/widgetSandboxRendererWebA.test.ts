import {afterEach, describe, expect, it, vi} from 'vitest';
import {paceFrame} from 'widget-sandbox/renderer/core';
import {ID, renderWidget, type Posted} from '@/tests/helpers/widgetSandboxRenderer';
import {CANVAS_MAX_COLOR_STOPS, CANVAS_MAX_PAINTS, CANVAS_MAX_PATHS, CANVAS_MAX_PATH_SEGMENTS} from 'widget-sandbox/shared/canvas-policy';

// The renderer's side of the changes taken from Telegram Web A (UPSTREAM.md, item 17): the SVG data of an added path,
// the canvas backstops, the widget's frames at most 60 a second, a destroyed widget's script animations, and the
// message's protection.

const render = async() => renderWidget();

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

// ───────────── frames ─────────────

/** How many of a `hz` display's frames over `seconds` go to the widget, per second. */
const delivered = (hz: number, seconds: number, start = 1234.5) => {
  const perSecond = new Array(seconds).fill(0);
  let next = NaN;
  for(let k = 0; k < hz * seconds; k++) {
    const pace = paceFrame(start + k * 1000 / hz, next);
    next = pace.next;
    if(pace.deliver) perSecond[Math.floor(k / hz)]++;
  }
  return perSecond;
};

describe('a widget\'s frames (renderer/core.ts paceFrame)', () => {
  it('gives a 60 Hz display\'s every frame', () => {
    expect(delivered(60, 10)).toEqual(new Array(10).fill(60));
  });

  it('gives a 60 Hz display\'s every frame through the jitter of its timestamps', () => {
    let next = NaN, count = 0;
    for(let k = 0; k < 600; k++) {
      const pace = paceFrame(k * 1000 / 60 + (k % 2 ? 1.5 : -1.5), next);
      next = pace.next;
      if(pace.deliver) count++;
    }
    expect(count).toBe(600);
  });

  it('gives a 120 Hz display\'s every second frame', () => {
    let next = NaN;
    const pattern: boolean[] = [];
    for(let k = 0; k < 240; k++) {
      const pace = paceFrame(k * 1000 / 120, next);
      next = pace.next;
      pattern.push(pace.deliver);
    }
    expect(pattern).toEqual(Array.from({length: 240}, (_, k) => k % 2 === 0));
  });

  it.each([75, 90, 144, 165])('gives a %d Hz display\'s frames 60 ± 1 a second, never a plateau below', (hz) => {
    for(const count of delivered(hz, 10)) {
      expect(count).toBeGreaterThanOrEqual(59);
      expect(count).toBeLessThanOrEqual(61);
    }
  });

  it('starts again after a pause, and on another clock', () => {
    let pace = paceFrame(1000, NaN);
    expect(pace.deliver).toBe(true);
    // shown again a second later
    pace = paceFrame(2000, pace.next);
    expect(pace.deliver).toBe(true);
    // a clock far behind (another window's)
    pace = paceFrame(5, pace.next);
    expect(pace.deliver).toBe(true);
  });

  it('keeps one request: a frame not due asks for the next instead of reaching the widget', async() => {
    const {renderer, posted} = await render();
    const callbacks: FrameRequestCallback[] = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => callbacks.push(cb));
    const frames = () => posted.filter((m) => m.type === 'frame').length;
    // a 144 Hz display for a second, the engine asking for a frame again after each it gets
    renderer.onMessage({type: 'requestFrame'});
    for(let k = 0; k < 144; k++) {
      expect(callbacks.length).toBe(1);
      const before = frames();
      callbacks.shift()(5000 + k * 1000 / 144);
      if(frames() > before) {
        expect(callbacks.length).toBe(0);
        renderer.onMessage({type: 'requestFrame'});
      }
    }
    expect(frames()).toBeGreaterThanOrEqual(59);
    expect(frames()).toBeLessThanOrEqual(61);
    // the engine asks for one only once: another request while one is out asks the browser for nothing more
    renderer.onMessage({type: 'requestFrame'});
    expect(callbacks.length).toBe(1);
  });
});

// ───────────── canvas ─────────────

class FakePath {
  added: FakePath[] = [];
  calls: string[] = [];
  constructor(public d?: string) {}
  addPath(p: FakePath) { this.added.push(p); }
  lineTo() { this.calls.push('lineTo'); }
}

const canvasHarness = async() => {
  vi.stubGlobal('Path2D', FakePath);
  const gradients: {stops: number}[] = [];
  const filled: unknown[] = [];
  const ctx = {
    createLinearGradient: () => {
      const g = {stops: 0, addColorStop() { g.stops++; }};
      gradients.push(g);
      return g;
    },
    fill: (p: unknown) => filled.push(p),
    set fillStyle(v: unknown) { filled.push(v); }
  };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => ctx as any);
  const r = await render();
  const CANVAS = 40;
  r.ops({op: 'el', id: CANVAS, tag: 'canvas', attrs: []}, {op: 'ins', parent: ID.p, id: CANVAS, before: null});
  const drawAll = (cmds: unknown[][]) => r.ops({op: 'canvas', id: CANVAS, cmds});
  const draw = (...cmds: unknown[][]) => drawAll(cmds);
  return {...r, draw, drawAll, gradients, filled};
};

describe('canvas replay (renderer/core.ts)', () => {
  it('adds an SVG-data path\'s data (addSvgPath), and never a path by reference (addPath)', async() => {
    const {draw, filled} = await canvasHarness();
    draw(['pn', 1], ['pn', 2, 'M0 0 L1 1'], ['pc', 1, 'addSvgPath', 'M0 0 L10 10'], ['pc', 1, 'addPath', {p: 2}], ['pc', 1, 'addPath', {p: 1}], ['c', 'fill', {p: 1}]);
    const path = filled[0] as FakePath;
    expect(path.added).toHaveLength(1);
    expect(path.added[0].d).toBe('M0 0 L10 10');
  });

  it('makes no path past the cap, and keeps every live one', async() => {
    const {draw, drawAll, filled} = await canvasHarness();
    drawAll(Array.from({length: CANVAS_MAX_PATHS}, (_, i) => ['pn', i + 1]));
    draw(['pn', CANVAS_MAX_PATHS + 1], ['c', 'fill', {p: CANVAS_MAX_PATHS + 1}], ['c', 'fill', {p: 1}], ['c', 'fill', {p: CANVAS_MAX_PATHS}]);
    expect(filled).toHaveLength(2);
    // a live id made again is no new one
    draw(['pn', 1, 'M0 0'], ['c', 'fill', {p: 1}]);
    expect((filled[2] as FakePath).d).toBe('M0 0');
  });

  it('makes no gradient past the cap, and keeps every live one', async() => {
    const {draw, drawAll, filled, gradients} = await canvasHarness();
    drawAll(Array.from({length: CANVAS_MAX_PAINTS}, (_, i) => ['g', i + 1, 'linear', 0, 0, 1, 1]));
    draw(['g', CANVAS_MAX_PAINTS + 1, 'linear', 0, 0, 1, 1], ['s', 'fillStyle', {g: 1}]);
    expect(gradients).toHaveLength(CANVAS_MAX_PAINTS);
    expect(filled[0]).toBe(gradients[0]);
    draw(['g', 1, 'linear', 0, 0, 2, 2]);
    expect(gradients).toHaveLength(CANVAS_MAX_PAINTS + 1);
  });

  it('ignores the color stops past the cap; a gradient made again takes them anew', async() => {
    const {draw, gradients} = await canvasHarness();
    draw(['g', 1, 'linear', 0, 0, 1, 1], ...Array.from({length: CANVAS_MAX_COLOR_STOPS + 10}, (_, i) => ['gs', 1, i / 1000, 'red']));
    expect(gradients[0].stops).toBe(CANVAS_MAX_COLOR_STOPS);
    draw(['g', 1, 'linear', 0, 0, 1, 1], ['gs', 1, 0, 'red']);
    expect(gradients[1].stops).toBe(1);
  });

  it('ignores the segments past the cap, SVG data counted by its length', async() => {
    const {draw, drawAll, filled} = await canvasHarness();
    drawAll([['pn', 1], ...Array.from({length: CANVAS_MAX_PATH_SEGMENTS + 5}, () => ['pc', 1, 'lineTo', 1, 1]), ['pc', 1, 'addSvgPath', 'M0 0'], ['c', 'fill', {p: 1}]]);
    const path = filled[0] as FakePath;
    expect(path.calls).toHaveLength(CANVAS_MAX_PATH_SEGMENTS);
    expect(path.added).toHaveLength(0);
    // SVG data longer than the cap draws nothing; data that fits does
    draw(['pn', 2, 'M'.padEnd(CANVAS_MAX_PATH_SEGMENTS + 1, '0')], ['pn', 3, 'M0 0'], ['c', 'fill', {p: 2}], ['c', 'fill', {p: 3}]);
    expect((filled[1] as FakePath).d).toBeUndefined();
    expect((filled[2] as FakePath).d).toBe('M0 0');
  });
});

// ───────────── destroy ─────────────

describe('a destroyed widget\'s script animations (renderer/core.ts)', () => {
  it('are cancelled, those of a detached target too', async() => {
    const cancelled: number[] = [];
    let seq = 0;
    vi.stubGlobal('KeyframeEffect', class {
      constructor(public target: Element) {}
    });
    vi.stubGlobal('Animation', class {
      id = ++seq;
      playState = 'running';
      playbackRate = 1;
      startTime: number = null;
      currentTime: number = null;
      constructor(public effect: unknown) {}
      cancel() { cancelled.push(this.id); this.playState = 'idle'; }
      pause() { this.playState = 'paused'; }
    });
    const {renderer, ops} = await render();
    ops({op: 'el', id: 50, tag: 'div', attrs: []}, {op: 'ins', parent: ID.p, id: 50, before: null},
      {op: 'el', id: 51, tag: 'div', attrs: []}, {op: 'ins', parent: ID.p, id: 51, before: null});
    const anim = (aid: number, target: number) => ({
      aid, target, keyframes: [{offset: 0, easing: 'linear', composite: null as string, values: {opacity: '0'}}, {offset: 1, easing: 'linear', composite: null as string, values: {opacity: '1'}}],
      timing: {duration: 1000, delay: 0, endDelay: 0, iterations: null as number, iterationStart: 0, direction: 'normal', fill: 'none', easing: 'linear'},
      composite: 'replace', iterationComposite: 'replace', startTime: 0, holdTime: null as number, playbackRate: 1
    });
    renderer.onMessage({type: 'anim', now: performance.now(), anims: [anim(1, 50), anim(2, 51)]} as any);
    expect(seq).toBe(2);
    // 51 leaves the DOM (kept by the engine, which may put it back): its animation stays the widget's
    ops({op: 'rm', id: 51});
    expect(cancelled).toEqual([]);
    renderer.destroy();
    expect(cancelled.sort()).toEqual([1, 2]);
  });
});

// ───────────── protection ─────────────

describe('protected content (renderer/core.ts setInteractionPolicy)', () => {
  const fire = (target: EventTarget, type: string) => {
    const e = new Event(type, {bubbles: true, cancelable: true, composed: true});
    target.dispatchEvent(e);
    return e.defaultPrevented;
  };
  const selectableText = async() => {
    const r = await render();
    r.ops({op: 'el', id: 60, tag: 'span', attrs: [['style', 'user-select: text']]}, {op: 'ins', parent: ID.p, id: 60, before: null},
      {op: 'text', id: 61, data: 'hello'}, {op: 'ins', parent: 60, id: 61, before: null});
    const span = r.body.querySelector('span');
    // jsdom computes no user-select: the renderer reads it from the computed style
    const real = window.getComputedStyle;
    vi.spyOn(window, 'getComputedStyle').mockImplementation((el, pseudo) => {
      return el === span ? {userSelect: 'text'} as CSSStyleDeclaration : real(el, pseudo);
    });
    return {...r, span};
  };

  it('unprotected: copy and cut keep their default, a press on selectable text too, on other content not', async() => {
    const {span, body} = await selectableText();
    expect(fire(span, 'copy')).toBe(false);
    expect(fire(span, 'cut')).toBe(false);
    expect(fire(span, 'mousedown')).toBe(false);
    expect(fire(span, 'selectstart')).toBe(false);
    expect(fire(body.querySelector('p'), 'mousedown')).toBe(true);
  });

  it('protected: copy and cut are cancelled, and no press starts a selection, not even on selectable text', async() => {
    const {renderer, span} = await selectableText();
    renderer.setInteractionPolicy({isProtected: true});
    expect(fire(span, 'copy')).toBe(true);
    expect(fire(span, 'cut')).toBe(true);
    expect(fire(span, 'mousedown')).toBe(true);
    expect(fire(span, 'selectstart')).toBe(true);
    // and back
    renderer.setInteractionPolicy({isProtected: false});
    expect(fire(span, 'copy')).toBe(false);
    expect(fire(span, 'mousedown')).toBe(false);
  });

  it('takes the policy as the frame renderer\'s message too', async() => {
    const {renderer, span} = await selectableText();
    renderer.onMessage({type: 'interactionPolicy', isProtected: true});
    expect(fire(span, 'copy')).toBe(true);
  });

  // jsdom takes no range inside a shadow tree into the page's selection: one that reaches over the widget's host
  it('clears a selection reaching into the widget when protection turns on', async() => {
    const {renderer, host} = await selectableText();
    const before = document.createElement('p');
    before.textContent = 'before';
    host.before(before);
    const sel = window.getSelection();
    const range = document.createRange();
    range.setStart(before.firstChild, 0);
    range.setEndAfter(host);
    sel.removeAllRanges();
    sel.addRange(range);
    expect(sel.rangeCount).toBe(1);
    renderer.setInteractionPolicy({isProtected: true});
    expect(sel.rangeCount).toBe(0);
  });

  it('keeps a selection elsewhere', async() => {
    const {renderer} = await selectableText();
    const outside = document.createElement('p');
    outside.textContent = 'outside';
    document.body.append(outside);
    const sel = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(outside);
    sel.removeAllRanges();
    sel.addRange(range);
    renderer.setInteractionPolicy({isProtected: true});
    expect(sel.rangeCount).toBe(1);
  });
});
