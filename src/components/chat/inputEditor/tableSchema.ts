export const CHAT_TABLE_TITLE_NODE_NAME = 'chatTableTitle';
export const CHAT_TABLE_WRAPPER_NODE_NAME = 'chatTableWrapper';

export const CHAT_TABLE_TITLE_DATA_ATTRIBUTE = 'data-chat-input-table-title';
export const CHAT_TABLE_WRAPPER_DATA_ATTRIBUTE = 'data-chat-input-table-wrapper';

// * a cell's span reaches the field as any number (a page's `colspan="1000000"`, which the browser showing the page reads
// * as 1000), and the table's controls do work for every column of it: a cell spans no more columns than this, five
// * times what a message's table may have (`rich_message_max_table_cols`)
export const CHAT_TABLE_MAX_COLSPAN = 100;
// * HTML's own: the table cuts a row span at its last row, so the rows past it cost nothing
export const CHAT_TABLE_MAX_ROWSPAN = 65534;

/** A cell's span out of an attribute or a message, read as HTML reads one: a whole number from 1 to `max` */
export function chatTableCellSpan(value: unknown, max: number) {
  const span = typeof(value) === 'number' ? value : parseInt(value as string, 10);
  return Number.isInteger(span) && span > 1 ? Math.min(span, max) : 1;
}
