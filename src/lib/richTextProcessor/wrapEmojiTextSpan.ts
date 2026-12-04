import setInnerHTML from '@helpers/dom/setInnerHTML';
import wrapEmojiText from '@lib/richTextProcessor/wrapEmojiText';

/**
 * A span of a text someone wrote (a name, a title) with its emoji drawn, laid out in the text's own direction whatever
 * the interface's: one of another script does not reorder the words around it
 */
export default function wrapEmojiTextSpan(text: string) {
  const span = document.createElement('span');
  setInnerHTML(span, wrapEmojiText(text));
  return span;
}
