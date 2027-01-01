#!/usr/bin/env node
// Usage: node scripts/langShots/report.mjs <runDir> [--compare <baseRunDir>] [--no-fetch]
import fs from 'node:fs';
import path from 'node:path';
import {loadUniverse} from './universe.mjs';
import {loadRun, buildKeys, buildSummary, buildTruncated, unseenText, slotCapacity, isCut, isPainted, median, roundTenth} from './analyze.mjs';
import {compareRuns} from './compare.mjs';
import {classifyUniverse, splitUniverse, universeSummary, deadText} from './classify.mjs';

const COMPARE_ROWS_CAP = 1000;
const STATE = {fits: 0, truncated: 1, invisible: 2};

function parseArgs(argv) {
  const args = {fetchExport: true};
  const rest = [];
  for(let i = 0; i < argv.length; i++) {
    if(argv[i] === '--compare') args.compare = argv[++i];
    else if(argv[i] === '--no-fetch') args.fetchExport = false;
    else rest.push(argv[i]);
  }

  args.runDir = rest[0];
  if(!args.runDir || (argv.includes('--compare') && !args.compare)) {
    console.error('Usage: report.mjs <runDir> [--compare <baseRunDir>] [--no-fetch]');
    process.exit(2);
  }

  return args;
}

const stateOf = (occurrence) => !occurrence.visible ? STATE.invisible : isCut(occurrence) ? STATE.truncated : STATE.fits;

function buildViewerData({screens, keys, universe, summary, unseenGroups, compare, baseRun}) {
  const keyList = [...universe.keys, ...summary.keysOutsideUniverse];
  const keyIndex = new Map(keyList.map((key, index) => [key, index]));
  const paths = [];
  const pathIndex = new Map();
  const intern = (value = '') => {
    if(!pathIndex.has(value)) {
      pathIndex.set(value, paths.length);
      paths.push(value);
    }

    return pathIndex.get(value);
  };

  const capacity = {};
  const hard = {};
  for(const [key, entry] of Object.entries(keys)) {
    const index = keyIndex.get(key);
    if(entry.capacity !== null) capacity[index] = entry.capacity;
    if(entry.hardCandidate) hard[index] = 1;
  }

  const viewerScreens = screens.map((screen) => ({
    id: screen.screenId,
    surface: screen.surface,
    item: screen.item,
    vp: screen.viewport.name,
    w: screen.shotSize.w,
    h: screen.shotSize.h,
    shot: `../screens/${screen.screenshot}`,
    errors: screen.errors ?? [],
    occ: screen.occurrences.map((o) => [
      keyIndex.get(o.key), roundTenth(o.bbox.x), roundTenth(o.bbox.y), roundTenth(o.bbox.w), roundTenth(o.bbox.h), stateOf(o), o.truncation ?? '',
      o.text.slice(0, 160), o.form ?? '', roundTenth(o.slot.width), o.slot.lines, o.slot.fontSize, o.overflowPx ?? 0, intern(o.slot.path),
      slotCapacity(o) ?? null, o.slot.availableWidth ?? null, o.inViewport && isPainted(o) ? 1 : 0
    ])
  }));

  const data = {summary, keys: keyList, paths, screens: viewerScreens, capacity, hard, unseenGroups};
  if(compare) {
    const counts = {};
    const capped = {baseRunId: baseRun.runId, paired: compare.paired, counts};
    for(const name of ['truncatedOnlyInOther', 'newTruncationKeys', 'notRenderedInOther', 'truncatedOnlyInBase', 'widthDelta']) {
      counts[name] = compare[name].length;
      capped[name] = compare[name].slice(0, COMPARE_ROWS_CAP);
    }

    data.compare = capped;
  }

  return data;
}

function writeHtml(file, data) {
  const here = import.meta.dirname;
  const read = (name) => fs.readFileSync(path.join(here, name), 'utf8');
  // * "<" is escaped so no text of a string can close the script element
  const json = JSON.stringify(data).replace(/</g, '\\u003c');
  const html = read('viewer.html')
  .replace('/*CSS*/', () => read('viewer.css'))
  .replace('/*DATA*/', () => json)
  .replace('/*JS*/', () => read('viewer.js'));
  fs.writeFileSync(file, html);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const runDir = path.resolve(args.runDir);
  const {run, screens, missed} = loadRun(runDir);
  const universe = await loadUniverse({fetchExport: args.fetchExport});
  const keys = buildKeys(screens);
  const summary = {...buildSummary({run, screens, keys, universe}), screensMissed: missed.length};
  const truncated = buildTruncated(keys);
  // * coverage is measured against what a screen can draw; the rest is listed in summary.universe and the class files
  const classes = classifyUniverse(universe);
  const split = splitUniverse(universe, classes, Object.keys(keys));
  summary.universe = universeSummary(universe, split, Object.keys(keys));
  const coverable = {...universe, keys: split.coverable};
  const {unseen, text, groups: unseenGroups} = unseenText(coverable, keys);

  let compare;
  let baseRun;
  if(args.compare) {
    const base = loadRun(path.resolve(args.compare));
    baseRun = base.run;
    compare = compareRuns(base.screens, screens);
    summary.compare = {
      baseRunId: base.run.runId,
      paired: compare.paired,
      truncatedOnlyInOther: compare.truncatedOnlyInOther.length,
      truncatedOnlyInBase: compare.truncatedOnlyInBase.length,
      newTruncationKeys: compare.newTruncationKeys.length,
      notRenderedInOther: compare.notRenderedInOther.length,
      medianWidthRatio: compare.widthDelta.length ? median(compare.widthDelta.map((item) => item.ratio)) : null
    };
  }

  const out = path.join(runDir, 'report');
  fs.mkdirSync(out, {recursive: true});
  const write = (name, value) => fs.writeFileSync(path.join(out, name), typeof value === 'string' ? value : JSON.stringify(value, null, 2) + '\n');
  write('summary.json', summary);
  write('keys.json', keys);
  write('truncated.json', truncated);
  write('unseen.txt', text);
  write('dead.txt', deadText(split, classes));
  write('universe-classes.json', Object.fromEntries(Object.entries(classes).map(([key, entry]) => [key, {class: entry.class, reason: entry.reason, how: entry.how, files: entry.files.slice(0, 5)}])));
  if(compare) write('compare.json', compare);
  writeHtml(path.join(out, 'report.html'), buildViewerData({screens: [...screens, ...missed.map((screen) => ({...screen, occurrences: [], errors: [...new Set([...screen.errors ?? [], screen.failed || 'cut short'])]}))], keys, universe: coverable, summary, unseenGroups, compare, baseRun}));

  const s = summary;
  console.log(`${s.runId}: ${s.screens} screens (${s.screensWithErrors} with errors)${missed.length ? `, ${missed.length} more failed or cut short` : ''}`);
  const u = s.universe;
  console.log(`universe ${u.total}: ${Object.entries(u.classes).map(([name, c]) => `${name} ${c.keys}`).join(', ')}`);
  console.log(`coverage: ${u.seenCoverable}/${u.screenCoverable} screen-coverable keys (${u.coveragePercent}%)`);
  console.log(`keys: ${s.seenKeys}/${s.totalKeys} seen, ${s.visibleKeys} visible, ${s.truncatedKeys} truncated, ${s.hardCandidates} hard candidates, ${unseen.length} unseen`);
  if(s.keysOutsideUniverse.length) console.log(`keys outside the universe: ${s.keysOutsideUniverse.length}`);
  if(compare) console.log('compare:', JSON.stringify(summary.compare));
  console.log(`report: ${path.join(out, 'report.html')}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
