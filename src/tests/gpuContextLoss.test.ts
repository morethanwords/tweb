import {afterEach, describe, expect, test, vi} from 'vitest';
import onCanvasRestored, {isCanvasContextLost} from '@helpers/canvas/onCanvasRestored';
import DotRendererCore from '@components/dotRendererCore';
import {FakeCanvas, FakeWebGLCounters, makeFakeWebGL2Context} from '@/tests/helpers/fakeWebGL';

/** A canvas whose 2D context a lost GPU takes and gives back, as Chromium does it. */
function makeCanvas() {
  const canvas = new EventTarget() as EventTarget & {lost: boolean, getContext: () => unknown};
  canvas.lost = false;
  canvas.getContext = () => ({isContextLost: () => canvas.lost});
  return canvas;
}

const lose = (canvas: ReturnType<typeof makeCanvas>) => {
  canvas.lost = true;
  canvas.dispatchEvent(new Event('contextlost'));
};

const restore = (canvas: ReturnType<typeof makeCanvas>) => {
  canvas.lost = false;
  canvas.dispatchEvent(new Event('contextrestored'));
};

describe('onCanvasRestored', () => {
  test('draws a canvas again once it is back', () => {
    const canvas = makeCanvas();
    const redraw = vi.fn();
    onCanvasRestored([canvas as any], redraw);

    lose(canvas);
    expect(redraw).not.toHaveBeenCalled();
    restore(canvas);
    expect(redraw).toHaveBeenCalledTimes(1);
  });

  test('waits for the canvas it is drawn from, whichever comes back first', () => {
    for(const order of [[0, 1], [1, 0]]) {
      const canvases = [makeCanvas(), makeCanvas()];
      const redraw = vi.fn();
      onCanvasRestored(canvases as any[], redraw);

      canvases.forEach(lose);
      restore(canvases[order[0]]);
      expect(redraw).not.toHaveBeenCalled();
      restore(canvases[order[1]]);
      expect(redraw).toHaveBeenCalledTimes(1);
    }
  });

  test('stops when asked', () => {
    const canvas = makeCanvas();
    const redraw = vi.fn();
    const stop = onCanvasRestored([canvas as any], redraw);

    stop();
    lose(canvas);
    restore(canvas);
    expect(redraw).not.toHaveBeenCalled();
  });

  test('a canvas without the 2D context or without isContextLost is not lost', () => {
    expect(isCanvasContextLost({getContext: (): unknown => null} as any)).toBe(false);
    expect(isCanvasContextLost({getContext: () => ({})} as any)).toBe(false);
  });
});

describe('the spoilers\' simulation after a lost GPU', () => {
  const VERTEX_URL = 'https://tweb.test/context-loss/vertex.glsl';
  const FRAGMENT_URL = 'https://tweb.test/context-loss/fragment.glsl';

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  // * on canvases of a worker's kind, in contexts that count the programs made in them and those let go
  function makeCore(shadersLoaded = true) {
    const shaderTexts = (DotRendererCore as any).shaderTexts as {[url: string]: string};
    if(shadersLoaded) shaderTexts[VERTEX_URL] = shaderTexts[FRAGMENT_URL] = 'void main() {}';
    else delete shaderTexts[VERTEX_URL], delete shaderTexts[FRAGMENT_URL];

    const counters: FakeWebGLCounters = {shaders: [], programs: [], lost: []};
    class CountingCanvas extends FakeCanvas {
      constructor(width: number, height: number) {
        super(width, height, makeFakeWebGL2Context(counters));
      }
    }

    vi.stubGlobal('OffscreenCanvas', CountingCanvas);
    const canvas = new CountingCanvas(0, 0);
    const core = new DotRendererCore(canvas as any, {vertex: VERTEX_URL, fragment: FRAGMENT_URL});
    core.resize(10, 10, 1, {particlesCount: 10} as any);
    return {core, canvas, getPrograms: () => counters.programs.length, counters, lostContexts: counters.lost};
  }

  test('asks for its context back, and once the GPU is there makes everything again on a canvas of its own', () => {
    const {core, canvas, getPrograms, lostContexts} = makeCore();
    const onRestored = core.onRestored = vi.fn();
    expect(core.init()).toBe(true);
    expect(getPrograms()).toBe(1);

    const lost = new Event('webglcontextlost', {cancelable: true});
    canvas.dispatchEvent(lost);
    expect(lost.defaultPrevented).toBe(true);

    canvas.dispatchEvent(new Event('webglcontextrestored'));
    // * a context given back is no source a 2D canvas can draw from (Chromium), so it is let go for a new one
    expect(lostContexts.length).toBe(1);
    expect(lostContexts[0]).toBe(canvas.context);
    expect(core.canvas).not.toBe(canvas);
    expect([core.canvas.width, core.canvas.height]).toEqual([canvas.width, canvas.height]);
    expect(core.inited).toBe(true);
    expect(getPrograms()).toBe(2);
    expect(onRestored).toHaveBeenCalledTimes(1);

    // * and the new canvas goes through the same the next time
    const next = core.canvas;
    next.dispatchEvent(new Event('webglcontextrestored'));
    expect(core.canvas).not.toBe(next);
    expect(getPrograms()).toBe(3);
  });

  test('one never started is not started by it, and one let go does nothing', () => {
    const {core, canvas, getPrograms} = makeCore();
    canvas.dispatchEvent(new Event('webglcontextrestored'));
    expect(core.inited).toBeFalsy();
    expect(getPrograms()).toBe(0);
    expect(core.init()).toBe(true);
    expect(getPrograms()).toBe(1);

    const current = core.canvas;
    core.destroy();
    // * a redraw asked for before, a frame away, draws nothing
    expect(() => core.draw()).not.toThrow();
    current.dispatchEvent(new Event('webglcontextrestored'));
    expect(core.canvas).toBe(current);
    expect(getPrograms()).toBe(1);
  });

  test('one still loading its shaders when the GPU comes back makes its program in the new context', async() => {
    const loading: ((response: Response) => void)[] = [];
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((resolve) => loading.push(resolve))));
    const {core, canvas, counters} = makeCore(false);
    const onRestored = core.onRestored = vi.fn();
    const initPromise = core.init();

    canvas.dispatchEvent(new Event('webglcontextrestored'));
    const fresh = core.canvas as unknown as FakeCanvas;
    expect(fresh).not.toBe(canvas);

    loading.forEach((loaded) => loaded(new Response('void main() {}')));
    await expect(initPromise).resolves.toBe(true);
    expect(core.inited).toBe(true);
    // * what was drawn while it loaded is drawn again with it
    expect(onRestored).toHaveBeenCalledTimes(1);
    expect(counters.shaders).toEqual([fresh.context, fresh.context]);
    expect(counters.programs).toEqual([fresh.context]);
  });

  test('a GPU given back with WebGL turned off leaves it without particles, and let go cleanly', () => {
    const {core, canvas} = makeCore();
    core.init();
    vi.stubGlobal('OffscreenCanvas', class extends FakeCanvas {
      constructor(width: number, height: number) {
        super(width, height, null);
      }
    });

    canvas.dispatchEvent(new Event('webglcontextrestored'));
    expect(core.inited).toBeFalsy();
    expect(() => core.destroy()).not.toThrow();
  });

  test('one still loading its shaders when WebGL is turned off for good comes up without particles', async() => {
    const loading: ((response: Response) => void)[] = [];
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((resolve) => loading.push(resolve))));
    const {core, canvas, counters} = makeCore(false);
    const initPromise = core.init();
    vi.stubGlobal('OffscreenCanvas', class extends FakeCanvas {
      constructor(width: number, height: number) {
        super(width, height, null);
      }
    });

    canvas.dispatchEvent(new Event('webglcontextrestored'));
    loading.forEach((loaded) => loaded(new Response('void main() {}')));
    await expect(initPromise).resolves.toBe(false);
    expect(core.inited).toBeFalsy();
    expect(counters.programs).toEqual([]);
  });

  test('one whose shaders come while the context is lost comes up without particles, and with them once it is back', async() => {
    const loading: ((response: Response) => void)[] = [];
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((resolve) => loading.push(resolve))));
    const {core, canvas, counters} = makeCore(false);
    const onRestored = core.onRestored = vi.fn();
    const initPromise = core.init();

    counters.isLost = true;
    loading.forEach((loaded) => loaded(new Response('void main() {}')));
    // * a browser may never give the context back: nothing waits for it
    await expect(initPromise).resolves.toBe(false);
    expect(core.inited).toBeFalsy();
    expect(counters.shaders).toEqual([]);

    counters.isLost = false;
    canvas.dispatchEvent(new Event('webglcontextrestored'));
    expect(core.inited).toBe(true);
    expect(onRestored).toHaveBeenCalledTimes(1);
    const fresh = core.canvas as unknown as FakeCanvas;
    expect(counters.programs).toEqual([fresh.context]);
  });

  test('one let go while it still loads its shaders makes nothing when they come', async() => {
    const loading: ((response: Response) => void)[] = [];
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((resolve) => loading.push(resolve))));
    const {core, canvas, counters} = makeCore(false);
    const onRestored = core.onRestored = vi.fn();
    const initPromise = core.init();

    canvas.dispatchEvent(new Event('webglcontextrestored'));
    core.destroy();
    loading.forEach((loaded) => loaded(new Response('void main() {}')));
    await expect(initPromise).resolves.toBe(false);
    expect(core.inited).toBeFalsy();
    expect(counters.programs).toEqual([]);
    expect(onRestored).not.toHaveBeenCalled();
  });
});
