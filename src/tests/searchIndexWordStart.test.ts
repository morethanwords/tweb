import SearchIndex from '@lib/searchIndex';

const createIndex = () => new SearchIndex<number>({clearBadChars: true, ignoreCase: true, latinize: true, includeTag: true});

const found = (text: string, query: string) => {
  const index = createIndex();
  index.indexObject(1, text);
  return index.search(query).has(1);
};

test('a word is found at the start of any word, after the same letters inside an earlier one', () => {
  expect(found('Hanna Anna', 'anna')).toBe(true);
  expect(found('Football Ball Club', 'ball')).toBe(true);
  expect(found('Football Ball Club', 'club ball')).toBe(true);
});

test('a word inside a word is still no match', () => {
  expect(found('Elena', 'lena')).toBe(false);
  expect(found('Football Club', 'ball')).toBe(false);
});

test('a name typed in the other keyboard layout is found by its first word too', () => {
  expect(found('Мама', 'vfvf')).toBe(true);
  expect(found('Привет Мир', 'vbh')).toBe(true);
  expect(found('Привет Мир', 'ghbdtn')).toBe(true);
});

test('a word that is not the last one of the query has to be a whole word, wherever it stands', () => {
  const index = new SearchIndex<number>({minChars: 2, fullWords: true});
  index.indexObject(1, 'category cat face');
  expect(index.search('cat face').has(1)).toBe(true);
  expect(index.search('cat fa').has(1)).toBe(true);
  expect(index.search('categ face').has(1)).toBe(false);
});
