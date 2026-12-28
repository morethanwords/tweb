import type {MessageEntity} from '@layer';
import combineSameEntities from '@lib/richTextProcessor/combineSameEntities';

const bold = (offset: number, length: number): MessageEntity => ({_: 'messageEntityBold', offset, length});
const italic = (offset: number, length: number): MessageEntity => ({_: 'messageEntityItalic', offset, length});
const link = (offset: number, length: number, url: string): MessageEntity => ({_: 'messageEntityTextUrl', offset, length, url});

const combined = (entities: MessageEntity[]) => {
  combineSameEntities(entities);
  return entities;
};

describe('entities of one kind that touch', () => {
  test('become one, however many there are and in whatever order', () => {
    expect(combined([bold(0, 2), bold(2, 3), bold(5, 1)])).toEqual([bold(0, 6)]);
    expect(combined([bold(5, 1), bold(0, 2), bold(2, 3)])).toEqual([bold(0, 6)]);
    expect(combined([bold(0, 2), italic(0, 4), bold(2, 2)])).toEqual([bold(0, 4), italic(0, 4)]);
  });

  test('stay apart with a gap between them, another kind or another address', () => {
    for(const entities of [
      [bold(0, 2), bold(3, 2)],
      [bold(0, 2), italic(2, 2)],
      [link(0, 2, 'https://a.com'), link(2, 2, 'https://b.com')],
      [{_: 'messageEntityCustomEmoji', offset: 0, length: 2, document_id: 1}, {_: 'messageEntityCustomEmoji', offset: 2, length: 2, document_id: 1}]
    ] as MessageEntity[][]) {
      expect(combined(structuredClone(entities))).toEqual(entities);
    }

    expect(combined([link(0, 2, 'https://a.com'), link(2, 2, 'https://a.com')])).toEqual([link(0, 4, 'https://a.com')]);
  });

  test('of many formatted words only those that touch are compared', () => {
    const count = 1000;
    let compared = 0;
    const entities = Array.from({length: count}, (_, i) => new Proxy(i % 2 ? bold(i * 11, 4) : italic(i * 11, 4), {
      get: (target, key) => {
        if(key === '_') ++compared;
        return Reflect.get(target, key);
      }
    }));
    combineSameEntities(entities);
    expect(entities.length).toBe(count);
    expect(compared).toBeLessThan(count * 10);
  });
});
