import {bindActiveWindowListener} from '@helpers/appWindow';
import prepareTextWithEntitiesForCopying from '@helpers/prepareTextWithEntitiesForCopying';
import {getCopiedRange, isBeyondOnlyTime, NOT_TEXT, writeCopy} from '@components/chat/messageTextCopy';
import {getRichQuotePageElement, getRichQuoteSelection} from '@components/chat/richQuoteSelection';
import {RICH_QUOTE_SOURCE_ATTRIBUTE} from '@components/chat/richQuoteSources';
import {richMessageToPlainMessage} from '@lib/richMessage';
import {sliceRichQuoteBlocks} from '@lib/richQuote';

function getSelectedPage(range: Range) {
  const page = getRichQuotePageElement(range.commonAncestorContainer);
  if(page) {
    return page;
  }

  const edge = getRichQuotePageElement(range.startContainer) || getRichQuotePageElement(range.endContainer);
  return edge && isBeyondOnlyTime(range, edge) ? edge : undefined;
}

// Let the browser copy a range whose edge includes text missing from the rich-message source, or that text is lost.
function isEdgeOutsideTexts(range: Range, page: Element) {
  const walker = page.ownerDocument.createTreeWalker(page, NodeFilter.SHOW_TEXT);
  let first: Text, last: Text;
  for(let node = walker.nextNode() as Text; node; node = walker.nextNode() as Text) {
    if(node.parentElement.closest(NOT_TEXT)) continue;
    if(!range.intersectsNode(node)) {
      if(first) break;
      continue;
    }

    const to = node === range.endContainer ? range.endOffset : node.data.length;
    const from = node === range.startContainer ? range.startOffset : 0;
    if(node.data.slice(from, to).trim()) {
      first ??= node;
      last = node;
    }
  }

  return !!first && [first, last].some((node) => !node.parentElement.closest(`[${RICH_QUOTE_SOURCE_ATTRIBUTE}]`));
}

/**
 * A selection inside one rich message copies that part of the message, as one in a message's text
 * copies its text and entities (`messageTextCopy`): the blocks it takes beside a flat copy of them
 * (`richMessageToPlainMessage`) for other apps and plain fields. The browser's copy of the drawn
 * message is styled markup that the composer reads only roughly — a heading's weight as bold, a
 * table's cells as lines.
 */
function onCopy(e: ClipboardEvent) {
  const range = getCopiedRange(e);
  const page = range && getSelectedPage(range);
  const selection = page && !isEdgeOutsideTexts(range, page) && getRichQuoteSelection(range);
  if(!selection) {
    return;
  }

  const blocks = sliceRichQuoteBlocks(selection.blocks, selection.nodes, selection.start, selection.end);
  if(!blocks.length) {
    return;
  }

  const plain = richMessageToPlainMessage({_: 'richMessage', pFlags: {}, blocks, photos: [], documents: []});
  writeCopy(e, prepareTextWithEntitiesForCopying(plain, undefined, blocks));
}

let listen = () => {
  bindActiveWindowListener((w) => w.document, 'copy', onCopy);
  listen = undefined;
};

export function listenRichMessageCopy() {
  listen?.();
}
