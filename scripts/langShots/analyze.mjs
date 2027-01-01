import fs from 'node:fs';
import path from 'node:path';
import {keyPrefix} from './universe.mjs';
import {isPainted} from './places.mjs';
export {isPainted};

/** The screen a file or an id of its scrolled part belongs to; its own for the screen itself. */
export const screenOf = (name) => name.replace(/\.part\d+(?=--)/, '');

/**
 * `missed` are the screens that failed or were cut short: what they show is not what they are named for, so they and
 * their parts say nothing of a key.
 */
export function loadRun(runDir) {
  const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
  const runFile = path.join(runDir, 'run.json');
  const run = fs.existsSync(runFile) ? readJson(runFile) : {runId: path.basename(runDir)};
  const screensDir = path.join(runDir, 'screens');
  const all = fs.readdirSync(screensDir)
  .filter((name) => name.endsWith('.json'))
  .sort()
  .map((name) => ({name, screen: readJson(path.join(screensDir, name))}));
  // * a part's own record does not tell that the walk stopped among the parts, the screen's does
  const missed = all.filter(({screen}) => screen.failed || screen.partial);
  const missedNames = new Set(missed.map(({name}) => name));
  const screens = all.filter(({name}) => !missedNames.has(name) && !missedNames.has(screenOf(name)));
  return {run, screens: screens.map(({screen}) => screen), missed: missed.map(({screen}) => screen)};
}

export const roundTenth = (value) => Math.round(value * 10) / 10;
/** Of an even number of values, the upper of the middle two. */
export const median = (values) => [...values].sort((a, b) => a - b)[values.length >> 1];

const AVG_CHAR_TO_FONT = 2;
const MULTILINE_FACTOR = 0.9;
const UPPERCASE_DIVISOR = 1.2;

/**
 * A text that is seen and cut. A key nested in another one is cut with the one around it, which is the one to
 * shorten, so only that one counts.
 */
// * the screens of made-up data: the signed-in runners photograph the test account itself (its chats, links, the
// * BotFather chat with its bots' tokens), which leaves the machine only when asked for
export const FIXTURE_SURFACES = new Set(['popup', 'toast', 'auth', 'editor', 'media']);

export const isCut = (occurrence) => occurrence.visible && occurrence.truncated && !occurrence.parentKey;

export const cannotWrap = (slot) => /^(nowrap|pre)$/.test(slot.whiteSpace);

/**
 * The width a line of the key's text can get in its slot: `growWidth`, the line with the room the boxes beside it do
 * not use, where the scan measured it, else `availableWidth`, which gives the text none of its neighbours' (a slot
 * as wide as its text says nothing of the room around it). A key nested in another one shares the parent's slot,
 * and an attribute has no text slot, so neither has one. Nor has a text that stands whole on lines wider than the
 * width measured for it: the measure went wrong there. Where a line can wrap the measure ends within a word of the
 * probe, about a font size, so a whole line that much wider is the better measure.
 */
export function slotWidth(occurrence) {
  const {slot, kind, parentKey, rects, truncated} = occurrence;
  const width = slot.growWidth ?? slot.availableWidth ?? slot.width;
  if(kind !== 'text' || parentKey || !(slot.fontSize > 0)) {
    return;
  }

  const widest = truncated || !rects?.length ? 0 : Math.max(...rects.map((rect) => rect.w));
  if(widest - width > (cannotWrap(slot) ? 1.5 : slot.fontSize)) {
    return;
  }

  const best = Math.max(width, widest);
  return best > 0 ? best : undefined;
}

/**
 * How many en (half an em of the font, about an average letter) a slot holds: `2·W/S`; a slot of several lines
 * holds `lines` times that, less 10% for the breaks; capital letters are wider.
 */
export function budgetOf({width, fontSize, lines = 1, caps = false}) {
  let capacity = AVG_CHAR_TO_FONT * width / fontSize;
  if(lines > 1) {
    capacity *= lines * MULTILINE_FACTOR;
  }

  if(caps) {
    capacity /= UPPERCASE_DIVISOR;
  }

  return Math.round(capacity);
}

/**
 * The width a correct translation of an English text that wide can come to: the far end of the usual allowance of
 * interface localization, since a budget that turns translations away has to hold every one of common length. Short
 * texts grow the most: up to three times the English for a word or two (10 en), 2.5 times at 20 en, twice at 30,
 * 1.6 times at 50 and 1.4 from 70 on. The two shortest are above the usual 3 and 2 times counted in characters: an
 * en is a Latin letter, and a Cyrillic one is a fifth wider (a Kyrgyz pack needed 2.2 to 2.9 times at 8 to 13 en).
 * Drawn through those points, so that a longer text never asks for less.
 */
const TRANSLATED = [[0, 0], [10, 30], [20, 50], [30, 60], [50, 80], [70, 98]];
const TRANSLATED_PAST = 1.4;

export function translatedWidth(en) {
  const next = TRANSLATED.findIndex(([from]) => from > en);
  if(next === -1) {
    return Math.ceil(en * TRANSLATED_PAST);
  }

  const [from, low] = TRANSLATED[next - 1], [to, high] = TRANSLATED[next];
  return Math.ceil(low + (high - low) * (en - from) / (to - from));
}

// * a clamp is the room whatever the text laid out: the lines past it are cut
export const slotLines = (slot) => slot.lineClamp ?? slot.lines;
export const isCaps = (slot) => slot.textTransform === 'uppercase';

export function slotCapacity(occurrence) {
  const {slot} = occurrence;
  const width = slotWidth(occurrence);
  return width === undefined ? undefined : budgetOf({width, fontSize: slot.fontSize, lines: slotLines(slot), caps: isCaps(slot)});
}

/** A single line that cannot wrap and is cut with an ellipsis: the text there has a hard limit. */
export function isHardSlot(occurrence) {
  const {slot} = occurrence;
  return slot.lines === 1 && cannotWrap(slot) && slot.textOverflow === 'ellipsis';
}

export function placeOf(screen, occurrence) {
  const {key, form, kind, attr, text, bbox, visible, inViewport, parentKey, slot, truncated, truncation, overflowPx} = occurrence;
  return {
    screenId: screen.screenId,
    surface: screen.surface,
    item: screen.item,
    viewport: screen.viewport.name,
    // * seen means painted: a name or a tooltip on a control shown is in the run, not on the screen
    key, form, kind, attr, text: text.slice(0, 200), bbox, visible: visible && isPainted(occurrence), inViewport, parentKey, slot, truncated,
    truncation, overflowPx
  };
}

export function buildKeys(screens) {
  const keys = {};
  for(const screen of screens) {
    for(const occurrence of screen.occurrences) {
      const entry = keys[occurrence.key] ??= {places: []};
      const place = placeOf(screen, occurrence);
      place.capacity = slotCapacity(occurrence);
      place.hard = isHardSlot(occurrence);
      entry.places.push(place);
    }
  }

  for(const entry of Object.values(keys)) {
    const measured = entry.places.filter((place) => place.visible && place.capacity !== undefined);
    entry.visible = entry.places.some((place) => place.visible);
    entry.truncated = entry.places.some(isCut);
    entry.capacity = measured.length ? Math.min(...measured.map((place) => place.capacity)) : null;
    entry.hardCandidate = measured.some((place) => place.hard);
  }

  return keys;
}

function countBySurface(screens) {
  const out = {};
  for(const screen of screens) {
    const row = out[screen.surface] ??= {screens: 0, occurrences: 0, truncated: 0, keys: new Set(), visibleKeys: new Set(), truncatedKeys: new Set()};
    row.screens++;
    for(const occurrence of screen.occurrences) {
      row.occurrences++;
      row.keys.add(occurrence.key);
      if(occurrence.visible && isPainted(occurrence)) {
        row.visibleKeys.add(occurrence.key);
        if(isCut(occurrence)) {
          row.truncated++;
          row.truncatedKeys.add(occurrence.key);
        }
      }
    }
  }

  return Object.fromEntries(Object.entries(out).map(([surface, row]) => [surface, {
    screens: row.screens,
    occurrences: row.occurrences,
    keys: row.keys.size,
    visibleKeys: row.visibleKeys.size,
    truncatedKeys: row.truncatedKeys.size,
    truncatedPlaces: row.truncated
  }]));
}

export function buildSummary({run, screens, keys, universe}) {
  const seen = Object.keys(keys);
  const inUniverse = new Set(universe.keys);
  return {
    runId: run.runId,
    lang: run.lang,
    pack: run.pack,
    commit: run.commit,
    screens: screens.length,
    screensWithErrors: screens.filter((screen) => screen.errors?.length).length,
    totalKeys: universe.keys.length,
    exportSource: universe.exportSource,
    seenKeys: seen.filter((key) => inUniverse.has(key)).length,
    visibleKeys: seen.filter((key) => inUniverse.has(key) && keys[key].visible).length,
    truncatedKeys: seen.filter((key) => keys[key].truncated).length,
    hardCandidates: seen.filter((key) => keys[key].hardCandidate).length,
    keysOutsideUniverse: seen.filter((key) => !inUniverse.has(key)),
    bySurface: countBySurface(screens)
  };
}

export function buildTruncated(keys) {
  const rows = [];
  for(const entry of Object.values(keys)) {
    for(const place of entry.places) {
      if(isCut(place)) {
        rows.push(place);
      }
    }
  }

  return rows.sort((a, b) => (b.overflowPx ?? 0) - (a.overflowPx ?? 0) || a.key.localeCompare(b.key));
}

export function unseenText(universe, keys) {
  const unseen = universe.keys.filter((key) => !keys[key]);
  const groups = new Map();
  for(const key of unseen) {
    const prefix = keyPrefix(key);
    if(!groups.has(prefix)) {
      groups.set(prefix, []);
    }

    groups.get(prefix).push(key);
  }

  const ordered = [...groups.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
  const text = ordered.map(([prefix, list]) => `## ${prefix} (${list.length})\n${list.join('\n')}\n`).join('\n');
  return {unseen, text, groups: ordered};
}
