import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {runInNewContext} from 'node:vm';
import {afterEach, describe, expect, test, vi} from 'vitest';
import {MAX_FORMULA_EXPANDED_TOKENS, MAX_FORMULA_NODES, hydrateInlineMath, renderLatexInto} from '@components/instantViewMath';
import {encodeInlineMath} from '@helpers/math/mathMarker';
import {setAppWindow} from '@helpers/appWindow';
import {getMiddleware} from '@helpers/middleware';
import {freshFrame, temml, thousandNodes, useMathMLStyle} from '@/tests/helpers/temml';

// the library-level budget is exercised on real Temml (helpers/temml)
vi.mock('@helpers/math/loadTemml', async() => ({default: (await import('@/tests/helpers/temml')).loadRealTemml}));
const require = createRequire(import.meta.url);

// the report's payload: a 200-character macro body used 999 times — one short of `maxExpand`
const bodyBomb = '\\def\\x{' + 'a'.repeat(200) + '}' + '\\x'.repeat(999);
// 90k tokens from ONE expansion of a `#1#1…` macro (under the budget by itself), repeated 30 times
const argumentBomb = '\\def\\x#1{' + '#1'.repeat(300) + '}' + ('\\x{' + 'a'.repeat(300) + '}').repeat(30);
// stays under the token budget (99 902) and is stopped by the node budget instead
const nodeBomb = '\\def\\x{' + 'a'.repeat(100) + '}' + '\\x'.repeat(999);
const cancelled = (times: number, body: string) =>
  Array.from({length: times}).reduce<string>((source) => `\\cancelto{x}{${source}}`, body);
// no macro at all: `\cancelto` builds its body twice, so nesting is exponential in the builder
const cancelBomb = cancelled(12, 'x');
// 1500 cells and 1500 rows from 6 expansions
const matrixBomb = '\\def\\a{' + 'x&'.repeat(500) + '}\\def\\b{' + '\\\\'.repeat(500) + '}' +
  '\\begin{matrix}\\a\\a\\a x\\b\\b\\b\\end{matrix}';
// `Number("999…")` is Infinity, which the column loop ran towards until the heap was gone
const columnBomb = '\\begin{alignedat}{' + '9'.repeat(310) + '}x\\end{alignedat}';
// 60k `\middle`s: the `\left` handler used to copy its body once per delimiter
const middleBomb = '\\def\\a{' + 'x\\middle|'.repeat(100) + '}\\left(' + '\\a'.repeat(600) + '+\\right)';
// `#1` fifteen times over, three deep: the argument written out 3 375 times for a few thousand tokens
const copied3375Times = (token: string) => '\\def\\a#1{' + '#1'.repeat(15) + '}\\a{\\a{\\a{' + token + '}}}';
// a `\verb|…|`, a control word and a letter with its combining marks are one token each, of any
// length: 67 million characters of text from 20 KB, and a `\ref` name as long
const verbBomb = copied3375Times('\\verb|' + 'لا'.repeat(10_000) + '|');
const nameBomb = copied3375Times('\\ref{\\' + 'a'.repeat(10_000) + '}');
const marksBomb = '\\def\\a#1{' + '#1'.repeat(15) + '}\\a{a' + '́'.repeat(9_000) + '}';
// no macro: `\cancelto` builds its body three times, so five of them copy a `\verb` 243 times
const cancelledVerbBomb = cancelled(5, '\\verb|' + 'x'.repeat(1_000) + '|');
// `\ref` builds an `<a>`, not a MathML node: two `\cancelto`s make 9k of them from 6 KB
const referenceBomb = cancelled(2, '\\ref x'.repeat(999));
// one long `\verb`: a node or two and 30k characters, half the node budget in text, within it while it is not copied
const longVerb = '\\verb|' + 'x'.repeat(30_000) + '|';

// the app's budgets (see renderLatexInto); the library defaults are ten times looser
const budgets = {
  displayMode: true,
  throwOnError: true,
  maxExpandTokens: MAX_FORMULA_EXPANDED_TOKENS,
  maxNodes: MAX_FORMULA_NODES
};
function renderToString(source: string) {
  return temml.renderToString(source, budgets);
}

describe('formula budgets', () => {
  useMathMLStyle();
  afterEach(() => {
    document.body.textContent = '';
    vi.restoreAllMocks();
  });

  test('the shipped Temml charges expanded tokens against a budget', () => {
    const shipped = readFileSync(require.resolve('temml/dist/temml.min.js'), 'utf8');
    expect(shipped).toContain('maxExpandTokens');
    expect(shipped).toContain('countExpandedTokens');
    expect(shipped).toContain('maxNodes');
    expect(shipped).toContain('Too many columns in alignat');

    // the script the app runs is asked, not read: tokens by their length, links and text as nodes
    const shippedTemml: typeof temml = runInNewContext(shipped + '\ntemml');
    expect(shippedTemml.renderToString('a \\ref{eq} \\verb|f(x) = y|', budgets)).toContain('<math');
    expect(() => shippedTemml.renderToString(verbBomb, budgets)).toThrow(/Too many expanded tokens/);
    expect(() => shippedTemml.renderToString(referenceBomb, budgets)).toThrow(/Too many MathML nodes/);
    expect(() => shippedTemml.renderToString(cancelledVerbBomb, budgets)).toThrow(/Too many MathML nodes/);
  });

  test('a token is charged by the length of its text', () => {
    expect(renderToString(copied3375Times('\\verb|x|'))).toContain('<math');
    for(const source of [verbBomb, nameBomb, marksBomb]) {
      const started = performance.now();
      expect(() => renderToString(source)).toThrow(/Too many expanded tokens/);
      expect(performance.now() - started).toBeLessThan(1_000);
    }
  });

  test('links and text are charged against the node budget as they are built', () => {
    // one long `\verb` is one node and 30k characters, within the budget as long as it is not copied
    expect(renderToString(longVerb)).toContain('<math');
    expect(renderToString('a \\ref{eq} b')).toContain('<a href');
    for(const source of [cancelledVerbBomb, referenceBomb]) {
      const started = performance.now();
      expect(() => renderToString(source)).toThrow(/Too many MathML nodes/);
      expect(performance.now() - started).toBeLessThan(1_000);
    }
  });

  test('a formula that builds too many MathML nodes is cut off while building', () => {
    for(const source of [cancelBomb, matrixBomb]) {
      const started = performance.now();
      expect(() => renderToString(source)).toThrow(/Too many MathML nodes/);
      expect(performance.now() - started).toBeLessThan(10_000);
    }
  });

  test('an alignat column count is capped', () => {
    expect(() => renderToString(columnBomb)).toThrow(/Too many columns/);
  });

  test('delimiters from a macro are collected in linear time', () => {
    const started = performance.now();
    expect(() => renderToString(middleBomb)).toThrow(/Too many expanded tokens/);
    expect(performance.now() - started).toBeLessThan(10_000);
  });

  test('a long macro body used many times is cut off', () => {
    const started = performance.now();
    expect(() => renderToString(bodyBomb)).toThrow(/Too many expanded tokens/);
    expect(performance.now() - started).toBeLessThan(10_000);
  });

  test('a macro fed a long argument is cut off before the argument is pasted', () => {
    const started = performance.now();
    expect(() => renderToString(argumentBomb)).toThrow(/Too many expanded tokens/);
    expect(performance.now() - started).toBeLessThan(10_000);
  });

  test('the budget is per formula and leaves ordinary macro use alone', () => {
    const source = '\\newcommand{\\vv}[1]{\\mathbf{#1}}' +
      Array.from({length: 500}, (_, i) => `\\vv{x_${i}}`).join('+');
    expect(renderToString(source)).toContain('<math');
    expect(renderToString(source)).toContain('<math');
    expect(() => renderToString('\\def\\x{a}' + '\\x'.repeat(1001))).toThrow(/Too many expansions/);
  });

  test('a formula over the node budget is shown as its source', async() => {
    const element = document.createElement('span');
    document.body.append(element);
    await renderLatexInto(element, nodeBomb, true);
    expect(element.textContent).toBe(nodeBomb);
    expect(element.childElementCount).toBe(0);
  });

  test('a formula over the token budget is shown as its source', async() => {
    const element = document.createElement('span');
    await renderLatexInto(element, bodyBomb, true);
    expect(element.textContent).toBe(bodyBomb);
    expect(element.childElementCount).toBe(0);
  });

  const mount = () => {
    const element = document.createElement('span');
    document.body.append(element);
    return element;
  };
  // a formula is charged for the time it took as well as for its nodes: a clock that stands still
  // leaves the nodes to decide (jsdom builds them slower than a browser), one that moves `step` ms
  // whenever it is read makes every formula take that long
  const stubClock = (step: number) => {
    let now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now += step);
  };

  test('formulas beyond a frame\'s allowance wait for the next frame', async() => {
    stubClock(0);
    await freshFrame();
    const elements = Array.from({length: 6}, mount);
    const typeset = () => elements.filter((element) => element.querySelector('math')).length;

    const done = Promise.all(elements.map((element) => renderLatexInto(element, thousandNodes, true)));
    await Promise.resolve();
    // the first ones fill the frame's allowance of 2k nodes, the rest still show their source
    expect(typeset()).toBe(2);
    expect(elements[5].textContent).toBe(thousandNodes);

    await done;
    expect(typeset()).toBe(6);
  });

  test('a formula that fails spends the frame\'s allowance by the time it took', async() => {
    // expands to the token budget before it fails, and leaves no node behind
    const endless = '\\def\\a#1{#1#1#1#1\\a{#1x}}\\a x';
    expect(() => renderToString(endless)).toThrow(/Too many expanded tokens/);

    stubClock(30);
    await freshFrame();
    const failing = mount();
    const element = mount();
    const done = Promise.all([renderLatexInto(failing, endless, true), renderLatexInto(element, 'x', true)]);
    await Promise.resolve();
    expect(failing.textContent).toBe(endless);
    expect(failing.childElementCount).toBe(0);
    expect(element.querySelector('math')).toBeNull();

    await done;
    expect(element.querySelector('math')).toBeTruthy();
  });

  test('text is charged to a frame\'s allowance like nodes', async() => {
    stubClock(0);
    await freshFrame();
    // a node or two each, and 30k characters to lay out: a node for every 16
    const elements = Array.from({length: 4}, mount);
    const typeset = () => elements.filter((element) => element.querySelector('math')).length;

    const done = Promise.all(elements.map((element) => renderLatexInto(element, longVerb, true)));
    await Promise.resolve();
    expect(typeset()).toBe(2);
    expect(elements[3].textContent).toBe(longVerb);

    await done;
    expect(typeset()).toBe(4);
  });

  // half the node budget in text, which jsdom builds quicker than as many elements
  const pageFiller = longVerb;
  // formulas of one message, and the middleware its bubble would destroy with it
  const mountMessage = (formulas: number, source = pageFiller) => {
    const generation = getMiddleware();
    const middleware = generation.get();
    const elements = Array.from({length: formulas}, mount);
    // the times the source gave way to the formula after its promise settled
    const late: boolean[] = [];
    const ready = Promise.all(elements.map((element) => renderLatexInto(element, source, true, middleware, false, (isLate) => late.push(isLate))));
    return {generation, elements, ready, late};
  };
  const isTypeset = (element: HTMLElement) => !!element.querySelector('math');
  // the formulas on the page take their turns frame by frame: wait until `count` are typeset
  const waitForTypeset = (elements: HTMLElement[], count: number) =>
    vi.waitFor(() => expect(elements.filter(isTypeset).length).toBe(count), {timeout: 10_000});

  test('formulas past the page\'s budget keep their source until nodes are given back', async() => {
    stubClock(0);
    // a formula holds its elements and a node for every 16 characters of its text
    const sample = mount();
    await renderLatexInto(sample, pageFiller, true);
    const perFormula = sample.getElementsByTagName('*').length + (sample.textContent.length >> 4);
    sample.remove();
    // the formulas on a page hold 50k nodes together
    const fitting = Math.ceil(50_000 / perFormula);
    const attack = mountMessage(fitting + 2);
    const other = mountMessage(1, 'x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}');
    try {
      await waitForTypeset(attack.elements, fitting);
      await freshFrame();
      await freshFrame();
      // whichever message the formula is in, once the page holds the budget; what waits for it (its text's layout)
      // waits for what is drawn: its source
      expect(attack.elements.filter(isTypeset).length).toBe(fitting);
      expect(await Promise.race([other.ready.then(() => 'settled'), freshFrame().then(() => 'waiting')])).toBe('settled');
      expect(isTypeset(other.elements[0])).toBe(false);
      expect(attack.elements[attack.elements.length - 1].textContent).toBe(pageFiller);

      // the composer's own formula is typeset whatever the page holds
      const composer = mount();
      await renderLatexInto(composer, 'x^2', false, undefined, true);
      expect(isTypeset(composer)).toBe(true);

      // the message that holds the page goes, and the one waiting is typeset, late
      attack.generation.destroy();
      await waitForTypeset(other.elements, 1);
      expect(other.late).toEqual([true]);
    } finally {
      attack.generation.destroy();
      other.generation.destroy();
    }

    // a text's inline formulas: what waits for them waits for what is drawn, and hears of the late one
    const filler = mountMessage(fitting);
    const text = getMiddleware();
    try {
      await waitForTypeset(filler.elements, fitting);
      const fragment = document.createElement('p');
      fragment.textContent = 'roots ' + encodeInlineMath('x^2') + ' and ' + encodeInlineMath('y^2');
      document.body.append(fragment);
      let lateOnes = 0;
      const ready = hydrateInlineMath(fragment, text.get(), true, () => ++lateOnes);
      expect(await Promise.race([ready.then(() => 'settled'), freshFrame().then(() => 'waiting')])).toBe('settled');
      filler.generation.destroy();
      await waitForTypeset([...fragment.querySelectorAll<HTMLElement>('[data-inline-math]')], 2);
      expect(lateOnes).toBe(2);
    } finally {
      filler.generation.destroy();
      text.destroy();
    }

    // and the page has all its nodes back
    const next = mountMessage(fitting - 1);
    try {
      await next.ready;
      expect(next.elements.every(isTypeset)).toBe(true);
    } finally {
      next.generation.destroy();
    }
  });

  test('however many formulas wait for the page, they are given its nodes back', async() => {
    stubClock(0);
    const sample = mount();
    await renderLatexInto(sample, pageFiller, true);
    const fitting = Math.ceil(50_000 / (sample.getElementsByTagName('*').length + (sample.textContent.length >> 4)));
    sample.remove();
    const filler = mountMessage(fitting);
    await waitForTypeset(filler.elements, fitting);
    // more waiting than a call takes arguments
    const many = getMiddleware();
    const element = mount();
    await Promise.all(Array.from({length: 150_000}, () => renderLatexInto(element, 'x', false, many.get())));
    try {
      expect(() => filler.generation.destroy()).not.toThrow();
      // and they take their turns, gone meanwhile, in a frame: in one go, not one by one off the front of the queue
      many.destroy();
      const startedAt = Date.now();
      await freshFrame();
      await freshFrame();
      expect(Date.now() - startedAt).toBeLessThan(2_000);
    } finally {
      many.destroy();
      filler.generation.destroy();
    }
  }, 60_000);

  test('the frames formulas wait for are the window\'s the app is in', async() => {
    stubClock(0);
    await freshFrame();
    // the tab's own window, hidden behind a Picture-in-Picture one: it draws no frame
    const hidden = vi.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 0);
    const pip = {
      requestAnimationFrame: (callback: FrameRequestCallback) => window.setTimeout(() => callback(performance.now()), 16),
      cancelAnimationFrame: (id: number) => window.clearTimeout(id)
    } as unknown as Window;
    const elements = Array.from({length: 6}, mount);
    try {
      // a paste in the composer: two fill a frame, the rest wait, and the app moves into Picture-in-Picture
      const done = Promise.all(elements.map((element) => renderLatexInto(element, thousandNodes, true, undefined, true)));
      await Promise.resolve();
      expect(elements.filter((element) => element.querySelector('math')).length).toBe(2);
      setAppWindow(pip);
      await vi.waitFor(() => expect(elements.every((element) => element.querySelector('math'))).toBe(true), {timeout: 5_000});
      await done;
    } finally {
      // back in the tab, whose frames come again
      hidden.mockRestore();
      setAppWindow(window);
    }
  });

  test('a formula deferred to a later frame leaves a destroyed generation alone', async() => {
    await freshFrame();
    renderLatexInto(mount(), thousandNodes, true);
    renderLatexInto(mount(), thousandNodes, true);
    const middleware = getMiddleware();
    const element = mount();
    const ready = renderLatexInto(element, thousandNodes, true, middleware.get());
    await Promise.resolve();
    expect(element.querySelector('math')).toBeNull();

    middleware.destroy();
    await ready;
    expect(element.textContent).toBe(thousandNodes);
    expect(element.childElementCount).toBe(0);
  });

  test('the composer\'s formula is typeset at once whatever the frame has left', async() => {
    await freshFrame();
    renderLatexInto(mount(), thousandNodes, true);
    renderLatexInto(mount(), thousandNodes, true);
    const element = mount();
    renderLatexInto(element, 'x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}', true, undefined, true);
    await Promise.resolve();
    expect(element.querySelector('math')).toBeTruthy();
  });

  test('a formula within both budgets is typeset', async() => {
    const element = document.createElement('span');
    document.body.append(element);
    await renderLatexInto(element, 'x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}', true);
    expect(element.querySelector('math')).toBeTruthy();
    expect(element.textContent).not.toContain('\\frac');
  });
});
