/*
 * A count handed to a pluralized string as formatted text ("1.5K", "12.50", "1 234") picks the plural form of the
 * number it stands for, not of the digits left once everything else is stripped.
 */

import numberThousandSplitter from '@helpers/number/numberThousandSplitter';
import I18n from '@lib/langPack';
import commonStateStorage from '@lib/commonStateStorage';
import rootScope from '@lib/rootScope';
import type {LangPackDifference} from '@layer';

const KEY = 'PluralCountTest' as any;

function pack(): LangPackDifference {
  return {
    _: 'langPackDifference',
    lang_code: 'ru',
    from_version: 0,
    version: 1,
    strings: [
      {_: 'langPackStringPluralized', key: KEY, one_value: 'ONE', few_value: 'FEW', many_value: 'MANY', other_value: 'OTHER'} as any
    ]
  };
}

describe('plural form of a formatted count', () => {
  beforeAll(async() => {
    vi.spyOn(rootScope, 'dispatchEvent').mockImplementation(() => {});
    vi.spyOn(commonStateStorage, 'get').mockResolvedValueOnce(pack() as any);
    await I18n.getCacheLangPackAndApply();
  });

  const form = (count: number | string) => I18n.format(KEY, true, [count]);

  test('a number and its plain digits', () => {
    expect(form(1)).toBe('ONE');
    expect(form('21')).toBe('ONE');
    expect(form('3')).toBe('FEW');
  });

  test('digits split into groups are one number', () => {
    expect(form(numberThousandSplitter(21001))).toBe('ONE');
    expect(form('12,000')).toBe('MANY');
  });

  test('a shortened count means what it says', () => {
    expect(form('1K')).toBe('MANY');
    expect(form('-1K')).toBe('MANY');
    expect(form('2.1M')).toBe('MANY');
  });

  test('a fraction is not read as a whole number of its digits', () => {
    expect(form('1.50')).toBe('OTHER');
    // * the digits shown after the point count: "51.00" is not "one"
    expect(form('51.00')).toBe('OTHER');
    expect(form(51)).toBe('ONE');
    // * a scale does not bring fractions in
    expect(form('8.05T')).toBe('MANY');
  });
});
