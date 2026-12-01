import SearchIndex from '@lib/searchIndex';

// * A word of a query finds a text that has a word starting with it, wherever that word stands (tdesktop
// * IndexedList::filtered: `name.startsWith(word)` over the name's words). The index took only the first place the
// * word came up in the text, so a word that also stood inside an earlier word was not found; and the text's second
// * half (the name as typed in the other keyboard layout, `processSearchText`) did not start a word.

// * the options of the chat list's and the contacts' indexes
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
  // * "Мама" typed with the English layout on
  expect(found('Мама', 'vfvf')).toBe(true);
  // * "Привет Мир": its second word was found that way already
  expect(found('Привет Мир', 'vbh')).toBe(true);
  expect(found('Привет Мир', 'ghbdtn')).toBe(true);
});

test('a word that is not the last one of the query has to be a whole word, wherever it stands', () => {
  // * the options of the emoji and sticker keyword indexes
  const index = new SearchIndex<number>({minChars: 2, fullWords: true});
  index.indexObject(1, 'category cat face');
  expect(index.search('cat face').has(1)).toBe(true);
  expect(index.search('cat fa').has(1)).toBe(true);
  expect(index.search('categ face').has(1)).toBe(false);
});
