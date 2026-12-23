import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {runInNewContext} from 'node:vm';
import {afterEach, describe, expect, test, vi} from 'vitest';
import {MAX_FORMULA_EXPANDED_TOKENS, MAX_FORMULA_NODES, hydrateInlineMath, renderLatexInto} from '@components/instantViewMath';
import {encodeInlineMath} from '@helpers/math/mathMarker';
import {setAppWindow} from '@helpers/appWindow';
import {getMiddleware} from '@helpers/middleware';
import {freshFrame, temml, thousandNodes, useMathMLStyle} from '@/tests/helpers/temml';

vi.mock('@helpers/math/loadTemml', async() => ({default: (await import('@/tests/helpers/temml')).loadRealTemml}));
const require = createRequire(import.meta.url);

const bodyBomb = '\\def\\x{' + 'a'.repeat(200) + '}' + '\\x'.repeat(999);
const argumentBomb = '\\def\\x#1{' + '#1'.repeat(300) + '}' + ('\\x{' + 'a'.repeat(300) + '}').repeat(30);
const nodeBomb = '\\def\\x{' + 'a'.repeat(100) + '}' + '\\x'.repeat(999);
const cancelled = (times: number, body: string) =>
  Array.from({length: times}).reduce<string>((source) => `\\cancelto{x}{${source}}`, body);
const cancelBomb = cancelled(12, 'x');
const matrixBomb = '\\def\\a{' + 'x&'.repeat(500) + '}\\def\\b{' + '\\\\'.repeat(500) + '}' +
  '\\begin{matrix}\\a\\a\\a x\\b\\b\\b\\end{matrix}';
const columnBomb = '\\begin{alignedat}{' + '9'.repeat(310) + '}x\\end{alignedat}';
const middleBomb = '\\def\\a{' + 'x\\middle|'.repeat(100) + '}\\left(' + '\\a'.repeat(600) + '+\\right)';
const copied3375Times = (token: string) => '\\def\\a#1{' + '#1'.repeat(15) + '}\\a{\\a{\\a{' + token + '}}}';
const verbBomb = copied3375Times('\\verb|' + 'لا'.repeat(10_000) + '|');
const nameBomb = copied3375Times('\\ref{\\' + 'a'.repeat(10_000) + '}');
const marksBomb = '\\def\\a#1{' + '#1'.repeat(15) + '}\\a{a' + '́'.repeat(9_000) + '}';
const cancelledVerbBomb = cancelled(5, '\\verb|' + 'x'.repeat(1_000) + '|');
const referenceBomb = cancelled(2, '\\ref x'.repeat(999));
const longVerb = '\\verb|' + 'x'.repeat(30_000) + '|';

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
  // Freeze the clock for node-budget tests because jsdom builds nodes more slowly than a browser.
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
    expect(typeset()).toBe(2);
    expect(elements[5].textContent).toBe(thousandNodes);

    await done;
    expect(typeset()).toBe(6);
  });

  test('a formula that fails spends the frame\'s allowance by the time it took', async() => {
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
    const elements = Array.from({length: 4}, mount);
    const typeset = () => elements.filter((element) => element.querySelector('math')).length;

    const done = Promise.all(elements.map((element) => renderLatexInto(element, longVerb, true)));
    await Promise.resolve();
    expect(typeset()).toBe(2);
    expect(elements[3].textContent).toBe(longVerb);

    await done;
    expect(typeset()).toBe(4);
  });

  const pageFiller = longVerb;
  const mountMessage = (formulas: number, source = pageFiller) => {
    const generation = getMiddleware();
    const middleware = generation.get();
    const elements = Array.from({length: formulas}, mount);
    const late: boolean[] = [];
    const ready = Promise.all(elements.map((element) => renderLatexInto(element, source, true, middleware, false, (isLate) => late.push(isLate))));
    return {generation, elements, ready, late};
  };
  const isTypeset = (element: HTMLElement) => !!element.querySelector('math');
  const waitForTypeset = (elements: HTMLElement[], count: number) =>
    vi.waitFor(() => expect(elements.filter(isTypeset).length).toBe(count), {timeout: 10_000});

  test('formulas past the page\'s budget keep their source until nodes are given back', async() => {
    stubClock(0);
    const sample = mount();
    await renderLatexInto(sample, pageFiller, true);
    const perFormula = sample.getElementsByTagName('*').length + (sample.textContent.length >> 4);
    sample.remove();
    const fitting = Math.ceil(50_000 / perFormula);
    const attack = mountMessage(fitting + 2);
    const other = mountMessage(1, 'x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}');
    try {
      await waitForTypeset(attack.elements, fitting);
      await freshFrame();
      await freshFrame();
      expect(attack.elements.filter(isTypeset).length).toBe(fitting);
      expect(await Promise.race([other.ready.then(() => 'settled'), freshFrame().then(() => 'waiting')])).toBe('settled');
      expect(isTypeset(other.elements[0])).toBe(false);
      expect(attack.elements[attack.elements.length - 1].textContent).toBe(pageFiller);

      const composer = mount();
      await renderLatexInto(composer, 'x^2', false, undefined, true);
      expect(isTypeset(composer)).toBe(true);

      attack.generation.destroy();
      await waitForTypeset(other.elements, 1);
      expect(other.late).toEqual([true]);
    } finally {
      attack.generation.destroy();
      other.generation.destroy();
    }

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
    const many = getMiddleware();
    const element = mount();
    // The queue must exceed V8's function argument limit to catch passing it to a call with spread.
    await Promise.all(Array.from({length: 150_000}, () => renderLatexInto(element, 'x', false, many.get())));
    try {
      expect(() => filler.generation.destroy()).not.toThrow();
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
    const hidden = vi.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 0);
    const pip = {
      requestAnimationFrame: (callback: FrameRequestCallback) => window.setTimeout(() => callback(performance.now()), 16),
      cancelAnimationFrame: (id: number) => window.clearTimeout(id)
    } as unknown as Window;
    const elements = Array.from({length: 6}, mount);
    try {
      const done = Promise.all(elements.map((element) => renderLatexInto(element, thousandNodes, true, undefined, true)));
      await Promise.resolve();
      expect(elements.filter((element) => element.querySelector('math')).length).toBe(2);
      setAppWindow(pip);
      await vi.waitFor(() => expect(elements.every((element) => element.querySelector('math'))).toBe(true), {timeout: 5_000});
      await done;
    } finally {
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
