import {describe, expect, it} from 'vitest';
import {Validator} from 'widget-sandbox/host/validator';
import {loadShim, shimHost} from '@/tests/helpers/widgetSandboxShim';
import isCollected from '@/tests/helpers/collectGarbage';

// The vendored validator and shim as they changed with the changes taken from Telegram Web A (UPSTREAM.md, item 17):
// canvas paths and their limits, live regions, an SVG <style>, matchMedia's change events, reduced motion.

type Ops = Record<string, any>[];
const strictValidator = (diags: string[] = []) => {
  const validator = new Validator((kind, detail) => diags.push(kind + ': ' + detail));
  validator.setPolicy('strict');
  return validator;
};
/** A strict validator with a canvas (id 2), and what its `canvas` op of `cmds` comes out as. */
const canvasValidator = () => {
  const diags: string[] = [];
  const validator = strictValidator(diags);
  validator.processOps([{op: 'el', id: 2, tag: 'canvas'}]);
  const send = (cmds: unknown[][]) => validator.processOps([{op: 'canvas', id: 2, cmds}]) as Ops;
  return {validator, diags, send};
};

describe('Path2D handles and paths (sandbox/canvas.ts, Web A 1.12 and 1.3)', () => {
  it('a pool reuses the number of a collected object only, and refuses while every one lives', async() => {
    const {HandlePool} = await loadShim();
    const pool = new HandlePool(3, 'things');
    const held = [{}, {}, {}];
    expect(held.map((o) => pool.take(o))).toEqual([1, 2, 3]);
    expect(() => pool.take({})).toThrow(RangeError);
    // the second's object is gone
    pool.slots[1] = {deref: (): undefined => undefined};
    expect(pool.take({})).toBe(2);
    expect(() => pool.take({})).toThrow(RangeError);
  });

  it('a pool takes a number back once the garbage collector took its object', async() => {
    const {HandlePool} = await loadShim();
    const pool = new HandlePool(1, 'things');
    const take = () => {
      const thing = {};
      expect(pool.take(thing)).toBe(1);
      return new WeakRef(thing);
    };
    expect(await isCollected(take())).toBe(true);
    const held = {};
    expect(pool.take(held)).toBe(1);
  });

  it('adds a path made from SVG data with its data, and a path to itself as it was', async() => {
    const {Path2D, Context2D, flushCanvases, document} = await loadShim();
    const p = new Path2D('M0 0L1 1');
    p.lineTo(2, 2);
    p.addPath(p);
    expect(p._cmds).toEqual([['lineTo', 2, 2], ['addSvgPath', 'M0 0L1 1'], ['lineTo', 2, 2]]);
    const q = new Path2D();
    q.addPath(new Path2D('M5 5h1'));
    expect(q._cmds).toEqual([['addSvgPath', 'M5 5h1']]);

    const context = new Context2D(document.createElement('canvas'));
    context.fill(p);
    const sent: unknown[][] = [];
    flushCanvases(({cmds}: {cmds: unknown[][]}) => sent.push(...cmds));
    expect(sent).toEqual([
      ['pn', p._id, 'M0 0L1 1'],
      ['pc', p._id, 'lineTo', 2, 2],
      ['pc', p._id, 'addSvgPath', 'M0 0L1 1'],
      ['pc', p._id, 'lineTo', 2, 2],
      ['c', 'fill', {p: p._id}]
    ]);
  });

  it('sends a gradient 256 color stops at most', async() => {
    const {Context2D, flushCanvases, document, policy} = await loadShim();
    const context = new Context2D(document.createElement('canvas'));
    const gradient = context.createLinearGradient(0, 0, 1, 1);
    for(let i = 0; i < 300; i++) gradient.addColorStop(i / 300, 'red');
    const sent: unknown[][] = [];
    flushCanvases(({cmds}: {cmds: unknown[][]}) => sent.push(...cmds));
    expect(policy.CANVAS_MAX_COLOR_STOPS).toBe(256);
    expect(sent.filter((cmd) => cmd[0] === 'gs')).toHaveLength(256);
    expect(gradient._id).toBeGreaterThanOrEqual(1);
    expect(gradient._id).toBeLessThanOrEqual(policy.CANVAS_MAX_PAINTS);
  });

  // last of the shim's paths: it leaves the pool of Path2D handles full
  it('numbers live paths 1…4096 and throws a RangeError for one more', async() => {
    const {Path2D, policy} = await loadShim();
    const live: any[] = [];
    let error: unknown;
    try {
      for(let i = 0; i <= policy.CANVAS_MAX_PATHS; i++) live.push(new Path2D());
    } catch(e) {
      error = e;
    }
    expect(error).toBeInstanceOf(RangeError);
    // the paths of the tests before may not be collected yet: they hold the rest
    expect(live.length).toBeGreaterThan(policy.CANVAS_MAX_PATHS - 8);
    const ids = live.map((p) => p._id);
    expect(new Set(ids).size).toBe(live.length);
    expect(ids.every((id) => Number.isInteger(id) && id >= 1 && id <= policy.CANVAS_MAX_PATHS)).toBe(true);
  });
});

/** SVG path data of the longest length the shim sends: 32 KiB. */
const MAX_PATH_DATA = 'M0 0' + 'h1'.repeat(16 * 1024 - 2);

describe('canvas commands of paths, gradients and their limits (host/validator.ts, Web A 1.2, 1.3, 1.12)', () => {
  it('refuses a native addPath', () => {
    const {send, diags, validator} = canvasValidator();
    expect(send([['pn', 1, null], ['pc', 1, 'addPath', {p: 1}]])).toEqual([{op: 'canvas', id: 2, cmds: [['pn', 1, null]]}]);
    expect(diags.some((d) => d.startsWith('protocol-violation') && d.includes('addPath'))).toBe(true);
    expect(validator.stopped).toBeNull();
  });

  it('takes addSvgPath with SVG data as long as a path\'s, and stops a widget whose data is longer', () => {
    const {send, validator} = canvasValidator();
    const longest = 'M0 0' + ' '.repeat(32 * 1024 - 4);
    expect(send([['pn', 1, null], ['pc', 1, 'addSvgPath', 'M0 0L1 1'], ['pc', 1, 'addSvgPath', longest]])[0].cmds).toEqual([
      ['pn', 1, null], ['pc', 1, 'addSvgPath', 'M0 0L1 1'], ['pc', 1, 'addSvgPath', longest]
    ]);
    // no data, or data that is no string: refused
    expect(send([['pc', 1, 'addSvgPath'], ['pc', 1, 'addSvgPath', 5]])).toEqual([]);
    expect(validator.stopped).toBeNull();
    expect(send([['pc', 1, 'addSvgPath', longest + ' ']])).toEqual([]);
    expect(validator.stopped).toMatch(/^Text limit exceeded/);
  });

  it('stops a widget whose path or paint handle is outside the shim\'s pools', async() => {
    const {policy} = await loadShim();
    for(const cmd of [
      ['pn', policy.CANVAS_MAX_PATHS + 1, null], ['pc', 0, 'lineTo', 1, 1], ['g', policy.CANVAS_MAX_PAINTS + 1, 'linear', 0, 0, 1, 1],
      ['gs', -1, 0, 'red'], ['pn', 1.5, null]
    ]) {
      const {send, validator} = canvasValidator();
      expect(send([cmd])).toEqual([]);
      expect(validator.stopped).toMatch(/^Canvas limit exceeded/);
    }
    // a reference to one is refused: it names nothing
    const {send, validator} = canvasValidator();
    expect(send([['c', 'fill', {p: policy.CANVAS_MAX_PATHS + 1}], ['s', 'fillStyle', {g: 0}]])).toEqual([]);
    expect(validator.stopped).toBeNull();
  });

  it('stops a widget at a gradient\'s 257th color stop; a gradient made again takes them afresh', () => {
    const {send, validator} = canvasValidator();
    const stops = (count: number) => Array.from({length: count}, (_, i) => ['gs', 3, i / count, 'red']);
    expect(send([['g', 3, 'linear', 0, 0, 1, 1], ...stops(256)])[0].cmds).toHaveLength(257);
    expect(send([['g', 3, 'linear', 0, 0, 1, 1], ...stops(256)])[0].cmds).toHaveLength(257);
    expect(validator.stopped).toBeNull();
    expect(send(stops(1))).toEqual([]);
    expect(validator.stopped).toMatch(/^Canvas limit exceeded: more than 256 color stops/);
  });

  it('stops a widget whose path holds more segments than the cap, SVG data counted by its length', async() => {
    const {policy} = await loadShim();
    const {send, validator} = canvasValidator();
    expect(MAX_PATH_DATA.length).toBe(32 * 1024);
    const svgAdds = (count: number) => Array.from({length: count}, () => ['pc', 4, 'addSvgPath', MAX_PATH_DATA]);
    // four times the longest data is the cap: one more segment is past it
    expect(policy.CANVAS_MAX_PATH_SEGMENTS).toBe(4 * MAX_PATH_DATA.length);
    expect(send([['pn', 4, MAX_PATH_DATA], ...svgAdds(3)])[0].cmds).toHaveLength(4);
    // made again, the path is empty
    expect(send([['pn', 4, null], ...svgAdds(4)])[0].cmds).toHaveLength(5);
    expect(validator.stopped).toBeNull();
    expect(send([['pc', 4, 'lineTo', 1, 1]])).toEqual([]);
    expect(validator.stopped).toMatch(/^Canvas limit exceeded: a Path2D of more than/);
  });

  it('counts each canvas\'s paths apart, and forgets a removed canvas\'s', () => {
    const {validator, send} = canvasValidator();
    validator.processOps([{op: 'el', id: 3, tag: 'canvas'}]);
    const full = [['pn', 1, MAX_PATH_DATA], ['pc', 1, 'addSvgPath', MAX_PATH_DATA], ['pc', 1, 'addSvgPath', MAX_PATH_DATA], ['pc', 1, 'addSvgPath', MAX_PATH_DATA]];
    expect(send(full)).toHaveLength(1);
    expect(validator.processOps([{op: 'canvas', id: 3, cmds: full}])).toHaveLength(1);
    expect(validator.stopped).toBeNull();
  });
});

describe('live regions (host/validator.ts, Web A 1.6)', () => {
  const element = (attrs: Record<string, string>, tag = 'div') => {
    const validator = strictValidator();
    return (validator.processOps([{op: 'el', id: 2, tag, attrs}]) as Ops)[0];
  };

  it('keeps aria-live off only, and every other ARIA attribute', () => {
    expect(element({'aria-live': 'polite', 'aria-label': 'Score'}).attrs).toEqual([['aria-label', 'Score']]);
    expect(element({'aria-live': 'assertive'}).attrs).toEqual([]);
    expect(element({'aria-live': ' OFF '}).attrs).toEqual([['aria-live', ' OFF ']]);
    expect(element({'aria-atomic': 'true', 'aria-hidden': 'true'}).attrs).toEqual([['aria-atomic', 'true'], ['aria-hidden', 'true']]);
  });

  it('takes the roles of a live region out of a role list, and keeps the rest', () => {
    expect(element({role: 'status'}).attrs).toEqual([]);
    expect(element({role: 'Alert button'}).attrs).toEqual([['role', 'button']]);
    expect(element({role: 'log\talertdialog  region'}).attrs).toEqual([['role', 'region']]);
    // a timer and a marquee are no live region by themselves
    expect(element({role: 'timer'}).attrs).toEqual([['role', 'timer']]);
    expect(element({role: 'marquee'}).attrs).toEqual([['role', 'marquee']]);
  });

  it('removes a live region set later, as any attribute it refuses', () => {
    const validator = strictValidator();
    validator.processOps([{op: 'el', id: 2, tag: 'div', attrs: {'aria-live': 'off'}}]);
    expect(validator.processOps([{op: 'attr', id: 2, name: 'aria-live', value: 'polite'}])).toEqual([{op: 'rattr', id: 2, name: 'aria-live'}]);
    expect(validator.processOps([{op: 'attr', id: 2, name: 'role', value: 'status'}])).toEqual([{op: 'rattr', id: 2, name: 'role'}]);
  });

  it('renders no element that is a live region by itself: an <output> is a span', () => {
    const op = element({}, 'output');
    expect(op.tag).toBe('span');
    expect(op.attrs).not.toContainEqual(['role', 'status']);
  });
});

describe('an SVG <style> (host/validator.ts, Web A 1.7)', () => {
  it('is an HTML <style> in the renderer, its sanitized sheet and its changes on that node', () => {
    const validator = strictValidator();
    const created = validator.processOps([
      {op: 'el', id: 2, tag: 'svg', ns: 'svg'}, {op: 'el', id: 3, tag: 'style', ns: 'svg'}, {op: 'text', id: 4, data: '.a{fill:red}'},
      {op: 'ins', parent: 2, id: 3, before: null}, {op: 'ins', parent: 3, id: 4, before: null}
    ]) as Ops;
    const style = created.find((op) => op.op === 'el' && op.id === 3);
    expect(style.tag).toBe('style');
    expect(style).not.toHaveProperty('ns');
    expect(created.find((op) => op.op === 'el' && op.id === 2).ns).toBe('svg');
    expect(created.filter((op) => op.op === 'css')).toEqual([{op: 'css', id: 3, text: expect.stringContaining('red')}]);
    expect(validator.processOps([{op: 'data', id: 4, data: '.a{fill:blue}'}])).toEqual([{op: 'css', id: 3, text: expect.stringContaining('blue')}]);
  });
});

describe('matchMedia\'s change events (sandbox/globals.ts, Web A 2.3)', () => {
  /** The renderer's answer to each media query, and how many times it was asked. */
  const answers = new Map<string, boolean>();
  const asked = new Map<string, number>();
  const setUp = async() => {
    const shim = await loadShim();
    shimHost.onHost = (kind, arg) => {
      if(kind !== 'query') return undefined;
      const q = JSON.parse(arg);
      if(q.q !== 'matchMedia') return JSON.stringify({error: 'no'});
      asked.set(q.query, (asked.get(q.query) ?? 0) + 1);
      return JSON.stringify({matches: answers.get(q.query) ?? false});
    };
    return shim;
  };

  it('tells a change after a read of matches, in a callback or anywhere', async() => {
    const {matchMedia, mediaChanged, nextTask} = await setUp();
    const mql = matchMedia('(min-width: 100px)');
    const told: boolean[] = [];
    mql.addEventListener('change', (e: any) => {
      told.push(e.matches);
      expect(mql.matches).toBe(e.matches);
    });
    answers.set('(min-width: 100px)', true);
    // the shim's answers hold for a task
    nextTask();
    // read before the change is told: the old shim took it as the baseline and told nothing
    expect(mql.matches).toBe(true);
    mediaChanged();
    answers.set('(min-width: 100px)', false);
    mediaChanged();
    expect(told).toEqual([true, false]);
  });

  it('calls onchange, which registers the list as a change listener does', async() => {
    const {matchMedia, mediaChanged} = await setUp();
    const mql = matchMedia('(min-width: 200px)');
    const told: boolean[] = [];
    mql.onchange = (e: any) => told.push(e.matches);
    answers.set('(min-width: 200px)', true);
    mediaChanged();
    expect(told).toEqual([true]);
  });

  it('evaluates a list no more once its last listener and onchange are gone', async() => {
    const {matchMedia, mediaChanged} = await setUp();
    const query = '(min-width: 300px)';
    const mql = matchMedia(query);
    const listener = () => {};
    mql.addListener(listener);
    mql.onchange = () => {};
    mql.removeListener(listener);
    mediaChanged();
    const before = asked.get(query);
    mediaChanged();
    // onchange still holds it
    expect(asked.get(query)).toBe(before + 1);
    mql.onchange = null;
    mediaChanged();
    expect(asked.get(query)).toBe(before + 1);
    // listening again: evaluated again
    mql.addEventListener('change', listener);
    mediaChanged();
    expect(asked.get(query)).toBeGreaterThan(before + 1);
  });

  it('keeps a list listened to when the signal of a duplicate registration aborts', async() => {
    const {matchMedia, mediaChanged} = await setUp();
    const query = '(min-width: 400px)';
    const mql = matchMedia(query);
    const told: boolean[] = [];
    const listener = (e: any) => told.push(e.matches);
    const ac = new AbortController();
    mql.addEventListener('change', listener);
    // ignored as a duplicate: its signal owns nothing
    mql.addEventListener('change', listener, {signal: ac.signal});
    ac.abort();
    answers.set(query, true);
    mediaChanged();
    expect(told).toEqual([true]);
  });
});

describe('reduced motion (host/validator.ts, Web A 4.3)', () => {
  it('sanitizes every stylesheet again for the new preference', () => {
    const validator = strictValidator();
    const css = (ops: Ops) => ops.filter((op) => op.op === 'css');
    const [created] = css(validator.processOps([
      {op: 'el', id: 2, tag: 'style'}, {op: 'text', id: 3, data: '@media (prefers-reduced-motion: reduce){.a{opacity:0}}'},
      {op: 'ins', parent: 2, id: 3, before: null}
    ]) as Ops);
    const reduced = validator.setReducedMotion(true) as Ops;
    expect(reduced).toHaveLength(1);
    expect(reduced[0]).toMatchObject({op: 'css', id: 2});
    expect(reduced[0].text).not.toBe(created.text);
    expect(validator.setReducedMotion(false)).toEqual([created]);
  });
});
