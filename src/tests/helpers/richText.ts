import type {RichText} from '@layer';

// The rich text pieces tests build messages of.

export const plain = (text: string): RichText => ({_: 'textPlain', text});
export const concat = (...texts: RichText[]): RichText => ({_: 'textConcat', texts});
export const emoji = (alt: string): RichText => ({_: 'textCustomEmoji', document_id: 1, alt});
// an inline link button, labelled with its address unless told otherwise
export const linkButton = (url: string, text: RichText = plain(url)): RichText => ({_: 'textButton', text, type: {_: 'inlineButtonTypeUrl', url}});

// an address whose end reads as another one: where only its end is in sight, it reads as that one
export const ADDRESS_ENDING_IN_ANOTHER = 'https://evil.example/' + '-'.repeat(60) + '/https://telegram.org/login';
