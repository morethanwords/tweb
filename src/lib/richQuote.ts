// A quote of a rich message (`quote_rich`) as the official apps make and read it (iOS RichReplyQuote, Android RichQuote): one fragment per text it takes, the first one the end of its text, the last the start of its own, each between whole. `quote_offset` counts in what those texts read, one line break between each two

import type {
  InputReplyTo,
  MessageEntity,
  MessageReplyHeader,
  PageBlock,
  PageCaption,
  PageListItem,
  PageListOrderedItem,
  PageTableRow,
  RichText,
  TextWithEntities
} from '@layer';
import {getGraphemeOffsets, snapGraphemeOffsetDown, snapGraphemeOffsetUp} from '@lib/richTextProcessor/graphemes';
import concatRichText, {EMPTY_RICH_TEXT} from '@lib/richTextProcessor/concatRichText';
import {isDecimalOrderedListType, orderedListValues} from '@lib/richTextProcessor/orderedList';
import hasRichTextContent from '@lib/richTextProcessor/hasRichTextContent';
import {getRichTextFlatText, joinRichTexts} from '@lib/richMessage';
import clamp from '@helpers/number/clamp';
import {isRichTextButtonLink} from '@lib/richTextProcessor/richTextButtons';

export const RICH_QUOTE_MAX_FRAGMENTS = 32;
export const RICH_QUOTE_SEPARATOR = '\n';

export const QUOTE_ENTITY_TYPES = new Set<MessageEntity['_']>([
  'messageEntityBold',
  'messageEntityItalic',
  'messageEntityUnderline',
  'messageEntityStrike',
  'messageEntitySpoiler',
  'messageEntityCustomEmoji',
  'messageEntityEmoji',
  'messageEntityFormattedDate'
]);

export type RichQuoteNode = {
  text: RichText,
  id: string,
  flat: string,
  // after what cannot be read (a block of no kind known): what the server counts there is not known
  afterUnknown?: boolean,
  code?: boolean
};

export type RichQuoteBoundary = {index: number, offset: number};

/** Where a text stands in a rich message, as iOS' InstantPageTextNodeId has it: the path of its block (what a quote, details, collage or slideshow holds goes on from its path, a list item from its list's) and what of the block it is: `text`, `caption`, `credit`, `title` or `cell:<row>,<column>` */
export const getRichQuoteNodeId = (path: number[], part: string) => path.join('.') + ':' + part;

// what is taken whole or not at all: math, a custom emoji, a date, a change of a text, a button (and a picture, which
// reads nothing)
// * a link-styled button is text of its paragraph, selected and quoted in part as any other; a pill is whole
const isAtom = (text: RichText) => text._ === 'textImage' ||
  text._ === 'textMath' ||
  text._ === 'textCustomEmoji' ||
  text._ === 'textDate' ||
  text._ === 'textDiff' ||
  (text._ === 'textButton' && !isRichTextButtonLink(text));

export type RichQuoteTextMapper = (text: RichText, id: string, code?: boolean) => RichText | undefined;

export type RichQuoteTextsOptions = {
  onUnknown?: () => void,
  copy?: boolean,
  /** A table's rows with no text stay: the spans of a whole table's cells count them */
  emptyRows?: boolean
};

export const paragraphBlock = (text: RichText): PageBlock => ({_: 'pageBlockParagraph', text});
const ownLine = (text: RichText | undefined): PageBlock[] => text && hasRichTextContent(text) ? [paragraphBlock(text)] : [];
const SPACE_RICH_TEXT: RichText = {_: 'textPlain', text: ' '};

const countOrderedListValues = (block: PageBlock.pageBlockOrderedList) => [
  ...orderedListValues(block.items.length, block.start, !!block.pFlags.reversed, (index) => block.items[index].value)
];

function numberOrderedListItems(
  block: PageBlock.pageBlockOrderedList,
  items: (PageListOrderedItem | undefined)[],
  values: number[]
): PageBlock.pageBlockOrderedList {
  const step = block.pFlags.reversed ? -1 : 1;
  let next: number | undefined;
  const kept = items.flatMap((item, index) => {
    if(!item) return [];
    const {value: _value, ...rest} = item;
    const value = values[index];
    const numbered = (next === undefined || value === next ? rest : {...rest, value}) as PageListOrderedItem;
    next = value + step;
    return [numbered];
  });
  return {...block, items: kept, start: values[items.findIndex(Boolean)]};
}

/** An ordered list whose items' markers (`num`: a bot's markdown list, `7.`) are all numbers, numbered as drawn without them (a field keeps no marker of an item's own). An item without a marker keeps the number the list counts for it; one with one is drawn in figures whatever the list's type. A list with a marker that is no number stays as it is */
function countOrderedListMarkers(block: PageBlock.pageBlockOrderedList): PageBlock.pageBlockOrderedList {
  const {items} = block;
  if(!items.some((item) => item.num) || items.some((item) => item.num && !/^\d{1,9}$/.test(item.num))) return block;
  const counted = countOrderedListValues(block);
  const values = items.map((item, index) => item.num ? Number(item.num) : counted[index]);
  return numberOrderedListItems(block, items.map(({num, ...item}) => (
    num && !isDecimalOrderedListType(item.type || block.type) ? {...item, type: '1'} : item
  ) as PageListOrderedItem), values);
}

/** The blocks with each text a quote can take as `map` gives it back, in the order the texts stand. A block left with no text is left out, as are a list's items and a table's rows with none; a text the block it stands in cannot carry by itself (a picture's caption, a table's title, a quote's author) is a paragraph. A code block or a formula is `code`: nothing of it formatted */
export function mapRichQuoteTexts(blocks: PageBlock[], map: RichQuoteTextMapper, options: RichQuoteTextsOptions = {}): PageBlock[] {
  const {onUnknown, copy, emptyRows} = options;
  let reading = 0;
  const mapBlocks = (blocks: PageBlock[], prefix: number[]): PageBlock[] => (blocks || []).flatMap((block, index): PageBlock[] => {
    const path = [...prefix, index];
    const mapText = (text: RichText | undefined, part: string, code?: boolean, at = path) => {
      const mapped = text ? map(text, getRichQuoteNodeId(at, part), code) : undefined;
      if(hasRichTextContent(mapped)) ++reading;
      return mapped;
    };
    /** A container's body, and whether any of it has content (`normalizePageBlocks` sends one that has none as none) */
    const mapBody = (blocks: PageBlock[]) => {
      const before = reading;
      return {inner: mapBlocks(blocks, path), reads: reading > before};
    };
    const mapCaption = (caption: PageCaption) => caption ?
      [mapText(caption.text, 'caption'), mapText(caption.credit, 'credit')].flatMap(ownLine) :
      [];

    switch(block._) {
      case 'pageBlockParagraph':
      case 'pageBlockHeading1':
      case 'pageBlockHeading2':
      case 'pageBlockHeading3':
      case 'pageBlockHeading4':
      case 'pageBlockHeading5':
      case 'pageBlockHeading6':
      case 'pageBlockFooter': {
        const text = mapText(block.text, 'text');
        return text ? [{...block, text}] : [];
      }
      case 'pageBlockThinking': {
        const text = mapText(block.text, 'text');
        // * a copy of a bot's thinking is its text: the field keeps a thinking block as it is, a message sends none
        return text ? [copy ? paragraphBlock(text) : {...block, text}] : [];
      }
      case 'pageBlockPreformatted': {
        const text = mapText(block.text, 'text', true);
        return text ? [{...block, text}] : [];
      }
      case 'pageBlockMath':
        return mapText({_: 'textMath', source: block.source}, 'text', true) ? [block] : [];
      case 'pageBlockBlockquote':
      case 'pageBlockPullquote': {
        const text = mapText(block.text, 'text');
        const caption = mapText(block.caption, 'caption');
        if(!text || !hasRichTextContent(text)) return ownLine(caption);
        return [{...block, text, caption: caption || EMPTY_RICH_TEXT}];
      }
      case 'pageBlockBlockquoteBlocks': {
        const {inner, reads} = mapBody(block.blocks);
        const caption = mapText(block.caption, 'caption');
        if(!reads) return ownLine(caption);
        return [{...block, blocks: inner, caption: caption || EMPTY_RICH_TEXT}];
      }
      case 'pageBlockList':
      case 'pageBlockOrderedList': {
        const list = copy && block._ === 'pageBlockOrderedList' ? countOrderedListMarkers(block) : block;
        const items = (list.items as (PageListItem | PageListOrderedItem)[]).map((item, itemIndex) => {
          const at = [...path, itemIndex];
          if('text' in item) {
            const text = mapText(item.text, 'text', false, at);
            return text && {...item, text};
          }

          const inner = mapBlocks(item.blocks, at);
          return inner.length ? {...item, blocks: inner} : undefined;
        });
        const kept = items.filter(Boolean);
        if(!kept.length) return [];
        if(list._ === 'pageBlockList') return [{...list, items: kept as PageListItem[]}];
        if(kept.length === items.length) return [{...list, items: kept as PageListOrderedItem[]}];
        return [numberOrderedListItems(list, items as PageListOrderedItem[], countOrderedListValues(list))];
      }
      case 'pageBlockTable': {
        const title = mapText(block.title, 'title');
        const rows = block.rows.map((row, rowIndex): PageTableRow | undefined => {
          const texts = row.cells.map((cell, cellIndex) => mapText(cell.text, `cell:${rowIndex},${cellIndex}`));
          return emptyRows || texts.some(Boolean) ?
            {...row, cells: row.cells.map((cell, cellIndex) => ({...cell, text: texts[cellIndex] || EMPTY_RICH_TEXT}))} :
            undefined;
        }).filter((row): row is PageTableRow => !!row);
        if(rows.length) return [{...block, title: title || EMPTY_RICH_TEXT, rows}];
        return ownLine(title);
      }
      case 'pageBlockDetails': {
        const title = mapText(block.title, 'title');
        const {inner, reads} = mapBody(block.blocks);
        if(!reads) return ownLine(title);
        return [{...block, title: title || EMPTY_RICH_TEXT, blocks: inner}];
      }
      case 'pageBlockPhoto':
      case 'pageBlockVideo':
      case 'pageBlockAudio':
      case 'pageBlockMap':
        return mapCaption(block.caption);
      case 'pageBlockCollage':
      case 'pageBlockSlideshow':
        return [...mapBlocks(block.items, path), ...mapCaption(block.caption)];
      case 'pageBlockDocument':
        return copy ? mapCaption(block.caption) : [];
      case 'pageBlockButtonRow': {
        if(!copy) return [];
        return ownLine(mapText(concatRichText(block.buttons.flatMap((button, buttonIndex) => (
          buttonIndex ? [SPACE_RICH_TEXT, button.text] : [button.text]
        ))), 'buttons'));
      }
      case 'pageBlockUnsupported':
        onUnknown?.();
        return [];
      default:
        return [];
    }
  });

  return mapBlocks(blocks, []);
}

/** What a copy carries of a rich message's blocks: its texts, with no pictures, buttons' actions, places or blocks of unknown kind. None if no text has content */
export function getCopiedRichBlocks(blocks: PageBlock[]) {
  let reads = false;
  const copied = mapRichQuoteTexts(blocks, (text) => {
    const fragment = normalizeRichQuoteFragment(text);
    reads ||= hasRichTextContent(fragment);
    return fragment;
  }, {copy: true, emptyRows: true});
  return reads ? copied : [];
}

export function getRichQuoteNodes(blocks: PageBlock[]): RichQuoteNode[] {
  const nodes: RichQuoteNode[] = [];
  let unknown = false;
  mapRichQuoteTexts(blocks, (text, id, code) => {
    const flat = getRichTextFlatText(text);
    if(flat) {
      nodes.push({text, id, flat, ...(unknown && {afterUnknown: true}), ...(code && {code})});
      unknown = false;
    }

    return text;
  }, {onUnknown: () => unknown = true});
  return nodes;
}

const getWrapped = (text: RichText): RichText | undefined => {
  return !isAtom(text) && text._ !== 'textPlain' && text._ !== 'textConcat' && 'text' in text ? text.text : undefined;
};

export function sliceRichText(text: RichText, from: number, to: number): RichText | undefined {
  let position = 0;
  const slice = (text: RichText): RichText | undefined => {
    const start = position;
    if(isAtom(text)) {
      position += getRichTextFlatText(text).length;
      const end = position;
      return (start === end ? from <= start && start < to : start < to && end > from) ? text : undefined;
    }

    let sliced: RichText | undefined;
    if(text._ === 'textPlain') {
      position += text.text.length;
      const [lower, upper] = [Math.max(from, start) - start, Math.min(to, position) - start];
      if(lower < upper) sliced = {_: 'textPlain', text: text.text.slice(lower, upper)};
    } else if(text._ === 'textConcat') {
      const texts = text.texts.map(slice).filter((part): part is RichText => !!part);
      if(texts.length) sliced = {_: 'textConcat', texts};
    } else {
      const wrapped = getWrapped(text);
      const child = wrapped && slice(wrapped);
      if(child) sliced = {...text, text: child} as RichText;
    }

    const end = position;
    if(start === end || end <= from || start >= to) return;
    return from <= start && end <= to ? text : sliced;
  };

  return slice(text);
}

function snapRichTextOffset(text: RichText, offset: number, up: boolean) {
  let position = 0, result = offset;
  const walk = (text: RichText) => {
    const start = position;
    if(isAtom(text)) {
      position += getRichTextFlatText(text).length;
      if(start < offset && offset < position) result = up ? position : start;
    } else if(text._ === 'textPlain') {
      position += text.text.length;
      if(start < offset && offset < position) {
        const offsets = getGraphemeOffsets(text.text);
        result = start + (up ? snapGraphemeOffsetUp : snapGraphemeOffsetDown)(offsets, offset - start);
      }
    } else if(text._ === 'textConcat') {
      text.texts.forEach(walk);
    } else {
      const wrapped = getWrapped(text);
      if(wrapped) walk(wrapped);
    }
  };

  walk(text);
  return result;
}

export function normalizeRichQuoteFragment(text: RichText): RichText | undefined {
  switch(text._) {
    case 'textImage':
      return;
    case 'textButton': {
      const label = getRichTextFlatText(text.text);
      return label ? {_: 'textPlain', text: label} : undefined;
    }
    case 'textConcat': {
      const texts = text.texts.map(normalizeRichQuoteFragment).filter((part): part is RichText => !!part);
      return texts.length ? {_: 'textConcat', texts} : undefined;
    }
    default: {
      const wrapped = getWrapped(text);
      if(!wrapped) return text;
      const child = normalizeRichQuoteFragment(wrapped);
      return child && {...text, text: child} as RichText;
    }
  }
}

const isBefore = (a: RichQuoteBoundary, b: RichQuoteBoundary) => a.index < b.index || (a.index === b.index && a.offset < b.offset);
const isTrimmable = (character: string) => character === ' ' || character === '\n';

/** The quote of what runs from `start` to `end` across `nodes`, made as the server checks it (iOS' makeRichReplyQuote): spaces and line breaks at either end left out, at most `RICH_QUOTE_MAX_FRAGMENTS` fragments and `maxLength` of what they read together, the rest cut off where a quote may end. None if nothing is taken */
export function makeRichQuote(
  nodes: RichQuoteNode[],
  start: RichQuoteBoundary,
  end: RichQuoteBoundary,
  maxLength: number
): {fragments: RichText[], offset: number} | undefined {
  const clampBoundary = ({index, offset}: RichQuoteBoundary): RichQuoteBoundary => ({
    index,
    offset: clamp(offset, 0, nodes[index].flat.length)
  });
  if(!nodes[start.index] || !nodes[end.index]) return;
  let [lower, upper] = [clampBoundary(start), clampBoundary(end)];
  if(isBefore(upper, lower)) [lower, upper] = [upper, lower];

  while(isBefore(lower, upper)) {
    const flat = nodes[lower.index].flat;
    if(lower.offset >= flat.length) lower = {index: lower.index + 1, offset: 0};
    else if(isTrimmable(flat[lower.offset])) ++lower.offset;
    else break;
  }

  while(isBefore(lower, upper)) {
    const flat = nodes[upper.index].flat;
    if(upper.offset <= 0) upper = {index: upper.index - 1, offset: nodes[upper.index - 1].flat.length};
    else if(isTrimmable(flat[upper.offset - 1])) --upper.offset;
    else break;
  }

  lower.offset = snapRichTextOffset(nodes[lower.index].text, lower.offset, false);
  upper.offset = snapRichTextOffset(nodes[upper.index].text, upper.offset, true);
  if(!isBefore(lower, upper)) return;

  const fragments: RichText[] = [];
  let remaining = maxLength;
  for(let index = lower.index; index <= upper.index && fragments.length < RICH_QUOTE_MAX_FRAGMENTS; ++index) {
    const node = nodes[index];
    // what the server counts in what cannot be read here is not known: the quote ends before it
    if(index > lower.index && node.afterUnknown) break;
    if(fragments.length) --remaining;
    const from = index === lower.index ? lower.offset : 0;
    let to = index === upper.index ? upper.offset : node.flat.length;
    let isCut = false;
    if(to - from > remaining) {
      to = snapRichTextOffset(node.text, from + Math.max(0, remaining), false);
      while(to > from && isTrimmable(node.flat[to - 1])) --to;
      to = snapRichTextOffset(node.text, to, false);
      isCut = true;
    }

    const sliced = to > from && sliceRichText(node.text, from, to);
    const fragment = sliced && normalizeRichQuoteFragment(sliced);
    if(fragment) {
      fragments.push(fragment);
      remaining -= getRichTextFlatText(fragment).length;
    } else if(!isCut) {
      // The fragments must be consecutive in the source. Reject the quote if a text in the run yields no fragment.
      return;
    }

    if(isCut) break;
  }

  if(!fragments.length) return;

  let offset = lower.offset;
  for(let index = 0; index < lower.index; ++index) {
    offset += nodes[index].flat.length + RICH_QUOTE_SEPARATOR.length;
  }

  return {fragments, offset};
}

/** What a selection copies: the blocks its texts stand in, as they stand, the first and last text only as far as taken, every text between whole (those no quote counts too: an empty paragraph, a file's caption, buttons' labels). What reads nothing (a picture, a divider) is left out */
export function sliceRichQuoteBlocks(
  blocks: PageBlock[],
  nodes: RichQuoteNode[],
  start: RichQuoteBoundary,
  end: RichQuoteBoundary
): PageBlock[] {
  const taken: Map<string, {from: number, to: number}> = new Map();
  for(let index = start.index; index <= end.index; ++index) {
    taken.set(nodes[index].id, {
      from: index === start.index ? start.offset : 0,
      to: index === end.index ? end.offset : nodes[index].flat.length
    });
  }

  const endId = nodes[end.index].id;
  let inside = false;
  return mapRichQuoteTexts(blocks, (text, id) => {
    const range = taken.get(id);
    if(!range) {
      return inside ? normalizeRichQuoteFragment(text) : undefined;
    }

    inside = id !== endId;
    const sliced = range.to > range.from ? sliceRichText(text, range.from, range.to) : undefined;
    return sliced && normalizeRichQuoteFragment(sliced);
  }, {copy: true});
}

/** Where a selection that took `runs` begins and ends: the first text's lowest offset, the last one's highest. What is drawn first is not always first in the message (a table cell spanning rows comes after the cells of its last row) */
export function getRichQuoteSelectionBoundaries(runs: {index: number, from: number, to: number}[]) {
  let start: RichQuoteBoundary | undefined, end: RichQuoteBoundary | undefined;
  for(const {index, from, to} of runs) {
    if(!start || isBefore({index, offset: from}, start)) start = {index, offset: from};
    if(!end || isBefore(end, {index, offset: to})) end = {index, offset: to};
  }

  return start && end ? {start, end} : undefined;
}

export function getRichQuoteTextWithEntities(fragments: RichText[]): TextWithEntities {
  const joined = joinRichTexts(fragments, RICH_QUOTE_SEPARATOR);
  return {...joined, entities: joined.entities.filter((entity) => QUOTE_ENTITY_TYPES.has(entity._))};
}

/**
 * What a rich quote's fragments read, one under another, as the message's texts read them (`quote_offset` is counted
 * in those): not as drawn, an emoji completed there
 */
export function getRichQuoteFlatText(fragments: RichText[]) {
  return fragments.map(getRichTextFlatText).join(RICH_QUOTE_SEPARATOR);
}

/** Whether the texts of `blocks` have the quote of `text` at `offset` in them, or anywhere when that is not known. When a part of a message does not, the quote is in its rest: past the part's end, or moved there by an edit, the offset gone stale */
export function reachesRichQuote(blocks: PageBlock[], text: string, offset?: number) {
  const flat = getRichQuoteNodes(blocks).map((node) => node.flat).join(RICH_QUOTE_SEPARATOR);
  return offset === undefined ? flat.includes(text) : flat.startsWith(text, offset);
}

export function getReplyQuote(replyTo: MessageReplyHeader.messageReplyHeader | InputReplyTo.inputReplyToMessage) {
  if(replyTo.quote_rich?.length) {
    const {text, entities} = getRichQuoteTextWithEntities(replyTo.quote_rich);
    return {text, entities, offset: replyTo.quote_offset, rich: replyTo.quote_rich};
  }

  if(replyTo.quote_text) {
    return {text: replyTo.quote_text, entities: replyTo.quote_entities, offset: replyTo.quote_offset};
  }
}
