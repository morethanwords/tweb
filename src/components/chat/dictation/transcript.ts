/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import {joinWords, startsJoined, type TinyAsrJoins, type TinyAsrUpdateWords, type TinyAsrWord} from '@lib/dictation/tinyasr/events';
import {holdUnfinishedCommand, joinToPrevious} from '@lib/dictation/spokenPunctuation';

export type TranscriptFormat = (text: string, before: string, after: string) => string;

export type TranscriptUnfinished = (text: string) => string;

export type TranscriptUpdate = {
  joins?: TinyAsrJoins,
  reset?: boolean,
  words?: TinyAsrUpdateWords,
  last?: boolean
};

export type TranscriptSnapshot = {text: string, generation: number, revision: number, until: number};

/**
 * `from`: where `text` changed, never past the end `stable` had before — before it when a final phrase goes on from
 * the command it held, at the start of the heard text on a reset. `final`: a final phrase was taken.
 */
export type TranscriptChange = {from: number, final: boolean};

export default class DictationTranscript {
  /** what stands before the transcript and after it: the phrases are formatted against them */
  public lead = '';
  public after = '';
  private base = '';
  private final = '';
  private interimText = '';
  private interimJoined = false;
  // * the space a final phrase put before a word that follows the transcript: not part of `stable`, so the next phrase
  // * may end without it (a comma); the last phrase keeps it
  private spaced = false;
  private original: string;
  private generation = 0;
  private revision = 0;
  private heardUntil = 0;
  private enhancedUntil: number;
  private unfinished: {text: string, at: number};

  constructor(private formatText: TranscriptFormat, private getUnfinished?: TranscriptUnfinished) {}

  public get stable() {
    return this.base + this.final;
  }

  public get text() {
    const {stable} = this;
    if(this.interimText) return stable + this.format(this.interimText, stable, this.interimJoined, this.after);
    return this.spaced ? stable + ' ' : stable;
  }

  public get interim() {
    return this.interimText;
  }

  public get interimJoin() {
    return this.interimJoined;
  }

  public get separator() {
    return this.spaced;
  }

  public get isStyled() {
    return this.original !== undefined;
  }

  public update(finalText: string, interimText: string, {joins, reset, words, last}: TranscriptUpdate = {}): TranscriptChange {
    let from = this.stable.length;
    if(reset) {
      this.final = '';
      this.unfinished = undefined;
      this.spaced = false;
      ++this.generation;
      if(this.enhancedUntil === undefined) {
        this.base = '';
        this.heardUntil = 0;
      } else {
        this.heardUntil = this.enhancedUntil;
      }
      from = this.base.length;
    }

    if(this.enhancedUntil !== undefined && words) {
      const after = (list: TinyAsrWord[]) => list.filter((word) => (word.start + word.end) / 2 > this.enhancedUntil);
      words = {final: after(words.final), interim: after(words.interim)};
      finalText = joinWords(words.final);
      interimText = joinWords(words.interim);
      joins = {final: startsJoined(words.final), interim: startsJoined(words.interim)};
    }

    if(words?.final.length) this.heardUntil = words.final[words.final.length - 1].end;
    if(finalText) from = Math.min(from, this.appendFinal(finalText, joins?.final, last));
    if(last) this.unfinished = undefined;
    this.interimText = interimText;
    this.interimJoined = !!joins?.interim;
    return {from, final: !!finalText};
  }

  private appendFinal(text: string, join: boolean, last: boolean) {
    this.spaced = false;
    if(this.unfinished) {
      this.final = this.final.slice(0, this.unfinished.at);
      text = this.unfinished.text + (join ? '' : ' ') + text;
      this.unfinished = undefined;
    }

    const before = this.stable;
    let written = this.format(text, before, join, this.after);
    if(!last && this.after && written === this.format(text, before, join) + ' ') {
      written = written.slice(0, -1);
      this.spaced = true;
    }

    const at = this.final.length;
    this.final += written;
    if(!last) {
      const unfinished = this.getUnfinished?.(text);
      const held = holdUnfinishedCommand(text, written, unfinished, (head) => this.format(head, before, join));
      if(held) this.unfinished = {text: unfinished, at: at + held.settled.length};
    }

    return this.base.length + at;
  }

  private moveUnfinished(by: number) {
    if(!this.unfinished) return;
    this.unfinished.at += by;
    if(this.unfinished.at < 0) this.unfinished = undefined;
  }

  public snapshot(): TranscriptSnapshot {
    return {text: this.stable, generation: this.generation, revision: this.revision, until: this.heardUntil};
  }

  public applyStyle(from: TranscriptSnapshot | undefined, styled: string) {
    if(this.original !== undefined) {
      this.base = leadOf(this.original) + styled;
      ++this.revision;
      return true;
    }

    const {stable} = this;
    if(
      !from?.text.trim() ||
      from.generation !== this.generation ||
      from.revision !== this.revision ||
      !stable.startsWith(from.text)
    ) return false;
    this.original = from.text;
    this.final = stable.slice(from.text.length);
    this.moveUnfinished(-from.text.length);
    this.base = leadOf(from.text) + styled;
    this.enhancedUntil = from.until;
    ++this.revision;
    return true;
  }

  public revert() {
    if(this.original === undefined) return false;
    this.moveUnfinished(this.original.length);
    this.final = this.original + this.final;
    this.base = '';
    this.original = this.enhancedUntil = undefined;
    ++this.revision;
    return true;
  }

  /** the whole text is now `text`, as typed: nothing held, nothing provisional */
  public replace(text: string) {
    this.base = '';
    this.final = text;
    this.interimText = '';
    this.spaced = false;
    this.unfinished = undefined;
    this.original = this.enhancedUntil = undefined;
    ++this.revision;
  }

  public clear() {
    this.replace('');
    this.heardUntil = 0;
    ++this.generation;
  }

  private format(text: string, stable: string, join: boolean, after = '') {
    if(!text) return '';
    const before = this.lead + stable;
    return joinToPrevious(this.formatText(text, before, after), before, join);
  }
}

function leadOf(text: string) {
  return text.match(/^\s*/)[0];
}
