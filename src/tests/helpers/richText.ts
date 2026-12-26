import type {PageBlock, PageButton, PageTableCell, RichMessage, RichText} from '@layer';

export const plain = (text: string): RichText => ({_: 'textPlain', text});
export const concat = (...texts: RichText[]): RichText => ({_: 'textConcat', texts});
export const emoji = (alt: string): RichText => ({_: 'textCustomEmoji', document_id: 1, alt});
export const bold = (text: RichText): RichText => ({_: 'textBold', text});
export const textUrl = (text: RichText, url: string): RichText => ({_: 'textUrl', text, url, webpage_id: 0});
export const anchor = (name: string, text: RichText): RichText.textAnchor => ({_: 'textAnchor', text, name});
export const PART_TARGET = anchor('part', plain('Part'));
export const paragraph = (text: RichText): PageBlock => ({_: 'pageBlockParagraph', text});
export const cell = (text: string): PageTableCell => ({_: 'pageTableCell', pFlags: {}, text: plain(text)});
export const blockquoteBlocks = (
  blocks: PageBlock[],
  pFlags: PageBlock.pageBlockBlockquoteBlocks['pFlags'] = {}
): PageBlock => ({
  _: 'pageBlockBlockquoteBlocks',
  pFlags,
  blocks,
  caption: {_: 'textEmpty'}
});
export const details = (title: RichText, body = 'Body'): PageBlock => ({
  _: 'pageBlockDetails',
  pFlags: {},
  title,
  blocks: [paragraph(plain(body))]
});
export const richMessage = (blocks: PageBlock[], pFlags: RichMessage.richMessage['pFlags'] = {}): RichMessage.richMessage => ({
  _: 'richMessage',
  pFlags,
  blocks,
  photos: [],
  documents: []
});
export const linkButton = (url: string, text: RichText = plain(url)): RichText => ({_: 'textButton', text, type: {_: 'inlineButtonTypeUrl', url}});
export const callback = (byte: number): PageButton['type'] => ({_: 'inlineButtonTypeCallback', pFlags: {}, data: new Uint8Array([byte])});
/** A button of the text styled as a link (`richButtonStyle.link`) */
export const linkStyled = (label: RichText, type: PageButton['type']): RichText => ({
  _: 'textButton',
  text: label,
  type,
  style: {_: 'richButtonStyle', pFlags: {link: true}}
});

export const ADDRESS_ENDING_IN_ANOTHER = 'https://evil.example/' + '-'.repeat(60) + '/https://telegram.org/login';
