// @vitest-environment ./src/tests/domEnv.ts
import {createRoot} from 'solid-js';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import EventListenerBase from '@helpers/eventListenerBase';
import noop from '@helpers/noop';
import pause from '@helpers/schedulers/pause';
import deferred from '@/tests/helpers/deferred';
import makeStickerSet from '@/tests/mocks/stickerSet';
import '@helpers/peerIdPolyfill';
import rootScope from '@lib/rootScope';

vi.mock('@lib/apiManagerProxy', () => ({default: {
  addEventListener: noop,
  getState: async() => ({}),
  isPremiumFeaturesHidden: () => false
}}));
// Mock EmojiTab here because it extends the base class under test and the base class's imports lead back to it.
vi.mock('@components/emoticonsDropdown/tabs/emoji', () => ({default: class {}}));
vi.mock('@components/mediaPeek', () => ({default: () => {}}));
vi.mock('@helpers/dom/createStickersContextMenu', () => ({default: () => {}}));
vi.mock('@components/emoticonsDropdown/search', () => ({default: () => {}}));
vi.mock('@components/wrappers/stickerSetThumb', () => ({default: () => {}}));
vi.mock('@components/emoticonsDropdown/tabs/SuperStickerRenderer', () => ({default: class {
  destroy = noop;
}}));
vi.mock('@components/gifsMasonry', () => ({default: class {
  lazyLoadQueue = {};
  processInvisibleDiv = noop;
  addBatch = noop;
  update = noop;
  clear = noop;
}}));

let EmoticonsTabC: typeof import('@components/emoticonsDropdown/tab').default;
let GifsTab: typeof import('@components/emoticonsDropdown/tabs/gifs').default;

beforeAll(async() => {
  // * the panel's module pulls the animation intersector and the environment probes in, which want what jsdom has none of
  stubBrowserGlobals();
  ({default: EmoticonsTabC} = await import('@components/emoticonsDropdown/tab'));
  ({default: GifsTab} = await import('@components/emoticonsDropdown/tabs/gifs'));
}, 120e3);

afterEach(() => {
  vi.restoreAllMocks();
});

function makeTab() {
  const tab = new EmoticonsTabC({managers: {} as any, noMenu: true});
  const dropdown = new EventListenerBase<{closed: () => void}>();
  let displayed = true;
  Object.assign(dropdown, {isDisplayed: () => displayed});
  tab.emoticonsDropdown = dropdown as any;
  tab.init();

  const shown: string[][] = [];
  const onList = (tab as any).postponedLatestEvent((list: string[]) => shown.push(list)) as (list: string[], postpone: boolean) => void;
  const onSticker = (tab as any).postponedEvent((sticker: string) => shown.push(['+' + sticker])) as (sticker: string) => void;
  const hide = () => {
    displayed = false;
    dropdown.dispatchEvent('closed');
  };

  return {onList, onSticker, shown, hide};
}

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
  onList(['B'], true);

  hide();
  expect(shown).toEqual([['+A'], ['B']]);
});

test('the sticker panel measures installed packs before inserting them in server order', async() => {
  const {EmoticonsDropdown} = await import('@components/emoticonsDropdown');
  const {default: StickersTab} = await import('@components/emoticonsDropdown/tabs/stickers');
  const sets = [makeStickerSet('33'), makeStickerSet('22', {count: 6}), makeStickerSet('44')];
  const managers = {
    apiManager: {getLimit: async() => 5},
    appStickersManager: {
      getAllStickers: async() => ({sets}),
      getFavedStickersStickers: async() => [],
      getRecentStickersStickers: async() => [],
      getStickerSet: async() => ({documents: []})
    }
  };
  const {tab, packs, reads} = createRoot((dispose) => {
    const tab = new StickersTab(managers as any);
    const dropdown = new EmoticonsDropdown({tabsToRender: [tab]});
    const panel = dropdown.getElement();
    panel.querySelector('.tabs-container')!.prepend(tab.container);
    document.body.append(panel);
    onTestFinished(() => {
      dropdown.destroy();
      dispose();
    });
    vi.spyOn(dropdown, 'chatInput', 'get').mockReturnValue({chat: {peerId: 123}} as any);
    const packs = () => Array.from(tab.menu.querySelectorAll<HTMLElement>('.not-local'), (el) => tab.getCategoryByMenuTab(el)!);
    const reads: number[] = [];
    vi.spyOn(panel, 'offsetWidth', 'get').mockImplementation(() => {
      reads.push(packs().length);
      return 382;
    });
    tab.init();
    return {tab, packs, reads};
  });
  const sections = () => Array.from(
    tab.container.querySelectorAll<HTMLElement>('.emoticons-categories-container > .emoji-category'),
    (el) => tab.getCategoryByContainer(el)!.id
  );
  await vi.waitUntil(() => packs().length === sets.length);
  expect(packs().map((pack) => pack.id)).toEqual(['33', '22', '44']);
  expect(sections()).toEqual(['33', '22', '44']);
  expect(packs().map((pack) => pack.elements.items.style.minHeight)).toEqual(['72px', '148px', '72px']);
  expect(reads.filter((count) => count > 0 && count < sets.length)).toEqual([]);

  rootScope.dispatchEventSingle('stickers_installed', makeStickerSet('55'));
  expect(packs().map((pack) => pack.id)).toEqual(['55', '33', '22', '44']);
  expect(sections()).toEqual(['55', '33', '22', '44']);
}, 120e3);

describe('the GIF tab, when the saved GIFs could not be had', () => {
  let tab: InstanceType<typeof GifsTab> | undefined;
  const openTab = (getGifs: () => Promise<never>) => {
    const current = new GifsTab({managers: {appGifsManager: {getGifs}} as any});
    tab = current;
    current.emoticonsDropdown = Object.assign(new EventListenerBase(), {
      onMediaClick: noop,
      addLazyLoadQueueRepeat: noop,
      isDisplayed: () => true
    }) as any;
    current.init();
    return current;
  };

  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(noop);
  });

  afterEach(() => {
    tab?.destroy();
    tab = undefined;
  });

  test('takes its spinner away, and says why', async() => {
    const gifs = deferred<never>();
    const current = openTab(() => gifs.promise);
    expect(current.content.querySelector('.preloader')).not.toBeNull();

    gifs.reject({type: 'FLOOD_WAIT_5'});
    await pause(0);
    expect(current.content.querySelector('.preloader')).toBeNull();
    expect(console.error).toHaveBeenCalledTimes(1);
  });

  test('says nothing of GIFs dropped by an account switched away from, and takes its spinner away', async() => {
    const current = openTab(() => Promise.reject({type: 'MIDDLEWARE'}));
    await pause(0);

    expect(current.content.querySelector('.preloader')).toBeNull();
    expect(console.error).not.toHaveBeenCalled();
  });
});
