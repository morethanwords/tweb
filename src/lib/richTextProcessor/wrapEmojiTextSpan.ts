import setInnerHTML from '@helpers/dom/setInnerHTML';
import wrapEmojiText from '@lib/richTextProcessor/wrapEmojiText';

/** Laid out in the text's own direction whatever the interface's: an emoji of another script must not reorder the words around it. */
export default function wrapEmojiTextSpan(text: string) {
  const span = document.createElement('span');
  setInnerHTML(span, wrapEmojiText(text));
  return span;
}
