import {entityParts} from '@/tests/helpers/markdown';
import parseEntities from '@lib/richTextProcessor/parseEntities';
import wrapMessageEntities from '@lib/richTextProcessor/wrapMessageEntities';

const parsed = (text: string) => entityParts(text, parseEntities(text));

describe('parseEntities e-mail addresses', () => {
  test.each([
    'ivan@example.com',
    'ivan_petrov@example.com',
    '_ivan_petrov@example.com',
    'ivan.petrov@example.com',
    'press-office@example.com',
    'ivan+work@example.com',
    'Ivan.B_Petrov-2+work@mail.example.co.uk'
  ])('%s is one address, from its first character on', (address) => {
    expect(parsed(address)).toEqual([['messageEntityEmail', address]]);
    expect(parsed(`Write to ${address}.`)).toEqual([['messageEntityEmail', address]]);
  });

  test.each([
    ['Contact me...', 'john@example.com'],
    ['Contact me--', 'john@example.com'],
    ['mail...', 'ivan.petrov@example.com'],
    ['-', 'ivan.petrov@example.com'],
    ['Почта-', 'john@example.com'],
    ['Почта_', 'john@example.com'],
    ['ที่_', 'john@example.com'],
    ['联系', 'wang.li@example.com'],
    ['Información-', 'john@example.com'],
    ['Información-', 'john_@example.com'],
    ['Información_', 'ivan.petrov@example.com'],
    ['Écrivez-', 'john@example.com'],
    ['Información.', '1john@example.com'],
    ['Tiếng-Anh-', 'john@example.com'],
    ['×', 'ivan_petrov@example.com']
  ])('the name does not take what stands before it: %s%s', (before, address) => {
    expect(parsed(before + address)).toEqual([['messageEntityEmail', address]]);
  });

  test('an emoji before the name is no letter', () => {
    expect(parsed('✉️_ivan_petrov@example.com')).toContainEqual(['messageEntityEmail', '_ivan_petrov@example.com']);
  });

  test('a word joined on with one sign is a part of the name, as in tdesktop', () => {
    expect(parsed('Email-ivan@example.com')).toEqual([['messageEntityEmail', 'Email-ivan@example.com']]);
  });

  test('next to brackets, commas, text of another script and other entities', () => {
    expect(parsed('Почта:a.b@example.com (c_d@example.com),e-f@example.com @durov #new_tag https://example.com/g_h')).toEqual([
      ['messageEntityEmail', 'a.b@example.com'],
      ['messageEntityEmail', 'c_d@example.com'],
      ['messageEntityEmail', 'e-f@example.com'],
      ['messageEntityMention', '@durov'],
      ['messageEntityHashtag', '#new_tag'],
      ['messageEntityUrl', 'https://example.com/g_h']
    ]);
  });

  test('a mention right behind a site stays a mention', () => {
    expect(parsed('example.com@durov')).toEqual([['messageEntityUrl', 'example.com'], ['messageEntityMention', '@durov']]);
  });

  test.each([
    ['https://user:pass@example.com/', ['https://user:pass@example.com/']],
    ['https://evil.example@good.com/login', ['https://evil.example', 'good.com/login']],
    ['google.com@evil.com/path', ['google.com@evil.com/path']],
    ['ivan_petrov@https://example.com', ['https://example.com']]
  ])('links round an `@`: %s', (text, links) => {
    expect(parsed(text)).toEqual(links.map((link) => ['messageEntityUrl', link]));
  });

  test('a long run of `@` is read in well under a second', () => {
    const startTime = performance.now();
    expect(parsed('a@'.repeat(40000))).toEqual([]);
    expect(performance.now() - startTime).toBeLessThan(500);
  });
});

describe('an address in a message', () => {
  test.each([
    ['messageEntityEmail', '+work@example.com'],
    ['messageEntityUrl', '+work@acme.consulting'],
    ['messageEntityUrl', '+work@example.com/path']
  ] as const)('marked by the server from its plus on gets no link round that mark: %s %s', (_, marked) => {
    const text = 'Write to ivan.petrov' + marked;
    const {totalEntities} = wrapMessageEntities(text, [{_, offset: 20, length: marked.length}]);
    expect(entityParts(text, totalEntities)).toEqual([[_, marked]]);
  });

  test('not marked by the server is found whole', () => {
    const text = 'Write to ivan_petrov@example.com';
    expect(entityParts(text, wrapMessageEntities(text).totalEntities)).toEqual([['messageEntityEmail', 'ivan_petrov@example.com']]);
  });
});
