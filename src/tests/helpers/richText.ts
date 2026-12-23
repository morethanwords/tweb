import type {PageBlock, RichMessage, RichText} from '@layer';

export const plain = (text: string): RichText => ({_: 'textPlain', text});
export const concat = (...texts: RichText[]): RichText => ({_: 'textConcat', texts});
export const emoji = (alt: string): RichText => ({_: 'textCustomEmoji', document_id: 1, alt});
export const bold = (text: RichText): RichText => ({_: 'textBold', text});
export const textUrl = (text: RichText, url: string): RichText => ({_: 'textUrl', text, url, webpage_id: 0});
export const anchor = (name: string, text: RichText): RichText.textAnchor => ({_: 'textAnchor', text, name});
export const PART_TARGET = anchor('part', plain('Part'));
export const paragraph = (text: RichText): PageBlock => ({_: 'pageBlockParagraph', text});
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

export const ADDRESS_ENDING_IN_ANOTHER = 'https://evil.example/' + '-'.repeat(60) + '/https://telegram.org/login';
