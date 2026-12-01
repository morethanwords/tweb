import '@/tests/mocks/richTextDom';
import {afterEach, describe, expect, test, vi} from 'vitest';

vi.mock('@lib/apiManagerProxy', () => ({default: {addEventListener: () => {}, getState: () => Promise.resolve({})}}));

import setInnerHTML from '@helpers/dom/setInnerHTML';
import wrapMessageEntities from '@lib/richTextProcessor/wrapMessageEntities';
import wrapRichText from '@lib/richTextProcessor/wrapRichText';

const EMOJI = '☺'.repeat(8);

// For every child put into an element whose direction a `dir="auto"` decides - its own or the nearest one above it -
// Chromium looks through the whole content for its first letter again: emoji have no direction, so a text of them is
// searched to its end once per emoji. Content goes into such an element in one piece, or before it is `auto`
function watchInsertionsIntoAuto() {
  const intoAuto: Element[] = [];
  const decidedByAuto = (element: Element) => element.closest('[dir]')?.getAttribute('dir') === 'auto';
  for(const method of ['append', 'replaceChildren'] as const) {
    const original = Element.prototype[method];
    vi.spyOn(Element.prototype, method).mockImplementation(function(this: Element, ...nodes: (Node | string)[]) {
      const pieces = nodes.reduce((count, node) => count + (node instanceof DocumentFragment ? node.childNodes.length : 1), 0);
      const inOnePiece = pieces <= 1 && (method === 'replaceChildren' || !this.hasChildNodes());
      if(!inOnePiece && decidedByAuto(this)) intoAuto.push(this);
      return original.apply(this, nodes);
    });
  }

  return intoAuto;
}

function emojiFragment() {
  const fragment = document.createDocumentFragment();
  for(const emoji of EMOJI) {
    const span = document.createElement('span');
    span.append(emoji);
    fragment.append(span);
  }

  return fragment;
}

describe('content set into a text of its own direction', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  test('setInnerHTML puts the content in before the element is dir="auto"', () => {
    const element = document.createElement('div');
    const intoAuto = watchInsertionsIntoAuto();
    setInnerHTML(element, emojiFragment());

    expect(intoAuto).toEqual([]);
    expect(element.getAttribute('dir')).toBe('auto');
    expect(element.textContent).toBe(EMOJI);
  });

  test('setInnerHTML keeps an element below a dir="auto" one, or set before, out of the search', () => {
    const parent = document.createElement('div');
    const element = document.createElement('div');
    parent.setAttribute('dir', 'auto');
    parent.append(element);
    document.body.append(parent);

    // * the second time the element is dir="auto" itself from the first
    for(let i = 0; i < 2; ++i) {
      const intoAuto = watchInsertionsIntoAuto();
      setInnerHTML(element, emojiFragment());
      vi.restoreAllMocks();

      expect(intoAuto).toEqual([]);
      expect(element.getAttribute('dir')).toBe('auto');
      expect(element.children.length).toBe(EMOJI.length);
    }
  });

  test('setInnerHTML leaves the element dir="auto" whatever it is given', () => {
    const element = document.createElement('div');
    for(const html of ['text', '', undefined, document.createElement('span')]) {
      setInnerHTML(element, html);
      expect(element.getAttribute('dir')).toBe('auto');
    }
  });

  test('a quote is dir="auto" once its content is in', () => {
    const {message, totalEntities} = wrapMessageEntities(EMOJI, [{_: 'messageEntityBlockquote', offset: 0, length: EMOJI.length, pFlags: {}}]);
    expect(totalEntities.filter((entity) => entity._ === 'messageEntityEmoji').length).toBe(EMOJI.length);

    const intoAuto = watchInsertionsIntoAuto();
    const fragment = wrapRichText(message, {entities: totalEntities});
    const quote = fragment.querySelector('blockquote');
    expect(quote.getAttribute('dir')).toBe('auto');
    expect(quote.children.length).toBe(EMOJI.length);
    expect(intoAuto).toEqual([]);
  });
});
