# Translations

Web K's phrases in many languages: every phrase photographed in its place, translated by models, checked, and measured on a
phone. The pack is `webk` of https://translations.telegram.org. Read this before running anything in `scripts/langTranslate/` or
`scripts/langShots/`. Width budgets have a guide of their own: `.claude/skills/lang-widths/SKILL.md`.

Nothing here sends a text or a picture anywhere: a run ends with files. Reading needs no account, the platform's export of a language is
open to anyone. `/<lang>/webk/export` is its draft; users get `?mode=prod`, the same as `langpack.getLangPack`.

## A batch of new phrases, start to end

The new English has to be on the platform first: its texts are what a run translates.

```bash
RUN=tmp/lang-runs/<name>
pnpm lang:translate start $RUN                                             # all 78 languages, everything each one lacks
pnpm lang:translate notes $RUN                                             # what the new phrases mean, into data/notes.json
pnpm lang:translate run $RUN [<lang> …] [--screens <English run>]          # hours for a whole language set: in the background
pnpm lang:translate status $RUN
```

- `--langs a,b` and `--keys keys.json` (a JSON list) of `start` narrow a run. `run ru sv` does only those.
- **Every stage is taken up where it stopped.** It leaves its file in `<run>/lang/<code>/`; delete a file (and those after
  it) to do a stage again. A `STOP` file in the run folder ends it after the calls under way; the run writes one itself when
  either subscription has used `--max-usage` (0.75) of its week. Delete it to go on.
- 43 phrases in 78 languages took 25 minutes, 200 000 strings in 40 languages five hours.
- Commit `data/notes.json` afterwards.
- `--screens` is a finished English run of `langshots` (`tmp/lang-shots/<run>`): the popups and toasts that show the new
  texts are shot on a phone in the language, and what is cut there and not in English is said shorter.
- A run makes use of these where they are, and does without:

| File | |
|---|---|
| `<run>/platform/stale-<lang>.json` | A list of keys whose English has changed since they were translated: done again, into `corrected` |
| `<run>/platform/rules-<lang>.md` | Rules for the language that win over its style |
| `tmp/lang-platform/<tdesktop, ios, android>-<lang>.json`, `-en` too | `{key: text or plural forms}` of another client, to take what is the same and to show what is close |

### What a run does with a language

| Stage | File | |
|---|---|---|
| prepare | `prepared.json` | What two of the other apps (Desktop, iOS, Android) say word for word for the very same English is taken as it is, unless the key is in `data/notFromApps.json`; close ones become hints |
| style | `style.json`, `style.md` | From `data/styles/<code>.json`, or written now from what the apps say |
| translate | `translated/` | Claude, 240 phrases a call, everything it needs in the prompt and no tools; what `checks.mjs` refuses is asked again |
| review | `review/` | Another model reads every phrase with the code at hand and reports defects |
| judge | `judged.json` | Claude takes a finding, turns it down, or finds a third wording |
| agree | `agreed.json` | One English said two ways is said one way, unless the places ask for it |
| phone | `phone.json` | See `--screens` |
| | `result.json` | `added`; `corrected`: texts of a changed English (see below); `left`: phrases with no good text after every try, and what was wrong. A new run asks for those again |

`LANG_TRANSLATOR` and `LANG_REVIEWER` name other models.

### What keeps the quality

- **Notes are worth more than a better model.** A translator sees "%s in %s" and guesses. A note says what arrives in each slot,
  who acts on whom, whether it is a button or a state; it is written once, from the code, for all languages. A note goes stale
  with its phrase: when the English or the use of a key changes, delete its line in `data/notes.json` before `notes`.
- **The other apps are not proof.** One in eight of the strings taken from them word for word was wrong in its place here (a noun
  for a verb, another feature), against one in twenty-five of those translated: they go through the same review. Keys
  that turned out so are in `data/notFromApps.json`: add to it.
- **The reviewer is not to be obeyed.** About one finding in ten is wrong or a matter of taste, hence the judge.
- **Values in the wrong place are the worst fault and the easiest to miss.** Bare slots (`%s`, `%d`, `[text]()`) are filled in the
  order of the *translation*, so a turned sentence swaps a price and a name. The checks refuse it.
- Typical of every language: "all" and "forever" dropped from destructive buttons; the wrong side acting ("the bot can write to
  you"); a unit repeated beside a slot that holds "3 members" already; an ending glued to a slot.
- What people approved stays: their wording wins over the terms.

## Data (`scripts/langTranslate/data/`)

- `languages.json`: name, plural forms, direction, which apps have the language, whose texts a translator checks the meaning
  against (`refs`).
- `styles/<code>.json`: form of address, how a button is said, quotation marks, and the terms. **A language not here gets a style in
  its first run: read `<run>/lang/<code>/style.json`, correct it and copy it here**, or the next run invents another.
- `notes.json`: every phrase that was checked; `""` where the English is clear by itself.
- `terms.json`: the English terms a style has to settle.

**A new language**: add it to `languages.json` with the plural forms its export has
(Arabic wants `zero`), then `start --langs <code>`. Chromium lacks dates and numbers for some languages, and a
script may lack a font on the machine that takes the screenshots: look at a few screens.

## Faults to know

- `InviteViaLink.*`: the English `one` names a person, so a language with a single form needs both the name and the count, as `**%2$s** (%d …)`.
  The platform refuses the count written `%1$d`. A bare `%d` takes the argument after the name: the client passes the number there once more
  (`getPeopleArgs` in `addChatUsers.ts`), and showed "undefined" before January 2027.
- A text may be empty on purpose (`ScheduleController.at` where the language has no such word). The draft's export leaves it out and the
  live one has it: `readDraft` puts the two together, so no run fills it in.

## Screenshots

`?langMarks=1` (`src/lib/langMarks/`) wraps every formatted phrase in invisible characters that carry its key, so a scan of the page knows
which phrase stands where, how much room it has and whether it is cut. The runners in `e2e/langShots/` open screens, scan and
photograph them into `tmp/lang-shots/<run>/screens/`.

```bash
# popups, toasts, sign-in, editor, viewers: on the sandbox's made-up data, no account, ~5 minutes
LANGSHOTS_RUN=<run> LANGSHOTS_DPR=2 pnpm langshots:popups
# settings, chats, profile, news: the signed-in app of a TEST-server account, one walk at a time on one session. The preview is started with
# --unbundled (the walks import modules by their paths): TWEB_MASTER_SEED=<test seed> bash scripts/start-preview.sh --detach --unbundled --id <id>
LANGSHOTS_RUN=<run2> LANGSHOTS_DPR=2 PLAYWRIGHT_BASE_URL=<preview> pnpm langshots:app --project=mobile [chat.app …]
pnpm langshots:report tmp/lang-shots/<run> [--compare <English run>]       # coverage, cut texts
pnpm langshots:merge tmp/lang-shots/all tmp/lang-shots/<run> tmp/lang-shots/<run2>
```

- `LANGSHOTS_PACK=<pack.json>` shoots a translation (`<run>/lang/<code>/pack.json`). The same command goes on where a run was cut, only with
  the same pack bytes and the same `lang.ts`.
- A screen that did not come up as it should is a failure and not a picture: its JSON says why in `failed`, or `partial` when the parts below its
  edge were not all taken. Neither counts anywhere, and the same command with the same `LANGSHOTS_RUN` takes only those again. A signed-in screen
  that hung, or that showed the account's own name, has no JSON or picture: the walk's log alone names it.
- `LANGSHOTS_STORIES`, `_TOASTS`, `_SECTIONS`, `_STATES`, `_CHAT`, `_ITEMS`, `_SCREENS` narrow a walk; the head of each spec says to what.
- `LANGSHOTS_WANT=<list of keys, .json>`: on a phone a screen is also scrolled down to those of these keys that stand below its edge
  (`<screen>.part2` and on). The keys nothing shows yet are in `report/unseen.txt`.
- **Never edit `src/` or a config while a walk runs**: the server restarts under it.
- `fixtureOnly` stories are for the sandbox; what only a screenshot needs is a `defineScreenshotStories` story.
- A signed-in walk changes nothing on the account: writes are stubbed in the page (`e2e/langShots/app.ts`) and the worker lets through
  only the methods of an allowlist (`langShotsReadOnly` in `src/lib/mainWorker/index.worker.ts`), on the test servers alone. Look at the schema and the manager before adding one:
  some reads cost Stars.
- **A test account holds real people.** Names, texts and numbers are replaced in the worker as they arrive, in answers and in updates
  (`src/lib/debug/langShotsAnonymize.ts`), and so are birthdays, balances and names of sticker sets; a photo, a map or a frame of somebody's
  video comes as a drawn picture, the video itself empty. A text field the schema gets later has to be added there. Still look at every
  signed-in picture before sending it.
- Pictures are gigabytes. When a newer run replaces an older one, delete the old pictures and keep its JSON.

## One language by hand or by agents with files

`prepare` cuts a language into chunk files with context for each phrase, `validate` checks what was written into them, `merge` makes a pack,
`preview` shoots it (`pnpm lang:translate` prints the arguments). It is the older way, ten times dearer than `run` when agents do it, and the
right one for a person or for a careful look at a few hundred phrases.

## Code

- `scripts/langTranslate/`: `run.mjs` (the run folder), `exports.mjs` (what the platform gives anyone), `pipeline.mjs` (stages of a language),
  `prompts.mjs`, `models.mjs` (calls, limits, `STOP`), `similar.mjs` and `texts.mjs` (the same English in the other apps, slots of one client written
  as another's), `checks.mjs` (what the client or the platform would break on), `phone.mjs`.
- `scripts/langShots/`: `analyze.mjs` (a run read, room and cuts), `classify.mjs` (which phrases a screen can show), `report.mjs`, `widths*.mjs`,
  `mergeRuns.mjs`.
- Tests: `src/tests/lang{Translate,TranslateRun,Marks,MarksPagePack,ShotsAnonymize,ShotsOutput,ShotsRuns,Widths}.test.ts`.
