import type {Message, MessageEntity, RichMessage, TextWithEntities} from '@layer';
import getRichMessagePreview from '@components/wrappers/richMessagePreview';
import {findSearchSpans, WORD_CHARACTER} from '@helpers/dom/textHighlight';
import {concatTextsWithEntities} from '@lib/richTextProcessor/concatTextsWithEntities';
import {sliceTextWithEntities} from '@lib/richTextProcessor/sliceTextWithEntities';

/**
 * A post's text with its entities: its own, or a translation shown instead (`translated`) — of a rich message, its
 * blocks translated too (`rich`), drawn in place of its own and written out as its text
 */
export type NewsPostText = {message?: string, entities?: MessageEntity[], translated?: boolean, rich?: RichMessage};

/** A post's translation: its text, and a rich message's translated as one (`translateRichMessage`) with its blocks. */
export type NewsTranslatedText = {text: TextWithEntities, rich?: RichMessage};

/**
 * What a post says, as its card shows it and as it is translated: its text, or a rich message's blocks written out in
 * one run, as a reply to it or a chat list row has them, whole. `shown`: as the card draws it — with the links the app
 * finds in the text itself (`totalEntities`), as a chat's bubble has them
 */
export default function getNewsPostText(message: Message.message, shown?: boolean): NewsPostText {
  if(message.message || !message.rich_message) {
    return shown ? {message: message.message, entities: message.totalEntities ?? message.entities} : message;
  }

  const {text, entities} = getRichMessagePreview(message.rich_message, Infinity);
  return {message: text, entities};
}

/** What a post's card says now: the translation it shows instead of its text, or its own text as the card draws it. */
export function getNewsShownText(message: Message.message, translation?: NewsTranslatedText): NewsPostText {
  return translation ?
    {message: translation.text.text, entities: translation.text.entities, translated: true, rich: translation.rich} :
    getNewsPostText(message, true);
}

/** How far into the text the first match may be before a search's snippet starts nearer to it. */
const SNIPPET_MATCH_AT = 24;
/** And how far before the match it then starts: at the word that is more than this before it. */
const SNIPPET_LEAD = 12;

/**
 * A post's text as a search's compact result shows it, as the iOS client and the chat list's results do: from just
 * before the first match of `query` — the first the card's text paints (`findSearchSpans`) — behind an "…", where that
 * is more than a few words in — so the match is in the lines shown. As it is, elsewhere
 */
export function getNewsSnippet(source: NewsPostText, query: string): NewsPostText {
  const text = source.message ?? '';
  const matchAt = query ? findSearchSpans(text, query)[0]?.[0] ?? -1 : -1;
  if(matchAt <= SNIPPET_MATCH_AT) {
    return source;
  }

  let start = 0;
  // * a word as the match is found by: its combining marks are of it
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
