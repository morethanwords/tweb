import type {PageBlock, PageButton, PageListItem, PageListOrderedItem, RichMessage, RichText} from '@layer';
import {getOrderedListTypePresentation} from '@lib/richTextProcessor/orderedList';
import {MAX_BUTTONS_PER_ROW, richButtonFromInlineType} from '@components/chat/inputEditor/richButtonModel';
import anchorHref from '@lib/richTextProcessor/anchorHref';
import findRichText, {someRichTextChild} from '@lib/richTextProcessor/findRichText';

function isEmptyRichText(text: RichText) {
  return text._ === 'textEmpty' ||
    text._ === 'textPlain' && !text.text ||
    text._ === 'textConcat' && text.texts.every(isEmptyRichText);
}

function isPlainRichText(text: RichText) {
  return text._ === 'textEmpty' ||
    text._ === 'textPlain' ||
    text._ === 'textConcat' && text.texts.every(isPlainRichText);
}

type RichTextMark =
  // a named target over text: the link mark to itself (`#name`) the composer keeps it as
  'anchor' |
  'bold' |
  'date' |
  'fixed' |
  'italic' |
  'marked' |
  'mentionName' |
  'spoiler' |
  'strike' |
  'subscript' |
  'superscript' |
  'underline' |
  'url';

// the marks the wrappers of rich text put on what they hold
const RICH_TEXT_MARK_BY_TYPE: {[type in RichText['_']]?: RichTextMark} = {
  textBold: 'bold',
  textItalic: 'italic',
  textUnderline: 'underline',
  textStrike: 'strike',
  textFixed: 'fixed',
  textSubscript: 'subscript',
  textSuperscript: 'superscript',
  textMarked: 'marked',
  textSpoiler: 'spoiler',
  textMentionName: 'mentionName',
  textDate: 'date'
};

// one link mark at a time, and a mention's takes its place (a date takes no other mark at all)
const LINK_LIKE_MARKS: RichTextMark[] = ['anchor', 'mentionName', 'url'];

function withMark(
  text: RichText & {text: RichText},
  marks: ReadonlySet<RichTextMark>,
  mark: RichTextMark
) {
  if(
    marks.has(mark) ||
    marks.has('fixed') ||
    marks.has('date') ||
    (mark === 'fixed' || mark === 'date') && marks.size > 0 ||
    mark === 'subscript' && marks.has('superscript') ||
    mark === 'superscript' && marks.has('subscript') ||
    LINK_LIKE_MARKS.includes(mark) && [...marks].some((existing) => (
      LINK_LIKE_MARKS.includes(existing) &&
      // * a link inside a target takes its place there, carrying the target's name (`richAnchorName`): the composer
      // * sends it back as the target around the link
      !(mark === 'url' && existing === 'anchor')
    ))
  ) return false;

  return isEditableRichText(text.text, new Set([...marks, mark]));
}

/** Whether a text holds, at any depth, a piece `match` picks */
const holdsRichText = (text: RichText, match: (text: RichText) => boolean) => !!findRichText(text, match);

const isLinkText = (text: RichText) => text._ === 'textUrl' || text._ === 'textEmail' || text._ === 'textPhone';
const isTargetOverText = (text: RichText): text is RichText.textAnchor => text._ === 'textAnchor' && !isEmptyRichText(text.text);

/**
 * Whether a named target loads as itself — under the link mark the composer keeps it as — inside `marks`. One holding
 * a link does too, the link's piece keeping its address; but not one that also holds a target over text, which would
 * be left a marker, nor a link to itself, which would be the target's own address and go back out as no link: the
 * target is the marker then, as it was before links were let in
 */
function withAnchorMark(anchor: RichText.textAnchor, marks: ReadonlySet<RichTextMark>) {
  const href = anchorHref(anchor.name);
  const isLinkToItself = (text: RichText) => text._ === 'textUrl' && text.url === href;
  return withMark(anchor, marks, 'anchor') && !(
    holdsRichText(anchor.text, isLinkText) &&
    (holdsRichText(anchor.text, isTargetOverText) || holdsRichText(anchor.text, isLinkToItself))
  );
}

/** What the composer keeps on a button's label: text, custom emoji and dates, as desktop does. */
function isEditableButtonLabel(text: RichText): boolean {
  switch(text._) {
    case 'textEmpty':
    case 'textPlain':
    case 'textCustomEmoji':
      return true;
    case 'textConcat':
      return text.texts.every(isEditableButtonLabel);
    case 'textDate':
      return Number.isInteger(text.date) && isPlainRichText(text.text);
    default:
      return false;
  }
}

/** A button the composer can author back: its kind is one a user may put into a message. */
function isEditableButton(button: PageButton | RichText.textButton) {
  return !!richButtonFromInlineType(button.type, button.style) &&
    !isEmptyRichText(button.text) &&
    isEditableButtonLabel(button.text);
}

function isEditableRichText(text: RichText, marks: ReadonlySet<RichTextMark> = new Set()): boolean {
  switch(text._) {
    case 'textButton':
      return !marks.size && isEditableButton(text);
    case 'textEmpty':
    case 'textPlain':
      return true;
    case 'textMath':
      return !!text.source && !marks.has('fixed') && !marks.has('date');
    case 'textCustomEmoji':
      return !marks.has('fixed') && !marks.has('date');
    case 'textConcat':
      return text.texts.every((child) => isEditableRichText(child, marks));
    case 'textBold':
    case 'textItalic':
    case 'textUnderline':
    case 'textStrike':
    case 'textFixed':
    case 'textSubscript':
    case 'textSuperscript':
    case 'textMarked':
    case 'textSpoiler':
      return withMark(text, marks, RICH_TEXT_MARK_BY_TYPE[text._]);
    case 'textUrl':
    case 'textEmail':
    case 'textPhone':
      return !isEmptyRichText(text.text) && withMark(text, marks, 'url');
    // a named target, not a link: around text the link mark can hold it loads as one (`#name`),
    // around anything else as a marker at the text's start, the text keeping its own formatting
    case 'textAnchor':
      return !!text.name && (
        isEmptyRichText(text.text) ||
        withAnchorMark(text, marks) ||
        isEditableRichText(text.text, marks)
      );
    case 'textMentionName':
      return !isEmptyRichText(text.text) && withMark(text, marks, RICH_TEXT_MARK_BY_TYPE[text._]);
    case 'textDate':
      return Number.isInteger(text.date) && !isEmptyRichText(text.text) && withMark(text, marks, RICH_TEXT_MARK_BY_TYPE[text._]);
    case 'textImage':
      return false;
    case 'textDiff':
      return isEditableRichText(text.text, marks);
    case 'textMention':
    case 'textHashtag':
    case 'textBotCommand':
    case 'textCashtag':
    case 'textAutoUrl':
    case 'textAutoEmail':
    case 'textAutoPhone':
    case 'textBankCard':
    case 'textTonAddress':
      return isEditableRichText(text.text, marks);
  }
}

// the composer's marks, by the rich text each comes from
const RICH_TEXT_MARKS_BY_TIPTAP_MARK: {[type: string]: RichTextMark} = {
  bold: 'bold',
  italic: 'italic',
  underline: 'underline',
  strike: 'strike',
  code: 'fixed',
  spoiler: 'spoiler',
  subscript: 'subscript',
  superscript: 'superscript',
  highlight: 'marked',
  link: 'url',
  mentionName: 'mentionName',
  formattedDate: 'date'
};

/**
 * Whether an anchor's text loads under the link mark the composer keeps an anchor with text as,
 * inside the marks around it (by their types): the loader and the editability check decide alike.
 */
export function canAnchorTextHoldLink(anchor: RichText.textAnchor, markTypes: string[] = []) {
  const marks = new Set(markTypes.map((type) => RICH_TEXT_MARKS_BY_TIPTAP_MARK[type]).filter(Boolean));
  return withAnchorMark(anchor, marks);
}

function isEditableListItem(item: PageListItem) {
  return item._ === 'pageListItemText' ?
    isEditableRichText(item.text) :
    isEditableListItemBlocks(item.blocks);
}

function isEditableListItemBlocks(blocks: PageBlock[]) {
  return blocks.length > 0 && blocks.every(isEditableBlock);
}

function isOptionalInteger(value?: number) {
  return value === undefined || Number.isInteger(value);
}

function isOptionalOrderedListType(value?: string) {
  return value === undefined || !!getOrderedListTypePresentation(value);
}

function isEditableOrderedListItem(item: PageListOrderedItem) {
  if(
    item.pFlags.checked && !item.pFlags.checkbox ||
    item.num !== undefined && typeof(item.num) !== 'string' ||
    !isOptionalOrderedListType(item.type) ||
    !isOptionalInteger(item.value)
  ) return false;

  return item._ === 'pageListOrderedItemText' ?
    isEditableRichText(item.text) :
    isEditableListItemBlocks(item.blocks);
}

function isEditableBlockquote(
  block: PageBlock.pageBlockBlockquote | PageBlock.pageBlockBlockquoteBlocks
) {
  if(!isEditableRichText(block.caption)) return false;
  return block._ === 'pageBlockBlockquote' ?
    isEditableRichText(block.text) :
    block.blocks.length > 0 &&
      !(block.blocks.length === 1 && block.blocks[0]._ === 'pageBlockParagraph') &&
      block.blocks.every(isEditableBlock);
}

function isValidSpan(value?: number) {
  return value === undefined || Number.isInteger(value) && value >= 1;
}

function isSafeOpaqueRichText(text: RichText): boolean {
  return !findRichText(text, (piece) => piece._ === 'textImage');
}

function isSafeOpaqueCaption(caption: PageBlock.pageBlockPhoto['caption']) {
  return isSafeOpaqueRichText(caption.text) && isSafeOpaqueRichText(caption.credit);
}

// * the caption's text is the composer's to edit, as a paragraph's is; its credit is kept as it is
function isEditableCaption(caption: PageBlock.pageBlockPhoto['caption']) {
  return isEditableRichText(caption.text) && isSafeOpaqueRichText(caption.credit);
}

/**
 * Whether a text loads with a link, which a details title, the block's toggle, is loaded without
 * (`detailsBlockToTiptap`): an anchor does around text that can hold one (`canAnchorTextHoldLink`)
 */
function loadsWithLink(text: RichText, marks: ReadonlySet<RichTextMark> = new Set()): boolean {
  if(isLinkText(text) || isTargetOverText(text) && withAnchorMark(text, marks)) return true;
  const mark = RICH_TEXT_MARK_BY_TYPE[text._];
  const childMarks = mark ? new Set([...marks, mark]) : marks;
  return someRichTextChild(text, (child) => loadsWithLink(child, childMarks));
}

function isEditableBlock(block: PageBlock): boolean {
  switch(block._) {
    case 'pageBlockParagraph':
    case 'pageBlockHeading1':
    case 'pageBlockHeading2':
    case 'pageBlockHeading3':
    case 'pageBlockHeading4':
    case 'pageBlockHeading5':
    case 'pageBlockHeading6':
      return isEditableRichText(block.text);
    case 'pageBlockPreformatted':
      return isPlainRichText(block.text);
    case 'pageBlockBlockquote':
    case 'pageBlockBlockquoteBlocks':
      return isEditableBlockquote(block);
    case 'pageBlockPullquote':
      return isEditableRichText(block.text) && isEditableRichText(block.caption);
    case 'pageBlockDetails':
      return isEditableRichText(block.title) &&
        !loadsWithLink(block.title) &&
        block.blocks.length > 0 &&
        block.blocks.every(isEditableBlock);
    case 'pageBlockList': {
      if(!block.items.length) return false;
      if(block.items.some((item) => item.pFlags.checked && !item.pFlags.checkbox)) return false;
      return block.items.every(isEditableListItem);
    }
    case 'pageBlockOrderedList': {
      if(
        !block.items.length ||
        !isOptionalInteger(block.start) ||
        !isOptionalOrderedListType(block.type)
      ) return false;
      return block.items.every(isEditableOrderedListItem);
    }
    case 'pageBlockTable':
      return isEditableRichText(block.title) && !!block.rows.length && block.rows.every((row) => (
        !!row.cells.length && row.cells.every((cell) => (
          !(cell.pFlags.align_center && cell.pFlags.align_right) &&
          !(cell.pFlags.valign_middle && cell.pFlags.valign_bottom) &&
          isValidSpan(cell.colspan) &&
          isValidSpan(cell.rowspan) &&
          (!cell.text || isEditableRichText(cell.text))
        ))
      ));
    case 'pageBlockMath':
      return !!block.source;
    case 'pageBlockFooter':
      return isEditableRichText(block.text);
    case 'pageBlockDivider':
      return true;
    case 'pageBlockButtonRow':
      return block.buttons.length > 0 &&
        block.buttons.length <= MAX_BUTTONS_PER_ROW &&
        block.buttons.every(isEditableButton);
    case 'pageBlockAnchor':
      return !!block.name;
    case 'pageBlockPhoto':
    case 'pageBlockVideo':
    case 'pageBlockAudio':
    case 'pageBlockDocument':
      return isEditableCaption(block.caption);
    case 'pageBlockCollage':
    case 'pageBlockSlideshow':
      // * its items' own captions are kept as they are, with the block (`richMediaToTiptap`)
      return isEditableCaption(block.caption) && block.items.every((item) => (
        (item._ === 'pageBlockPhoto' || item._ === 'pageBlockVideo') &&
        isSafeOpaqueCaption(item.caption)
      ));
    case 'pageBlockMap':
    case 'inputPageBlockMap':
      return isEditableCaption(block.caption);
    default:
      return false;
  }
}

export default function canSafelyEditRichMessage(message: RichMessage) {
  return !message.pFlags.part && message.blocks.every(isEditableBlock);
}
