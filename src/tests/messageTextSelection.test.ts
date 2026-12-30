// @vitest-environment ./src/tests/domEnv.ts
import {beforeAll, beforeEach, describe, expect, it, vi} from 'vitest';
import '@helpers/peerIdPolyfill';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import {copySelection, selectRange} from '@/tests/helpers/copyEvent';
import {makeChannelPost} from '@/tests/helpers/newsPost';

vi.mock('@components/dotRenderer', () => ({default: {attachBluffTextSpoilerTarget: () => {}}}));
vi.mock('@lib/apiManagerProxy', () => ({
  default: {addEventListener: () => {}, getState: () => Promise.resolve({})}
}));

const html = `
  <style>.time, .reactions { user-select: none; }</style>
  <div class="bubbles">
    <div class="bubble" id="a"><div class="bubble-content">
      <div class="message spoilers-container">first line<br>second line<span class="time">12:00</span><div class="reactions">1</div></div>
    </div></div>
    <div class="bubble" id="b"><div class="bubble-content">
      <div class="message spoilers-container">other message</div>
    </div></div>
    <div class="bubble" id="c"><div class="bubble-content">
      <div class="message spoilers-container"><img class="emoji" alt="😀"><img class="emoji" alt="😎"></div>
    </div></div>
    <div class="bubble" id="d"><div class="bubble-content">
      <div class="message spoilers-container"><span class="custom-emoji" data-sticker-emoji="😀" data-doc-id="1"><canvas></canvas></span> after</div>
    </div></div>
    <div class="bubble" id="e"><div class="bubble-content">
      <div class="message spoilers-container"><div data-message-text-source=""><span><span><span>one line\ntwo line\nthree line</span></span></span></div><span class="time">13:16<div class="time-inner">13:16</div></span><span class="clearfix"></span></div>
    </div></div>
    <div class="bubble" id="f"><div class="bubble-content">
      <div class="message spoilers-container"><div data-message-text-source=""><span><span><span>hello world</span></span></span></div><span class="time">13:16<div class="time-inner">13:16</div></span><span class="clearfix"></span></div>
    </div></div>
    <div class="bubble" id="g"><div class="bubble-content">
      <div class="message spoilers-container">area <span data-inline-math="" data-source="\\rule{1em}{1em}"><span class="katex"></span></span></div>
    </div></div>
  </div>
`;

const SELECTOR = '.spoilers-container';
let messageA: HTMLElement, messageB: HTMLElement, messageC: HTMLElement, messageD: HTMLElement, messageE: HTMLElement,
  messageF: HTMLElement, messageG: HTMLElement;
let getSingleTextSelection: typeof import('@components/chat/messageTextCopy').getSingleTextSelection;
let getRichSelection: typeof import('@helpers/dom/getRichSelection').default;
let wrapReplyDivAndCaption: typeof import('@components/chat/replyContainer').wrapReplyDivAndCaption;

const makeRange = (startNode: Node, startOffset: number, endNode: Node, endOffset: number) => {
  const range = document.createRange();
  range.setStart(startNode, startOffset);
  range.setEnd(endNode, endOffset);
  return range;
};

// * what reads the quote reaches the message rendering graph, which needs browser probes jsdom lacks
beforeAll(async() => {
  stubBrowserGlobals();
  ({getSingleTextSelection} = await import('@components/chat/messageTextCopy'));
  getRichSelection = (await import('@helpers/dom/getRichSelection')).default;
  ({wrapReplyDivAndCaption} = await import('@components/chat/replyContainer'));
}, 60_000);

beforeEach(() => {
  document.body.innerHTML = html;
  [messageA, messageB, messageC, messageD, messageE, messageF, messageG] = Array.from(document.querySelectorAll<HTMLElement>('.message'));
});

const quoteOf = (range: Range) => {
  const selected = getSingleTextSelection(range, SELECTOR);
  expect(selected).toBeDefined();
  return getRichSelection(selected!.element, selected!.range);
};

describe('formatted text quoted from a message', () => {
  it('keeps the score under a spoiler in the preview and the outgoing quote', async() => {
    const text = 'Score: 4:2! Great game.';
    const spoiler = {_: 'messageEntitySpoiler', offset: 7, length: 3} as const;
    const {default: wrapRichText} = await import('@lib/richTextProcessor/wrapRichText');
    const {getInputReplyQuote} = await import('@lib/richMessage');
    const message = makeChannelPost(1, 1, text);
    message.entities = [spoiler];
    messageB.replaceChildren(wrapRichText(text, {entities: message.entities}));
    const quote = quoteOf(makeRange(messageB.firstChild!, 0, messageB.lastChild!, 1));
    const subtitleEl = document.createElement('div');
    await wrapReplyDivAndCaption({message, quote, subtitleEl, mediaEl: document.createElement('div')});
    const input = getInputReplyQuote(quote);
    expect(input.quote_text).toBe('Score: 4:2!');
    expect.soft(input.quote_entities).toEqual([spoiler]);
    expect(subtitleEl.querySelector('.spoiler-text')?.textContent).toBe('4:2');
  });

  it.each([
    ['spoiler', '<span class="spoiler"><span class="spoiler-text">4:2</span></span>'],
    ['bold text', '<b>4:2</b>']
  ])('leaves out %s ending exactly where the quotation starts', (_, prefix) => {
    messageB.innerHTML = prefix + '! Great game.';
    const after = messageB.lastChild!;
    expect(quoteOf(makeRange(after, 0, after, 7))).toMatchObject({text: '! Great', entities: undefined});
  });
});

describe('the one message a selection is taken from', () => {
  it('a part of a line, inside the text', () => {
    const text = messageA.firstChild!;
    expect(getSingleTextSelection(makeRange(text, 2, text, 8), SELECTOR)?.element).toBe(messageA);
  });

  it('the first line, from its text to the element after its line break (Chromium)', () => {
    expect(getSingleTextSelection(makeRange(messageA.firstChild!, 0, messageA, 2), SELECTOR)?.element).toBe(messageA);
  });

  it('a line whose ends stand on the message\'s element (Firefox)', () => {
    expect(getSingleTextSelection(makeRange(messageA, 0, messageA, 2), SELECTOR)?.element).toBe(messageA);
  });

  it('the last line, its end at the start of the next message (Chromium)', () => {
    expect(getSingleTextSelection(makeRange(messageA.childNodes[2], 0, messageB, 0), SELECTOR)?.element).toBe(messageA);
  });

  it('the whole message, both ends outside it', () => {
    const content = messageA.parentElement!;
    expect(getSingleTextSelection(makeRange(content, 0, content, content.childNodes.length), SELECTOR)?.element).toBe(messageA);
  });

  it('a message of emoji alone', () => {
    expect(getSingleTextSelection(makeRange(messageC, 0, messageC, 2), SELECTOR)?.element).toBe(messageC);
  });

  it('a formula that draws no letters, alone or at the end', () => {
    const formula = messageG.lastElementChild!;
    expect(getSingleTextSelection(makeRange(messageG, 1, messageG, 2), SELECTOR)?.element).toBe(messageG);
    const selected = getSingleTextSelection(makeRange(messageG.firstChild!, 0, messageG, 2), SELECTOR);
    expect(selected?.range.intersectsNode(formula)).toBe(true);
  });

  it('nothing when two messages are selected', () => {
    expect(getSingleTextSelection(makeRange(messageA.childNodes[2], 3, messageB.firstChild!, 5), SELECTOR)).toBeUndefined();
    expect(getSingleTextSelection(makeRange(messageB.firstChild!, 3, messageC, 1), SELECTOR)).toBeUndefined();
  });
});

describe('the quote of a line selected by a triple click', () => {
  it('is the first line, at the message\'s start', () => {
    const quote = quoteOf(makeRange(messageA.firstChild!, 0, messageA, 2));
    expect(quote.text).toBe('first line\n');
    expect(quote.offset).toBe(0);
  });

  it('is the line its ends stand around (Firefox)', () => {
    const quote = quoteOf(makeRange(messageA, 2, messageA, 3));
    expect(quote.text).toBe('second line');
    expect(quote.offset).toBe('first line\n'.length);
  });

  it('is the last line, without the time or the reactions, when its end stands after them (Firefox)', () => {
    const quote = quoteOf(makeRange(messageA, 2, messageA, messageA.childNodes.length));
    expect(quote.text).toBe('second line');
    expect(quote.offset).toBe('first line\n'.length);
  });

  it('is the last line, without the time or the reactions, when the selection runs on into the next message', () => {
    const quote = quoteOf(makeRange(messageA.childNodes[2], 0, messageB, 0));
    expect(quote.text).toBe('second line');
    expect(quote.offset).toBe('first line\n'.length);
  });

  it('keeps the emoji its ends stand around', () => {
    expect(quoteOf(makeRange(messageC, 0, messageC, 2)).text).toBe('😀😎');
  });

  it.each([
    ['canvas', '<canvas></canvas>'],
    ['thumbnail', '<svg><path d="M0 0h1v1z"></path></svg>']
  ])('takes a custom emoji whole, at an end standing in it (drawn on a %s)', (_, drawn) => {
    const customEmoji = messageD.firstElementChild!;
    customEmoji.innerHTML = drawn;
    const after = messageD.lastChild!;
    const quote = quoteOf(makeRange(customEmoji, 0, after, after.textContent!.length));
    expect(quote.text).toBe('😀 after');
    expect(quote.offset).toBe(0);
  });
});

describe('the quote of a line of a message drawn as one text, selected by a triple click in Firefox', () => {
  const text = () => messageE.firstElementChild!.querySelector('span span span')!.firstChild!;
  const lastLineAt = 'one line\ntwo line\n'.length;

  it('is the first line, its start on the message\'s element', () => {
    const quote = quoteOf(makeRange(messageE, 0, text(), 'one line'.length));
    expect(quote.text).toBe('one line');
    expect(quote.offset).toBe(0);
  });

  it('is the whole of a one-line message, both its ends on the message\'s element', () => {
    const quote = quoteOf(makeRange(messageF, 0, messageF, 2));
    expect(quote.text).toBe('hello world');
    expect(quote.offset).toBe(0);
  });

  it.each([
    ['after the time', 2],
    ['after the clearfix that follows the time', 3]
  ])('is the last line, its end on the message\'s element %s', (_, endOffset) => {
    const quote = quoteOf(makeRange(text(), lastLineAt, messageE, endOffset));
    expect(quote.text).toBe('three line');
    expect(quote.offset).toBe(lastLineAt);
  });
});

describe('a selection over the whole chat', () => {
  it('is told from one message\'s in one pass, however many messages it takes', () => {
    const bubbles = document.querySelector('.bubbles')!;
    const one = bubbles.querySelector('.bubble')!;
    for(let i = 0; i < 1000; ++i) bubbles.append(one.cloneNode(true));
    const all = makeRange(bubbles, 0, bubbles, bubbles.childNodes.length);
    const cloneContents = vi.spyOn(Range.prototype, 'cloneContents');
    expect(getSingleTextSelection(all, SELECTOR)).toBeUndefined();
    expect(cloneContents.mock.calls.length).toBeLessThanOrEqual(2);
    cloneContents.mockRestore();
  });
});

describe('a line selected by a triple click, quoted from the menu and copied', () => {
  let setMessageTextSource: typeof import('@components/chat/messageTextCopy').setMessageTextSource;
  beforeAll(async() => {
    ({setMessageTextSource} = await import('@components/chat/messageTextCopy'));
  });

  it('quotes the line its ends stand around (Firefox)', () => {
    selectRange(makeRange(messageA, 2, messageA, 3));
    const quote = getRichSelection(messageA);
    expect(quote.text).toBe('second line');
    expect(quote.offset).toBe('first line\n'.length);
  });

  it('quotes the first line, its end on the element after the line break (Chromium)', () => {
    selectRange(makeRange(messageA.firstChild!, 0, messageA, 2));
    const quote = getRichSelection(messageA);
    expect(quote.text).toBe('first line\n');
    expect(quote.offset).toBe(0);
  });

  it('copies the message\'s own text of the last line, the selection running on into the next message (Chromium)', () => {
    messageA.querySelector('.reactions')!.remove();
    setMessageTextSource(messageA, () => ({text: 'first line\nsecond line', entities: []}));
    expect(copySelection(makeRange(messageA.childNodes[2], 0, messageB, 0))).toMatchObject({copied: true, text: 'second line'});
  });
});
