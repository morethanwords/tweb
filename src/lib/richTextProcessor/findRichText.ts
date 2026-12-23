import type {RichText} from '@layer';

export function someRichTextChild(text: RichText, check: (child: RichText) => boolean): boolean {
  if(text._ === 'textConcat') return text.texts.some(check);
  return 'text' in text && typeof(text.text) === 'object' && check(text.text);
}

export default function findRichText(text: RichText, match: (text: RichText) => boolean): RichText | undefined {
  let found: RichText;
  const find = (piece: RichText): boolean => match(piece) ? !!(found = piece) : someRichTextChild(piece, find);
  if(text) find(text);
  return found;
}
