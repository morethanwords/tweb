// The English a translation is made against, and the language facts every command needs.
import {createRequire} from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import {loadUniverse, collapsePluralKey, EXPORT_CACHE, PLURAL_FORMS} from '../langShots/universe.mjs';
import {classifyUniverse, DEVELOPER_FILE} from '../langShots/classify.mjs';

const require = createRequire(import.meta.url);
const {readLangStrings} = require('../../src/scripts/lib/readLangStrings.js');

const NOT_TRANSLATED = new Set(['developer']);

export const DATA = path.join(import.meta.dirname, 'data');

let languages;
/** Every language of the pack: its name, plural forms, direction, the apps that have it. */
export const readLanguages = () => languages ??= JSON.parse(fs.readFileSync(path.join(DATA, 'languages.json'), 'utf8'));

/** The languages asked for, all of them when none is; one that is not there stops everything. */
export function pickLanguages(all, asked) {
  const unknown = asked.filter((lang) => !all.includes(lang));
  if(unknown.length) throw new Error(`no such language here: ${unknown.join(' ')}`);
  return asked.length ? asked : all;
}

/** The forms the platform asks for, which are not CLDR's for every language: it has no `many` of French, and keeps one of Hebrew. */
export function pluralCategories(lang) {
  const forms = readLanguages()[lang]?.forms;
  if(forms) return forms;
  const categories = new Intl.PluralRules(lang).resolvedOptions().pluralCategories;
  return PLURAL_FORMS.filter((form) => categories.includes(form));
}

/** The first numbers but 1 the language's `one` takes (11 in Gaelic, 21 in Russian, 0 in Sinhala). */
export function oneExamples(lang, count = 3) {
  const rules = new Intl.PluralRules(lang);
  const examples = [];
  for(let n = 0; n <= 1001 && examples.length < count; ++n) {
    if(n !== 1 && rules.select(n) === 'one') examples.push(n);
  }

  return examples;
}

/** Whether the language's `one` is the number 1 alone; where it takes others too it needs the count like `other`. */
export const oneIsOnlyOne = (lang) => !oneExamples(lang, 1).length;

export function scriptOf(lang) {
  try {
    return new Intl.Locale(lang).maximize().script;
  } catch{}
}

/**
 * English has `one` and `other` alone; the export fills the other forms with copies of `other`, and an empty `one`
 * where the client has only `other`.
 */
export function englishForms(value) {
  if(value === undefined || typeof value === 'string') return value;
  const forms = {};
  if(value.one) forms.one = value.one;
  forms.other = value.other ?? value.one;
  return forms;
}

/** The export escapes only a line break and a quote; any other backslash is the text's own (as `apply_new_lang.js`). */
export function parseExportStrings(text) {
  const strings = {};
  for(const line of text.split('\n')) {
    const match = line.match(/^"(.+?)" = "(.*)";$/);
    if(!match) continue;
    const value = match[2].replace(/\\([n"])/g, (_, c) => c === 'n' ? '\n' : '"');
    const key = collapsePluralKey(match[1]);
    if(key !== match[1]) {
      (strings[key] ??= {})[match[1].slice(key.length + 1)] = value;
    } else {
      strings[key] = value;
    }
  }

  return strings;
}

export function readLocalStrings() {
  const strings = {};
  for(const {key, value, plural} of readLangStrings()) {
    if(plural) (strings[key] ??= {})[plural] = value;
    else strings[key] = value;
  }

  return strings;
}

/**
 * key → {en, enLocal?, files, class}: the platform's English keys and the local keys the code uses, without those
 * only developer tools show. The platform's English is what a translation is checked against there, so it wins; the
 * local text is kept beside it where it differs.
 */
export async function loadSource({fetchExport = true} = {}) {
  const universe = await loadUniverse({fetchExport});
  const exported = fs.existsSync(EXPORT_CACHE) ? parseExportStrings(fs.readFileSync(EXPORT_CACHE, 'utf8')) : {};
  const local = readLocalStrings();
  const classes = classifyUniverse(universe);
  const keys = {};
  for(const key of universe.keys) {
    const entry = classes[key];
    if(NOT_TRANSLATED.has(entry.class)) continue;
    if(!universe.exported.has(key) && !entry.files.length) continue;
    const en = englishForms(exported[key] ?? local[key]);
    if(en === undefined) continue;
    const item = {en, files: entry.files.filter((file) => !DEVELOPER_FILE.test(file)), class: entry.class};
    const enLocal = local[key] !== undefined && englishForms(local[key]);
    if(enLocal && JSON.stringify(enLocal) !== JSON.stringify(en)) item.enLocal = enLocal;
    keys[key] = item;
  }

  return {keys, exportSource: universe.exportSource};
}
