import type {TextWithEntities} from '@layer';
import {bindActiveWindowListener} from '@helpers/appWindow';
import {extractText, getTextSkip, TextSegment} from '@helpers/dom/textHighlight';
import prepareTextWithEntitiesForCopying from '@helpers/prepareTextWithEntitiesForCopying';
import getElementOfNode from '@helpers/dom/getElementOfNode';
import {sliceTextWithEntities} from '@lib/richTextProcessor/sliceTextWithEntities';

// the message text an element draws, read when it is copied from
type MessageTextSource = () => Pick<TextWithEntities, 'text' | 'entities'>;

const sources: WeakMap<Node, MessageTextSource> = new WeakMap();
const SOURCE_ATTRIBUTE = 'data-message-text-source';

// what a bubble draws among the text that is not a part of it
export const NOT_TEXT = '.time';

/**
 * Where each drawn piece stands in the message's text. A line break that the layout draws as the
 * edge of a block (a quote, a code block) is in the text only, a code block's header and the time
 * in the drawing only. Nothing when the two part: a translation shown in place of the text, say.
 */
export function alignDrawnText(element: HTMLElement, text: string) {
  const drawn = extractText(element, getTextSkip(`.code-header, ${NOT_TEXT}`), {sourceText: true});
  const pieces: TextSegment[] = [];
  let position = 0;
  for(const segment of drawn.segments) {
    const value = drawn.text.slice(segment.start, segment.end);
    let start = position;
    while(!text.startsWith(value, start) && text[start] === '\n') ++start;
    if(!text.startsWith(value, start)) return;
    pieces.push({...segment, start, end: start + value.length});
    position = start + value.length;
  }

  return text.slice(position).replace(/\n/g, '') ? undefined : pieces;
}

/** The offset in the text of a selection's boundary: one between pieces goes to the side it bounds */
export function getTextOffset(pieces: TextSegment[], node: Node, offset: number, isEnd: boolean) {
  const point = node.ownerDocument.createRange();
  point.setStart(node, offset);
  let previous: TextSegment;
  for(const piece of pieces) {
    if(!piece.atomic && piece.node === node) {
      return piece.start + offset;
    }

    // a boundary at an edge of what an atomic piece draws is outside it; inside, the piece goes whole
    if(piece.atomic && piece.node.contains(node)) {
      const drawn = node.ownerDocument.createRange();
      drawn.selectNodeContents(piece.node);
      drawn.setEnd(node, offset);
      if(!drawn.toString()) return piece.start;
      drawn.selectNodeContents(piece.node);
      drawn.setStart(node, offset);
      if(!drawn.toString()) return piece.end;
      return isEnd ? piece.end : piece.start;
    }

    // the piece begins after the boundary
    if(point.comparePoint(piece.node, 0) > 0) {
      return isEnd ? previous?.end ?? piece.start : piece.start;
    }

    previous = piece;
  }

  return previous?.end ?? 0;
}

// what draws something of a text without letters: an emoji's image, a custom emoji, a picture, a formula (one may draw
// none: \rule)
const DRAWN = 'img, canvas, video, svg, [data-sticker-emoji], [data-inline-math], [data-block-math]';

/** Whether a range draws nothing of a text: no letters (the time aside), nothing of `DRAWN` */
function isRangeBlank(range: Range) {
  const contents = range.cloneContents();
  contents.querySelectorAll(NOT_TEXT).forEach((time) => time.remove());
  return !contents.textContent.trim() && !contents.querySelector(DRAWN);
}

/** Whether all a range takes beyond `element` is the time: the rest of a bubble (a reply) is the browser's to copy */
export function isBeyondOnlyTime(range: Range, element: Element) {
  const beyond = element.ownerDocument.createRange();
  // an end set before the start collapses the range: nothing is taken on that side
  beyond.setStart(range.startContainer, range.startOffset);
  beyond.setEnd(element, 0);
  if(!isRangeBlank(beyond)) return false;
  beyond.setStart(element, element.childNodes.length);
  beyond.setEnd(range.endContainer, range.endOffset);
  return isRangeBlank(beyond);
}

/**
 * what follows a message's text inside its element and is no part of it: the time, the reactions, what draws
 * nothing (the clearfix after the time) - but a line break, which is the text's
 */
const isTextTail = (node: Node) => {
  if(node.nodeType !== node.ELEMENT_NODE) return !node.textContent.trim();
  const element = node as Element;
  return element.matches(NOT_TEXT) ||
    getComputedStyle(element).userSelect === 'none' ||
    (element.tagName !== 'BR' && !element.textContent.trim() && !element.matches(DRAWN) && !element.querySelector(DRAWN));
};

/** A selection cut to `element`, its end brought back from past the text onto its end (a triple click ends a last line after the time) */
function cutSelectionTo(range: Range, element: HTMLElement) {
  const cut = range.cloneRange();
  if(!element.contains(cut.startContainer)) {
    cut.setStart(element, 0);
  }

  if(!element.contains(cut.endContainer)) {
    cut.setEnd(element, element.childNodes.length);
  }

  const {endContainer} = cut;
  if(endContainer.nodeType === endContainer.ELEMENT_NODE) {
    let offset = cut.endOffset;
    while(offset > 0 && isTextTail(endContainer.childNodes[offset - 1])) --offset;
    // * an end set before the start collapses the range: nothing of the text is selected
    cut.setEnd(endContainer, offset);
  }

  return cut;
}

/** A message's text element and the selection cut to it */
export type SingleTextSelection = {element: HTMLElement, range: Range};

/**
 * The one element of `selector` (a message's text) a selection takes anything from, and the selection cut
 * to it: nothing when it takes from more than one, or from none. A triple click selects a line by the
 * elements around it — an end on the element itself, after its time too, or on what follows it, the next
 * message included — and a drag can go on into the time, so the element is looked for from both ends (and
 * between them when neither end is in one), and taken when all the selection has beyond it is blank or the
 * time. One pass: a second element with anything selected in it ends the search.
 */
export function getSingleTextSelection(range: Range, selector: string): SingleTextSelection | undefined {
  const ends = new Set<HTMLElement>();
  for(const node of [range.startContainer, range.endContainer]) {
    const element = getElementOfNode(node)?.closest<HTMLElement>(selector);
    if(element) ends.add(element);
  }

  // * the elements between the ends are looked at in order, as long as the search goes on
  const candidates: Iterable<HTMLElement> = ends.size ?
    ends :
    getElementOfNode(range.commonAncestorContainer)?.querySelectorAll<HTMLElement>(selector) ?? [];

  let found: SingleTextSelection;
  for(const element of candidates) {
    if(!range.intersectsNode(element)) continue;
    const cut = cutSelectionTo(range, element);
    if(isRangeBlank(cut)) continue;
    if(found) return;
    found = {element, range: cut};
  }

  return found && isBeyondOnlyTime(range, found.element) ? found : undefined;
}

/** The element drawing the one message text a selection is in */
function getSelectedSource(range: Range) {
  for(let node = range.commonAncestorContainer; node; node = node.parentNode) {
    if(sources.has(node)) return node;
  }

  // or wider, inside one message: a triple click takes its whole element, a drag goes on into the time
  return getSingleTextSelection(range, `[${SOURCE_ATTRIBUTE}]`)?.element;
}

/**
 * A selection inside one message's text copies that part of the message, as its Copy copies the
 * whole: the message's own text and entities, which a field pastes exactly. The browser's copy of
 * the drawn bubble is styled markup that a field reads only roughly — a date as the local time it
 * shows, a link's underline as underlining, a @username as a link, a code block without its
 * language. Anything else (a selection over several messages, a translation shown) the browser
 * copies as before.
 */
function onCopy(e: ClipboardEvent) {
  const range = getCopiedRange(e);
  const element = range && getSelectedSource(range);
  const source = element && sources.get(element)();
  const pieces = source?.text && alignDrawnText(element as HTMLElement, source.text);
  if(!pieces) {
    return;
  }

  const start = getTextOffset(pieces, range.startContainer, range.startOffset, false);
  const end = getTextOffset(pieces, range.endContainer, range.endOffset, true);
  if(end <= start) {
    return;
  }

  writeCopy(e, prepareTextWithEntitiesForCopying(
    sliceTextWithEntities(source.text, source.entities, start, end, {keepCut: true})
  ));
}

/** The one range a copy takes, while the copy is still this client's to make */
export function getCopiedRange(e: ClipboardEvent) {
  const selection = (e.currentTarget as Document).getSelection();
  // several ranges (Firefox's Ctrl+drag) are the browser's to copy: one is all this takes
  if(e.defaultPrevented || !e.clipboardData || selection?.rangeCount !== 1 || selection.isCollapsed) {
    return;
  }

  return selection.getRangeAt(0);
}

/** Makes the copy `copied`, instead of the browser's own of what is drawn */
export function writeCopy(e: ClipboardEvent, copied: {text: string, html: string}) {
  e.clipboardData.setData('text/plain', copied.text);
  e.clipboardData.setData('text/html', copied.html);
  e.preventDefault();
}

let listen = () => {
  // a popped-out (Document PiP) chat is copied from in its own window
  bindActiveWindowListener((w) => w.document, 'copy', onCopy);
  listen = undefined;
};

/** Says what `element` draws: the message text its children show, as long as it shows it */
export function setMessageTextSource(element: HTMLElement, getSource: MessageTextSource) {
  listen?.();
  sources.set(element, getSource);
  element.setAttribute(SOURCE_ATTRIBUTE, '');
}
