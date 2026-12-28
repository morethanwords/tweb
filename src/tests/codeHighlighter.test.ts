// @vitest-environment ./src/tests/domEnv.ts
import {
  CodeHighlighterMessage,
  CodeHighlighterRequest,
  getCodeLanguageHint
} from '@/codeHighlighterShared';

/**
 * A worker that answers, one request after another, a detection with `language` and a highlight with its code wrapped;
 * it starts in `start` ms and its first highlight loads Prism for `prismLoad` ms first, and says so of both. The
 * first one fails to load when `firstFails`, or fails to load Prism when `firstWithoutPrism`
 */
function fakeWorker(options: {
  language?: (request: CodeHighlighterRequest) => string,
  answers?: (request: CodeHighlighterRequest) => boolean,
  delay?: (request: CodeHighlighterRequest) => number,
  prismLoad?: number,
  start?: number,
  firstFails?: boolean,
  firstWithoutPrism?: boolean
} = {}) {
  const workers: Array<{requests: CodeHighlighterRequest[], terminated: boolean}> = [];
  class FakeWorker extends EventTarget {
    private state = {requests: [] as CodeHighlighterRequest[], terminated: false};
    private busyUntil = 0;
    private prismLoaded = false;

    constructor() {
      super();
      workers.push(this.state);
      if(options.firstFails && workers.length === 1) {
        this.busyUntil = Infinity;
        setTimeout(() => this.dispatchEvent(new Event('error')));
        return;
      }

      this.send({loaded: 'worker'}, options.start ?? 0);
    }

    /** After what it is busy with, and `duration` ms more */
    private send(message: CodeHighlighterMessage, duration: number) {
      const now = Date.now();
      this.busyUntil = Math.max(now, this.busyUntil) + duration;
      setTimeout(() => {
        if(!this.state.terminated) this.dispatchEvent(new MessageEvent('message', {data: message}));
      }, this.busyUntil - now);
    }

    postMessage(request: CodeHighlighterRequest) {
      this.state.requests.push(request);
      if(options.firstWithoutPrism && workers[0] === this.state && request.type === 'highlight') {
        this.send({id: request.id, failed: true}, 0);
        return;
      }

      if(request.type === 'highlight' && !this.prismLoaded && this.busyUntil !== Infinity) {
        this.prismLoaded = true;
        this.send({loaded: 'prism'}, options.prismLoad ?? 0);
      }

      // * one it never answers holds it: nothing after it is answered either
      if(options.answers && !options.answers(request)) this.busyUntil = Infinity;
      if(this.busyUntil === Infinity) return;
      this.send(request.type === 'detect' ?
        {id: request.id, language: options.language?.(request) ?? 'javascript'} :
        {id: request.id, html: `<b>${request.code}</b>`}, options.delay?.(request) ?? 0);
    }

    terminate() {
      this.state.terminated = true;
    }
  }

  vi.stubGlobal('Worker', FakeWorker);
  return workers;
}

describe('code highlighter', () => {
  afterEach(() => {
    vi.resetModules();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  test.each([
    ['const answer = 42;', 'javascript'],
    ['interface User { id: number }', 'typescript'],
    ['print("hello")', 'python'],
    ['fn main() { println!("hello"); }', 'rust'],
    ['SELECT * FROM users', 'sql'],
    ['<?php echo "hello";', 'php']
  ])('recognizes a strong syntax hint in %s', (code, language) => {
    expect(getCodeLanguageHint(code)).toBe(language);
  });

  test('leaves plain text to the fallback detector', () => {
    expect(getCodeLanguageHint('hello world')).toBeUndefined();
  });

  test('detects and highlights in the worker, one request after another', async() => {
    let messageListener!: (event: MessageEvent<CodeHighlighterRequest>) => void;
    const responses: CodeHighlighterMessage[] = [];
    vi.stubGlobal('self', {
      addEventListener: (type: string, listener: typeof messageListener) => {
        if(type === 'message') messageListener = listener;
      },
      postMessage: (response: CodeHighlighterMessage) => responses.push(response)
    });

    await import('@/codeHighlighter.worker');
    messageListener(new MessageEvent('message', {
      data: {id: 7, type: 'highlight', code: 'const a = 1;', language: ['javascript', 'js']}
    }));
    messageListener(new MessageEvent('message', {
      data: {id: 8, type: 'detect', code: '{"name":"Ada","active":true}'}
    }));

    // * the first highlight loads Prism with every language, and the detection does not wait for it
    await vi.waitFor(() => expect(responses).toHaveLength(4), {timeout: 100_000});
    expect(responses.slice(0, 2)).toEqual([{loaded: 'worker'}, {id: 8, language: 'json'}]);
    expect(responses[2]).toEqual({loaded: 'prism'});
    expect(responses[3]).toMatchObject({id: 7, html: expect.stringContaining('prism-token prism-keyword')});
  }, 120_000);

  test('a second evaluation of the worker\'s script takes no messages', async() => {
    const listeners: unknown[] = [];
    vi.stubGlobal('self', {
      addEventListener: (type: string, listener: unknown) => type === 'message' && listeners.push(listener),
      postMessage: () => {}
    });

    await import('@/codeHighlighter.worker');
    vi.resetModules();
    await import('@/codeHighlighter.worker');
    expect(listeners).toHaveLength(1);
  });

  test('deduplicates equal pending and cached detections', async() => {
    const workers = fakeWorker();
    const {default: detectCodeLanguage} = await import('@/codeHighlighter');

    expect(await Promise.all([
      detectCodeLanguage('const value = 1;'),
      detectCodeLanguage('const value = 1;')
    ])).toEqual(['javascript', 'javascript']);
    expect(await detectCodeLanguage('const value = 1;')).toBe('javascript');
    expect(workers[0].requests).toHaveLength(1);
  });

  test('matches concurrent worker responses by request id', async() => {
    fakeWorker({
      language: (request) => request.code.includes('SELECT') ? 'sql' : 'python',
      delay: (request) => request.code.includes('SELECT') ? 10 : 0
    });
    const {default: detectCodeLanguage} = await import('@/codeHighlighter');

    await expect(Promise.all([
      detectCodeLanguage('SELECT id FROM users'),
      detectCodeLanguage('print("hello")')
    ])).resolves.toEqual(['sql', 'python']);
  });

  test('normalizes a detected alias to the language displayed and sent by the editor', async() => {
    fakeWorker();
    const {detectCodeLanguage} = await import('@/codeLanguages');
    await expect(detectCodeLanguage('const sent = true;')).resolves.toBe('JavaScript');
  });

  test('highlights with the names of the language, and has the answer at once the next time, Auto too', async() => {
    const workers = fakeWorker();
    const {highlightCode, resolveCodeLanguage} = await import('@/codeLanguages');

    const diff = {html: '<b>let a;</b>', language: 'Diff'};
    await expect(highlightCode('let a;', resolveCodeLanguage('diff-js'))).resolves.toEqual(diff);
    expect(workers[0].requests[0]).toMatchObject({
      type: 'highlight',
      language: expect.arrayContaining(['diff']),
      embedded: expect.arrayContaining(['javascript', 'js'])
    });
    expect(highlightCode('let a;', resolveCodeLanguage('diff-javascript'))).toEqual(diff);

    const auto = {html: '<b>let b;</b>', language: 'JavaScript'};
    await expect(highlightCode('let b;')).resolves.toEqual(auto);
    expect(highlightCode('let b;')).toEqual(auto);
    // * the language named is the one detected: one highlight for both
    expect(highlightCode('let b;', resolveCodeLanguage('js'))).toEqual(auto);
    expect(workers[0].requests).toHaveLength(3);
  });

  test('a request that holds the worker is answered with nothing, and the worker is replaced for the rest', async() => {
    vi.useFakeTimers();
    const workers = fakeWorker({answers: (request) => request.code !== 'stuck'});
    const {highlightCodeInWorker} = await import('@/codeHighlighter');

    const stuck = highlightCodeInWorker('stuck', ['javascript']);
    const next = highlightCodeInWorker('next', ['javascript']);
    await vi.advanceTimersByTimeAsync(4999);
    expect(workers).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(1);
    await expect(stuck).resolves.toBeUndefined();
    expect(workers[0].terminated).toBe(true);
    expect(workers[1].requests.map((request) => request.code)).toEqual(['next']);
    await vi.advanceTimersByTimeAsync(1);
    await expect(next).resolves.toBe('<b>next</b>');
  });

  test('a detection waits no longer while the worker starts, and its answer is kept when it comes; one that held the worker is not asked again', async() => {
    vi.useFakeTimers();
    const workers = fakeWorker({start: 12000, answers: (request) => request.code !== 'stuck'});
    const {default: detectCodeLanguage} = await import('@/codeHighlighter');

    const slow = detectCodeLanguage('slow start');
    await vi.advanceTimersByTimeAsync(5000);
    await expect(slow).resolves.toBeUndefined();
    expect(workers[0].terminated).toBe(false);
    await vi.advanceTimersByTimeAsync(7001);
    await expect(detectCodeLanguage('slow start')).resolves.toBe('javascript');
    expect(workers[0].requests).toHaveLength(1);

    const stuck = detectCodeLanguage('stuck');
    await vi.advanceTimersByTimeAsync(5000);
    await expect(stuck).resolves.toBeUndefined();
    expect(workers[0].terminated).toBe(true);
    // * asked again, it would hold the next worker as well
    await expect(detectCodeLanguage('stuck')).resolves.toBeUndefined();
    expect(workers).toHaveLength(1);
  });

  test('a detection that held the worker past its own deadline still gets the worker replaced', async() => {
    vi.useFakeTimers();
    const workers = fakeWorker({start: 10, answers: (request) => request.code !== 'stuck'});
    const {default: detectCodeLanguage, highlightCodeInWorker} = await import('@/codeHighlighter');

    const stuck = detectCodeLanguage('stuck');
    await vi.advanceTimersByTimeAsync(5000);
    await expect(stuck).resolves.toBeUndefined();
    expect(workers[0].terminated).toBe(false);
    const next = highlightCodeInWorker('next', ['javascript']);
    await vi.advanceTimersByTimeAsync(11);
    expect(workers[0].terminated).toBe(true);
    // * the next worker starts as slowly
    await vi.advanceTimersByTimeAsync(11);
    await expect(next).resolves.toBe('<b>next</b>');
    await expect(detectCodeLanguage('stuck')).resolves.toBeUndefined();
    expect(workers).toHaveLength(2);
  });

  test('a detection waits no longer behind highlights, none of which holds the worker', async() => {
    vi.useFakeTimers();
    const workers = fakeWorker({delay: (request) => request.type === 'highlight' ? 3000 : 0});
    const {default: detectCodeLanguage, highlightCodeInWorker} = await import('@/codeHighlighter');

    const highlights = ['a', 'b'].map((code) => highlightCodeInWorker(code, ['javascript']));
    const detection = detectCodeLanguage('const sent = true;');
    await vi.advanceTimersByTimeAsync(5000);
    await expect(detection).resolves.toBeUndefined();
    await vi.advanceTimersByTimeAsync(1001);
    await expect(Promise.all(highlights)).resolves.toEqual(['<b>a</b>', '<b>b</b>']);
    expect(workers).toHaveLength(1);
  });

  test('an Auto highlight is not kept while the worker gives no answer, and comes once it does', async() => {
    vi.useFakeTimers();
    fakeWorker({start: 12000});
    const {highlightCode} = await import('@/codeLanguages');

    const early = highlightCode('let b;');
    await vi.advanceTimersByTimeAsync(5000);
    await expect(early).resolves.toBeUndefined();
    await vi.advanceTimersByTimeAsync(7001);
    const late = highlightCode('let b;');
    await vi.advanceTimersByTimeAsync(1);
    await expect(late).resolves.toEqual({html: '<b>let b;</b>', language: 'JavaScript'});
  });

  test('a worker that failed to load is started again by the next request', async() => {
    vi.useFakeTimers();
    const workers = fakeWorker({firstFails: true});
    const {highlightCode} = await import('@/codeLanguages');

    const offline = highlightCode('let c;', {name: 'JavaScript'});
    await vi.advanceTimersByTimeAsync(1);
    await expect(offline).resolves.toBeUndefined();
    const online = highlightCode('let c;', {name: 'JavaScript'});
    await vi.advanceTimersByTimeAsync(1);
    await expect(online).resolves.toEqual({html: '<b>let c;</b>', language: 'JavaScript'});
    expect(workers).toHaveLength(2);
  });

  test('a worker that could not load Prism is left for another one, which the next request starts', async() => {
    vi.useFakeTimers();
    const workers = fakeWorker({firstWithoutPrism: true});
    const {highlightCode} = await import('@/codeLanguages');

    const offline = ['let d;', 'let e;'].map((code) => highlightCode(code, {name: 'JavaScript'}));
    await vi.advanceTimersByTimeAsync(1);
    await expect(Promise.all(offline)).resolves.toEqual([undefined, undefined]);
    expect(workers[0].terminated).toBe(true);
    const online = highlightCode('let d;', {name: 'JavaScript'});
    await vi.advanceTimersByTimeAsync(1);
    await expect(online).resolves.toEqual({html: '<b>let d;</b>', language: 'JavaScript'});
    expect(workers).toHaveLength(2);
  });

  test('a request on its way is not asked again however many come after it; 64 answers are kept', async() => {
    vi.useFakeTimers();
    const workers = fakeWorker({delay: (request) => request.code === 'first' ? 4000 : 0});
    const {highlightCode} = await import('@/codeLanguages');

    const first = highlightCode('first', {name: 'JavaScript'});
    const rest = Array.from({length: 70}, (_, index) => highlightCode(`code ${index}`, {name: 'JavaScript'}));
    const again = highlightCode('first', {name: 'JavaScript'});
    await vi.advanceTimersByTimeAsync(4001);
    await Promise.all([first, again, ...rest]);
    const asked = () => workers[0].requests.filter((request) => request.code === 'first');
    expect(asked()).toHaveLength(1);

    // * once answered, 64 are kept at most: the first is let go of, and asked again
    void highlightCode('first', {name: 'JavaScript'});
    expect(asked()).toHaveLength(2);
  });

  test('the highlights are kept by their size together: a large one is kept, and lets older ones go past 16 MB', async() => {
    const workers = fakeWorker();
    const {highlightCode} = await import('@/codeLanguages');
    const asked = (code: string) => workers[0].requests.filter((request) => request.code === code).length;
    const [first, second] = ['a', 'b'].map((letter) => letter.repeat(9 * 1024 * 1024));

    await highlightCode(first, {name: 'JavaScript'});
    expect(highlightCode(first, {name: 'JavaScript'})).toMatchObject({language: 'JavaScript'});
    await highlightCode(second, {name: 'JavaScript'});
    await highlightCode(first, {name: 'JavaScript'});
    expect([asked(first), asked(second)]).toEqual([2, 1]);
  });

  test('a highlight is not timed while the worker loads Prism, however long that takes', async() => {
    vi.useFakeTimers();
    const workers = fakeWorker({prismLoad: 12000});
    const {highlightCodeInWorker} = await import('@/codeHighlighter');

    const answer = highlightCodeInWorker('slow network', ['javascript']);
    await vi.advanceTimersByTimeAsync(12001);
    await expect(answer).resolves.toBe('<b>slow network</b>');
    expect(workers).toHaveLength(1);
  });

  test('a request is timed from when the worker gets to it, not from when it was sent', async() => {
    vi.useFakeTimers();
    const workers = fakeWorker({delay: () => 3000});
    const {highlightCodeInWorker} = await import('@/codeHighlighter');

    const answers = ['a', 'b', 'c'].map((code) => highlightCodeInWorker(code, ['javascript']));
    await vi.advanceTimersByTimeAsync(9000);
    await expect(Promise.all(answers)).resolves.toEqual(['<b>a</b>', '<b>b</b>', '<b>c</b>']);
    expect(workers).toHaveLength(1);
  });

  test.each([
    ['is unavailable', undefined],
    ['cannot be made', class {
      constructor() {
        throw new DOMException('refused', 'SecurityError');
      }
    }]
  ])('falls back when Worker %s: no language, and code left as it is', async(_, Worker) => {
    vi.stubGlobal('Worker', Worker);
    const {default: detectCodeLanguage, highlightCodeInWorker} = await import('@/codeHighlighter');
    const {highlightCode} = await import('@/codeLanguages');
    await expect(detectCodeLanguage('const value = 1;')).resolves.toBeUndefined();
    await expect(highlightCodeInWorker('const value = 1;', ['javascript'])).rejects.toThrow();
    await expect(highlightCode('const value = 1;', {name: 'JavaScript'})).resolves.toBeUndefined();
  });
});
