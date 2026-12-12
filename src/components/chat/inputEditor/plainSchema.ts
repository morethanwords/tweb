import type {MarkupTooltipTypes} from '@components/chat/markupTooltip';
import type {InputFormattingTypes} from '@helpers/dom/getInputFormattingTypes';

/**
 * Both `getMode` and the plain field's schema read these sets: a node added to the composer is classified here once.
 * A list is not here: entities have no list, and what a field shows as one must not leave as `1. ` text.
 */
export const PLAIN_MESSAGE_NODE_NAMES = new Set([
  'blockquote',
  'blockquoteCaption',
  'codeBlock',
  'customEmoji',
  'hardBreak',
  'paragraph',
  'text'
]);

export const PLAIN_MESSAGE_MARK_NAMES = new Set([
  'bold',
  'code',
  'formattedDate',
  'inlineQuote',
  'italic',
  'link',
  'mentionName',
  'spoiler',
  'strike',
  'underline'
]);

/**
 * Schemaless extensions the plain field keeps. Plugins carry no node to classify
 * them by, so they are listed: everything driving lists, rich blocks, tables,
 * media uploads or block reordering is left out, and what remains is caret and
 * emoji behaviour, pasted lists kept as text, pasted text kept line by line,
 * plus history.
 */
const PLAIN_MESSAGE_PLUGIN_NAMES = new Set([
  'chatCopiedMessagePaste',
  'chatCustomEmojiText',
  'chatEmojiImages',
  'chatEmptyDocumentSelection',
  'chatInlineAtomNavigation',
  'chatInputPlaceholders',
  'chatPastedBlocks',
  'chatPlainListPaste',
  'chatRichMessageAttributes',
  'chatTextPaste',
  'undoRedo'
]);

const PLAIN_MESSAGE_BLOCK_NAMES = new Set([
  'blockquote',
  'codeBlock'
]);

const BLOCK_STRUCTURE_NODE_NAMES = new Set([
  ...PLAIN_MESSAGE_BLOCK_NAMES,
  'blockquoteCaption',
  'hardBreak'
]);

export function holdsPlainMessageBlocks(extensions: readonly ClassifiableExtension[]) {
  return extensions.some(({type, name}) => type === 'node' && PLAIN_MESSAGE_BLOCK_NAMES.has(name));
}

type ClassifiableExtension = {
  name: string,
  type: string
};

export default function isPlainMessageExtension(extension: ClassifiableExtension) {
  switch(extension.type) {
    // `doc` carries no content of its own and every schema needs it.
    case 'node': return extension.name === 'doc' || PLAIN_MESSAGE_NODE_NAMES.has(extension.name);
    case 'mark': return PLAIN_MESSAGE_MARK_NAMES.has(extension.name);
    default: return PLAIN_MESSAGE_PLUGIN_NAMES.has(extension.name);
  }
}

export function isSingleLineMessageExtension(extension: ClassifiableExtension) {
  if(!isPlainMessageExtension(extension)) return false;
  return extension.type !== 'node' || !BLOCK_STRUCTURE_NODE_NAMES.has(extension.name);
}

const FORMATTING_SCHEMA_NAMES: Record<MarkupTooltipTypes, readonly string[]> = {
  bold: ['bold'],
  italic: ['italic'],
  underline: ['underline'],
  strikethrough: ['strike'],
  monospace: ['code', 'codeBlock'],
  spoiler: ['spoiler'],
  quote: ['blockquote', 'blockquoteCaption'],
  link: ['link'],
  date: ['formattedDate'],
  highlight: ['highlight'],
  subscript: ['subscript'],
  superscript: ['superscript']
};

const FORMATTING_TYPE_BY_SCHEMA_NAME = new Map<string, MarkupTooltipTypes>(
  (Object.entries(FORMATTING_SCHEMA_NAMES) as [MarkupTooltipTypes, readonly string[]][])
  .flatMap(([type, names]) => names.map((name) => [name, type] as const))
);

export function isDeclaredFormattingExtension(extension: ClassifiableExtension, formatting: InputFormattingTypes) {
  if(formatting === 'all') return true;
  const type = FORMATTING_TYPE_BY_SCHEMA_NAME.get(extension.name);
  return !type || formatting.has(type);
}
