/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import {canAskBrowserModels} from '@lib/dictation/speechRecognition';
import {startsSentence} from '@lib/dictation/spokenPunctuation';
import {SPACELESS_SCRIPT} from '@lib/dictation/dictationWords';

/** Punctuation and capitals from the browser's on-device language model (Chrome's Prompt API), only where it is already there: it is gigabytes and its download is the browser's business. */

type LanguageModelOptions = {
  expectedInputs: {type: 'text', languages: string[]}[],
  expectedOutputs: {type: 'text', languages: string[]}[],
  initialPrompts?: {role: 'system', content: string}[]
};

type LanguageModelSession = {
  prompt(text: string): Promise<string>,
  clone(): Promise<LanguageModelSession>,
  destroy(): void
};

type LanguageModelApi = {
  availability(options: LanguageModelOptions): Promise<string>,
  create(options: LanguageModelOptions): Promise<LanguageModelSession>
};

const INSTRUCTIONS = 'You restore punctuation and capitalization in dictated text. ' +
  'Return the same words in the same order, adding only punctuation marks and capital letters. ' +
  'Keep the line breaks. Output the text only.';

function getLanguageModel() {
  const api = (globalThis as unknown as {LanguageModel?: LanguageModelApi}).LanguageModel;
  return typeof api?.availability === 'function' && canAskBrowserModels() ? api : undefined;
}

const FIRST_LETTER = /\p{L}/u;

const BETWEEN_SPACELESS = new RegExp(`(?<=[${SPACELESS_SCRIPT}])[^\\p{L}\\p{N}\\n]+(?=[${SPACELESS_SCRIPT}])`, 'gu');

const skeleton = (text: string) => text
.toLocaleLowerCase()
.replace(BETWEEN_SPACELESS, (marks) => marks.includes('\n') ? marks : '')
.replace(/[^\p{L}\p{N}\n]+/gu, ' ')
.replace(/[^\S\n]*\n[^\S\n]*/g, '\n')
.trim();

const marksByPlace = (text: string) => {
  const marks = new Map<number, string>();
  let place = 0;
  for(const char of text) {
    if(/[\p{L}\p{N}]/u.test(char)) ++place;
    else if(/\S/u.test(char)) marks.set(place, (marks.get(place) ?? '') + char);
  }

  return marks;
};

const isSubsequence = (part: string, whole: string) => {
  let i = 0;
  for(const char of whole) if(i < part.length && part[i] === char) ++i;
  return i === part.length;
};

const PUNCTUATION = /\p{P}/u;

const symbolsOf = (marks: string) => [...marks].filter((char) => !PUNCTUATION.test(char)).join('');

// the model only adds punctuation, never a symbol or an emoji; every mark already in the text stays
const keepsMarks = (text: string, restored: string) => {
  const textMarks = marksByPlace(text);
  const restoredMarks = marksByPlace(restored);
  for(const [place, marks] of textMarks) {
    if(!isSubsequence(marks, restoredMarks.get(place) ?? '')) return false;
  }

  for(const [place, marks] of restoredMarks) {
    if(symbolsOf(marks) !== symbolsOf(textMarks.get(place) ?? '')) return false;
  }

  return true;
};

const sessions = new WeakMap<LanguageModelApi, Map<string, Promise<LanguageModelSession | undefined>>>();

function getSession(lang: string) {
  const LanguageModel = getLanguageModel();
  if(!LanguageModel) return;
  const base = lang.split('-')[0];
  let byLang = sessions.get(LanguageModel);
  if(!byLang) sessions.set(LanguageModel, byLang = new Map());
  let session = byLang.get(base);
  if(!session) {
    const languages = [base];
    const options: LanguageModelOptions = {
      expectedInputs: [{type: 'text', languages}],
      expectedOutputs: [{type: 'text', languages}]
    };
    session = (async() => {
      if(await LanguageModel.availability(options) !== 'available') return;
      return LanguageModel.create({...options, initialPrompts: [{role: 'system', content: INSTRUCTIONS}]});
    })().catch((): undefined => undefined);
    byLang.set(base, session);
    void session.then((created) => !created && byLang.delete(base));
  }

  return session;
}

export function preparePunctuation(lang: string) {
  void getSession(lang);
}

/** `text` with punctuation and capitals restored, or nothing when no model fits or it changed a word or mark already there. `before`: a text that does not start a sentence keeps its first letter's case. */
export default async function restorePunctuation(text: string, before: string, lang: string) {
  const words = text.trim();
  const base = words && await getSession(lang);
  if(!base) return;
  // Clone the instructed session for each request so one dictation never sees another's prompt history.

  let restored: string;
  try {
    const session = await base.clone();
    try {
      restored = (await session.prompt(words)).trim();
    } finally {
      session.destroy();
    }
  } catch{
    sessions.get(getLanguageModel())?.delete(lang.split('-')[0]);
    return;
  }

  if(!restored || skeleton(restored) !== skeleton(words) || !keepsMarks(words, restored)) return;
  if(!startsSentence(before)) {
    const firstLetter = words.match(FIRST_LETTER)?.[0];
    restored = restored.replace(FIRST_LETTER, (letter) => firstLetter ?? letter);
  }

  return text.replace(words, () => restored);
}
