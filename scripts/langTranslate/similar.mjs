// What Telegram's other apps say for the English of a phrase, or for a close one.
import {closeEnglish, isPlural, mainText, sameEnglish} from './texts.mjs';

const SAME_LISTED = 5;
const CLOSE_LISTED = 2;
const CLOSE_ENOUGH = .5;
const LENGTH_APART = 40;

const formsOf = (value) => typeof value === 'string' ? {other: value} : value;
const sameKey = (value) => isPlural(value) ? sameEnglish(value.one ?? '') + '\0' + sameEnglish(mainText(value)) : sameEnglish(value);

/** `packs`: {pack: {key: English}}. */
export function indexEnglish(packs) {
  const same = {}, close = {};
  for(const [pack, texts] of Object.entries(packs)) {
    same[pack] = new Map();
    const byText = new Map();
    for(const [key, value] of Object.entries(texts)) {
      if(!value) continue;
      const id = sameKey(value);
      if(!same[pack].has(id)) same[pack].set(id, []);
      same[pack].get(id).push(key);
      for(const [form, text] of Object.entries(formsOf(value))) {
        const rough = closeEnglish(text);
        if(!byText.has(rough)) byText.set(rough, []);
        byText.get(rough).push({key, form, text});
      }
    }

    // * by word, so that a phrase is held against those it shares a word with, not against every one there is
    const several = [...byText].filter(([text]) => text.includes(' ')).map(([text, places]) => ({words: new Set(text.split(' ')), length: text.length, place: places[0]}));
    const byWord = new Map();
    several.forEach((entry, i) => entry.words.forEach((word) => {
      if(!byWord.has(word)) byWord.set(word, []);
      byWord.get(word).push(i);
    }));
    close[pack] = {byText, several, byWord};
  }

  return {same, close};
}

/** Keys of a pack whose English is this one, but for the way it writes slots, quotes and dots. */
export const keysOfSame = (index, pack, english) => index.same[pack].get(sameKey(english)) ?? [];

/** [{pack, key, form, text, same}]: texts of any pack with this English but for capitals and markup, else the closest ones. */
export function closeTo(index, key, english) {
  const texts = [...new Set(Object.values(formsOf(english)).map(closeEnglish))];
  const longest = texts.reduce((a, b) => b.length > a.length ? b : a);
  const words = new Set(longest.split(' '));
  const found = [];
  for(const [pack, {byText, several, byWord}] of Object.entries(index.close)) {
    const isItself = (place) => pack === 'webk' && place.key === key;
    const same = texts.flatMap((text) => (byText.get(text) ?? []).slice(0, SAME_LISTED)).filter((place) => !isItself(place));
    found.push(...same.map((place) => ({...place, pack, same: true})));
    if(same.length || words.size < 2) continue;

    const shared = new Map();
    for(const word of words) for(const i of byWord.get(word) ?? []) shared.set(i, (shared.get(i) ?? 0) + 1);
    const ranked = [];
    for(const [i, count] of shared) {
      const entry = several[i];
      const share = count / (words.size + entry.words.size - count);
      if(share >= CLOSE_ENOUGH && Math.abs(entry.length - longest.length) <= LENGTH_APART && entry.place.key !== key) ranked.push({i, share});
    }

    ranked.sort((a, b) => b.share - a.share || a.i - b.i);
    found.push(...ranked.slice(0, CLOSE_LISTED).map(({i}) => ({...several[i].place, pack, same: false})));
  }

  return found;
}
