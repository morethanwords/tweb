import {Layouter} from '@components/groupedLayout';
import {ALBUM_ITEM_SPACING, AlbumOptions, layoutAlbum} from '@components/prepareAlbum';
import {INSTANT_VIEW_MEDIA_MAX_HEIGHT} from '@components/instantViewFormatting';
import {MESSAGES_ALBUM_MAX_SIZE} from '@appManagers/constants';
import createSeededRandom from '@/tests/helpers/seededRandom';

function getLayoutHeight(layout: ReturnType<Layouter['layout']>) {
  return Math.max(...layout.map(({geometry}) => geometry.y + geometry.height));
}

type Size = AlbumOptions['items'][number];
type Params = Omit<AlbumOptions, 'items'> & {name: string};

/**
 * every width an album is laid out at: a chat's bubbles (`mediaSizes`), the attachments popup
 * (`popups/newMedia`), a rich message's collage (`instantView`, at the width it measures, which is as
 * narrow as a column inside a quote)
 */
const PARAMS: Params[] = [
  {name: 'chat', maxWidth: 340, minWidth: 100, spacing: ALBUM_ITEM_SPACING},
  {name: 'chat wide', maxWidth: 420, minWidth: 100, spacing: ALBUM_ITEM_SPACING},
  {name: 'popup', maxWidth: 384, minWidth: 100, spacing: 2},
  {name: 'collage', maxWidth: 400, minWidth: 100, spacing: ALBUM_ITEM_SPACING, maxHeight: INSTANT_VIEW_MEDIA_MAX_HEIGHT},
  {name: 'collage wide', maxWidth: 696, minWidth: 100, spacing: ALBUM_ITEM_SPACING, maxHeight: INSTANT_VIEW_MEDIA_MAX_HEIGHT},
  {name: 'collage narrow', maxWidth: 200, minWidth: 50, spacing: ALBUM_ITEM_SPACING, maxHeight: INSTANT_VIEW_MEDIA_MAX_HEIGHT},
  // * the widths a collage of a quoted block is measured at, where a cell's minimum does not fit twice over
  {name: 'collage tiny', maxWidth: 120, minWidth: 100, spacing: ALBUM_ITEM_SPACING, maxHeight: INSTANT_VIEW_MEDIA_MAX_HEIGHT},
  {name: 'collage least', maxWidth: 101, minWidth: 100, spacing: ALBUM_ITEM_SPACING, maxHeight: INSTANT_VIEW_MEDIA_MAX_HEIGHT}
];

const SHAPES: Record<string, Size> = {
  // * the shapes of ordinary photos and videos
  '1:4': {w: 250, h: 1000},
  '1:2': {w: 500, h: 1000},
  '9:16': {w: 900, h: 1600},
  '3:4': {w: 750, h: 1000},
  '1:1': {w: 1000, h: 1000},
  '4:3': {w: 1000, h: 750},
  '3:2': {w: 1500, h: 1000},
  '16:9': {w: 1600, h: 900},
  '2:1': {w: 1000, h: 500},
  '3:1': {w: 3000, h: 1000},
  // * and of the ones that broke the layout: a long screenshot, a panorama
  '1:10': {w: 100, h: 1000},
  '1:40': {w: 25, h: 1000},
  '10:1': {w: 10000, h: 1000}
};

/** the album as the app lays it out: its cells and the box it draws them in */
function albumOf(items: Size[], params: Params) {
  return layoutAlbum({...params, items});
}

function shapedAlbumOf(shapes: string[], params: Params) {
  return albumOf(shapes.map((shape) => SHAPES[shape]), params);
}

/** every way a layout can be broken: a cell with nothing to be seen in it, one outside the album, two over one another */
function faultsOf({layout, width, height}: ReturnType<typeof layoutAlbum>, params: Params) {
  // * an album with room for three cells of its own minimum holds every cell to one; a narrower one gives
  // * what room it has instead, and promises only cells that are drawn, inside it and not over one another
  const holdsMinimums = params.maxWidth >= 3 * params.minWidth;
  const minWidth = holdsMinimums ? params.minWidth / 2 : 1;
  const minHeight = holdsMinimums ? Math.min(params.minWidth / 4, Math.floor((height - 2 * params.spacing) / 3)) : 1;
  const faults: string[] = [];
  if(!Number.isFinite(width) || !Number.isFinite(height)) faults.push(`the album is ${width}x${height}`);
  if(width > params.maxWidth + 0.5) faults.push(`the album is ${width} wide, of ${params.maxWidth}`);
  layout.forEach(({geometry}, index) => {
    const where = `cell ${index} (${geometry.x},${geometry.y} ${geometry.width}x${geometry.height})`;
    // * a number that is none of them makes every comparison below false, and the browser ignores the style
    if(![geometry.x, geometry.y, geometry.width, geometry.height].every(Number.isFinite)) faults.push(`${where} is not a box`);
    if(geometry.width < minWidth) faults.push(`${where} is narrower than ${minWidth}`);
    if(geometry.height < minHeight) faults.push(`${where} is shorter than ${minHeight}`);
    if(geometry.x < 0 || geometry.y < 0 || geometry.x + geometry.width > width + 0.5 || geometry.y + geometry.height > height + 0.5) {
      faults.push(`${where} is outside the album (${width}x${height})`);
    }

    for(let other = index + 1; other < layout.length; ++other) {
      const o = layout[other].geometry;
      const overX = Math.min(geometry.x + geometry.width, o.x + o.width) - Math.max(geometry.x, o.x);
      const overY = Math.min(geometry.y + geometry.height, o.y + o.height) - Math.max(geometry.y, o.y);
      if(overX > 0.5 && overY > 0.5) faults.push(`${where} is over cell ${other} (${o.x},${o.y} ${o.width}x${o.height})`);
    }
  });
  return faults;
}

function* combinations(names: string[], count: number): Generator<string[]> {
  if(!count) {
    yield [];
    return;
  }

  for(const rest of combinations(names, count - 1)) for(const name of names) yield [...rest, name];
}

describe('grouped media layout', () => {
  test('preserves the natural two-item height below the maximum', () => {
    const layout = new Layouter(
      [{w: 800, h: 1200}, {w: 1600, h: 900}],
      696,
      174,
      2,
      360
    ).layout();

    expect(getLayoutHeight(layout)).toBeLessThan(360);
  });

  test('honors an explicit maximum height for complex collages', () => {
    const layout = new Layouter(
      Array.from({length: 5}, () => ({w: 800, h: 1200})),
      696,
      174,
      2,
      360
    ).layout();

    expect(getLayoutHeight(layout)).toBeLessThanOrEqual(360);
  });

  test('honors an explicit maximum height for panoramic complex layouts', () => {
    const layout = new Layouter(
      [{w: 2400, h: 600}, {w: 800, h: 1200}],
      696,
      174,
      2,
      360
    ).layout();

    expect(getLayoutHeight(layout)).toBeLessThanOrEqual(360);
  });

  test('draws every cell of an album of any shapes, none over another', () => {
    const names = Object.keys(SHAPES);
    const faults: string[] = [];
    const check = (combination: string[], params: Params) => {
      for(const fault of faultsOf(shapedAlbumOf(combination, params), params)) {
        faults.push(`${params.name} [${combination.join(' ')}]: ${fault}`);
      }
    };

    for(const params of PARAMS) {
      for(let count = 2; count <= 4; ++count) {
        for(const combination of combinations(names, count)) check(combination, params);
      }

      // * five and up to an album's own most are laid out by the other layouter, over every row count it tries
      const next = createSeededRandom(1);
      for(let count = 5; count <= MESSAGES_ALBUM_MAX_SIZE; ++count) {
        for(let attempt = 0; attempt < 2000; ++attempt) {
          check(Array.from({length: count}, () => names[next(names.length)]), params);
        }
      }
    }

    expect(faults.slice(0, 10)).toEqual([]);
  });

  test('moves an album\'s two columns by a pixel as a narrow collage widens by one', () => {
    // * a column of three or four beside the first photo: past the width at which the first column stops
    // * fitting its own minimum, the two share the room, and a resize across that width is not a jump
    const collages = ['1:2 1:1 1:1', '1:1 1:1 1:1 1:1', '1:4 1:1 1:1 1:1'];
    const jumps: string[] = [];
    for(const shapes of collages) {
      let previous: number[];
      for(let maxWidth = 101; maxWidth <= 260; ++maxWidth) {
        const params: Params = {name: 'collage', maxWidth, minWidth: 100, spacing: ALBUM_ITEM_SPACING, maxHeight: INSTANT_VIEW_MEDIA_MAX_HEIGHT};
        const {layout} = shapedAlbumOf(shapes.split(' '), params);
        const columns = [layout[0].geometry.width, layout[1].geometry.width];
        if(previous && columns.some((width, index) => Math.abs(width - previous[index]) > 1)) {
          jumps.push(`[${shapes}] at ${maxWidth - 1} → ${maxWidth}px: ${previous.join(', ')} → ${columns.join(', ')}`);
        }

        previous = columns;
      }
    }

    expect(jumps).toEqual([]);
  });

  test('draws the albums of four whose cells had no width, or lay over one another', () => {
    const popup = PARAMS.find(({name}) => name === 'popup');
    // * the photos as they were reported, by their own sizes
    const albums: Size[][] = [
      // * a wide photo, two long screenshots and a wide one: the third cell came out 56px past its neighbour
      [{w: 800, h: 400}, {w: 100, h: 1000}, {w: 100, h: 1000}, {w: 600, h: 400}],
      // * the same with a taller last one: the third cell came out one pixel wide
      [{w: 800, h: 400}, {w: 100, h: 1000}, {w: 100, h: 1000}, {w: 550, h: 1000}],
      // * two wide photos and two screenshots: the column of three had nothing left for its last cell
      [{w: 600, h: 400}, {w: 800, h: 400}, {w: 100, h: 1000}, {w: 100, h: 1000}],
      // * four of ordinary shapes, of which the third was drawn under the fourth
      [{w: 1000, h: 750}, {w: 250, h: 1000}, {w: 250, h: 1000}, {w: 1000, h: 500}]
    ];

    for(const album of albums) {
      const laid = albumOf(album, popup);
      expect(faultsOf(laid, popup)).toEqual([]);
      // * and the album still takes the whole width it is given
      expect(laid.width).toBe(popup.maxWidth);
    }
  });

  test('lays an album of ordinary shapes out exactly as before the cells were held to a minimum', () => {
    // * every geometry here is the layout's own, from before a cell of a line was given a least width and
    // * height — an album that needs none of that is not to move by a pixel
    const albums: [string, string, string][] = [
      ['chat', '9:16 3:4', '0,0,150,252,13 151,0,189,252,7'],
      ['chat', '4:3 3:2', '0,0,340,170,11 0,171,340,170,14'],
      ['chat', '1:1 1:1', '0,0,169.5,170,13 170.5,0,169.5,170,7'],
      ['chat', '2:1 2:1', '0,0,340,170,11 0,171,340,170,14'],
      ['chat', '16:9 9:16', '0,0,203,114,13 204,0,136,114,7'],
      ['chat', '9:16 1:1 1:1', '0,0,170,340,13 171,0,169,169,3 171,170,169,170,6'],
      ['chat', '4:3 1:1 1:1', '0,0,340,224,11 0,225,169.5,115,12 170.5,225,169.5,115,6'],
      ['chat', '3:4 16:9 1:2', '0,0,239,340,13 240,0,100,169,3 240,170,100,170,6'],
      ['chat', '4:3 1:1 1:1 1:1', '0,0,340,224,11 0,225,113,113,12 114,225,112,113,4 227,225,113,113,6'],
      ['chat', '9:16 1:1 1:1 1:1', '0,0,191,340,13 192,0,113,113,3 192,114,113,113,2 192,228,113,112,6'],
      ['chat', '2:1 3:4 3:4 4:3', '0,0,340,170,11 0,171,100,119,12 101,171,79,119,4 181,171,159,119,6'],
      ['chat', '1:1 1:1 1:1 1:1', '0,0,203,340,13 204,0,113,113,3 204,114,113,113,2 204,228,113,112,6'],
      ['popup', '9:16 3:4', '0,0,164,291,13 166,0,218,291,7'],
      ['popup', '4:3 1:1 1:1', '0,0,384,252,11 0,254,191,130,12 193,254,191,130,6'],
      ['popup', '9:16 1:1 1:1 1:1', '0,0,216,384,13 218,0,127,127,3 218,129,127,127,2 218,258,127,126,6'],
      ['popup', '4:3 1:1 1:1 1:1', '0,0,384,252,11 0,254,127,127,12 129,254,126,127,4 257,254,127,127,6'],
      ['collage wide', '4:3 1:1 1:1 1:1', '0,0,696,237,11 0,238,231,122,12 232,238,232,122,4 465,238,231,122,6'],
      ['collage wide', '9:16 1:1 1:1 1:1', '0,0,203,360,13 204,0,119,119,3 204,120,119,119,2 204,240,119,120,6']
    ];

    for(const [name, shapes, expected] of albums) {
      const params = PARAMS.find((params) => params.name === name);
      const {layout} = shapedAlbumOf(shapes.split(' '), params);
      const geometries = layout.map(({geometry: g, sides}) => `${g.x},${g.y},${g.width},${g.height},${sides}`).join(' ');
      expect(`${name} ${shapes} → ${geometries}`).toBe(`${name} ${shapes} → ${expected}`);
    }
  });
});
