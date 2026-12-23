/*
 * Originally from:
 * https://github.com/zhukov/webogram
 * Copyright (C) 2014 Igor Zhukov <igor.beatle@gmail.com>
 * https://github.com/zhukov/webogram/blob/master/LICENSE
 */

import {OTHER_LAYOUT_SEPARATOR, processSearchText, ProcessSearchTextOptions} from '@helpers/cleanSearchText';
import flatten from '@helpers/array/flatten';

type SearchIndexOptions = ProcessSearchTextOptions & {
  minChars?: number,
  fullWords?: boolean
};

const isWordStart = (fullText: string, idx: number) => {
  const previous = fullText[idx - 1];
  return idx === 0 || previous === ' ' || previous === OTHER_LAYOUT_SEPARATOR;
};

export default class SearchIndex<SearchWhat> {
  private fullTexts: Map<SearchWhat, string> = new Map();

  // minChars can be 0 because it requires at least one word (one symbol) to be found
  constructor(private options: SearchIndexOptions = {}) {
    options.minChars ??= 0;
  }

  public indexObject(id: SearchWhat, searchText: string) {
    if(searchText.trim()) {
      searchText = this.processSearchText(searchText);
    }

    if(!searchText) {
      this.fullTexts.delete(id);
      return false;
    }

    this.fullTexts.set(id, searchText);
  }

  public indexObjectArray(id: SearchWhat, searchText: string[]) {
    return this.indexObject(id, searchText.join(' '));
  }

  private _search(
    query: string,
    queryWords = query.split(' ').filter((word) => word.trim()),
    minChars = this.options.minChars
  ) {
    const newFoundObjs: Array<{fullText: string, fullTextLength: number, totalChars?: number, what: SearchWhat, foundChars: number}> = [];
    const fullTexts = this.fullTexts;
    const queryWordsLength = queryWords.length;
    fullTexts.forEach((fullText, what) => {
      let found = true;
      let foundChars = 0;
      for(let i = 0; i < queryWordsLength; ++i) {
        const word = queryWords[i];
        const isLastWord = i === (queryWordsLength - 1);
        const mustEndWord = this.options.fullWords && !isLastWord;
        // * the first place it starts a word: it may come inside an earlier word before that ("anna" in "hanna anna")
        let idx = fullText.indexOf(word);
        while(
          idx !== -1 && (
            !isWordStart(fullText, idx) ||
            (mustEndWord && fullText[idx + word.length] !== ' ')
          )
        ) {
          idx = fullText.indexOf(word, idx + 1);
        }

        if(idx === -1) {
          found = false;
          break;
        }

        foundChars += word.length;
      }

      if(found) {
        foundChars += queryWordsLength - 1;
        const fullTextLength = fullText.length;
        if(minChars <= foundChars || fullTextLength <= foundChars) {
          newFoundObjs.push({fullText, fullTextLength, what, foundChars});
        }
      }
    });

    return newFoundObjs;
  }

  public search(query: string, minChars?: number) {
    query = this.processSearchText(query);

    const queries = query.split(OTHER_LAYOUT_SEPARATOR);
    const results = queries.map((query) => this._search(query, undefined, minChars));
    const newFoundObjs = flatten(results);

    newFoundObjs.sort((a, b) => {
      const aLeftChars = a.fullTextLength - a.foundChars;
      const bLeftChars = b.fullTextLength - b.foundChars;
      return aLeftChars - bLeftChars || a.fullTextLength - b.fullTextLength;
    });

    const newFoundObjs2: Set<SearchWhat> = new Set(newFoundObjs.map((o) => o.what));
    return newFoundObjs2;
  }

  public processSearchText(query: string) {
    return this.options ? processSearchText(query, this.options) : query;
  }
}
