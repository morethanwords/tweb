/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

export type TinyAsrWord = {
  text: string,
  start: number,
  end: number,
  join?: boolean
};

export type TinyAsrEvent =
  {type: 'commit', words: TinyAsrWord[]} |
  {type: 'partial', open: TinyAsrWord[], tail: TinyAsrWord[]} |
  {type: 'language', lang: string} |
  {type: 'eou', at: number, p: number} |
  {type: 'reset'};

export function shiftWordTimes(events: TinyAsrEvent[], offset: number): TinyAsrEvent[] {
  if(!offset) return events;
  const shift = (words: TinyAsrWord[]) => words.map((word) => ({...word, start: word.start + offset, end: word.end + offset}));
  return events.map((event) => {
    switch(event.type) {
      case 'commit': return {...event, words: shift(event.words)};
      case 'partial': return {...event, open: shift(event.open), tail: shift(event.tail)};
      default: return event;
    }
  });
}

export type TinyAsrJoins = {final?: boolean, interim?: boolean};

// joinWords omits leading spacing, so carry the first word's join flag across transcript updates.
export const startsJoined = (words: TinyAsrWord[]) => !!words.find((word) => word.text)?.join;

export function joinWords(words: TinyAsrWord[]) {
  let text = '';
  for(const word of words) {
    if(!word.text) continue;
    text += (text && !word.join ? ' ' : '') + word.text;
  }

  return text;
}

export type FoldedEvents = {
  changed: boolean,
  finalText: string,
  interimText: string,
  joins: TinyAsrJoins,
  languages: string[],
  speech: boolean,
  reset: boolean,
  words: TinyAsrUpdateWords
};

export type TinyAsrUpdateWords = {final: TinyAsrWord[], interim: TinyAsrWord[]};

export function foldEvents(events: TinyAsrEvent[]): FoldedEvents {
  const folded: FoldedEvents = {
    changed: false,
    finalText: '',
    interimText: '',
    joins: {final: false, interim: false},
    languages: [],
    speech: false,
    reset: false,
    words: {final: [], interim: []}
  };
  const finals: TinyAsrWord[] = [];
  for(const event of events) {
    switch(event.type) {
      case 'commit':
        finals.push(...event.words);
        folded.words.interim = [];
        folded.interimText = '';
        folded.joins.interim = false;
        folded.changed = true;
        folded.speech ||= event.words.length > 0;
        break;
      case 'partial': {
        const words = [...event.open, ...event.tail];
        folded.words.interim = words;
        folded.interimText = joinWords(words);
        folded.joins.interim = startsJoined(words);
        folded.changed = true;
        folded.speech ||= words.length > 0;
        break;
      }
      case 'language':
        folded.languages.push(event.lang);
        break;
      case 'reset':
        finals.length = 0;
        folded.words.interim = [];
        folded.interimText = '';
        folded.joins.interim = false;
        folded.reset = folded.changed = true;
        break;
    }
  }

  folded.words.final = finals;
  folded.finalText = joinWords(finals);
  folded.joins.final = startsJoined(finals);
  return folded;
}
