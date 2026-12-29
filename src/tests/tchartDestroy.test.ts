// @vitest-environment ./src/tests/domEnv.ts
import TChart from '@lib/tchart/chart';
import {emitResize, findResizeObserver} from '@/tests/mocks/resizeObserver';

const context = new Proxy({} as Record<PropertyKey, unknown>, {
  get: (target, key) => key in target ? target[key] : () => ({width: 10, addColorStop: () => {}}),
  set: (target, key, value) => (target[key] = value, true)
});

function renderChart() {
  const container = document.createElement('div');
  document.body.append(container);
  const day = 86400000;
  return TChart.render({
    container,
    data: {
      columns: [['x', ...[1, 2, 3, 4, 5].map((n) => 1700000000000 + n * day)], ['y0', 1, 5, 3, 4, 2]],
      types: {y0: 'line', x: 'x'},
      names: {y0: 'Views'},
      colors: {y0: '#ff0000'},
      getLabelDate: () => 'date',
      getLabelTime: () => 'time'
    },
    settings: {darkMode: false}
  } as any);
}

describe('a statistics chart', () => {
  beforeEach(() => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as any);
    vi.stubGlobal('matchMedia', () => Object.assign(new EventTarget(), {matches: false, addListener: () => {}}));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('leaves nothing on the window and the document once destroyed', () => {
    const live: [type: string, callback: unknown][] = [];
    for(const target of [window, document]) {
      const {addEventListener, removeEventListener} = target;
      vi.spyOn(target, 'addEventListener').mockImplementation(function(this: any, type: string, callback: any, options: any) {
        live.push([type, callback]);
        addEventListener.call(target, type, callback, options);
      } as any);
      vi.spyOn(target, 'removeEventListener').mockImplementation(function(this: any, type: string, callback: any, options: any) {
        const index = live.findIndex((listener) => listener[0] === type && listener[1] === callback);
        if(index !== -1) live.splice(index, 1);
        removeEventListener.call(target, type, callback, options);
      } as any);
    }

    const chart = renderChart();
    // * jsdom has `ontouchstart`
    expect(live.map(([type]) => type)).toEqual(expect.arrayContaining(['resize', 'touchmove', 'touchend', 'chart-hide-tips']));
    chart.destroy();
    expect(live).toEqual([]);
  });

  it('follows its own width until it is destroyed, and keeps its picture while it has none', () => {
    vi.useFakeTimers();
    const chart = renderChart();
    const width = vi.spyOn(chart.$el, 'getBoundingClientRect');
    const layout = vi.spyOn(chart.$el.querySelector('.tchart--graph') as HTMLElement, 'getBoundingClientRect');
    const resize = (to: number) => {
      width.mockReturnValue({width: to} as DOMRect);
      emitResize(chart.$el);
      vi.advanceTimersByTime(1000);
      return layout.mock.calls.length;
    };

    const laidOut = resize(500);
    expect(laidOut).toBeGreaterThan(0);
    expect(resize(0)).toBe(laidOut);
    expect(resize(500)).toBe(laidOut);
    expect(resize(600)).toBeGreaterThan(laidOut);

    chart.destroy();
    expect(findResizeObserver(chart.$el)).toBeUndefined();
  });

  it('made while its tab is covered, is drawn when the tab is back', () => {
    vi.useFakeTimers();
    let width = 0;
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(() => ({width, height: width && 300, left: 0, top: 0}) as DOMRect);
    const drawn: number[] = [];
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue(new Proxy({} as Record<PropertyKey, unknown>, {
      get: (target, key) => {
        if(key in target) return target[key];
        // what a browser does with a canvas of no width
        if(key === 'drawImage') return (canvas: HTMLCanvasElement) => {
          if(!canvas.width) throw new DOMException('The image argument is a canvas element with a width or height of 0.', 'InvalidStateError');
          drawn.push(canvas.width);
        };
        return () => ({width: 10, addColorStop: () => {}});
      },
      set: (target, key, value) => (target[key] = value, true)
    }) as any);

    const chart = renderChart();
    expect(drawn).toEqual([]);

    width = 400;
    emitResize(chart.$el);
    vi.advanceTimersByTime(1000);
    expect(drawn.length).toBeGreaterThan(0);
    chart.destroy();
  });

  it('is drawn anew when the zoom of the page changes its density and not its width', () => {
    const measure = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({width: 400, height: 300, left: 0, top: 0} as DOMRect);
    const chart = renderChart();
    const graph = chart.$el.querySelector('.tchart--graph');
    const countLayouts = () => measure.mock.contexts.filter((element) => element === graph).length;
    const laidOut = countLayouts();
    window.dispatchEvent(new Event('resize'));
    expect(countLayouts()).toBe(laidOut);
    vi.stubGlobal('devicePixelRatio', 1.25);
    window.dispatchEvent(new Event('resize'));
    expect(countLayouts()).toBeGreaterThan(laidOut);
    chart.destroy();
  });
});
