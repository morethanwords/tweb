import {execFileSync} from 'node:child_process';
import path from 'node:path';
import {afterEach, beforeAll, describe, expect, it, vi} from 'vitest';
import {createGlue} from 'widget-sandbox/host/glue';
import {parseHtmlTree} from 'widget-sandbox/host/html-tree';
import {parseHtmlTreeParse5} from 'widget-sandbox/host/html-tree-parse5';
import {copyMaximum, instantiate, restoreVM} from 'widget-sandbox/host/inline-snapshot';
import {instantiateSuspendable} from 'widget-sandbox/host/suspend';
import {Validator} from 'widget-sandbox/host/validator';
import {LIMIT_DEFAULTS} from 'widget-sandbox/shared/protocol';
import pause from '@helpers/schedulers/pause';
import {skeletonValidator} from '@/tests/helpers/widgetSandboxDepth';
import {createPreparedEngines} from '@/tests/helpers/widgetSandboxEngines';
import {limitMessages, renderWidget, type Posted} from '@/tests/helpers/widgetSandboxRenderer';

// Deep documents (widget-sandbox v0.6.5): every walk over a widget's tree is a loop, so a widget nested ~1000 deep meets
// the validator's nesting-depth limit (strict: 64, v0.6.5's 1024 lowered by UPSTREAM.md item 16), never an engine's
// stack, and `compat`, which has no depth cap, runs it whole to the renderer.
// Upstream's deep-dom.test.ts, the depth cases of strict-limits.test.ts and the deep case of renderer-paint.test.ts, run
// here through tweb's own routes: the real sandbox bundle in the glue as the page (`inline`) and the engine worker
// (`worker`, JSPI and asyncify) run it, with the host's HTML parsers (html-tree.ts in a window, html-tree-parse5.ts in
// the worker) whose trees the shim builds, and QuickJS held to 128 KiB of stack, where a recursion per level ran out
// near 350 levels.

const ROOT = path.resolve(__dirname, '../..');
const STACK = 128 * 1024;
/** Nested elements well above what 128 KiB held by recursion (and past strict's nesting-depth cap: run in `compat`). */
const DEPTH = 1000;
/** Strict's nesting-depth cap (UPSTREAM.md item 16). */
const CAP = 64;
const LIMIT = /^Nesting depth limit exceeded: \d+ levels \(max 64\)$/;

/** Logs the levels from the element `#deepest` up to <html>. */
const DEPTH_LOG = `<script>(function(){var n=document.querySelector('#deepest'),d=0;for(;n&&n.nodeType===1;n=n.parentNode)d++;console.log('depth '+d);})()</script>`;

const built = (depth: number) => `<div id="r"></div><script>
  var p = document.getElementById('r');
  for (var i = 0; i < ${depth}; i++) { var d = document.createElement('div'); p.appendChild(d); p = d; }
  p.id = 'deepest';
  p.appendChild(document.createTextNode('deep'));
</script>${DEPTH_LOG}`;

type Route = 'inline' | 'jspi' | 'asyncify';
/** Who parses the widget's HTML: the page's DOMParser, parse5 in the engine worker, or the shim's own parse5. */
type Parser = 'page' | 'parse5' | 'shim';
const PARSERS: Record<Parser, ((arg: string) => string) | undefined> = {page: parseHtmlTree, parse5: parseHtmlTreeParse5, shim: undefined};
/** Each engine route with the parser it has in the client. */
const ROUTES: [Route, Parser][] = [['inline', 'page'], ['jspi', 'parse5'], ['asyncify', 'parse5']];

let bundle: string;
const engine = createPreparedEngines(() => bundle);

/**
 * The widget on `route` until `logs` of its console lines came or it stopped (5 s at most): its lines, why it stopped,
 * the ops the validator let through, and the errors it logged.
 */
async function run(html: string, route: Route, parser: Parser, logs = 1, policy: 'strict' | 'compat' = 'strict') {
  const {module, snapshot} = await engine(route === 'asyncify' ? 'asyncify' : 'plain');
  // the CPU limit raised: the shim's parse5 is quadratic in the depth, and markup past the host tree's depth (the cap and
  // 16) is parsed there, ~1 s at 1000 levels on a busy machine; what is tested here is the stack, not the time
  const config = {...LIMIT_DEFAULTS, cpuLimitMs: 5000, visible: true, viewport: {innerWidth: 300, innerHeight: 300, dpr: 1}, theme: 'light' as const};
  const lines: string[] = [], errors: string[] = [], rendered: any[] = [];
  let dead = '';
  const validator = new Validator(() => {}, {colorScheme: 'light', scope: 'shadow'});
  validator.setPolicy(policy);
  // what the engine worker does with the glue's messages (engine-worker.ts start)
  const post = (msg: any) => {
    if(msg.type === 'ops') {
      const ops = validator.processOps(msg.ops);
      if(validator.stopped) return glue.kill(validator.stopped);
      rendered.push(...ops);
    } else if(msg.type === 'loaded') validator.markLoaded();
    else if(msg.type === 'log') (msg.level === 'error' ? errors : lines).push(String(msg.text));
    else if(msg.type === 'dead') dead = String(msg.reason);
  };
  const glue = createGlue({
    post,
    query: () => ({json: '{}'}),
    ask: () => Promise.resolve({json: '{}', hostMs: 0}),
    parseHTML: PARSERS[parser]
  });
  const {memory, QuickJS, suspender} = route === 'inline' ?
    {...await instantiate(module, snapshot.pages, copyMaximum(snapshot, config.memoryLimitBytes)), suspender: undefined} :
    await instantiateSuspendable(module, route, snapshot.pages, copyMaximum(snapshot, config.memoryLimitBytes));
  const vm = restoreVM(QuickJS, memory, snapshot, config.memoryLimitBytes, suspender);
  vm.rt.setMaxStackSize(STACK);
  for(const msg of vm.pending) post(msg);
  glue.adopt(vm, {type: 'start', html, config});
  for(let i = 0; i < 250 && !dead && lines.length < logs; i++) await pause(20);
  glue.destroy();
  return {lines, dead, errors, rendered};
}

beforeAll(() => {
  // built by the plugin the workers' build uses, in a Node of its own: esbuild refuses jsdom's TextEncoder
  const script = `import('./scripts/widget-sandbox-plugin.mjs').then(async({widgetSandboxBundlesPlugin}) => {
    const out = await widgetSandboxBundlesPlugin(process.cwd()).load.call({addWatchFile() {}}, '\\0virtual:sandbox-bundle');
    process.stdout.write(out);
  })`;
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', script], {cwd: ROOT, maxBuffer: 64 << 20, encoding: 'utf8'});
  bundle = JSON.parse(out.slice('export default '.length, -1));
}, 120_000);

describe('deep documents: no recursion per level, on every engine route', () => {
  for(const [route, parser] of ROUTES) {
    it(`${DEPTH} nested elements built by script boot, every one reaches the renderer (${route}, compat)`, async() => {
      const r = await run(built(DEPTH), route, parser, 1, 'compat');
      expect(r.errors).toEqual([]);
      expect(r.dead).toBe('');
      // div#r, the nested divs, <body> and <html>
      expect(r.lines).toEqual([`depth ${DEPTH + 3}`]);
      expect(r.rendered.filter((o) => o.op === 'el' && o.tag === 'div')).toHaveLength(DEPTH + 1);
    }, 60_000);

    it(`${DEPTH} nested elements through innerHTML boot (${route}, compat); at the cap, in the markup and through innerHTML, parsed by the host (${parser}, strict)`, async() => {
      const markup = (n: number) => `<body>${'<div>'.repeat(n - 1)}<div id="deepest">deep</div>${'</div>'.repeat(n - 1)}${DEPTH_LOG}</body>`;
      const inner = (n: number) => `<div id="r"></div><script>
        document.getElementById('r').innerHTML = '${'<b>'.repeat(n - 1)}<b id="deepest">x</b>${'</b>'.repeat(n - 1)}';
      </script>${DEPTH_LOG}`;
      // past the host tree's depth the shim parses it (as the markup below, 'the shim's own parser'); <html>, <body>, the
      // elements and the text: CAP levels in strict
      for(const [html, depth, policy] of [
        [inner(DEPTH), DEPTH + 3, 'compat'],
        [markup(CAP - 3), CAP - 1, 'strict'],
        [inner(CAP - 4), CAP - 1, 'strict']
      ] as const) {
        const r = await run(html, route, parser, 1, policy);
        expect(r.errors).toEqual([]);
        expect(r.dead).toBe('');
        expect(r.lines).toEqual([`depth ${depth}`]);
      }
    }, 60_000);

    it(`a deep subtree moved to another parent and then removed leaves the mirror and the validator consistent (${route})`, async() => {
      const html = `<div id="r"></div><div id="s"></div><script>
        var r = document.getElementById('r'), p = r;
        for (var i = 0; i < ${DEPTH - 2}; i++) { var d = document.createElement('div'); p.appendChild(d); p = d; }
        setTimeout(function () {
          document.getElementById('s').appendChild(r.firstChild);
          setTimeout(function () {
            document.getElementById('s').textContent = 'gone';
            console.log(document.getElementsByTagName('*').length + ' ' + document.getElementById('s').textContent);
          }, 1);
        }, 1);
      </script>`;
      const r = await run(html, route, parser, 1, 'compat');
      expect(r.errors).toEqual([]);
      expect(r.dead).toBe('');
      expect(r.lines).toEqual(['6 gone']);
      const top = r.rendered.find((o) => o.op === 'el' && o.tag === 'div' && !o.attrs?.length).id;
      expect(r.rendered.some((o) => o.op === 'rm' && o.id === top)).toBe(true);
    }, 60_000);

    it(`1100 nested elements stop at the nesting-depth limit, not in the glue (${route})`, async() => {
      const r = await run(built(1100), route, parser);
      expect(r.dead).toMatch(LIMIT);
      expect(r.errors.filter((text) => /stack/i.test(text))).toEqual([]);
    }, 60_000);

    it(`nested elements in markup past the cap stop at the limit: parsed by the host a little past it, by the shim past the host tree's depth (${route}, ${parser})`, async() => {
      for(const html of [
        `<body>${'<div>'.repeat(CAP + 6)}deep${'</div>'.repeat(CAP + 6)}</body>`,
        `<body>${'<div>'.repeat(1100)}deep${'</div>'.repeat(1100)}</body>`,
        `<div id="r"></div><script>document.getElementById('r').innerHTML = '${'<i>'.repeat(1100)}x';</script>`
      ]) {
        const r = await run(html, route, parser);
        expect(r.dead).toMatch(LIMIT);
        expect(r.errors.filter((text) => /stack/i.test(text))).toEqual([]);
      }
    }, 60_000);
  }

  it('the shim\'s own parser builds a deep markup document with a loop too', async() => {
    const markup = `<body>${'<div>'.repeat(DEPTH - 1)}<div id="deepest">deep</div>${'</div>'.repeat(DEPTH - 1)}${DEPTH_LOG}</body>`;
    const r = await run(markup, 'inline', 'shim', 1, 'compat');
    expect(r.errors).toEqual([]);
    expect(r.lines).toEqual([`depth ${DEPTH + 2}`]);
  }, 60_000);
});

describe('the host\'s HTML trees of a deep document', () => {
  const nested = (n: number) => '<div>'.repeat(n) + 'x' + '</div>'.repeat(n);
  for(const [name, parse] of [['page', parseHtmlTree], ['parse5', parseHtmlTreeParse5]] as const) {
    it(`are built by a loop, and left to the shim past the cap (${name})`, () => {
      const depthOf = (tree: any[]) => {
        let d = 0;
        for(let node = tree[0]; Array.isArray(node); node = node[3][0]) d++;
        return d;
      };
      // the host tree's depth: the cap and 16 levels over it
      const TREE = CAP + 16;
      const doc = JSON.parse(parse(JSON.stringify({html: nested(TREE)})));
      expect(depthOf(doc[4])).toBe(TREE);
      expect(depthOf(JSON.parse(parse(JSON.stringify({html: nested(TREE), context: 'div'}))))).toBe(TREE);
      expect(parse(JSON.stringify({html: nested(TREE + 1)}))).toBe('');
      expect(parse(JSON.stringify({html: nested(TREE + 1), context: 'div'}))).toBe('');
      expect(parse(JSON.stringify({html: nested(1100)}))).toBe('');
      // a <template>'s content counts as its children
      expect(parse(JSON.stringify({html: '<template>' + nested(TREE + 1) + '</template>'}))).toBe('');
    });
  }
});

describe('the validator\'s nesting-depth cap', () => {
  const validator = skeletonValidator;
  // a chain of n divs: the first under <body> (depth 2), so the deepest is n + 2 deep
  const chain = (n: number, from: number): object[] => Array.from({length: n}, (_, i) => [
    {op: 'el', id: from + i, tag: 'div'},
    {op: 'ins', parent: i === 0 ? 3 : from + i - 1, id: from + i, before: null as null}
  ]).flat();

  it('64 levels pass; one more stops the widget once the batch is applied (compat: no cap)', () => {
    const v = validator();
    expect(v.processOps(chain(62, 100))).toHaveLength(124);
    expect(v.stopped).toBe(null);
    expect(v.processOps([{op: 'el', id: 5000, tag: 'div'}, {op: 'ins', parent: 161, id: 5000, before: null}])).toEqual([]);
    expect(v.stopped).toBe('Nesting depth limit exceeded: 65 levels (max 64)');
    const c = validator('compat');
    c.processOps(chain(1500, 100));
    expect(c.stopped).toBe(null);
  });

  it('counts the document as the batch ends: past the cap but trimmed in the same batch passes', () => {
    const v = validator();
    v.processOps([...chain(63, 100), {op: 'rm', id: 162}]);
    expect(v.stopped).toBe(null);
  });

  it('does not count a detached subtree', () => {
    const v = validator();
    v.processOps([...chain(1100, 100), {op: 'rm', id: 100}]);
    expect(v.stopped).toBe(null);
  });

  it('counts a text or a comment as a level of its own, below its element', () => {
    for(const [op, extra] of [['text', {data: 't'}], ['comment', {data: 'c'}]] as const) {
      const v = validator();
      // the deepest element is 64 deep: a node under it is 65
      v.processOps(chain(62, 100));
      expect(v.stopped).toBe(null);
      v.processOps([{op, id: 5000, ...extra}, {op: 'ins', parent: 161, id: 5000, before: null}]);
      expect(v.stopped, op).toBe('Nesting depth limit exceeded: 65 levels (max 64)');
    }
  });
});

describe('the renderer core on a deep document', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    document.body.textContent = '';
  });

  // Chromium crashes between 1,650 and 1,700 levels of its own, so the depth here is 1500, as upstream's
  const N = 1500;
  const nested = (heavy: (i: number) => boolean) => {
    const ops: object[] = [
      // the root the counts start from (renderWidget adopts only the body)
      {op: 'el', id: 6, tag: 'html', attrs: [], adopt: 'html'},
      {op: 'el', id: 4, tag: 'style', attrs: []}, {op: 'ins', parent: 2, id: 4, before: null},
      {op: 'text', id: 5, data: '.f{filter:brightness(1.01)}'}, {op: 'ins', parent: 4, id: 5, before: null}
    ];
    for(let i = 0, parent = 2; i < N; parent = 10 + i++) {
      ops.push({op: 'el', id: 10 + i, tag: 'div', attrs: [...(heavy(i) ? [['class', 'f']] : []), ...(i === N - 1 ? [['style', 'filter:brightness(1.02)']] : []), ['data-k', `n${i}`]]}, {op: 'ins', parent, id: 10 + i, before: null});
    }
    return ops;
  };
  const frames = async() => {
    for(let i = 0; i < 3; i++) await new Promise((resolve) => requestAnimationFrame(resolve));
  };

  it('counts, stops and draws the stopped frame of 1500 nested filters without recursion', async() => {
    const {ops, posted, root} = renderWidget();
    ops(...nested(() => true));
    await frames();
    const reported = limitMessages(posted);
    expect(reported).toHaveLength(1);
    expect(reported[0].code).toBe('paint-limit');
    expect(reported[0].count).toBeGreaterThan(16);
    // the stopped frame's walk reached the deepest: its own filter is taken off (the sheet that takes the class's off
    // is a cascade layer, which jsdom does not resolve)
    expect((root.querySelector(`[data-k="n${N - 1}"]`) as HTMLElement).style.getPropertyValue('filter')).toBe('');
  });

  it('hides, shows and removes 1500 nested levels whole', async() => {
    const {ops, posted, root} = renderWidget();
    ops(...nested((i) => i === N - 1));
    await frames();
    for(const value of ['display:none', '']) {
      ops({op: 'attr', id: 10, name: 'style', value});
      await frames();
    }
    expect((root.querySelector(`[data-k="n${N - 1}"]`) as HTMLElement).style.getPropertyValue('filter')).toBe('brightness(1.02)');
    ops({op: 'rm', id: 10});
    await frames();
    expect(limitMessages(posted)).toEqual([]);
    expect(root.querySelectorAll('div[data-k]')).toHaveLength(0);
  });
});
