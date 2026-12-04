import path from 'node:path';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {createGlue, type Glue} from 'widget-sandbox/host/glue';
import {copyMaximum, instantiate, restoreVM} from 'widget-sandbox/host/inline-snapshot';
import {instantiateSuspendable} from 'widget-sandbox/host/suspend';
import {Validator} from 'widget-sandbox/host/validator';
import {LIMIT_DEFAULTS} from 'widget-sandbox/shared/protocol';
import pause from '@helpers/schedulers/pause';
import {createPreparedEngines, wasmBytes} from '@/tests/helpers/widgetSandboxEngines';

/** The protocol's messages, as loosely as the root program declares the vendored sources (vendor.d.ts). */
type Msg = {type: string, [key: string]: unknown};
type HostToWorker = Msg;
type WorkerToHost = Msg;
type SandboxConfig = typeof LIMIT_DEFAULTS & {visible: boolean, viewport: {innerWidth: number, innerHeight: number, dpr: number}, theme: 'light' | 'dark', reducedMotion?: boolean};
/** protocol.ts: the shared buffer a `sab` answer is written into, and its header. */
const SAB_SIZE = 16 * 1024 * 1024;
const SAB_HEADER = 16;
/** cpu-budget.ts: the lifecycle events a throttled widget may have waiting. */
const MAX_DEFERRED_LIFECYCLE = 256;
/** The whole numbers from `from` up to `to`, `to` not among them. */
const range = (from: number, to: number) => Array.from({length: to - from}, (_, i) => from + i);
// What tweb took from Web A's list of changes to widget-sandbox v0.6.3 for the glue and the host (package D): events
// the page fires on its own wait for the CPU quota, one slice covers a task's scripts on every transport, a deferred
// task goes back once, the page's real cost of applying a widget's DOM is charged past the model, a query's answer
// sent as a message keeps the shared buffer's bound, and the protection and reduced motion reach the renderer and the
// validators. The glue runs for real, on every transport it has, with a stand-in for the sandbox bundle.

const hoisted = vi.hoisted(() => {
  /** A renderer that answers in the call, as the Shadow DOM renderer does, and takes 2 ms for anything else. */
  class StandInRenderer {
    static made: StandInRenderer[] = [];
    static result: {result: unknown, binary?: ArrayBuffer} = {result: {}};
    readonly cssScope = 'shadow' as const;
    readonly element: HTMLElement;
    sent: {type: string, [key: string]: unknown}[] = [];
    onMessage: (msg: unknown) => void = null;
    onDiag: () => void = null;
    rebinds = 0;
    constructor(container: HTMLElement) {
      this.element = document.createElement('div');
      container.append(this.element);
      StandInRenderer.made.push(this);
    }
    load() {}
    send(msg: {type: string, qid?: number}) {
      this.sent.push(msg);
      if(msg.type === 'query') return this.onMessage({type: 'result', qid: msg.qid, ...StandInRenderer.result});
      const t = performance.now();
      while(performance.now() - t < 2) {}
    }
    setTheme() {}
    flushSize() {}
    rebind() {
      this.rebinds++;
    }
    destroy() {}
  }
  const channels: {sent: {type: string, msg?: {type: string, [key: string]: unknown}, [key: string]: unknown}[], onMessage: (msg: unknown) => void, closed: boolean}[] = [];
  return {StandInRenderer, channels};
});
vi.mock('widget-sandbox/host/shadow-renderer', () => ({
  ShadowDomRenderer: {factory: (container: HTMLElement) => new hoisted.StandInRenderer(container)}
}));
vi.mock('widget-sandbox/host/engine-client', () => ({
  openEngineChannel: (onMessage: (msg: unknown) => void) => {
    const channel = {
      sent: [] as typeof hoisted.channels[number]['sent'],
      onMessage,
      closed: false,
      send(msg: typeof hoisted.channels[number]['sent'][number]) {
        channel.sent.push(msg);
      },
      close() {
        channel.closed = true;
      }
    };
    hoisted.channels.push(channel);
    return channel;
  }
}));

/**
 * The sandbox bundle's stand-in. Its document is the widget's HTML as JSON: how many inline scripts it has and how
 * long each works. An event logs its type (with `seq`, `animationName` and `movementX`, as they came), after working `workMs` and
 * sending `ops` ops; a frame logs `frame`; `loaded` logs `loaded`.
 */
const BUNDLE = `(function(host) {
  const scripts = [];
  let next = 0;
  const busy = (ms) => { const t = Date.now(); while(Date.now() - t < ms) {} };
  globalThis.__busy = busy;
  globalThis.__twDispatch = function(kind, arg) {
    switch(kind) {
      case 'boot': {
        const html = JSON.parse(arg).html;
        const doc = html ? JSON.parse(html) : {};
        for(let i = 0; i < (doc.scripts || 0); i++) scripts.push(doc.scriptMs ? '__busy(' + doc.scriptMs + ')' : '0');
        return '';
      }
      case 'nextScript': return next < scripts.length ? JSON.stringify({id: next, type: 'global', code: scripts[next++]}) : '';
      case 'loaded': host('log', 'log:loaded'); return '';
      case 'event': {
        const ev = JSON.parse(arg);
        if(ev.workMs) busy(ev.workMs);
        if(ev.ops) host('ops', JSON.stringify(Array.from({length: ev.ops}, (_, i) => ({op: 'text', id: 100 + i, data: ''}))));
        host('log', 'log:' + ev.type + (ev.seq !== undefined ? ':' + ev.seq : '') + (ev.animationName ? ':' + ev.animationName : '') + (ev.movementX !== undefined ? ':m' + ev.movementX : ''));
        return '';
      }
      case 'frame': host('log', 'log:frame'); return '';
    }
    return '';
  };
})(__host);`;
const prepared = createPreparedEngines(() => BUNDLE);

/** The glue's transports: `inline` (a VM in this thread), `jspi` and `asyncify` (`worker`), `sab` and `frame` (`init`). */
type Transport = 'inline' | 'jspi' | 'asyncify' | 'sab' | 'frame';
type Posted = WorkerToHost;

const BASE_CONFIG: SandboxConfig = {...LIMIT_DEFAULTS, visible: true, viewport: {innerWidth: 300, innerHeight: 300, dpr: 1}, theme: 'light'};
async function until(check: () => boolean, ms = 5000) {
  for(const end = Date.now() + ms; !check() && Date.now() < end;) await pause(10);
}

/** Spies on the validators made from here on: the environment each was made with (at its `setPolicy`) and its reduced-motion changes. */
function spyOnValidators() {
  const envs: {reducedMotion?: boolean}[] = [];
  const setPolicy = Validator.prototype.setPolicy;
  vi.spyOn(Validator.prototype, 'setPolicy').mockImplementation(function(this: Validator, policy) {
    envs.push((this as unknown as {env: {reducedMotion?: boolean}}).env);
    return setPolicy.call(this, policy);
  });
  const reduced = vi.spyOn(Validator.prototype, 'setReducedMotion');
  return {envs, reduced};
}

const glues: Glue[] = [];
afterEach(() => {
  for(const glue of glues.splice(0)) glue.destroy();
});

/** A widget of `doc` (the stand-in's document) on `transport`, once it has loaded or died. */
async function startWidget(transport: Transport, config: Partial<SandboxConfig> = {}, doc: object = {}, onPost?: (msg: Posted) => void) {
  const full = {...BASE_CONFIG, ...config};
  const html = JSON.stringify(doc);
  const posted: Posted[] = [];
  const glue = createGlue({
    post: (msg) => {
      posted.push(msg as Posted);
      onPost?.(msg as Posted);
    },
    query: () => ({json: '{}'}),
    ask: () => Promise.resolve({json: '{}', hostMs: 0})
  });
  glues.push(glue);
  if(transport === 'sab' || transport === 'frame') {
    const bytes = wasmBytes('plain');
    glue.receive({
      type: 'init', html, config: full, sandboxBundle: BUNDLE, wasmBinary: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
      ...(transport === 'frame' ? {transport: 'frame'} : {sab: new SharedArrayBuffer(SAB_SIZE)})
    });
  } else {
    const {module, snapshot} = await prepared(transport === 'asyncify' ? 'asyncify' : 'plain');
    const maximum = copyMaximum(snapshot, full.memoryLimitBytes);
    if(transport === 'inline') {
      const made = await instantiate(module, snapshot.pages, maximum);
      glue.adopt(restoreVM(made.QuickJS, made.memory, snapshot, full.memoryLimitBytes), {type: 'start', html, config: full});
    } else {
      const made = await instantiateSuspendable(module, transport, snapshot.pages, maximum);
      glue.adopt(restoreVM(made.QuickJS, made.memory, snapshot, full.memoryLimitBytes, made.suspender), {type: 'start', html, config: full});
    }
  }
  const logs = () => posted.filter((msg) => msg.type === 'log').map((msg) => String(msg.text));
  const deaths = () => posted.filter((msg) => msg.type === 'dead').map((msg) => String(msg.reason));
  const diags = (kind: string) => posted.filter((msg) => msg.type === 'diag' && msg.kind === kind).map((msg) => String(msg.detail));
  await until(() => logs().includes('loaded') || deaths().length > 0, 10_000);
  return {glue, posted, logs, deaths, diags};
}

/**
 * A quota of 40 ms per 200 ms: a task that works 100 ms leaves the widget throttled for most of a window (on the
 * asyncify build half its time counts, glue.ts ASYNCIFY_SLOWDOWN).
 */
const TIGHT = {cpuQuotaMs: 40, cpuQuotaWindowMs: 200};
const ev = (type: string, fields: Record<string, unknown> = {}): HostToWorker => ({type: 'event', ev: {type, targetId: 2, ...fields}});
/** The transports the quota runs on in this thread. */
const QUOTA_TRANSPORTS = ['inline', 'jspi', 'asyncify'] as const;
/** A widget on `transport` throttled by a click that worked 100 ms, once the click has run. */
async function throttled(transport: Transport) {
  const w = await startWidget(transport, TIGHT);
  w.glue.receive(ev('click', {workMs: 100}));
  await until(() => w.logs().includes('click'));
  return w;
}

describe('events the page fires on its own (Web A 1.8)', () => {
  for(const transport of QUOTA_TRANSPORTS) {
    it(`wait for the quota like timers, as events, while input runs (${transport})`, async() => {
      const w = await throttled(transport);
      w.glue.receive(ev('animationend', {animationName: 'spin'}));
      w.glue.receive(ev('click'));
      await pause(20);
      expect(w.logs()).toEqual(['loaded', 'click', 'click']);
      await until(() => w.logs().length === 4, 2000);
      expect(w.logs()).toEqual(['loaded', 'click', 'click', 'animationend:spin']);
      expect(w.diags('cpu-throttled').join()).toContain('1 lifecycle');
    }, 30_000);
  }

  /**
   * A widget throttled on `inline`, sent `before` and then 44 more events of `type` than may wait, numbered on from
   * `before`'s: what it heard, and the numbers of those of `type` it ran, once the last has run.
   */
  const overflowed = async(type: string, before: HostToWorker[] = []) => {
    const w = await throttled('inline');
    for(const msg of before) w.glue.receive(msg);
    const end = before.length + MAX_DEFERRED_LIFECYCLE + 44;
    for(let seq = before.length; seq < end; seq++) w.glue.receive(ev(type, {seq}));
    await until(() => w.logs().includes(`${type}:${end - 1}`), 10_000);
    return {w, end, seqs: w.logs().filter((text) => text.startsWith(type)).map((text) => Number(text.split(':')[1]))};
  };

  it(`keep at most ${MAX_DEFERRED_LIFECYCLE} waiting, the newest, in order, and say that some went`, async() => {
    const {w, end, seqs} = await overflowed('animationiteration');
    expect(seqs).toEqual(range(end - MAX_DEFERRED_LIFECYCLE, end));
    // reported at most once a second: the first one at once
    expect(w.diags('lifecycle-dropped')).toEqual([expect.stringMatching(/^1 page events .* dropped: at most 256 wait/)]);
  }, 30_000);

  it('drop what the next one says again before a pointer\'s hover, and that before what comes once (item 19)', async() => {
    const {w, end, seqs} = await overflowed('animationiteration', [ev('load', {seq: 0}), ev('mouseout', {seq: 1})]);
    // the image's load, the hover, and the newest iterations there was room for beside them
    expect(w.logs().slice(2, 4)).toEqual(['load:0', 'mouseout:1']);
    expect(seqs).toEqual(range(end - (MAX_DEFERRED_LIFECYCLE - 2), end));
  }, 30_000);

  it('drop what comes once for what the widget did before an image\'s completion (item 19)', async() => {
    const {w, end, seqs} = await overflowed('transitionend', [ev('load', {seq: 0})]);
    expect(w.logs()[2]).toBe('load:0');
    expect(seqs).toEqual(range(end - (MAX_DEFERRED_LIFECYCLE - 1), end));
  }, 30_000);

  it('drop the one that comes when it is of a kind before all that wait (item 19)', async() => {
    const w = await startWidget('inline', TIGHT);
    w.glue.receive(ev('click', {workMs: 100}));
    for(let seq = 0; seq < MAX_DEFERRED_LIFECYCLE; seq++) w.glue.receive(ev('load', {seq}));
    w.glue.receive(ev('animationiteration', {seq: MAX_DEFERRED_LIFECYCLE}));
    w.glue.receive(ev('mouseout', {seq: MAX_DEFERRED_LIFECYCLE + 1}));
    await until(() => w.logs().includes(`load:${MAX_DEFERRED_LIFECYCLE - 1}`), 10_000);
    await pause(300);
    expect(w.logs().slice(2)).toEqual(range(0, MAX_DEFERRED_LIFECYCLE).map((seq) => `load:${seq}`));
    expect(w.diags('lifecycle-dropped')).toEqual([expect.stringMatching(/^1 page events .* dropped/)]);
  }, 30_000);
});

// What the user does — a press, its release, a click, a move with a button down — runs whatever the quota says; a
// pointer's hover and its moves with no button down come for a pointer at rest as well, as the widget's content moves
// under it, and wait for the quota as the page's own events do, in the order they came (UPSTREAM.md, item 19).
describe('a pointer\'s hover and its moves with no button down', () => {
  /** What the widget heard first: the click that throttled it. */
  const THROTTLED = ['loaded', 'click'];

  for(const transport of QUOTA_TRANSPORTS) {
    it(`wait for the quota, in order, while presses and a drag's moves run; a move from before its pointer's press never comes (${transport})`, async() => {
      const w = await throttled(transport);
      w.glue.receive(ev('pointerover'));
      w.glue.receive(ev('mouseenter'));
      w.glue.receive(ev('pointermove', {pointerId: 1, buttons: 0, seq: 0}));
      w.glue.receive(ev('pointerdown', {pointerId: 1, buttons: 1}));
      w.glue.receive(ev('pointermove', {pointerId: 1, buttons: 1, seq: 1}));
      w.glue.receive(ev('pointerup', {pointerId: 1, buttons: 0}));
      w.glue.receive(ev('pointerout'));
      await pause(20);
      const input = [...THROTTLED, 'pointerdown', 'pointermove:1', 'pointerup'];
      expect(w.logs()).toEqual(input);
      await until(() => w.logs().length === 8, 2000);
      await pause(300);
      expect(w.logs()).toEqual([...input, 'pointerover', 'mouseenter', 'pointerout']);
      expect(w.diags('cpu-throttled').join()).toContain('lifecycle');
    }, 30_000);

    it(`come after those that wait when the quota is back before the glue wakes for them (${transport})`, async() => {
      const w = await throttled(transport);
      w.glue.receive(ev('pointerover'));
      w.glue.receive(ev('pointermove', {pointerId: 1, buttons: 0, movementX: 1, seq: 0}));
      // both wait (`worker`: once the click's task has ended), and nothing of this thread runs, the glue's wake-up
      // included, while the quota comes back
      await until(() => w.diags('cpu-throttled').length > 0);
      const t = Date.now();
      while(Date.now() - t < 700) {}
      w.glue.receive(ev('pointermove', {pointerId: 1, buttons: 0, movementX: 2, seq: 1}));
      w.glue.receive(ev('pointerout'));
      await until(() => w.logs().includes('pointerout'), 2000);
      await pause(300);
      // the newest position last, with the movement of both
      expect(w.logs()).toEqual([...THROTTLED, 'pointerover', 'pointermove:1:m3', 'pointerout']);
    }, 30_000);

    it(`come after those that wait while these run (${transport})`, async() => {
      const w = await startWidget(transport, TIGHT, {}, (msg) => {
        // one comes as the first of those that waited runs
        if(msg.type === 'log' && msg.text === 'pointerover:0') w.glue.receive(ev('pointerout', {seq: 3}));
      });
      w.glue.receive(ev('click', {workMs: 100}));
      for(let seq = 0; seq < 3; seq++) w.glue.receive(ev('pointerover', {seq}));
      await until(() => w.logs().includes('pointerout:3'), 3000);
      await pause(100);
      expect(w.logs()).toEqual([...THROTTLED, 'pointerover:0', 'pointerover:1', 'pointerover:2', 'pointerout:3']);
    }, 30_000);
  }

  it('wait as one a pointer while nothing comes between them, with the movement of all', async() => {
    const w = await throttled('inline');
    const moves: [string, number, number][] = [['pointermove', 1, 1], ['pointermove', 1, 2], ['pointermove', 2, 4], ['pointermove', 1, 8], ['mousemove', undefined, 16], ['mousemove', undefined, 32]];
    moves.forEach(([type, pointerId, movementX], seq) => w.glue.receive(ev(type, {pointerId, buttons: 0, movementX, seq})));
    await until(() => w.logs().some((text) => text.startsWith('mousemove')), 2000);
    await pause(300);
    expect(w.logs().slice(THROTTLED.length)).toEqual(['pointermove:1:m3', 'pointermove:2:m4', 'pointermove:3:m8', 'mousemove:5:m48']);
  }, 30_000);

  it('an input drops the waiting moves of its own pointer, not another\'s', async() => {
    const w = await throttled('inline');
    // a pen's hover, and the mouse's in both kinds
    w.glue.receive(ev('pointermove', {pointerId: 2, pointerType: 'pen', buttons: 0, seq: 0}));
    w.glue.receive(ev('pointermove', {pointerId: 1, pointerType: 'mouse', buttons: 0, seq: 1}));
    w.glue.receive(ev('mousemove', {buttons: 0, seq: 2}));
    // the mouse's click, a pointer event in Chromium
    w.glue.receive(ev('click', {pointerId: 1, pointerType: 'mouse'}));
    await until(() => w.logs().includes('pointermove:0'), 2000);
    await pause(300);
    expect(w.logs().slice(THROTTLED.length)).toEqual(['click', 'pointermove:0']);
  }, 30_000);
});

describe('a deferred task retried while still over the quota (Web A 1.10)', () => {
  for(const transport of QUOTA_TRANSPORTS) {
    it(`goes back once, ahead of the rest, in order (${transport})`, async() => {
      const w = await startWidget(transport, TIGHT);
      w.glue.receive(ev('click', {workMs: 100}));
      // the first one throttles the widget again as it runs: the two after it are retried later
      w.glue.receive(ev('animationend', {seq: 0, workMs: 100}));
      w.glue.receive(ev('animationend', {seq: 1}));
      w.glue.receive(ev('animationend', {seq: 2}));
      await until(() => w.logs().includes('animationend:2'), 5000);
      await pause(500);
      expect(w.logs()).toEqual(['loaded', 'click', 'animationend:0', 'animationend:1', 'animationend:2']);
    }, 30_000);
  }
});

describe('inline scripts (Web A 1.9)', () => {
  for(const transport of ['sab', 'frame'] as const) {
    it(`share one slice in a task on ${transport} too`, async() => {
      // five of 150 ms are past the 500 ms slice together, each well within it
      const many = await startWidget(transport, {}, {scripts: 5, scriptMs: 150});
      expect(many.logs()).toEqual([]);
      expect(many.deaths()).toEqual([expect.stringMatching(/^CPU limit exceeded/)]);
      const few = await startWidget(transport, {}, {scripts: 2, scriptMs: 150});
      expect(few.deaths()).toEqual([]);
      expect(few.logs()).toEqual(['loaded']);
    }, 30_000);
  }

  it('stop a widget whose first task has more than the pump runs, instead of announcing it loaded', async() => {
    const config = {cpuLimitMs: 20_000};
    const over = await startWidget('inline', config, {scripts: 1001});
    expect(over.deaths()).toEqual([expect.stringMatching(/^Script limit exceeded/)]);
    expect(over.posted.some((msg) => msg.type === 'loaded')).toBe(false);
    const exactly = await startWidget('inline', config, {scripts: 1000});
    expect(exactly.deaths()).toEqual([]);
    expect(exactly.logs()).toEqual(['loaded']);
  }, 60_000);
});

describe('a caller that sends no sandbox bundle', () => {
  it('stops the widget with that reason, never boots an empty shim', async() => {
    const posted: Posted[] = [];
    const glue = createGlue({post: (msg) => posted.push(msg as Posted), query: () => ({json: '{}'}), ask: () => Promise.resolve({json: '{}', hostMs: 0})});
    glues.push(glue);
    const bytes = wasmBytes('plain');
    glue.receive({
      type: 'init', html: '{}', config: BASE_CONFIG, sab: new SharedArrayBuffer(SAB_SIZE),
      wasmBinary: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
    });
    await until(() => posted.some((msg) => msg.type === 'dead'), 10_000);
    expect(posted.filter((msg) => msg.type === 'dead').map((msg) => String(msg.reason))).toEqual([expect.stringContaining('sandbox bundle missing')]);
    expect(posted.some((msg) => msg.type === 'loaded')).toBe(false);
  }, 30_000);
});

describe('the page\'s real cost of applying a widget\'s DOM (Web A 1.11)', () => {
  // 400 ops: a modelled 10 ms of the main thread's 100 ms per window
  for(const transport of ['jspi', 'asyncify', 'sab'] as const) {
    it(`is charged past the model, from the page's measure (${transport})`, async() => {
      const w = await startWidget(transport);
      expect(w.logs()).toEqual(['loaded']);
      const frames = () => w.logs().filter((text) => text === 'frame').length;
      w.glue.receive(ev('click', {ops: 400}));
      await until(() => w.logs().includes('click'));
      // 95 ms measured against the model's 10: 85 more, 95 in all, within the window
      w.glue.receive({type: 'hostCost', ms: 95});
      w.glue.receive({type: 'frame', time: 1});
      await until(() => frames() === 1);
      expect(frames()).toBe(1);
      // what is no measure is ignored
      for(const ms of [NaN, -500, Infinity, '500', undefined, null]) w.glue.receive({type: 'hostCost', ms} as unknown as HostToWorker);
      w.glue.receive({type: 'frame', time: 2});
      await until(() => frames() === 2);
      expect(frames()).toBe(2);
      // the model is spent: 10 ms more is 105 ms, past the window's 100
      w.glue.receive({type: 'hostCost', ms: 10});
      w.glue.receive({type: 'frame', time: 3});
      await pause(20);
      expect(frames()).toBe(2);
      expect(w.diags('cpu-throttled').join()).toContain('main-thread budget');
      // a stopped widget takes none
      w.glue.receive({type: 'stop'});
      expect(() => w.glue.receive({type: 'hostCost', ms: 10})).not.toThrow();
    }, 30_000);

    it(`is not charged before the widget has loaded (${transport})`, async() => {
      const posted: Posted[] = [];
      const w = startWidget(transport, {}, {}, (msg) => posted.push(msg));
      // the start goes on asynchronously: this comes before it is done
      await Promise.resolve();
      const glue = glues[glues.length - 1];
      glue.receive({type: 'hostCost', ms: 500});
      const {logs} = await w;
      glue.receive({type: 'frame', time: 1});
      await until(() => logs().includes('frame'));
      expect(logs()).toEqual(['loaded', 'frame']);
      expect(posted.some((msg) => msg.type === 'loaded')).toBe(true);
    }, 30_000);
  }

  for(const transport of ['inline', 'frame'] as const) {
    it(`is charged past the model from the glue's own timing on ${transport}`, async() => {
      let slow = false;
      const w = await startWidget(transport, {}, {}, (msg) => {
        if(msg.type !== 'ops' || !slow) return;
        const t = performance.now();
        while(performance.now() - t < 120) {}
      });
      // applying 4 ops (a modelled 0.1 ms) takes 120 ms: past the main thread's 100 ms per window
      slow = true;
      w.glue.receive(ev('click', {ops: 4}));
      await until(() => w.logs().includes('click'));
      w.glue.receive({type: 'frame', time: 1});
      await pause(20);
      expect(w.logs()).toEqual(['loaded', 'click']);
      expect(w.diags('cpu-throttled').join()).toContain('main-thread budget');
    }, 30_000);
  }
});

describe('WidgetHost (Web A 1.11, 3.1, 4.2, 4.3)', () => {
  const {StandInRenderer, channels} = hoisted;
  afterEach(() => {
    StandInRenderer.made.length = 0;
    StandInRenderer.result = {result: {}};
    channels.length = 0;
    vi.restoreAllMocks();
  });

  async function workerHost(opts: {isProtected?: boolean, reducedMotion?: boolean} = {}) {
    const {WidgetHost} = await import('widget-sandbox/host/widget-host');
    const host = new WidgetHost(document.createElement('div'), '', {theme: 'light', syncTransport: 'worker', ...opts});
    const channel = channels[channels.length - 1];
    const renderer = StandInRenderer.made[StandInRenderer.made.length - 1];
    const inputs = () => channel.sent.filter((msg) => msg.type === 'input').map((msg) => msg.msg);
    const engine = (msg: unknown) => channel.onMessage(msg);
    return {host, channel, renderer, inputs, engine};
  }
  const policies = (renderer: InstanceType<typeof StandInRenderer>) => renderer.sent.filter((msg) => msg.type === 'interactionPolicy').map((msg) => msg.isProtected);

  it('sends the page\'s time applying the engine\'s renders once per macrotask, from load on, never a query\'s', async() => {
    const {host, inputs, engine} = await workerHost();
    const costs = () => inputs().filter((msg) => msg.type === 'hostCost').map((msg) => msg.ms as number);
    const render = (): unknown => engine({type: 'render', id: 1, msg: {type: 'listen', types: []}});
    render();
    await pause(0);
    expect(costs()).toEqual([]);
    engine({type: 'host', id: 1, msg: {type: 'loaded'}, nodes: 0});
    render();
    render();
    await pause(0);
    expect(costs()).toEqual([expect.any(Number)]);
    expect(costs()[0]).toBeGreaterThanOrEqual(4);
    // a query's time goes with its answer (`hostMs`) only
    engine({type: 'query', id: 1, qid: 1, query: {q: 'viewport'}});
    await pause(0);
    expect(costs()).toHaveLength(1);
    // a widget suspended before the macrotask ends is charged nothing
    render();
    host.suspend();
    await pause(0);
    expect(costs()).toHaveLength(1);
  });

  it('keeps a query\'s answer within the shared buffer\'s bound', async() => {
    const {channel, engine} = await workerHost();
    const answers = () => channel.sent.filter((msg) => msg.type === 'answer');
    const binary = new ArrayBuffer(16);
    StandInRenderer.result = {result: {width: 1}, binary};
    engine({type: 'query', id: 1, qid: 1, query: {q: 'viewport'}});
    expect(answers()[0]).toMatchObject({qid: 1, json: '{"width":1}', binary});
    StandInRenderer.result = {result: 'x'.repeat(SAB_SIZE - SAB_HEADER)};
    engine({type: 'query', id: 1, qid: 2, query: {q: 'viewport'}});
    StandInRenderer.result = {result: {}, binary: new ArrayBuffer(SAB_SIZE - SAB_HEADER)};
    engine({type: 'query', id: 1, qid: 3, query: {q: 'viewport'}});
    // exactly at the bound: the JSON's two bytes and the rest binary
    const fits = new ArrayBuffer(SAB_SIZE - SAB_HEADER - 2);
    StandInRenderer.result = {result: {}, binary: fits};
    engine({type: 'query', id: 1, qid: 4, query: {q: 'viewport'}});
    expect(answers().slice(1).map(({qid, json, binary}) => ({qid, json, binary}))).toEqual([
      {qid: 2, json: '{"error":"result too large"}', binary: undefined},
      {qid: 3, json: '{"error":"result too large"}', binary: undefined},
      {qid: 4, json: '{}', binary: fits}
    ]);
  });

  it('tells the renderer of the protection at creation, on every change and after a rebind', async() => {
    const {host, renderer} = await workerHost({isProtected: true});
    expect(policies(renderer)).toEqual([true]);
    host.setProtected(false);
    host.rebind();
    expect(policies(renderer)).toEqual([true, false, false]);
    expect(renderer.rebinds).toBe(1);
    const plain = await workerHost();
    expect(policies(plain.renderer)).toEqual([false]);
  });

  it('gives the engine\'s validator the reduced motion at start and on a change, then tells the widget\'s media lists', async() => {
    const {host, channel, inputs} = await workerHost({reducedMotion: true});
    expect(channel.sent[0]).toMatchObject({type: 'start', config: {reducedMotion: true}});
    host.setReducedMotion(true);
    expect(inputs()).toEqual([]);
    host.setReducedMotion(false);
    expect(inputs()).toEqual([{type: 'reducedMotion', reduced: false}, {type: 'theme', theme: 'light', themeParams: expect.anything()}]);
  });

  it('gives its own validator the reduced motion and charges the page\'s handling of the widget\'s DOM (`sab`)', async() => {
    const {envs, reduced} = spyOnValidators();
    const worker = {sent: [] as {type: string, [key: string]: unknown}[], onmessage: null as (e: {data: unknown}) => void, onerror: null as unknown, terminate() {}, postMessage(msg: {type: string}) {
      worker.sent.push(msg);
    }};
    const workerPool = {take: () => ({worker, sab: new SharedArrayBuffer(SAB_SIZE), pending: [] as WorkerToHost[]})};
    const {WidgetHost} = await import('widget-sandbox/host/widget-host');
    const host = new WidgetHost(document.createElement('div'), '', {
      theme: 'light', syncTransport: 'sab', reducedMotion: true, isProtected: true,
      workerPool: workerPool as never, rendererFactory: (container) => new StandInRenderer(container) as never
    });
    const renderer = StandInRenderer.made[StandInRenderer.made.length - 1];
    expect(envs.map((env) => env.reducedMotion)).toEqual([true]);
    expect(policies(renderer)).toEqual([true]);
    host.setReducedMotion(false);
    expect(reduced.mock.calls).toEqual([[false]]);
    expect(worker.sent.map((msg) => msg.type)).toEqual(['start', 'theme']);
    const fromWorker = (msg: WorkerToHost) => worker.onmessage({data: msg});
    fromWorker({type: 'loaded'});
    fromWorker({type: 'listen', types: []});
    fromWorker({type: 'log', level: 'log', text: 'not the DOM'});
    await pause(0);
    expect(worker.sent.filter((msg) => msg.type === 'hostCost')).toEqual([{type: 'hostCost', ms: expect.any(Number)}]);
    host.destroy();
  });
});

describe('the engine worker\'s validators (Web A 4.3)', () => {
  it('take the reduced motion from the config and from the page', async() => {
    const {envs, reduced} = spyOnValidators();
    const toPage: {type: string, [key: string]: unknown}[] = [];
    vi.spyOn(self, 'postMessage').mockImplementation((msg: unknown) => void toPage.push(msg as typeof toPage[number]));
    await vi.importActual('widget-sandbox/host/engine-worker');
    const toEngine = (data: unknown) => (self.onmessage as (e: {data: unknown}) => void)({data});
    toEngine({type: 'start', id: 7, html: '', config: {...BASE_CONFIG, reducedMotion: true}});
    toEngine({type: 'input', id: 7, msg: {type: 'reducedMotion', reduced: false}});
    expect(envs.map((env) => env.reducedMotion)).toEqual([true]);
    expect(reduced.mock.calls).toEqual([[false]]);
    // no engine was booted here: the widget is told so
    await until(() => toPage.some((msg) => msg.type === 'host'));
    expect(toPage).toContainEqual(expect.objectContaining({type: 'host', id: 7, msg: expect.objectContaining({type: 'dead'})}));
    vi.restoreAllMocks();
  });
});
