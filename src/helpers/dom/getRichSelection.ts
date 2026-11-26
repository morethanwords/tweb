import type {ChatInputReplyTo} from '@components/chat/input';
import cancelSelection from '@helpers/dom/cancelSelection';
import {QUOTE_ENTITY_TYPES} from '@lib/richQuote';
import findUpClassName from '@helpers/dom/findUpClassName';
import getRichValueWithCaret from '@helpers/dom/getRichValueWithCaret';

/** `range`: the part of the selection to take, the selection itself if not given */
export default function getRichSelection(target: HTMLElement, range = target.ownerDocument.defaultView.getSelection().getRangeAt(0)) {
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
      offset = isEnd ? (child.nodeType === child.TEXT_NODE ? child.nodeValue.length : child.childNodes.length) : 0;
    }

    return [node, offset];
  };

  const [startContainer, startOffset] = descend(range.startContainer, range.startOffset, false);
  const [endContainer, endOffset] = descend(range.endContainer, range.endOffset, true);
  const startValue = startContainer.nodeValue;
  const endValue = endContainer.nodeValue;

  // * find the index
  const needle = '\x02';
  const container = findUpClassName(target, 'spoilers-container');
  const skipSelectors: string[] = ['.reply'];
  const s = skipSelectors.map((selector) => {
    const element = container.querySelector(selector);
    if(element) {
      const textNode = document.createTextNode('');
      element.replaceWith(textNode);
      return [textNode, element];
    }
  }).filter(Boolean);

  // * a boundary left between an element's children (an atom, or nothing, stands there) goes in between
  // * them; one on an atom, before or after it. The end first: a needle put in at the start would move
  // * the children's indices the end counts by
  const insertNeedle = (node: Node, offset: number) => {
    const needleNode = document.createTextNode(needle);
    if(!isAtom(node)) node.insertBefore(needleNode, node.childNodes[offset] ?? null);
    else node.parentNode.insertBefore(needleNode, offset === 0 ? node : node.nextSibling);
    return needleNode;
  };

  let insertedStartNode: Text, insertedEndNode: Text;
  if(endValue === null) {
    insertedEndNode = insertNeedle(endContainer, endOffset);
  }

  if(startValue === null) {
    insertedStartNode = insertNeedle(startContainer, startOffset);
  }

  if(startContainer === endContainer && !insertedStartNode) {
    startContainer.nodeValue = startValue.slice(0, startOffset) + needle + startValue.slice(startOffset, endOffset) + needle + startValue.slice(endOffset);
  } else {
    if(!insertedEndNode) endContainer.nodeValue = endValue.slice(0, endOffset) + needle + endValue.slice(endOffset);
    if(!insertedStartNode) startContainer.nodeValue = startValue.slice(0, startOffset) + needle + startValue.slice(startOffset);
  }
  const {value: valueBefore} = getRichValueWithCaret(container);
  const startIndex = valueBefore.indexOf(needle);
  const endIndex = valueBefore.indexOf(needle, startIndex + 1) - 1;
  if(insertedStartNode) insertedStartNode.remove();
  else startContainer.nodeValue = startValue;
  if(insertedEndNode) insertedEndNode.remove();
  else endContainer.nodeValue = endValue;

  // * have to fix entities
  const {value: valueAfter, entities} = getRichValueWithCaret(container, true);
  const value = valueAfter.slice(startIndex, endIndex);
  for(let i = 0; i < entities.length; ++i) {
    const entity = entities[i];
    const startOffset = entity.offset;
    const endOffset = startOffset + entity.length;
    if(endOffset < startIndex || startOffset >= endIndex || !QUOTE_ENTITY_TYPES.has(entity._)) {
      entities.splice(i--, 1);
      continue;
    }

    entity.offset = Math.max(startOffset - startIndex, 0);
    const distance = Math.max(startIndex - startOffset, 0);
    const maxLength = endIndex - startIndex - entity.offset;
    entity.length = Math.min(entity.length - distance, maxLength);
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
