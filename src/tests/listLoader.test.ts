import ListLoader from '@helpers/listLoader';

type Item = {mid: number};

describe('ListLoader', () => {
  test('skips holes instead of passing them to processItem', async() => {
    const processed: number[] = [];
    const loader = new ListLoader<Item, Item>({
      loadCount: 10,
      loadMore: async() => ({count: 3, items: [{mid: 1}, undefined, {mid: 3}]}),
      processItem: (item) => {
        processed.push(item.mid);
        return item;
      }
    });

    await loader.load(true);

    expect(processed).toEqual([1, 3]);
    expect(loader.next).toEqual([{mid: 1}, {mid: 3}]);
  });

  test('skips holes without processItem too', async() => {
    const loader = new ListLoader<Item, Item>({
      loadCount: 10,
      loadMore: async() => ({count: 2, items: [undefined, {mid: 2}]})
    });

    await loader.load(true);

    expect(loader.next).toEqual([{mid: 2}]);
  });

  test('a list that took the place of one still loading loads its own items', async() => {
    const answers: ((items: Item[]) => void)[] = [];
    const loader = new ListLoader<Item, Item>({
      loadCount: 1,
      loadMore: () => new Promise((resolve) => answers.push((items) => resolve({count: items.length, items})))
    });

    const lastList = loader.load(true);
    loader.reset();
    const list = loader.load(true);
    expect(answers.length).toBe(2);

    answers[0]([{mid: 1}]);
    await lastList;
    expect(loader.next).toEqual([]);
    // the load of this list is still the one under way
    expect(loader.load(true)).toBe(list);

    answers[1]([{mid: 2}]);
    await list;
    expect(loader.next).toEqual([{mid: 2}]);
  });
});
