import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import EventListenerBase from '@helpers/eventListenerBase';

// * the worker proxy, which nothing here needs
vi.mock('@lib/apiManagerProxy', () => ({default: {addEventListener: () => {}, getState: () => Promise.resolve({})}}));
// * the emoji tab extends the class tested here and comes back to it through what the class imports
vi.mock('@components/emoticonsDropdown/tabs/emoji', () => ({default: class {}}));
// * what the panel's tabs build their stickers, packs and menus with, which nothing here builds
vi.mock('@components/mediaPeek', () => ({default: () => {}}));
vi.mock('@helpers/dom/createStickersContextMenu', () => ({default: () => {}}));
vi.mock('@components/emoticonsDropdown/search', () => ({default: () => {}}));
vi.mock('@components/wrappers/stickerSetThumb', () => ({default: () => {}}));
vi.mock('@components/emoticonsDropdown/tabs/SuperStickerRenderer', () => ({default: class {}}));

let EmoticonsTabC: typeof import('@components/emoticonsDropdown/tab').default;

beforeAll(async() => {
  // * the panel's module pulls the animation intersector and the environment probes in, which want what jsdom has none of
  stubBrowserGlobals();
  ({default: EmoticonsTabC} = await import('@components/emoticonsDropdown/tab'));
}, 120e3);

/**
 * Every update of a list the sticker panel shows (Favorites, Recent, saved GIFs) carries the whole list. One that
 * came while the panel was open waits for it to hide, unless it took something out (that shows at once). Held back,
 * it showed the list it came with — over a shorter one shown since: a sticker taken out of Favorites while the panel
 * was open came back as it hid.
 */

function makeTab() {
  const tab = new EmoticonsTabC({managers: {} as any, noMenu: true});
  const dropdown = new EventListenerBase<{closed: () => void}>();
  let displayed = true;
  Object.assign(dropdown, {isDisplayed: () => displayed});
  tab.emoticonsDropdown = dropdown as any;
  tab.init();

  const shown: string[][] = [];
  const onList = (tab as any).postponedLatestEvent((list: string[]) => shown.push(list)) as (list: string[], postpone: boolean) => void;
  // * an event of one sticker held back with the lists (one used in another tab)
  const onSticker = (tab as any).postponedEvent((sticker: string) => shown.push(['+' + sticker])) as (sticker: string) => void;
  const hide = () => {
    displayed = false;
    dropdown.dispatchEvent('closed');
  };

  return {onList, onSticker, shown, hide};
}

// * the first: something taken out while the panel was open; the second: a sticker faved again since comes alone,
// * shown at once, with no list after it - the list shown before it must not take it back
test.each([
  [['C', 'B', 'A'], ['C']],
  [['A', 'B'], ['B']]
])('a list held back does not come back as the panel hides over a later one shown at once (%j, then %j)', (held, later) => {
  const {onList, shown, hide} = makeTab();
  onList(held, true);
  onList(later, false);
  expect(shown).toEqual([later]);

  hide();
  expect(shown).toEqual([later]);
});

test('of the lists held back the last shows as the panel hides, once', () => {
  const {onList, shown, hide} = makeTab();
  onList(['B', 'A'], true);
  onList(['A', 'B'], true);
  expect(shown).toEqual([]);

  hide();
  expect(shown).toEqual([['A', 'B']]);
});

test('the last list held back shows in its own place among the events held back', () => {
  const {onList, onSticker, shown, hide} = makeTab();
  onList(['B', 'A'], true);
  onSticker('A');
  // * A taken out since: its list is no shorter than the panel, which took A out at once
  onList(['B'], true);

  hide();
  expect(shown).toEqual([['+A'], ['B']]);
});
