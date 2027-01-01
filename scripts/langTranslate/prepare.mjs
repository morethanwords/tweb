// Splits what a language needs translated into task files, one per translator, with what each key needs to be
// translated well: its English, where it is drawn, its width budget, and what earlier translations said for it.
import {createRequire} from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import {PNG} from 'pngjs';
import {FIXTURE_SURFACES, isPainted, loadRun} from '../langShots/analyze.mjs';
import {scaled} from '../langShots/places.mjs';
import {keyPrefix, REPO_ROOT} from '../langShots/universe.mjs';
import {loadSource, pluralCategories, oneExamples, oneIsOnlyOne, scriptOf} from './source.mjs';
import {placeholdersOf} from './checks.mjs';
import {mainText} from './texts.mjs';
import {APPROVED_FILE, isText, readMeta, readTask} from './validate.mjs';

const require = createRequire(import.meta.url);
const {readWidths, WIDTHS_FILE} = require('../../src/scripts/lib/langWidths.js');

const CROPS_PER_KEY = 3;
const ITEMS_LISTED = 8;
const SAME_ENGLISH_LISTED = 8;
const CROP_PAD_X = 80;
const CROP_PAD_Y = 36;
const CROP_MIN_W = 360;
// * an area a little over the size stays whole: a translator sees a feature at once
const AREA_SLACK = 1.25;
const NO_CODE = '(not in the code)';

export function directionOf(lang) {
  const locale = new Intl.Locale(lang);
  const info = locale.getTextInfo?.() ?? locale.textInfo;
  return info?.direction === 'rtl';
}

const safeName = (key) => key.replace(/[^A-Za-z0-9._-]+/g, '_');
const areaName = (file) => file.replace(/^src\//, '').replace(/\.(tsx?|mjs|js)$/, '');

/**
 * A key is put with the feature it belongs to: of the files using it, the one using most keys of the same prefix
 * (`Stars.` keys used by a shared helper as well go with the Stars screens), then the one with fewer keys overall.
 */
function assignAreas(keys) {
  const byPrefix = new Map();
  const perFile = new Map();
  for(const [key, item] of Object.entries(keys)) {
    const prefix = keyPrefix(key);
    for(const file of item.files) {
      perFile.set(file, (perFile.get(file) ?? 0) + 1);
      const files = byPrefix.get(prefix) ?? new Map();
      files.set(file, (files.get(file) ?? 0) + 1);
      byPrefix.set(prefix, files);
    }
  }

  const areas = new Map();
  for(const [key, item] of Object.entries(keys)) {
    let area = `${NO_CODE}/${keyPrefix(key)}`;
    if(item.files.length) {
      const siblings = byPrefix.get(keyPrefix(key));
      const best = [...item.files].sort((a, b) => siblings.get(b) - siblings.get(a) || perFile.get(a) - perFile.get(b) || a.localeCompare(b))[0];
      area = areaName(best);
    }

    if(!areas.has(area)) areas.set(area, []);
    areas.get(area).push(key);
  }

  return [...areas.entries()]
  .sort(([a], [b]) => (a.startsWith(NO_CODE) - b.startsWith(NO_CODE)) || a.localeCompare(b))
  .map(([name, list]) => ({name, keys: list.sort()}));
}

export function packChunks(areas, size) {
  const chunks = [];
  let current = {areas: [], keys: []};
  const flush = () => {
    if(current.keys.length) chunks.push(current);
    current = {areas: [], keys: []};
  };

  for(const area of areas) {
    if(area.keys.length > size * AREA_SLACK) {
      flush();
      const parts = Math.ceil(area.keys.length / size);
      const step = Math.ceil(area.keys.length / parts);
      for(let i = 0; i < area.keys.length; i += step) {
        chunks.push({areas: [`${area.name} (${i / step + 1}/${parts})`], keys: area.keys.slice(i, i + step)});
      }

      continue;
    }

    if(current.keys.length && current.keys.length + area.keys.length > size * AREA_SLACK) flush();
    current.areas.push(area.name);
    current.keys.push(...area.keys);
    if(current.keys.length >= size) flush();
  }

  flush();
  return chunks;
}

function readTm(file) {
  if(!file) return {byKey: {}, byEnglish: new Map()};
  const byKey = JSON.parse(fs.readFileSync(file, 'utf8'));
  const byEnglish = new Map();
  for(const entry of Object.values(byKey)) {
    if(!byEnglish.has(entry.en)) byEnglish.set(entry.en, entry);
  }

  return {byKey, byEnglish};
}

function tmFor(key, en, tm, lang) {
  const forms = typeof en === 'string' ? [en] : Object.values(en);
  const own = tm.byKey[key];
  const entry = own && forms.includes(own.en) ? own : forms.map((form) => tm.byEnglish.get(form)).find(Boolean);
  return entry?.candidates.map((candidate) => ({text: candidate.text ?? candidate[lang], src: candidate.src, en: entry.en === mainText(en) ? undefined : entry.en}));
}

/** Places of each key in a lang-shots run: the visible ones first, one per screen, desktop before mobile. */
function placesByKey(runDir, accountScreens) {
  const {screens} = loadRun(runDir);
  const byKey = new Map();
  for(const screen of screens) {
    if(!accountScreens && !FIXTURE_SURFACES.has(screen.surface)) continue;
    for(const occurrence of screen.occurrences) {
      if(!byKey.has(occurrence.key)) byKey.set(occurrence.key, []);
      byKey.get(occurrence.key).push({screen, occurrence});
    }
  }

  const rank = ({screen, occurrence: o}) => (o.visible ? 0 : 4) + (o.inViewport ? 0 : 2) + (o.parentKey ? 1 : 0) + (screen.viewport.name === 'mobile' ? 0.5 : 0);
  for(const places of byKey.values()) places.sort((a, b) => rank(a) - rank(b));
  return byKey;
}

function pickCrops(places) {
  const seen = new Set();
  const picked = [];
  for(const place of places) {
    if(!place.occurrence.visible || !place.occurrence.inViewport || !isPainted(place.occurrence) || seen.has(place.screen.item)) continue;
    seen.add(place.screen.item);
    picked.push(place);
    if(picked.length === CROPS_PER_KEY) break;
  }

  return picked;
}

// `scale`: pixels of the picture to one of the page, which `rect` is in
function cutCrop(png, rect, scale) {
  const bbox = scaled(rect, scale);
  const w = Math.min(png.width, Math.max(CROP_MIN_W * scale, Math.round(bbox.w) + 2 * CROP_PAD_X * scale));
  const h = Math.min(png.height, Math.round(bbox.h) + 2 * CROP_PAD_Y * scale);
  const x0 = Math.max(0, Math.min(png.width - w, Math.round(bbox.x + bbox.w / 2 - w / 2)));
  const y0 = Math.max(0, Math.min(png.height - h, Math.round(bbox.y - CROP_PAD_Y * scale)));
  const crop = new PNG({width: w, height: h});
  PNG.bitblt(png, crop, x0, y0, w, h, 0, 0);
  const left = Math.round(bbox.x - x0) - 2, top = Math.round(bbox.y - y0) - 2;
  const right = Math.round(bbox.x + bbox.w - x0) + 1, bottom = Math.round(bbox.y + bbox.h - y0) + 1;
  const paint = (x, y) => {
    if(x < 0 || y < 0 || x >= w || y >= h) return;
    const i = (y * w + x) * 4;
    crop.data[i] = 230; crop.data[i + 1] = 30; crop.data[i + 2] = 30; crop.data[i + 3] = 255;
  };

  for(let x = left; x <= right; ++x) { paint(x, top); paint(x, bottom); }
  for(let y = top; y <= bottom; ++y) { paint(left, y); paint(right, y); }
  return PNG.sync.write(crop);
}

/** Cuts every crop asked for, reading each screenshot once. */
function writeCrops(runDir, requests, outDir) {
  const byScreen = new Map();
  for(const request of requests) {
    if(!request.screen.screenshot) {
      request.target.crop = null;
      request.target.note = 'its screenshot failed';
      continue;
    }

    if(!byScreen.has(request.screen.screenId)) byScreen.set(request.screen.screenId, []);
    byScreen.get(request.screen.screenId).push(request);
  }

  fs.mkdirSync(path.join(outDir, 'crops'), {recursive: true});
  for(const list of byScreen.values()) {
    const png = PNG.sync.read(fs.readFileSync(path.join(runDir, 'screens', list[0].screen.screenshot)));
    const {shotSize} = list[0].screen;
    const scale = shotSize?.w ? png.width / shotSize.w : 1;
    for(const request of list) {
      const {bbox} = request.occurrence;
      if(bbox.y * scale >= png.height || bbox.x * scale >= png.width || bbox.y + bbox.h <= 0) {
        request.target.crop = null;
        request.target.note = 'below the screenshot';
        continue;
      }

      fs.writeFileSync(path.join(outDir, request.target.crop), cutCrop(png, bbox, scale));
    }
  }
}

function screensFor(key, places, cropRequests) {
  if(!places?.length) return;
  const items = [...new Set(places.map((place) => place.screen.item))];
  const crops = pickCrops(places).map((place, i) => {
    const target = {
      crop: `crops/${safeName(key)}--${i + 1}.png`,
      screen: place.screen.screenId,
      text: place.occurrence.text.slice(0, 200),
      truncated: place.occurrence.truncated || undefined
    };
    cropRequests.push({...place, target});
    return target;
  });

  return {places: places.length, items: items.slice(0, ITEMS_LISTED), moreItems: Math.max(0, items.length - ITEMS_LISTED) || undefined, crops};
}

function indexMarkdown(meta, chunks) {
  const rows = chunks.map((chunk) => {
    const n = (fn) => chunk.task.keys.filter(fn).length;
    const areas = chunk.areas.slice(0, 4).join(', ') + (chunk.areas.length > 4 ? `, … (${chunk.areas.length})` : '');
    return `| ${chunk.id} | ${chunk.task.keys.length} | ${n((k) => k.plural)} | ${n((k) => k.width)} (${n((k) => k.width?.hard)}) | ${n((k) => k.screens)} | ${n((k) => k.tm)} | ${areas} |`;
  });
  const total = chunks.reduce((sum, chunk) => sum + chunk.task.keys.length, 0);
  return `# ${meta.lang}: ${total} keys in ${chunks.length} chunks

Plural forms of ${meta.lang}: ${meta.pluralCategories.join(', ')}${meta.oneOnly ? '' : ` (\`one\` also takes ${oneExamples(meta.lang).join(', ')}, …: it shows the count)`}. Script ${meta.script ?? '?'}, ${meta.rtl ? 'right to left' : 'left to right'}.
English: platform export (${meta.exportSource}) over the local lang.ts. Screens: ${meta.run ?? 'none'}. Memory: ${meta.tm ?? 'none'}.${meta.approvedKeys ? `\nApproved on the platform, not translated again: ${meta.approvedKeys} keys (\`${APPROVED_FILE}\`, from ${meta.approved}); they are the model in \`tm\` (\`approved: true\`) and \`approvedNearby\`.` : ''}

A translator gets \`tasks/<id>.json\` and writes \`out/<id>.json\`:
\`{"strings": {"Key": "text", "PluralKey": {${meta.pluralCategories.map((form) => `"${form}": "…"`).join(', ')}}}, "notes": {"Key": "code: why"}}\`.
Check it: \`pnpm lang:translate validate ${meta.dir} <id>\` (all: without <id>). Then \`merge\` and \`preview\`.

| chunk | keys | plural | width (hard) | screens | memory | areas |
|---|---|---|---|---|---|---|
${rows.join('\n')}
`;
}

const chunkId = (n) => String(n).padStart(2, '0');

/**
 * A translation of the English a refresh replaced is of other words: it goes, and validation calls the key missing.
 * The translations of `keys` in a chunk's output, read and taken out in memory: `write()` puts the file back without them.
 */
function staleOutputs(out, id, keys) {
  const file = path.join(out, 'out', `${id}.json`);
  if(!keys.length || !fs.existsSync(file)) return {dropped: [], write: () => {}};
  let json;
  try {
    json = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch(err) {
    throw new Error(`${file} is no JSON (${err.message}): fix it and refresh again, nothing was changed`);
  }

  const strings = json.strings && typeof json.strings === 'object' ? json.strings : json;
  const dropped = keys.filter((key) => key in strings);
  for(const key of dropped) {
    delete strings[key];
    delete json.notes?.[key];
  }

  return {dropped, write: () => dropped.length && fs.writeFileSync(file, JSON.stringify(json, null, 2) + '\n')};
}
const hasOutputs = (out) => fs.existsSync(path.join(out, 'out')) && fs.readdirSync(path.join(out, 'out')).some((name) => name.endsWith('.json'));

/**
 * The chunks of an earlier `prepare`, kept as they are: translators write against their key sets. A key that has come
 * into the set since goes into new chunks after them; one that has left stays where it is, marked `gone`.
 */
function keepChunks(out, source, size, approved) {
  const meta = readMeta(out);
  const chunks = meta.chunks.map(({id, areas}) => {
    const task = readTask(out, id);
    const keys = task.keys.map((item) => item.key).filter((key) => !approved.has(key));
    return {id, areas, keys, old: new Map(task.keys.map((item) => [item.key, item]))};
  });
  const placed = new Set(chunks.flatMap((chunk) => chunk.keys));
  const fresh = Object.fromEntries(Object.entries(source).filter(([key]) => !placed.has(key)));
  const last = Math.max(0, ...chunks.map((chunk) => Number(chunk.id)));
  const added = packChunks(assignAreas(fresh), size).map((chunk, i) => ({...chunk, id: chunkId(last + i + 1)}));
  return {meta, chunks: [...chunks, ...added], added: Object.keys(fresh).length};
}

const APPROVED_NEARBY = 3;
const parentOf = (key) => key.includes('.') ? key.slice(0, key.lastIndexOf('.')) : undefined;

/**
 * Strings people approved on the platform are not translated again: they leave every task, are snapshotted with their
 * English into the directory for `validate` and `merge`, and stand beside the keys that share their English (in `tm`,
 * marked `approved`) or their dotted parent (`approvedNearby`) as the model.
 */
function readApproved(file, source) {
  if(!file) return {strings: {}, keys: new Set(), dropped: []};
  const all = JSON.parse(fs.readFileSync(file, 'utf8'));
  const keys = new Set(Object.keys(all).filter((key) => source[key]));
  if(Object.keys(all).length && !keys.size) throw new Error(`${file}: none of its keys is an English key; it takes {key: text}`);
  const broken = [...keys].filter((key) => !isText(all[key]));
  if(broken.length) throw new Error(`${file}: not a text or plural forms of texts: ${broken.join(', ')}`);
  const strings = Object.fromEntries([...keys].map((key) => [key, all[key]]));
  return {strings, keys, dropped: Object.keys(all).filter((key) => !keys.has(key))};
}

function approvedReferences(approved, source) {
  const byEnglish = new Map();
  const byParent = new Map();
  for(const key of approved.keys) {
    const ref = {key, text: approved.strings[key]};
    const text = mainText(source[key].en);
    if(!byEnglish.has(text)) byEnglish.set(text, []);
    byEnglish.get(text).push(ref);
    const parent = parentOf(key);
    if(!parent) continue;
    if(!byParent.has(parent)) byParent.set(parent, []);
    byParent.get(parent).push(ref);
  }

  return (key, en) => {
    const same = byEnglish.get(mainText(en)) ?? [];
    const nearby = (byParent.get(parentOf(key)) ?? []).filter((ref) => !same.includes(ref)).slice(0, APPROVED_NEARBY);
    return {same, nearby};
  };
}

/**
 * `refresh` keeps the chunks of the directory and rebuilds only what each key carries (screens, crops, width budgets,
 * memory, English); a new partition of a directory translators have written into is refused. `partitionFrom` takes
 * the chunks of another language's directory, so that chunk NN holds the same keys in every language.
 */
export async function prepare({lang, out, chunk: size = 250, run, tm: tmFile, fetchExport = true, refresh = false, partitionFrom, accountScreens = false, approved: approvedFile}) {
  if(!refresh && hasOutputs(out)) {
    throw new Error(`${out} has translator outputs in out/: a new partition would change what they were written against; use --refresh`);
  }

  if(refresh && !fs.existsSync(path.join(out, 'meta.json'))) throw new Error(`${out} has no meta.json to refresh`);
  const {keys: english, exportSource} = await loadSource({fetchExport});
  if(refresh && partitionFrom) throw new Error('--refresh keeps the directory\'s own chunks: --partition-from is for a new one');
  const ownMeta = refresh ? readMeta(out) : undefined;
  if(refresh && ownMeta.lang !== lang) throw new Error(`${out} is of ${ownMeta.lang}, not ${lang}`);
  const fromMeta = (name) => ownMeta?.[name] ? path.resolve(REPO_ROOT, ownMeta[name]) : undefined;
  run ??= fromMeta('run');
  tmFile ??= fromMeta('tm');
  approvedFile ??= fromMeta('approved');
  // * prepare writes the snapshot and clears tasks/ and crops/
  const generated = ['tasks', 'crops', 'out'].map((name) => path.resolve(out, name));
  if(approvedFile && (path.resolve(approvedFile) === path.resolve(out, APPROVED_FILE) || generated.some((dir) => !path.relative(dir, path.resolve(approvedFile)).startsWith('..')))) {
    throw new Error(`--approved ${approvedFile} is among what prepare writes: keep the approved strings elsewhere`);
  }
  const approved = readApproved(approvedFile, english);
  const approvedFor = approvedReferences(approved, english);
  const source = Object.fromEntries(Object.entries(english).filter(([key]) => !approved.keys.has(key)));
  const kept = refresh ? keepChunks(out, source, size, approved.keys) : partitionFrom ? keepChunks(partitionFrom, source, size, approved.keys) : undefined;
  const widths = readWidths();
  const tm = readTm(tmFile);
  const places = run ? placesByKey(run, accountScreens) : new Map();
  const chunks = kept?.chunks ?? packChunks(assignAreas(source), size).map((chunk, i) => ({...chunk, id: chunkId(i + 1)}));

  const chunkOf = new Map();
  const byEnglish = new Map();
  for(const chunk of chunks) {
    for(const key of chunk.keys) {
      chunkOf.set(key, chunk.id);
      if(!source[key]) continue;
      const text = mainText(source[key].en);
      if(!byEnglish.has(text)) byEnglish.set(text, []);
      byEnglish.get(text).push(key);
    }
  }

  // * tasks are rewritten in place, never removed first: out/ and the chunk numbering stay as they were
  if(!refresh) fs.rmSync(path.join(out, 'tasks'), {recursive: true, force: true});
  fs.mkdirSync(path.join(out, 'tasks'), {recursive: true});
  fs.mkdirSync(path.join(out, 'out'), {recursive: true});
  const categories = pluralCategories(lang);
  const now = new Date().toISOString();
  const meta = {
    lang, dir: path.relative(REPO_ROOT, out), pluralCategories: categories, oneOnly: oneIsOnlyOne(lang), script: scriptOf(lang),
    rtl: directionOf(lang), createdAt: refresh ? kept.meta.createdAt : now, refreshedAt: refresh ? now : undefined,
    partitionFrom: partitionFrom ? path.relative(REPO_ROOT, partitionFrom) : kept?.meta.partitionFrom, exportSource,
    run: run ? path.relative(REPO_ROOT, run) : null, tm: tmFile ? path.relative(REPO_ROOT, tmFile) : null,
    widths: path.relative(REPO_ROOT, WIDTHS_FILE), chunkSize: kept?.meta.chunkSize ?? size,
    approved: approvedFile ? path.relative(REPO_ROOT, approvedFile) : undefined, approvedKeys: approved.keys.size || undefined, chunks: []
  };

  const cropRequests = [];
  const stale = [];
  let gone = 0;
  for(const chunk of chunks) {
    const keys = chunk.keys.map((key) => {
      if(!source[key]) {
        ++gone;
        const {screens: _, ...old} = chunk.old.get(key);
        // * another language's task carries its own memory and notes
        return partitionFrom ? {key, en: old.en, gone: true} : {...old, gone: true};
      }

      const {en, enLocal, files, class: usage} = source[key];
      const text = mainText(en);
      const width = widths[key];
      const same = byEnglish.get(text).filter((other) => other !== key);
      const models = approvedFor(key, en);
      const memory = [...models.same.map(({key: from, text: model}) => ({text: model, src: 'approved', key: from, approved: true})), ...(tmFor(key, en, tm, lang) ?? [])];
      return {
        key,
        en,
        enLocal,
        plural: typeof en !== 'string' || undefined,
        placeholders: [...new Set((typeof en === 'string' ? [en] : Object.values(en)).flatMap(placeholdersOf))],
        files: files.slice(0, 6),
        usage: usage === 'screen' ? undefined : usage,
        width: width ? {n: width.n, hard: width.hard || undefined, slot: width.slot} : undefined,
        screens: screensFor(key, places.get(key), cropRequests),
        tm: memory.length ? memory : undefined,
        approvedNearby: models.nearby.length ? models.nearby : undefined,
        sameEnglish: same.length ? same.slice(0, SAME_ENGLISH_LISTED).map((other) => ({key: other, chunk: chunkOf.get(other)})) : undefined
      };
    });

    const changed = keys.filter((item) => refresh && !item.gone && chunk.old?.has(item.key) && JSON.stringify(chunk.old.get(item.key).en) !== JSON.stringify(item.en));
    chunk.changed = changed.map((item) => item.key);
    chunk.task = {lang, chunk: chunk.id, pluralCategories: categories, output: `out/${chunk.id}.json`, areas: chunk.areas, keys};
    meta.chunks.push({id: chunk.id, keys: keys.length, areas: chunk.areas});
  }

  // * every output read before anything is written: a refresh that fails on one changes nothing, and the next finds the
  // * same English changed
  const outputs = chunks.map((chunk) => staleOutputs(out, chunk.id, chunk.changed ?? []));
  // * before the tasks: a refresh stopped in between finds the English still changed and drops the rest next time
  for(const {dropped, write} of outputs) {
    write();
    stale.push(...dropped);
  }

  fs.rmSync(path.join(out, 'crops'), {recursive: true, force: true});
  if(run) writeCrops(run, cropRequests, out);
  for(const chunk of chunks) {
    fs.writeFileSync(path.join(out, 'tasks', `${chunk.id}.json`), JSON.stringify(chunk.task, null, 1) + '\n');
  }

  const snapshot = Object.fromEntries([...approved.keys].sort().map((key) => [key, {en: english[key].en, text: approved.strings[key], width: widths[key] ? {n: widths[key].n, hard: widths[key].hard || undefined} : undefined}]));
  if(approved.keys.size) fs.writeFileSync(path.join(out, APPROVED_FILE), JSON.stringify(snapshot, null, 1) + '\n');
  else fs.rmSync(path.join(out, APPROVED_FILE), {force: true});
  fs.writeFileSync(path.join(out, 'meta.json'), JSON.stringify(meta, null, 1) + '\n');
  fs.writeFileSync(path.join(out, 'INDEX.md'), indexMarkdown(meta, chunks));
  return {
    keys: Object.keys(source).length, chunks: chunks.length, crops: cropRequests.filter((r) => r.target.crop).length, dir: out,
    added: kept?.added ?? 0, gone, stale, approved: approved.keys.size, approvedDropped: approved.dropped
  };
}
