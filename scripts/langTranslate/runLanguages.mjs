// The languages of a run, several at once, and what stands in each one's folder.
import fs from 'node:fs';
import path from 'node:path';
import {Halted, mapGated, readUsage} from './models.mjs';
import {translateLanguage} from './pipeline.mjs';
import {load, readJson} from './run.mjs';
import {pickLanguages} from './source.mjs';

const STAGES = [['result.json', 'done'], ['agreed.json', 'one wording a phrase'], ['judged.json', 'judged'], ['review', 'in review'], ['translated', 'being translated'], ['prepared.json', 'prepared']];

// * {lang: how many phrases got no text}, of the languages that lack some
const lacking = (dir, langs) => Object.fromEntries(langs.map((lang) => {
  const file = path.join(dir, 'lang', lang, 'result.json');
  return [lang, fs.existsSync(file) ? Object.keys(readJson(file).left).length : 0];
}).filter(([, count]) => count));
const listed = (counts) => Object.entries(counts).map(([lang, count]) => `${lang} ${count}`).join(', ');

/** Stops the run while there is still room in the week of either subscription for the person's own work. */
async function guardUsage({models, log}, maxUsage) {
  const {claude, codex} = await readUsage();
  const percent = (share) => share === undefined ? 'unknown' : `${Math.round(share * 100)}%`;
  log(`of the week used: Claude ${percent(claude)}, ChatGPT ${percent(codex)}; this run ${models.cost.calls} calls, $${models.cost.dollars.toFixed(2)} at list price`);
  if(claude >= maxUsage || codex >= maxUsage) models.stop(`Claude ${percent(claude)}, ChatGPT ${percent(codex)}`);
}

export async function runLanguages(dir, langs, {englishScreens, languagesAtOnce, callsAtOnce, maxUsage}) {
  const shared = load(dir, {parallel: callsAtOnce});
  const all = pickLanguages(shared.langs, langs);
  const unknown = shared.keys.filter((key) => shared.notes[key] === undefined);
  if(unknown.length) shared.log(`${unknown.length} phrases have no note on what they mean ("notes" writes them): the translators see their English alone`);
  await guardUsage(shared, maxUsage);
  const results = await mapGated(all, languagesAtOnce, async(lang) => {
    try {
      const before = shared.models.cost.calls;
      await translateLanguage(shared, lang, {englishScreens});
      if(shared.models.cost.calls !== before) await guardUsage(shared, maxUsage);
      return true;
    } catch(err) {
      shared.log(`${lang} ${err instanceof Halted ? 'stopped' : 'FAILED'}: ${err.message}`);
      if(!(err instanceof Halted)) fs.writeFileSync(path.join(dir, 'lang', lang, 'error.txt'), err.stack + '\n');
      return false;
    }
  });
  const left = lacking(dir, all);
  shared.log(`${results.filter(Boolean).length} of ${all.length} languages are done${Object.keys(left).length ? `; phrases that got no text ("left" of result.json says why; a new run asks for them again): ${listed(left)}` : ''}`);
  return results.every(Boolean) && !Object.keys(left).length;
}

export function showStatus(dir) {
  const {langs} = readJson(path.join(dir, 'run.json'));
  const byStage = new Map();
  for(const lang of langs) {
    const [, stage] = STAGES.find(([name]) => fs.existsSync(path.join(dir, 'lang', lang, name))) ?? [, 'not begun'];
    if(!byStage.has(stage)) byStage.set(stage, []);
    byStage.get(stage).push(lang);
  }

  for(const [stage, list] of byStage) console.log(`${stage}: ${list.length} (${list.join(' ')})`);
  const left = lacking(dir, langs);
  if(Object.keys(left).length) console.log(`phrases that got no text: ${listed(left)}`);
  if(fs.existsSync(path.join(dir, 'STOP'))) console.log(`stopped: ${fs.readFileSync(path.join(dir, 'STOP'), 'utf8').trim()}; delete ${path.join(dir, 'STOP')} to go on`);
}
