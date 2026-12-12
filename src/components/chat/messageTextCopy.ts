import type {TextWithEntities} from '@layer';
import {bindActiveWindowListener} from '@helpers/appWindow';
import {extractText, getTextSkip, TextSegment} from '@helpers/dom/textHighlight';
import prepareTextWithEntitiesForCopying from '@helpers/prepareTextWithEntitiesForCopying';
import getElementOfNode from '@helpers/dom/getElementOfNode';
import {sliceTextWithEntities} from '@lib/richTextProcessor/sliceTextWithEntities';

type MessageTextSource = () => Pick<TextWithEntities, 'text' | 'entities'>;

const sources: WeakMap<Node, MessageTextSource> = new WeakMap();
const SOURCE_ATTRIBUTE = 'data-message-text-source';

export const NOT_TEXT = '.time';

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

function isRangeBlank(range: Range) {
  const contents = range.cloneContents();
  contents.querySelectorAll(NOT_TEXT).forEach((time) => time.remove());
  return !contents.textContent.trim() && !contents.querySelector(DRAWN);
}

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

const isTextTail = (node: Node) => {
  if(node.nodeType !== node.ELEMENT_NODE) return !node.textContent.trim();
  const element = node as Element;
  return element.matches(NOT_TEXT) ||
    getComputedStyle(element).userSelect === 'none' ||
    (element.tagName !== 'BR' && !element.textContent.trim() && !element.matches(DRAWN) && !element.querySelector(DRAWN));
};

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
    cut.setEnd(endContainer, offset);
  }

  return cut;
}

export type SingleTextSelection = {element: HTMLElement, range: Range};

/** A triple click ends on the element itself, after its time, or in the next message: the element is looked for from both ends, and taken when the rest of the selection is blank or the time. */
export function getSingleTextSelection(range: Range, selector: string): SingleTextSelection | undefined {
  const ends = new Set<HTMLElement>();
  for(const node of [range.startContainer, range.endContainer]) {
    const element = getElementOfNode(node)?.closest<HTMLElement>(selector);
    if(element) ends.add(element);
  }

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

function getSelectedSource(range: Range) {
  for(let node = range.commonAncestorContainer; node; node = node.parentNode) {
    if(sources.has(node)) return node;
  }

  // or wider, inside one message: a triple click takes its whole element, a drag goes on into the time
  return getSingleTextSelection(range, `[${SOURCE_ATTRIBUTE}]`)?.element;
}

/** The browser's copy of the drawn bubble is styled markup a field reads only roughly (a date as local time, a code block without its language): copy the message's own text and entities. */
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

export function getCopiedRange(e: ClipboardEvent) {
  const selection = (e.currentTarget as Document).getSelection();
  // several ranges (Firefox's Ctrl+drag) are the browser's to copy: one is all this takes
  if(e.defaultPrevented || !e.clipboardData || selection?.rangeCount !== 1 || selection.isCollapsed) {
    return;
  }

  return selection.getRangeAt(0);
}

export function writeCopy(e: ClipboardEvent, copied: {text: string, html: string}) {
  e.clipboardData.setData('text/plain', copied.text);
  e.clipboardData.setData('text/html', copied.html);
  e.preventDefault();
}

let listen = () => {
  bindActiveWindowListener((w) => w.document, 'copy', onCopy);
  listen = undefined;
};

export function setMessageTextSource(element: HTMLElement, getSource: MessageTextSource) {
  listen?.();
  sources.set(element, getSource);
  element.setAttribute(SOURCE_ATTRIBUTE, '');
}
