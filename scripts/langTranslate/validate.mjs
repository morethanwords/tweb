import fs from 'node:fs';
import path from 'node:path';
import {checkValue, languageOf, NOTE_CODES} from './checks.mjs';
import {measureScriptTexts} from './scriptWidth.mjs';

export const APPROVED_FILE = 'approved.json';

/** What both the pack and the `.strings` file can hold: a text, or an object of plural forms that are texts. */
export const isText = (value) => typeof value === 'string' ||
  (!!value && typeof value === 'object' && !Array.isArray(value) && Object.values(value).every((form) => typeof form === 'string'));

export function readMeta(dir) {
  const meta = JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8'));
  // * chunk ids become file names: only the numbers prepare gives
  const ids = meta.chunks.map((chunk) => chunk.id);
  if(ids.some((id) => typeof id !== 'string' || !/^\d{1,6}$/.test(id)) || new Set(ids).size !== ids.length) throw new Error(`${dir}/meta.json: chunk ids are not unique numbers`);
  return meta;
}

export const readTask = (dir, id) => JSON.parse(fs.readFileSync(path.join(dir, 'tasks', `${id}.json`), 'utf8'));

/** A translator's output: `{strings, notes}`; a bare object of strings is taken as `strings`. */
export function readOutput(dir, id) {
  const file = path.join(dir, 'out', `${id}.json`);
  if(!fs.existsSync(file)) return;
  const json = JSON.parse(fs.readFileSync(file, 'utf8'));
  return json.strings && typeof json.strings === 'object' ? {strings: json.strings, notes: json.notes ?? {}} : {strings: json, notes: {}};
}

const sameText = (value) => JSON.stringify(value);

/** `key → {en, text, width}` of the strings approved on the platform (`prepare --approved`), or nothing. */
export function readApproved(dir) {
  const file = path.join(dir, APPROVED_FILE);
  const snapshot = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  // * its keys are in no task: without all of them some would be missing from the pack with nothing said
  const {approvedKeys = 0} = readMeta(dir);
  if(Object.keys(snapshot).length !== approvedKeys) throw new Error(`${file} holds ${Object.keys(snapshot).length} keys, and meta.json says ${approvedKeys} are approved: prepare --refresh again`);
  return snapshot;
}

export function validateChunk(task, output, language, approved = {}) {
  const problems = [];
  const add = (level, key, message) => problems.push({level, key, message});
  const expected = new Map(task.keys.map((item) => [item.key, item]));
  for(const key of Object.keys(output.strings)) {
    // * approved after the chunk was handed out: the approved text stays, this one is not used
    if(approved[key]) add('warning', key, 'approved on the platform since: the approved text is kept, this translation is not used');
    else if(!expected.has(key)) add('error', key, 'not a key of this chunk');
  }

  const byEnglish = new Map();
  for(const item of task.keys) {
    // * left the English set after the chunk was handed out (prepare --refresh): neither wanted nor checked
    if(item.gone) continue;
    if(!(item.key in output.strings)) {
      add('error', item.key, 'missing');
      continue;
    }

    const value = output.strings[item.key];
    const renumber = /^renumber\b/.test(output.notes[item.key] ?? '');
    const {errors, warnings} = checkValue(item.en, value, language, item.width, {renumber, key: item.key});
    errors.forEach((message) => add('error', item.key, message));
    warnings.forEach((message) => add('warning', item.key, message));
    const en = sameText(item.en);
    if(!byEnglish.has(en)) byEnglish.set(en, []);
    byEnglish.get(en).push(item.key);
  }

  for(const keys of byEnglish.values()) {
    const variants = new Set(keys.filter((key) => key in output.strings).map((key) => sameText(output.strings[key])));
    const explained = keys.some((key) => /^context\b/.test(output.notes[key] ?? ''));
    if(variants.size > 1 && !explained) add('warning', keys.join(', '), 'the same English translated differently, with no "context" note');
  }

  for(const [key, note] of Object.entries(output.notes)) {
    if(!expected.has(key) && !approved[key]) add('warning', key, 'a note for a key not in this chunk');
    const code = String(note).split(/[:\s]/)[0];
    if(!NOTE_CODES.includes(code)) add('warning', key, `note without a known code (${NOTE_CODES.join(', ')}): ${note}`);
  }

  return problems;
}

const textsOf = (value) => typeof value === 'string' ? [value] : value && typeof value === 'object' ? Object.values(value).filter((form) => typeof form === 'string') : [];

/** The chunks asked for (all by default), each with its task and output; neither while it is not written. */
function* readFiles(dir, ids) {
  for(const id of ids ?? readMeta(dir).chunks.map((chunk) => chunk.id)) {
    const output = readOutput(dir, id);
    yield {id, output, task: output && readTask(dir, id)};
  }
}

/** The language of a chunks directory, with the widths of its budgeted translations in a script Roboto lacks measured. */
export async function loadLanguage(dir, ids) {
  const language = languageOf(readMeta(dir).lang);
  const texts = [];
  for(const {output, task} of readFiles(dir, ids)) {
    if(!output) continue;
    for(const item of task.keys) {
      if(item.width?.n) texts.push(...textsOf(output.strings[item.key]));
    }
  }

  for(const {text, width} of Object.values(readApproved(dir))) {
    if(width?.n) texts.push(...textsOf(text));
  }

  language.widths = await measureScriptTexts(texts, language.script);
  return language;
}

/** The same with their problems. */
export function* readChunks(dir, ids, language = languageOf(readMeta(dir).lang)) {
  const approved = readApproved(dir);
  for(const {id, output, task} of readFiles(dir, ids)) {
    yield {id, task, output, problems: output ? validateChunk(task, output, language, approved) : []};
  }
}

/** The approved strings' own defects: they are the platform's, fixed there by a suggestion, never by a translator. */
export function approvedProblems(dir, language) {
  const problems = [];
  for(const [key, {en, text, width}] of Object.entries(readApproved(dir))) {
    const {errors, warnings} = checkValue(en, text, language, width, {key});
    errors.forEach((message) => problems.push({level: 'error', key, message}));
    warnings.forEach((message) => problems.push({level: 'warning', key, message}));
  }

  return problems;
}

const printProblems = (problems) => {
  for(const p of [...problems].sort((a, b) => (a.level === 'error' ? 0 : 1) - (b.level === 'error' ? 0 : 1))) {
    console.log(`  ${p.level === 'error' ? 'ERROR' : 'warn '} ${p.key}: ${p.message}`);
  }
};

const quoted = (value) => typeof value === 'string' ? `"${value}"` : JSON.stringify(value);

/**
 * Keys of the same English in different chunks (approved strings among them) translated differently, where no key of
 * the group has a `context` note. `outputs`: `[{id, task, output}]`; `approved`: `readApproved()`. Within one chunk the
 * chunk's own check says it.
 */
export function crossChunkGroups(outputs, approved = {}) {
  const byEnglish = new Map();
  const entry = (en) => {
    const text = sameText(en);
    if(!byEnglish.has(text)) byEnglish.set(text, []);
    return byEnglish.get(text);
  };

  for(const {id, task, output} of outputs) {
    for(const item of task.keys) {
      if(item.gone || approved[item.key] || !(item.key in output.strings)) continue;
      entry(item.en).push({key: item.key, chunk: id, value: output.strings[item.key], context: /^context\b/.test(output.notes[item.key] ?? '')});
    }
  }

  for(const [key, {en, text}] of Object.entries(approved)) entry(en).push({key, chunk: 'approved', value: text, context: false});
  return [...byEnglish.values()].filter((members) => new Set(members.map((m) => m.chunk)).size > 1 &&
    new Set(members.map((m) => sameText(m.value))).size > 1 && !members.some((m) => m.context));
}

/** Prints the problems of the chunks asked for; true when none has an error. */
export async function validate(dir, id) {
  let errors = 0, warnings = 0;
  const waiting = [];
  const ids = id && [id];
  const language = await loadLanguage(dir, ids);
  for(const {id: chunkId, output, problems} of readChunks(dir, ids, language)) {
    if(!output) {
      if(id) {
        console.log(`chunk ${chunkId}: no out/${chunkId}.json`);
        return false;
      }

      waiting.push(chunkId);
      continue;
    }

    const e = problems.filter((p) => p.level === 'error').length;
    errors += e;
    warnings += problems.length - e;
    console.log(`chunk ${chunkId}: ${e} errors, ${problems.length - e} warnings`);
    printProblems(problems);
  }

  if(waiting.length) console.log(`no output yet: ${waiting.join(' ')}`);
  // * one chunk is checked against every other chunk's output too, read only: a term is one across the language
  const all = [];
  for(const chunkId of readMeta(dir).chunks.map((chunk) => chunk.id)) {
    try {
      const output = readOutput(dir, chunkId);
      if(output) all.push({id: chunkId, task: readTask(dir, chunkId), output});
    } catch(err) {
      // * another translator may be writing it right now
      if(!id) throw err;
      console.log(`chunk ${chunkId}: unreadable, left out of the comparison (${err.message})`);
    }
  }

  const groups = crossChunkGroups(all, readApproved(dir)).filter((members) => !id || members.some((m) => m.chunk === id));
  if(groups.length) {
    warnings += groups.length;
    console.log(`across chunks: ${groups.length} groups of the same English translated differently, with no "context" note`);
    for(const members of groups) {
      const variants = new Map();
      for(const m of members) {
        const text = quoted(m.value);
        if(!variants.has(text)) variants.set(text, []);
        variants.get(text).push(`${m.key} (${m.chunk})`);
      }

      console.log(`  warn  ${[...variants].map(([text, keys]) => `${text} — ${keys.join(', ')}`).join(' | ')}`);
    }
  }

  if(!id) {
    const approved = approvedProblems(dir, language);
    if(approved.length) {
      console.log(`approved strings (the platform's, not counted; fix by a suggestion there): ${approved.filter((p) => p.level === 'error').length} errors, ${approved.filter((p) => p.level !== 'error').length} warnings`);
      printProblems(approved);
    }
  }

  console.log(`${errors} errors, ${warnings} warnings`);
  return errors === 0;
}
