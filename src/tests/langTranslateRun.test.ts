import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {readDraft} from '../../scripts/langTranslate/exports.mjs';
import {closeTo, indexEnglish, keysOfSame} from '../../scripts/langTranslate/similar.mjs';
import {convertSlots, identityOf, sameEnglish, tidy} from '../../scripts/langTranslate/texts.mjs';
import {createJob, translateLanguage} from '../../scripts/langTranslate/pipeline.mjs';
import {createModels} from '../../scripts/langTranslate/models.mjs';
import {evenParts, writeJson} from '../../scripts/langTranslate/run.mjs';
import {pickLanguages, readLanguages} from '../../scripts/langTranslate/source.mjs';

type Texts = Record<string, string | Record<string, string>>;

describe('texts of the four clients', () => {
  it('are the same whichever way each writes slots, quotes and dots', () => {
    expect(sameEnglish('“%1$s” sent %2$d…')).toBe(sameEnglish('"%@" sent {count}...'));
    expect(sameEnglish('Sent')).not.toBe(sameEnglish('sent'));
  });

  it('get our slots, each where the translation has that argument', () => {
    expect(convertSlots('%@ sent %@', '%2$@ från %1$@', 'un1 sent un2')).toBe('un2 från un1');
    expect(convertSlots('%1$@ sent %2$@', '%2$@ från %1$@', 'un1 sent un2')).toBe('un2 från un1');
    expect(convertSlots('{count} hours', '{count} timmar', '%d hours')).toBe('%d timmar');
    expect(convertSlots('Sent', 'Skickat', 'Sent')).toBe('Skickat');
  });

  it('are left alone where bare slots would take the wrong argument', () => {
    expect(convertSlots('%1$s sent %2$d', '%2$d från %1$s', '%s sent %d')).toBeUndefined();
    expect(convertSlots('%1$s sent %2$s', '%2$s från %1$s', '%s sent %s')).toBeUndefined();
    expect(convertSlots('%s sent', 'Skickat', '%s sent')).toBeUndefined();
    expect(convertSlots('%s, see [this](x)', '%s, se [detta](x)', '%s, see [this]()')).toBeUndefined();
  });

  it('are compared whatever the order of their plural forms, and kept in one spelling', () => {
    expect(identityOf({other: 'b', one: 'a'})).toBe(identityOf({one: 'a', other: 'b'}));
    expect(tidy({one: '%d\u00a0h...', other: 'x'})).toEqual({one: '%d h…', other: 'x'});
  });
});

describe('the English of a phrase in the other apps', () => {
  const index = indexEnglish({
    webk: {Delete: 'Delete', DeleteChat: 'Delete the chat', Hours: {one: '%d hour', other: '%d hours'}},
    ios: {'A.Delete': 'Delete', 'A.Hours': {one: '%@ hour', other: '%@ hours'}, 'A.Chat': 'Delete the group chat now'}
  });

  it('is found under the same words', () => {
    expect(keysOfSame(index, 'ios', 'Delete')).toEqual(['A.Delete']);
    expect(keysOfSame(index, 'ios', {one: '%d hour', other: '%d hours'})).toEqual(['A.Hours']);
    expect(keysOfSame(index, 'ios', 'delete')).toEqual([]);
  });

  it('is found close to, never as the phrase itself', () => {
    expect(closeTo(index, 'DeleteChat', 'Delete the chat').map(({pack, key, same}) => [pack, key, same])).toEqual([['ios', 'A.Chat', false]]);
    expect(closeTo(index, 'Other', 'delete').map(({pack, key, same}) => [pack, key, same])).toEqual([['webk', 'Delete', true], ['ios', 'A.Delete', true]]);
  });
});

const makeDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'lang-run-'));

describe('a run', () => {
  const english: Texts = {
    Cancel: 'Cancel',
    Sent: '%1$s sent %2$s',
    Hours: {one: '%d hour', other: '%d hours'},
    Agreed: 'Delete this chat',
    Old: 'Old wording',
    Open: 'Open'
  };
  let dir: string;
  let asked: {name: string, task: string}[];

  const createShared = (options: {draft?: Texts, stale?: string[], apps?: Record<string, Texts>, answer: (name: string, keys: string[]) => Record<string, unknown>, findings?: unknown[]}) => {
    const apps = options.apps ?? {};
    const appsEnglish = Object.fromEntries(['tdesktop', 'ios', 'android'].map((app) => [app, Object.fromEntries(Object.keys(apps[app] ?? {}).map((key) => [key, english[key]]))]));
    writeJson(path.join(dir, 'platform/stale-sv.json'), options.stale ?? []);
    writeJson(path.join(dir, 'lang/sv/style.json'), {style: ['du, never ni'], terms: {Chat: 'Chatt'}});
    return {
      dir, english, appsEnglish,
      platform: path.join(dir, 'platform'),
      keys: Object.keys(english),
      languages: readLanguages(),
      widths: {}, code: {}, notes: {Sent: 'a gift'},
      notFromApps: new Set<string>(),
      readDraft: (lang: string) => lang === 'sv' ? options.draft ?? {} : {},
      readAppTexts: (app: string) => apps[app] ?? {},
      index: indexEnglish({webk: english, ...appsEnglish} as any),
      log: () => {},
      models: {
        cost: {calls: 0, dollars: 0},
        checkStop: () => {},
        claude: async(name: string, _system: string, task: string) => {
          asked.push({name, task});
          const rows = JSON.parse(task.slice(task.indexOf('[\n'))) as {k: string}[];
          return options.answer(name, rows.map(({k}) => k));
        },
        codex: async(name: string, _task: string, {accept}: {accept: (answer: any) => boolean}) => {
          asked.push({name, task: ''});
          const answer = {checked: 100, findings: options.findings ?? []};
          expect(accept(answer)).toBe(true);
          return answer;
        }
      }
    } as any;
  };

  const translated: Record<string, unknown> = {
    Cancel: 'Avbryt', Sent: '%1$s skickade %2$s', Hours: {one: '%d timme', other: '%d timmar'}, Agreed: 'Radera chatten', Old: 'Ny lydelse', Open: 'Öppna'
  };
  const readResult = () => JSON.parse(fs.readFileSync(path.join(dir, 'lang/sv/result.json'), 'utf8'));

  beforeEach(() => {
    dir = makeDir();
    asked = [];
    return () => fs.rmSync(dir, {recursive: true, force: true});
  });

  it('cuts a list into parts of one size', () => {
    expect(evenParts([1, 2, 3, 4, 5], 2).map((part) => part.length)).toEqual([2, 2, 1]);
    expect(evenParts([1, 2, 3], 2).flat()).toEqual([1, 2, 3]);
    expect(evenParts([], 2)).toEqual([]);
  });

  it('translates what is missing, takes what two apps agree on, and leaves the rest of the draft alone', async() => {
    const agreed = {Agreed: 'Ta bort chatten'};
    const shared = createShared({
      draft: {Cancel: 'Avbryt!', Gone: 'x'}, apps: {ios: agreed, android: agreed},
      answer: (_, keys) => Object.fromEntries(keys.map((key) => [key, translated[key]]))
    });
    await translateLanguage(shared, 'sv');
    expect(readResult()).toEqual({
      added: {Agreed: 'Ta bort chatten', Sent: '%1$s skickade %2$s', Hours: {one: '%d timme', other: '%d timmar'}, Old: 'Ny lydelse', Open: 'Öppna'},
      corrected: {},
      left: {}
    });

    // * what is done is not asked for again
    const calls = asked.length;
    await translateLanguage(shared, 'sv');
    expect(asked).toHaveLength(calls);
  });

  it('does a text of a changed English again, and sends it only if it became another', async() => {
    const shared = createShared({
      draft: {...translated, Old: 'Gammal lydelse', Open: 'Öppna'} as Texts, stale: ['Old', 'Open'],
      answer: (_, keys) => Object.fromEntries(keys.map((key) => [key, translated[key]]))
    });
    await translateLanguage(shared, 'sv');
    expect(readResult()).toEqual({added: {}, corrected: {Old: 'Ny lydelse'}, left: {}});
    expect(asked[0].task).toContain('Gammal lydelse');
  });

  it('asks again for what was skipped or would break, and leaves out what stays broken', async() => {
    const shared = createShared({
      answer: (name, keys) => {
        const isFirst = asked.length === 1;
        const known = isFirst ? keys.filter((key) => key !== 'Open') : keys;
        return Object.fromEntries(known.map((key) => [key, key === 'Sent' ? 'skickade' : key === 'Cancel' && isFirst ? '%s' : translated[key]]));
      }
    });
    await translateLanguage(shared, 'sv');
    const {added, left} = readResult();
    expect(added).toMatchObject({Cancel: 'Avbryt', Open: 'Öppna'});
    expect(added).not.toHaveProperty('Sent');
    expect(Object.keys(left)).toEqual(['Sent']);
  });

  it('leaves a text that is empty on purpose as it is', async() => {
    const shared = createShared({draft: {...translated, Open: ''} as Texts, answer: () => ({})});
    await translateLanguage(shared, 'sv');
    expect(readResult()).toEqual({added: {}, corrected: {}, left: {}});
    expect(asked).toEqual([]);
    // * nor is a style asked for, for a language that has none kept
    expect(fs.existsSync(path.join(dir, 'lang/sv/style.md'))).toBe(false);
  });

  it('takes a finding only as the judge says', async() => {
    const finding = (key: string, text: string) => ({key, severity: 'error', confidence: 'high', why: '', forms: [{form: 'other', text}]});
    const shared = createShared({
      findings: [finding('Cancel', 'Ångra'), finding('Open', 'Öppet'), finding('Old', 'Äldre'), finding('Sent', '%1$s gav %2$s'), finding('Unknown', 'x')],
      answer: (name, keys) => name.endsWith('judge') ?
        {Cancel: 'take', Open: 'reject', Old: 'Egen lydelse', Sent: 'skickade'} :
        name.endsWith('judge repair') ? {} : Object.fromEntries(keys.map((key) => [key, translated[key]]))
    });
    await translateLanguage(shared, 'sv');
    expect(readResult().added).toMatchObject({Cancel: 'Ångra', Open: 'Öppna', Old: 'Egen lydelse', Sent: '%1$s skickade %2$s'});
  });

  it('refuses a text the client would break on', () => {
    const {check} = createJob(createShared({answer: () => ({})}), 'sv');
    expect(Object.keys(check({Cancel: 'Avbryt', Sent: 'skickade', Hours: {other: '%d timmar'}, Unknown: 'x'}))).toEqual(['Sent', 'Hours', 'Unknown']);
  });
});

describe('the languages of a command', () => {
  it('are all of them, or those asked for that are there', () => {
    expect(pickLanguages(['sv', 'eu'], [])).toEqual(['sv', 'eu']);
    expect(pickLanguages(['sv', 'eu'], ['eu'])).toEqual(['eu']);
    expect(() => pickLanguages(['sv', 'eu'], ['eu', 'xx'])).toThrow('xx');
  });
});

describe('the models of a run', () => {
  let dir: string;

  beforeEach(() => {
    dir = makeDir();
    return () => fs.rmSync(dir, {recursive: true, force: true});
  });
  afterEach(() => vi.unstubAllEnvs());

  it('are not called any more once the run is told to stop, those that wait for their turn too', async() => {
    fs.writeFileSync(path.join(dir, 'claude'), `#!/bin/sh\necho x >> '${dir}/calls'\necho stop > '${dir}/STOP'\necho '{"result": "{}"}'\n`, {mode: 0o755});
    vi.stubEnv('PATH', `${dir}:${process.env.PATH}`);
    const {claude} = createModels({dir, log: () => {}, parallel: 1});
    const answers = await Promise.allSettled([claude('a', '', ''), claude('b', '', ''), claude('c', '', '')]);
    expect(answers.map(({status}) => status)).toEqual(['fulfilled', 'rejected', 'rejected']);
    expect(fs.readFileSync(path.join(dir, 'calls'), 'utf8')).toBe('x\n');
  });
});

describe('the draft of a language', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('tells an empty text from a missing one', async() => {
    const texts = {draft: '"Open" = "Öppna";', live: '"Open" = "Öppna";\n"At" = "";'};
    vi.stubGlobal('fetch', async(url: string) => new Response(new URL(url).search ? texts.live : texts.draft));
    expect(await readDraft('sv')).toEqual({Open: 'Öppna', At: ''});
  });
});
