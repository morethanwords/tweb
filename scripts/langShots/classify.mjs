// Sorts the key universe into what a screen can show and what it cannot: see `classifyUniverse`.
import fs from 'node:fs';
import path from 'node:path';
import {REPO_ROOT} from './universe.mjs';
import walkSources from '../../src/tests/helpers/walkSources.ts';

export const CLASSES = {
  screen: 'screen-coverable',
  notification: 'translatable, not drawn: system and push notifications',
  keywords: 'translatable, not drawn: search synonyms (*.SearchKeywords)',
  developer: 'not for translators: developer tools',
  dead: 'dead: used nowhere in src/ (and not built dynamically)',
  serverOnly: 'dead: only in the server pack, not in lang.ts and not in the code'
};

export const OVERRIDES_FILE = path.join(import.meta.dirname, 'universe-exclusions.json');

// * Keys of the pack that code never names whole are not dead: they are not found by a literal
const SKIP_FILE = /^src\/(lang\.ts|langSign\.ts|scripts\/|tests\/|layer\.d\.ts|lib\/settingsSearch\/generated\.ts)|\.d\.ts$|\.test\.tsx?$/;
export const DEVELOPER_FILE = /^src\/components\/(popupSandbox|bubbleSandbox)\/|^src\/components\/widgetSandbox\/(sandbox|benchView)\.|^src\/lib\/(debug|langMarks)\/|sidebarLeft\/tabs\/experimental|^src\/components\/solidJsTabs\/tabs\/experimental/i;
const NOTIFICATION_FILE = /^src\/lib\/(uiNotificationsManager|webPushApiManager)\.ts$|^src\/lib\/serviceWorker\//;
const MIN_PREFIX = 4;

/** literal key → files naming it whole; dynamic prefix (`Prefix.${x}`, `'Prefix.' + x`) → files building keys from it. */
export function scanUsages(root = REPO_ROOT) {
  const literals = new Map();
  const prefixes = new Map();
  const constructed = new Map();
  const add = (map, name, file) => {
    if(!map.has(name)) map.set(name, new Set());
    map.get(name).add(file);
  };

  for(const file of walkSources(path.join(root, 'src'), ['vendor', 'node_modules'])) {
    const rel = path.relative(root, file).split(path.sep).join('/');
    if(SKIP_FILE.test(rel)) continue;
    const text = fs.readFileSync(file, 'utf8');
    for(const m of text.matchAll(/(['"`])([A-Za-z0-9][\w.]*)\1/g)) {
      add(literals, m[2], rel);
      // * `'Stars.TopUp.Label_'` and `'Prefix.'` are only the start of the key
      if(/[._]$/.test(m[2]) && m[2].length >= MIN_PREFIX) add(prefixes, m[2], rel);
    }

    for(const m of text.matchAll(/['"]([A-Za-z][\w.]*)['"]\s*\+|`([A-Za-z][\w.]*)\$\{/g)) {
      const prefix = m[1] ?? m[2];
      if(prefix.length >= MIN_PREFIX) add(prefixes, prefix, rel);
    }

    // * `key = 'X'; … key += 'ByYou'`: combine each literal assigned to `name` with the literal suffixes appended to it
    for(const name of new Set([...text.matchAll(/\b(\w+)\s*\+=\s*['"`]/g)].map((m) => m[1]))) {
      const rhses = [...text.matchAll(new RegExp(`\\b${name}\\s*\\+=\\s*([^;\\n]+)`, 'g'))].map((m) => m[1].trim());
      const literalSuffixes = rhses.map((r) => r.match(/^(['"])([.\w]+)\1$/)?.[2]);
      if(!literalSuffixes.every(Boolean)) continue;
      const suffixes = [...new Set(literalSuffixes)];
      if(suffixes.length > 6) continue;
      const bases = new Set();
      for(const assigned of text.matchAll(new RegExp(`\\b${name}(?:\\s*:\\s*[\\w.]+)?\\s*=(?![=>])([^;\\n]+)`, 'g'))) {
        // * strip template literals so `${flag ? 'Enable' : 'Disable'}` does not leak inner branches as bases
        const plain = assigned[1].replace(/`[^`]*`/g, '');
        for(const [, , literal] of plain.matchAll(/(['"])([A-Za-z][\w.]*)\1/g)) {
          if(literal.length >= MIN_PREFIX) bases.add(literal);
        }
      }
      const combos = [''];
      for(const suffix of suffixes) {
        const len = combos.length;
        for(let i = 0; i < len; i++) combos.push(combos[i] + suffix);
      }
      for(const base of bases) {
        for(const combo of combos) {
          if(!combo) continue;
          const key = base + combo;
          if(!constructed.has(key)) constructed.set(key, {files: new Set(), base});
          constructed.get(key).files.add(rel);
        }
      }
    }
  }

  return {literals, prefixes, constructed};
}

export function readOverrides() {
  return JSON.parse(fs.readFileSync(OVERRIDES_FILE, 'utf8'));
}

function overrideFor(key, overrides) {
  for(const entry of overrides) {
    if(entry.key === key || (entry.prefix && key.startsWith(entry.prefix))) return entry;
  }
}

/**
 * key → {class, reason, files}. Order: the hand list, `*.SearchKeywords`, absent from the client, no use at all,
 * only developer files, only notification files; whatever is left is for screens.
 * `files` is where the key is used (a literal, else a built-from prefix).
 */
export function classifyUniverse(universe, {root = REPO_ROOT, usages = scanUsages(root), overrides = readOverrides()} = {}) {
  const prefixList = [...usages.prefixes.keys()].sort((a, b) => b.length - a.length);
  const result = {};
  for(const key of universe.keys) {
    let files = [...(usages.literals.get(key) ?? [])];
    let how = 'literal';
    if(!files.length) {
      const built = usages.constructed?.get(key);
      if(built) {
        files = [...built.files];
        how = `built from "${built.base}"`;
      } else {
        const prefix = prefixList.find((p) => key.startsWith(p));
        if(prefix) {
          files = [...usages.prefixes.get(prefix)];
          how = `built from "${prefix}"`;
        }
      }
    }

    const entry = {class: 'screen', reason: '', files, how: files.length ? how : 'none'};
    const manual = overrideFor(key, overrides);
    if(manual) {
      entry.class = manual.class;
      entry.reason = manual.reason;
    } else if(key.endsWith('.SearchKeywords')) {
      entry.class = 'keywords';
      entry.reason = 'search synonyms, translated per language, never drawn';
    } else if(!universe.local.has(key) && !files.length) {
      entry.class = 'serverOnly';
      entry.reason = 'in the server export only';
    } else if(!files.length) {
      entry.class = 'dead';
      entry.reason = 'no literal and no dynamic construction in src/';
    } else if(files.every((f) => DEVELOPER_FILE.test(f))) {
      entry.class = 'developer';
      entry.reason = 'used only by developer tools';
    } else if(files.every((f) => NOTIFICATION_FILE.test(f))) {
      entry.class = 'notification';
      entry.reason = 'used only by the notification code (drawn by the OS)';
    }

    result[key] = entry;
  }

  return result;
}

/** Keys seen on a screen are screen-coverable whatever the sources say: what is drawn is drawn. */
export function splitUniverse(universe, classes, seenKeys) {
  const seen = new Set(seenKeys);
  const byClass = Object.fromEntries(Object.keys(CLASSES).map((name) => [name, []]));
  const overridden = [];
  for(const key of universe.keys) {
    let name = classes[key].class;
    if(name !== 'screen' && seen.has(key)) {
      overridden.push(key);
      name = 'screen';
    }

    byClass[name].push(key);
  }

  return {byClass, overridden, coverable: byClass.screen};
}

export function universeSummary(universe, split, seenKeys) {
  const seen = new Set(seenKeys);
  const counts = Object.fromEntries(Object.entries(split.byClass).map(([name, list]) => [name, list.length]));
  const seenCoverable = split.coverable.filter((key) => seen.has(key)).length;
  return {
    total: universe.keys.length,
    classes: Object.fromEntries(Object.entries(CLASSES).map(([name, title]) => [name, {title, keys: counts[name]}])),
    translatable: counts.screen + counts.notification + counts.keywords,
    screenCoverable: counts.screen,
    seenCoverable,
    coveragePercent: counts.screen ? Math.round(seenCoverable / counts.screen * 1000) / 10 : 0,
    seenOverridden: split.overridden.length
  };
}

export function deadText(split, classes) {
  const lines = [];
  for(const name of ['dead', 'serverOnly']) {
    lines.push(`## ${CLASSES[name]} (${split.byClass[name].length})`, ...split.byClass[name].map((key) => classes[key].reason !== 'no literal and no dynamic construction in src/' && classes[key].reason !== 'in the server export only' ? `${key}\t${classes[key].reason}` : key), '');
  }

  return lines.join('\n');
}
