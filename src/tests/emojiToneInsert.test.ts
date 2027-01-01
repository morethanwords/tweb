// @vitest-environment ./src/tests/domEnv.ts
import {stubComponentGlobals} from '@/tests/helpers/browserGlobals';
import lastItem from '@helpers/array/lastItem';
import {simulateClickEvent} from '@helpers/dom/clickEvent';

vi.mock('@lib/apiManagerProxy', () => ({default: {addEventListener() {}, getState: async() => ({})}}));
vi.mock('@components/emoticonsDropdown', () => ({default: {}, EmoticonsDropdown: class {}}));
vi.mock('@components/mediaPeek', () => ({default: () => {}}));
vi.mock('@components/popups/stickers', () => ({default: () => {}}));
vi.mock('@helpers/dom/createStickersContextMenu', () => ({default: () => {}}));
vi.mock('@components/emoticonsDropdown/tabs/stickers', () => ({default: class {}}));
vi.mock('@components/emoticonsDropdown/tabs/SuperStickerRenderer', () => ({default: class {}}));
vi.mock('@components/wrappers/stickerSetThumb', () => ({default: () => {}}));
vi.mock('@environment/emojiSupport', () => ({default: false}));

test('the tone chosen for an emoji is put in at once, and is the one of a found emoji too', async() => {
  stubComponentGlobals();
  const {default: EmojiTab} = await import('@components/emoticonsDropdown/tabs/emoji');
  const {EmoticonsTabStyles} = await import('@components/emoticonsDropdown/category');
  const saved = vi.fn();
  const inserted: string[] = [];
  const tab = new EmojiTab({
    managers: {appEmojiManager: {saveEmojiVariant: saved}} as any,
    noPacks: true,
    noSearch: true,
    onClick: ({emoji}) => inserted.push(emoji)
  });
  const [recent, found] = [0, 1].map(() => {
    const category = tab.createCategory({styles: EmoticonsTabStyles.Emoji!});
    tab.addEmojiToCategory({category, emoji: {emoji: '👍'}, batch: true});
    tab._onCategoryVisibility(category, true);
    tab.content.append(category.elements.container);
    return category;
  });
  tab['categoriesMap'].set(recent.elements.container, recent);
  tab['searchCategories'].add(found);
  document.body.append(tab.container);

  const choose = (target: HTMLElement, tone: number) => {
    target.addEventListener('contextmenu', (event) => tab['onContextMenu'](event)?.onMenuOpen(target), {once: true});
    target.dispatchEvent(new MouseEvent('contextmenu', {bubbles: true, cancelable: true}));
    simulateClickEvent(lastItem([...document.querySelectorAll<HTMLElement>('.emoji-tone-picker')])!.querySelectorAll<HTMLElement>('.emoji-tone-picker-button')[tone]);
  };
  const elements = [recent, found].map(({items}) => items[0].element);
  choose(elements[0], 3);
  expect(inserted).toEqual(['👍🏽']);
  choose(elements[1], 1);
  expect(inserted).toEqual(['👍🏽', '👍🏻']);
  expect(saved.mock.calls).toEqual([['👍', 3], ['👍', 1]]);
  expect(elements.map(({dataset}) => dataset.emoji)).toEqual(['👍🏻', '👍🏻']);
}, 120_000);
