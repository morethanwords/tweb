/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import {Page, PageBlock, PageListItem, PageListOrderedItem, PageTableCell, PageTableRow, RichText} from '@layer';
import lastItem from '@helpers/array/lastItem';
import normalizeLineBreaks from '@helpers/string/normalizeLineBreaks';
import inlineMarkdownToRichText, {sliceToLast, stripComments} from '@lib/richTextProcessor/inlineMarkdownToRichText';
import anchorHref from '@lib/richTextProcessor/anchorHref';
import {hasItemBlocks} from '@appManagers/utils/richMessage/toggleChecklist';

const FENCED_OPEN_RE = /^([ \t]*)(`{3,}|~{3,})(.*)$/;
const FENCED_CLOSE_RE = /^([ \t]*)(`{3,}|~{3,})[ \t]*$/;
const MAX_FENCE_INDENT = 3;
// a received file may nest without end; iOS holds quotes and HTML to as many (MarkdownSafetyLimits)
const MAX_NESTING = 64;

type FencedCodeOpen = {indent: number, marker: string, language: string};
const DIVIDER_RE = /^([-*_])\1{2,}\s*$/;
const ATX_RE = /^(#{1,6})\s+(\S.*)$/;
// closing marks stand apart from the text (`## a ##`), unlike the last character of `# C#`
const ATX_CLOSING_RE = /\s#+$/;
const BLOCKQUOTE_RE = /^>\s?(.*)$/;
const UNORDERED_RE = /^(\s*)([*\-+•])\s+(.+)$/;
const ORDERED_RE = /^(\s*)(\d+)([.)])\s+(.+)$/;
const INDENTED_CODE_RE = /^( {4}|\t)(.*)$/;
const REF_LINK_DEF_RE = /^ {0,3}\[([^\]\n^][^\]\n]*)\]:\s+(\S+)(?:\s+["'][^"']*["'])?\s*$/;
const FOOTNOTE_DEF_RE = /^ {0,3}\[\^([^\]\n]+)\]:\s+(.*)$/;
const TABLE_LINE_RE = /^\s*\|.*\|\s*$/;
const TABLE_SEPARATOR_CHARS_RE = /^[\s|:-]*$/;
const TASK_RE = /^\[([ xX])\]\s+(.*)$/;
const MATH_BLOCK_RE = /^\$\$\s*$/;
const DEFLIST_DEF_RE = /^:\s+(.+)$/;
const DETAILS_OPEN_RE = /^\s*<details\b[^>]*>/i;
const DETAILS_CLOSE_RE = /<\/details\s*>/i;
const SUMMARY_CLOSE_RE = /<\/summary\s*>/gi;
const SUMMARY_RE = /<summary\b[^<>]*>([\s\S]*?)<\/summary\s*>/i;
const BLOCKQUOTE_ATTRIBUTION_RE = /^(?:—|–|--)\s+(.+)$/;

type Refs = Map<string, string>;

export function plainOrEmpty(text: string): RichText {
  return text ? {_: 'textPlain', text} : {_: 'textEmpty'};
}

function slugifyHeading(text: string): string {
  return text
  .toLowerCase()
  .replace(/<[^<>]+>/g, '')
  .replace(/[`*_~]/g, '')
  .replace(/[^\w\s-]/g, '')
  .trim()
  .replace(/\s+/g, '-');
}

// Dynamic scope of the id→number map of the document being parsed, so module-level helpers render `[^id]` without threading it; parsing is synchronous and the recursive <details> parse save/restores it.
let activeFootnoteNumbers: Map<string, number> | undefined;

function inlineToRichText(raw: string, refs: Refs): RichText {
  return inlineMarkdownToRichText(raw, refs, activeFootnoteNumbers);
}

function makeListItem(content: string, num: string, isOrdered: boolean, refs: Refs): PageListItem | PageListOrderedItem {
  const task = TASK_RE.exec(content);
  const text = inlineToRichText(task ? task[2] : content, refs);
  const pFlags: PageListItem.pageListItemText['pFlags'] = {};
  if(task) {
    pFlags.checkbox = true;
    if(task[1].toLowerCase() === 'x') pFlags.checked = true;
  }
  return isOrdered ?
    {_: 'pageListOrderedItemText', pFlags, num, text} :
    {_: 'pageListItemText', pFlags, text};
}

function isListItemLine(line: string): boolean {
  return UNORDERED_RE.test(line) || ORDERED_RE.test(line);
}

function nextContentLine(lines: string[], from: number, skipLines: Set<number>): number {
  let i = from;
  while(i < lines.length && (skipLines.has(i) || lines[i].trim() === '')) ++i;
  return i;
}

function columnWidth(prefix: string): number {
  let n = 0;
  for(const ch of prefix) n += ch === '\t' ? 4 - (n % 4) : 1;
  return n;
}

function matchFencedCodeOpen(line: string, maxIndent = MAX_FENCE_INDENT): FencedCodeOpen | null {
  const m = FENCED_OPEN_RE.exec(line);
  if(!m) return null;
  const indent = lineIndent(m[1]);
  if(indent > maxIndent) return null;
  const marker = m[2];
  const rest = m[3];
  // CommonMark §4.5: backtick fence info strings cannot contain backticks (keeps single-line ```x``` inline code).
  if(marker[0] === '`' && rest.includes('`')) return null;
  const language = rest.trim().split(/\s+/, 1)[0] || '';
  return {indent, marker, language};
}

function isFencedCodeClose(line: string, openMarker: string, maxIndent = MAX_FENCE_INDENT): boolean {
  const m = FENCED_CLOSE_RE.exec(line);
  if(!m || lineIndent(m[1]) > maxIndent) return false;
  return m[2][0] === openMarker[0] && m[2].length >= openMarker.length;
}

function stripLeadingIndent(line: string, count: number): string {
  if(count <= 0) return line;
  let i = 0;
  let col = 0;
  while(i < line.length && col < count) {
    if(line[i] === ' ') {
      ++col;
      ++i;
    } else if(line[i] === '\t') {
      const next = col + (4 - (col % 4));
      if(next > count) {
        return ' '.repeat(next - count) + line.slice(i + 1);
      }
      col = next;
      ++i;
    } else {
      break;
    }
  }
  return line.slice(i);
}

function parseFencedCodeBlock(
  lines: string[],
  startIdx: number,
  fence: FencedCodeOpen,
  containerIndent = 0
): {endIdx: number, block: PageBlock.pageBlockPreformatted} {
  const codeLines: string[] = [];
  const closeMaxIndent = containerIndent + MAX_FENCE_INDENT;
  let j = startIdx + 1;
  while(j < lines.length) {
    const line = lines[j];
    if(containerIndent > 0 && line.trim() !== '' && lineIndent(line) < containerIndent) {
      break;
    }
    if(isFencedCodeClose(line, fence.marker, closeMaxIndent)) {
      ++j;
      break;
    }
    codeLines.push(stripLeadingIndent(line, fence.indent));
    ++j;
  }
  return {
    endIdx: j,
    block: {
      _: 'pageBlockPreformatted',
      text: plainOrEmpty(codeLines.join('\n')),
      language: fence.language
    }
  };
}

function isBlockStart(line: string): boolean {
  return !!matchFencedCodeOpen(line) ||
    DIVIDER_RE.test(line) ||
    ATX_RE.test(line) ||
    BLOCKQUOTE_RE.test(line) ||
    isListItemLine(line) ||
    INDENTED_CODE_RE.test(line) ||
    TABLE_LINE_RE.test(line) ||
    MATH_BLOCK_RE.test(line) ||
    DETAILS_OPEN_RE.test(line) ||
    REF_LINK_DEF_RE.test(line) ||
    FOOTNOTE_DEF_RE.test(line);
}

export function splitTableCells(line: string): string[] {
  let s = line.trim();
  if(s.startsWith('|')) s = s.slice(1);
  if(s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  s = s.replace(/\\\|/g, '\x05');
  return s.split('|').map((c) => c.trim().replace(/\x05/g, '|'));
}

// the dash looked for apart: one pattern for both backtracks over a long row of dashes, quadratically
export function isTableSeparatorLine(line: string): boolean {
  return line.includes('|') && line.includes('-') && TABLE_SEPARATOR_CHARS_RE.test(line);
}

// GFM's rules, as tdesktop reads them: the pipes at a row's edges may be left out and a column's separator is a dash
// or more, but the separator row has as many cells as the header
export function tableHeaderAt(lines: string[], index: number) {
  const line = lines[index];
  if(!line.includes('|') || !isTableSeparatorLine(lines[index + 1] ?? '')) return;
  const cells = splitTableCells(line);
  const separators = splitTableCells(lines[index + 1]);
  return cells.length === separators.length ? {cells, separators} : undefined;
}

// another block ends a table, as GFM has it, a pipe in it or not; a row of dashes (`- | -`) is a row, not a list
function endsTable(line: string) {
  return !TABLE_LINE_RE.test(line) && !isTableSeparatorLine(line) && isBlockStart(line);
}

type TableAlign = 'left' | 'center' | 'right';

export function parseAlignments(separatorCells: string[]): TableAlign[] {
  return separatorCells.map((c) => {
    const trimmed = c.trim();
    const left = trimmed.startsWith(':');
    const right = trimmed.endsWith(':');
    if(left && right) return 'center';
    if(right) return 'right';
    return 'left';
  });
}

/** A table's row: each cell its text, in its column's alignment */
export function markdownTableRow(
  cells: string[],
  header: boolean,
  aligns: TableAlign[],
  toRichText: (text: string) => RichText
): PageTableRow {
  return {
    _: 'pageTableRow',
    cells: cells.map((text, column) => {
      const pFlags: PageTableCell.pageTableCell['pFlags'] = {};
      if(header) pFlags.header = true;
      if(aligns[column] === 'center') pFlags.align_center = true;
      else if(aligns[column] === 'right') pFlags.align_right = true;
      const cell: PageTableCell = {_: 'pageTableCell', pFlags};
      if(text) cell.text = toRichText(text);
      return cell;
    })
  };
}

export function markdownTableBlock(rows: PageTableRow[]): PageBlock.pageBlockTable {
  return {_: 'pageBlockTable', pFlags: {bordered: true}, title: {_: 'textEmpty'}, rows};
}

/** A quote of blocks: of its text alone where it is one paragraph; folded or not, either can say so (layer 234) */
export function blockquoteOf(
  blocks: PageBlock[],
  caption: RichText,
  pFlags: PageBlock.pageBlockBlockquoteBlocks['pFlags'] = {}
): PageBlock {
  return blocks.length === 1 && blocks[0]._ === 'pageBlockParagraph' ?
    {_: 'pageBlockBlockquote', pFlags, text: blocks[0].text, caption} :
    {_: 'pageBlockBlockquoteBlocks', pFlags, blocks, caption};
}

export function lineIndent(line: string): number {
  let n = 0;
  for(const ch of line) {
    if(ch === ' ') ++n;
    else if(ch === '\t') n += 4 - (n % 4);
    else break;
  }
  return n;
}

function parseListBlock(
  lines: string[],
  startIdx: number,
  baseIndent: number,
  refs: Refs,
  skipLines: Set<number>,
  depth: number
): {endIdx: number, block: PageBlock | null, hasFence?: boolean} {
  const scan = nextContentLine(lines, startIdx, skipLines);
  if(scan >= lines.length) return {endIdx: startIdx, block: null};

  const firstLine = lines[scan];
  const ordMatch = ORDERED_RE.exec(firstLine);
  const unMatch = ordMatch ? null : UNORDERED_RE.exec(firstLine);
  if(!ordMatch && !unMatch) return {endIdx: startIdx, block: null};

  const isOrdered = !!ordMatch;
  const markerChar = ordMatch ? ordMatch[3] : unMatch![2];
  const itemIndent = lineIndent(firstLine);
  if(itemIndent < baseIndent) return {endIdx: startIdx, block: null};

  const items: Array<PageListItem | PageListOrderedItem> = [];
  let contentIndent = itemIndent + 1;
  let minNestedIndent = itemIndent + 1;
  let hasFence = false;
  let i = scan;

  while(i < lines.length) {
    if(skipLines.has(i)) { ++i; continue; }
    if(lines[i].trim() === '') {
      const next = nextContentLine(lines, i + 1, skipLines);
      if(next < lines.length && items.length > 0) {
        const nextLine = lines[next];
        const nextInd = lineIndent(nextLine);
        const last = items[items.length - 1];
        const nestedAfterBlank = nextInd >= contentIndent &&
          (matchFencedCodeOpen(nextLine, contentIndent + MAX_FENCE_INDENT) || isListItemLine(nextLine));
        if(
          nestedAfterBlank ||
          (nextInd === itemIndent && hasItemBlocks(last) && (isOrdered ? ORDERED_RE.exec(nextLine)?.[3] : UNORDERED_RE.exec(nextLine)?.[2]) === markerChar)
        ) {
          if(nestedAfterBlank) minNestedIndent = contentIndent;
          i = next;
          continue;
        }
      }
      break;
    }
    const line = lines[i];
    const ind = lineIndent(line);
    if(ind < itemIndent) break;

    if(ind === itemIndent) {
      const m = isOrdered ? ORDERED_RE.exec(line) : UNORDERED_RE.exec(line);
      if(!m || (isOrdered ? m[3] : m[2]) !== markerChar) break;
      const content = isOrdered ? m[4] : m[3];
      const markerCol = columnWidth(m[1] + m[2] + (isOrdered ? m[3] : ''));
      const rawContentIndent = columnWidth(line.slice(0, m[0].length - content.length));
      // CommonMark §5.2: >=5 columns after the marker start an indented code block with contentIndent = markerCol + 1.
      if(rawContentIndent - markerCol > MAX_FENCE_INDENT + 1) {
        contentIndent = markerCol + 1;
        const codeIndent = contentIndent + 4;
        const codeLines = [' '.repeat(rawContentIndent - codeIndent) + content];
        let j = i + 1;
        while(j < lines.length) {
          if(lines[j].trim() === '') {
            const next = nextContentLine(lines, j + 1, skipLines);
            if(next < lines.length && lineIndent(lines[next]) >= codeIndent) {
              while(j < next) {
                codeLines.push('');
                ++j;
              }
              continue;
            }
            break;
          }
          if(skipLines.has(j) || lineIndent(lines[j]) < codeIndent) break;
          codeLines.push(stripLeadingIndent(lines[j], codeIndent));
          ++j;
        }
        const codeBlock: PageBlock.pageBlockPreformatted = {
          _: 'pageBlockPreformatted',
          text: plainOrEmpty(codeLines.join('\n')),
          language: ''
        };
        items.push(isOrdered ?
          {_: 'pageListOrderedItemBlocks', pFlags: {}, num: m[2], blocks: [codeBlock]} :
          {_: 'pageListItemBlocks', pFlags: {}, blocks: [codeBlock]});
        minNestedIndent = contentIndent;
        hasFence = true;
        i = j;
        continue;
      }
      contentIndent = rawContentIndent;
      const inlineFence = matchFencedCodeOpen(content, 0);
      if(inlineFence) {
        const {endIdx, block: fenceBlock} = parseFencedCodeBlock(
          lines,
          i,
          {indent: contentIndent, marker: inlineFence.marker, language: inlineFence.language},
          contentIndent
        );
        items.push(isOrdered ?
          {_: 'pageListOrderedItemBlocks', pFlags: {}, num: m[2], blocks: [fenceBlock]} :
          {_: 'pageListItemBlocks', pFlags: {}, blocks: [fenceBlock]});
        minNestedIndent = contentIndent;
        hasFence = true;
        i = endIdx;
        continue;
      }
      items.push(makeListItem(content, m[2], isOrdered, refs));
      minNestedIndent = itemIndent + 1;
      ++i;
    } else {
      if(items.length > 0) {
        const last = items[items.length - 1];
        const nestedFence = ind >= contentIndent ? matchFencedCodeOpen(line, contentIndent + MAX_FENCE_INDENT) : null;
        const nested = nestedFence ?
          parseFencedCodeBlock(lines, i, nestedFence, contentIndent) :
          // deeper items are left to the list above, which takes them for its own nested one
          depth < MAX_NESTING && ind >= minNestedIndent && isListItemLine(line) ?
            parseListBlock(lines, i, minNestedIndent, refs, skipLines, depth + 1) :
            undefined;
        if(nested?.block) {
          attachNestedBlock(items, items.length - 1, last, nested.block);
          if(nestedFence || ('hasFence' in nested && nested.hasFence)) {
            minNestedIndent = Math.max(minNestedIndent, nestedFence ? contentIndent : Math.min(contentIndent, ind));
            hasFence = true;
          }
          i = nested.endIdx;
          continue;
        }
      }
      break;
    }
  }

  if(items.length === 0) return {endIdx: i, block: null};
  const block: PageBlock = isOrdered ?
    {_: 'pageBlockOrderedList', pFlags: {}, items: items as PageListOrderedItem[]} :
    {_: 'pageBlockList', items: items as PageListItem[]};
  return {endIdx: i, block, hasFence};
}

function attachNestedBlock(
  items: Array<PageListItem | PageListOrderedItem>,
  index: number,
  item: PageListItem | PageListOrderedItem,
  nested: PageBlock
): void {
  if(hasItemBlocks(item)) {
    item.blocks.push(nested);
    return;
  }
  const text = (item as PageListItem.pageListItemText | PageListOrderedItem.pageListOrderedItemText).text;
  const paraBlock: PageBlock = {_: 'pageBlockParagraph', text};
  if(item._ === 'pageListOrderedItemText') {
    items[index] = {
      _: 'pageListOrderedItemBlocks',
      pFlags: item.pFlags,
      num: item.num,
      blocks: [paraBlock, nested]
    };
  } else {
    items[index] = {
      _: 'pageListItemBlocks',
      pFlags: item.pFlags,
      blocks: [paraBlock, nested]
    };
  }
}

function makeBlockquote(quoteLines: string[], refs: Refs, depth: number): PageBlock {
  let caption: RichText = {_: 'textEmpty'};

  let last = quoteLines.length - 1;
  while(last >= 0 && quoteLines[last].trim() === '') --last;
  if(last >= 1 && quoteLines[last - 1].trim() === '' && quoteLines.slice(0, last - 1).some((l) => l.trim() !== '')) {
    const m = BLOCKQUOTE_ATTRIBUTION_RE.exec(quoteLines[last].trim());
    if(m) {
      caption = inlineToRichText(m[1], refs);
      quoteLines = quoteLines.slice(0, last);
    }
  }

  const innerBlocks = parseBlocks(quoteLines.join('\n'), depth + 1);

  if(innerBlocks.length === 0) {
    return {_: 'pageBlockBlockquote', pFlags: {}, text: {_: 'textEmpty'}, caption};
  }

  return blockquoteOf(innerBlocks, caption);
}

function preScan(lines: string[]): {refs: Refs, footnotes: Map<string, string>, skipLines: Set<number>} {
  const refs: Refs = new Map();
  const footnotes = new Map<string, string>();
  const skipLines = new Set<number>();
  for(let i = 0; i < lines.length; ++i) {
    const line = lines[i];
    // a fence can open on a list item's first line: missed there, its end would be taken for the start of another
    const itemContent = lastItem(UNORDERED_RE.exec(line) || ORDERED_RE.exec(line) || []);
    const contentIndent = itemContent ? columnWidth(line.slice(0, line.length - itemContent.length)) : 0;
    const fence = itemContent ? matchFencedCodeOpen(itemContent, 0) : matchFencedCodeOpen(line);
    if(fence) {
      i = parseFencedCodeBlock(lines, i, fence, contentIndent).endIdx - 1;
      continue;
    }

    const fn = FOOTNOTE_DEF_RE.exec(line);
    if(fn) {
      let content = fn[2];
      let j = i + 1;
      while(
        j < lines.length &&
        /^[ \t]+\S/.test(lines[j]) &&
        lines[j].trim() !== '' &&
        !FOOTNOTE_DEF_RE.test(lines[j]) &&
        !REF_LINK_DEF_RE.test(lines[j])
      ) {
        content += '\n' + lines[j].trim();
        skipLines.add(j);
        ++j;
      }
      if(!footnotes.has(fn[1])) footnotes.set(fn[1], content);
      skipLines.add(i);
      continue;
    }
    const ref = REF_LINK_DEF_RE.exec(line);
    if(ref) {
      refs.set(ref[1].toLowerCase(), ref[2]);
      skipLines.add(i);
    }
  }
  return {refs, footnotes, skipLines};
}

export default function parseMarkdownToPage(raw: string, url = ''): Page.page {
  return {
    _: 'page',
    pFlags: {},
    url,
    blocks: parseBlocks(raw, 1),
    photos: [],
    documents: []
  };
}

function parseBlocks(raw: string, depth: number): PageBlock[] {
  if(depth > MAX_NESTING) return [{_: 'pageBlockParagraph', text: plainOrEmpty(raw)}];

  const lines = normalizeLineBreaks(stripComments(raw)).split('\n');
  const blocks: PageBlock[] = [];
  let firstHash = true;

  const {refs, footnotes, skipLines} = preScan(lines);
  const footnoteNumbers = new Map<string, number>([...footnotes.keys()].map((id, idx) => [id, idx + 1]));
  const prevFootnoteNumbers = activeFootnoteNumbers;
  activeFootnoteNumbers = footnoteNumbers;
  let hasFootnotesHeading = false;

  let i = 0;
  while(i < lines.length) {
    if(skipLines.has(i)) {
      ++i;
      continue;
    }

    const line = lines[i];

    if(line.trim() === '') {
      ++i;
      continue;
    }

    const fence = matchFencedCodeOpen(line);
    if(fence) {
      const {endIdx, block} = parseFencedCodeBlock(lines, i, fence);
      blocks.push(block);
      i = endIdx;
      continue;
    }

    if(MATH_BLOCK_RE.test(line)) {
      const mathLines: string[] = [];
      let j = i + 1;
      while(j < lines.length && !MATH_BLOCK_RE.test(lines[j])) {
        mathLines.push(lines[j]);
        ++j;
      }
      blocks.push({
        _: 'pageBlockPreformatted',
        text: plainOrEmpty(mathLines.join('\n')),
        language: 'math'
      });
      i = j < lines.length ? j + 1 : j;
      continue;
    }

    if(DIVIDER_RE.test(line)) {
      blocks.push({_: 'pageBlockDivider'});
      ++i;
      continue;
    }

    const atx = line.match(ATX_RE);
    if(atx) {
      const level = atx[1].length;
      const headingText = atx[2].trimEnd().replace(ATX_CLOSING_RE, '').trimEnd();
      if(headingText.trim().toLowerCase() === 'footnotes') {
        hasFootnotesHeading = true;
      }
      const inner = inlineToRichText(headingText, refs);
      const slug = slugifyHeading(headingText);
      let block: PageBlock;
      if(level === 1) {
        if(firstHash) {
          block = {_: 'pageBlockTitle', text: inner};
          firstHash = false;
        } else {
          block = {_: 'pageBlockHeader', text: inner};
        }
      } else if(level === 2) {
        block = {_: 'pageBlockHeader', text: inner};
      } else {
        block = {_: 'pageBlockSubheader', text: inner};
      }
      // Header and Subheader lose the original Markdown level, which the renderer needs for h1–h6 semantics.
      if(block._ !== 'pageBlockTitle') {
        (block as PageBlock & {headingLevel: number}).headingLevel = level;
      }
      if(slug && block._ !== 'pageBlockTitle') {
        blocks.push({_: 'pageBlockAnchor', name: slug});
      }
      blocks.push(block);
      ++i;
      continue;
    }

    const openMatch = line.match(DETAILS_OPEN_RE);
    if(openMatch) {
      const firstRemainder = line.slice(openMatch[0].length);
      const innerLines: string[] = [];
      let next: number;
      if(DETAILS_CLOSE_RE.test(firstRemainder)) {
        innerLines.push(firstRemainder.slice(0, firstRemainder.search(DETAILS_CLOSE_RE)));
        next = i + 1;
      } else {
        if(firstRemainder.trim()) innerLines.push(firstRemainder);
        let j = i + 1;
        while(j < lines.length && !DETAILS_CLOSE_RE.test(lines[j])) {
          innerLines.push(lines[j]);
          ++j;
        }
        if(j < lines.length) {
          const before = lines[j].slice(0, lines[j].search(DETAILS_CLOSE_RE));
          if(before.trim()) innerLines.push(before);
        }
        next = j < lines.length ? j + 1 : j;
      }
      let innerText = innerLines.join('\n');
      let title: RichText = {_: 'textEmpty'};
      const sm = SUMMARY_RE.exec(sliceToLast(innerText, SUMMARY_CLOSE_RE));
      if(sm) {
        title = inlineToRichText(sm[1].trim(), refs);
        innerText = innerText.replace(SUMMARY_RE, '');
      }
      blocks.push({
        _: 'pageBlockDetails',
        pFlags: {},
        title,
        blocks: parseBlocks(innerText, depth + 1)
      });
      i = next;
      continue;
    }

    if(BLOCKQUOTE_RE.test(line)) {
      const quoteLines: string[] = [];
      while(i < lines.length) {
        const m = lines[i].match(BLOCKQUOTE_RE);
        if(!m) break;
        quoteLines.push(m[1]);
        ++i;
      }
      blocks.push(makeBlockquote(quoteLines, refs, depth));
      continue;
    }

    // an indented example of a table is code, as CommonMark has it
    const header = !INDENTED_CODE_RE.test(line) && tableHeaderAt(lines, i);
    if(header) {
      const aligns = parseAlignments(header.separators);
      const toRichText = (text: string) => inlineToRichText(text, refs);
      const rows = [markdownTableRow(header.cells, true, aligns, toRichText)];
      let j = i + 2;
      // a row of dashes below the separator is a row, of missing values
      while(j < lines.length && lines[j].includes('|') && !endsTable(lines[j]) && !skipLines.has(j)) {
        // no wider than the header, as GFM has it; a shorter row is not filled up here, where a received file's
        // short rows under a wide header would make cells out of nothing
        rows.push(markdownTableRow(splitTableCells(lines[j]).slice(0, header.cells.length), false, aligns, toRichText));
        ++j;
      }
      blocks.push(markdownTableBlock(rows));
      i = j;
      continue;
    }

    if(isListItemLine(line)) {
      const {endIdx, block: listBlock} = parseListBlock(lines, i, 0, refs, skipLines, depth);
      if(listBlock) {
        blocks.push(listBlock);
        i = endIdx;
        continue;
      }
    }

    if(INDENTED_CODE_RE.test(line)) {
      const codeLines: string[] = [];
      while(i < lines.length) {
        const m = lines[i].match(INDENTED_CODE_RE);
        if(!m) break;
        codeLines.push(m[2]);
        ++i;
      }
      blocks.push({
        _: 'pageBlockPreformatted',
        text: plainOrEmpty(codeLines.join('\n')),
        language: ''
      });
      continue;
    }

    if(i + 1 < lines.length && DEFLIST_DEF_RE.test(lines[i + 1]) && !isBlockStart(line)) {
      const term = line;
      const definitions: string[] = [];
      let j = i + 1;
      while(j < lines.length) {
        const m = DEFLIST_DEF_RE.exec(lines[j]);
        if(!m) break;
        definitions.push(m[1]);
        ++j;
      }
      blocks.push({
        _: 'pageBlockParagraph',
        text: {_: 'textBold', text: inlineToRichText(term, refs)}
      });
      for(const def of definitions) {
        blocks.push({
          _: 'pageBlockBlockquote',
          pFlags: {},
          text: inlineToRichText(def, refs),
          caption: {_: 'textEmpty'}
        });
      }
      i = j;
      continue;
    }

    const paragraphLines: string[] = [];
    while(
      i < lines.length &&
      lines[i].trim() !== '' &&
      !isBlockStart(lines[i]) &&
      !skipLines.has(i) &&
      !(paragraphLines.length && tableHeaderAt(lines, i))
    ) {
      paragraphLines.push(lines[i]);
      ++i;
    }
    if(paragraphLines.length) {
      blocks.push({
        _: 'pageBlockParagraph',
        text: inlineToRichText(paragraphLines.join('\n'), refs)
      });
    } else {
      // `i` MUST always move forward here, or the outer while spins forever
      blocks.push({
        _: 'pageBlockParagraph',
        text: inlineToRichText(line, refs)
      });
      ++i;
    }
  }

  if(footnotes.size > 0) {
    blocks.push({_: 'pageBlockDivider'});
    if(!hasFootnotesHeading) {
      blocks.push({_: 'pageBlockHeader', text: {_: 'textPlain', text: 'Footnotes'}});
    }
    for(const [id, content] of footnotes) {
      const n = footnoteNumbers.get(id);
      blocks.push({_: 'pageBlockAnchor', name: 'fn-' + n});
      blocks.push({
        _: 'pageBlockParagraph',
        text: {
          _: 'textConcat',
          texts: [
            {_: 'textSuperscript', text: {_: 'textUrl', url: anchorHref('fnref-' + n), text: {_: 'textPlain', text: '' + n}, webpage_id: 0}},
            {_: 'textPlain', text: ' '},
            inlineToRichText(content, refs)
          ]
        }
      });
    }
  }

  activeFootnoteNumbers = prevFootnoteNumbers;
  return blocks;
}
