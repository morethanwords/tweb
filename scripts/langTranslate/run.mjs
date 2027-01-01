// The folder of a translation run: what the platform had when it started, and what each stage has done since.
import {createRequire} from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import {classifyUniverse} from '../langShots/classify.mjs';
import {loadUniverse, REPO_ROOT} from '../langShots/universe.mjs';
import {createModels, mapGated} from './models.mjs';
import * as prompts from './prompts.mjs';
import {readDraft, readTexts} from './exports.mjs';
import {indexEnglish} from './similar.mjs';
import {DATA, pickLanguages, readLanguages} from './source.mjs';

const require = createRequire(import.meta.url);
const {readWidths} = require('../../src/scripts/lib/langWidths.js');

const NOTES_FILE = path.join(DATA, 'notes.json');
const NOTES_SCHEMA = path.join(DATA, 'notesSchema.json');
export const APPS = ['tdesktop', 'ios', 'android'];
export const READS_AT_ONCE = 4;
const NOTES_CHUNK = 320;

export const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

/** Written whole, then renamed: a stage cut short leaves no half of a file for the next start to go on from. */
export function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(value, null, 1) + '\n');
  fs.renameSync(`${file}.tmp`, file);
}

/** Parts of about `size` items, none much smaller than the others. */
export function evenParts(items, size) {
  const length = Math.ceil(items.length / Math.max(1, Math.round(items.length / size)));
  const parts = [];
  for(let i = 0; i < items.length; i += length) parts.push(items.slice(i, i + length));
  return parts;
}

export function createLog(dir) {
  return (message) => {
    const line = `${new Date().toISOString().slice(5, 16).replace('T', ' ')} ${message}`;
    console.log(line);
    fs.appendFileSync(path.join(dir, 'log.txt'), line + '\n');
  };
}

/** {key: text | forms} of another client, to take and to compare with; a run does without those that are not there. Shared by all runs. */
export const appTextsFile = (app, lang) => path.join(REPO_ROOT, 'tmp/lang-platform', `${app}-${lang}.json`);
const readAppTexts = (app, lang) => {
  const file = appTextsFile(app, lang);
  return fs.existsSync(file) ? readJson(file) : {};
};

/**
 * A run folder for these languages: the platform's English and every language's draft (and its neighbours', which a
 * translator checks the meaning against). `readMore` gets the rest a run can be given, after the drafts: a text corrected
 * meanwhile then differs from the run's, and nobody takes it for the one to be done again.
 */
export async function start({dir, langs: asked, keys, readMore}) {
  if(fs.existsSync(path.join(dir, 'run.json'))) throw new Error(`${dir} is a run already: go on with "run", or take another folder`);
  const languages = readLanguages();
  const langs = pickLanguages(Object.keys(languages), asked);
  const platform = path.join(dir, 'platform');
  const english = await readTexts('en');
  const gone = keys?.filter((key) => !english[key]) ?? [];
  if(gone.length) throw new Error(`not in the platform's English: ${gone.join(' ')}`);
  writeJson(path.join(platform, 'webk-en.json'), english);

  const drafts = [...new Set(langs.flatMap((lang) => [lang, ...languages[lang].refs]))];
  await mapGated(drafts, READS_AT_ONCE, async(lang) => writeJson(path.join(platform, `webk-${lang}.json`), await readDraft(lang)));
  await readMore?.(langs);
  const universe = await loadUniverse({fetchExport: false});
  const classes = classifyUniverse(universe);
  writeJson(path.join(platform, 'code.json'), Object.fromEntries(Object.keys(english).filter((key) => classes[key]).map((key) => {
    const {files, class: use} = classes[key];
    return [key, {files: files.slice(0, 6), use: use === 'screen' ? undefined : use}];
  })));
  writeJson(path.join(dir, 'run.json'), {startedAt: new Date().toISOString(), langs, keys});
  const notes = readJson(NOTES_FILE);
  const without = (keys ?? Object.keys(english)).filter((key) => notes[key] === undefined);
  return {english: Object.keys(english).length, langs: langs.length, withoutNotes: without.length};
}

export const summaryOf = (dir, {english, langs, withoutNotes}) =>
  `${english} English phrases, ${langs} languages → ${dir}${withoutNotes ? `; ${withoutNotes} phrases have no note yet: run "notes" first` : ''}`;

/** What every language of a run shares. */
export function load(dir, options) {
  const run = readJson(path.join(dir, 'run.json'));
  const platform = path.join(dir, 'platform');
  const english = readJson(path.join(platform, 'webk-en.json'));
  const log = createLog(dir);
  const appsEnglish = Object.fromEntries(APPS.map((app) => [app, readAppTexts(app, 'en')]));
  const drafts = new Map();
  const readDraft = (lang) => {
    if(!drafts.has(lang)) drafts.set(lang, readJson(path.join(platform, `webk-${lang}.json`)));
    return drafts.get(lang);
  };

  return {
    dir, platform, english, log, appsEnglish, readDraft, readAppTexts,
    keys: run.keys ?? Object.keys(english),
    langs: run.langs,
    languages: readLanguages(),
    widths: readWidths(),
    code: readJson(path.join(platform, 'code.json')),
    notes: readJson(NOTES_FILE),
    notFromApps: new Set(readJson(path.join(DATA, 'notFromApps.json'))),
    index: indexEnglish({webk: english, android: appsEnglish.android, ios: appsEnglish.ios, tdesktop: appsEnglish.tdesktop}),
    models: createModels({dir, log, ...options})
  };
}

/**
 * Notes on what the new phrases mean in their place, written once for every language by the model that reads the code.
 * A phrase that needs none is kept too, with an empty note: it is not asked about again. Delete a key's line when its
 * English changes its meaning.
 */
export async function writeNotes(shared) {
  const {dir, english, code, models, log} = shared;
  const missing = shared.keys.filter((key) => shared.notes[key] === undefined);
  const parts = evenParts(missing, NOTES_CHUNK);
  const answers = await Promise.all(parts.map((keys, i) => {
    const name = String(i + 1).padStart(2, '0');
    const file = path.join(dir, 'notes', `${name}.json`);
    if(!fs.existsSync(file)) writeJson(file, keys.map((key) => ({key, en: english[key], files: code[key]?.files})));
    fs.mkdirSync(path.join(dir, 'notes/out'), {recursive: true});
    return models.codex(`notes ${name}`, prompts.notes({file}), {
      schema: NOTES_SCHEMA, out: path.join(dir, 'notes/out', `${name}.json`), accept: (answer) => answer.checked >= keys.length * .9
    });
  }));

  const written = new Map(answers.flatMap((answer) => answer.notes).map(({key, note}) => [key, note]));
  for(const key of missing) shared.notes[key] = written.get(key) ?? '';
  // * read again: another run may have added its own meanwhile
  const notes = {...readJson(NOTES_FILE), ...Object.fromEntries(missing.map((key) => [key, shared.notes[key]]))};
  writeJson(NOTES_FILE, Object.fromEntries(Object.entries(notes).sort(([a], [b]) => a < b ? -1 : 1)));
  log(`notes: ${missing.length} phrases read, ${missing.filter((key) => shared.notes[key]).length} needed one`);
}
