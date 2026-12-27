import {describe, expect, it} from 'vitest';
import {readFileSync} from 'fs';
import walkSources from '@/tests/helpers/walkSources';

// Blink has one invalidation set for all the `:has()` rules of a page: a node put in or taken out anywhere inside an anchor
// restyles everything in it that any of them selects. Anchored on body, that was ~200 elements a node in a scrolled chat.
// Put a class on what the rule selects instead, or anchor the `:has()` low (a message, a row, a popup).
const ROOT_HAS = /(?<![\w.#&-])(?:html|body|:root|#page-chats|#main-columns)(?:[.#:[][^\s{}>+~,]*)?:has\(/;
const COMMENTS = /\/\*[\s\S]*?\*\/|\/\/.*/g;

describe(':has() anchored on the root of the page', () => {
  it('is recognized', () => {
    for(const selector of ['body:has(> .a) & {', 'html:where(.a11y) #main-columns:has(> .a.b) &', '.a, :root:has(.b)', 'html.is-touch:not(.b):has(.c)']) {
      expect(selector).toMatch(ROOT_HAS);
    }

    for(const selector of ['.popup-body:has(+ .a)', 'body .a:has(.b)', 'html.is-mobile .a:has(.b) .c', 'body.a &:has(.b)']) {
      expect(selector).not.toMatch(ROOT_HAS);
    }
  });

  it('is in no stylesheet', () => {
    const files = walkSources('src', [], /\.s?css$/);
    expect(files.length).toBeGreaterThan(100);
    expect(files.filter((file) => ROOT_HAS.test(readFileSync(file, 'utf8').replace(COMMENTS, '')))).toEqual([]);
  });
});
