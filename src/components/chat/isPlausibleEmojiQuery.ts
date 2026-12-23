/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

// * The emoji-keyword index requires at least this many matched chars to return a hit
// * (SearchIndex minChars=2 in appEmojiManager.searchEmojis). A shorter bare-word query
// * can never produce a result, so searching it is a wasted SharedWorker round-trip.
const EMOJI_QUERY_MIN_CHARS = 2;

// * `query` here is the trailing token extracted by AUTO_COMPLETE_REG_EXP, with only leading
// * whitespace removed by the caller (`query.replace(/^\s*/, '')`). A leading `:`, if any, is
// * NOT stripped — it stays in both `query` and `firstChar` (= query[0]) — so we treat the raw
// * length and special-case `firstChar === ':'` above.
export default function isPlausibleEmojiQuery(query: string, firstChar: string): boolean {
  if(!query) {
    return false;
  }

  if(firstChar === ':') {
    return true;
  }

  return query.length >= EMOJI_QUERY_MIN_CHARS;
}
