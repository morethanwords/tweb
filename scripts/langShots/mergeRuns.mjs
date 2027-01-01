#!/usr/bin/env node
/*
 * Several runs of one pack as one, for what takes a single run (the exporter, a comparison, a phone check):
 *   node scripts/langShots/mergeRuns.mjs <out run dir> <run dir> [<run dir> …]
 * Of a screen that is in several, the first run's is taken, with the parts below its edge; one whose picture was deleted only after those that
 * have it, one that failed or was cut short only after all. The files are links, not copies: a run is gigabytes.
 * Runs of different packs are refused: the whole would pass for the first one's.
 */
import fs from 'node:fs';
import path from 'node:path';
import {screenOf} from './analyze.mjs';

const [out, ...runs] = process.argv.slice(2);
if(!out || !runs.length) {
  console.error('Usage: mergeRuns.mjs <out run dir> <run dir> [<run dir> …]');
  process.exit(2);
}

if(fs.existsSync(out)) {
  console.error(`${out} is there already`);
  process.exit(1);
}

const infos = runs.map((run) => JSON.parse(fs.readFileSync(path.join(run, 'run.json'), 'utf8')));
const [first] = infos;
const other = infos.findIndex(({lang, packHash}) => lang !== first.lang || packHash !== first.packHash);
if(other !== -1) {
  console.error(`${runs[other]} (${infos[other].lang}) was shot with another pack than ${runs[0]} (${first.lang})`);
  process.exit(1);
}

fs.mkdirSync(path.join(out, 'screens'), {recursive: true});
fs.writeFileSync(path.join(out, 'run.json'), JSON.stringify({
  ...first,
  runId: path.basename(out),
  runner: [...new Set(infos.flatMap(({runner}) => runner))],
  viewports: [...new Map(infos.flatMap(({viewports}) => viewports).map((viewport) => [viewport.name, viewport])).values()]
}, null, 2) + '\n');
const taken = new Map(), counts = runs.map(() => 0);
const pictureOf = (dir, {screenshot}) => screenshot && fs.existsSync(path.join(dir, screenshot)) ? screenshot : undefined;
const rankOf = (dir, record) => record.failed || record.partial ? 2 : pictureOf(dir, record) ? 0 : 1;
for(const [i, run] of runs.entries()) {
  const dir = path.join(run, 'screens');
  const screens = new Map();
  for(const name of fs.readdirSync(dir).filter((name) => name.endsWith('.json'))) {
    const record = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
    const screen = screens.get(screenOf(name)) ?? {i, dir, rank: 0, files: []};
    screen.rank = Math.max(screen.rank, rankOf(dir, record));
    screen.files.push(name, pictureOf(dir, record));
    screens.set(screenOf(name), screen);
  }

  for(const [name, screen] of screens) {
    // * parts whose screen is not there
    if(!screen.files.includes(name)) continue;
    if(!(taken.get(name)?.rank <= screen.rank)) taken.set(name, screen);
  }
}

for(const {i, dir, files} of taken.values()) {
  ++counts[i];
  for(const name of files) if(name) fs.linkSync(path.join(dir, name), path.join(out, 'screens', name));
}

runs.forEach((run, i) => console.log(`${run}: ${counts[i]} screens`));
