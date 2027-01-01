import {createRequire} from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import {APPROVED_FILE, approvedProblems, isText, loadLanguage, readApproved, readChunks, readMeta} from './validate.mjs';
import {REPO_ROOT} from '../langShots/universe.mjs';

const require = createRequire(import.meta.url);
const {formatLine} = require('../../src/scripts/format_lang.js');

/**
 * Approved strings go in as they are, defects and all (those are fixed on the platform); no translation replaces one.
 * Every chunk's output → a `LangMarksPack` (what `LANGSHOTS_PACK` takes) and `<lang>.strings`, written as
 * langPack.strings is. A key with a validation error stays out unless `keepInvalid`: what it would break is a screen of the preview.
 */
export async function merge(dir, out, {keepInvalid = false} = {}) {
  const meta = readMeta(dir);
  const stringsFile = path.join(path.dirname(path.resolve(out)), `${meta.lang}.strings`);
  if(path.resolve(out) === stringsFile) throw new Error(`--out ${out} is where the .strings file goes: name the pack otherwise`);
  const inputs = ['out', 'tasks'].map((name) => path.join(dir, name));
  if(inputs.includes(path.dirname(path.resolve(out))) || [...[APPROVED_FILE, 'meta.json'].map((name) => path.join(dir, name)), meta.approved && path.resolve(REPO_ROOT, meta.approved)].includes(path.resolve(out))) {
    throw new Error(`--out ${out} is among the inputs of the merge`);
  }

  const approved = readApproved(dir);
  const strings = Object.fromEntries(Object.entries(approved).map(([key, {text}]) => [key, text]));
  const skipped = [];
  const waiting = [];
  const language = await loadLanguage(dir);
  for(const {id, task, output, problems} of readChunks(dir, undefined, language)) {
    if(!output) {
      waiting.push(id);
      continue;
    }

    const broken = new Set(problems.filter((p) => p.level === 'error').map((p) => p.key));
    for(const {key, gone} of task.keys) {
      if(gone || approved[key]) continue;
      const value = output.strings[key];
      // * what neither format can hold stays out even with keepInvalid: a missing key, a value that is no text
      if((broken.has(key) && !keepInvalid) || !isText(value)) {
        skipped.push(key);
        continue;
      }

      strings[key] = value;
    }
  }

  const pack = {lang_code: meta.lang, rtl: meta.rtl, plural_categories: language.categories, strings};
  fs.mkdirSync(path.dirname(path.resolve(out)), {recursive: true});
  fs.writeFileSync(out, JSON.stringify(pack) + '\n');
  const lines = Object.entries(strings).map(([key, value]) => typeof value === 'string' ?
    formatLine(key, value) :
    language.categories.filter((form) => value[form] !== undefined).map((form) => formatLine(key, value[form], form)).join(''));
  fs.writeFileSync(stringsFile, lines.join(''));
  const approvedBroken = [...new Set(approvedProblems(dir, language).filter((p) => p.level === 'error').map((p) => p.key))];
  return {keys: Object.keys(strings).length, approved: Object.keys(approved).length, approvedBroken, skipped, waiting, pack: out, stringsFile, bytes: fs.statSync(out).size};
}
