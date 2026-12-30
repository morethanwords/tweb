import {describe, expect, test} from 'vitest';
import parseEntities from '@lib/richTextProcessor/parseEntities';
import parseMarkdown from '@lib/richTextProcessor/parseMarkdown';
import {sliceTextWithEntities} from '@lib/richTextProcessor/sliceTextWithEntities';
import {entityParts} from '@/tests/helpers/markdown';

// Vectors from TDLib test/message_entities.cpp.
describe('message entities', () => {
  test.each([
    ['нет@mention @abcdefghijklmnopqrstuvwxyz123456', [['messageEntityMention', '@abcdefghijklmnopqrstuvwxyz123456']]],
    ['Заказ #123 принят. #доставка', [['messageEntityHashtag', '#доставка']]],
    ['#123@telegram #123а@telegram $TON', [['messageEntityHashtag', '#123а@telegram'], ['messageEntityCashtag', '$TON']]],
    ['#test@abcdefghijabcdefghijabcdefghijabc', [['messageEntityHashtag', '#test@abcdefghijabcdefghijabcdefghijab']]],
    ['$ABCDEFGH $ABCDEFGHJ $ABCDEFGH1', [['messageEntityCashtag', '$ABCDEFGH']]],
    ['http://telegram.org/?asd=123#123.', [['messageEntityUrl', 'http://telegram.org/?asd=123#123']]],
    ['ТеСт.МоСкВач http://ÀТеСт.МоСкВач', [['messageEntityUrl', 'http://ÀТеСт.МоСкВач']]],
    ['(Something like http://foo.com/blah_blah_(Стакан_007))', [['messageEntityUrl', 'http://foo.com/blah_blah_(Стакан_007)']]],
    ['https://a.de[bc@c.com', [['messageEntityUrl', 'https://a.de'], ['messageEntityEmail', 'bc@c.com']]],
    ['https://a.de/[1:30]', [['messageEntityUrl', 'https://a.de/[1:30]']]],
    ['https://a.de/bc@c.com', [['messageEntityUrl', 'https://a.de/bc@c.com']]],
    ['https://bc:defg@c.com', [['messageEntityUrl', 'https://bc:defg@c.com']]]
  ] as const)('finds the complete spans in %s', (text, expected) => {
    expect(entityParts(text, parseEntities(text))).toEqual(expected);
  });

  test.each([
    ['[1:30] Финал в 2:10.', [['1:30', 90], ['2:10', 130]]],
    ['(0:00-1:10),1:20+ a1:30 1:40b', [['0:00', 0], ['1:10', 70], ['1:20', 80]]],
    ['1:1:01 1:1:1', [['1:1:01', 3661]]],
    ['1:1:59 1:1:-1 1:1:60', [['1:1:59', 3719]]],
    ['59:59 60:00', [['59:59', 3599], ['60:00', 3600]]],
    ['9999:59 99:59:59 99:60:59', [['9999:59', 599999], ['99:59:59', 359999]]]
  ] as const)('reads media timestamps in %s', (text, expected) => {
    const timestamps = parseEntities(text).map((entity) => [
      text.slice(entity.offset, entity.offset! + entity.length!),
      entity._ === 'messageEntityTimestamp' && entity.time
    ]);
    expect(timestamps).toEqual(expected);
  });

  test('only keeps the intact bank card when a slice cuts both neighbours', () => {
    // Web K gets card spans from the server, here taken from TDLib's three matches.
    const text = '4916-3385-0608-2832; 5280 9342 8317 1080 ;345936346788903';
    const cut = sliceTextWithEntities(text, [
      {_: 'messageEntityBankCard', offset: 0, length: 19},
      {_: 'messageEntityBankCard', offset: 21, length: 19},
      {_: 'messageEntityBankCard', offset: 42, length: 15}
    ], 5, text.length - 1);
    expect(entityParts(cut.text, cut.entities)).toEqual([['messageEntityBankCard', '5280 9342 8317 1080']]);
  });

  test('interleaves links and code using UTF-16 offsets', () => {
    const [text, entities] = parseMarkdown('🏟[🏟](t.me) `🏟` [🏟](t.me) `a`');
    expect(text).toBe('🏟🏟 🏟 🏟 a');
    expect(entities).toMatchObject([
      {_: 'messageEntityTextUrl', url: 't.me', offset: 2, length: 2},
      {_: 'messageEntityCode', offset: 5, length: 2},
      {_: 'messageEntityTextUrl', url: 't.me', offset: 8, length: 2},
      {_: 'messageEntityCode', offset: 11, length: 1}
    ]);
  });

  test('an existing mark blocks conflicting Markdown and moves with the text', () => {
    const [text, entities] = parseMarkdown('`a` __ab__', [{_: 'messageEntityBold', offset: 6, length: 3}]);
    expect(text).toBe('a __ab__');
    expect(entities).toMatchObject([
      {_: 'messageEntityCode', offset: 0, length: 1},
      {_: 'messageEntityBold', offset: 4, length: 3}
    ]);
  });
});
