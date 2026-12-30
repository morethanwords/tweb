import type {ChatInputReplyTo} from '@components/chat/input';
import cancelSelection from '@helpers/dom/cancelSelection';
import {QUOTE_ENTITY_TYPES} from '@lib/richQuote';
import findUpClassName from '@helpers/dom/findUpClassName';
import getElementOfNode from '@helpers/dom/getElementOfNode';
import getRichValueWithCaret from '@helpers/dom/getRichValueWithCaret';

export default function getRichSelection(target: HTMLElement, range = target.ownerDocument.defaultView!.getSelection()!.getRangeAt(0)) {
  // * what reads as a single character — an emoji's image, a custom emoji, whatever it draws inside
  const isAtom = (node: Node) => !node.hasChildNodes() || !!(node as HTMLElement).dataset?.stickerEmoji;
  // * a boundary on an element goes into what it stands at, down to the text: a needle put between a block's
  // * children (the message text's host) would read as a line break of its own and shift what follows it
  const descend = (node: Node, offset: number, isEnd: boolean): [Node, number] => {
    // * nor into an atom the boundary stands in (a custom emoji's thumbnail)
    while(node.nodeType === node.ELEMENT_NODE && !isAtom(node)) {
      const child = node.childNodes[isEnd ? offset - 1 : offset];
      if(!child || (child.nodeType !== child.TEXT_NODE && child.nodeType !== child.ELEMENT_NODE) || isAtom(child)) break;
      node = child;
      offset = isEnd ? (child.nodeType === child.TEXT_NODE ? (child.nodeValue || '').length : child.childNodes.length) : 0;
    }

    return [node, offset];
  };

  const [startContainer, startOffset] = descend(range.startContainer, range.startOffset, false);
  const [endContainer, endOffset] = descend(range.endContainer, range.endOffset, true);
  const startValue = startContainer.nodeValue;
  const endValue = endContainer.nodeValue;

  const needle = '\x02';
  // A file's caption has its own offsets, even when several files share the same bubble.
  const caption = getElementOfNode(range.startContainer)?.closest<HTMLElement>('.document-wrapper > .document-message');
  const container = caption?.contains(range.endContainer) ? caption : findUpClassName(target, 'spoilers-container');
  const skipSelectors: string[] = ['.reply'];
  const s: [Text, Element][] = [];
  for(const selector of skipSelectors) {
    const element = container.querySelector(selector);
    if(element) {
      const textNode = document.createTextNode('');
      element.replaceWith(textNode);
      s.push([textNode, element]);
    }
  }

  // * a boundary left between an element's children (an atom, or nothing, stands there) goes in between
  // * them; one on an atom, before or after it. The end first: a needle put in at the start would move
  // * the children's indices the end counts by
  const insertNeedle = (node: Node, offset: number) => {
    const needleNode = document.createTextNode(needle);
    if(!isAtom(node)) node.insertBefore(needleNode, node.childNodes[offset] ?? null);
    else node.parentNode?.insertBefore(needleNode, offset === 0 ? node : node.nextSibling);
    return needleNode;
  };

  let insertedStartNode: Text | undefined, insertedEndNode: Text | undefined;
  if(endValue === null) {
    insertedEndNode = insertNeedle(endContainer, endOffset);
  }

  if(startValue === null) {
    insertedStartNode = insertNeedle(startContainer, startOffset);
  }

  if(startContainer === endContainer && startValue !== null) {
    startContainer.nodeValue = startValue.slice(0, startOffset) + needle + startValue.slice(startOffset, endOffset) + needle + startValue.slice(endOffset);
  } else {
    if(endValue !== null) endContainer.nodeValue = endValue.slice(0, endOffset) + needle + endValue.slice(endOffset);
    if(startValue !== null) startContainer.nodeValue = startValue.slice(0, startOffset) + needle + startValue.slice(startOffset);
  }
  const {value: valueBefore} = getRichValueWithCaret(container);
  const startIndex = valueBefore.indexOf(needle);
  const endIndex = valueBefore.indexOf(needle, startIndex + 1) - 1;
  if(insertedStartNode) insertedStartNode.remove();
  else startContainer.nodeValue = startValue;
  if(insertedEndNode) insertedEndNode.remove();
  else endContainer.nodeValue = endValue;

  const {value: valueAfter, entities} = getRichValueWithCaret(container, true);
  const value = valueAfter.slice(startIndex, endIndex);
  for(let i = 0; i < entities.length; ++i) {
    const entity = entities[i];
    const startOffset = entity.offset ?? 0;
    const length = entity.length ?? 0;
    const endOffset = startOffset + length;
    if(endOffset <= startIndex || startOffset >= endIndex || !QUOTE_ENTITY_TYPES.has(entity._)) {
      entities.splice(i--, 1);
      continue;
    }

    const nextOffset = Math.max(startOffset - startIndex, 0);
    entity.offset = nextOffset;
    const distance = Math.max(startIndex - startOffset, 0);
    const maxLength = endIndex - startIndex - nextOffset;
    entity.length = Math.min(length - distance, maxLength);
  }

  s.forEach(([textNode, element]) => textNode.replaceWith(element));
  cancelSelection();

  const quote: ChatInputReplyTo['replyToQuote'] = {
    text: value,
    entities: entities.length ? entities : undefined,
    offset: startIndex
  };

  return quote;
}
