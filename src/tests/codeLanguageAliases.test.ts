/*
 * A code block's language is the sender's word. One that names no language is drawn as an unknown one is: its code
 * as it is, under the header every block of an unknown language has - whatever the word, the names an object has
 * of its own (`constructor`, `__proto__`) included.
 */

import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';

vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));

let wrapRichText: typeof import('@lib/richTextProcessor/wrapRichText').default;
let CodeLanguageAliases: typeof import('@/codeLanguages').CodeLanguageAliases;

beforeAll(async() => {
  stubBrowserGlobals();
  wrapRichText = (await import('@lib/richTextProcessor/wrapRichText')).default;
  CodeLanguageAliases = (await import('@/codeLanguages')).CodeLanguageAliases;
});

function drawCode(code: string, language: string) {
  const container = document.createElement('div');
  container.append(wrapRichText(code, {entities: [{_: 'messageEntityPre', offset: 0, length: code.length, language}], noCodeHighlight: true}));
  return {
    header: container.querySelector('.code-header-name').textContent,
    code: container.querySelector('.code-code').textContent
  };
}

test.each(['constructor', '__proto__', 'toString', 'hasOwnProperty'])('the language %s names no language', (language) => {
  expect(CodeLanguageAliases[language]).toBeUndefined();
  expect(drawCode('let a = 1;', language)).toEqual(drawCode('let a = 1;', 'nosuchlang'));
});

test('a language\'s alias still names it', () => {
  expect(CodeLanguageAliases['js']).toBe('JavaScript');
  expect(drawCode('let a = 1;', 'js').header).toBe('JavaScript');
});
