// How new texts stand on a phone: the popups and toasts that show them are photographed with the language's pack, and
// what is cut there, but not in English, is measured.
import {execFile} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {isCut, loadRun} from '../langShots/analyze.mjs';
import {REPO_ROOT, RUNS_DIR} from '../langShots/universe.mjs';
import createSerializedQueue from '../../src/helpers/createSerializedQueue.ts';

const VIEWPORT = 'mobile';
const TIMEOUT = 40 * 60_000;
// * of a cut text nothing was measured for
const FITS_UNKNOWN = .85;

let english;
// * one language at a time: they share the machine and the run's server
const queue = createSerializedQueue();

/** Of an English run: the items that show each key on a phone, and the keys cut there already. */
function indexEnglish(runDir) {
  const items = {popup: new Map(), toast: new Map()};
  const cut = new Set();
  for(const {surface, item, viewport, occurrences} of loadRun(runDir).screens) {
    if(viewport.name !== VIEWPORT) continue;
    for(const occurrence of occurrences) {
      if(isCut(occurrence)) cut.add(`${surface} ${item} ${occurrence.key}`);
      if(!items[surface] || !occurrence.visible) continue;
      if(!items[surface].has(occurrence.key)) items[surface].set(occurrence.key, new Set());
      items[surface].get(occurrence.key).add(item);
    }
  }

  return {items, cut};
}

/** The fewest items that show every one of the keys: the one with most of what is left, again and again. */
function cover(keys, itemsByKey) {
  const left = new Set(keys.filter((key) => itemsByKey.has(key)));
  const picked = [];
  while(left.size) {
    const counts = new Map();
    for(const key of left) for(const item of itemsByKey.get(key)) counts.set(item, (counts.get(item) ?? 0) + 1);
    const [best] = [...counts].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0];
    picked.push(best);
    for(const key of left) if(itemsByKey.get(key).has(best)) left.delete(key);
  }

  return picked.sort();
}

function shoot({pack, runId, popups, toasts, logFile}) {
  // * a runner given an empty list would walk through all there are
  const specs = [popups.length && 'popups.spec', toasts.length && 'toasts.fixture'].filter(Boolean);
  return new Promise((resolve) => {
    execFile('node_modules/.bin/playwright', ['test', '--config=playwright.langshots.config.ts', `--project=${VIEWPORT}`, ...specs], {
      cwd: REPO_ROOT,
      timeout: TIMEOUT,
      maxBuffer: 64 << 20,
      env: {...process.env, LANGSHOTS_PACK: pack, LANGSHOTS_RUN: runId, LANGSHOTS_DPR: '1', LANGSHOTS_STORIES: popups.join(), LANGSHOTS_TOASTS: toasts.join()}
    }, (_, stdout, stderr) => {
      fs.writeFileSync(logFile, stdout + stderr);
      resolve();
    });
  });
}

async function measure({lang, pack, keys, englishScreens, logFile}) {
  english ??= indexEnglish(englishScreens);
  const popups = cover(keys, english.items.popup), toasts = cover(keys, english.items.toast);
  if(!popups.length && !toasts.length) return {screens: 0, missed: 0, cut: {}};
  const runId = `phone-${lang}`;
  const runDir = path.join(RUNS_DIR, runId);
  fs.rmSync(runDir, {recursive: true, force: true});
  await shoot({pack, runId, popups, toasts, logFile});
  const {screens, missed: failed} = fs.existsSync(path.join(runDir, 'screens')) ? loadRun(runDir) : {screens: [], missed: []};
  if(!screens.length && !failed.length) throw new Error(`no screen of a phone was made, see ${logFile}`);
  // * 100 languages of pictures would fill the disk, and the measures are in the JSON files
  for(const name of fs.readdirSync(path.join(runDir, 'screens'))) if(name.endsWith('.png')) fs.rmSync(path.join(runDir, 'screens', name));
  const own = new Set(keys);
  const cut = {};
  for(const {surface, item, occurrences} of screens) {
    for(const occurrence of occurrences) {
      const {key, slot, bbox} = occurrence;
      if(!own.has(key) || cut[key] || !isCut(occurrence) || english.cut.has(`${surface} ${item} ${key}`)) continue;
      cut[key] = slot.growWidth ? Math.min(1, Math.round(slot.growWidth / Math.max(1, bbox.w) * 100) / 100) : FITS_UNKNOWN;
    }
  }

  const taken = new Set(screens.map(({surface, item}) => `${surface} ${item}`));
  const missed = [...popups.map((item) => `popup ${item}`), ...toasts.map((item) => `toast ${item}`)].filter((item) => !taken.has(item)).length;
  return {screens: screens.length, missed, cut};
}

/** {key: how much of it fits} of the cut texts; `missed` are the screens that failed, whose texts were not measured. */
export const measurePhone = (options) => queue.enqueue(() => measure(options));
