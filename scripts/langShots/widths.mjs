/*
 * Width budgets of the English pack, from lang-shots runs:
 *   node scripts/langShots/widths.mjs <runDir> [<runDir> …]
 * Writes src/scripts/in/langWidths.json and leaves the evidence in <first runDir>/report/widths.json and widths.md:
 * every place a budget was taken from, the keys whose English does not fit its slot, the single lines left without
 * a budget, the components the catalog does not name yet.
 *
 * A budget is counted in en, half an em of the slot's font: N = 2·W/S, where W is the width a line of the text can
 * get in the slot and S the font size (`slotCapacity`). A key takes the least N of the bounded slots its English
 * fits and that have room measured past the text (`roomPast`).
 *
 * A budget is a hint unless it is `hard`, and then a wider translation is turned away, so a hard budget
 * that is wrong costs a wrong word on every screen, where a soft one that is too generous costs an ellipsis on the
 * narrowest. It is hard only when all of this holds (`softReason`): the slot is a single line that cannot wrap and
 * ends in an ellipsis, measured on the narrowest screens the app has (a phone's width, the left column at its least);
 * the English fits every slot the key was seen in; a translation of common length fits it (`translatedWidth`) — a
 * slot made for the English alone is a layout to fix, not a vocabulary; and it is not far tighter than the key's
 * other places.
 *
 * The English must fit its own budget by `measureEn`. Where a screen shows the English itself, whole, in
 * a slot counted a little narrower (the rounding, a bolder face, the 0.9 of several lines), the budget is the
 * English's width: the screen is the better evidence. What is left over is a finding: the English is cut on that
 * screen, or would be with the values a placeholder is measured by.
 *
 * The file holds what the given runs saw and nothing else: a key they did not see loses its budget, so pass the
 * runs that cover everything.
 */
import {createRequire} from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import {budgetOf, cannotWrap, isCaps, isCut, isHardSlot, loadRun, median, roundTenth, slotLines, slotWidth, translatedWidth} from './analyze.mjs';
import {componentOf} from './widthsCatalog.mjs';
import {literalText, measureEn} from './widthsMeasure.mjs';

const require = createRequire(import.meta.url);
const {readLangStrings} = require('../../src/scripts/lib/readLangStrings.js');
const {WIDTHS_FILE} = require('../../src/scripts/lib/langWidths.js');

const MAX_BUDGET = 1000;

const runDirs = process.argv.slice(2).filter((arg) => !arg.startsWith('--'));
if(!runDirs.length) {
  console.error('usage: node scripts/langShots/widths.mjs <runDir> [<runDir> …]');
  process.exit(1);
}

const english = new Map();
for(const {key, value} of readLangStrings()) {
  if(!english.has(key)) english.set(key, []);
  english.get(key).push(value);
}

// * a key is as wide as its widest form
const widthOf = (forms) => Math.max(...forms.map(measureEn));
const sameText = (a, b) => a.replace(/\s+/g, ' ').trim().toLowerCase() === b.replace(/\s+/g, ' ').trim().toLowerCase();
// * past the rounding of N, a slot counted narrower than what it shows was not measured well enough to turn anything away
const ROUNDING = 1;

/*
 * The room found on the line past the text. A box that is as wide as its text and grows with it (a button beside
 * another, a row's value beside its title) has no width of its own: it takes its neighbours'. `availableWidth` gives
 * it none of theirs, so a line with no room by it only says that the English fits, and such a place gives no
 * budget. `growWidth` (scans that have it) gives it what the neighbours do not use: that is the room the text
 * really has, and the place's budget — a soft one, since it shrinks as the neighbours' own text grows. With none
 * there either the row is full: still no budget (it would be the English's own width), and a layout to look at.
 * A width the scan did not probe at all is the cutting box's own, which the text may share with anything.
 */
const ROOM_MIN = 2;
const NARROW = 480;
const widestLine = ({rects}) => Math.max(...rects.map((rect) => rect.w));
const roomPast = (occurrence, width) => width !== undefined && width - widestLine(occurrence) > ROOM_MIN;

function placeOf(screen, occurrence, forms) {
  const {slot} = occurrence;
  // * the budget is counted from the width as the file keeps it, so that it can be counted again from the file
  const width = slotWidth(occurrence);
  const size = width === undefined ? undefined : {w: roundTenth(width), s: slot.fontSize, lines: slotLines(slot), caps: isCaps(slot)};
  const counted = size && budgetOf({width: size.w, fontSize: size.s, lines: size.lines, caps: size.caps});
  const component = componentOf(occurrence);
  const single = slot.lines === 1 && cannotWrap(slot);
  const cut = isCut(occurrence);
  // * a form seen whole fits: what it says is its own width, not the widest form's
  const shown = cut ? undefined : forms.find((form) => {
    const literal = literalText(form);
    return literal !== undefined && sameText(literal, occurrence.text);
  });
  const shownEn = shown === undefined ? undefined : measureEn(shown);
  const asEnglish = counted !== undefined && shownEn > counted;
  const capacity = asEnglish ? shownEn : counted;
  const ownRoom = roomPast(occurrence, slot.availableWidth);
  // * the budget is counted from `growWidth`: past `availableWidth` that room is the neighbours', gone as they grow
  const borrowed = roomPast(occurrence, slot.growWidth) && (!ownRoom || slot.growWidth - slot.availableWidth > ROOM_MIN);
  return {
    screenId: screen.screenId,
    component,
    single,
    capacity,
    asEnglish,
    hard: isHardSlot(occurrence) && ownRoom && !(asEnglish && shownEn - counted > ROUNDING),
    borrowed,
    // * a phone's width, where a slot sized by the window is at its narrowest; Settings' column is held at its least
    // * width by its runner whatever the window
    narrow: screen.viewport.w <= NARROW || screen.surface === 'settings',
    noRoom: !cut && slot.lines === 1 && !ownRoom && !borrowed,
    // * the neighbours' room was not looked at
    unmeasured: slot.growWidth === undefined,
    cut,
    text: occurrence.text.slice(0, 80),
    ...size
  };
}

const places = new Map();
const runIds = [];
for(const runDir of runDirs) {
  const {run, screens} = loadRun(runDir);
  // * a translated run's lines, room and cuts are the translation's: the budgets are the English's
  if(run.lang !== 'en') throw new Error(`${run.runId} is a run of a "${run.lang}" pack: budgets are measured on English runs`);
  runIds.push(run.runId);
  for(const screen of screens) {
    for(const occurrence of screen.occurrences) {
      if(!occurrence.visible || occurrence.kind !== 'text' || occurrence.parentKey || !english.has(occurrence.key)) continue;
      if(!places.has(occurrence.key)) places.set(occurrence.key, []);
      const forms = english.get(occurrence.key);
      places.get(occurrence.key).push(placeOf(screen, occurrence, forms));
    }
  }
}

const tightest = (list) => list.reduce((least, place) => {
  // * of two slots as tight, the one that cuts is the evidence
  return !least || place.capacity < least.capacity || (place.capacity === least.capacity && place.hard && !least.hard) ? place : least;
}, undefined);

// * a place this much tighter than the key's usual one is one cramped screen, not the key's slot
const OUTLIER = 0.6;

/** Why the budget taken from `best` is a hint only; nothing when it is hard. */
function softReason(best, fitting, en, over, list) {
  if(list.some((place) => place.cut && !over.includes(place))) return 'the English is cut in a slot whose room was not measured';
  if(best.borrowed) return 'takes the room its neighbours do not use: it shrinks as their text grows';
  if(!best.narrow) return 'its slot not measured on a phone-wide screen, where a slot of the window is narrowest';
  if(!best.hard) return 'the slot wraps, has no room of its own or does not cut with an ellipsis';
  if(over.length) return 'the English is wider than one of its slots';
  if(best.capacity < translatedWidth(en)) return 'no headroom: the slot holds little more than the English';
  if(best.capacity < OUTLIER * median(fitting.map((place) => place.capacity))) return 'far tighter than its other places';
}

const keys = {};
const evidence = {};
const cramped = [];
const overBudget = [];
const untaggedLines = [];
const slots = new Map();
let singleLineKeys = 0, singleLineTagged = 0;

for(const key of [...places.keys()].sort()) {
  const list = places.get(key);
  const en = widthOf(english.get(key));
  const bounded = list.filter((place) => place.component.bounded && place.capacity !== undefined);
  // * a place the English was seen cut in holds less than its estimate says
  const fitting = bounded.filter((place) => en <= place.capacity && !place.noRoom && !place.cut);
  // * a line with no room found past a shorter text than `measureEn` takes does not say that text would not fit
  const over = bounded.filter((place) => (en > place.capacity || place.cut) && !(place.noRoom && place.unmeasured));
  const full = bounded.find((place) => place.noRoom && !place.unmeasured);
  if(full) {
    cramped.push({key, en, n: full.capacity, wants: translatedWidth(en), slot: full.component.id, screenId: full.screenId, full: true});
  }

  const hasSingleLine = list.some((place) => place.single);
  const best = tightest(fitting);

  if(over.length) {
    const worst = tightest(over);
    overBudget.push({
      key, en, n: worst.capacity, slot: worst.component.id, hardSlot: worst.hard, cutOnScreen: over.some((place) => place.cut),
      places: over.length, screenId: worst.screenId, text: worst.text, tagged: best ? Math.min(best.capacity, MAX_BUDGET) : null
    });
  }

  if(hasSingleLine) {
    singleLineKeys++;
    if(best) singleLineTagged++;
    else {
      const line = list.find((place) => place.single);
      untaggedLines.push({
        key, en, slot: line.component.id, screenId: line.screenId,
        why: over.length ? 'English is wider than every measured slot' : (!line.component.bounded ? 'free text' :
          (!line.noRoom || line.capacity === undefined ? 'width not measured' : (line.unmeasured ?
            'as wide as its text: the room around it was not measured' : 'as wide as its text, and its neighbours have no room to give')))
      });
    }
  }

  if(!best) continue;

  const entry = keys[key] = {n: Math.min(best.capacity, MAX_BUDGET), slot: best.component.id, w: best.w, s: best.s};
  const soft = softReason(best, fitting, en, over, list);
  if(!soft) entry.hard = true;
  if(!full && best.hard && best.capacity < translatedWidth(en)) {
    cramped.push({key, en, n: best.capacity, wants: translatedWidth(en), slot: best.component.id, screenId: best.screenId});
  }
  if(best.lines > 1) entry.lines = best.lines;
  if(best.caps) entry.caps = true;
  if(best.asEnglish) entry.asEnglish = true;
  entry.at = best.screenId;
  evidence[key] = {en, soft, places: bounded.map(({component, ...place}) => ({...place, slot: component.id}))};

  for(const place of bounded) {
    const {id, kind, named} = place.component;
    if(!slots.has(id)) slots.set(id, {kind, named, places: 0, hardPlaces: 0, sizes: new Set(), lines: 1, caps: false, w: [Infinity, 0], n: [Infinity, 0], keys: new Set()});
    const slot = slots.get(id);
    slot.places++;
    if(place.hard) slot.hardPlaces++;
    slot.sizes.add(place.s);
    slot.lines = Math.max(slot.lines, place.lines);
    slot.caps ||= place.caps;
    slot.w = [Math.min(slot.w[0], place.w), Math.max(slot.w[1], place.w)];
    slot.n = [Math.min(slot.n[0], place.capacity), Math.max(slot.n[1], place.capacity)];
    if(place === best) slot.keys.add(key);
  }
}

const catalog = Object.fromEntries([...slots.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([id, slot]) => [id, {
  kind: slot.kind,
  // * whether its places give a hard budget: every one, some, or none
  hard: slot.hardPlaces === slot.places ? 'always' : (slot.hardPlaces ? 'sometimes' : 'never'),
  fontSize: [...slot.sizes].sort((a, b) => a - b),
  lines: slot.lines,
  caps: slot.caps,
  width: slot.w,
  n: slot.n,
  keys: slot.keys.size
}]));

// * one key per line: a regenerated file differs by the keys that changed
const lines = (object) => Object.entries(object).map(([name, value]) => `    ${JSON.stringify(name)}: ${JSON.stringify(value)}`).join(',\n');
// * written whole, then renamed: the lang watcher reads it as soon as it changes
fs.writeFileSync(WIDTHS_FILE + '.tmp', `{
  "generatedBy": "scripts/langShots/widths.mjs",
  "runs": ${JSON.stringify(runIds)},
  "slots": {
${lines(catalog)}
  },
  "keys": {
${lines(keys)}
  }
}
`);
fs.renameSync(WIDTHS_FILE + '.tmp', WIDTHS_FILE);

const tagged = Object.keys(keys);
const hardKeys = tagged.filter((key) => keys[key].hard);
const unnamed = [...slots.entries()].filter(([, slot]) => !slot.named).map(([id, slot]) => ({id, keys: slot.keys.size, places: slot.places}))
.sort((a, b) => b.keys - a.keys);
const summary = {
  runs: runIds,
  keysSeen: places.size,
  tagged: tagged.length,
  hard: hardKeys.length,
  soft: tagged.length - hardKeys.length,
  singleLineKeys,
  singleLineTagged,
  singleLineShare: singleLineKeys ? Math.round(singleLineTagged / singleLineKeys * 1000) / 10 : null,
  cramped: cramped.length,
  overBudget: overBudget.length,
  overBudgetCutOnScreen: overBudget.filter((row) => row.cutOnScreen).length,
  components: slots.size,
  unnamedComponents: unnamed.length
};

const reportDir = path.join(runDirs[0], 'report');
fs.mkdirSync(reportDir, {recursive: true});
fs.writeFileSync(path.join(reportDir, 'widths.json'), JSON.stringify({summary, catalog, overBudget, cramped, untaggedLines, unnamed, evidence}, null, 1));

const table = (head, rows) => [`| ${head.join(' | ')} |`, `| ${head.map(() => '---').join(' | ')} |`, ...rows.map((row) => `| ${row.join(' | ')} |`)].join('\n');
const code = (text) => '`' + String(text).replace(/\|/g, '\\|').replace(/\n/g, ' ') + '`';
fs.writeFileSync(path.join(reportDir, 'widths.md'), `# Width budgets — ${runIds.join(', ')}

- keys seen as text of their own: ${summary.keysSeen}
- tagged: ${summary.tagged} (${summary.hard} hard, ${summary.soft} soft)
- keys in single-line slots: ${singleLineKeys}, tagged ${singleLineTagged} (${summary.singleLineShare}%)
- English wider than a slot: ${overBudget.length} keys (${summary.overBudgetCutOnScreen} cut on screen)
- slots with no headroom for a translation: ${cramped.length} keys
- components: ${slots.size} (${unnamed.length} not named in the catalog)

## English wider than its slot

\`en\` is the width of the English by widthsMeasure.mjs (a name counts 10 en, a number \`9 999\`), \`N\` the tightest slot it
does not fit. Cut on screen: the screenshot shows it cut. Otherwise the screen showed shorter values than
those, or the estimate is off. \`tag\` is the budget the key got from the slots it fits, never hard.

${table(['key', 'en', 'N', 'slot', 'cut on screen', 'tag', 'screen', 'text'], overBudget.sort((a, b) => (b.en - b.n) - (a.en - a.n))
  .map((row) => [code(row.key), row.en, row.n, row.slot + (row.hardSlot ? ' (hard)' : ''), row.cutOnScreen ? 'yes' : '', row.tagged ?? '—', row.screenId, code(row.text)]))}

## Slots with no headroom for a translation

A single line that cuts its text and holds the English, but not a translation of common length (\`wants\`): the
budget is soft, and the place is a layout to look at — let it wrap or give it room — before it is a word to shorten.

${table(['key', 'en', 'N', 'wants', 'slot', 'screen'], cramped.sort((a, b) => a.slot.localeCompare(b.slot) || a.n / a.wants - b.n / b.wants)
  .map((row) => [code(row.key), row.en, row.n, row.wants, row.slot + (row.full ? ' (row full)' : ''), row.screenId]))}

## Single lines without a budget

${table(['key', 'en', 'slot', 'why', 'screen'], untaggedLines.map((row) => [code(row.key), row.en, row.slot, row.why, row.screenId]))}

## Components

${table(['slot', 'kind', 'hard', 'S', 'lines', 'caps', 'W', 'N', 'keys'], Object.entries(catalog)
  .map(([id, slot]) => [id, slot.kind, slot.hard, slot.fontSize.join(' '), slot.lines, slot.caps ? 'yes' : '', slot.width.join('–'), slot.n.join('–'), slot.keys]))}

## Not named in the catalog (scripts/langShots/widthsCatalog.mjs)

${unnamed.map((row) => `- ${row.id}: ${row.keys} keys, ${row.places} places`).join('\n')}
`);

console.log(JSON.stringify(summary, null, 1));
console.log(`written: ${path.relative(process.cwd(), WIDTHS_FILE)}, ${path.join(reportDir, 'widths.md')}`);
