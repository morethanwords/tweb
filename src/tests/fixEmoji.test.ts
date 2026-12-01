import type {MessageEntity} from '@layer';
import fixEmoji from '@lib/richTextProcessor/fixEmoji';

const covered = (text: string, entities: MessageEntity[]) => entities.map(({offset, length}) => text.slice(offset, offset + length));

// The rule: ❤, ♀ and ♂ without U+FE0F get one, and it belongs to the emoji before it — an entity
// holding the emoji holds it too, one starting after the emoji starts after it.
function fix(text: string, ...entities: [MessageEntity['_'], number, number][]) {
  const objects = entities.map(([_, offset, length]) => ({_, offset, length}) as MessageEntity);
  const fixed = fixEmoji(text, objects);
  return {text: fixed, covered: covered(fixed, objects)};
}

describe('fixEmoji', () => {
  test('a heart inside, at the end of, before and after an entity', () => {
    expect(fix('I❤you', ['messageEntityBold', 0, 5]).covered).toEqual(['I❤️you']);
    expect(fix('a❤', ['messageEntityBold', 0, 2]).covered).toEqual(['a❤️']);
    expect(fix('❤ab', ['messageEntityItalic', 1, 2]).covered).toEqual(['ab']);
    expect(fix('ab❤', ['messageEntityItalic', 0, 2]).covered).toEqual(['ab']);
  });

  test('hearts in a row each keep their own', () => {
    const {text, covered} = fix('a❤❤b♂',
      ['messageEntityBold', 0, 2],
      ['messageEntityItalic', 2, 1],
      ['messageEntityUnderline', 3, 1],
      ['messageEntitySpoiler', 0, 5]
    );
    expect(text).toBe('a❤️❤️b♂️');
    expect(covered).toEqual(['a❤️', '❤️', 'b', 'a❤️❤️b♂️']);
  });

  test('leaves an emoji that has its selector, and the text without entities', () => {
    expect(fix('❤️!', ['messageEntityBold', 0, 3]).covered).toEqual(['❤️!']);
    expect(fixEmoji('♀ and ♂')).toBe('♀️ and ♂️');
  });

  test('fixes thousands of hearts among thousands of entities at once', () => {
    // A message's paragraph: every heart moved every entity after it, one by one — seconds of the worker's time.
    const hearts = 32768, entities = 12000;
    const text = '❤'.repeat(hearts) + 'x'.repeat(entities);
    const objects = Array.from({length: entities}, (_, i) => ({_: 'messageEntityBold', offset: hearts + i, length: 1}) as MessageEntity);
    const startedAt = performance.now();
    const fixed = fixEmoji(text, objects);
    expect(performance.now() - startedAt).toBeLessThan(1000);
    expect(objects.every(({offset, length}) => fixed.slice(offset, offset + length) === 'x')).toBe(true);
  });
});

// The text's entities move with it as copies: the given ones are a caption's in a store (which drops writes) or kept
// to be wrapped again, and each wrap covers what it did.
describe('wrapMessageEntities', () => {
  const TEXT = '❤❤ see telegram.org';

  test('moves a store\'s entities along with the text', async() => {
    const {createStore} = await import('solid-js/store');
    const {default: wrapMessageEntities} = await import('@lib/richTextProcessor/wrapMessageEntities');
    const [story] = createStore({entities: [{_: 'messageEntityTextUrl', offset: 7, length: 12, url: 'https://telegram.org'}] as MessageEntity[]});

    const {message, totalEntities} = wrapMessageEntities(TEXT, story.entities);
    expect(covered(message, totalEntities.filter((entity) => entity._ === 'messageEntityTextUrl'))).toEqual(['telegram.org']);
  });

  test('covers the same text however many times the same entities are wrapped', async() => {
    const {default: wrapMessageEntities} = await import('@lib/richTextProcessor/wrapMessageEntities');
    const entities: MessageEntity[] = [{_: 'messageEntityBold', offset: 7, length: 12}];
    for(let i = 0; i < 2; ++i) {
      const wrapped = wrapMessageEntities(TEXT, entities);
      expect(covered(wrapped.message, wrapped.entities)).toEqual(['telegram.org']);
    }

    expect(entities[0].offset).toBe(7);
  });
});
