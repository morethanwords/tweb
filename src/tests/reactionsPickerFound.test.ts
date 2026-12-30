// @vitest-environment ./src/tests/domEnv.ts
/*
 * What a picker with limits finds, typed or by a category. A standard emoji is a reaction only when the catalog has it
 * active, any custom one can be; a picker of custom emoji alone finds only those.
 */
import '@helpers/peerIdPolyfill';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import {getMiddleware} from '@helpers/middleware';
import deferred from '@/tests/helpers/deferred';
import type {EmojiGroup, Reaction, StickerSet} from '@layer';
import type EmojiTab from '@components/emoticonsDropdown/tabs/emoji';

const mocks = vi.hoisted(() => ({
  tab: undefined as any,
  search: undefined as any as {onValue: (value: string) => void, onGroup: (group?: any) => void}
}));

vi.mock('@lib/apiManagerProxy', () => ({default: {addEventListener: () => {}, getState: () => Promise.resolve({}), isPremiumFeaturesHidden: () => false}}));
// * without the app's state there is no animation level to read, and jsdom animates nothing: a result takes the last one's place at once
vi.mock('@helpers/liteMode', () => ({default: {isAvailable: () => false, getAnimationLevel: () => 0}}));
vi.mock('@helpers/solid/animations', () => ({default: (props: {children: any}) => () => props.children}));
vi.mock('@components/mediaPeek', () => ({default: () => {}}));
vi.mock('@helpers/dom/createStickersContextMenu', () => ({default: () => {}}));
vi.mock('@components/wrappers/stickerSetThumb', () => ({default: () => {}}));
vi.mock('@components/wrappers/sticker', () => ({default: () => {}}));
vi.mock('@components/chat/reaction', () => ({}));
vi.mock('@components/emoticonsDropdown', () => ({EmoticonsDropdown: class extends EventTarget {
  static menuOnClick = () => ({
    setActive: () => {},
    stickyIntersector: {observeStickyHeaderChanges: () => {}, disconnect: () => {}}
  });

  constructor({tabsToRender: [tab]}: {tabsToRender: EmojiTab[]}) {
    super();
    tab.emoticonsDropdown = this as any;
    mocks.tab = tab;
  }

  public getElement = () => document.createElement('div');
  public onButtonClick = () => {};
}}));
vi.mock('@components/emoticonsDropdown/bindDisposablePicker', () => ({default: () => {}}));
vi.mock('@components/emoticonsDropdown/tabs/SuperStickerRenderer', () => ({default: class {}}));
vi.mock('@components/emoticonsDropdown/tabs/stickers', () => ({default: class {}}));
vi.mock('@components/popups/stickers', () => ({default: () => {}}));
vi.mock('@components/emoticonsDropdown/groupSetSection', () => ({}));
vi.mock('@components/emoticonsDropdown/emojiTonePicker', () => ({default: () => {}}));
vi.mock('@components/emoticonsDropdown/search', () => ({default: (props: typeof mocks.search) => {
  mocks.search = props;
}}));
// * drawing the emoji needs the canvas and the workers: what is under test is which ones are in the grid
vi.mock('@lib/customEmoji/element', () => ({default: {create: (docId: DocId) => {
  return Object.assign(document.createElement('i'), {docId, clear: () => {}});
}}}));
vi.mock('@lib/customEmoji/renderer', () => ({CustomEmojiRendererElement: {create: () => {
  return Object.assign(document.createElement('b'), {add: () => {}, clearCanvas: () => {}, middlewareHelper: getMiddleware()});
}}}));

let ChatReactionsMenu: typeof import('@components/chat/reactionsMenu').ChatReactionsMenu;
let EmojiTabClass: typeof EmojiTab;

beforeAll(async() => {
  stubBrowserGlobals();
  (await import('@/tests/helpers/localLangPack')).installLocalStrings();
  ({ChatReactionsMenu} = await import('@components/chat/reactionsMenu'));
  ({default: EmojiTabClass} = await import('@components/emoticonsDropdown/tabs/emoji'));
}, 120e3);

const middlewareHelper = getMiddleware();

afterEach(() => {
  mocks.tab.destroy();
  middlewareHelper.clean();
  document.body.replaceChildren();
});

const makeManagers = (found: AppEmoji[]) => ({
  appEmojiManager: {
    prepareAndSearchEmojis: () => Promise.resolve(found),
    searchCustomEmoji: () => Promise.resolve({_: 'emojiList', document_id: ['7']})
  }
}) as any;

function openPicker(found: AppEmoji[] = [], managers = makeManagers(found)) {
  const menu = new ChatReactionsMenu({
    managers,
    type: 'horizontal',
    middleware: middlewareHelper.get(),
    onFinish: () => {}
  });
  Object.assign(menu, {
    noPacks: !managers.appReactionsManager,
    reactions: [],
    availableReactions: [
      {_: 'availableReaction', pFlags: {}, reaction: '👍'},
      {_: 'availableReaction', pFlags: {}, reaction: '❤'},
      {_: 'availableReaction', pFlags: {inactive: true}, reaction: '🎃'}
    ]
  });
  (menu as any).onMoreClick(new MouseEvent('click'));
  return showTab(mocks.tab);
}

function showTab(tab: EmojiTab) {
  // * there is no panel around the tab to measure
  tab.getContainerSize = () => ({width: 400, height: 0});
  document.body.append(tab.container);
  return () => Array.from(tab.container.querySelectorAll<HTMLElement>('.super-emoji')).map((element) => {
    return (element.firstElementChild as any)?.docId ?? element.dataset.emoji;
  });
}

test('a category offers the standard emoji that are reactions, and any custom one', async() => {
  const shown = openPicker();
  mocks.search.onGroup({_: 'emojiGroup', title: '', icon_emoji_id: '1', emoticons: ['👍', '🧦', '🎃']} satisfies EmojiGroup);
  await vi.waitFor(() => expect(shown()).not.toEqual([]));
  expect(shown()).toEqual(['7', '👍']);
});

test('the heart is found however it is written, and what is no reaction is not', async() => {
  const shown = openPicker([{docId: '1', emoji: '❤️'}, {emoji: '❤️'}, {emoji: '🧦'}, {emoji: '🎃'}]);
  mocks.search.onValue('❤️');
  await vi.waitFor(() => expect(shown()).not.toEqual([]));
  expect(shown()).toEqual(['1', '❤️']);
});

test.each([
  ['typed', () => mocks.search.onValue('sock'), ['1']],
  ['by a category', () => mocks.search.onGroup({_: 'emojiGroup', title: '', icon_emoji_id: '1', emoticons: ['🧦']}), ['7']]
])('a picker of custom emoji alone finds no standard ones, %s', async(_, find, expected) => {
  const managers = makeManagers([{docId: '1', emoji: '🧦'}, {emoji: '🧦'}]);
  mocks.tab = new EmojiTabClass({managers, noRegularEmoji: true, noPacks: true});
  const shown = showTab(mocks.tab);
  find();
  await vi.waitFor(() => expect(shown()).not.toEqual([]));
  expect(shown()).toEqual(expected);
});

test.each(['recent reactions', 'emoji pack'])('a picker destroyed while loading %s stops updating', async(pending) => {
  const {default: rootScope} = await import('@lib/rootScope');
  const recent = deferred<Reaction[]>();
  const pack = deferred<{documents: {id: string}[]}>();
  const set: StickerSet = {
    _: 'stickerSet', pFlags: {emojis: true}, title: 'Faces', short_name: 'faces', id: '101', access_hash: '42', count: 1, hash: 0
  };
  const getStickerSet = vi.fn(() => pack.promise);
  openPicker([], {
    appReactionsManager: {getRecentReactions: () => recent.promise},
    appEmojiManager: {getRecentEmojis: async() => [], getCustomEmojis: async() => ({sets: [set]})},
    appStickersManager: {getStickerSet}
  });
  const tab: EmojiTab = mocks.tab;
  const ready = tab.init();
  if(pending === 'recent reactions') tab.destroy();
  recent.resolve([]);
  await ready;
  if(pending === 'emoji pack') {
    expect(getStickerSet).toHaveBeenCalledOnce();
    tab.destroy();
  }
  pack.resolve({documents: [{id: '7'}]});
  await pack.promise;
  rootScope.dispatchEventSingle('stickers_installed', {...set, id: '102'});
  expect.soft(getStickerSet).toHaveBeenCalledTimes(pending === 'emoji pack' ? 1 : 0);
  expect(tab['categories'][set.id]?.items ?? []).toHaveLength(0);
});
