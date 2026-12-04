import type {PageBlock, RichMessage, RichText} from '@layer';

// The rich text pieces tests build messages of.

export const plain = (text: string): RichText => ({_: 'textPlain', text});
export const concat = (...texts: RichText[]): RichText => ({_: 'textConcat', texts});
export const emoji = (alt: string): RichText => ({_: 'textCustomEmoji', document_id: 1, alt});
export const bold = (text: RichText): RichText => ({_: 'textBold', text});
export const textUrl = (text: RichText, url: string): RichText => ({_: 'textUrl', text, url, webpage_id: 0});
// a named target of the message, which its links `#name` lead to
export const anchor = (name: string, text: RichText): RichText.textAnchor => ({_: 'textAnchor', text, name});
// a named target over "Part"
export const PART_TARGET = anchor('part', plain('Part'));
export const paragraph = (text: RichText): PageBlock => ({_: 'pageBlockParagraph', text});
// a closed details block titled `title`, a paragraph of `body` inside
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
// an inline link button, labelled with its address unless told otherwise
export const linkButton = (url: string, text: RichText = plain(url)): RichText => ({_: 'textButton', text, type: {_: 'inlineButtonTypeUrl', url}});

// an address whose end reads as another one: where only its end is in sight, it reads as that one
export const ADDRESS_ENDING_IN_ANOTHER = 'https://evil.example/' + '-'.repeat(60) + '/https://telegram.org/login';
