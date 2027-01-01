// The way of one language, stage by stage. Every stage leaves its file in <run>/lang/<code>/ and is skipped where that
// is there, so a run that was stopped goes on from where it stood. Nothing is sent anywhere.
import fs from 'node:fs';
import path from 'node:path';
import {REPO_ROOT} from '../langShots/universe.mjs';
import {errorsOf, languageOf} from './checks.mjs';
import {Halted, mapGated} from './models.mjs';
import {measurePhone} from './phone.mjs';
import * as prompts from './prompts.mjs';
import {evenParts, readJson, writeJson} from './run.mjs';
import {closeTo, keysOfSame} from './similar.mjs';
import {DATA} from './source.mjs';
import {convertSlots, identityOf, isPlural, mainText, tidy, wordsOf} from './texts.mjs';

const TRANSLATED_AT_ONCE = 240;
const REVIEWED_AT_ONCE = 400;
const JUDGED_AT_ONCE = 110;
const AGREED_AT_ONCE = 130;
const PARTS_AT_ONCE = 8;
const ASKED_AGAIN = 3;
const NOT_ASKED_ALIKE = /SearchKeywords/;
const LONGEST_EXAMPLE = 600;
const REVIEW_SCHEMA = path.join(DATA, 'reviewSchema.json');
const partName = (i) => String(i + 1).padStart(2, '0');
const relative = (file) => path.relative(REPO_ROOT, file);
const typeOf = (value) => isPlural(value) ? 'plural' : 'text';

export function createJob(shared, lang) {
  const info = shared.languages[lang];
  const dir = path.join(shared.dir, 'lang', lang);
  const language = languageOf(lang);
  const {english, widths} = shared;
  const check = (texts) => errorsOf(texts, english, language, widths);
  const draft = shared.readDraft(lang);
  const staleFile = path.join(shared.platform, `stale-${lang}.json`);
  const stale = (fs.existsSync(staleFile) ? readJson(staleFile) : []).filter((key) => draft[key] && english[key] && shared.keys.includes(key));
  return {
    shared, lang, info, dir, check, stale,
    log: (message) => shared.log(`${lang} ${message}`),
    // * a text whose English changed is there, but not right: `stale` ones are done again
    have: Object.fromEntries(Object.entries(draft).filter(([key]) => english[key])),
    file: (...names) => path.join(dir, ...names),
    claude: (name, system, task) => shared.models.claude(`${lang} ${name}`, system, task)
  };
}

/** What a model is told of a phrase. */
function rowOf(job, key, extra) {
  const {english, notes, widths, code} = job.shared;
  const row = {k: key, en: english[key]};
  const width = widths[key];
  if(notes[key]) row.ctx = notes[key];
  if(width?.slot) row.place = width.slot;
  if(width?.n) row[width.hard ? 'max' : 'room'] = width.n;
  if(code[key]?.use) row.use = code[key].use;
  const examples = job.prepared?.examples[key] ?? [];
  const same = examples.filter((example) => !example.en).slice(0, 3);
  const close = examples.filter((example) => example.en).slice(0, 2);
  if(same.length) row.apps = same.map((example) => example.text);
  else if(close.length) row.near = close.map((example) => [example.en, example.text]);
  return {...row, ...extra};
}

/** The same English in the other apps, said the same way by enough of them: {text, …} per wording, most agreed first. */
function saidByApps(job, key, appTexts) {
  const {english, appsEnglish, index} = job.shared;
  const ours = english[key];
  const wordings = new Map();
  for(const app in appTexts) {
    for(const theirKey of keysOfSame(index, app, ours)) {
      const theirs = appTexts[app][theirKey];
      const theirEnglish = appsEnglish[app][theirKey];
      if(!theirs || typeOf(theirs) !== typeOf(ours) || typeOf(theirEnglish) !== typeOf(ours)) continue;
      let text;
      if(!isPlural(ours)) {
        text = convertSlots(theirEnglish, theirs, ours);
      } else if(job.info.forms.every((form) => theirs[form])) {
        const forms = job.info.forms.map((form) => [
          form,
          convertSlots(theirEnglish.other, theirs[form], ours.other) || (form === 'one' && ours.one ? convertSlots(theirEnglish.one ?? '', theirs[form], ours.one) : undefined)
        ]);
        if(forms.every(([, form]) => form)) text = Object.fromEntries(forms);
      }

      if(text === undefined) continue;
      text = tidy(text);
      const id = identityOf(text);
      if(!wordings.has(id)) wordings.set(id, {text, apps: new Set()});
      wordings.get(id).apps.add(app);
    }
  }

  return [...wordings.values()].sort((a, b) => b.apps.size - a.apps.size);
}

/** What the other apps say word for word is taken as it is where they agree; the rest goes to the translator with it as a hint. */
function prepare(job) {
  const file = job.file('prepared.json');
  if(fs.existsSync(file)) return readJson(file);
  const {shared, info, lang, have} = job;
  const {english} = shared;
  const appTexts = Object.fromEntries(info.apps.map((app) => [app, shared.readAppTexts(app, lang)]));
  const stale = new Set(job.stale);
  const fromApps = {}, examples = {};
  for(const key of shared.keys) {
    if(key in have) continue;
    const wordings = saidByApps(job, key, appTexts);
    if(wordings.length && !shared.notFromApps.has(key)) {
      const [best, ...others] = wordings;
      const agreed = best.apps.size >= 2;
      const alone = !others.length && (agreed || wordsOf(mainText(english[key])) >= 4);
      if(alone || (agreed && others.every((wording) => wording.apps.size < best.apps.size))) {
        fromApps[key] = best.text;
        continue;
      }
    }

    const hints = new Map();
    for(const place of closeTo(shared.index, key, english[key])) {
      const text = place.pack === 'webk' ? !stale.has(place.key) && have[place.key] : appTexts[place.pack]?.[place.key];
      if(!text) continue;
      const said = isPlural(text) ? text[place.form] || text.other : text;
      if(!said || said.length >= LONGEST_EXAMPLE) continue;
      const known = hints.get(said);
      if(!known) hints.set(said, {text: said, en: place.same ? undefined : place.text});
      else if(!place.same) known.en ??= place.text;
    }

    if(hints.size) examples[key] = [...hints.values()].slice(0, 5);
  }

  const broken = job.check(fromApps);
  for(const key in broken) {
    (examples[key] ??= []).unshift({text: mainText(fromApps[key])});
    delete fromApps[key];
  }

  const prepared = {fromApps, examples};
  writeJson(file, prepared);
  const left = shared.keys.filter((key) => !(key in have) && !fromApps[key]).length;
  job.log(`has ${Object.keys(have).length} texts, ${stale.size} of a changed English; ${Object.keys(fromApps).length} taken from the apps, ${left} to translate`);
  return prepared;
}

/** The language's style and terms: kept in data/styles, or written now from what the apps say. */
async function readStyle(job) {
  const {shared, info, lang} = job;
  const kept = path.join(DATA, 'styles', `${lang}.json`);
  const own = job.file('style.json');
  const rulesFile = path.join(shared.platform, `rules-${lang}.md`);
  const rules = fs.existsSync(rulesFile) ? fs.readFileSync(rulesFile, 'utf8') : '';
  let style;
  if(fs.existsSync(own)) style = readJson(own);
  else if(fs.existsSync(kept)) style = readJson(kept);
  else {
    const appTexts = info.apps.map((app) => ({texts: shared.readAppTexts(app, lang), english: shared.appsEnglish[app]}));
    const {system, task} = prompts.style({
      info, lang, rules,
      terms: readJson(path.join(DATA, 'terms.json')).map((term) => {
        const said = saidForTerm(term, appTexts);
        return said.length ? [term, said] : term;
      }),
      sentences: appTexts.flatMap(({texts, english}) => sample(Object.keys(texts).sort().filter((key) => {
        return !isPlural(texts[key]) && english[key] && !isPlural(english[key]) && texts[key].length > 40 && texts[key].length < 170;
      }), 45).map((key) => [english[key], texts[key]])),
      texts: sample(Object.keys(job.have), 160).map((key) => [mainText(shared.english[key]), mainText(job.have[key])])
    });
    style = await job.claude('style', system, task);
    if(!style.style?.length || Object.keys(style.terms ?? {}).length < 100) throw new Halted(`${lang}: the style came out short`);
    job.log(`style: ${style.style.length} rules, ${Object.keys(style.terms).length} terms; look at ${relative(own)} and keep it as ${relative(kept)}`);
  }

  style = {style: style.style, terms: style.terms};
  writeJson(own, style);
  if(rules) style.rules = rules;
  fs.writeFileSync(job.file('style.md'), prompts.styleGuide({info, lang, style}));
  return style;
}

const sample = (items, count) => {
  const step = Math.max(1, Math.floor(items.length / count));
  return items.filter((_, i) => i % step === 0);
};

function saidForTerm(term, appTexts) {
  const word = term.replace(/ ?\(.*?\)/g, '').split(' / ')[0].toLowerCase();
  const counts = new Map();
  for(const {texts, english} of appTexts) {
    for(const key in english) {
      if(isPlural(english[key]) || !texts[key] || isPlural(texts[key])) continue;
      const text = english[key].toLowerCase().replace(/[.…]+$/, '');
      if(text === word || text === word + 's') counts.set(texts[key], (counts.get(texts[key]) ?? 0) + 1);
    }
  }

  return [...counts].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([text]) => text);
}

/** Asks for the rows until each has an answer: a model skips a few of a long list. `rowsOf` gives the task for the keys left. */
async function askForAll(job, name, system, rows) {
  const answers = {};
  let left = rows;
  for(let i = 0; left.length && i < ASKED_AGAIN; ++i) {
    const answer = await job.claude(name, system, prompts.taskOf(left));
    for(const {k} of left) if(answer[k]) answers[k] = answer[k];
    left = left.filter(({k}) => !answers[k]);
  }

  return answers;
}

const tidyAll = (texts) => Object.fromEntries(Object.entries(texts).map(([key, text]) => [key, tidy(text)]));

/** {texts, left}: `left` are the phrases with no good text after every try, each with what was wrong with the last one. */
async function translate(job) {
  const {shared, info, have, stale} = job;
  const keys = [...shared.keys.filter((key) => !(key in have) && !job.prepared.fromApps[key]), ...stale];
  const system = prompts.translate(job);
  const parts = evenParts(keys, TRANSLATED_AT_ONCE);
  const results = await mapGated(parts, PARTS_AT_ONCE, async(part, i) => {
    const file = job.file('translated', `${partName(i)}.json`);
    if(fs.existsSync(file)) return readJson(file);
    const rows = part.map((key) => {
      const ref = Object.fromEntries(info.refs.map((lang) => [lang, shared.readDraft(lang)[key]]).filter(([, text]) => text).map(([lang, text]) => [lang, mainText(text)]));
      return rowOf(job, key, {...(Object.keys(ref).length && {ref}), ...(have[key] && {before: have[key]})});
    });
    const name = `part ${partName(i)}`;
    const texts = tidyAll(await askForAll(job, name, system, rows));
    let broken = job.check(texts);
    for(let n = 0; Object.keys(broken).length && n < ASKED_AGAIN; ++n) {
      const answer = await job.claude(`${name} repair`, system, prompts.repairTask(Object.entries(broken).map(([key, errors]) => rowOf(job, key, {yours: texts[key], errors}))));
      for(const key in broken) if(answer[key]) texts[key] = tidy(answer[key]);
      broken = job.check(Object.fromEntries(Object.keys(broken).map((key) => [key, texts[key]])));
    }

    for(const key in broken) delete texts[key];
    const result = {texts, left: Object.fromEntries(part.filter((key) => !texts[key]).map((key) => [key, broken[key] ?? ['no answer']]))};
    writeJson(file, result);
    return result;
  });

  const texts = Object.assign({}, ...results.map((result) => result.texts));
  const left = Object.assign({}, ...results.map((result) => result.left));
  const corrected = stale.filter((key) => texts[key] && identityOf(texts[key]) !== identityOf(have[key]));
  for(const key of stale) if(!corrected.includes(key)) delete texts[key];
  if(keys.length) job.log(`translated ${Object.keys(texts).length} in ${parts.length} parts, ${corrected.length} of them for a changed English; left ${Object.keys(left).length} ${Object.keys(left).slice(0, 5).join(' ')}`);
  return {texts, left};
}

async function review(job, texts) {
  const {shared, lang, have} = job;
  const keys = Object.keys(shared.english).filter((key) => texts[key]);
  const results = await mapGated(evenParts(keys, REVIEWED_AT_ONCE), PARTS_AT_ONCE, async(part, i) => {
    const name = partName(i);
    const file = job.file('review', `${name}.json`);
    if(!fs.existsSync(file)) {
      writeJson(file, part.map((key) => {
        const {near: _, ...row} = rowOf(job, key, {
          [lang]: texts[key],
          from: job.prepared.fromApps[key] ? 'apps' : 'translator',
          files: shared.code[key]?.files.length ? shared.code[key].files.slice(0, 2) : undefined,
          before: have[key]
        });
        return row;
      }));
    }

    fs.mkdirSync(job.file('review/out'), {recursive: true});
    const own = new Set(part);
    return shared.models.codex(`${lang} review ${name}`, prompts.review({...job, tasksFile: relative(file), styleFile: relative(job.file('style.md'))}), {
      schema: REVIEW_SCHEMA,
      out: job.file('review/out', `${name}.json`),
      accept: (answer) => answer.checked >= part.length * .9 && answer.findings.filter(({key}) => !own.has(key)).length <= 2
    });
  });

  const findings = results.flatMap((result) => result.findings).filter(({key}) => texts[key]);
  if(keys.length) job.log(`reviewed ${keys.length}: ${findings.length} findings, ${findings.filter(({severity}) => severity === 'error').length} of them errors`);
  return findings;
}

/** The text a finding proposes, in the shape of the present one. */
function proposalOf({forms}, now) {
  const said = Object.fromEntries(forms.map(({form, text}) => [form, text]));
  if(!isPlural(now)) return said.other ?? forms[0]?.text;
  return Object.fromEntries(Object.entries(now).map(([form, text]) => [form, said[form] || said.other || text]));
}

/** A finding is a proposal: the translator's side takes it, turns it down or finds a third wording. */
async function judge(job, texts, findings) {
  const file = job.file('judged.json');
  if(!fs.existsSync(file)) {
    const proposals = new Map();
    for(const finding of findings) {
      const proposal = proposalOf(finding, texts[finding.key]);
      if(proposal) proposals.set(finding.key, {...finding, proposal: tidy(proposal)});
    }

    const system = prompts.judge(job);
    const rows = [...proposals].map(([key, {proposal, why, severity, confidence}]) => rowOf(job, key, {now: texts[key], proposal, why, said: `${severity}/${confidence}`}));
    const answers = Object.assign({}, ...await Promise.all(evenParts(rows, JUDGED_AT_ONCE).map((part) => askForAll(job, 'judge', system, part))));
    const taken = {};
    const counts = {taken: 0, own: 0, rejected: 0, dropped: 0};
    for(const [key, {proposal, severity, confidence}] of proposals) {
      const answer = answers[key] ?? (severity === 'error' && confidence === 'high' ? 'take' : 'reject');
      if(answer === 'reject') {
        ++counts.rejected;
        continue;
      }

      ++counts[answer === 'take' ? 'taken' : 'own'];
      taken[key] = answer === 'take' ? proposal : tidy(answer);
    }

    const broken = job.check(taken);
    if(Object.keys(broken).length) {
      const answer = await job.claude('judge repair', system, prompts.judgeRepairTask(Object.entries(broken).map(([key, errors]) => rowOf(job, key, {text: taken[key], errors}))));
      for(const key in broken) {
        const text = answer[key] && !['take', 'reject'].includes(answer[key]) ? tidy(answer[key]) : undefined;
        if(text && !Object.keys(job.check({[key]: text})).length) {
          taken[key] = text;
        } else {
          delete taken[key];
          ++counts.dropped;
        }
      }
    }

    writeJson(file, {texts: taken, counts});
    if(proposals.size) job.log(`judged: ${JSON.stringify(counts)}`);
  }

  Object.assign(texts, readJson(file).texts);
}

/** One English said two ways is said one way, unless the places ask for it; what people approved stays. */
async function agree(job, texts) {
  const file = job.file('agreed.json');
  if(!fs.existsSync(file)) {
    const {english, widths, notes} = job.shared;
    const groups = new Map();
    for(const key in english) {
      const text = texts[key] ?? job.have[key];
      if(!text || NOT_ASKED_ALIKE.test(key)) continue;
      const id = identityOf(english[key]).replace(/\.+$/, '');
      if(!groups.has(id)) groups.set(id, {en: english[key], said: new Map()});
      const {said} = groups.get(id);
      if(!said.has(identityOf(text))) said.set(identityOf(text), {text, keys: []});
      said.get(identityOf(text)).keys.push(key);
    }

    const rows = [...groups.values()]
    .filter(({said}) => said.size > 1 && [...said.values()].some(({keys}) => keys.some((key) => texts[key])))
    .map(({en, said}) => ({
      en,
      said: [...said.values()].map(({text, keys}) => ({
        text,
        keys: keys.slice(0, 5).map((key) => ({k: key, place: widths[key]?.slot, ctx: notes[key] || undefined, fixed: texts[key] ? undefined : true}))
      }))
    }));
    const system = prompts.agree(job);
    const changed = {};
    for(const part of evenParts(rows, AGREED_AT_ONCE)) {
      const answer = await job.claude('agree', system, prompts.taskOf(part));
      for(const key in answer) {
        if(texts[key] && answer[key] && typeof(answer[key]) === typeof(texts[key])) changed[key] = tidy(answer[key]);
      }
    }

    for(const key in job.check(changed)) delete changed[key];
    for(const key in changed) if(identityOf(changed[key]) === identityOf(texts[key])) delete changed[key];
    writeJson(file, changed);
    if(rows.length) job.log(`one English said two ways: ${rows.length}, made one: ${Object.keys(changed).length}`);
  }

  Object.assign(texts, readJson(file));
}

/** Everything the language will have, in the shape a screen run takes as its pack. */
function writePack(job, texts) {
  const {info, lang, have} = job;
  writeJson(job.file('pack.json'), {lang_code: lang, rtl: !!info.rtl, plural_categories: info.forms, strings: {...have, ...texts}});
}

/** Screens of a phone with the new texts: those cut there, where the English is not, are said shorter. */
async function fitPhone(job, texts, englishScreens) {
  const file = job.file('phone.json');
  if(!fs.existsSync(file)) {
    writePack(job, texts);
    const {screens, missed, cut} = await measurePhone({lang: job.lang, pack: job.file('pack.json'), keys: Object.keys(texts), englishScreens, logFile: job.file('phone.log')});
    const shorter = {};
    const rows = Object.entries(cut).map(([key, fits]) => rowOf(job, key, {now: texts[key], fits}));
    if(rows.length) {
      const answer = await job.claude('shorten', prompts.shorten(job), prompts.taskOf(rows));
      for(const key in cut) {
        const text = answer[key];
        if(text && typeof(text) === typeof(texts[key]) && mainText(text).length < mainText(texts[key]).length) shorter[key] = tidy(text);
      }

      for(const key in job.check(shorter)) delete shorter[key];
    }

    writeJson(file, {texts: shorter, screens, cut});
    job.log(`phone: ${screens} screens${missed ? `, ${missed} more failed (${relative(job.file('phone.log'))})` : ''}, ${rows.length} texts cut, ${Object.keys(shorter).length} made shorter`);
  }

  Object.assign(texts, readJson(file).texts);
}

/** From what the platform has to `result.json`: {added, corrected}, the new texts, and `left`, the phrases that got none. */
export async function translateLanguage(shared, lang, {englishScreens} = {}) {
  const job = createJob(shared, lang);
  const file = job.file('result.json');
  if(fs.existsSync(file)) return readJson(file);
  shared.models.checkStop();
  fs.mkdirSync(job.dir, {recursive: true});
  job.prepared = prepare(job);
  if(!shared.keys.some((key) => !(key in job.have) || job.stale.includes(key))) {
    const nothing = {added: {}, corrected: {}, left: {}};
    writeJson(file, nothing);
    return nothing;
  }

  job.style = await readStyle(job);
  const {texts: translated, left} = await translate(job);
  const texts = {...job.prepared.fromApps, ...translated};
  await judge(job, texts, await review(job, texts));
  await agree(job, texts);
  if(englishScreens) await fitPhone(job, texts, englishScreens);
  writePack(job, texts);
  const keys = Object.keys(texts);
  const result = {
    added: Object.fromEntries(keys.filter((key) => !(key in job.have)).map((key) => [key, texts[key]])),
    corrected: Object.fromEntries(keys.filter((key) => key in job.have).map((key) => [key, texts[key]])),
    left
  };
  writeJson(file, result);
  job.log(`done: ${keys.length} texts to send`);
  return result;
}
