import {createRequire} from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
const {readLangStrings} = require('../../src/scripts/lib/readLangStrings.js');

export const REPO_ROOT = path.resolve(import.meta.dirname, '../..');
export const RUNS_DIR = path.join(REPO_ROOT, 'tmp/lang-shots');
export const EXPORT_URL = 'https://translations.telegram.org/en/webk/export?mode=prod';
export const EXPORT_CACHE = path.join(RUNS_DIR, 'cache/en-webk.strings');

export const PLURAL_FORMS = ['zero', 'one', 'two', 'few', 'many', 'other'];

/** The export writes a plural key as `Key_one`, `Key_other`, …; same split as `apply_new_lang.js`. */
export function collapsePluralKey(key) {
  const parts = key.split('_');
  return parts.length > 1 && PLURAL_FORMS.includes(parts.at(-1)) ? parts.slice(0, -1).join('_') : key;
}

export function parseExport(text) {
  const keys = new Set();
  for(const line of text.split('\n')) {
    const match = line.match(/"(.+?)" = "(.+?)";/);
    if(match) {
      keys.add(collapsePluralKey(match[1]));
    }
  }

  return keys;
}

async function readExport(fetchExport) {
  if(fetchExport) {
    try {
      const response = await fetch(EXPORT_URL);
      if(!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }

      const text = await response.text();
      fs.mkdirSync(path.dirname(EXPORT_CACHE), {recursive: true});
      fs.writeFileSync(EXPORT_CACHE, text);
      return {keys: parseExport(text), source: 'fetched'};
    } catch(err) {
      console.warn(`English export not fetched (${err.message}), using the cache if there is one`);
    }
  }

  if(fs.existsSync(EXPORT_CACHE)) {
    return {keys: parseExport(fs.readFileSync(EXPORT_CACHE, 'utf8')), source: 'cache'};
  }

  return {keys: new Set(), source: 'none'};
}

/** Every key the client can draw: `lang.ts` + `langSign.ts` and the server's English export, plural forms folded. */
export async function loadUniverse({fetchExport = true} = {}) {
  const local = new Set();
  for(const {key} of readLangStrings()) {
    local.add(key);
  }

  const exported = await readExport(fetchExport);
  const keys = [...new Set([...local, ...exported.keys])].sort();
  return {keys, local, exported: exported.keys, exportSource: exported.source};
}

/** `Appearance.Color.Hex` → `Appearance`, `AttachAlbum` → `Attach`: the unseen list is grouped by it. */
export function keyPrefix(key) {
  const dotted = key.split('.')[0];
  return dotted !== key ? dotted : key.match(/^[A-Z]?[a-z0-9]*/)[0] || key;
}
