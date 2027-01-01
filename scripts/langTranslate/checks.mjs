// What a translated value must keep of its English, the way the client and the translations platform read it.
import fs from 'node:fs';
import path from 'node:path';
import {measureEn} from '../langShots/widthsMeasure.mjs';
import {getInvalidLangKeys} from '../../src/scripts/lib/validateLangStrings.ts';
import matchUrlProtocol from '../../src/lib/richTextProcessor/matchUrlProtocol.ts';
import {pluralCategories, oneIsOnlyOne, scriptOf} from './source.mjs';
import {hasScriptRuns, slackOf} from './scriptWidth.mjs';

// * `%%` is a percent sign, not a slot
const PLACEHOLDER = /%(\d+\$)?(?:[sd@]|\.\d+f)|\bun\d+\b|\{[A-Za-z_]\w*\}/g;
const LINK = /\[([^\]]*)\]\(([^)]*)\)/g;
const SLOTS_AND_LINKS = new RegExp(LINK.source + '|' + PLACEHOLDER.source, 'g');
const ADDRESS = /^https?:\/\/\S+$/;
// * the scripts the bundled Roboto subsets (widthsFont.mjs) hold
const ROBOTO_SCRIPTS = new Set(['Latn', 'Cyrl']);
const ARROW = /(?:^|\s)[<>](?=\s|$)/g;
// * the formatter's order (superFormatter): what comes first in the text is taken first, and its inside formatted again;
// * bold and italic enclose text of their own, on one line
const FORMATTED = /(\*\*|__)(.+?)\1|\[(.+?)\]\(.*?\)/g;

/** The bold or italic spans and the links the formatter makes of a text: markers cut across by a link make none. */
function formatted(text, counts = {emphasis: 0, links: 0}) {
  for(const [, , emphasized, label] of text.matchAll(FORMATTED)) {
    if(emphasized !== undefined) {
      ++counts.emphasis;
      formatted(emphasized, counts);
    } else {
      ++counts.links;
      formatted(label, counts);
    }
  }

  return counts;
}
const URLISH = /\bhttps?:\/\/\S+|\b[\w-]+(?:\.[\w-]+)+\/\S*|[@#/]\w+/g;

export const NOTE_CODES = ['order', 'renumber', 'placeholder', 'fragment', 'context', 'width', 'term', 'en-bug', 'native'];

// * scripts whose spelling needs ZWJ / ZWNJ (Sinhala conjuncts, Persian and Kurdish half-spaces, Indic half forms)
const JOINER_SCRIPTS = new Set(['Sinh', 'Arab', 'Guru', 'Deva', 'Beng', 'Gujr', 'Orya', 'Taml', 'Telu', 'Knda', 'Mlym', 'Mymr', 'Khmr']);

export function readProfile(lang) {
  const all = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'profiles.json'), 'utf8'));
  const base = all['*'];
  const own = all[lang] ?? {};
  const baseInvisible = JOINER_SCRIPTS.has(scriptOf(lang)) ? base.invisible.replace(/[\u200c\u200d]/g, '') : base.invisible;
  return {
    latin: [...base.latin, ...(own.latin ?? [])].sort((a, b) => b.length - a.length),
    invisible: own.invisible ?? baseInvisible,
    forbidden: own.forbidden ?? [],
    countInWord: own.countInWord
  };
}

export function languageOf(lang) {
  return {lang, categories: pluralCategories(lang), oneOnly: oneIsOnlyOne(lang), script: scriptOf(lang), profile: readProfile(lang)};
}

export const placeholdersOf = (text) => (text.match(PLACEHOLDER) ?? []).sort();

/**
 * The slots that take their argument by place: bare `%s`/`%d`/`%@`, and a link with no address of its own (its
 * anchor is the next argument, taken before the slots of its label, as `I18n.superFormatter` hands them out).
 */
export function positionalOrder(text) {
  const out = [];
  const walk = (s) => {
    for(const match of s.matchAll(SLOTS_AND_LINKS)) {
      if(match[1] !== undefined) {
        // * as the formatter: a link of no address it can open (`(profile)`, `()`) takes the next argument
        if(!matchUrlProtocol(match[2])) out.push(`[link](${match[2]})`);
        walk(match[1]);
      } else if(!match[3] && match[0].startsWith('%')) {
        out.push(match[0]);
      }
    }
  };

  walk(text);
  return out;
}

const count = (text, needle) => text.split(needle).length - 1;
const multisetDiff = (a, b) => {
  const left = [...a];
  const extra = [];
  for(const item of b) {
    const at = left.indexOf(item);
    if(at === -1) extra.push(item);
    else left.splice(at, 1);
  }

  return {missing: left, extra};
};

/**
 * `%s … %d` → `%1$s … %2$d`: allowed (with a `renumber` note) only where the English has no numbered slot and no
 * address-less link, which a renumbered slot would take the argument of.
 */
export function renumbered(en) {
  if(/%\d+\$|\bun\d/.test(en) || positionalOrder(en).some((slot) => slot.startsWith('[link]'))) return;
  let index = 0;
  return en.replace(PLACEHOLDER, (slot) => slot.startsWith('%') ? `%${++index}$${slot.slice(1)}` : slot);
}

const edges = (text) => [text.match(/^\s*/)[0], text.match(/\s*$/)[0]];

function latinLeftovers(en, tr, latin) {
  let text = tr.replace(LINK, (_, label) => label).replace(URLISH, ' ').replace(PLACEHOLDER, ' ');
  for(const brand of latin) text = text.split(brand).join(' ');
  return [...new Set((text.match(/[A-Za-z]{2,}/g) ?? []).filter((word) => !(word === word.toUpperCase() && en.includes(word))))];
}

/** Errors and warnings for one translated text against the English text it stands for. */
export function checkText(en, tr, {script, profile, width, plural, wordless, renumber, names = [], widths, key} = {}) {
  const errors = [];
  const warnings = [];
  if(typeof tr !== 'string' || !tr.trim()) {
    errors.push('empty');
    return {errors, warnings};
  }

  const numberedEn = renumber && renumbered(en);
  if(renumber && !numberedEn) errors.push('renumbered, but the English has numbered slots or address-less links');
  const slots = multisetDiff([...placeholdersOf(numberedEn || en), ...names], placeholdersOf(tr));
  // * a form that says the number by the word itself (one story, two stories) may leave the count out, unless a bare slot
  // would take its argument: the bare ones start after the highest number there is. The count is the first argument
  const countSaid = wordless && !slots.extra.length && slots.missing.length === 1 &&
    (slots.missing[0] === '%d' ? positionalOrder(en).length === 1 : slots.missing[0] === '%1$d' && !positionalOrder(en).length);
  if(!countSaid && (slots.missing.length || slots.extra.length)) {
    errors.push(`placeholders differ:${slots.missing.length ? ' missing ' + slots.missing.join(' ') : ''}${slots.extra.length ? ' extra ' + slots.extra.join(' ') : ''}`);
  } else if(!countSaid && !numberedEn && positionalOrder(en).join() !== positionalOrder(tr).join()) {
    errors.push(`unnumbered placeholders and links out of the English order: ${positionalOrder(tr).join(' ')} (English ${positionalOrder(en).join(' ')})`);
  }

  for(const marker of ['**', '__', '\n\n', '\n']) {
    if(count(en, marker) !== count(tr, marker)) errors.push(`${JSON.stringify(marker)}: ${count(tr, marker)} (English ${count(en, marker)})`);
  }

  const [enFormatted, trFormatted] = [formatted(en), formatted(tr)];
  if(trFormatted.emphasis !== enFormatted.emphasis) errors.push('** or __ that the client would not make bold or italic (on one line, around text, not across a link)');
  if(trFormatted.links !== enFormatted.links) errors.push('a link that bold or italic markers cut across: the client would not make it a link');

  const enLinks = [...en.matchAll(LINK)].map((m) => m[2]);
  const trLinks = [...tr.matchAll(LINK)].map((m) => m[2]);
  const links = multisetDiff(enLinks, trLinks);
  if(links.missing.length || links.extra.length) errors.push(`links differ: [..](${trLinks.join(') (')}) (English (${enLinks.join(') (')}))`);
  // * the client makes a link of a label of one line only, and shows any other as it is
  if([...tr.matchAll(LINK)].some(([, label]) => !label.trim() || label.includes('\n'))) errors.push('a link with no text, or with text over two lines');
  // * a value that is an address is opened as one
  if(ADDRESS.test(en) && !ADDRESS.test(tr)) errors.push('the English is an address: the translation has to be one too');
  else if(ADDRESS.test(en) && tr !== en) warnings.push('an address other than the English: check that it opens the same page');
  // * the client draws > and < as the next and previous arrows, which it mirrors in RTL by itself
  // * a link's label is formatted on its own, so an arrow at its end is one too
  const arrows = (text) => (text.replace(LINK, (_, label) => ` ${label} `).match(ARROW) ?? []).map((arrow) => arrow.trim()).join('');
  if(arrows(en) !== arrows(tr)) errors.push('a standalone > or < (an arrow) lost, added or turned');
  const [enStart, enEnd] = edges(en);
  const [trStart, trEnd] = edges(tr);
  if(enStart !== trStart || enEnd !== trEnd) errors.push('leading or trailing whitespace differs from the English');
  if(/ {2}/.test(tr) && !/ {2}/.test(en)) errors.push('double space');
  const percents = (text) => text.replace(PLACEHOLDER, '');
  if(count(percents(tr), '%') < count(percents(en), '%')) warnings.push('a percent sign of the English is gone');
  if(tr.includes('...')) errors.push('"..." where "…" belongs');
  const rendersWrong = (text) => getInvalidLangKeys({k: plural ? {other: text} : text}).length > 0;
  // * the name beside the count of a language with one form: the client passes the count after it once more
  if(rendersWrong(names.reduce((text, name) => text.replace(name, ''), tr)) && !rendersWrong(en)) {
    errors.push('the client would render it wrong: a counted text must show its count as argument 1, a link may not take a placeholder address');
  }

  if(profile) {
    const invisible = [...new Set([...tr].filter((c) => profile.invisible.includes(c) && !en.includes(c)))];
    if(invisible.length) warnings.push(`invisible or no-break characters: ${invisible.map((c) => 'U+' + c.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')).join(' ')}`);
    for(const rule of profile.forbidden) {
      // * a rule may hold for some keys only, or not for some (a list the code splits at a Latin comma)
      if(key !== undefined && ((rule.keys && !new RegExp(rule.keys).test(key)) || (rule.exceptKeys && new RegExp(rule.exceptKeys).test(key)))) continue;
      // * a match the English has too is the English's own; any other is the translation's
      const inEnglish = new Set(en.match(new RegExp(rule.pattern, 'gu')));
      const match = (tr.match(new RegExp(rule.pattern, 'gu')) ?? []).find((m) => !inEnglish.has(m));
      if(match !== undefined) (rule.level === 'error' ? errors : warnings).push(`${rule.message}: "${match}"`);
    }

    if(script && script !== 'Latn') {
      const words = latinLeftovers(en, tr, profile.latin);
      if(words.length) warnings.push(`Latin words not in the brand list: ${words.join(', ')}`);
    }
  }

  if(width?.n) {
    // * a text in a script Roboto lacks is measured in the browser (`scriptWidth.mjs`), and only approximately
    const approximate = widths?.has(tr);
    const measured = approximate ? widths.get(tr) : measureEn(tr);
    // * a script Roboto lacks, with no family to measure it in, is counted 2 en a letter, far over: that decides nothing.
    // * Roboto's own scripts lack a few letters only (Kyrgyz ө, ү), counted a little over
    const unmeasured = !approximate && !ROBOTO_SCRIPTS.has(script) && hasScriptRuns(tr);
    const over = measured > width.n;
    const slack = approximate ? slackOf(script) : 0;
    const hardOver = width.hard && !unmeasured && measured > width.n + (slack ? Math.max(1, width.n * slack) : 0);
    if(hardOver) errors.push(`width ${measured} en > hard budget ${width.n}${slack ? ' (approximate, past the leeway of 1 en or ' + slack * 100 + '%)' : ''}`);
    else if(over) warnings.push(`width ${measured} en > ${width.hard ? 'hard ' : ''}budget ${width.n}${slack || unmeasured ? ' (approximate measure: the screenshot decides)' : ''}`);
  }

  return {errors, warnings};
}

// * the slots an English `one` has and `other` lacks: they name the one person there is
const nameSlots = (en) => en.one !== undefined && en.other !== undefined ? multisetDiff(placeholdersOf(en.other), placeholdersOf(en.one)).extra : [];

/**
 * A plural form is checked against the same English form, but where the language's `one` also takes 21 or 101 (or
 * English has no such form) against `other`: the count has to be shown there.
 */
export function englishFormFor(form, en, language) {
  // * the platform refuses a `one` without the name the English has there
  if(form === 'one' && !language.oneOnly && !nameSlots(en).length) return en.other ?? en.one;
  return en[form] ?? en.other ?? Object.values(en)[0];
}

/** Errors and warnings for one key: `en` and `tr` are a string or an object of plural forms. */
export function checkValue(en, tr, language, width, {renumber = false, key} = /** @type {{renumber?: boolean, key?: string}} */ ({})) {
  const opts = {script: language.script, profile: language.profile, width, renumber, widths: language.widths, key};
  if(typeof en === 'string') {
    if(typeof tr !== 'string') return {errors: [tr && typeof tr === 'object' ? 'plural forms given for a plain text' : 'empty'], warnings: []};
    const result = checkText(en, tr, opts);
    // * Settings' search splits its synonyms at ASCII commas and newlines only (resolveKeywords)
    if(key?.endsWith('.SearchKeywords') && /[，、،؛;]/.test(tr)) result.errors.push('synonyms are parted by "," (ASCII) or a newline only');
    if(tr === en && /[A-Za-z]{3}/.test(en) && language.script !== 'Latn' && latinLeftovers(en, tr, language.profile.latin).length) {
      result.warnings.push('same as the English');
    }

    return result;
  }

  if(!tr || typeof tr !== 'object' || Array.isArray(tr)) return {errors: [typeof tr === 'string' ? `a plural needs the forms ${language.categories.join(', ')}` : 'empty'], warnings: []};
  const errors = [];
  const warnings = [];
  const given = Object.keys(tr);
  const {missing, extra} = multisetDiff(language.categories, given);
  if(missing.length) errors.push(`plural forms missing: ${missing.join(', ')}`);
  if(extra.length) errors.push(`plural forms ${language.lang} does not have: ${extra.join(', ')}`);
  // * a language of one form says both the name and the count, and the count by a bare slot: the platform takes no other
  const names = language.categories.length === 1 ? nameSlots(en) : [];
  for(const form of language.categories) {
    if(tr[form] === undefined) continue;
    const result = checkText(englishFormFor(form, en, language), tr[form], {...opts, ...(names.length && {names}), plural: true, wordless: language.profile.countInWord?.includes(form)});
    errors.push(...result.errors.map((e) => `${form}: ${e}`));
    warnings.push(...result.warnings.map((w) => `${form}: ${w}`));
  }

  return {errors, warnings};
}

/** {key: [errors]} of the texts the client or the platform would break on. Of the width budgets the hard ones count. */
export function errorsOf(texts, english, language, widths = {}) {
  const broken = {};
  for(const [key, text] of Object.entries(texts)) {
    const {errors} = english[key] ? checkValue(english[key], text, language, widths[key]?.hard ? widths[key] : undefined, {key}) : {errors: ['no such key']};
    if(errors.length) broken[key] = errors;
  }

  return broken;
}
