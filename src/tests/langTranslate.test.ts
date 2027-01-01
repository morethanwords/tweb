import {describe, expect, it} from 'vitest';
import {checkValue, languageOf, positionalOrder} from '../../scripts/langTranslate/checks.mjs';
import {scriptRuns, slackOf} from '../../scripts/langTranslate/scriptWidth.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {parseArgs} from '../../scripts/langTranslate/args.mjs';
import {crossChunkGroups, readApproved, readMeta, validateChunk} from '../../scripts/langTranslate/validate.mjs';

const ky = languageOf('ky');
const ru = languageOf('ru');
const si = languageOf('si');
const fa = languageOf('fa');
const ps = languageOf('ps');
const ku = languageOf('ku');
const pa = languageOf('pa');
const ckb = languageOf('ckb');
const warningsOf = (en: string, tr: string, language: ReturnType<typeof languageOf>, key?: string) => checkValue(en, tr, language, undefined, {key}).warnings;
const errorsOf = (en: string | Record<string, string>, tr: unknown, language = ky, width?: {n: number, hard?: boolean}) => checkValue(en, tr, language, width).errors;

describe('lang:translate validate', () => {
  it('takes the language\'s plural categories', () => {
    expect(ky.categories).toEqual(['one', 'other']);
    expect(ru.categories).toEqual(['one', 'few', 'many', 'other']);
    expect(ru.oneOnly).toBe(false);
    expect(ky.oneOnly).toBe(true);
    // * the platform's, not CLDR's
    expect(languageOf('fr').categories).toEqual(['one', 'other']);
    // * Scottish Gaelic's `one` takes 11 too
    expect(languageOf('gd').oneOnly).toBe(false);
  });

  it('wants the same placeholders, as many times', () => {
    expect(errorsOf('Sent to %s', '%s үчүн жөнөтүлдү')).toEqual([]);
    expect(errorsOf('Sent to %s', 'Жөнөтүлдү')[0]).toMatch(/missing %s/);
    expect(errorsOf('Sent to %s', '%s, %s')[0]).toMatch(/extra %s/);
    expect(errorsOf('%1$s and %2$s', '%2$s жана %1$s')).toEqual([]);
    expect(errorsOf('un1 added un2', 'un2 кошулду (un1)')).toEqual([]);
  });

  it('keeps bare placeholders and address-less links in the English order', () => {
    expect(positionalOrder('[Open]() %s then %d')).toEqual(['[link]()', '%s', '%d']);
    expect(errorsOf('[Terms](terms) and [Privacy](privacy)', '[Gizlilik](privacy) jana [Shartlar](terms)')[0]).toMatch(/out of the English order/);
    expect(errorsOf('%s sent %d', '%d жөнөттү %s')[0]).toMatch(/order/);
    expect(errorsOf('%s, [more]()', '[кененирээк]() %s')[0]).toMatch(/order/);
    expect(errorsOf('Go [here](https://t.me/x) %s', '%s [бул жакка](https://t.me/x)')).toEqual([]);
  });

  it('lets bare slots be numbered in the English order only with a renumber note, where nothing else takes arguments', () => {
    expect(checkValue('%s sent %d', '%2$d %1$s жөнөттү', ky, undefined, {renumber: true}).errors).toEqual([]);
    expect(errorsOf('%s sent %d', '%2$d %1$s жөнөттү')[0]).toMatch(/placeholders differ/);
    expect(checkValue('%s sent %d', '%2$s %1$d', ky, undefined, {renumber: true}).errors[0]).toMatch(/placeholders differ/);
    expect(checkValue('%s, [more]()', '%1$s [дагы]()', ky, undefined, {renumber: true}).errors[0]).toMatch(/renumbered, but/);
  });

  it('takes a percent sign for a slot only where the client does', () => {
    expect(errorsOf('Save %d%', '%d% үнөмдөө')).toEqual([]);
    expect(errorsOf('Save 50%', '50%га үнөмдөө')).toEqual([]);
    expect(errorsOf('Save 50%', '50%dan tejang')).not.toEqual([]);
    // * the client writes it as it is (langPackPercent.test.ts)
    expect(errorsOf('100% Private', '%100 gizli', languageOf('tr'))).toEqual([]);
    expect(errorsOf('100% Private', '%1$s gizli', languageOf('tr'))).not.toEqual([]);
  });

  it('keeps markup', () => {
    expect(errorsOf('**%s** joined', '%s кошулду')[0]).toMatch(/\*\*/);
    expect(errorsOf('One\nTwo', 'Бир Эки')[0]).toMatch(/\\n/);
    expect(errorsOf('See [this](https://a.b/c)', 'Карагыла [муну](https://x.y)')[0]).toMatch(/links differ/);
    expect(errorsOf('More >', 'Дагы')[0]).toMatch(/arrow/);
    expect(errorsOf('Wait...', 'Күтүңүз...')).toContain('"..." where "…" belongs');
    expect(errorsOf('A b', 'А  б')).toContain('double space');
  });

  it('wants exactly the language\'s plural forms, each with the count where English has it', () => {
    const en = {one: '%d message', other: '%d messages'};
    expect(errorsOf(en, {one: '%d билдирүү', other: '%d билдирүү'})).toEqual([]);
    expect(errorsOf(en, {other: '%d билдирүү'})[0]).toMatch(/missing: one/);
    expect(errorsOf(en, {one: '%d', few: '%d', other: '%d'})[0]).toMatch(/does not have: few/);
    expect(errorsOf(en, '%d билдирүү')[0]).toMatch(/plural needs/);
    expect(errorsOf({one: 'a message', other: '%d messages'}, {one: 'билдирүү', other: '%d билдирүү'})).toEqual([]);
    // * Russian "one" also takes 21: it has to show the count even where English "one" does not
    expect(errorsOf({one: 'a message', other: '%d messages'}, {one: 'сообщение', few: '%d', many: '%d', other: '%d'}, ru)[0]).toMatch(/one: placeholders differ/);
    // the English `one` names the person instead of counting: the platform refuses a `one` without the name
    expect(errorsOf({one: 'to %2$s', other: 'to %d users'}, {one: '%2$s', few: '%d', many: '%d', other: '%d'}, ru)).toEqual([]);
  });

  it('lets a form that says the number by its word leave out the count, and no other value', () => {
    const ar = languageOf('ar');
    const one = (en: string, tr: string) => errorsOf({one: en, other: en}, {zero: en, one: tr, two: en, few: en, many: en, other: en}, ar).filter((error) => error.startsWith('one:'));
    expect(one('%d story', 'قصة واحدة')).toEqual([]);
    expect(one('%1$d stories by %2$s', 'قصة من %2$s')).toEqual([]);
    expect(one('%1$d stories by %2$s', '%1$d قصة')[0]).toMatch(/missing %2\$s/);
    expect(one('%1$d of %2$d left', '%1$d')[0]).toMatch(/missing %2\$d/);
    expect(one('%d left of %d', 'واحد من %d')[0]).toMatch(/missing %d/);
  });

  it('wants both the name and the count of a language with one form', () => {
    const en = {one: 'Link shared with **%2$s**', other: 'Link shared with **%d users**'};
    const ja = languageOf('ja');
    expect(errorsOf(en, {other: '**%2$s**（%d人）と共有しました'}, ja)).toEqual([]);
    expect(errorsOf(en, {other: '**%d人**と共有しました'}, ja)[0]).toMatch(/missing %2\$s/);
    // * refused when it is sent
    expect(errorsOf(en, {other: '**%2$s**（%1$d人）と共有しました'}, ja)[0]).toMatch(/missing %d/);
    expect(errorsOf(en, {one: 'Länk delad med **%2$s**', other: 'Länk delad med **%d personer**'}, languageOf('sv'))).toEqual([]);
  });

  it('turns a hard width budget into an error and a soft one into a warning', () => {
    expect(errorsOf('Mute', 'Билдирмелерди өчүрүү', ky, {n: 5, hard: true})[0]).toMatch(/hard budget 5/);
    expect(checkValue('Mute', 'Билдирмелерди өчүрүү', ky, {n: 5}).warnings[0]).toMatch(/budget 5/);
    // * a script with no family to measure it in is counted far over: a warning, never a refusal
    expect(errorsOf('Allow', 'अनुमति दें', languageOf('hi'), {n: 16, hard: true})).toEqual([]);
  });

  it('warns of Latin leftovers but not of brands', () => {
    expect(checkValue('Open Settings', 'Settings ачуу', ky).warnings[0]).toMatch(/Settings/);
    expect(checkValue('Telegram Premium', 'Telegram Premium', ky).warnings).toEqual([]);
    expect(errorsOf('Phrase', '“Сөз”')[0]).toMatch(/«…»/);
  });

  it('takes ZWJ and ZWNJ as spelling where the script needs them, and as invisible elsewhere', () => {
    const reaction = 'ප්\u200dරතික්\u200dරියා';
    expect(checkValue('Reactions', reaction, si)).toEqual({errors: [], warnings: []});
    expect(checkValue('Settings', 'تنظیم\u200cات', fa).warnings).toEqual([]);
    expect(checkValue('Settings', 'Жөндөө\u200d', ky).warnings[0]).toMatch(/U\+200D/);
    expect(checkValue('Settings', 'සැකසීම්\u00a0', si).warnings[0]).toMatch(/U\+00A0/);
  });

  it('holds Sinhala to its own spelling rules', () => {
    expect(errorsOf('Reactions', 'ප්රතික්රියා', si)[0]).toMatch(/lost its ZWJ/);
    expect(errorsOf('To %s', '%sට', si)[0]).toMatch(/particle glued/);
    expect(errorsOf('Code 1', 'කේතය ෧', si)[0]).toMatch(/Sinhala digits/);
  });

  it('finds Latin leftovers in a script other than Cyrillic', () => {
    expect(checkValue('Open Settings', 'Settings විවෘත කරන්න', si).warnings[0]).toMatch(/Latin words.*Settings/);
    expect(checkValue('Open Settings', 'Open Settings', si).warnings).toContain('same as the English');
    expect(checkValue('Telegram Premium', 'Telegram Premium', si).warnings).toEqual([]);
  });

  it('measures a script Roboto lacks apart from the rest, and holds its hard budget with leeway', () => {
    expect(scriptRuns('**%s** මකන්න ok')).toEqual({runs: ['මකන්න'], rest: '**%s**  ok'});
    expect(scriptRuns('Mute').runs).toEqual([]);
    const measured = {...si, widths: new Map([['මකන්න', 9], ['අවලංගු කරන්න', 17]])};
    expect(checkValue('Delete', 'මකන්න', measured, {n: 8, hard: true}).errors).toEqual([]);
    expect(checkValue('Delete', 'මකන්න', measured, {n: 8, hard: true}).warnings[0]).toMatch(/approximate measure/);
    expect(checkValue('Cancel', 'අවලංගු කරන්න', measured, {n: 8, hard: true}).errors[0]).toMatch(/hard budget 8 \(approximate/);
  });

  it('holds Pashto to its profile: no joiners or direction marks, its own letters and digits', () => {
    expect(warningsOf('Settings', 'تنظیم\u200cات', ps)[0]).toMatch(/U\+200C/);
    expect(errorsOf('Settings', '\u202bتنظیمات\u202c', ps)[0]).toMatch(/bidi embedding/);
    expect(errorsOf('Code 5', 'کوډ ۵', ps)[0]).toMatch(/Eastern Arabic digits/);
    expect(errorsOf('Settings', 'تنظيمات ك', ps)[0]).toMatch(/does not use/);
  });

  it('lets a profile rule skip keys: a Latin comma parts the search synonyms', () => {
    expect(warningsOf('privacy, security', 'محرمیت, امنیت', ps, 'Privacy.SearchKeywords')).toEqual([]);
    expect(warningsOf('Privacy, Security', 'محرمیت, امنیت', ps, 'PrivacyTitle')[0]).toMatch(/Latin comma/);
    expect(errorsOf('Settings', 'ڕێکخستنەكان', ckb)[0]).toMatch(/Arabic, Persian or Urdu letter/);
    expect(checkValue('Settings', 'ڕێکخستنەکان', ckb).errors).toEqual([]);
    expect(warningsOf('the stories', 'ستۆریەکان', ckb)[0]).toMatch(/doubled ی/);
    expect(warningsOf('the stories', 'ستۆرییەکان', ckb)).toEqual([]);
  });

  it('holds Punjabi and Kurmanji to theirs', () => {
    expect(errorsOf('Done.', 'ਹੋ ਗਿਆ.', pa)[0]).toMatch(/danda/);
    expect(checkValue('Done.', 'ਹੋ ਗਿਆ।', pa).errors).toEqual([]);
    expect(errorsOf('Photo', 'ਫ਼ੋਟੋ'.normalize('NFD').replace('\u0a2b\u0a3c', '\u0a5e'), pa)[0]).toMatch(/precomposed nukta/);
    expect(errorsOf('Not', 'ਨਹੀ', pa)[0]).toMatch(/lost an addak or bindi|addak or bindi/);
    expect(warningsOf('Photo', 'ਫ਼ੋਟੋ\u200d', pa)[0]).toMatch(/U\+200D/);
    expect(errorsOf('Settings', 'Mîhengên ğ', ku)[0]).toMatch(/Turkish letter/);
    expect(warningsOf('Paste', 'Bizeliqîne', ku, 'WalletPaste')).toEqual([]);
    expect(warningsOf('Pin', 'Bizeliqîne', ku, 'Chat.Context.Pin')[0]).toMatch(/Paste only/);
    expect(checkValue('Spoiler', 'Spoiler', ckb).warnings).toEqual([]);
  });

  it('measures Arabic script by the width of each letter, so its hard budget has no leeway', () => {
    expect([slackOf('Arab'), slackOf('Sinh'), slackOf('Latn')]).toEqual([0, 0.1, 0]);
    const measured = {...ps, widths: new Map([['تنظیمات', 10]])};
    expect(checkValue('Settings', 'تنظیمات', measured, {n: 9, hard: true}).errors[0]).toMatch(/^width 10 en > hard budget 9$/);
    expect(checkValue('Settings', 'تنظیمات', measured, {n: 10, hard: true})).toEqual({errors: [], warnings: []});
  });

  it('keeps an approved string and says so when a translation of it comes in', () => {
    const task = {keys: [{key: 'A', en: 'Open'}]};
    const problems = validateChunk(task, {strings: {A: 'Veke', B: 'Bigire'}, notes: {}}, ku, {B: {en: 'Take', text: 'Bigire'}});
    expect(problems).toEqual([{level: 'warning', key: 'B', message: 'approved on the platform since: the approved text is kept, this translation is not used'}]);
  });

  it('compares the same English across chunks and with approved strings, unless a key says context', () => {
    const chunk = (id: string, strings: Record<string, string>, notes = {}) => ({id, task: {keys: Object.keys(strings).map((key) => ({key, en: key.startsWith('Open') ? 'Open' : 'Close'}))}, output: {strings, notes}});
    const groups = crossChunkGroups([chunk('01', {OpenA: 'Veke', CloseA: 'Bigire'}), chunk('02', {OpenB: 'Vekirî', CloseB: 'Bigire'})]);
    expect(groups.map((members) => members.map((m: {key: string}) => m.key))).toEqual([['OpenA', 'OpenB']]);
    expect(crossChunkGroups([chunk('01', {OpenA: 'Veke'}), chunk('02', {OpenB: 'Vekirî'}, {OpenB: 'context: a state'})])).toEqual([]);
    expect(crossChunkGroups([chunk('01', {OpenA: 'Veke'})], {OpenX: {en: 'Open', text: 'Veke'}})).toEqual([]);
    expect(crossChunkGroups([chunk('01', {OpenA: 'Vekirî'})], {OpenX: {en: 'Open', text: 'Veke'}})).toHaveLength(1);
  });

  it('has an address other than the English looked at', () => {
    expect(warningsOf('https://telegram.org/tos', 'https://example.com/tos', ky)).toContain('an address other than the English: check that it opens the same page');
    expect(warningsOf('https://telegram.org/tos', 'https://telegram.org/tos', ky)).toEqual([]);
  });

  it('exempts only the matches of a profile rule the English has itself', () => {
    expect(errorsOf('Style name (for example, "Pirate")', 'Стилдин аталышы (мисалы, “Пират”)')[0]).toMatch(/quotes are «…»/);
    expect(errorsOf('Style name (for example, "Pirate")', 'Стилдин аталышы (мисалы, "Пират")')).toEqual([]);
  });

  it('checks the synonyms of an approved string as of a translated one', () => {
    expect(checkValue('privacy, security', 'نهێنی، ئاسایش', ckb, undefined, {key: 'Privacy.SearchKeywords'}).errors).toContain('synonyms are parted by "," (ASCII) or a newline only');
  });

  it('refuses chunk ids that are no numbers, a lost approved snapshot and an empty option', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lang-translate-'));
    const writeMeta = (meta: object) => fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify(meta));
    try {
      writeMeta({chunks: [{id: '../x'}]});
      expect(() => readMeta(dir)).toThrow(/chunk ids/);
      writeMeta({chunks: [{id: '01'}], approvedKeys: 3});
      expect(() => readApproved(dir)).toThrow(/approved\.json holds 0 keys/);
    } finally {
      fs.rmSync(dir, {recursive: true, force: true});
    }

    expect(() => parseArgs(['--approved='], [], ['approved'])).toThrow(/needs a value/);
    expect(() => parseArgs(['--approved', ''], [], ['approved'])).toThrow(/needs a value/);
  });
});
