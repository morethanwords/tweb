import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';

vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));

let ChatBackgroundPatternRenderer: typeof import('@components/chat/patternRenderer').default;

beforeAll(async() => {
  stubBrowserGlobals();
  ChatBackgroundPatternRenderer = (await import('@components/chat/patternRenderer')).default;
}, 60_000);

// A wallpaper's pattern is drawn tile by tile across each row of the canvas. However narrow its picture, the tiles
// that fill a row are a bounded number: a tile is never narrower than a wallpaper's picture may be (1:40).
const MAX_ASPECT = 40;

function fill(source: {width: number, height: number}, width: number, height: number) {
  const renderer = new ChatBackgroundPatternRenderer();
  (renderer as any).options = {width, height};

  const canvas = document.createElement('canvas');
  const tiles: number[] = [];
  // * a renderer that goes on past what the rule allows is stopped, so that the count says it
  const budget = 100000;
  const context = {
    fillRect: () => {},
    drawImage: (image: unknown, x: number, y: number, w: number) => {
      tiles.push(w);
      if(tiles.length > budget) throw new Error('over budget');
    }
  };
  canvas.getContext = (() => context) as any;

  try {
    (renderer as any).fillCanvas(canvas, source);
  } catch(err) {}

  const patternHeight = (renderer as any).getPatternHeight(canvas.dpr);
  const rows = Math.ceil(canvas.height / patternHeight) + 2;
  const columns = Math.ceil(canvas.width / (patternHeight / MAX_ASPECT)) + 1;
  return {tiles, most: rows * columns, patternHeight};
}

describe('ChatBackgroundPatternRenderer: tiles of a narrow pattern', () => {
  it.each([
    ['of no width', {width: 0, height: 150}],
    ['a pixel wide and a million high', {width: 1, height: 1e6}]
  ])('fills a canvas with a bounded number of tiles from a picture %s', (_, source) => {
    const {tiles, most} = fill(source, 1920, 1080);
    expect(tiles.length).toBeGreaterThan(0);
    expect(tiles.length).toBeLessThanOrEqual(most);
  });

  it('draws a pattern of ordinary proportions at its own width', () => {
    const {tiles, patternHeight} = fill({width: 1440, height: 2960}, 1920, 1080);
    expect(tiles[0]).toBeCloseTo(1440 * patternHeight / 2960);
  });
});
