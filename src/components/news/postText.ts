import type {Message, MessageEntity, RichMessage, TextWithEntities} from '@layer';
import getRichMessagePreview from '@components/wrappers/richMessagePreview';
import {findSearchSpans, WORD_CHARACTER} from '@helpers/dom/textHighlight';
import {concatTextsWithEntities} from '@lib/richTextProcessor/concatTextsWithEntities';
import {sliceTextWithEntities} from '@lib/richTextProcessor/sliceTextWithEntities';

export type NewsPostText = {message?: string, entities?: MessageEntity[], translated?: boolean, rich?: RichMessage};

export type NewsTranslatedText = {text: TextWithEntities, rich?: RichMessage};

/** `shown` includes links detected locally. Translation needs the original entities instead. */
export default function getNewsPostText(message: Message.message, shown?: boolean): NewsPostText {
  if(message.message || !message.rich_message) {
    return shown ? {message: message.message, entities: message.totalEntities ?? message.entities} : message;
  }

  const {text, entities} = getRichMessagePreview(message.rich_message, Infinity);
  return {message: text, entities};
}

export function getNewsShownText(message: Message.message, translation?: NewsTranslatedText): NewsPostText {
  return translation ?
    {message: translation.text.text, entities: translation.text.entities, translated: true, rich: translation.rich} :
    getNewsPostText(message, true);
}

const SNIPPET_MATCH_AT = 24;
const SNIPPET_LEAD = 12;

export function getNewsSnippet(source: NewsPostText, query: string): NewsPostText {
  const text = source.message ?? '';
  const matchAt = query ? findSearchSpans(text, query)[0]?.[0] ?? -1 : -1;
  if(matchAt <= SNIPPET_MATCH_AT) {
    return source;
  }

  let start = 0;
  for(const word of text.slice(0, matchAt).matchAll(new RegExp(`[${WORD_CHARACTER}_]+`, 'gu'))) {
    if(matchAt - word.index > SNIPPET_LEAD) start = word.index;
  }

  if(!start) {
    return source;
  }

  const sliced = sliceTextWithEntities(text, source.entities ?? [], start, text.length);
  const snippet = concatTextsWithEntities([
    {_: 'textWithEntities', text: '…', entities: []},
    {_: 'textWithEntities', text: sliced.text, entities: sliced.entities}
  ]);
  return {message: snippet.text, entities: snippet.entities};
}
