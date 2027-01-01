---
name: lang-widths
description: Regenerate the width budgets of the English language pack (src/scripts/in/langWidths.json), how wide a translation of each phrase may be, from a lang-shots run. Use after new screens were shot, after a lang.ts change that adds or rewords keys shown in buttons, titles, rows, menus, tabs, toasts or badges, after a change of a component's width or font size, or when src/tests/langWidths.test.ts fails ("обнови ширины", "width budgets", "бюджеты ширины строк").
---

# Width budgets of the English pack

A translation that is wider than its slot is cut on screen. So every phrase shown in a bounded slot has a budget, which the
translators are told and `scripts/langTranslate/checks.mjs` holds a translation to.

- The unit is **en**: half an em of Roboto Regular, about one Latin lowercase letter ("Mute" is 5 en). A name placeholder is
  taken as 10 en and a number as `9 999`.
- Without `hard` the budget is a hint; with `hard` a wider translation is turned away.
- One budget per key; for a plural key the widest form counts.

Nothing here is written by hand. `src/scripts/in/langWidths.json` (key → `{n, hard, slot, w, s, at}`, plus the catalog of slots)
is generated from lang-shots runs.

## Regenerate

```bash
# 1. shoot the screens into one run: LANGSHOTS_RUN=<run> with `pnpm langshots:popups` (the popup sandbox and the
#    other *.fixture.spec.ts runners) and `PLAYWRIGHT_BASE_URL=<a test-DC preview> pnpm langshots:app` (Settings and
#    the *.app.spec.ts runners), all in e2e/langShots/; the run is tmp/lang-shots/<run>/screens/*.json
# 2. budgets from all the runs that together cover the app — a key the given runs did not see loses its budget
pnpm_config_verify_deps_before_run=false pnpm langshots:widths tmp/lang-shots/<run> [tmp/lang-shots/<run2> …]
# 3. checks
pnpm --config.verify-deps-before-run=false exec vitest run src/tests/langWidths.test.ts
```

Step 2 rewrites `langWidths.json` and leaves the evidence beside the first run: `<run>/report/widths.md` (numbers,
findings, the catalog) and `widths.json` (every place of every key).

After a `lang.ts` change alone, no new run is needed when the key keeps its slot: the test says whether the new English
still fits its budget. A new key shown in a bounded
slot needs a screen that shows it, then step 2.

## How a budget is counted (`scripts/langShots/`)

- `analyze.mjs` — `N = round(2·W/S)`: `W` the width a line of the text can get in its slot at the narrowest screens
  the app has (a 375 px phone for popups and the chat, the 320 px left column for Settings), `S` the font size. `W`
  is the scan's `slot.growWidth` — the line with the room the boxes beside it do not use — or, in runs older than
  that field, `slot.availableWidth`, which gives the text none of its neighbours' room. Several lines: `× lines × 0.9`. Capitals (`text-transform: uppercase`):
  `÷ 1.2`. A key takes the least `N` of its bounded places.
- `widthsCatalog.mjs` — which places are bounded. Free text (descriptions, captions, hints, messages) gets nothing.
  A line that cannot wrap (`white-space: nowrap`) is always bounded; a slot that wraps is bounded when a rule names
  it (row titles, buttons, tabs, table keys, toasts, large headings). `widths.md` lists the components no rule
  names yet: add a rule (id, kind, class names) when one shows up there with more than a couple of keys.
- `widths.mjs` — a budget is taken from the places where the scan found room on the line past the English text. A
  box as wide as its text (a row's value, a header button) gets the room its neighbours do not use (`growWidth`),
  always soft: it shrinks as their text grows. With no room there either the row is full and the place gives no
  budget — it would be the English's own width — and is listed as a layout finding.
  `hard` only where all of this holds: a single line that cannot wrap and ends in an ellipsis; the English fits
  every place the key was seen in; a translation of common length fits (`translatedWidth` in `analyze.mjs`: three
  times the English up to 10 en, 2.5× at 20, 2× at 30, 1.6× at 50, 1.4× from 70); the place is not far tighter than the key's other
  places. Everything else is soft. A hard budget that is only the English's own width forces a wrong word on every
  screen, so a cramped slot is a layout finding (`widths.md`, "Slots with no headroom"), never a hard budget.
- The English must fit its own budget. `widths.md` lists the keys where it does not ("English wider than its
  slot"): those are layout or wording findings (the English is cut on that screen, or would be with a long name or
  number), never a reason to raise a number by hand. Such a key gets a soft budget from the places it fits, or none.

## The measure

`widthsMeasure.mjs` measures a string in en: advances of the Roboto Regular files the app ships, `fi`/`fl` ligatures, no
kerning, markup not counted, a placeholder as wide as the longest value it is likely to get. A change of its rules or of the font
files moves every budget.

## Checks (`src/tests/langWidths.test.ts`)

- the English of every key, in every plural form, measures no wider than its budget;
- every budget is what the formula gives for the width and font size kept with it;
- no key with a budget is missing from `lang.ts` / `langSign.ts`, every slot is in the catalog.
