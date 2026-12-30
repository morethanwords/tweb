// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/richTextDom';
import {describe, expect, test, vi} from 'vitest';
import {MessageEntity} from '@layer';
import {getMiddleware} from '@helpers/middleware';
import wrapMessageEntities from '@lib/richTextProcessor/wrapMessageEntities';
import wrapRichText, {makeQuoteCollapsable} from '@lib/richTextProcessor/wrapRichText';
import {emitResize} from '@/tests/mocks/resizeObserver';
import deferred from '@/tests/helpers/deferred';
import sequentialDom from '@helpers/sequentialDom';
import type {CodeHighlight} from '@/codeHighlighter';

vi.mock('@lib/apiManagerProxy', () => ({default: {addEventListener: () => {}, getState: () => Promise.resolve({})}}));

const codeMocks = vi.hoisted(() => ({highlightCode: vi.fn()}));
vi.mock('@/codeLanguages', () => ({
  resolveCodeLanguage: (language: string) => language === 'ts' ? {name: 'TypeScript'} : undefined,
  highlightCode: codeMocks.highlightCode
}));


function wrapTag(text: string, type: 'messageEntityHashtag' | 'messageEntityCashtag') {
  const entities: MessageEntity[] = [{_: type, offset: 0, length: text.length}];
  const anchor = wrapRichText(text, {entities}).querySelector('a.anchor-hashtag');
  if(!anchor) throw new Error(`Expected anchor-hashtag for ${text}`);
  return anchor;
}

describe('wrapRichText tags', () => {
  test('keeps the incoming hashtag and leaves the order number alone', () => {
    const text = 'Заказ #123 принят. #配送';
    const {totalEntities} = wrapMessageEntities(text, [{_: 'messageEntityHashtag', offset: text.indexOf('#配送'), length: 3}]);
    const fragment = wrapRichText(text, {entities: totalEntities});
    expect([...fragment.querySelectorAll('a.anchor-hashtag')].map((link) => link.textContent)).toEqual(['#配送']);
  });

  test('only links the time within punctuation and within the video duration', () => {
    const text = '[1:30] Разбор\nФинал в 2:10. (3:01)';
    const fragment = wrapRichText(text, {maxMediaTimestamp: 180});
    const links = fragment.querySelectorAll<HTMLAnchorElement>('a.timestamp');
    expect([...links].map((link) => [link.textContent, link.dataset.timestamp])).toEqual([['1:30', '90'], ['2:10', '130']]);
  });

  test('wraps chat-specific hashtags', () => {
    const anchor = wrapTag('#news@telegram', 'messageEntityHashtag');

    expect(anchor.textContent).toBe('#news@telegram');
    expect(anchor.getAttribute('href')).toBe('tg://search_hashtag?hashtag=news%40telegram');
    expect(anchor.getAttribute('onclick')).toBe('searchByHashtag(this)');
  });

  test('wraps chat-specific cashtags without losing the dollar prefix', () => {
    const anchor = wrapTag('$TON@telegram', 'messageEntityCashtag');

    expect(anchor.textContent).toBe('$TON@telegram');
    expect(anchor.getAttribute('href')).toBe('tg://search_hashtag?hashtag=%24TON%40telegram');
    expect(anchor.getAttribute('onclick')).toBe('searchByHashtag(this)');
  });

  test('skips streamed highlighting and rejects stale async highlight results', async() => {
    const entity: MessageEntity.messageEntityPre = {
      _: 'messageEntityPre',
      offset: 0,
      length: 7,
      language: 'ts'
    };

    wrapRichText('const x', {entities: [entity], noCodeHighlight: true});
    expect(codeMocks.highlightCode).not.toHaveBeenCalled();

    const highlight = deferred<CodeHighlight>();
    codeMocks.highlightCode.mockReturnValueOnce(highlight.promise);
    const middlewareHelper = getMiddleware();
    const fragment = wrapRichText('const x', {
      entities: [entity],
      middleware: middlewareHelper.get()
    });
    const code = fragment.querySelector('code');
    if(!code) throw new Error('Expected code element');
    expect(code.textContent).toBe('const x');

    middlewareHelper.destroy();
    highlight.resolve({html: '<b>stale</b>', language: 'TypeScript'});
    await Promise.resolve();
    await Promise.resolve();
    expect(code.innerHTML).toBe('const x');
  });
});


describe('wrapRichText blockquote line boundaries', () => {
  test.each([false, true])('keeps the line break before the middle quote only in a message (draft=%s)', (wrappingDraft) => {
    const fragment = wrapRichText('123123\n123123\n123123', {wrappingDraft, entities: [
      {_: 'messageEntityLinebreak', offset: 6, length: 1},
      {_: 'messageEntityBlockquote', pFlags: {}, offset: 7, length: 6},
      {_: 'messageEntityLinebreak', offset: 13, length: 1}
    ]});
    expect(fragment.firstChild?.textContent).toBe(wrappingDraft ? '123123' : '123123\n');
    expect(fragment.lastChild?.textContent).toBe('123123');
    expect(fragment.querySelector(wrappingDraft ? '[data-markup="markup-quote"]' : 'blockquote')?.textContent).toBe('123123');
  });

  test('preserves the separators when block formatting is disabled', () => {
    const text = '123123\n123123\n123123';
    const fragment = wrapRichText(text, {noTextFormat: true, entities: [
      {_: 'messageEntityLinebreak', offset: 6, length: 1},
      {_: 'messageEntityBlockquote', pFlags: {}, offset: 7, length: 6},
      {_: 'messageEntityLinebreak', offset: 13, length: 1}
    ]});
    expect(fragment.textContent).toBe(text);
    expect(fragment.querySelector('blockquote')).toBeNull();
  });

  test('preserves additional authored blank lines around a quote', () => {
    const fragment = wrapRichText('first\n\nquote\n\nlast', {entities: [
      {_: 'messageEntityLinebreak', offset: 5, length: 1},
      {_: 'messageEntityLinebreak', offset: 6, length: 1},
      {_: 'messageEntityBlockquote', pFlags: {}, offset: 7, length: 5},
      {_: 'messageEntityLinebreak', offset: 12, length: 1},
      {_: 'messageEntityLinebreak', offset: 13, length: 1}
    ]});
    expect([...fragment.childNodes].filter(node => node.nodeType === Node.TEXT_NODE).map(node => node.textContent).join('')).toBe('first\n\n\nlast');
  });
});

describe('wrapRichText quotes', () => {
  test('draws a collapsed quote in full for a text that has no middleware', () => {
    const text = 'quoted text';
    const entities: MessageEntity[] = [{_: 'messageEntityBlockquote', offset: 0, length: text.length, pFlags: {collapsed: true}}];

    let wrapped!: ReturnType<typeof wrapRichText>;
    expect(() => wrapped = wrapRichText(text, {entities})).not.toThrow();
    expect(wrapped.querySelector('blockquote.quote-block')?.textContent).toBe(text);
    expect(wrapped.querySelector('.quote-like-collapse')).toBeNull();
  });
});

describe('a collapsable quote', () => {
  // * a quote of 60 px with its content, as tall as `scrollHeight` says
  const mountQuote = (scrollHeight: () => number) => {
    const quote = document.createElement('blockquote');
    const content = document.createElement('div');
    quote.append(content);
    document.body.append(quote);
    Object.defineProperty(quote, 'scrollHeight', {get: scrollHeight});
    const stop = makeQuoteCollapsable(quote, content);
    emitResize(quote, {contentRect: {top: 0, bottom: 60, height: 60}});
    return {quote, content, stop: () => (stop(), quote.remove())};
  };

  test('is measured again as its content grows, though the quote held to its height keeps its size', async() => {
    let scrollHeight = 60;
    const {quote, content, stop} = mountQuote(() => scrollHeight);
    await Promise.resolve();
    expect(quote.classList.contains('is-truncated')).toBe(false);

    // * a streamed block: the content is taller than the quote shows, and the quote now folds — in the next frame
    scrollHeight = 90;
    emitResize(content);
    await Promise.resolve();
    expect(quote.classList.contains('is-truncated')).toBe(false);
    await sequentialDom.mutate();
    expect(quote.classList.contains('is-truncated')).toBe(true);
    expect(quote.style.getPropertyValue('--quote-max-height')).toBe('90px');
    stop();
  });
});
