import type {RichText} from '@layer';

/** Whether one of a text's direct pieces passes `check`: a concatenation's texts, or the text a wrapper holds */
export function someRichTextChild(text: RichText, check: (child: RichText) => boolean): boolean {
  if(text._ === 'textConcat') return text.texts.some(check);
  return 'text' in text && typeof(text.text) === 'object' && check(text.text);
}

/** The first piece of a text, itself or one inside it at any depth, that `match` picks, depth first */
export default function findRichText(text: RichText, match: (text: RichText) => boolean): RichText | undefined {
  let found: RichText;
  const find = (piece: RichText): boolean => match(piece) ? !!(found = piece) : someRichTextChild(piece, find);
  if(text) find(text);
  return found;
}
