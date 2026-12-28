import type {MessageEntity, PageBlock, PageListItem, PageListOrderedItem, RichMessage, RichText} from '@layer';
import type {LocalTextWithEntities} from '@types';
import {MARKDOWN_ADDRESS, MARKDOWN_ENTITIES, MARKDOWN_ENTITIES_TYPES} from '@lib/richTextProcessor';
import parseMarkdown from '@lib/richTextProcessor/parseMarkdown';
import findRichText from '@lib/richTextProcessor/findRichText';
import {EMPTY_RICH_TEXT} from '@lib/richTextProcessor/concatRichText';
import {concatTextsWithEntities} from '@lib/richTextProcessor/concatTextsWithEntities';
import {richMessageOfBlocks, richMessageToPlainMessage} from '@lib/richMessage';
import normalizeLineBreaks from '@helpers/string/normalizeLineBreaks';
import {telegramTextToTiptapInlineContent} from '@components/chat/inputEditor/model';
import {inlineContentToRichText} from '@components/chat/inputEditor/richMessage';
import {
  DEFAULT_RICH_MESSAGE_LIMITS,
  isRichTextEmail,
  isRichTextUrl,
  validateRichMessage,
  type RichMessageLimits
} from '@appManagers/utils/richMessage/validateRichMessage';
import {findBacktickRun, forEachCodeSpan, isEscaped, matchPairs} from '@lib/richTextProcessor/inlineMarkdownToRichText';
import {
  blockquoteOf,
  isTableSeparatorLine,
  lineIndent,
  markdownTableBlock,
  markdownTableRow,
  parseAlignments,
  plainOrEmpty,
  splitTableCells,
  tableHeaderAt
} from '@lib/richTextProcessor/parseMarkdownToPage';

/*
 * Markdown pasted as text, read as Telegram Desktop reads it (iv/editor/iv_editor_clipboard_import.cpp,
 * ParseMarkdownBlocks and ParseMarkdownInline): a line at a time, each line a block of its own, and inline marks
 * found by a scan. Beside tdesktop's reading: `_-_` is the underline Telegram's markdown here has, a blank line between
 * two paragraphs stays (a message's paragraphs have no space between them), an ordered list keeps the number it starts
 * at, a line of backticks with more of them after is inline code rather than a fence, code spans are CommonMark's
 * (a run of backticks to the next as long), no marker opens in an address, as in what is typed and sent, and what would
 * make a message the server refuses stays text.
 */

// tdesktop's: no longer than a rich message, nor kMaxMarkdownImportLength; quotes no deeper than kMaxMarkdownQuoteDepth
const MAX_LENGTH = 256 * 1024;
const MAX_QUOTE_DEPTH = 8;

const ESCAPABLE = new Set('\\*_~|`[]()#!-.>');

// tdesktop's table, each marker applying Telegram's markdown it stands for (`*` and `_` are `__`)
const {'**': BOLD, '__': ITALIC} = MARKDOWN_ENTITIES;
const MARKERS: {marker: string, entities: MessageEntity['_'][], wordBounded?: boolean}[] = [
  {marker: '_-_', entities: [MARKDOWN_ENTITIES['_-_']], wordBounded: true},
  {marker: '***', entities: [BOLD, ITALIC]},
  {marker: '___', entities: [BOLD, ITALIC], wordBounded: true},
  {marker: '**', entities: [BOLD]},
  {marker: '__', entities: [ITALIC], wordBounded: true},
  {marker: '~~', entities: [MARKDOWN_ENTITIES['~~']]},
  {marker: '||', entities: [MARKDOWN_ENTITIES['||']]},
  {marker: '*', entities: [ITALIC], wordBounded: true},
  {marker: '_', entities: [ITALIC], wordBounded: true}
];

const isSpace = (ch: string) => !!ch && /\s/.test(ch);
const isWordChar = (ch: string) => !!ch && /[\p{L}\p{N}]/u.test(ch);

// `blocks`: what is left of a message's blocks, which tdesktop's parse allots too (here a table's row and a list's item
// count as blocks, as the server counts them), so that the field never pads a table out of short rows past a
// message's size
type Parse = {marked: boolean, blocks: number, limits: RichMessageLimits};

const allot = (parse: Parse, blocks = 1) => (parse.blocks -= blocks) >= 0;

// tdesktop's: a scheme, `www.` or `mailto:` — and only where a message can carry the link: one it refuses would make
// the whole message unsendable. Nor a user's link, which the field makes a mention of: one that needs the user's
// access hash, which a paste does not bring
export function linkUrl(inside: string) {
  const trimmed = inside.trim(), close = trimmed.indexOf('>');
  // CommonMark's destination in angle brackets, which may hold spaces; else up to a title
  const url = !trimmed.startsWith('<') ? trimmed.split(' ', 1)[0] : close > 0 ? trimmed.slice(1, close) : '';
  if(!url) return;
  if(url.startsWith('mailto:')) return isRichTextEmail(url.slice('mailto:'.length)) ? url : undefined;
  const target = url.startsWith('www.') ? 'https://' + url : url;
  // a scheme where it starts: one further on (`page?go=https://…`) is a relative address, which leads elsewhere
  return /^[a-z][a-z\d+.-]*:\/\//i.test(target) && isRichTextUrl(target) && !target.startsWith('tg://user?') ? target : undefined;
}

/**
 * A line's inline marks. A search finds the first place from a position on, which is the same for any later position
 * up to it: each is remembered, and a line of openers is not read again for each (tdesktop's scan is quadratic there).
 */
function parseInline(text: string, parse: Parse, into: LocalTextWithEntities = {text: '', entities: []}, depth = 0) {
  // marks nested deeper than a message holds leave the paste text, before a line of thousands of nested links runs
  // the stack out
  if(depth > parse.limits.maxDepth) {
    parse.blocks = -1;
    into.text += text;
    return into;
  }
  const searches = new Map<string, {from: number, found: number}>();
  const search = (key: string, from: number, find: (from: number) => number) => {
    const last = searches.get(key);
    if(last && from >= last.from && (last.found === -1 || from <= last.found)) return last.found;
    const found = find(from);
    searches.set(key, {from, found});
    return found;
  };
  let parens: Map<number, number>, brackets: Map<number, number>, codeMask: Uint8Array;
  // the line's code spans, backticks included, as the scan below finds them: no marker closes inside one
  // (`||use `a||b`||` is one spoiler)
  const inCode = (at: number) => (codeMask ??= codeSpans())[at] === 1;
  const codeSpans = () => {
    const mask = new Uint8Array(text.length);
    forEachCodeSpan(text, (start, end) => mask.fill(1, start, end));
    return mask;
  };
  const formatted = (inner: string, entities: MessageEntity[]) => {
    const start = into.text.length, count = into.entities.length;
    parseInline(inner, parse, into, depth + 1);
    // the field's code takes no other mark: in a spoiler or a link, whose text has to stay hidden or lead somewhere, a
    // code span is its text; and a link in a link (a badge's picture in its link, `[![CI](badge.svg)](ci)`) leads where
    // the outer one does
    const inLink = entities.some(({_}) => _ === 'messageEntityTextUrl');
    if(inLink || entities.some(({_}) => _ === 'messageEntitySpoiler')) {
      for(let i = into.entities.length - 1; i >= count; --i) {
        const type = into.entities[i]._;
        if(type === 'messageEntityCode' || (inLink && type === 'messageEntityTextUrl')) into.entities.splice(i, 1);
      }
    }
    entities.forEach((entity) => into.entities.push({...entity, offset: start, length: into.text.length - start}));
    parse.marked = true;
  };

  const address = new RegExp(MARKDOWN_ADDRESS, 'y');
  let addressEnd = 0;
  let literalFrom = 0;
  const flush = (till: number) => into.text += text.slice(literalFrom, till);
  for(let i = 0; i < text.length;) {
    const ch = text[i];
    if(ch === '\\' && ESCAPABLE.has(text[i + 1])) {
      flush(i);
      into.text += text[i + 1];
      parse.marked = true;
      literalFrom = i += 2;
      continue;
    }

    if(ch === '`') {
      let run = i;
      while(text[run] === '`') ++run;
      const length = run - i;
      const closer = search('`' + length, run, (from) => findBacktickRun(text, from, length));
      if(closer > run) {
        flush(i);
        const start = into.text.length;
        into.text += text.slice(run, closer);
        into.entities.push({_: 'messageEntityCode', offset: start, length: closer - run});
        parse.marked = true;
        literalFrom = i = closer + length;
      } else {
        i = run;
      }
      continue;
    }

    if(ch === '<') {
      const closer = search('>', i + 1, (from) => text.indexOf('>', from));
      // an address holds no `<`: each `>` is read for the last `<` before it alone
      const opener = search('<', i + 1, (from) => text.indexOf('<', from));
      const url = closer > i + 1 && (opener === -1 || opener > closer) && linkUrl(text.slice(i + 1, closer));
      if(url) {
        flush(i);
        const start = into.text.length;
        into.text += text.slice(i + 1, closer);
        into.entities.push({_: 'messageEntityTextUrl', offset: start, length: closer - i - 1, url});
        parse.marked = true;
        literalFrom = i = closer + 1;
        continue;
      }
    } else if(ch === '[' || (ch === '!' && text[i + 1] === '[')) {
      const open = ch === '!' ? i + 1 : i;
      const closeBracket = (brackets ??= matchPairs(text, '[', ']', inCode)).get(open) ?? -1;
      const closeParen = text[closeBracket + 1] === '(' ? (parens ??= matchPairs(text, '(', ')')).get(closeBracket + 1) ?? -1 : -1;
      const url = closeBracket > open + 1 && closeParen > closeBracket + 2 && linkUrl(text.slice(closeBracket + 2, closeParen));
      if(url) {
        flush(i);
        formatted(text.slice(open + 1, closeBracket), [{_: 'messageEntityTextUrl', offset: 0, length: 0, url}]);
        literalFrom = i = closeParen + 1;
        continue;
      }
    } else if(ch === ':' || ch === '.') {
      address.lastIndex = i;
      if(i >= addressEnd && address.test(text)) addressEnd = address.lastIndex;
    } else if(i >= addressEnd) {
      // tdesktop's order: a marker with no closer gives way to the next one at the same place (`**a*` is `*a` italic)
      const matched = MARKERS.some(({marker, entities, wordBounded}) => {
        if(!text.startsWith(marker, i) || (wordBounded && isWordChar(text[i - 1]))) return false;
        const contentFrom = i + marker.length;
        if(contentFrom >= text.length || isSpace(text[contentFrom])) return false;
        const closer = search(marker, contentFrom + 1, (from) => {
          for(let j = text.indexOf(marker, from); j !== -1; j = text.indexOf(marker, j + 1)) {
            if(isSpace(text[j - 1]) || (wordBounded && isWordChar(text[j + marker.length]))) continue;
            // an escaped marker is text, and so is one in code
            if(!isEscaped(text, j) && !inCode(j) && !inCode(j + marker.length - 1)) return j;
          }
          return -1;
        });
        if(closer === -1) return false;
        flush(i);
        formatted(text.slice(contentFrom, closer), entities.map((type) => ({_: type, offset: 0, length: 0} as MessageEntity)));
        literalFrom = i = closer + marker.length;
        return true;
      });
      if(matched) continue;
    }

    ++i;
  }
  flush(text.length);
  return into;
}

const toRichText = ({text, entities}: LocalTextWithEntities) => inlineContentToRichText(telegramTextToTiptapInlineContent(text, entities));
const inlineRichText = (text: string, parse: Parse) => toRichText(parseInline(text, parse));

function isDividerLine(trimmed: string) {
  return trimmed.length >= 3 && '-*_'.includes(trimmed[0]) &&
    [...trimmed].every((ch) => ch === trimmed[0] || ch === ' ') &&
    [...trimmed].filter((ch) => ch === trimmed[0]).length >= 3;
}

const isSetextH1Line = (trimmed: string) => !!trimmed && /^=+$/.test(trimmed);

const HEADING_RE = /^(#{1,6}) /;

// another block's start, by this parser's own reading of a line: it ends a table, a pipe in it or not (a row of
// dashes, `- | -`, stays a row)
function startsBlock(line: string) {
  const trimmed = line.trim();
  return HEADING_RE.test(trimmed) || trimmed.startsWith('>') || trimmed.startsWith('```') ||
    (!!listMarker(line) && !isTableSeparatorLine(line));
}

// tdesktop's QChar::isDigit: a decimal digit of any script (`١.` an Arabic list's first), each in one of Unicode's
// runs of ten from zero, which may stand side by side
const DIGIT_RE = /^\p{Nd}/u;
const DIGITS_RE = /^\p{Nd}{1,9}/u;
function decimalValue(digits: string) {
  let value = 0;
  for(const ch of digits) {
    const code = ch.codePointAt(0)!;
    let first = code;
    while(DIGIT_RE.test(String.fromCodePoint(first - 1))) --first;
    value = value * 10 + (code - first) % 10;
  }
  return value;
}

function listMarker(line: string) {
  const indent = lineIndent(line);
  let i = /^[ \t]*/.exec(line)?.[0].length ?? 0;
  let ordered = false, number = 1;
  if('-*+'.includes(line[i] ?? '\n')) {
    ++i;
  } else if(DIGIT_RE.test(line[i] ?? '')) {
    const digits = DIGITS_RE.exec(line.slice(i))?.[0];
    if(!digits) return;
    i += digits.length;
    if(line[i] !== '.' && line[i] !== ')') return;
    ++i;
    ordered = true;
    number = decimalValue(digits);
  } else {
    return;
  }
  if(line[i] !== ' ') return;
  while(line[i] === ' ') ++i;
  let task: ListItemDraft['task'];
  if(line[i] === '[' && line[i + 2] === ']' && (i + 3 === line.length || line[i + 3] === ' ') && ' xX'.includes(line[i + 1])) {
    task = line[i + 1] === ' ' ? 'unchecked' : 'checked';
    i += 3;
    while(line[i] === ' ') ++i;
  }
  return {indent, ordered, number, task, contentFrom: i};
}

type ListItemDraft = {text: RichText, task?: 'checked' | 'unchecked', blocks: PageBlock[]};
type ListDraft = {ordered: boolean, start: number, items: ListItemDraft[]};

function listBlock({ordered, start, items}: ListDraft): PageBlock {
  const pFlagsOf = ({task}: ListItemDraft) => task ? {checkbox: true as const, checked: task === 'checked' ? true as const : undefined} : {};
  if(ordered) {
    return {
      _: 'pageBlockOrderedList',
      pFlags: {},
      start: start !== 1 ? start : undefined,
      items: items.map((item): PageListOrderedItem => item.blocks.length ?
        {_: 'pageListOrderedItemBlocks', pFlags: pFlagsOf(item), blocks: item.blocks} :
        {_: 'pageListOrderedItemText', pFlags: pFlagsOf(item), text: item.text})
    };
  }
  return {
    _: 'pageBlockList',
    items: items.map((item): PageListItem => item.blocks.length ?
      {_: 'pageListItemBlocks', pFlags: pFlagsOf(item), blocks: item.blocks} :
      {_: 'pageListItemText', pFlags: pFlagsOf(item), text: item.text})
  };
}

function parseBlocks(text: string, parse: Parse, depth: number): PageBlock[] {
  const out: PageBlock[] = [];
  const lines = normalizeLineBreaks(text).split('\n');
  // the list blocks are drafts until the lines are read: a nested list moves into the item before it
  const lists = new Map<PageBlock, ListDraft>();
  let blankLines = 0;
  for(let index = 0; index < lines.length && parse.blocks >= 0;) {
    const line = lines[index];
    const trimmed = line.trim();
    if(!trimmed) {
      ++blankLines;
      ++index;
      continue;
    }
    const blankLinesBefore = blankLines;
    blankLines = 0;

    if(!allot(parse)) break;

    // a fence of three backticks or more, closed by a line of as many (four hold an example of three); one with more
    // backticks after is inline code
    const fence = /^(`{3,})([^`]*)$/.exec(trimmed);
    if(fence) {
      const closing = new RegExp(`^\`{${fence[1].length},}$`);
      const content: string[] = [];
      for(++index; index < lines.length && !closing.test(lines[index].trim()); ++index) content.push(lines[index]);
      if(index < lines.length) ++index;
      out.push({_: 'pageBlockPreformatted', text: plainOrEmpty(content.join('\n')), language: fence[2].trim()});
      parse.marked = true;
      continue;
    }

    const heading = HEADING_RE.exec(trimmed);
    if(heading) {
      out.push({
        _: `pageBlockHeading${heading[1].length}` as PageBlock.pageBlockHeading1['_'],
        text: inlineRichText(trimmed.slice(heading[0].length).trim(), parse)
      });
      parse.marked = true;
      ++index;
      continue;
    }

    if(isDividerLine(trimmed)) {
      out.push({_: 'pageBlockDivider'});
      parse.marked = true;
      ++index;
      continue;
    }

    if(trimmed.startsWith('>') && depth < MAX_QUOTE_DEPTH) {
      const inner: string[] = [];
      for(; index < lines.length && lines[index].trim().startsWith('>'); ++index) {
        const stripped = lines[index].trim().slice(1);
        inner.push(stripped.startsWith(' ') ? stripped.slice(1) : stripped);
      }
      out.push(blockquoteOf(parseBlocks(inner.join('\n'), parse, depth + 1), EMPTY_RICH_TEXT));
      parse.marked = true;
      continue;
    }

    const table = tableHeaderAt(lines, index);
    if(table) {
      let end = index + 2;
      while(end < lines.length && lines[end].includes('|') && !startsBlock(lines[end])) ++end;
      const width = table.cells.length;
      // a table wider than a message's leaves the paste text: its rows read as other blocks would be half of it
      if(width > parse.limits.maxTableColumns) {
        parse.blocks = -1;
        break;
      }
      // its rows allotted before they are padded
      if(!allot(parse, end - index - 1)) break;
      const aligns = parseAlignments(table.separators);
      const toRichText = (value: string) => inlineRichText(value, parse);
      const rows = [markdownTableRow(table.cells, true, aligns, toRichText)];
      for(index += 2; index < end; ++index) {
        const cells = splitTableCells(lines[index]).slice(0, width);
        while(cells.length < width) cells.push('');
        rows.push(markdownTableRow(cells, false, aligns, toRichText));
      }
      out.push(markdownTableBlock(rows));
      parse.marked = true;
      continue;
    }

    if(listMarker(line)) {
      const stack: {indent: number, list: ListDraft}[] = [];
      const startList = (item: NonNullable<ReturnType<typeof listMarker>>) => {
        const draft: ListDraft = {ordered: item.ordered, start: item.number, items: []};
        const block = {} as PageBlock;
        lists.set(block, draft);
        const parent = stack[stack.length - 1];
        if(!parent) {
          out.push(block);
        } else {
          const owner = parent.list.items[parent.list.items.length - 1];
          if(owner.text._ !== 'textEmpty') {
            owner.blocks.push({_: 'pageBlockParagraph', text: owner.text});
            owner.text = EMPTY_RICH_TEXT;
          }
          owner.blocks.push(block);
        }
        return draft;
      };
      for(; index < lines.length; ++index) {
        const item = listMarker(lines[index]);
        if(!item) break;
        while(stack.length && item.indent < stack[stack.length - 1].indent) stack.pop();
        if(stack.length && item.indent === stack[stack.length - 1].indent && stack[stack.length - 1].list.ordered !== item.ordered) {
          if(stack.length > 1) stack.pop();
          else break;
        }
        // each item a block, the list's first line having had one for the list
        if(!allot(parse)) break;
        if(!stack.length || item.indent > stack[stack.length - 1].indent) stack.push({indent: item.indent, list: startList(item)});
        stack[stack.length - 1].list.items.push({
          text: inlineRichText(lines[index].slice(item.contentFrom), parse),
          task: item.task,
          blocks: []
        });
        parse.marked = true;
      }
      continue;
    }

    if(index + 1 < lines.length && isSetextH1Line(lines[index + 1].trim())) {
      out.push({_: 'pageBlockHeading1', text: inlineRichText(trimmed, parse)});
      parse.marked = true;
      index += 2;
      continue;
    }

    if(out[out.length - 1]?._ === 'pageBlockParagraph' && allot(parse, blankLinesBefore)) {
      for(let k = 0; k < blankLinesBefore; ++k) out.push({_: 'pageBlockParagraph', text: EMPTY_RICH_TEXT});
    }
    out.push({_: 'pageBlockParagraph', text: inlineRichText(trimmed, parse)});
    ++index;
  }

  // the drafts in place of their blocks, inner lists first: an item's blocks hold the lists nested in it
  const finish = (blocks: PageBlock[]): PageBlock[] => blocks.map((block) => {
    const draft = lists.get(block);
    if(!draft) return block;
    draft.items.forEach((item) => item.blocks = finish(item.blocks));
    return listBlock(draft);
  });
  return finish(out);
}

export type PastedMarkdownOffer = ({offer: 'field'} & LocalTextWithEntities) | {offer: 'premium'};

/**
 * The pasted text's Markdown, read as tdesktop reads a paste, as a message of `limits` (the server's); undefined where
 * the text holds none.
 */
export function parsePastedMarkdown(
  text: string,
  limits: RichMessageLimits = DEFAULT_RICH_MESSAGE_LIMITS
): RichMessage.richMessage | undefined {
  if(!text || text.length > Math.min(MAX_LENGTH, limits.lengthLimit)) return;
  const parse: Parse = {marked: false, blocks: limits.maxBlocks, limits};
  const blocks = parseBlocks(text, parse, 0);
  // more than a message holds stays text (tdesktop cuts it, which loses the rest), as does what the server refuses: a
  // paste is no reason for a message that cannot be sent. All but the size in bytes, which only the worker measures
  if(!parse.marked || !blocks.length || parse.blocks < 0 || !validateRichMessage(blocks, limits).valid) return;
  return richMessageOfBlocks(blocks);
}

// the run of characters `test` takes at each edge, read from the edge in: a pattern anchored at the end is tried again
// from every space of a long run of them inside
function edges(text: string, test: (ch: string) => boolean) {
  let start = 0, end = text.length;
  while(start < end && test(text[start])) ++start;
  while(end > start && test(text[end - 1])) --end;
  return {start: text.slice(0, start), end: text.slice(end)};
}

/**
 * What the paste has before its first words and after its last, which the reading trims. A paste into the middle of
 * a line keeps the spaces between it and the words around it where it joins that line; a line break keeps it off
 * the line, and each one more is an empty line, as a paste of the text lays them.
 */
export function pastedEdges(text: string) {
  const {start, end} = edges(normalizeLineBreaks(text), isSpace);
  const edge = (whitespace: string) => {
    const breaks = whitespace.split('\n').length - 1;
    return {spaces: breaks ? '' : whitespace, breaks};
  };
  return {start: edge(start), end: edge(end)};
}

const PLAIN_MESSAGE_RICH_TEXTS = new Set<RichText['_']>([
  'textBold',
  'textConcat',
  'textEmail',
  'textEmpty',
  'textFixed',
  'textItalic',
  'textPhone',
  'textPlain',
  'textSpoiler',
  'textStrike',
  'textUnderline',
  'textUrl'
]);

const fitsPlainMessageText = (text: RichText) => !findRichText(text, (piece) => !PLAIN_MESSAGE_RICH_TEXTS.has(piece._));

// tdesktop's `SerializeAsSimple`: paragraphs, code and quotes
function fitsPlainMessage(block: PageBlock): boolean {
  switch(block._) {
    case 'pageBlockParagraph':
      return fitsPlainMessageText(block.text);
    case 'pageBlockPreformatted':
      return true;
    case 'pageBlockBlockquote':
      return fitsPlainMessageText(block.text);
    case 'pageBlockBlockquoteBlocks':
      return block.blocks.every((child) => child._ === 'pageBlockParagraph' && fitsPlainMessageText(child.text));
    default:
      return false;
  }
}

// tdesktop's `MarkdownBlocksCarryStructure`: a list reads the same as text in the field, its checkboxes do not
function carriesStructure(block: PageBlock): boolean {
  switch(block._) {
    case 'pageBlockParagraph':
    case 'pageBlockPreformatted':
    case 'pageBlockBlockquote':
      return false;
    case 'pageBlockBlockquoteBlocks':
      return block.blocks.some(carriesStructure);
    case 'pageBlockList':
    case 'pageBlockOrderedList':
      return block.items.some((item) => item.pFlags.checkbox || ('blocks' in item && item.blocks.some(carriesStructure)));
    default:
      return true;
  }
}

const normalizeLines = (text: string) => text.split('\n').map((line) => line.trim()).join('\n').trim();

// what the send path's Markdown makes, and what the paste's does that it could: the rest (a plain message's emoji, …)
// is the same either way
const FORMATTING = new Set<MessageEntity['_']>([...MARKDOWN_ENTITIES_TYPES, 'messageEntityTextUrl', 'messageEntityBlockquote']);

// the words and what formats them, a link's or code's target included, wherever the lines' spaces put them, and
// whichever way an emoji is drawn (a plain message's takes its emoji presentation selector)
function formatting({text, entities}: LocalTextWithEntities) {
  const words = (value: string) => value.replace(/\uFE0F/g, '');
  const marks = entities.filter((entity) => FORMATTING.has(entity._)).map((entity) => [
    entity._,
    words(text.substr(entity.offset ?? 0, entity.length)),
    'url' in entity ? entity.url : 'language' in entity ? entity.language : ''
  ].join('\u0000'));
  return [normalizeLines(words(text)), ...marks.sort()].join('\u0001');
}

type RichTextTarget = {richTextTarget?: string};

/**
 * What a field that holds only a plain message offers for Markdown pasted into it as text, in tdesktop's order:
 * the formatting a plain message carries, where it is more than the field makes of the text itself when it sends it,
 * or Premium, for what only a rich message carries.
 */
export function pastedMarkdownOffer(text: string, message: RichMessage.richMessage): PastedMarkdownOffer | undefined {
  if(message.blocks.every(fitsPlainMessage)) {
    const plain = richMessageToPlainMessage(message);
    // a labelled address is a plain message's link to it: the field keeps no email entity of other text
    const entities = plain.entities.map((entity): MessageEntity => {
      const target = (entity as MessageEntity & RichTextTarget).richTextTarget;
      return entity._ === 'messageEntityEmail' && target && target !== plain.text.substr(entity.offset, entity.length) ?
        {_: 'messageEntityTextUrl', offset: entity.offset, length: entity.length, url: 'mailto:' + target} :
        entity;
    });
    // untrimmed: the comparison sees past the lines' spaces itself
    const [sentText, sentEntities] = parseMarkdown(text, [], true);
    if(formatting({text: plain.text, entities}) === formatting({text: sentText, entities: sentEntities})) return;
    // what the paste had round it, line breaks too: what is applied stands where the paste stood; a quote's or code's
    // edge takes no spaces, which would leave it no whole line
    const {start, end} = edges(normalizeLineBreaks(text), isSpace);
    const atLine = (whitespace: string, block: PageBlock) => block._ === 'pageBlockParagraph' ?
      whitespace :
      whitespace.replace(/[^\n]/g, '');
    const applied = concatTextsWithEntities([
      {text: atLine(start, message.blocks[0])},
      {text: plain.text, entities},
      {text: atLine(end, message.blocks[message.blocks.length - 1])}
    ]);
    return {offer: 'field', text: applied.text, entities: applied.entities};
  }

  return message.blocks.some(carriesStructure) ? {offer: 'premium'} : undefined;
}
