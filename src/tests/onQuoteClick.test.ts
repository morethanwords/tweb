// @vitest-environment ./src/tests/domEnv.ts
import onQuoteClick, {OWN_PRESS_CLASS, keepFoldCutControlsInert} from '@helpers/dom/onQuoteClick';
import styles from '@components/instantViewStyles';
import {RICH_TEXT_BUTTON_ATTRIBUTE} from '@lib/richTextProcessor/richTextButtons';

const copyFromElement = vi.hoisted(() => vi.fn());
vi.mock('@helpers/dom/copyFromElement', () => ({default: copyFromElement}));
vi.mock('@components/toast', () => ({toastNew: vi.fn()}));

function makeQuote(state: 'is-truncated' | 'is-expanded') {
  const quote = document.createElement('blockquote');
  quote.className = `quote-like-collapsable ${state}`;
  quote.innerHTML = 'text <span class="plain">around</span> <a href="https://example.com/" target="_blank"><b>a link</b></a>';
  // * the quote's box, 60 px tall at its fold (the layout is the browser's: e2e)
  quote.getBoundingClientRect = () => new DOMRect(0, 0, 300, 60);
  document.body.append(quote);
  return quote;
}

// * lines of `element` below the fold of a quote of `makeQuote`
const below = <T extends Element>(element: T, top = 80, height = 20) => {
  element.getClientRects = () => [new DOMRect(0, top, 100, height)] as unknown as DOMRectList;
  return element;
};

// * the inert controls are counted again on the mutation records of a fold
const mutationRecords = () => Promise.resolve();

function press(quote: HTMLElement, target: Element) {
  let handled!: boolean;
  const event = new MouseEvent('click', {bubbles: true, cancelable: true});
  quote.addEventListener('click', (e) => handled = onQuoteClick(e, quote), {once: true});
  target.dispatchEvent(event);
  return {handled, prevented: event.defaultPrevented};
}

afterEach(() => {
  document.body.textContent = '';
});

test.each(['is-truncated', 'is-expanded'] as const)('a link in a quote that %s opens and leaves the quote as it is', (state) => {
  const quote = makeQuote(state);
  expect(press(quote, quote.querySelector('b')!)).toEqual({handled: false, prevented: false});
  expect(quote.classList.contains(state)).toBe(true);
});

test('a press on the quote\'s text folds and unfolds it', () => {
  const quote = makeQuote('is-truncated');
  expect(press(quote, quote.querySelector('.plain')!)).toEqual({handled: true, prevented: true});
  expect(quote.classList.contains('is-expanded')).toBe(true);
  expect(press(quote, quote.querySelector('.plain')!).handled).toBe(true);
  expect(quote.classList.contains('is-truncated')).toBe(true);
});

describe('a link the fold of a folded quote cuts', () => {
  // the link's lines, its second line below the fold
  function cutLink(quote: HTMLElement) {
    const link = quote.querySelector('a')!;
    link.getClientRects = () => [new DOMRect(10, 40, 280, 20), new DOMRect(0, 60, 120, 20)] as unknown as DOMRectList;
    return link;
  }

  function pressWith(quote: HTMLElement, target: Element, type: 'click' | 'mousedown', button = 0) {
    let handled!: boolean;
    const event = new MouseEvent(type, {bubbles: true, cancelable: true, button});
    quote.addEventListener(type, (e) => handled = onQuoteClick(e, quote), {once: true});
    target.dispatchEvent(event);
    return {handled, prevented: event.defaultPrevented};
  }

  test('unfolds the quote at a press instead of opening', () => {
    const quote = makeQuote('is-truncated');
    expect(pressWith(quote, cutLink(quote).querySelector('b')!, 'click')).toEqual({handled: true, prevented: true});
    expect(quote.classList.contains('is-expanded')).toBe(true);
  });

  test('opens in a quote that is unfolding, which it does not fold again', () => {
    const quote = makeQuote('is-expanded');
    quote.classList.add('is-truncated');
    expect(pressWith(quote, cutLink(quote), 'click')).toEqual({handled: false, prevented: false});
    expect(quote.classList.contains('is-expanded')).toBe(true);
  });

  test('is left to the browser by a button other than the primary one', () => {
    const quote = makeQuote('is-truncated');
    expect(pressWith(quote, cutLink(quote), 'mousedown', 1)).toEqual({handled: false, prevented: false});
    expect(quote.classList.contains('is-truncated')).toBe(true);
  });
});

describe('code in a quote: of a caption, a translation, an ordinary post in News', () => {
  const makeCodeQuote = (state: Parameters<typeof makeQuote>[0]) => {
    const quote = makeQuote(state);
    quote.innerHTML = '<code class="monospace-text">npm i</code>';
    return {quote, code: quote.querySelector('code')!};
  };
  beforeEach(() => copyFromElement.mockClear());

  test.each(['is-truncated', 'is-expanded'] as const)('is copied, and leaves a quote that %s as it is', (state) => {
    const {quote, code} = makeCodeQuote(state);
    expect(press(quote, code)).toEqual({handled: true, prevented: true});
    expect(copyFromElement).toHaveBeenCalledExactlyOnceWith(code);
    expect(quote.classList.contains(state)).toBe(true);
  });

  test('is not copied from a protected message', () => {
    const {quote, code} = makeCodeQuote('is-truncated');
    const post = document.createElement('article');
    post.className = 'no-forwards';
    document.body.append(post);
    post.append(quote);
    expect(press(quote, code)).toEqual({handled: false, prevented: false});
    expect(copyFromElement).not.toHaveBeenCalled();
  });

  test('is not copied by the press that ends its selection', () => {
    const {quote, code} = makeCodeQuote('is-expanded');
    window.getSelection()!.selectAllChildren(code);
    expect(press(quote, code)).toEqual({handled: false, prevented: false});
    expect(copyFromElement).not.toHaveBeenCalled();
    window.getSelection()!.removeAllRanges();
  });
});

test('code in a quote of a page is copied by the page, and leaves the quote as it is', () => {
  const quote = makeQuote('is-expanded');
  quote.innerHTML = '<pre class="code"><div class="code-header"><span class="code-header-name">JS</span></div><code class="code-code">x</code></pre>';
  const page = document.createElement('div');
  page.className = styles.InstantView;
  document.body.append(page);
  page.append(quote);
  copyFromElement.mockClear();
  expect(press(quote, quote.querySelector('.code-header-name')!)).toEqual({handled: false, prevented: false});
  expect(copyFromElement).not.toHaveBeenCalled();
  expect(quote.classList.contains('is-expanded')).toBe(true);
});

test('a control in a quote acts as itself: a button, media that takes its own press', () => {
  const quote = makeQuote('is-expanded');
  quote.insertAdjacentHTML('beforeend', '<button class="action">Press</button>' +
    `<div class="${OWN_PRESS_CLASS}"><div class="audio"><div class="audio-toggle"></div></div></div>`);
  for(const selector of ['.action', '.audio-toggle']) {
    expect(press(quote, quote.querySelector(selector)!)).toEqual({handled: false, prevented: false});
    expect(quote.classList.contains('is-expanded')).toBe(true);
  }
});

test('the controls a folded quote cuts are inert until it unfolds, frames too', async() => {
  const quote = makeQuote('is-truncated');
  const frame = below(document.createElement('iframe'));
  const button = below(document.createElement('button'));
  quote.append(frame, button);
  const stop = keepFoldCutControlsInert(quote);
  expect([frame.inert, button.inert]).toEqual([true, true]);

  quote.classList.replace('is-truncated', 'is-expanded');
  await mutationRecords();
  expect([frame.inert, button.inert]).toEqual([false, false]);
  stop();
});

test('a control of a quote in a folded quote is let go once the outer one unfolds, whichever keeper made it inert', async() => {
  const outer = makeQuote('is-truncated');
  const inner = document.createElement('blockquote');
  inner.className = 'quote-like-collapsable';
  const button = below(document.createElement('button'));
  inner.append(button);
  outer.append(inner);
  inner.getBoundingClientRect = () => new DOMRect(0, 40, 300, 60);
  const stopInner = keepFoldCutControlsInert(inner);
  const stopOuter = keepFoldCutControlsInert(outer);
  expect(button.inert).toBe(true);

  outer.classList.replace('is-truncated', 'is-expanded');
  await mutationRecords();
  expect(button.inert).toBe(false);
  stopInner();
  stopOuter();
});

test('focus reaching what a fold cuts unfolds the quote: a scrollable block, anything focusable', () => {
  const quote = makeQuote('is-truncated');
  const table = below(document.createElement('div'), 50, 100);
  quote.append(table);
  const stop = keepFoldCutControlsInert(quote);
  table.dispatchEvent(new FocusEvent('focusin', {bubbles: true}));
  expect(quote.classList.contains('is-expanded')).toBe(true);
  stop();
});

test('a disabled link-styled button is its label: a press on it folds the quote as on its text', () => {
  const quote = makeQuote('is-expanded');
  const label = document.createElement('span');
  label.setAttribute(RICH_TEXT_BUTTON_ATTRIBUTE, '');
  label.textContent = 'Soon';
  quote.append(label);
  expect(press(quote, label).handled).toBe(true);
  expect(quote.classList.contains('is-truncated')).toBe(true);
});

test('a press on a hidden spoiler in a quote reveals it, and leaves the quote as it is', () => {
  const quote = makeQuote('is-expanded');
  quote.classList.add('spoilers-container');
  const spoiler = document.createElement('span');
  spoiler.className = 'spoiler';
  spoiler.textContent = 'secret';
  quote.append(spoiler);
  const overlay = document.createElement('canvas');
  overlay.className = 'message-spoiler-overlay__canvas';
  quote.append(overlay);
  expect(press(quote, spoiler).handled).toBe(false);
  expect(quote.classList.contains('is-expanded')).toBe(true);
});

test('media a fold cuts act as themselves: a map, a link, opens', () => {
  const quote = makeQuote('is-truncated');
  const map = below(document.createElement('a'), 40, 100);
  map.href = 'https://maps.example/';
  map.className = OWN_PRESS_CLASS;
  quote.append(map);
  expect(press(quote, map)).toEqual({handled: false, prevented: false});
  expect(quote.classList.contains('is-truncated')).toBe(true);
});
