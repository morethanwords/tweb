// @vitest-environment ./src/tests/domEnv.ts
import {filterCountries} from '@components/countryInputField';
import I18n from '@lib/langPack';

vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));

const add = (iso2: string, name: string, default_name: string) => I18n.countriesList.push({_: 'help.country', pFlags: {}, iso2, name, default_name, country_codes: []});
const find = (value: string) => filterCountries(value).map(({iso2}) => iso2);

// the list is taken once, by the first search
beforeAll(() => {
  add('IT', 'İtalya', 'Italy');
  add('SE', 'İsveç', 'Sweden');
  add('DE', 'Almanya', 'Germany');
  add('AF', 'Əfqanıstan', 'Afghanistan');
  add('GB', 'Объединённое Королевство', 'United Kingdom');
});

test('a country is found by its name typed in small letters in Turkish', () => {
  expect(find('italya')).toEqual(['IT']);
  expect(find('isveç')).toEqual(['SE']);
  expect(find('İSVEÇ')).toEqual(['SE']);
});

test('a country is found by its name typed in capitals or in small letters', () => {
  expect(find('əfqan')).toEqual(['AF']);
  expect(find('ОБЪЕДИНЁННОЕ')).toEqual(['GB']);
});
