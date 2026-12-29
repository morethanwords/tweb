// @vitest-environment ./src/tests/domEnv.ts
import TChart from '@lib/tchart/chart';

const DAY = 86400000;
const DATES = [1, 2, 3, 4, 5].map((n) => 1700000000000 + n * DAY);

const makeColors = (name: string) => ({
  background: `${name}-background`,
  backgroundRgb: [1, 2, 3] as [number, number, number],
  text: `${name}-text`,
  dates: `${name}-dates`,
  grid: `${name}-grid`,
  axis: {x: `${name}-axis-x`, y: `${name}-axis-y`},
  barsSelectionBackground: `${name}-selection`,
  miniMask: `${name}-mask`,
  miniFrame: `${name}-frame`
});

// * every value set on a canvas's context: its colours and fonts among them
let drawnWith: Map<HTMLCanvasElement, Set<unknown>>;

const makeContext = (used: Set<unknown>) => new Proxy({} as Record<PropertyKey, unknown>, {
  get: (target, key) => key in target ? target[key] : () => ({width: 10, addColorStop: () => {}}),
  set: (target, key, value) => {
    used.add(value);
    target[key] = value;
    return true;
  }
});

const makeData = (columns: Record<string, number[]>) => ({
  columns: [['x', ...DATES], ...Object.entries(columns).map(([id, values]) => [id, ...values])],
  types: {x: 'x', ...Object.fromEntries(Object.keys(columns).map((id) => [id, 'line']))},
  names: Object.fromEntries(Object.keys(columns).map((id) => [id, `Name ${id}`])),
  colors: Object.fromEntries(Object.keys(columns).map((id) => [id, '#ff0000'])),
  getLabelDate: () => 'date',
  getLabelTime: () => 'time'
});

// * the day's chart has other columns than the whole one, so it opens as a chart of its own
const openZoomed = () => {
  const container = document.body.appendChild(document.createElement('div'));
  const chart = TChart.render({
    container,
    data: makeData({y0: [1, 5, 3, 4, 2]}),
    settings: {
      darkMode: true,
      DATES_SIDE: 'left',
      DATES_WEIGHT: 'normal',
      DATES_FONT_SIZE: 14,
      FONT: {family: 'TestFont', bold: '500', normal: '400'},
      COLORS: makeColors('night')
    }
  } as any);
  chart.toggleZoom(true, DATES[2], makeData({y0: [1, 2, 3, 4, 5], y1: [5, 4, 3, 2, 1]}) as any);
  const canvas = container.querySelector<HTMLCanvasElement>('.tchart__slave .tchart--graph-canvas')!;
  return {chart, used: drawnWith.get(canvas)!};
};

beforeEach(() => {
  vi.useFakeTimers();
  drawnWith = new Map();
  const contexts = new Map<HTMLCanvasElement, unknown>();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function(this: HTMLCanvasElement) {
    if(!contexts.has(this)) {
      const used = new Set<unknown>();
      drawnWith.set(this, used);
      contexts.set(this, makeContext(used));
    }
    return contexts.get(this) as any;
  } as any);
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
    x: 0, y: 0, left: 0, top: 0, right: 400, bottom: 300, width: 400, height: 300, toJSON: () => {}
  });
  vi.stubGlobal('matchMedia', () => Object.assign(new EventTarget(), {matches: false, addListener: () => {}}));
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.style.pointerEvents = '';
  document.body.replaceChildren();
});

test('a zoomed chart is drawn with the colours and the font of the whole one', () => {
  const {used} = openZoomed();
  expect(used).toContain('night-dates');
  expect(used).toContain('night-axis-x');
  expect(used).toContain('400 14px TestFont');
  expect(used).not.toContain('#000');
});

test('a theme switched while the chart is zoomed recolours it', () => {
  const {chart, used} = openZoomed();
  used.clear();
  chart.setDarkMode(false, makeColors('day'));
  expect(used).toContain('day-dates');
  expect(used).not.toContain('night-dates');
});
