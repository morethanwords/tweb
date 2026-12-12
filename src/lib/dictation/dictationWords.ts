/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import {splitGraphemesFallback} from '@lib/richTextProcessor/graphemes';

export type WordSpan = {start: number, end: number};

let segmenter: Intl.Segmenter | null;
function getSegmenter() {
  if(segmenter === undefined) {
    segmenter = typeof(Intl) !== 'undefined' && 'Segmenter' in Intl ? new Intl.Segmenter(undefined, {granularity: 'word'}) : null;
  }

  return segmenter;
}

export const SPACELESS_SCRIPT = '\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Thai}';
const SPACELESS = new RegExp(`^[${SPACELESS_SCRIPT}]`, 'u');

/** The words of `text` from `from` on: split by spaces, and where one follows another without one (Chinese, Japanese, Thai); never inside a letter or an emoji. */
export function splitWords(text: string, from = 0) {
  const words: WordSpan[] = [];
  const segments = getSegmenter();
  for(const {0: run, index: runIndex} of text.slice(from).matchAll(/\S+/gu)) {
    const index = from + runIndex;
    let start = index;
    if(segments) {
      let previousWordLike = false;
      for(const {index: offset, isWordLike} of segments.segment(run)) {
        const at = index + offset;
        if(isWordLike && previousWordLike && at > start) {
          words.push({start, end: at});
          start = at;
        }

        previousWordLike = isWordLike;
      }
    } else {
      let previousSpaceless = false, offset = 0;
      for(const piece of splitGraphemesFallback(run)) {
        const at = index + offset;
        offset += piece.length;
        const spaceless = SPACELESS.test(piece);
        if((spaceless || previousSpaceless) && at > start) {
          words.push({start, end: at});
          start = at;
        }

        previousSpaceless = spaceless;
      }
    }

    words.push({start, end: index + run.length});
  }

  return words;
}
