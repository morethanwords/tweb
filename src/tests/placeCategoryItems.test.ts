import {describe, expect, it, vi} from 'vitest';
import placeCategoryItems, {CategoryItem} from '@components/emoticonsDropdown/placeCategoryItems';

const makeItem = (id: string): CategoryItem => {
  const element = document.createElement('div');
  element.dataset.id = id;
  return {element, document: {id}};
};

function createCategory(ids: string[]) {
  const container = document.createElement('div');
  const items = ids.map(makeItem);
  container.append(...items.map((item) => item.element));
  return {container, items};
}

// * the row as it stands: the items, and their elements in the container, which must say the same
function order({container, items}: ReturnType<typeof createCategory>) {
  const shown = Array.from(container.children).map((element) => (element as HTMLElement).dataset.id).join('');
  expect(items.map((item) => item.document.id).join('')).toBe(shown);
  return shown;
}

// * the faved and the recent stickers of the panel follow the list the manager sends (another device used or faved
// * a sticker, a fave put back): the row is to be that list, in its order
describe('a category put in the order of a list', () => {
  it.each([
    ['ABC', 'XABC'],
    ['ABCXDE', 'XABCDE'],
    ['ACD', 'ABCD'],
    ['ABCD', 'DCBA'],
    ['', 'AB'],
    ['ABC', 'ABC']
  ])('%s becomes %s', (before, after) => {
    const category = createCategory(before.split('').filter(Boolean));

    placeCategoryItems({
      ...category,
      documents: after.split('').map((id) => ({id})),
      make: (document) => makeItem('' + document.id)
    });

    expect(order(category)).toBe(after);
  });

  it('leaves an item that stands where it should, and makes only the new ones', () => {
    const category = createCategory(['A', 'B', 'C']);
    const [a, b, c] = category.items;
    const make = vi.fn((document: CategoryItem['document']) => makeItem('' + document.id));
    const onPlaced = vi.fn();

    placeCategoryItems({...category, documents: [{id: 'A'}, {id: 'X'}, {id: 'B'}, {id: 'C'}], make, onPlaced});

    expect(order(category)).toBe('AXBC');
    expect(make).toHaveBeenCalledTimes(1);
    expect(onPlaced.mock.calls.map(([item]) => item.document.id)).toEqual(['X']);
    expect(category.items[0]).toBe(a);
    expect(category.items[2]).toBe(b);
    expect(category.items[3]).toBe(c);
  });
});
