/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import capitalizeFirstLetter from '@helpers/string/capitalizeFirstLetter';
import {getBaseLanguage} from '@lib/dictation/tinyasr/catalog';

type MarkKind =
  | 'close'
  | 'open'
  | 'apart'
  | 'join'
  | 'line';

type Mark = {text: string, kind: MarkKind};

const mark = (kind: MarkKind) => (text: string): Mark => ({text, kind});
const close = mark('close'), open = mark('open'), apart = mark('apart'), join = mark('join'), line = mark('line');

const COMMANDS: {[lang: string]: [phrase: string, mark: Mark][]} = {
  ru: [
    ['запятая', close(',')],
    ['точка с запятой', close(';')],
    ['точка', close('.')],
    ['вопросительный знак', close('?')],
    ['знак вопроса', close('?')],
    ['восклицательный знак', close('!')],
    ['знак восклицания', close('!')],
    ['двоеточие', close(':')],
    ['многоточие', close('…')],
    ['тире', apart('—')],
    ['дефис', join('-')],
    ['открыть скобку', open('(')],
    ['закрыть скобку', close(')')],
    ['открыть кавычки', open('«')],
    ['закрыть кавычки', close('»')],
    ['новая строка', line('\n')],
    ['с новой строки', line('\n')],
    ['новый абзац', line('\n\n')]
  ],
  uk: [
    ['кома', close(',')],
    ['крапка з комою', close(';')],
    ['крапка', close('.')],
    ['знак питання', close('?')],
    ['знак оклику', close('!')],
    ['двокрапка', close(':')],
    ['три крапки', close('…')],
    ['тире', apart('—')],
    ['дефіс', join('-')],
    ['відкрити дужку', open('(')],
    ['закрити дужку', close(')')],
    ['відкрити лапки', open('«')],
    ['закрити лапки', close('»')],
    ['новий рядок', line('\n')],
    ['з нового рядка', line('\n')],
    ['новий абзац', line('\n\n')]
  ],
  en: [
    ['comma', close(',')],
    ['period', close('.')],
    ['full stop', close('.')],
    ['question mark', close('?')],
    ['exclamation mark', close('!')],
    ['exclamation point', close('!')],
    ['colon', close(':')],
    ['semicolon', close(';')],
    ['ellipsis', close('…')],
    ['dash', apart('—')],
    ['hyphen', join('-')],
    ['open parenthesis', open('(')],
    ['close parenthesis', close(')')],
    ['open quote', open('“')],
    ['close quote', close('”')],
    ['new line', line('\n')],
    ['new paragraph', line('\n\n')]
  ]
};

const normalize = (word: string) => word.toLocaleLowerCase().replace(/ё/g, 'е').replace(/[.,!?;:]+$/, '');

const commandsByLang = new Map<string, {words: string[], mark: Mark}[]>();
function getCommands(lang: string) {
  const base = getBaseLanguage(lang);
  let commands = commandsByLang.get(base);
  if(!commands) {
    commands = (COMMANDS[base] || [])
    .map(([phrase, mark]) => ({words: phrase.split(' ').map(normalize), mark}))
    .sort((a, b) => b.words.length - a.words.length);
    commandsByLang.set(base, commands);
  }

  return commands;
}

export function startsSentence(before: string) {
  return /(^|[.?!]|\n)\s*$/.test(before);
}

export function writesWithoutSpaces(lang: string) {
  return /^(zh|ja|th)(-|$)/i.test(lang);
}

export function joinSpoken(text: string, piece: string, lang: string) {
  piece = piece.trim();
  return text && piece ? text + (writesWithoutSpaces(lang) ? '' : ' ') + piece : text || piece;
}

export function getUnfinishedCommand(text: string, lang: string) {
  const commands = getCommands(lang);
  if(!commands.length) return '';
  const words = [...text.matchAll(/\S+/g)];
  for(let count = Math.min(words.length, commands[0].words.length - 1); count > 0; --count) {
    const tail = words.slice(-count).map(([word]) => normalize(word));
    if(commands.some(({words: phrase}) => phrase.length > count && tail.every((word, j) => word === phrase[j]))) {
      return text.slice(words[words.length - count].index);
    }
  }

  return '';
}

/**
 * A final phrase `text`, typed as `written`, that ends in the start of a command (`unfinished`): the next final phrase
 * goes on from it, so its typed tail is held to be typed again with it. `formatSettled` types the words before it as
 * `written` was typed; none is held where that is not how `written` starts, or where the tail would take a line break.
 */
export function holdUnfinishedCommand(text: string, written: string, unfinished: string, formatSettled: (text: string) => string) {
  if(!unfinished) return;
  const settled = formatSettled(text.slice(0, text.length - unfinished.length));
  const typed = written.slice(settled.length);
  if(written.startsWith(settled) && typed && !typed.includes('\n')) return {settled, typed};
}

export const continuesWord = (after: string) => /^[\p{L}\p{N}]/u.test(after);

export function joinToPrevious(written: string, before: string, join?: boolean) {
  return join && before ? written.replace(/^ /, '') : written;
}

const needsSpace = (before: string) => !!before && !/[\s(«“\-]$/.test(before);

export default function formatDictation(text: string, before: string, lang: string, after = '') {
  const commands = getCommands(lang);
  const words = text.split(/\s+/).filter(Boolean);
  const spaceless = writesWithoutSpaces(lang);
  let out = '', tail = before;
  const push = (piece: string) => {
    out += piece;
    tail += piece;
  };

  for(let i = 0; i < words.length;) {
    const command = commands.find(({words: phrase}) => phrase.every((word, j) => words[i + j] && normalize(words[i + j]) === word));
    if(command) {
      i += command.words.length;
      const {text, kind} = command.mark;
      push((kind === 'open' || kind === 'apart') && needsSpace(tail) ? ' ' + text : text);
      continue;
    }

    const word = words[i++];
    push((needsSpace(tail) && !(spaceless && !out) ? ' ' : '') + (startsSentence(tail) ? capitalizeFirstLetter(word, true) : word));
  }

  return out + (!spaceless && needsSpace(out) && continuesWord(after) ? ' ' : '');
}
