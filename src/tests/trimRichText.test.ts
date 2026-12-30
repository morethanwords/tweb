import {describe, expect, test} from 'vitest';
import trimRichText from '@lib/richTextProcessor/trimRichText';
import {MessageEntity} from '@layer';
import growth from '@/tests/helpers/growth';

function assertEntitiesInBounds(text: string, entities: MessageEntity[]) {
  for(const entity of entities) {
    expect(entity.offset, `offset >= 0 for ${entity._}`).toBeGreaterThanOrEqual(0);
    expect(entity.length, `length >= 0 for ${entity._}`).toBeGreaterThanOrEqual(0);
    expect(entity.offset! + entity.length!, `offset+length <= text.length for ${entity._}`).toBeLessThanOrEqual(text.length);
  }
}

describe('trimRichText', () => {
  test('entity fully inside trailing whitespace does not produce a negative length', () => {
    const {text, entities} = trimRichText('hi   ', [{_: 'messageEntityBold', offset: 3, length: 2}]);
    expect(text).toEqual('hi');
    assertEntitiesInBounds(text, entities);
    expect(entities).toHaveLength(0);
  });

  test('entity spanning the trailing boundary shrinks to the trimmed text', () => {
    const {text, entities} = trimRichText('word ', [{_: 'messageEntityBold', offset: 3, length: 2}]);
    expect(text).toEqual('word');
    assertEntitiesInBounds(text, entities);
    const bold = entities.find((e) => e._ === 'messageEntityBold');
    expect(bold).toBeTruthy();
    expect(bold!.offset).toEqual(3);
    expect(bold!.length).toEqual(1);
  });

  test('entity fully in range is left unchanged', () => {
    const {text, entities} = trimRichText('hello world', [{_: 'messageEntityBold', offset: 0, length: 5}]);
    expect(text).toEqual('hello world');
    assertEntitiesInBounds(text, entities);
    expect(entities[0]).toMatchObject({offset: 0, length: 5});
  });

  test('leading whitespace shifts entity offset and keeps it valid', () => {
    const {text, entities} = trimRichText('  hi', [{_: 'messageEntityBold', offset: 2, length: 2}]);
    expect(text).toEqual('hi');
    assertEntitiesInBounds(text, entities);
    expect(entities[0]).toMatchObject({offset: 0, length: 2});
  });

  test('trims up to a code block but leaves indentation inside it', () => {
    const pre: MessageEntity = {_: 'messageEntityPre', offset: 2, length: 6, language: 'python'};
    expect(trimRichText(' \n    go  ', [pre])).toEqual({text: '    go', entities: [{...pre, offset: 0}]});
  });

  test('keeps spaces from the start of inline code and trims the right edge', () => {
    const code: MessageEntity = {_: 'messageEntityCode', offset: 1, length: 5};
    expect(trimRichText('   go  ', [code])).toEqual({text: '  go', entities: [{...code, offset: 0, length: 4}]});
    expect(trimRichText('      ', [code])).toEqual({text: '', entities: []});
  });

  test('entity fully inside leading whitespace stays in bounds', () => {
    const {text, entities} = trimRichText('   hi', [{_: 'messageEntityBold', offset: 0, length: 2}]);
    expect(text).toEqual('hi');
    assertEntitiesInBounds(text, entities);
    expect(entities).toHaveLength(0);
  });

  test('entity spanning the leading boundary shrinks to the trimmed text', () => {
    const {text, entities} = trimRichText(' bold', [{_: 'messageEntityBold', offset: 0, length: 5}]);
    expect(text).toEqual('bold');
    assertEntitiesInBounds(text, entities);
    expect(entities[0]).toMatchObject({offset: 0, length: 4});
  });

  test('both ends trimmed with an entity surviving in the middle', () => {
    const {text, entities} = trimRichText('  abc  ', [{_: 'messageEntityBold', offset: 2, length: 3}]);
    expect(text).toEqual('abc');
    assertEntitiesInBounds(text, entities);
    expect(entities[0]).toMatchObject({offset: 0, length: 3});
  });

  test('a long run of spaces inside the text is read once over', () => {
    const trim = (text: string) => trimRichText(text, []);
    expect(growth(trim, (size) => 'a' + ' '.repeat(size) + 'b', 30000)).toBeLessThan(8);
  }, 60_000);
});
