import type {Message} from '@layer';
import {bindActiveWindowListener} from '@helpers/appWindow';
import prepareTextWithEntitiesForCopying from '@helpers/prepareTextWithEntitiesForCopying';
import {telegramTextToTiptap} from '@components/chat/inputEditor/model';
import {tiptapToRichMessage} from '@components/chat/inputEditor/richMessage';
import {getCopiedRange, isBeyondOnlyTime, NOT_TEXT, writeCopy} from '@components/chat/messageTextCopy';
import {getRichQuotePageElement, getRichQuoteSelection} from '@components/chat/richQuoteSelection';
import {RICH_QUOTE_SOURCE_ATTRIBUTE} from '@components/chat/richQuoteSources';
import {flattenRichMessageSummary, isRichMessagePart, richMessageOfBlocks, richMessageToPlainMessage} from '@lib/richMessage';
import {getCopiedRichBlocks, paragraphBlock, sliceRichQuoteBlocks} from '@lib/richQuote';
import {EMPTY_RICH_TEXT} from '@lib/richTextProcessor/concatRichText';
import parseEntities from '@lib/richTextProcessor/parseEntities';
import {getMessageRestrictionReason} from '@appManagers/utils/messages/isMessageRestricted';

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
  let first: Text | undefined, last: Text | undefined;
  for(let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    if(node.parentElement?.closest(NOT_TEXT)) continue;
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

  return !!(first && last) && [first, last].some((node) => !node.parentElement?.closest(`[${RICH_QUOTE_SOURCE_ATTRIBUTE}]`));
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

  const plain = richMessageToPlainMessage(richMessageOfBlocks(blocks));
  writeCopy(e, prepareTextWithEntitiesForCopying(plain, undefined, blocks));
}

/**
 * Messages copied whole, each under its `meta` line. With a rich message among them their blocks go beside the flat
 * text, laid out as it is; a plain message, a part of a rich one (its rest not loaded) and one whose blocks leave no
 * text to copy go in them as their flat text.
 */
export function prepareMessagesForCopying(messages: Message.message[], meta?: string[]) {
  const copied = messages.map((message) => {
    const restrictionReason = getMessageRestrictionReason(message);
    if(restrictionReason) {
      return {text: restrictionReason.text, entities: [], blocks: []};
    }

    const {rich_message: richMessage} = message;
    if(richMessage) {
      const {text, entities} = flattenRichMessageSummary(richMessage);
      return {text, entities, blocks: isRichMessagePart(richMessage) ? [] : getCopiedRichBlocks(richMessage.blocks)};
    }

    return {
      text: message.message,
      entities: message.totalEntities || message.entities || parseEntities(message.message),
      blocks: []
    };
  });

  const blocks = copied.some(({blocks}) => blocks.length) ? copied.flatMap(({text, entities, blocks}, idx) => [
    ...(idx ? [paragraphBlock(EMPTY_RICH_TEXT)] : []),
    ...(meta?.[idx] ? [paragraphBlock({_: 'textPlain', text: meta[idx]})] : []),
    ...(blocks.length ? blocks : tiptapToRichMessage(telegramTextToTiptap(text, entities), {draft: true}).output.blocks)
  ]) : undefined;
  return prepareTextWithEntitiesForCopying(copied, meta, blocks);
}

let listen: (() => void) | undefined = () => {
  bindActiveWindowListener((w) => w.document, 'copy', onCopy);
  listen = undefined;
};

export function listenRichMessageCopy() {
  listen?.();
}
